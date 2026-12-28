"""Step 2. The head: the base head bent to the measured face, and its painted skin and eyes."""
from scipy.ndimage import distance_transform_edt, gaussian_filter1d
import cv2
from scipy.interpolate import RBFInterpolator
from scipy.ndimage import gaussian_filter
from scipy.spatial.transform import Rotation

from common import *
from eyelids import fit_lids
from fit import Fit
from measure import FACES, FOCAL, PHOTOS, landmarks
from views import FACE, TOP, Views, eye, photo as photo_file, project

SIZE = 2048
# The unrolled skin: about this z, between these heights.
AXIS, LOW, HIGH = -0.085, -0.17, 0.15
OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109]
EYES = [[33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7], [263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249]]
INNER_LIPS = {78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 95, 88, 178, 87, 14, 317, 402, 318, 324, 62, 183, 42, 41, 38, 12, 268, 271, 272, 407, 292, 96, 89, 179, 86, 15, 316, 403, 319, 325}
LIPS = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146]
# Outer end to inner end: upper edge, then lower edge.
BROWS = [([70, 63, 105, 66, 107], [46, 53, 52, 65, 55]), ([300, 293, 334, 296, 336], [276, 283, 282, 295, 285])]
# His skin in even, neutral light (CIE Lab), from the lit parts of the photos.
SKIN_LAB = (68.5, 19.5, 18.0)
LIP_LAB = (45.0, 32.0, 13.0)


def rgb(lab):
    return np.clip(cv2.cvtColor(np.float32(lab).reshape(-1, 1, 3), cv2.COLOR_LAB2RGB).reshape(np.shape(lab)), 0, 1)


SKIN = rgb(SKIN_LAB)


def build_warp(data):
    """Base space to face space (metres, face straight ahead, about the middle of the face)."""
    face, base = data['face'], data['base']
    # The inner edges of closed lips lie on top of each other, which would fold the surface.
    use = np.array([i for i in range(468) if data['score'][i] > 0 and i not in INNER_LIPS])
    c0, c1 = base[use].mean(0), face[use].mean(0)
    size = np.array([np.dot(base[use, k] - c0[k], face[use, k] - c1[k]) / np.dot(base[use, k] - c0[k], base[use, k] - c0[k]) for k in range(2)])
    size = np.array([size[0], size[1], size.mean()])
    affine = lambda p: (p - c0) * size + c1
    print('head scale', size.round(3))
    # A landmark that wants to move unlike its neighbours was found in the wrong place on the base.
    # One that sits where the surface would turn inside out is just as wrong.
    move = face[:468] - affine(base[:468])
    beside = [set() for _ in range(468)]
    for t in FACES:
        for a in t:
            beside[a] |= set(t) - {a}
    keep = set(use)
    for _ in range(3):
        odd = {i: np.linalg.norm(move[i] - np.median([move[j] for j in beside[i] if j in keep] or [move[i]], axis=0)) for i in keep}
        bad = {i for i, d in odd.items() if d > 0.0035}
        keep -= bad
    use = np.array(sorted(keep))
    # The back of the head and the neck keep the plain scaling.
    v, _, groups = load_base()
    body = np.unique([i for f, _ in groups['body'] for i in f])
    far = body[(v[body, 1] > 0.6) & ((v[body, 2] < c0[2] - 0.075) | (v[body, 1] < 0.69))]
    far = far[::6]
    where = np.concatenate([base[use], v[far]])
    move = np.concatenate([face[use] - affine(base[use]), np.zeros((len(far), 3))])
    bend = RBFInterpolator(where, move, kernel='linear', smoothing=0.004)
    first = lambda p: affine(p) + bend(p)
    # The base's lips are a little apart; his are closed. Bring the two inner edges together.
    upper, lower = [191, 80, 81, 82, 13, 312, 311, 310, 415], [95, 88, 178, 87, 14, 317, 402, 318, 324]
    # Landmarks inside the mouth are easily misplaced: keep the pairs that face each other.
    pairs = [(i, j) for i, j in zip(upper, lower) if abs(base[i, 0] - base[j, 0]) < 0.004 and abs(base[i, 2] - base[j, 2]) < 0.006]
    print(f'closing the lips with {len(pairs)} of {len(upper)} pairs')
    top, bottom = first(base[[i for i, _ in pairs]]), first(base[[j for _, j in pairs]])
    meet = (top + bottom) / 2
    held = first(base[use])
    close = RBFInterpolator(np.concatenate([top, bottom, held]), np.concatenate([(meet - top) * 0.97, (meet - bottom) * 0.97, np.zeros_like(held)]), kernel='linear', smoothing=0.0015)
    # Near the edge of the face, and on the chin, landmarks slide; there the photos' outlines decide.
    rim = set(OVAL) | {j for i in OVAL for j in beside[i]}
    chin = {i for i in range(468) if face[i, 1] < face[17, 1] - 0.006}
    solid = np.array([i for i in use if i not in rim | chin and i not in INNER_LIPS])
    return lambda p: first(p) + close(first(p)), solid


def rasterise(uv, f, *values, size=SIZE):
    """Spreads per-vertex values over the texture: returns a mask and an image for each."""
    mask = np.zeros((size, size), bool)
    out = [np.zeros((size, size, x.shape[1])) for x in values]
    p = uv * size - 0.5
    for t in f:
        a, b, c = p[t]
        lo = np.maximum(np.floor(np.minimum(np.minimum(a, b), c)).astype(int) - 1, 0)
        hi = np.minimum(np.ceil(np.maximum(np.maximum(a, b), c)).astype(int) + 2, size)
        x, y = np.meshgrid(np.arange(lo[0], hi[0]), np.arange(lo[1], hi[1]))
        area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
        if abs(area) < 1e-9 or x.size == 0:
            continue
        wb = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / area
        wc = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / area
        inside = (wb > -0.02) & (wc > -0.02) & (wb + wc < 1.02)
        yy, xx = y[inside], x[inside]
        mask[yy, xx] = True
        for o, val in zip(out, values):
            o[yy, xx] = (1 - wb - wc)[inside][:, None] * val[t[0]] + wb[inside][:, None] * val[t[1]] + wc[inside][:, None] * val[t[2]]
    return mask, out


def to_photo(p, pose, centre=(1080, 1920)):
    y = Rotation.from_rotvec(pose[:3]).apply(p.reshape(-1, 3)) + pose[3:]
    q = np.stack([centre[0] - FOCAL * y[:, 0] / y[:, 2], centre[1] + FOCAL * y[:, 1] / y[:, 2]], 1)
    return q.reshape(*p.shape[:-1], 2)


def polygon(points, blur, size=SIZE):
    m = np.zeros((size, size), np.uint8)
    cv2.fillPoly(m, [np.round(points).astype(np.int32)], 255)
    return gaussian_filter(m / 255.0, blur)


def eye_picture():
    """The picture taken outdoors under cloud, laid over the front photo by the landmarks round the
    eyes. The light in it is even and the hair is off the brows, unlike in the scan's photos."""
    path = CACHE / 'eyes-even.png'
    source = PRIVATE / 'references' / '05-styled-hair-outdoors.png'
    if not path.exists() or path.stat().st_mtime < source.stat().st_mtime:
        front, other = cv2.imread(str(photo_file('front'))), cv2.imread(str(source))
        ids = np.array([i for e in EYES for i in e] + [i for pair in BROWS for row in pair for i in row] +
                       [6, 197, 168, 9, 8, 50, 280, 101, 330, 117, 346, 127, 356, 21, 251, 162, 389, 111, 340, 119, 348])
        at, to = landmarks(front)[0][ids, :2], landmarks(other)[0][ids, :2]
        x, y, w, h = 440, 1280, 1200, 800
        gx, gy = np.meshgrid(np.arange(x, x + w, 8.0), np.arange(y, y + h, 8.0))
        q = RBFInterpolator(at, to, kernel='thin_plate_spline', smoothing=2.0)(np.stack([gx.ravel(), gy.ravel()], 1))
        q = cv2.resize(q.reshape(*gx.shape, 2).astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR)
        out = np.full_like(front, 127)
        out[y:y + h, x:x + w] = cv2.remap(other, q[..., 0], q[..., 1], cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
        cv2.imwrite(str(path), out)
    return cv2.cvtColor(cv2.imread(str(path)), cv2.COLOR_BGR2RGB)


def flatten_sockets(p):
    """The base head's eyes lie deep under the brow, his do not: the scan has the lid 1.5 to 2.5 mm
    further out and the inner brow lower. Moves points forward or back, by where they are on the face."""
    x, y, z = np.abs(p[:, 0]) * 1000, p[:, 1] * 1000, p[:, 2] * 1000
    g = lambda cx, cy, sx, sy: np.exp(-(((x - cx) / sx) ** 2 + ((y - cy) / sy) ** 2) / 2)
    dz = 1.5 * g(30, 33, 11, 8) - 1.6 * g(22, 52, 9, 5) + 1.7 * g(25, 43.5, 11, 3.4) + 1.2 * g(43, 28, 6, 7)
    # From the inner brow to the root of the nose the scan drops 4.5 mm, the base head 7.
    dz = dz + 1.7 * g(12, 36.5, 4.5, 5) - 1.3 * g(13, 49, 7, 5)
    # The soft roll right below the lashes.
    dz = dz + 0.5 * g(29, 25, 9, 2.0) * (z > -14)
    out = p.copy()
    out[:, 2] += dz * 0.001 * smoothstep(z, -60, -36)
    return out


def across(turn):
    """Where an angle round the head falls on the texture: most of it goes to the face."""
    k = 3.2
    inner = 0.5 * np.tanh(k * turn) / np.tanh(k / 2)
    edge = 0.5 * k * (1 - np.tanh(k / 2) ** 2) / np.tanh(k / 2)
    return 0.5 + np.where(np.abs(turn) <= 0.5, inner, np.sign(turn) * (0.5 + edge * (np.abs(turn) - 0.5)))


def widen(points, across, down, up=None):
    """Grow an outline about its middle; up and down may differ."""
    d = points - points.mean(0)
    return points.mean(0) + d * np.stack([np.full(len(d), across), np.where(d[:, 1] < 0, up or down, down)], 1)


def tone(position):
    """Skin without light on it: redder on cheeks, nose and ears, a little less so along the jaw."""
    x, y, z = position.transpose(2, 0, 1) * 1000
    blob = lambda cx, cy, sx, sy: np.exp(-(((np.abs(x) - cx) / sx) ** 2 + ((y - cy) / sy) ** 2) / 2) * smoothstep(z, -70, -30)
    ear = smoothstep(np.abs(x), 66, 74) * smoothstep(-z, 62, 74) * smoothstep(y, -34, -20) * smoothstep(-y, -60, -45)
    jaw = smoothstep(-y, 38, 72) * smoothstep(z, -95, -55)
    cheek, nose = blob(38, -8, 17, 15), blob(0, 2, 11, 10)
    lab = np.stack([SKIN_LAB[0] + 1.2 * blob(0, 45, 26, 18) + 1.0 * blob(0, 20, 7, 14) - 1.5 * cheek - 1.0 * nose - 2.5 * ear,
                    SKIN_LAB[1] + 3.2 * cheek + 2.5 * nose + 5.5 * ear - 2.0 * jaw,
                    SKIN_LAB[2] - 0.5 * cheek - 1.0 * ear + 0.8 * jaw], -1)
    return rgb(np.nan_to_num(lab)).astype(float)


def paint_skin(position, normal, mask, data, marks):
    """The photos themselves, with most of the room's lighting taken out."""
    views = Views()
    total, weight = np.zeros((SIZE, SIZE, 3)), np.zeros((SIZE, SIZE))
    eyes = np.maximum(*[polygon(marks[e], 4) for e in EYES])
    for name in ('front', 'right', 'left'):
        pose = views.pose[name]
        image = cv2.cvtColor(cv2.imread(str(photo_file(name))), cv2.COLOR_BGR2RGB).astype(np.float32) / 255
        q = project(position, pose).astype(np.float32)
        sample = cv2.remap(image, q[..., 0], q[..., 1], cv2.INTER_AREA)
        # Only where the photo shows skin, a little inside the edge.
        skin_only = cv2.erode((views.label[name] == FACE).astype(np.uint8), np.ones((9, 9), np.uint8)).astype(np.float32)
        seen = cv2.remap(cv2.GaussianBlur(skin_only, (0, 0), 3), (q[..., 0]) / 2, (q[..., 1] - TOP) / 2, cv2.INTER_LINEAR)
        towards = Rotation.from_rotvec(pose[:3]).inv().apply([0, 0, 1])
        w = np.clip(normal @ towards, 0, 1) ** 2 * (6 if name == 'front' else 0.35) * seen ** 2
        if name == 'front':
            # The inside edge turns away from the camera. Carry the front
            # colour over that fold instead of exposing the default skin.
            w = np.maximum(w, 6 * eyes * seen ** 2)
        else:
            w *= smoothstep(np.sign(towards[0]) * position[..., 0], 0.02, 0.05)
        total += sample * w[..., None]
        weight += w
    known = np.clip(weight / 0.6, 0, 1) * mask
    photo = total / np.maximum(weight, 1e-6)[..., None]

    # What hair hides on one side is taken from the other, set to that side's own landmarks.
    twin = {105: 334, 63: 293, 66: 296, 159: 386, 145: 374, 33: 263, 133: 362, 50: 280, 205: 425, 129: 358, 172: 397, 234: 454}
    pairs = np.array([(a, b) for a, b in twin.items()] + [(b, a) for a, b in twin.items()])
    here, there = marks[pairs[:, 0]], marks[pairs[:, 1]]
    basis = lambda p: np.stack([np.ones(len(p)), p[:, 0], p[:, 1]], 1)
    k = np.linalg.lstsq(basis(here), there, rcond=None)[0]
    xx, yy = np.meshgrid(np.arange(SIZE), np.arange(SIZE))
    other = (basis(np.stack([xx.ravel(), yy.ravel()], 1)) @ k).reshape(SIZE, SIZE, 2).astype(np.float32)
    flip = lambda x: cv2.remap(x.astype(np.float32), other[..., 0], other[..., 1], cv2.INTER_LINEAR)
    known2 = flip(known) * (1 - known)
    photo = photo * known[..., None] + flip(photo) * known2[..., None]
    known = known + known2
    photo = photo / np.maximum(known, 1e-3)[..., None]

    # Loose strands on the forehead stay out of the skin.
    light = photo @ [0.3, 0.6, 0.1]
    brow_y = marks[[105, 334], 1].mean()
    forehead = smoothstep(-yy, -(brow_y - 25), -(brow_y - 60))
    known = known * (1 - gaussian_filter(smoothstep(-light, -0.47, -0.36) * forehead, 3).clip(0, 1))

    # What to keep of the photos: brows, lids and lashes, nostrils, the grain of the lips. The skin
    # between them is painted, so no stubble, spots or shadows of the room are left on it.
    lips = polygon(marks[LIPS], 5)
    brow_area = np.maximum(*[polygon(widen(marks[top + low[::-1]], 1.10, 1.35), 7) for top, low in BROWS])
    lid_area = np.maximum(*[polygon(widen(marks[e], 1.22, 1.30, 2.1), 9) for e in EYES])
    good = (known * (1 - np.maximum(eyes, lid_area)) * (1 - lips) * (1 - brow_area))[..., None] + 1e-5

    def smooth(x, s, g):
        small = lambda y: cv2.resize(y.astype(np.float32), (512, 512), interpolation=cv2.INTER_AREA)
        g = small(g[..., 0])
        out = np.stack([gaussian_filter(small(x[..., c]) * g, s / 4) for c in range(3)], -1) / np.maximum(gaussian_filter(g, s / 4), 1e-6)[..., None]
        return cv2.resize(out, (SIZE, SIZE), interpolation=cv2.INTER_CUBIC)
    log = np.log(np.maximum(photo, 0.02))
    detail = log - smooth(log, 60, good)
    dark = -(detail @ [0.3, 0.6, 0.1])
    skin = tone(position)
    mix = lambda under, over, alpha: under * (1 - alpha[..., None]) + over * alpha[..., None]

    # The modelling of the nose, evened out between left and right. It is what
    # makes the bridge read as narrow and high; the shadow below the nose is left out.
    x, y, z = position.transpose(2, 0, 1) * 1000
    form = gaussian_filter(np.clip(-dark, -0.7, 0.4), 6)
    form = (form + flip(form)) / 2
    region = smoothstep(-np.abs(x), -np.interp(y, [0, 14, 26], [24, 17, 11]), -np.interp(y, [0, 14, 26], [16, 10, 6])) * smoothstep(y, -9, -3) * smoothstep(-y, -34, -22) * smoothstep(z, -20, -5)
    skin = skin * np.exp(np.clip(form, -0.45, 0.14) * 0.5 * region)[..., None]

    # Brows, lids, lashes, corners and the roll below the eye, from the picture taken in even light.
    # Only its slow changes in brightness are taken out, so faint lines and light parts both stay.
    q = project(position, views.pose['front']).astype(np.float32)
    near = cv2.remap(eye_picture().astype(np.float32) / 255, q[..., 0], q[..., 1], cv2.INTER_LINEAR)
    fine = np.log(np.maximum(near, 0.015))
    bright = fine @ [0.3, 0.6, 0.1]
    x, y, z = position.transpose(2, 0, 1) * 1000
    front_side = mask * smoothstep(z, -28, -20) * smoothstep(normal[..., 2], 0.05, 0.25)
    bare = front_side * smoothstep(-np.abs(x), -66, -60) * smoothstep(y, 6, 10) * smoothstep(-y, -76, -70)
    for _ in range(3):  # what is skin, and not lash, brow or eye
        level = smooth(fine, 42, (bare[..., None] + 1e-5))
        bare = bare * smoothstep(bright - level @ [0.3, 0.6, 0.1], -0.30, -0.12)
    line = fine - level
    grey = (line @ [0.3, 0.6, 0.1])[..., None]
    line = grey + (line - grey) * 0.8
    line = np.sign(line) * np.maximum(np.abs(line) - 0.012, 0)  # pores
    reach = lambda cx, cy, sx, sy: smoothstep(-np.hypot((np.abs(x) - cx) / sx, (y - cy) / sy), -1.0, -0.72)
    brow = np.maximum(*[polygon(widen(marks[top + low[::-1]], 1.16, 1.75), 8) for top, low in BROWS])
    hair = gaussian_filter(smoothstep(gaussian_filter(-(line @ [0.3, 0.6, 0.1]), 3), 0.05, 0.22), 2)
    line = line * (1 + 0.15 * brow * (1 - lid_area))[..., None]
    about = np.maximum(reach(33, 36, 31, 18), brow * hair) * front_side
    line = np.clip(line, -3.2, 0.22) * about[..., None]
    line = line * (1 - 0.35 * smoothstep(-y, -26, -22) * smoothstep(-np.abs(x), -44, -38))[..., None]
    # The thickness of the lids: dark under the upper lashes, wet and a little darker below.
    seen = front_side > 0.9
    nearest = distance_transform_edt(~seen, return_distances=False, return_indices=True)
    for e in EYES:
        ring = marks[e]
        order = np.argsort(ring[:9, 0]), 8 + np.argsort(ring[8:, 0])
        middle = (np.interp(xx, *ring[order[0]].T) + np.interp(xx, *ring[order[1]].T)) / 2
        upper = smoothstep(middle - yy, -3, 3)[..., None]
        rim = polygon(widen(ring, 1.0, 1.0), 1.2)[..., None]
        under = np.minimum(line[tuple(nearest)], -0.25)
        inner = smoothstep(np.abs(xx - ring[8, 0]) / np.ptp(ring[:, 0]), 0.02, 0.45)[..., None]
        line = line * (1 - rim) + rim * (under * (1 - upper) + np.minimum(under, -0.7 - 0.9 * inner) * upper)
    skin = skin * np.exp(line)
    # Nostrils, where the front photo has them, not the shadow they throw on the lip.
    hole = np.zeros_like(dark)
    for (cx, cy), lean in (((966, 1941), 0.24), ((1100, 1941), -0.20)):
        dx, dy = q[..., 0] - cx, q[..., 1] - cy
        along, over = dx * np.cos(lean) + dy * np.sin(lean), dy * np.cos(lean) - dx * np.sin(lean)
        hole = np.maximum(hole, smoothstep(-np.hypot(along / 32, over / 12), -1.12, -0.72))
    skin = mix(skin, rgb((17, 13, 9)), hole * (position[..., 2] > 0) * 0.94)
    # The crease round the wings of the nose, the soft shade below them, and the dip from nose to lip.
    # These belong to the shape; without them the wings run into the cheek and look small.
    def stroke(path, width, blur):
        line = np.zeros((SIZE, SIZE), np.uint8)
        t = np.linspace(0, len(path) - 1, 60)
        points = np.stack([np.interp(t, np.arange(len(path)), gaussian_filter1d(np.array(path)[:, k], 0.6, mode='nearest')) for k in (0, 1)], 1)
        for i in range(59):
            cv2.line(line, *(tuple(int(v * 8) for v in points[j]) for j in (i, i + 1)), 255, max(1, int(width)), cv2.LINE_AA, 3)
        soft = gaussian_filter(line / 255.0, blur)
        return soft / soft.max()
    pixel = np.linalg.norm(marks[129] - marks[358]) / 38.0  # texture pixels in a millimetre, across the nose
    for wing in ((209, 129, 98, 97), (429, 358, 327, 326)):
        path = [marks[i] for i in wing]
        skin = skin * (1 - 0.21 * stroke(path[:3], 0.9 * pixel, 0.95 * pixel))[..., None] ** [0.8, 1.05, 1.1]
        low = [path[1] * 0.35 + path[2] * 0.65 + [0, 0.9 * pixel], path[2] + [0, 1.2 * pixel], path[3] + [0, 0.8 * pixel]]
        skin = skin * (1 - 0.16 * stroke(low, 1.6 * pixel, 1.1 * pixel))[..., None] ** [0.8, 1.05, 1.1]
    dip = [marks[2] + [0, 1.5 * pixel], marks[164], marks[0] - [0, 1.2 * pixel]]
    skin = skin * (1 - 0.10 * stroke(dip, 2.6 * pixel, 1.3 * pixel))[..., None] ** [0.8, 1.05, 1.1]
    # Lips: his colour, evenly lit, with only their fine grain.
    grain = np.clip(detail - np.stack([gaussian_filter(detail[..., c], 14) for c in range(3)], -1), -0.25, 0.18)
    skin = mix(skin, rgb(LIP_LAB) * np.exp(0.6 * grain * known[..., None]), lips)
    # Where the lips meet, and all that lies behind it: dark, so no lit skin shows between them.
    face = data['face']
    ends = face[[78, 308]]
    across = (position[..., 0] - ends[:, 0].mean()) / (np.ptp(ends[:, 0]) / 2)
    middle = face[[13, 14]].mean(0)
    line = middle[1] + (ends[:, 1].mean() - middle[1]) * across ** 2
    front = middle[2] + (ends[:, 2].mean() - middle[2]) * across ** 2
    off = np.abs(position[..., 1] - line)
    seam = smoothstep(-off, -0.0016, -0.0004)
    inner = smoothstep(-off, -0.007, -0.005) * smoothstep(front - position[..., 2], 0.0015, 0.003)
    seam = gaussian_filter(np.maximum(seam, inner) * smoothstep(-np.abs(across), -1.10, -0.99) * (np.abs(position[..., 2] - middle[2]) < 0.05), 1.0)[..., None] * 0.9
    # The small dark hollow at each corner.
    for end in ends:
        aside, down = position[..., 0] - end[0] * 0.95, position[..., 1] - end[1] + 0.0009
        hollow = np.exp(-(aside / 0.0036) ** 2 - (down / 0.0017) ** 2) * (np.abs(position[..., 2] - end[2]) < 0.05)
        seam = np.maximum(seam, 0.8 * hollow[..., None])
    skin = skin * (1 - seam) + np.array([88, 36, 38]) / 255 * seam
    # A soft shade where the fringe rests on the forehead.
    x, y = position[..., 0], position[..., 1]
    edge = np.abs(x + .006) + .63 * (y - .063)
    fringe = smoothstep(y, .050, .075) * smoothstep(position[..., 2], -.041, -.018) * smoothstep(edge, .006, .034)
    skin = skin * (1 - .10 * fringe)[..., None]
    return np.where(mask[..., None], np.clip(skin, 0, 1), 0)


def bleed(image, mask):
    """Carry the colour on past the edge of what was painted, so no seam shows."""
    nearest = distance_transform_edt(~mask, return_distances=False, return_indices=True)
    return image[tuple(nearest)]


def cheek_normals(position, normals):
    """Soften the light-to-shadow transition across the cheeks in both renderers."""
    # In face space (mm), taper below the lids and above the jaw. The inner
    # boundary curves outwards past the nostrils and corners of the mouth.
    x, y, z = (position * 1000).T
    x = np.abs(x)
    inner = 16 + 12 * smoothstep(-y, -12, 20)
    cheek = smoothstep(x, inner, inner + 15)
    cheek *= smoothstep(-y, -25, -16) * smoothstep(y, -64, -22)
    # Follow the receding side of the face but exclude the eye sockets,
    # ears and silhouette, where the hologram needs its grazing highlights.
    cheek *= smoothstep(z + 0.8 * np.maximum(x - 38, 0), -12, -4)
    cheek *= smoothstep(normals[:, 2], 0.24, 0.64)

    # Reduce the vertical tilt a little while retaining the direction
    # around the face.
    result = normals.copy()
    active = cheek > 0
    result[active, 1] *= 1 - 0.35 * cheek[active]
    result[active] /= np.linalg.norm(result[active], axis=1, keepdims=True)
    return result


CHEEK = 0.0025  # metres; how far the soft part of the cheek stands out


def raise_cheeks(p, normals):
    """The soft pad of the cheek, highest level with the mouth and running up beside the nose, with a faint
    fold between it and the mouth. The fitted shape ran flat there from the cheekbone to the chin, and
    the scan is about 3 mm fuller. Lower or stronger than this and the cheek sags."""
    x, y = np.abs(p[:, 0]), p[:, 1]
    fold = 0.020 + 0.013 * np.clip((-0.026 - y) / 0.030, 0, 1)
    pad = np.exp(-(((x - 0.035) / 0.0105) ** 2 + ((y + 0.033) / np.where(y > -0.033, 0.0140, 0.0105)) ** 2) / 2)
    pad = pad * smoothstep(x, fold - 0.004, fold + 0.012)
    # Below the pad, enough to run into the jaw without a step.
    pad = pad + 0.34 * np.exp(-(((x - 0.040) / 0.0090) ** 2 + ((y + 0.060) / 0.0085) ** 2) / 2)
    crease = np.exp(-(((x - fold) / 0.0042) ** 2) / 2) * smoothstep(-y, 0.026, 0.038) * (1 - smoothstep(-y, 0.052, 0.066))
    # The lips stay shut: nothing moves at their corners.
    lips = smoothstep(np.hypot(x - 0.0235, (y + 0.032) * 1.3), 0.0035, 0.0105) * smoothstep(x, 0.022, 0.028)
    out = CHEEK * (pad - 0.24 * crease) * lips * smoothstep(p[:, 2], -0.045, -0.035)
    return p + normals * out[:, None]


OPEN = 0.0007  # metres; how much further the eyes are open than in the photos


def settle_features(p, normals, eyeball=False):
    """Small moves after `portrait`, all in metres. The eyes go a little apart: the photo was taken from close
    by, which draws them together. The wings of the nose get their round lower half, and the lip
    under the nose is a little shorter."""
    x, y, z = np.abs(p[:, 0]), p[:, 1], p[:, 2]
    side = np.sign(p[:, 0])
    if eyeball:
        return p + np.array([0.00045, 0, 0]) * side[:, None]
    front = smoothstep(z, -0.045, -0.030)
    apart = 0.00045 * smoothstep(x, 0.004, 0.015) * smoothstep(-x, -0.062, -0.042) * smoothstep(y, 0.010, 0.022) * smoothstep(-y, -0.080, -0.062)
    # Nose base down, edge of the upper lip up; the line between the lips stays.
    middle = smoothstep(-x, -0.034, -0.021) * smoothstep(z, -0.004, 0.004)
    down = 0.0004 * smoothstep(-y, -0.010, 0.004) * smoothstep(y, -0.0185, -0.0135)
    up = 0.0006 * smoothstep(-y, 0.0165, 0.0240) * smoothstep(y, -0.0325, -0.0265)
    # The point between the nostrils hung lower than the wings.
    tuck = 0.0010 * np.exp(-((x / 0.0055) ** 2 + ((y + 0.0135) / 0.0028) ** 2) / 2) * smoothstep(z, 0.012, 0.016)
    wing = np.exp(-(((x - 0.0165) / 0.0032) ** 2 + ((y + 0.0070) / 0.0042) ** 2) / 2) * smoothstep(z, 0.004, 0.009)
    groove = np.exp(-((x / 0.0024) ** 2) / 2) * smoothstep(-y, 0.0140, 0.0165) * smoothstep(y, -0.0255, -0.0225) * smoothstep(z, 0.010, 0.014)
    # Mostly the upper lid. Corners and brows stay, and the crease goes along with the lid.
    along = np.clip(1 - ((x - 0.0285) / 0.0125) ** 2, 0, 1)
    lids = 0.75 * smoothstep(y, 0.0330, 0.0360) * smoothstep(-y, -0.0520, -0.0390) - 0.25 * smoothstep(-y, -0.0325, -0.0305) * smoothstep(y, 0.0190, 0.0285)
    move = np.stack([side * apart, middle * (up - down) + tuck - 0.0007 * wing + OPEN * along * lids, 0 * x], 1) * front[:, None]
    return p + move + normals * (0.0010 * wing - 0.0006 * groove)[:, None]


FAR = 1.2  # metres; how far off the front photo is made to look taken from


def portrait(p, pose, far=FAR):
    """A face photographed from arm's length and the same face seen from across a room differ: near
    things look larger. This takes the head a little of the way towards the look of the front photo.
    All the way (5 m) made it 2 cm narrower at the ears than the scan, which showed from the side."""
    c = eye(pose)
    depth = np.maximum(p[:, 2], -0.10)  # nothing further back shows from the front
    grow = (c[2] / (c[2] - depth)) * ((far - depth) / far)
    return np.stack([c[0] + (p[:, 0] - c[0]) * grow, c[1] + (p[:, 1] - c[1]) * grow, p[:, 2]], 1)


def build():
    """The head as parts for write_glb, in face space, and the warp that made it."""
    data = np.load(CACHE / 'face.npz')
    warp, solid = build_warp(data)
    v, vt, groups = load_base()
    faces = [f for f in groups['body'] if min(v[f[0], 1]) > 0.565 and np.abs(v[f[0], 0]).max() < 0.13]
    tv, tt = quads_to_tris(faces)
    placed = np.zeros_like(v)
    ids = np.unique(tv)
    index = np.full(len(v), -1)
    index[ids] = np.arange(len(ids))
    fit = Fit(warp(v[ids]), index[tv], warp(data['base'][solid]), data['face'][solid])
    placed[ids] = fit.v
    fit_lids(placed, faces, data['face'][EYES], fit.views.pose['front'])
    placed[ids] = flatten_sockets(placed[ids])
    plain = warp
    warp = lambda p: fit(plain(p))
    # The skin is painted unrolled round the head, face upright in the middle, seam at the back.
    corner = placed[tv.ravel()]
    turn = np.arctan2(corner[:, 0], corner[:, 2] - AXIS).reshape(-1, 3) / (2 * np.pi)
    wraps = np.ptp(turn, axis=1) > 0.5
    turn[wraps] = np.where(turn[wraps] < 0, turn[wraps] + 1, turn[wraps])
    flat = np.stack([across(turn.ravel()), np.maximum((corner[:, 1] - LOW) / (HIGH - LOW), 0.004)], 1)
    uvs, tt = np.unique(flat.round(6), axis=0, return_inverse=True)
    tt = tt.reshape(-1, 3)
    pv, uv, f, source = split_uv(placed, uvs, tv, tt)
    n = smooth_normals(pv, f, source)
    # Nearest the axis first, so where folds overlap the outside is what gets painted.
    out = np.hypot(pv[:, 0], pv[:, 2] - AXIS)[f].mean(1)
    mask, (position, normal) = rasterise(uv, f[np.argsort(out)], pv, n)
    normal /= np.maximum(np.linalg.norm(normal, axis=-1, keepdims=True), 1e-9)
    # Where each landmark falls on the texture.
    face = data['face']
    front = np.where(mask & (normal[..., 2] > 0.05))
    from scipy.spatial import cKDTree
    _, near = cKDTree(position[front]).query(face)
    marks = np.stack([front[1][near], front[0][near]], 1).astype(float)
    skin = bleed(paint_skin(position, normal, mask, data, marks), mask)
    cv2.imwrite(str(CACHE / 'skin.jpg'), cv2.cvtColor((np.clip(skin, 0, 1) * 255).astype(np.uint8), cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 92])
    # Keep the geometric normals for projecting the photos. Only adjust the exported lighting.
    parts = [dict(name='head', v=pv, f=f, uv=uv, n=cheek_normals(pv, n), image=CACHE / 'skin.jpg', base=source)]

    # The eyes come from the same picture as the lids, laid on the eyeballs.
    views = Views()
    image = cv2.cvtColor(eye_picture(), cv2.COLOR_RGB2BGR)
    for side, ring in (('l', EYES[1]), ('r', EYES[0])):
        tv, _ = quads_to_tris(groups[f'helper-{side}-eye'])
        ids = np.unique(tv)
        index = np.full(len(v), -1)
        index[ids] = np.arange(len(ids))
        e = flatten_sockets(warp(v[ids]))
        around = project(face[ring], views.pose['front'])
        middle = around.mean(0)
        lo = np.round(middle - [150, 100]).astype(int)
        crop = image[lo[1]:lo[1] + 200, lo[0]:lo[0] + 300].astype(np.float32) / 255
        inside = np.zeros((200, 300), np.uint8)
        cv2.fillPoly(inside, [np.round(around - lo).astype(np.int32)], 1)
        crop = crop[tuple(distance_transform_edt(inside == 0, return_distances=False, return_indices=True))]
        # Whites a little cleaner, and the small light of the lamp that the front photo has in them.
        pale = smoothstep(crop.mean(-1), 0.28, 0.5)[..., None]
        crop = crop * (1 + 0.22 * pale)
        iris = project(face[[473 if side == 'l' else 468]], views.pose['front'])[0] - lo
        gy, gx = np.mgrid[:200, :300]
        spark = np.exp(-(((gx - iris[0] + 9) / 4.2) ** 2 + ((gy - iris[1] + 12) / 4.6) ** 2) ** 2)[..., None]
        crop = np.clip(crop * (1 - spark) + 0.95 * spark, 0, 1)
        cv2.imwrite(str(CACHE / f'eye-{side}.png'), cv2.resize((crop * 255).astype(np.uint8), (600, 400), interpolation=cv2.INTER_CUBIC))
        uv = (project(e, views.pose['front']) - lo) / [300, 200]
        # The camera was near, so he looked a little inwards. Seen from across the room that is a squint.
        uv[:, 0] += (-2.4 if side == 'l' else 4.8) / 300
        parts.append(dict(name=f'eye-{side}', v=e, f=index[tv], uv=np.clip(uv, 0.002, 0.998), n=smooth_normals(e, index[tv]), image=CACHE / f'eye-{side}.png', roughness=0.2, base=ids))
    # Behind the lips, so the line between them is soft and dark red, not a black gap. A little wider than the
    # mouth, or the inside of the head shows at its corners.
    corners = face[[78, 308]]
    x = np.linspace(-1, 1, 12)
    line = (corners[0] + corners[1]) / 2 + np.outer(x, (corners[1] - corners[0]) / 2 * 1.16)
    lip = face[[13, 14]].mean(0)
    line[:, 2] = lip[2] - 0.007 - (x ** 2) * (lip[2] - corners[:, 2].mean()) * 1.0
    line[:, 1] += (lip[1] - corners[:, 1].mean()) * (1 - x ** 2)
    v = np.concatenate([line + [0, 0.004, 0], line - [0, 0.004, 0]])
    f = np.array([t for i in range(11) for t in ([i, i + 12, i + 1], [i + 1, i + 12, i + 13])])
    parts.append(dict(name='mouth', v=v, f=f, uv=np.zeros((24, 2)), n=np.tile([0, 0, 1.0], (24, 1)), color=(0.11, 0.022, 0.024), base=np.zeros(24, int)))
    return parts, warp, fit


if __name__ == '__main__':
    parts, _, _ = build()
    write_glb(CACHE / 'head.glb', parts)
    c = parts[0]['v']
    print('head box', c.min(0).round(3), c.max(0).round(3))
