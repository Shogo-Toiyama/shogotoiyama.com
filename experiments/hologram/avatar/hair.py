"""Step 4. The hair, read from the photos: its volume from the outlines, its flow from the strands.

A shell is laid where the outlines put the hair. The direction of the strands in every photo is
carried onto it, and tapered locks are grown along that flow, coloured by the photos.
"""
import cv2
import trimesh
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree

from common import *
from fit import MIDDLE
from views import HAIR, TOP, look_up, photo, project, towards

CROWN = np.array([0.0, 0.165, -0.075])
TONE = np.array([0.125, 0.115, 0.125])  # his black, a little lifted so its shape can be read
LOCKS = 300


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def style(p):
    """Shape all layers together in face space. Distances here are in mm."""
    x, y, z = (1000 * p).T
    side = smoothstep(np.abs(x), 46, 74)
    # The hull includes the ears: draw the hair in towards the head there.
    low = smoothstep(-y, -11, 9)
    tuck = side * low * (4 + 9 * smoothstep(-z, 50, 90))
    dx = -np.sign(x) * (tuck + 1.7 * side)
    dy = 5 * side * np.exp(-((z + 81) / 20)**2 - ((y - 9) / 21)**2)
    dz = 0 * x

    # A dip along the part, with the fuller of the two roots on the right
    # in the front photo. Let the fringe sweep away from the forehead.
    front = smoothstep(z, -94, -12)
    crown = smoothstep(y, 96, 137) * smoothstep(z, -119, -47)
    part = x - 1 - 0.09 * z
    dy += crown * (3.2 + .55 * np.tanh(part / 15) - 9 * np.exp(-(part / 12)**2))
    fore = front * smoothstep(y, 25, 52) * smoothstep(-y, -105, -65)
    dx += 1.3 * fore * np.tanh((x + 7) / 9) * smoothstep(-np.abs(x), -56, -27)
    # The large bends belong to whole groups, even where one strand
    # crosses another. Offset the two sides so the crests don't line up.
    flow = (y + 0.38 * np.abs(x) - .23 * z) / 14
    sway = np.sin(flow + 1.1 * np.sin(x / 22) + z / 31)
    dx += 3.4 * sway * smoothstep(y, 0, 40) * smoothstep(z, -134, -30)
    dz += 2.6 * front * np.sin(flow + x / 13) * smoothstep(y, 12, 53)
    dy += 1.7 * np.sin(x / 8 + z / 21) * crown
    # Turn the shorter ends out from the part, so they merge into the
    # longer section instead of hanging straight down the middle.
    dx += 5 * front * smoothstep(-y, -112, -76) * np.exp(-((x - 3) / 13)**2)
    return p + np.stack([dx, dy, dz], 1) * .001


def ripple(p):
    """A soft return toward the face at the end of each wave."""
    x, y, z = (p * 1000).T
    mask = smoothstep(z, -88, -10) * smoothstep(y, 13, 42) * smoothstep(-y, -128, -96)
    mask *= smoothstep(np.abs(x), 4, 28)
    phase = (y - .32 * np.abs(x)) / 10 + 1.0 * np.sin((x - 5) / 15)
    return p + .001 * mask[:, None] * np.column_stack([2.7 * np.sin(phase), .6 * np.cos(phase), 1.8 * np.cos(phase)])


def angles(sides):
    return np.arange(sides) * (2 * np.pi / sides) + (np.pi / 2 if sides == 3 else 0)


def lock(path, normal, width, thick, sides):
    """Tapered elliptical sections. Shade the whole wave more than the
    individual ridges, which otherwise light up like wires in the hologram."""
    t = np.linspace(0, 1, len(path))
    along = unit(np.gradient(path, axis=0))
    across = unit(np.cross(along, normal))
    out = np.cross(across, along)
    a = angles(sides)
    taper = np.interp(t, [0, .2, .52, .77, .93, 1], [.48, 1, .94, .67, .24, .025])
    def tube(w, h):
        return (w * np.cos(a)[None, :, None] * across[:, None, :]
                + h * np.sin(a)[None, :, None] * out[:, None, :])
    offset = tube(width / 2, thick) * taper[:, None, None]
    v = path[:, None, :] + offset
    n = unit(.62 * normal[:, None, :] + .38 * out[:, None, :]
             + tube(.46 if sides > 3 else .23, .14))
    j = np.arange((len(path) - 1) * sides)
    k = j - j % sides + (j + 1) % sides
    f = np.stack([j, j + sides, k, k, j + sides, k + sides], 1)  # facing outwards, or lit renderers turn the shading round
    return v.reshape(-1, 3), f.reshape(-1, 3), n.reshape(-1, 3)


class Shell:
    """The outside of the hair: how far out, whether there is hair, and which way it runs."""

    def __init__(self, fit):
        views = fit.views
        ball = trimesh.creation.icosphere(subdivisions=5)
        self.d, self.f = np.array(ball.vertices), np.array(ball.faces)
        self.reach = fit.reach
        self.r = np.clip(self.reach(self.d), 0.05, 0.19)
        self.p = MIDDLE + self.d * self.r[:, None]
        self.n = smooth_normals(self.p, self.f)
        near = cKDTree(self.d).query(self.d, k=13)[1]
        inner = MIDDLE + self.d * (self.r - 0.008)[:, None]
        votes, seen = np.zeros(len(self.d)), np.zeros(len(self.d))
        line = np.zeros((len(self.d), 3, 3))
        for name in views.names:
            pose = views.pose[name]
            v = towards(pose)
            face = self.n @ v
            w = np.where(face > -0.12, np.maximum(face, 0.03) ** 2, 0)
            hair = views.labels(inner, name) == HAIR
            votes += w * hair
            seen += w + 1e-9
            # Strand direction: along the photo's edges, not across them.
            grey = cv2.cvtColor(cv2.imread(str(photo(name)))[TOP:TOP + 2160], cv2.COLOR_BGR2GRAY)
            grey = cv2.resize(grey, (1080, 1080), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
            gx, gy = cv2.Sobel(grey, cv2.CV_32F, 1, 0), cv2.Sobel(grey, cv2.CV_32F, 0, 1)
            blur = lambda x: cv2.GaussianBlur(x, (0, 0), 7)
            xx, yy, xy = blur(gx * gx), blur(gy * gy), blur(gx * gy)
            across = 0.5 * np.arctan2(2 * xy, xx - yy)
            sure = np.hypot(xx - yy, 2 * xy) / (xx + yy + 1e-6)
            at = project(inner, pose)
            across, sure = look_up(across, at, half=True), look_up(sure, at, half=True)
            right = np.cross([0, 1, 0], v)
            right /= np.linalg.norm(right)
            up = np.cross(v, right)
            t = -np.sin(across)[:, None] * right - np.cos(across)[:, None] * up
            t = t - ((t * self.n).sum(1) / np.maximum(face, 0.2))[:, None] * v
            t /= np.linalg.norm(t, axis=1, keepdims=True)
            line += (np.where(face > 0.25, face ** 2, 0) * sure * hair)[:, None, None] * t[:, :, None] * t[:, None, :]
        self.hair = votes / seen
        self.hair = np.where(self.d[:, 1] > 0.75, 1, self.hair)
        for _ in range(2):
            self.hair = self.hair[near[:, :7]].mean(1)
        self.on = self.hair > 0.5
        # Where no photo says otherwise hair falls away from the crown.
        fall = self.p - CROWN + [0, -0.03, 0]
        fall -= (fall * self.n).sum(1)[:, None] * self.n
        fall /= np.maximum(np.linalg.norm(fall, axis=1, keepdims=True), 1e-9)
        line += 0.05 * fall[:, :, None] * fall[:, None, :]
        for _ in range(2):
            line = line[near].mean(1)
        flow = np.linalg.eigh(line)[1][:, :, -1]
        flow -= (flow * self.n).sum(1)[:, None] * self.n
        flow /= np.linalg.norm(flow, axis=1, keepdims=True)
        self.flow = flow * np.where((flow * fall).sum(1) < 0, -1, 1)[:, None]
        self.tree = cKDTree(self.d)

    def at(self, p):
        """Direction, reach, normal, flow and hair at points near the shell."""
        d = p - MIDDLE
        d /= np.linalg.norm(d, axis=-1, keepdims=True)
        far, i = self.tree.query(d, k=4)
        w = 1 / (far + 0.004)
        w /= w.sum(-1, keepdims=True)
        mix = lambda x: (x[i] * w[..., None]).sum(-2) if x.ndim > 1 else (x[i] * w).sum(-1)
        flow = mix(self.flow)
        return d, mix(self.r), mix(self.n), flow / np.maximum(np.linalg.norm(flow, axis=-1, keepdims=True), 1e-9), mix(self.hair)


def grow(shell, seeds, rng, step=0.004):
    """Follow the flow from each seed, up towards the root and down to where the hair ends."""
    def follow(sign, limit):
        p, alive = seeds.copy(), np.ones(len(seeds), bool)
        paths = [p.copy()]
        last = None
        length = np.full(len(seeds), 0)
        for k in range(int(limit.max() / step)):
            d, r, n, t, hair = shell.at(p)
            t = t * sign
            if last is not None:
                t = t * np.where((t * last).sum(1) < 0, -1, 1)[:, None]
                t = 0.55 * last + 0.45 * t  # hair does not turn sharply
            t -= (t * n).sum(1)[:, None] * n
            t /= np.maximum(np.linalg.norm(t, axis=1, keepdims=True), 1e-9)
            q = p + t * step
            d, r, n, _, hair = shell.at(q)
            alive &= (hair > (0.5 if sign < 0 else 0.22)) & (k * step < limit)
            q = MIDDLE + d * r[:, None]
            p = np.where(alive[:, None], q, p)
            length += alive
            last = t
            paths.append(p.copy())
        return np.stack(paths, 1), length
    up, nu = follow(-1, rng.uniform(0.020, 0.045, len(seeds)))
    down, nd = follow(1, rng.uniform(0.045, 0.085, len(seeds)))
    return [np.concatenate([up[i, 1:nu[i] + 1][::-1], down[i, :nd[i] + 1]]) for i in range(len(seeds))]


def fibers(size):
    """Material for narrow strands. The highlights run the length of a
    lock in its own UVs, including where the photos have no coverage."""
    rng = np.random.default_rng(32)
    def noise(height, width):
        a = gaussian_filter(rng.normal(size=(size // 4, size)), (height, width), mode='wrap')
        return a / a.std()
    glint = .31 * noise(31, .38) + .16 * noise(12, .65) + .13 * noise(28, 4)
    return TONE * np.exp(np.clip(glint, -.86, 1.15))[..., None]


def strand_uv(rows, sides, width, rng):
    # Leave room at either end for texture filtering.
    across = np.cos(angles(sides)) * width
    u = np.tile(rng.uniform(.04, .96) + 2.6 * across, rows)
    v = np.repeat(np.linspace(.81, .99, rows), sides)
    return np.column_stack([u, v])


def paint(shell, views, path, size=1024):
    """The photos' own hair, spread over the shell: u round the head, v from bottom to top."""
    u, w = np.meshgrid((np.arange(size) + 0.5) / size, (np.arange(size) + 0.5) / size)
    a, e = (u - 0.5) * 2 * np.pi, (0.5 - w) * np.pi
    d = np.stack([np.sin(a) * np.cos(e), np.sin(e), np.cos(a) * np.cos(e)], -1)
    _, r, n, _, _ = shell.at((MIDDLE + d * 0.1).reshape(-1, 3))
    p = MIDDLE + d.reshape(-1, 3) * (r - 0.004)[:, None]
    total, weight = np.zeros((size * size, 3)), np.zeros(size * size)
    for name in views.names:
        pose = views.pose[name]
        image = cv2.GaussianBlur(cv2.cvtColor(cv2.imread(str(photo(name))), cv2.COLOR_BGR2RGB), (0, 0), 1.2).astype(np.float32) / 255
        hair = cv2.erode((views.label[name] == HAIR).astype(np.uint8), np.ones((9, 9), np.uint8)).astype(np.float32)
        q = project(p, pose)
        g = np.clip(n @ towards(pose), 0, 1) ** 4 * look_up(hair, q, half=True)
        total += look_up(image, q) * g[:, None]
        weight += g
    known = np.clip(weight / 0.02, 0, 1).reshape(size, size)
    colour = (total / np.maximum(weight, 1e-9)[:, None]).reshape(size, size, 3)
    light = np.log(np.maximum(colour @ [0.3, 0.6, 0.1], 0.015))
    smooth = lambda s: gaussian_filter(light * known, s, mode=('nearest', 'wrap')) / np.maximum(gaussian_filter(known, s, mode=('nearest', 'wrap')), 1e-3)
    strands = np.clip(light - smooth(30), -0.9, 1.0) * known
    # Behind, where no photo looks, strands are made up.
    rng = np.random.default_rng(3)
    made = gaussian_filter(rng.normal(size=(size, size)), (45, 1.3), mode='wrap')
    strands += (1 - known) * made / made.std() * 0.28
    image = TONE * np.exp(strands * 1.12)[..., None]
    image = np.vstack([image, fibers(size)])
    cv2.imwrite(str(path), cv2.cvtColor((np.clip(image, 0, 1) * 255).astype(np.uint8), cv2.COLOR_RGB2BGR))


def unwrap(p):
    d = p - MIDDLE
    d = d / np.linalg.norm(d, axis=1, keepdims=True)
    return np.stack([np.arctan2(d[:, 0], d[:, 2]) / (2 * np.pi) + 0.5, (0.5 - np.arcsin(np.clip(d[:, 1], -1, 1)) / np.pi) * .8], 1)


# A few long guides in face-space millimetres. The flow field has no
# samples in the air above the part or between the fringe and the skin.
# Each starts inside the bulk of the hair. Width is the spread of a fan.
GUIDES = [
    # Short off-centre fringe, longer sweep to either side, and temple curls.
    (5, [(-7, 110, 7), (-8, 102, 17), (-11, 90, 19), (-18, 75, 13), (-28, 62, 6)]),
    (8, [(-15, 115, -2), (-17, 99, 15), (-26, 81, 21), (-32, 63, 13), (-44, 44, 2)]),
    (9, [(-23, 113, -6), (-36, 93, 12), (-43, 71, 19), (-53, 54, 5), (-53, 35, -11)]),
    (7, [(-37, 98, -3), (-46, 79, 16), (-60, 57, 1), (-62, 43, -14), (-60, 29, -28)]),
    (8, [(0, 118, -8), (1, 105, 15), (9, 88, 19), (17, 67, 16), (27, 54, 9)]),
    (10, [(8, 109, 2), (16, 90, 22), (23, 69, 22), (36, 49, 12), (54, 38, -11)]),
    (11, [(22, 107, -6), (29, 84, 17), (40, 58, 19), (58, 44, -4), (65, 30, -25)]),
    # A small lift above the crown on each side of the part.
    (4, [(-6, 123, -38), (-17, 136, -38), (-39, 139, -38), (-53, 127, -48), (-64, 100, -58)]),
    (3, [(1, 124, -57), (-6, 140, -53), (-15, 151, -45), (-24, 144, -38), (-32, 131, -35)]),
    (4, [(-3, 126, -47), (6, 140, -45), (22, 146, -47), (44, 135, -37), (52, 113, -34)]),
    # The small turns at the temples and above the ears.
    (7, [(-78, 82, -65), (-86, 63, -64), (-90, 43, -75), (-89, 20, -76), (-98, 17, -79)]),
    (8, [(75, 95, -72), (87, 78, -67), (91, 59, -71), (94, 37, -74), (85, 13, -71)]),
    (6, [(-54, 76, -14), (-66, 60, -10), (-68, 43, -18), (-68, 28, -30), (-69, 21, -36)]),
    (7, [(50, 82, -5), (56, 65, 2), (62, 47, -15), (66, 32, -26), (68, 24, -33)]),
    (9, [(-32, 98, -4), (-41, 82, 14), (-53, 61, 11), (-57, 48, 0), (-55, 39, -11)]),
    (6, [(31, 90, 8), (37, 70, 22), (49, 52, 12), (55, 45, 2), (61, 41, -16)]),
    (7, [(-71, 59, -24), (-79, 48, -20), (-77, 32, -30), (-75, 23, -41), (-71, 4, -54)]),
    (8, [(70, 60, -26), (74, 49, -27), (75, 36, -33), (72, 21, -47), (73, 4, -55)]),
]


def loose_hair(shell, rng):
    """Fine, independently bending tapered ribbons following the guide curves."""
    from scipy.interpolate import CubicSpline
    t = np.linspace(0, 1, 19)
    for spread, control in GUIDES:
        guide = CubicSpline(np.linspace(0, 1, len(control)), np.array(control) * .001, bc_type='natural')
        crown = control[0][1] > 120
        outside = crown or abs(control[0][0]) > 66
        for _ in range(6 if crown else 12):
            path = guide(t * rng.uniform(.76, 1.02))
            n = unit(shell.at(path)[2])
            across = unit(np.cross(np.gradient(path, axis=0), n))
            wave = rng.uniform(0, 2 * np.pi) + t * rng.uniform(5, 10)
            offset = rng.normal(0, spread * .00042)
            path += across * (offset + .0019 * np.cos(wave))[:, None]
            path += n * (rng.uniform(-.002, .002) + .0021 * np.sin(wave))[:, None]
            if crown:
                path[:, 1] += rng.uniform(-.011, .001) * np.sin(t * np.pi)
                path[:, 0] += rng.uniform(-.011, .012) * np.sin(t * np.pi)
                path[:, 1] += .0015 * np.sin(1.65 * wave)
            width = rng.uniform(.00016, .00034) if outside else rng.uniform(.00025, .0009)
            yield path, n, width


# The lower edge of the hair in the two side photos (z, y in mm): up over the forehead, down to the
# tip of the sideburn, across the top of the ear, down behind it, and to the point at the nape.
EDGE = np.array([(-150, -58), (-140, -58), (-130, -52), (-120, -46), (-110, -40), (-104, -35), (-100, -27), (-97, -10), (-94, 4), (-91, 17),
                 (-82, 21), (-72, 22), (-66, 19), (-60, 11), (-55, 6), (-50, 10), (-46, 18), (-40, 23), (-33, 33), (-24, 38), (-14, 40), (0, 38)], float)
# The hair's own outline from the ears down: height, half width, and how far back.
NAPE = np.array([(75, 90, -174), (50, 88, -177), (29, 83, -176), (4, 76, -173), (-15, 70, -168), (-34, 63, -161), (-47, 58, -151), (-56, 55, -145), (-66, 52, -140)], float)
AXIS_Z = -75.0


def round_the_ears(skin, rng):
    """Locks that end on the measured edge: over the ears, in front of them, behind them and down the nape."""
    d = skin - MIDDLE
    far = np.linalg.norm(d, axis=1)
    tree = cKDTree(d / far[:, None])

    def clear(p, margin):
        """Keep a path (mm) outside the skin and the ears."""
        q = p * .001 - MIDDLE
        r = np.linalg.norm(q, axis=1)
        near, i = tree.query(q / r[:, None], k=10, distance_upper_bound=.055)
        under = np.where(np.isfinite(near), np.append(far, 0)[i], 0).max(1)
        return (MIDDLE + q / r[:, None] * np.maximum(r, under + margin * .001)[:, None]) * 1000

    t = np.linspace(0, 1, 15)
    edge = lambda z: np.interp(z, EDGE[:, 0], EDGE[:, 1])
    ease = t ** 1.15
    for side in (-1, 1):
        # Behind the ear and down the nape, in layers, the outer ones shorter.
        for layer in range(4):
            for turn in np.arange(101, 184, 4.6) + rng.uniform(-1.6, 1.6, len(np.arange(101, 184, 4.6))):
                a = np.radians(turn)
                z0 = AXIS_Z + np.cos(a) * 90
                # A little longer in the middle, and uneven.
                low = edge(z0) - 6 * smoothstep(turn, 150, 180) + rng.uniform(-3, 4) + (0, 5, 13, 24)[layer]
                y = low + rng.uniform(52, 78) * (1 - ease)
                bend = np.radians(rng.uniform(-9, -2) * smoothstep(-turn, -150, -110) + rng.uniform(-3, 3)) * t ** 2
                bend = np.maximum(bend, np.radians(104) - a)  # never forward into the ear
                w, back = np.interp(-y, -NAPE[:, 0], NAPE[:, 1]), np.interp(-y, -NAPE[:, 0], NAPE[:, 2])
                near = smoothstep(-turn, -122, -106)  # right behind the ear it lies close to the head
                out = (-7.5, -4.5, -1.5, 0.8)[layer] - 6 * near * smoothstep(y, -22, -8) * smoothstep(-y, -34, -20) - 7 * (1 - smoothstep(t, 0, .35)) - 1.5 * smoothstep(t, .75, 1)
                wave = 1.2 * np.sin(rng.uniform(0, 6.3) + t * rng.uniform(4, 8))
                x, z = np.sin(a + bend) * (w + out), AXIS_Z + np.cos(a + bend) * (AXIS_Z - back + out)
                n = unit(np.stack([np.sin(a + bend), 0 * t + .15, np.cos(a + bend)], 1))
                yield np.stack([side * x, y, z + wave], 1), n * [side, 1, 1], rng.uniform(8, 14), .16
        # Over the top of the ear and in front of it, from the bulk above.
        for layer in range(3):
            for z1 in np.arange(-99, -12, 4.2) + rng.uniform(-1.5, 1.5, len(np.arange(-99, -12, 4.2))):
                over = smoothstep(-z1, 62, 72)  # 1 above the ear
                low = (22 if z1 < -90 else edge(z1)) + rng.uniform(-3, 3) + (0, 4, 10)[layer]
                high = low + rng.uniform(38, 56)
                y = high + (low - high) * ease
                # Above the ear it sweeps back; at the temple it comes forward and falls.
                z = z1 + (1 - t) ** 1.3 * (14 * over - 4 * (1 - over)) + 1.2 * np.sin(rng.uniform(0, 6.3) + t * 6)
                x = np.interp(z1, [-100, -80, -60, -40, -25, -12], [82, 87, 81, 77, 73, 66]) + np.interp(t, [0, .35, .75, 1], [-9, 1, 2.5, -1.5]) + (-3, 0, 1.5)[layer]
                p = clear(np.stack([side * x, y, z], 1), 1.6 + 1.2 * layer)
                n = unit(np.stack([0 * t + side, 0 * t + .12, 0 * t + .25 * (1 - over)], 1))
                yield p, n, rng.uniform(6, 11) * (1 - .35 * smoothstep(z1, -64, -50) * smoothstep(-z1, 40, 48)), .17


def build(fit):
    shell, rng = Shell(fit), np.random.default_rng(11)
    paint(shell, fit.views, CACHE / 'hair.jpg')
    V, F, UV, N, start = [], [], [], [], 0

    def add(v, f, uv, n):
        nonlocal start
        V.append(v), F.append(f + start), UV.append(uv), N.append(n)
        start += len(v)

    # The layer underneath, so no scalp shows between locks; it dips in towards its edge.
    coarse = trimesh.creation.icosphere(subdivisions=4)
    ball, faces = np.array(coarse.vertices), np.array(coarse.faces)
    _, reach, _, _, hair = shell.at(MIDDLE + ball * 0.1)
    f = faces[(hair > 0.72)[faces].all(1)]
    dip = 0.008 + 0.007 * smoothstep(-hair, -0.95, -0.55)
    p = style(MIDDLE + ball * (reach - dip)[:, None])
    uv = unwrap(p)[f]
    uv[..., 0] += (np.ptp(uv[..., 0], axis=1) > 0.5)[:, None] * (uv[..., 0] < 0.5)
    add(p[f].reshape(-1, 3), np.arange(len(f) * 3).reshape(-1, 3), uv.reshape(-1, 2), smooth_normals(p, faces)[f].reshape(-1, 3))

    # Evenly spread seeds: take points one by one, each far from those already taken.
    pool = np.flatnonzero(shell.on & (shell.p[:, 1] > -0.11))
    pool = rng.permutation(pool)
    seeds, gap = [], 0.0135
    for i in pool:
        if all(np.linalg.norm(shell.p[i] - shell.p[j]) > gap for j in seeds):
            seeds.append(i)
        if len(seeds) == LOCKS:
            break
    # Thinner strands over them, more of them near the edge, break up the outline.
    edge = pool[(shell.hair[pool] < 0.93)]
    fine_seeds = np.concatenate([rng.choice(edge, 150, replace=False), rng.choice(pool, 130, replace=False)])
    broad = len(seeds)
    seeds = np.concatenate([seeds, fine_seeds])
    uv_rng = np.random.default_rng(47)
    count = 0
    for number, path in enumerate(grow(shell, shell.p[seeds], rng)):
        if len(path) < 6:
            continue
        # Follow the measured flow, then let each lock lift off the surface
        # and finish at its own length rather than ending at the mask edge.
        fine = number >= broad
        length = np.linalg.norm(np.diff(path, axis=0), axis=1).sum()
        t = np.linspace(0, 1, 14)
        s = t * (len(path) - 1) * rng.uniform(.84 if fine else .87, 1)
        path = np.stack([np.interp(s, np.arange(len(path)), c) for c in path.T], 1)
        d, r, n, _, _ = shell.at(path)
        n = unit(n)
        across = unit(np.cross(np.gradient(path, axis=0), n))
        wave = rng.uniform(0, 2 * np.pi) + t * length * rng.uniform(52, 84)
        wave_scale = min(1, length / .07)
        bend = wave_scale * rng.uniform(.0012, .0044) * np.sin(wave)
        lift = wave_scale * rng.uniform(.001, .003) * np.cos(wave)
        width = min(rng.uniform(.013, .021), length * .34)
        thick = width * .15
        depth = rng.uniform(.003, .0065)
        if fine:
            width = min(rng.uniform(.002, .006), length * .17)
            thick = width * .23
            depth = rng.uniform(.0006, .0034)
        sink = depth + .008 * smoothstep(-t, -.28, 0)
        centre = MIDDLE + d * (r - sink + lift)[:, None] + across * bend[:, None]
        along = unit(centre[-1] - centre[-3])
        centre += smoothstep(t, .66, 1)[:, None] * along * rng.uniform(.001, .006 if fine else .004)
        x, y, z = centre[-1]
        if fine:
            # Soften the measured fringe boundary into a curved, uneven taper.
            edge = smoothstep(-y, -.063, -.032) * smoothstep(z, -.026, .002)
            centre[:, 0] += edge * np.sign(x) * .004 * t**3
            width *= 1 - edge * .40
            # Keep the thicker accents close around the upper temples.
            # Only the fine flyaways should separate from the silhouette.
            temple = smoothstep(abs(centre[:, 0]), .062, .080) * smoothstep(centre[:, 1], .050, .075)
            centre -= .0026 * temple[:, None] * n
            centre[:, 1] -= .0028 * smoothstep(centre[:, 1], .125, .141)
        else:
            part = smoothstep(-abs(x), -.017, -.006) * smoothstep(z, 0, .010) * smoothstep(-y, -.098, -.080)
            centre += part * smoothstep(t, .52, 1)[:, None] * [.011, .009, -.004]
        # Round the ears it stops at the measured edge, or it would run down through the ear.
        centre = style(centre)
        low = np.interp(centre[:, 2] * 1000, EDGE[:, 0], EDGE[:, 1]) * .001
        below = (np.abs(centre[:, 0]) > .05) & (centre[:, 2] > -.108) & (centre[:, 2] < -.05) & (centre[:, 1] < low)
        if below.any():
            stop = int(np.argmax(below))
            if stop < 5:
                continue
            at = np.linspace(0, stop - 1, len(centre))
            centre, n = [np.stack([np.interp(at, np.arange(len(q)), c) for c in q.T], 1) for q in (centre, n)]
        v, f, normals = lock(centre, n, width, thick, 3 if fine else 6)
        if fine or centre[:, 2].mean() < -.133:
            look = strand_uv(len(t), 3 if fine else 6, width, uv_rng)
        else:
            look = unwrap(v)
            look[:, 0] += np.round(look[0, 0] - look[:, 0])
        add(v, f, look, normals)
        count += 1
    for path, n, width, thick in round_the_ears(fit.v, np.random.default_rng(21)):
        v, f, normals = lock(path * .001, n, width * .001, width * thick * .001, 6)
        add(v, f, strand_uv(len(path), 6, width * .001, uv_rng), normals)
    for path, n, width in loose_hair(shell, rng):
        v, f, normals = lock(path, n, width, width * .32, 3)
        add(v, f, strand_uv(len(path), 3, width, uv_rng), normals)
    print(f'{count} locks, hair on {shell.on.mean() * 100:.0f}% of the ball')
    return dict(name='hair', v=ripple(np.concatenate(V)), f=np.concatenate(F), uv=np.concatenate(UV), n=np.concatenate(N), image=CACHE / 'hair.jpg')
