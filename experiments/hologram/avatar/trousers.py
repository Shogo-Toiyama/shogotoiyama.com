"""The trousers: loose, straight, washed black denim, as in the scan.

The scan only has them down to the knee, so they are cut like real ones (a hip tube, a curved
crotch seam, two straight legs a little too long) and then hung on the body in a small cloth
simulation. The folds at the crotch, the knees and over the shoes come from that, not from paint.
"""
import hashlib
import inspect

import cv2
from scipy.ndimage import gaussian_filter
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree

from body import NAMES, even, neighbours, pack
from common import *

SEED = 5
HALF = 56      # columns from the middle of the front to the middle of the back, on one side
UNDER = 27     # columns between them along the crotch seam
RING = HALF + 1 + UNDER
HIPS = 17      # rows from the waist to where the legs part
LEGS = 92      # rows from there to the hem
WAIST, PART, FORK = 0.935, 0.80, 0.728  # heights: waist, last hip row, lowest point of the crotch seam
SLACK = 0.022  # how much too long they are
RUB = 0.35  # speed kept where the cloth touches something


def layout():
    """Which vertex sits at each row and column of each side; -1 where a side has none."""
    hips = np.arange(HIPS * 2 * HALF).reshape(HIPS, 2 * HALF)
    seam = hips.size + np.arange(UNDER)
    count = hips.size + UNDER
    grids = []
    for side in (0, 1):
        g = np.full((HIPS + LEGS, RING), -1)
        cols = np.arange(HALF + 1)
        g[:HIPS, :HALF + 1] = hips[:, cols if side == 0 else (2 * HALF - cols) % (2 * HALF)]
        g[HIPS - 1, HALF + 1:] = seam
        g[HIPS:] = count + np.arange(LEGS * RING).reshape(LEGS, RING)
        count += LEGS * RING
        grids.append(g)
    return hips, grids, count


def cut(grids, count):
    """The shape they are sewn to, legs almost straight down."""
    v = np.zeros((count, 3))
    cols = np.arange(HALF + 1) / HALF
    t = np.arange(1, UNDER + 1) / (UNDER + 1)  # back to front
    for g, sign in zip(grids, (1, -1)):
        a = np.pi / 2 - np.pi * cols  # front, outside, back
        for r in range(HIPS):
            y = WAIST + (PART - WAIST) * r / (HIPS - 1)
            rx, rz = np.interp(-y, [-0.935, -0.90, -0.86, -0.80], [0.158, 0.171, 0.182, 0.187]), np.interp(-y, [-0.935, -0.90, -0.86, -0.80], [0.100, 0.114, 0.128, 0.134])
            v[g[r, :HALF + 1]] = np.stack([sign * rx * np.cos(a), np.full(HALF + 1, y), rz * np.sin(a)], 1)
        bow = np.pi * (1 - t)
        v[g[HIPS - 1, HALF + 1:]] = np.stack([0 * t, PART - (PART - FORK) * np.sin(bow) ** 0.62, 0.134 * np.sign(np.cos(bow)) * np.abs(np.cos(bow)) ** 0.75], 1)
        top = v[g[HIPS - 1]]
        angle = np.radians(np.r_[120 - 240 * cols, -120 - 120 * t])
        for i in range(LEGS):
            # The hem is cut a little higher over the instep.
            hem = 0.030 - SLACK + 0.030 * np.exp(-(((np.arange(RING) - 7 + RING / 2) % RING - RING / 2) / 11) ** 2)
            y = top[:, 1] + (hem - top[:, 1]) * (i + 1) / LEGS
            level = PART + (0.030 - SLACK - PART) * (i + 1) / LEGS
            girth = np.interp(-level, [-0.80, -0.70, -0.50, -0.30, 0.0], [0.74, 0.69, 0.605, 0.555, 0.525])
            rx = girth / (2 * np.pi) * 0.93
            rz = girth / (2 * np.pi) * 1.07
            ring = np.stack([sign * (rx + 0.006 + 0.05 * (PART - level) + rx * np.cos(angle)), y, rz * np.sin(angle)], 1)
            w = smoothstep(-level, -PART, -0.66)
            v[g[HIPS + i]] = np.stack([top[:, 0] * (1 - w) + ring[:, 0] * w, y, top[:, 2] * (1 - w) + ring[:, 2] * w], 1)
    return v


# Creases worn into each leg: from (column, height) to (column, height), how high (mm), how wide (mm).
# Columns: 7 is the front, 28 the outside, 49 the back, 70 the inside.
CREASES = [
    # From the crotch over the lap.
    ((1, .845), (22, .885), 3.5, 9), ((1, .815), (27, .835), 5.5, 10), ((0, .785), (27, .780), 6.0, 10), ((-3, .752), (24, .722), 5.5, 11), ((-6, .720), (17, .655), 4.5, 11),
    # Under the seat.
    ((56, .800), (34, .760), 5.0, 11), ((57, .765), (33, .700), 6.0, 12), ((60, .730), (36, .640), 5.0, 12),
    # Down the inside of the thigh.
    ((76, .700), (90, .560), 5.0, 12), ((66, .690), (56, .580), 4.5, 12),
    # Behind the knee, and round to its sides.
    ((38, .575), (62, .560), 6.0, 9), ((35, .535), (60, .530), 7.0, 9), ((37, .495), (63, .505), 7.0, 9), ((36, .455), (60, .470), 6.0, 9), ((31, .520), (18, .555), 4.0, 9), ((66, .500), (78, .545), 4.0, 9),
    # Across the shin, and where the cloth rests on the shoe.
    ((-6, .430), (14, .370), 5.0, 11), ((22, .400), (38, .330), 5.0, 11), ((-10, .320), (12, .270), 5.0, 10), ((44, .310), (64, .260), 5.0, 11), ((4, .235), (30, .200), 6.0, 10), ((-14, .200), (12, .165), 7.0, 9),
    ((32, .175), (60, .150), 6.0, 10), ((-6, .130), (22, .115), 7.0, 9),
]


def crease(rest, grids):
    """Push the creases out of the cut shape, so the cloth has the length for them and falls into them."""
    n = smooth_normals(rest, faces_of(grids))
    out = np.zeros(len(rest))
    rng = np.random.default_rng(4)
    for g in grids:
        ids = g[g >= 0]
        col = np.nonzero(g >= 0)[1]
        y = rest[ids, 1]
        pitch = np.interp(y, [0, .5, .8], [6.3, 7.2, 8.9])  # mm from column to column
        for (c0, y0), (c1, y1), high, wide in CREASES:
            c0, c1, y0, y1 = c0 + rng.uniform(-3, 3), c1 + rng.uniform(-6, 6), y0 + rng.uniform(-.018, .018), y1 + rng.uniform(-.024, .024)
            middle = (c0 + c1) / 2
            away = (col - middle + RING / 2) % RING - RING / 2 
            u, w = away * pitch, (y - (y0 + y1) / 2) * 1000
            du, dw = (c1 - c0) * 7.6, (y1 - y0) * 1000
            long = np.hypot(du, dw)
            along = (u * du + w * dw) / long / (long / 2)
            bow = rng.uniform(-7, 7) * (1 - along ** 2)
            off = (w * du - u * dw) / long - bow
            fade = np.clip(1 - np.abs(along) ** 2.5, 0, 1)
            size = high * rng.uniform(.55, 1.3)
            shape = np.exp(-(off / wide) ** 2) - 0.55 * np.exp(-((off - 1.9 * wide) / wide) ** 2) - 0.35 * np.exp(-((off + 1.9 * wide) / wide) ** 2)
            out[ids] += size * fade * shape
        # Knees push the front out a little.
        knee = (col - 9 + RING / 2) % RING - RING / 2
        out[ids] += 7 * np.exp(-(knee / 11) ** 2 - ((y - .515) / .065) ** 2)
    return rest + n * out[:, None] * .001


def threads(hips, grids):
    """Pairs of points held at a distance: along the cloth, across its squares, and two apart against bending."""
    out = {'stretch': [], 'shear': [], 'bend': [], 'round': []}
    ring = lambda g, k: np.stack([g, np.roll(g, -k, 1)], -1).reshape(-1, 2)
    down = lambda g, k: np.stack([g[:-k], g[k:]], -1).reshape(-1, 2)
    slant = lambda g: [np.stack([g[:-1], np.roll(g[1:], -1, 1)], -1).reshape(-1, 2), np.stack([np.roll(g[:-1], -1, 1), g[1:]], -1).reshape(-1, 2)]
    out['stretch'] += [ring(hips, 1), down(hips, 1)]
    out['shear'] += slant(hips)
    out['bend'] += [ring(hips, 2), down(hips, 2)]
    out['round'] += [ring(hips, 5), np.stack([grids[0][HIPS + 1, HALF + 1:], grids[1][HIPS + 1, HALF + 1:]], -1)]
    for g in grids:
        leg = g[HIPS - 1:]
        out['stretch'] += [ring(leg, 1), down(leg, 1)]
        out['shear'] += slant(leg)
        out['bend'] += [ring(leg[1:], 2), down(g, 2)]
        out['round'] += [ring(leg[1:], 5), down(g, 4)]
    return {k: np.unique(np.sort(np.concatenate([e[(e >= 0).all(1)] for e in v]), 1), axis=0) for k, v in out.items()}


def colour(edges, count):
    """Groups in which no point occurs twice, so each group can be solved at once."""
    used = [set() for _ in range(count)]
    out = np.zeros(len(edges), int)
    for i, (a, b) in enumerate(edges.tolist()):
        c = 0
        while c in used[a] or c in used[b]:
            c += 1
        used[a].add(c), used[b].add(c)
        out[i] = c
    return [np.flatnonzero(out == c) for c in range(out.max() + 1)]


def hang(base, solid):
    """Let them fall on the body. `solid`: points and normals of legs and shoes."""
    hips, grids, count = layout()
    rest = crease(cut(grids, count), grids)
    sets = []
    for kind, soft in (('stretch', 0.0), ('shear', 1.5e-6), ('bend', 2e-6), ('round', 9e-6)):
        e = threads(hips, grids)[kind]
        length = np.linalg.norm(rest[e[:, 0]] - rest[e[:, 1]], axis=1)
        for group in colour(e, count):
            sets.append((e[group, 0], e[group, 1], length[group], soft))
    side = np.zeros(count)
    for g, sign in zip(grids, (1, -1)):
        side[g[HIPS + 2:]] = sign
    # Start round the legs as they stand, shorter than cut.
    p = rest.copy()
    for g, s, sign in zip(grids, ('Left', 'Right'), (1, -1)):
        hip, knee, ankle = (base.joints[s + n] for n in ('UpLeg', 'Leg', 'Foot'))
        q = rest[g[HIPS:]]
        y = np.interp(q[..., 1], [0.030 - SLACK, 0.5, 1], [0.125, 0.56, 1])  # the hem above the shoes, to fall over them
        middle = q[..., 0].mean(1, keepdims=True), q[..., 2].mean(1, keepdims=True)
        w = smoothstep(-y, -0.80, -0.62)
        at = lambda axis: np.interp(y, [ankle[1], knee[1], hip[1]], [ankle[axis], knee[axis], hip[axis]])
        q = np.stack([q[..., 0] + w * (at(0) - middle[0]), y, q[..., 2] + w * (at(2) + 0.012 - middle[1])], -1)
        p[g[HIPS:]] = q
    h = 1 / 600
    rng = np.random.default_rng(SEED)
    p += rng.normal(0, 0.0012, p.shape)
    points, normals, reach = solid
    tree = cKDTree(points)
    pinned = np.unique(hips[:3])
    hold = rest[pinned]
    # Lighter towards the hem, or a long column of cloth would settle too slowly and stretch.
    row = np.zeros(count)
    for g in grids:
        row[g[g >= 0]] = np.nonzero(g >= 0)[0]
    weight = 1.03 ** row
    sets = [(a, b, length, soft / h ** 2 * (weight[a] + weight[b]) / 2) for a, b, length, soft in sets]
    weight[pinned] = 0
    # Nor can any point be further from the waist than the cloth between them is long.
    pairs = np.concatenate([np.stack([a, b], 1) for a, b, _, _ in sets])
    span = np.linalg.norm(rest[pairs[:, 0]] - rest[pairs[:, 1]], axis=1)
    anchors = hips[2, ::14]
    tether = dijkstra(coo_matrix((span, pairs.T), (count, count)).tocsr(), directed=False, indices=anchors) * 1.004
    steps = 1500
    speed = np.zeros_like(p)
    for step in range(steps):
        calm = 0.996 if step < steps * 0.7 else 0.975
        speed[:, 1] -= 9.8 * h
        before = p.copy()
        p = p + np.clip(speed * calm, -2.5, 2.5) * h
        p[pinned] = hold
        for a, b, length, soft in sets:
            d = p[a] - p[b]
            now = np.sqrt((d * d).sum(1)) + 1e-9
            wa, wb = weight[a], weight[b]
            pull = ((now - length) / (wa + wb + soft + 1e-9) / now)[:, None] * d
            p[a] -= wa[:, None] * pull
            p[b] += wb[:, None] * pull
        for a, reached in zip(anchors, tether) if step % 2 else ():
            d = p - rest[a]
            now = np.sqrt((d * d).sum(1)) + 1e-9
            p -= d * (np.clip(now - reached, 0, None) / now)[:, None]
        if step % 4 == 0:
            far, near = tree.query(p)
        deep = reach[near] - ((p - points[near]) * normals[near]).sum(1)
        touch = (deep > 0) & (deep < 0.06) & ((far < 0.03) | (p[:, 1] < 0.84))  # not above where the body is cut off
        p[touch] += deep[touch, None] * normals[near[touch]]
        # Cloth does not pass through cloth.
        if step % 12 == 0:
            pairs = cKDTree(p).query_pairs(0.0065, output_type='ndarray')
            pairs = pairs[np.linalg.norm(rest[pairs[:, 0]] - rest[pairs[:, 1]], axis=1) > 0.022] if len(pairs) else pairs
        if len(pairs):
            d = p[pairs[:, 0]] - p[pairs[:, 1]]
            now = np.linalg.norm(d, axis=1) + 1e-9
            push = (np.clip(0.0065 - now, 0, None) * 0.25 / now)[:, None] * d
            np.add.at(p, pairs[:, 0], push), np.add.at(p, pairs[:, 1], -push)
        cross = side * p[:, 0] < 0.002
        p[cross & (side != 0), 0] = 0.002 * side[cross & (side != 0)]
        low = p[:, 1] < 0.008
        p[low, 1] = 0.008
        p[pinned] = hold
        slow = np.where(touch | low, RUB, 1.0)[:, None]  # rubs on skin, shoes and floor
        speed = (p - before) / h * slow
        if not np.isfinite(p).all():
            raise RuntimeError(f'the cloth blew up at step {step}')
    # Take out the jitter of the last steps, not the folds.
    return even(p, faces_of(grids), 3)


def solid_of(base, shoes):
    """Legs, hips and shoes as points with normals, and how far the cloth stays off each."""
    faces, _ = quads_to_tris(base.groups['body'])
    v = base.v
    low = (v[faces][:, :, 1] < 0.87).all(1) & (np.abs(v[faces][:, :, 0]) < 0.27).all(1)
    weight = base.weights[:, [i for i, n in enumerate(NAMES) if any(k in n for k in ('Arm', 'Hand', 'Shoulder'))]].sum(1)
    low &= (weight[faces] < 0.1).all(1)
    f = faces[low]
    n = smooth_normals(v, faces)
    foot = v[:, 1] < 0.085  # inside the shoes
    f = f[~foot[f].all(1)]
    # Points at the corners, the edges and the middle of each triangle.
    mixes = np.array([[1, 0, 0], [0, 1, 0], [0, 0, 1], [.5, .5, 0], [0, .5, .5], [.5, 0, .5], [1 / 3] * 3])
    p, q = np.einsum('mk,fkd->fmd', mixes, v[f]).reshape(-1, 3), np.einsum('mk,fkd->fmd', mixes, n[f]).reshape(-1, 3)
    p, i = np.unique(p.round(5), axis=0, return_index=True)
    q = q[i]
    reach = np.full(len(p), 0.009)
    for part in shoes:
        p, q, reach = np.concatenate([p, part['v']]), np.concatenate([q, part['n']]), np.r_[reach, np.full(len(part['v']), 0.006)]
    return p, q / np.maximum(np.linalg.norm(q, axis=1, keepdims=True), 1e-9), reach


def draped(base, shoes):
    """The simulation takes a minute, so its result is kept until the cut or the body changes."""
    solid = solid_of(base, shoes)
    code = ''.join(inspect.getsource(f) for f in (layout, cut, crease, threads, hang)) + str((CREASES, SEED, HALF, UNDER, HIPS, LEGS, WAIST, PART, FORK, SLACK, RUB))
    key = hashlib.sha1(code.encode() + np.round(np.concatenate([solid[0], solid[1]]), 4).tobytes()).hexdigest()
    path = CACHE / 'trousers.npz'
    if path.exists():
        kept = np.load(path)
        if str(kept['key']) == key:
            return kept['v']
    v = hang(base, solid)
    np.savez(path, v=v, key=key)
    return v


def faces_of(grids):
    f = np.concatenate([triangles(grids[0]), triangles(grids[1])[:, ::-1]])
    return f[(f >= 0).all(1)]


def triangles(g):
    """Of one side; the hip rows are open at the middle, the leg goes round."""
    a, b, c, d = g[:-1], np.roll(g[:-1], -1, 1), g[1:], np.roll(g[1:], -1, 1)
    f = np.concatenate([np.stack([a, c, b], -1).reshape(-1, 3), np.stack([b, c, d], -1).reshape(-1, 3)])
    return f


def weigh(base, v, side):
    """How far each point follows the hips, a thigh or a shin."""
    names = NAMES
    x, y = v[:, 0], v[:, 1]
    knee = base.joints['LeftLeg'][1]
    thigh = smoothstep(-y, -0.93, -0.72) * (0.55 + 0.45 * smoothstep(-y, -0.80, -0.66))
    shin = smoothstep(-y, -(knee + 0.08), -(knee - 0.08))
    left = np.where(side > 0, 1.0, np.where(side < 0, 0.0, smoothstep(x, -0.04, 0.04)))
    w = np.zeros((len(v), len(names)))
    w[:, names.index('Hips')] = 1 - thigh
    # The front of the hem lies on the shoe and goes some of the way with it.
    foot = .45 * smoothstep(-y, -.15, -.07) * smoothstep(v[:, 2], .02, .08)
    for s, part in (('Left', left), ('Right', 1 - left)):
        w[:, names.index(s + 'UpLeg')] = part * thigh * (1 - shin)
        w[:, names.index(s + 'Leg')] = part * thigh * shin * (1 - foot)
        w[:, names.index(s + 'Foot')] = part * thigh * shin * foot
    return w


def trousers(base, shoes):
    hips, grids, count = layout()
    v = draped(base, shoes)
    side = np.zeros(count)
    for g, sign in zip(grids, (1, -1)):
        side[g[HIPS + 8:]] = sign
    n = smooth_normals(v, faces_of(grids))
    w = weigh(base, v, side)
    V, N, W, UV, F, start = [], [], [], [], [], 0
    for k, (g, sign) in enumerate(zip(grids, (1, -1))):
        # The hem is turned up inside, so the cloth has a thickness there.
        inner = [(0.0022, -1), (0.0030, -2), (0.0032, -4)]
        wide = np.concatenate([g, g[:, :1]], 1)  # the first column again, where the texture ends
        rows = [v[wide]] + [(v[wide[b]] - n[wide[b]] * a)[None] for a, b in inner]
        norm = [n[wide]] + [(-n[wide[b]])[None] for _, b in inner]
        ids = np.concatenate([wide] + [wide[-1:]] * 3)
        rows, norm = np.concatenate(rows), np.concatenate(norm)
        q = np.arange(ids.size).reshape(ids.shape) + start
        q = np.where(ids >= 0, q, -1)
        q[:HIPS - 1, -1] = -1
        a, b, c, d = q[:-1, :-1], q[:-1, 1:], q[1:, :-1], q[1:, 1:]
        f = np.concatenate([np.stack([a, c, b], -1).reshape(-1, 3), np.stack([b, c, d], -1).reshape(-1, 3)])
        f = f[(f >= 0).all(1)]
        V.append(rows.reshape(-1, 3)), N.append(norm.reshape(-1, 3)), W.append(w[ids].reshape(-1, w.shape[1]))
        r, col = np.mgrid[:ids.shape[0], :RING + 1]
        r = np.minimum(r, HIPS + LEGS - 1)
        UV.append(np.stack([(k + 0.004 + 0.992 * col / RING) / 2, 0.002 + 0.996 * r / (HIPS + LEGS - 1)], -1).reshape(-1, 2))
        F.append(f if sign > 0 else f[:, ::-1])
        start += ids.size
    V, N, W, UV, F = (np.concatenate(q) for q in (V, N, W, UV, F))
    used, F = np.unique(F, return_inverse=True)
    F = F.reshape(-1, 3)
    paint(v, n, grids, CACHE / 'trousers.jpg')
    return dict(name='trousers', v=V[used], f=F, uv=UV[used], n=N[used], image=CACHE / 'trousers.jpg', **pack(W[used]))


def paint(v, n, grids, path):
    """Washed black denim: paler where it stands out, darker in the folds; seams, pockets and hems on the pattern."""
    f = faces_of(grids)
    link = neighbours(f, len(v))
    flat = v
    for _ in range(45):
        flat = flat + 0.6 * (link @ flat - flat)
    relief = ((v - flat) * n).sum(1) * 1000
    rng = np.random.default_rng(8)
    h, w = 2048, 1024
    rows = HIPS + LEGS
    noise = lambda sx, sy: (lambda q: q / q.std())(cv2.GaussianBlur(rng.normal(0, 1, (h, w)).astype(np.float32), (0, 0), sx, sigmaY=sy))
    row, col = np.mgrid[:h, :w].astype(np.float32)
    row, col = (row / h - .002) / .996 * (rows - 1), (col / w - .004) / .992 * RING
    high = np.interp(row, [0, HIPS - 1, rows - 1], [WAIST, PART, 0])
    px = lambda c, y: ((.004 + .992 * c / RING) * w, (.002 + .996 * np.interp(-y, [-WAIST, -PART, 0], [0, HIPS - 1, rows - 1]) / (rows - 1)) * h)
    sides = []
    for k, g in enumerate(grids):
        lift = np.where(g >= 0, relief[g], 0)
        lift = cv2.remap(np.concatenate([lift, lift[:, :1]], 1).astype(np.float32), np.clip(col, 0, RING), row, cv2.INTER_CUBIC)
        lines, dark, pale = (np.zeros((h, w), np.uint8) for _ in range(3))

        def seam(points, stitches=(), depth=255, wide=3):
            """A line through (column, height) points, with rows of stitches beside it (mm)."""
            q = np.array(points, float)
            t = np.r_[0, np.cumsum(np.hypot(np.diff(q[:, 0]) * 8, np.diff(q[:, 1]) * 1000))]
            at = np.arange(0, t[-1], 1.0)
            q = np.stack([np.interp(at, t, q[:, 0]), np.interp(at, t, q[:, 1])], 1)
            q = np.stack([gaussian_filter(q[:, i], 5, mode='nearest') for i in (0, 1)], 1)
            side = np.gradient(q, axis=0) * [8, 1000]
            side = np.stack([-side[:, 1], side[:, 0]], 1) / np.maximum(np.linalg.norm(side, axis=1), 1e-6)[:, None]
            draw = lambda image, r, a, b, value, thick: cv2.polylines(image, [np.round(np.stack(px(r[a:b, 0], r[a:b, 1]), 1) * 16).astype(np.int32)], False, int(value), thick, cv2.LINE_AA, 4)
            if depth:
                draw(dark, q, 0, len(q), depth, wide)
            for away in stitches:
                r = q + side * away / [8, 1000]
                for a in range(0, len(r) - 3, 4):
                    draw(lines, r, a, a + 4, 255, 1 if a % 3 else 2)
        seam([(28, WAIST), (28, 0.0)], (), 230)
        seam([(70.5, 0.8), (70.5, 0.0)], (3, 9), 230)
        seam([(0.3, WAIST), (0.3, 0.8)], (-3,) if k else (), 255, 5)
        seam([(HALF, WAIST), (HALF, 0.8)], (3, 9), 255, 5)
        seam([(HALF, 0.8), (RING, 0.8)], (), 255, 5)
        seam([(15, WAIST), (18, .908), (23, .872), (28, .858)], (3, 9), 235)
        # The patch pocket at the back; its bottom runs to a blunt point.
        pocket = [(33.5, .925), (34, .800), (42, .783), (50, .800), (50.5, .925)]
        seam(pocket, (-3, -9), 235, 4)
        cv2.fillPoly(pale, [np.round(np.stack(px(*np.array(pocket).T), 1)).astype(np.int32)], 255)
        if k == 0:  # the fly
            seam([(5, WAIST), (5, .850), (3.6, .826), (0.4, .812)], (0, 6), 0)
        seam([(0, .0125), (RING, .0125)], (0,), 90, 2)
        lines, dark, pale = (cv2.GaussianBlur(q.astype(np.float32) / 255, (0, 0), r) for q, r in ((lines, .5), (dark, 1.0), (pale, 1.5)))
        around = lambda c, r: np.exp(-((((col - c + RING / 2) % RING - RING / 2) / r) ** 2))
        front, back = around(9, 12), around(46, 11)
        worn = front * (.8 * np.exp(-((high - .70) / .13) ** 2) + np.exp(-((high - .50) / .07) ** 2)) + .6 * back * np.exp(-((high - .80) / .09) ** 2) + .35 * around(9, 22) * np.exp(-((high - .30) / .16) ** 2)
        # Yarn: slanted threads, each a little different, and the cloudy fading of the wash.
        twill = np.sin((col / RING * w * .9 + np.arange(h)[:, None] * 1.0) * 2 * np.pi / 5.2) * .5 + noise(.7, 3.2) * .55
        cloud = noise(38, 60) * .6 + noise(9, 16) * .4
        edge = cv2.GaussianBlur(dark, (0, 0), 7)
        pucker = edge * np.clip(noise(5, 3), -2, 2)  # seams shrink and fade in small steps
        ridge, valley = np.clip(lift / 3.0, 0, 1.3), np.clip(-lift / 3.0, 0, 1.3)
        tone = .175 + .013 * cloud + .012 * twill + .038 * worn + .046 * ridge * (.7 + .6 * worn) - .050 * valley + .022 * pucker + .030 * edge + .008 * pale
        tone = tone * (1 - .55 * dark) + .16 * lines
        tone += .045 * smoothstep(-high, -.010, -.002) * (1 + .4 * np.clip(noise(4, 2), -2, 2))
        sides.append(np.clip(tone, .03, 1))
    image = np.concatenate(sides, 1)[..., None] * np.array([.96, .985, 1.05])
    cv2.imwrite(str(path), cv2.cvtColor((np.clip(image, 0, 1) * 255).astype(np.uint8), cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 90])
