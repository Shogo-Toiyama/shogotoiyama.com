"""Step 4. Everything below the chin, and the skeleton.

The jacket, hood and shirt are the scan, smoothed and repainted. Trousers and shoes are new, on
the measured widths. Hands are the base body's, turned to the scan's arms. Space from here on:
metres, floor at 0, the figure in the middle facing +z.
"""
from scipy.ndimage import gaussian_filter1d, median_filter
import cv2
import trimesh
from scipy.sparse import coo_matrix, diags
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation

from common import *

SCAN = PRIVATE / '12_28_2026.glb'
FLOOR, MIDDLE, YAW = -0.50, np.array([0.047, 0, -0.252]), 5.0  # of the scan, in its own space
BASE_FLOOR = 0.8187  # the base body stands this far below its origin

# Base bones gathered into Mixamo's.
def mixamo(name):
    side = {'L': 'Left', 'R': 'Right'}.get(name[-1]) if name[-2:-1] == '.' else ''
    stem = name.split('.')[0]
    if stem.startswith('finger'):
        finger, joint = stem[6:].split('-')
        return f"{side}Hand{['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'][int(finger) - 1]}{joint}"
    for start, bone in [('metacarpal', 'Hand'), ('wrist', 'Hand'), ('lowerarm', 'ForeArm'), ('upperarm', 'Arm'), ('shoulder', 'Shoulder'), ('clavicle', 'Shoulder'),
                        ('upperleg', 'UpLeg'), ('lowerleg', 'Leg'), ('foot', 'Foot'), ('toe', 'ToeBase')]:
        if stem.startswith(start):
            return side + bone
    return {'root': 'Hips', 'pelvis': 'Hips', 'spine05': 'Hips', 'spine04': 'Spine', 'spine03': 'Spine1', 'spine02': 'Spine2', 'spine01': 'Spine2', 'breast': 'Spine2',
            'neck01': 'Neck', 'neck02': 'Neck', 'neck03': 'Neck'}.get(stem, 'Head')


TREE = [('Hips', None), ('Spine', 'Hips'), ('Spine1', 'Spine'), ('Spine2', 'Spine1'), ('Neck', 'Spine2'), ('Head', 'Neck'), ('HeadTop_End', 'Head')]
for s in ('Left', 'Right'):
    TREE += [(s + 'Shoulder', 'Spine2'), (s + 'Arm', s + 'Shoulder'), (s + 'ForeArm', s + 'Arm'), (s + 'Hand', s + 'ForeArm')]
    for finger in ('Thumb', 'Index', 'Middle', 'Ring', 'Pinky'):
        TREE += [(f'{s}Hand{finger}{j}', f'{s}Hand{finger}{j - 1}' if j > 1 else s + 'Hand') for j in (1, 2, 3, 4)]
    TREE += [(s + 'UpLeg', 'Hips'), (s + 'Leg', s + 'UpLeg'), (s + 'Foot', s + 'Leg'), (s + 'ToeBase', s + 'Foot'), (s + 'Toe_End', s + 'ToeBase')]
NAMES = [n for n, _ in TREE]


class Base:
    """The base body standing on the floor, its arms turned to where the scan's are."""

    def __init__(self, arms):
        self.v, self.vt, self.groups = load_base()
        rig, weights = load_rig()
        joint = {n: self.v[ids].mean(0) for n, ids in rig['joints'].items()}
        at = lambda bone, end='head': joint[rig['bones'][bone][end]]
        self.weights = np.zeros((len(self.v), len(NAMES)))
        for bone, pairs in weights.items():
            for i, w in pairs:
                self.weights[int(i), NAMES.index(mixamo(bone))] += w
        self.weights /= np.maximum(self.weights.sum(1, keepdims=True), 1e-9)
        J = {'Hips': at('spine05') + [0, 0.02, 0], 'Spine': at('spine04'), 'Spine1': at('spine03'), 'Spine2': at('spine02'), 'Neck': at('neck01'), 'Head': at('head'),
             'HeadTop_End': np.array([0, 0.912, 0.03])}
        for s, k in (('Left', 'L'), ('Right', 'R')):
            J |= {s + 'Shoulder': at(f'clavicle.{k}'), s + 'Arm': at(f'upperarm01.{k}'), s + 'ForeArm': at(f'lowerarm01.{k}'), s + 'Hand': at(f'wrist.{k}'),
                  s + 'UpLeg': at(f'upperleg01.{k}'), s + 'Leg': at(f'lowerleg01.{k}'), s + 'Foot': at(f'foot.{k}'), s + 'ToeBase': at(f'toe3-1.{k}'), s + 'Toe_End': at(f'toe3-3.{k}', 'tail')}
            for i, finger in enumerate(('Thumb', 'Index', 'Middle', 'Ring', 'Pinky'), 1):
                for j in (1, 2, 3):
                    J[f'{s}Hand{finger}{j}'] = at(f'finger{i}-{j}.{k}')
                J[f'{s}Hand{finger}4'] = at(f'finger{i}-3.{k}', 'tail')
        lift = np.array([0, BASE_FLOOR, 0])
        self.v = self.v + lift
        J = {n: p + lift for n, p in J.items()}
        # Turn each arm bone in turn, carrying everything beyond it.
        moved, joints = self.v.copy(), dict(J)
        for s in ('Left', 'Right'):
            shoulder, elbow, wrist = arms[s]
            turn1 = Rotation.align_vectors([elbow - shoulder], [J[s + 'ForeArm'] - J[s + 'Arm']])[0]
            turn2 = Rotation.align_vectors([wrist - elbow], [J[s + 'Hand'] - J[s + 'ForeArm']])[0]
            place = {s + 'Arm': lambda p: turn1.apply(p - J[s + 'Arm']) + shoulder, s + 'ForeArm': lambda p: turn2.apply(p - J[s + 'ForeArm']) + elbow, s + 'Hand': lambda p: turn2.apply(p - J[s + 'Hand']) + wrist}
            hand = [n for n in NAMES if n.startswith(s + 'Hand')]
            total = np.zeros(len(self.v))
            out = np.zeros_like(self.v)
            for bone, fn in place.items():
                w = self.weights[:, [NAMES.index(n) for n in (hand if bone.endswith('Hand') else [bone])]].sum(1)
                out += fn(self.v) * w[:, None]
                total += w
            moved = np.where(total[:, None] > 0, out + moved * (1 - total[:, None]), moved)
            joints[s + 'Arm'], joints[s + 'ForeArm'] = shoulder, elbow
            for n in hand:
                joints[n] = place[s + 'Hand'](J[n])
        self.v, self.joints = moved, joints
        self.body = np.unique([i for f, _ in self.groups['body'] for i in f])
        self.tree = cKDTree(self.v[self.body])

    def bones(self):
        return [(f'mixamorig:{n}', NAMES.index(p) if p else -1, self.joints[n]) for n, p in TREE]

    def borrow_weights(self, points, count=6):
        d, i = self.tree.query(points, k=count)
        w = 1 / (d + 0.004) ** 2
        return (self.weights[self.body][i] * w[..., None]).sum(1) / w.sum(1)[:, None]


def pack(weights):
    """The four strongest bones of each vertex, as GPUs want them."""
    top = np.argsort(-weights, axis=1)[:, :4]
    w = np.take_along_axis(weights, top, 1)
    return dict(joints=top, weights=w / w.sum(1, keepdims=True))


def neighbours(f, n):
    e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
    a = coo_matrix((np.ones(len(e) * 2), (np.r_[e[:, 0], e[:, 1]], np.r_[e[:, 1], e[:, 0]])), (n, n)).tocsr()
    a.data[:] = 1
    return diags(1 / np.maximum(np.asarray(a.sum(1)).ravel(), 1)) @ a


def even(v, f, rounds, hold=None):
    """Taubin smoothing: takes the wobble out without shrinking."""
    a = neighbours(f, len(v))
    hold = np.zeros(len(v)) if hold is None else hold
    for _ in range(rounds):
        for step in (0.5, -0.53):
            v = v + step * (1 - hold)[:, None] * (a @ v - v)
    return v


def to_body(p, k):
    turn = Rotation.from_euler('y', -YAW, degrees=True)
    p = turn.apply((np.asarray(p) - MIDDLE - [0, FLOOR, 0])) / k
    # He was scanned with his arms held out, which lifts the shoulders. Let them down again.
    p[:, 1] -= 0.011 * smoothstep(np.abs(p[:, 0]), 0.06, 0.17)
    return p


def jacket(base, k):
    scan = trimesh.load(SCAN, force='mesh')
    raw, uv, f = np.array(scan.vertices), np.array(scan.visual.uv), np.array(scan.faces)
    texture = np.asarray(scan.visual.material.baseColorTexture.convert('RGB'))
    size = texture.shape[0]
    texture = cv2.resize(texture, (2048, 2048), interpolation=cv2.INTER_AREA)
    v = to_body(raw, k)
    # Work on places, not on texture corners.
    _, first, source = np.unique(raw.round(6), axis=0, return_index=True, return_inverse=True)
    source = source.ravel()
    p, g = v[first], source[f]

    def colours(image):
        n = image.shape[0]
        at = np.clip((uv * [1, -1] + [0, 1]) * n, 0, n - 1).astype(int)
        c = image[at[:, 1], at[:, 0]] / 255.0
        out = np.zeros((len(p), 3))
        np.add.at(out, source, c)
        return out / np.bincount(source)[:, None]

    # The room was warmer and brighter on one side. White cloth on each side says by how much.
    from head import rasterise
    corner = v[f].reshape(-1, 3)
    plain = cv2.GaussianBlur(texture, (0, 0), 3) / 255.0
    c = colours((plain * 255).astype(np.uint8))
    x, y, z = p.T
    pale = (np.ptp(c, axis=1) < 0.16) & (y > 1.0) & (y < 1.45)
    spots, whites = [], []
    for lo, hi in [(-0.5, -0.34), (-0.34, -0.2), (-0.09, 0.0), (0.0, 0.09), (0.2, 0.34), (0.34, 0.5)]:
        m = pale & (x > lo) & (x < hi) & ((np.abs(x) > 0.15) | (z > 0.05))
        level = c[m].mean(1)
        m2 = level > np.percentile(level, 60)
        spots.append((lo + hi) / 2)
        whites.append(np.median(c[m][m2], axis=0))
    whites = np.array(whites)
    print('white across the body', dict(zip(np.round(spots, 2), whites.round(2).tolist())))
    _, (place,) = rasterise(uv * [1, -1] + [0, 1], f, v[:, :1], size=1024)
    place = cv2.resize(place, (2048, 2048), interpolation=cv2.INTER_NEAREST)
    white = np.stack([np.interp(place, spots, cv2.GaussianBlur(whites[:, k:k + 1], (1, 3), 0.8).ravel()) for k in range(3)], -1)
    balanced = np.clip(texture / 255.0 * (np.array([0.90, 0.90, 0.90]) / np.maximum(white, 0.2)), 0, 1.3)
    c = colours((np.clip(cv2.GaussianBlur(balanced, (0, 0), 3) / 1.3, 0, 1) * 255).astype(np.uint8)) * 1.3
    # Skin is redder than any of the cloth.
    warm = (c[:, 0] - c[:, 1]) / np.maximum(c.sum(1), 0.05)
    a = neighbours(g, len(p))
    for _ in range(2):
        warm = a @ warm
    neck = np.hypot(x - 0.0, z - 0.045)
    skin = (warm > SKIN_WARMTH) & (y > 1.30) & (neck < 0.13)
    head = (y > 1.475) & (neck < 0.115 + 0.4 * (y - 1.475)) & ((c.max(1) < 0.42) | (warm > 0.07)) | (y > 1.56)
    legs = y < HEM
    wrists = np.zeros(len(p), bool)
    for s in ('Left', 'Right'):
        elbow, wrist = base.joints[s + 'ForeArm'], base.joints[s + 'Hand']
        along = (p - elbow) @ (wrist - elbow) / np.sum((wrist - elbow) ** 2)
        wrists |= (along > 0.90) & (np.sign(wrist[0]) * x > 0.3)
    drop = skin | head | legs | wrists
    keep = ~drop[g].any(1)
    # Only the one large piece; scraps go.
    pieces = trimesh.graph.connected_component_labels(trimesh.graph.face_adjacency(g[keep]), node_count=keep.sum())
    f, g = f[keep][pieces == np.argmax(np.bincount(pieces))], g[keep][pieces == np.argmax(np.bincount(pieces))]
    p = even(p, g, 14)
    # The cut edges are ragged: settle them along their own line.
    edges = np.sort(np.concatenate([g[:, [0, 1]], g[:, [1, 2]], g[:, [2, 0]]]), axis=1)
    unique, count = np.unique(edges, axis=0, return_counts=True)
    rim = unique[count == 1]
    on = np.unique(rim)
    line = coo_matrix((np.ones(len(rim) * 2), (np.r_[rim[:, 0], rim[:, 1]], np.r_[rim[:, 1], rim[:, 0]])), (len(p), len(p))).tocsr()
    degree = np.asarray(line.sum(1)).ravel()
    for _ in range(25):
        q = (line @ p) / np.maximum(degree, 1)[:, None]
        p[on] = 0.5 * p[on] + 0.5 * q[on]
    p = even(p, g, 3)

    # The cloth follows the body under it, evenly; it does not turn with the head or the thighs.
    w = base.borrow_weights(p)
    col = NAMES.index
    for n, to, share in [('Head', 'Spine2', 1), ('Neck', 'Spine2', 0.75), ('LeftUpLeg', 'Hips', 0.8), ('RightUpLeg', 'Hips', 0.8)]:
        w[:, col(to)] += w[:, col(n)] * share
        w[:, col(n)] *= 1 - share
    for s in ('Left', 'Right'):
        for n in [n for n in NAMES if n.startswith(s + 'Hand')]:
            w[:, col(s + 'ForeArm')] += w[:, col(n)]
            w[:, col(n)] = 0
    a = neighbours(g, len(p))
    for _ in range(30):
        w = 0.5 * w + 0.5 * (a @ w)

    # Colour: lit evenly, whites white, flattened into clean areas.
    image = np.clip(balanced, 0, 1.25) ** 0.9
    small = np.clip(image, 0, 1).astype(np.float32)
    for _ in range(3):
        small = cv2.bilateralFilter(small, 9, 0.10, 6)
    luma = small @ np.array([0.3, 0.6, 0.1], np.float32)
    # Denim is one blue, whatever light fell on it; white cloth is white.
    chest = 1 - smoothstep(np.abs(place), 0.196, 0.222)
    denim = ((1 - smoothstep(luma, 0.50, 0.78)) * chest)[..., None]
    small = small * (1 - 0.8 * denim) + luma[..., None] * 0.9 * DENIM * 0.8 * denim
    # Sleeves are all white: their shadows are the room's, so lift them.
    sleeve = (1 - chest)[..., None]
    small = small * (1 - sleeve) + (0.42 + 0.52 * np.clip(luma, 0, 1))[..., None] * sleeve
    luma = small @ np.array([0.3, 0.6, 0.1])
    pale = smoothstep(luma, 0.55, 0.8)[..., None]
    small = small * (1 - 0.75 * pale) + luma[..., None] * 0.75 * pale
    cv2.imwrite(str(CACHE / 'jacket.jpg'), cv2.cvtColor((np.clip(small, 0, 1) * 255).astype(np.uint8), cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 90])

    used, index = np.unique(f, return_inverse=True)
    f = index.reshape(-1, 3)
    src = source[used]
    out_uv = uv[used] * [1, -1] + [0, 1]
    # Close the pinholes of the scan, each in the colour of its own edge.
    g = src[f]
    edges = np.concatenate([np.stack([g[:, [a, b]], f[:, [a, b]]], 1) for a, b in ((0, 1), (1, 2), (2, 0))])
    _, back, times = np.unique(np.sort(edges[:, 0], 1), axis=0, return_inverse=True, return_counts=True)
    rim = edges[times[back.ravel()] == 1]
    count, label = connected_components(coo_matrix((np.ones(len(rim)), rim[:, 0].T), (len(p), len(p))), directed=False)
    for c in np.unique(label[rim[:, 0, 0]]):
        loop = rim[label[rim[:, 0, 0]] == c]
        if len(loop) > 25:
            continue
        start = len(src)
        src = np.r_[src, loop[:, 0, 0], len(p)]
        out_uv = np.concatenate([out_uv, np.tile(out_uv[loop[0, 1, 0]], (len(loop) + 1, 1))])
        p, w = np.concatenate([p, p[loop[:, 0, 0]].mean(0)[None]]), np.concatenate([w, w[loop[0, 0, 0]][None]])
        index = {place: start + i for i, place in enumerate(loop[:, 0, 0])}
        f = np.concatenate([f, [[index[b], index[a], start + len(loop)] for a, b in loop[:, 0] if a in index and b in index]])
    return dict(name='jacket', v=p[src], f=f, uv=out_uv, n=smooth_normals(p[src], f, np.unique(src, return_inverse=True)[1]), image=CACHE / 'jacket.jpg', **pack(w[src]))


SKIN_WARMTH = 0.095
OPENING = (-0.074, 0.008)  # of the jacket at the hem, across the body
DENIM = np.array([0.84, 1.00, 1.36])
HEM = 0.925  # below this the scan is trousers
# From where the base would carry its head. Measured on the photos: chin to neckline 9 cm, not 7,
# and the front of the neck 4 cm behind the front of the chin's underside, not 6.
HEAD_SHIFT = np.array([0.0, 0.016, -0.020])
COLUMNS = 48


def tube(rings, uv_rows, closed=True):
    """A surface through rings of points, first ring to last."""
    rings = np.asarray(rings)
    n, m = rings.shape[:2]
    if closed:
        rings = np.concatenate([rings, rings[:, :1]], 1)
        m += 1
    uv = np.stack(np.broadcast_arrays(np.linspace(0, 1, m)[None], np.asarray(uv_rows)[:, None]), -1).reshape(-1, 2)
    f = []
    for i in range(n - 1):
        for k in range(m - 1):
            a, b = i * m + k, i * m + k + 1
            f += [[a, b, a + m], [b, b + m, a + m]]
    v = rings.reshape(-1, 3)
    same = np.arange(len(v)).reshape(n, m)
    if closed:
        same[:, -1] = same[:, 0]
    return v, np.array(f), uv, same.ravel()


def knit(path):
    """Ribbed white knit for the cuffs, plain for the rest."""
    x = np.arange(512) / 512
    rib = 0.86 + 0.07 * np.sin(2 * np.pi * 26 * x)
    y = np.linspace(0, 1, 64)[:, None]
    image = np.repeat((rib[None] * (1 - 0.12 * np.exp(-((y / 0.08) ** 2)) - 0.12 * np.exp(-(((y - 1) / 0.08) ** 2))))[..., None], 3, -1)
    cv2.imwrite(str(path), (np.clip(image, 0, 1) * 255).astype(np.uint8))


def collar(base, jacket, head):
    """The shirt's neckband and the hood's lining. Cuts the skin below the band and the scan inside it."""
    axis_z = base.joints['Neck'][2] + 0.012
    turn = np.linspace(-np.pi, np.pi, 73)[:-1]
    slope = lambda t: (1 - np.cos(t)) / 2  # 0 in front, 1 behind
    height = lambda t: 1.412 + 0.060 * smoothstep(slope(t), 0.02, 0.62)
    around = lambda x, s: gaussian_filter1d(x, s, axis=0, mode='wrap')
    polar = lambda p: (np.arctan2(p[:, 0], p[:, 2] - axis_z), np.hypot(p[:, 0], p[:, 2] - axis_z))
    ray = np.stack([np.sin(turn), 0 * turn, np.cos(turn)], 1)

    def reach(part, below):
        start = np.stack([0 * turn, height(turn) - below, np.full(72, axis_z)], 1)
        hit, which, _ = trimesh.Trimesh(part['v'], part['f'], process=False).ray.intersects_location(start, ray, multiple_hits=False)
        out = np.full(72, np.nan)
        out[which] = polar(hit)[1]
        return out

    skin, cloth = reach(head, 0), reach(jacket, 0.014)
    print(f'at the neckband: skin at {np.isfinite(skin).sum()} and scan at {np.isfinite(cloth).sum()} of 72 angles')
    known = np.isfinite(skin)
    skin = median_filter(np.interp(turn, turn[known], skin[known], period=2 * np.pi), 5, mode='wrap')
    # Its upper edge lies on the neck, its lower edge on the scan's shirt.
    cloth = np.clip(np.where(np.isfinite(cloth) & (np.abs(turn) < 1.0), cloth, skin + 0.008), skin + 0.004, skin + 0.034)
    skin, cloth = around(skin, 2), around(median_filter(cloth, 5, mode='wrap'), 2)
    radius = lambda t: np.interp(t, turn, skin, period=2 * np.pi)

    angle, r = polar(head['v'])
    under = (head['v'][:, 1] < height(angle) - 0.012) | ((head['v'][:, 1] < height(angle) + 0.03) & (r > radius(angle) + 0.008))
    head['f'] = head['f'][~under[head['f']].any(1)]
    # Tuck the skin's edge in behind the band.
    drop = head['v'][:, 1] - height(angle)
    tuck = 0.0045 * smoothstep(-drop, 0.000, 0.006) * smoothstep(drop, -0.040, -0.020) * (r < radius(angle) + 0.02)
    head['v'][:, 0] -= np.sin(angle) * tuck
    head['v'][:, 2] -= np.cos(angle) * tuck
    angle, r = polar(jacket['v'])
    inside = (jacket['v'][:, 1] > height(angle) - 0.006) & (angle > -1.30) & (angle < 0.95) & (r < radius(angle) + np.where(angle < 0, 0.016, 0.012))
    inside |= (jacket['v'][:, 1] > height(angle) - 0.030) & (np.abs(angle) < 0.95) & (r < radius(angle) + 0.003)
    jacket['f'] = jacket['f'][~inside[jacket['f']].any(1)]

    one = lambda n, bone: np.eye(len(NAMES))[[NAMES.index(bone)] * n]
    def ring(out, up):
        r = skin + (cloth - skin) * smoothstep(-up, -0.004, 0.014) + out
        return np.stack([np.sin(turn) * r, height(turn) + up, axis_z + np.cos(turn) * r], 1)

    band = [(-0.002, 0.002), (0.0005, 0.0035), (0.0018, 0.0025), (0.0024, -0.001), (0.0026, -0.006), (0.0026, -0.011), (0.0016, -0.0145), (-0.002, -0.015)]
    v, f, uv, same = tube([ring(*p) for p in band], np.linspace(0, 1, len(band)))
    parts = [dict(name='neckband', v=v, f=f, uv=uv * [0, 1] + [0.01, 0], n=smooth_normals(v, f, same), image=CACHE / 'knit.png', **pack(one(len(v), 'Spine2') * 0.6 + one(len(v), 'Neck') * 0.4))]

    # The shirt goes on under the jacket, so nothing can be seen through beside the band.
    ahead = smoothstep(np.cos(turn), 0.45, 0.85)
    edge = np.stack([np.sin(turn), 0 * turn, np.cos(turn)], 1)
    rings = []
    for s in np.linspace(0, 1, 7):
        out = 0.0005 + (0.046 * (1 - ahead) - 0.001 * ahead) * s
        rr = around(cloth, 2) + out
        y = height(turn) - 0.012 - (0.034 * (1 - ahead) + 0.016 * ahead) * s ** 1.15
        rings.append(np.array([0, 0, axis_z]) + edge * rr[:, None] + np.stack([0 * turn, y, 0 * turn], 1))
    # Everywhere a little under the jacket, seen from above and from the middle outwards.
    over = trimesh.Trimesh(jacket['v'], jacket['f'], process=False).ray

    def room(start, way):
        hit, which, _ = over.intersects_location(start, way, multiple_hits=False)
        out = np.full(len(start), np.inf)
        out[which] = np.linalg.norm(hit - start[which], axis=1)
        return out
    for i in range(1, 7):
        q = rings[i]
        roof = 1.6 - room(np.stack([q[:, 0], np.full(72, 1.6), q[:, 2]], 1), np.tile([0, -1.0, 0], (72, 1)))
        level = np.minimum(q[:, 1], np.where(np.isfinite(roof), roof, 9) - 0.008)
        far = np.hypot(q[:, 0], q[:, 2] - axis_z)
        far = np.minimum(far, room(np.stack([0 * turn, level, np.full(72, axis_z)], 1), edge) - 0.009)
        far = np.minimum(far, np.minimum(np.roll(far, 1), np.roll(far, -1)) + 0.004)  # nor beside a fold
        level, far = np.minimum(level, around(level, 1.5)), np.minimum(far, around(far, 1.5))
        rings[i] = np.stack([edge[:, 0] * far, level, axis_z + edge[:, 2] * far], 1)
    v, f, uv, same = tube(rings, np.full(7, 0.5))
    # Lit like the scan's shirt it runs into, or the join would show as a V on the chest.
    _, beside = cKDTree(jacket['v']).query(v, k=12)
    lit = jacket['n'][beside].mean(1) * np.array([.6, 1, 1]) + [0, .25, .15]
    lit /= np.linalg.norm(lit, axis=1, keepdims=True)
    if (smooth_normals(v, f, same) * lit).sum() < 0:
        f = f[:, ::-1]
    parts.append(dict(name='shirt', v=v, f=f, uv=np.zeros((len(v), 2)), n=lit, color=(0.80, 0.795, 0.79), **pack(one(len(v), 'Spine2'))))

    # From the hood's rim in and down to the band, so no gap shows between them.
    a = np.linspace(np.radians(60), np.radians(296), 72)
    t = (a + np.pi) % (2 * np.pi) - np.pi
    q = jacket['v'][np.unique(jacket['f'])]
    q = q[(q[:, 1] > 1.40) & (np.abs(q[:, 0]) < 0.15)]
    hood_a, hood_r = polar(q)
    rim = np.full((72, 2), np.nan)
    for i, at in enumerate(t):
        m = (np.abs((hood_a - at + np.pi) % (2 * np.pi) - np.pi) < 0.08) & (hood_r < radius(at) + 0.06)
        if m.sum() > 4:
            top = m & (q[:, 1] >= np.percentile(q[m, 1], 92))
            rim[i] = hood_r[top].mean(), q[top, 1].mean()
    known = np.isfinite(rim[:, 0])
    print(f'hood rim found at {known.sum()} of 72 angles')
    rim = np.stack([np.interp(np.arange(72), np.flatnonzero(known), rim[known, j]) for j in range(2)], 1)
    rim = gaussian_filter1d(median_filter(rim, (9, 1), mode='nearest'), 2.5, axis=0, mode='nearest')
    low_r, low_y = radius(t) + 0.004, height(t) - 0.010
    rings = []
    # Both ends run out along the band instead of standing up as flaps.
    end = smoothstep(np.minimum(np.arange(72), np.arange(72)[::-1]), 0, 14)
    for s in np.linspace(0, 1, 8):
        rr = low_r + (np.maximum(rim[:, 0] - 0.004, low_r) - low_r) * s * end
        y = low_y + (np.maximum(rim[:, 1] - 0.004, low_y) - low_y) * s ** 1.4 * end
        rings.append(np.stack([np.sin(a) * rr, y, axis_z + np.cos(a) * rr], 1))
    v, f, uv, same = tube(rings, np.full(8, 0.5), closed=False)
    parts.append(dict(name='lining', v=v, f=f, uv=uv * [0, 1] + [0.01, 0], n=smooth_normals(v, f, same), image=CACHE / 'knit.png', **pack(one(len(v), 'Spine2') * 0.8 + one(len(v), 'Neck') * 0.2)))
    return parts


def trimmings(base, jacket, head):
    """Clean edges where the scan's are torn: ribbed cuffs, the hood's lining, the shirt's hem."""
    knit(CACHE / 'knit.png')
    out = []
    one = lambda n, bone: np.eye(len(NAMES))[[NAMES.index(bone)] * n]
    for s in ('Left', 'Right'):
        elbow, wrist = base.joints[s + 'ForeArm'], base.joints[s + 'Hand']
        axis = (wrist - elbow) / np.linalg.norm(wrist - elbow)
        side = np.cross(axis, [0, 0, 1])
        side /= np.linalg.norm(side)
        up = np.cross(side, axis)
        length = np.linalg.norm(wrist - elbow)
        # Fit the cuff to the end of the sleeve and to the wrist inside it.
        v = jacket['v']
        along = (v - elbow) @ axis / length
        end = v[(along > 0.80) & (along < 0.88) & (np.abs(v[:, 0]) > 0.3)]
        off = end - elbow - ((end - elbow) @ axis)[:, None] * axis
        middle = np.array([(off @ side).min() + (off @ side).max(), (off @ up).min() + (off @ up).max()]) / 2
        a = np.linspace(0, 2 * np.pi, 36, endpoint=False)
        rings = []
        for t, r, shift in [(0.80, 0.034, 1), (0.815, 0.047, 1), (0.84, 0.051, 0.9), (0.90, 0.046, 0.55), (0.955, 0.041, 0.25), (0.985, 0.040, 0.1), (0.995, 0.037, 0.1), (0.985, 0.032, 0.1), (0.93, 0.030, 0.2)]:
            centre = elbow + axis * length * t + (side * middle[0] + up * middle[1]) * shift
            rings.append(centre + np.cos(a)[:, None] * side * r + np.sin(a)[:, None] * up * r * 0.92)
        v, f, uv, same = tube(rings, [0, 0.05, 0.15, 0.4, 0.7, 0.85, 0.95, 1, 1])
        out.append(dict(name=f'cuff-{s}', v=v, f=f, uv=uv, n=smooth_normals(v, f, same), image=CACHE / 'knit.png', **pack(one(len(v), s + 'ForeArm'))))
    out += collar(base, jacket, head)
    # The shirt's hem, just inside the jacket's opening.
    v0 = jacket['v']
    x = np.linspace(OPENING[0] - 0.012, OPENING[1] + 0.012, 14)
    front = [np.percentile(v0[(np.abs(v0[:, 0] - q) < 0.012) & (v0[:, 1] > 0.94) & (v0[:, 1] < 0.99) & (v0[:, 2] > 0), 2], 60) for q in x]
    # Over the ragged edge of the scan's shirt, and tucked under the jacket at both sides.
    z = np.minimum(gaussian_filter1d(front, 1.0, mode='nearest'), 0.134) - 0.010 * np.abs(np.linspace(-1, 1, 14)) ** 4
    rings = [np.stack([x, np.full(14, y), z + d], 1) for y, d in [(0.985, -0.010), (0.974, 0.0010), (0.963, 0.0085), (0.940, 0.0085), (0.920, 0.0050), (0.906, 0.003), (0.902, 0.0005), (0.907, -0.004), (0.93, -0.006)]]
    v, f, uv, same = tube(rings, np.full(9, 0.5), closed=False)
    _, i = cKDTree(v0).query(v)
    out.append(dict(name='shirt-hem', v=v, f=f, uv=uv * [0, 1] + [0.01, 0], n=smooth_normals(v, f, same), color=(0.78, 0.78, 0.76), joints=jacket['joints'][i], weights=jacket['weights'][i]))
    return out


def waistband(jacket):
    """The jacket's own hem band, made new: the scan's lower edge is ragged."""
    v = jacket['v']
    near = (v[:, 1] > 0.94) & (v[:, 1] < 1.0) & (np.abs(v[:, 0]) < 0.27)
    q = v[near]
    centre = np.array([(q[:, 0].min() + q[:, 0].max()) / 2, (q[:, 2].min() + q[:, 2].max()) / 2])
    angle = np.arctan2(q[:, 0] - centre[0], q[:, 2] - centre[1])
    radius = np.hypot(q[:, 0] - centre[0], q[:, 2] - centre[1])
    bins = np.linspace(-np.pi, np.pi, 73)
    outer = np.array([np.percentile(radius[(angle >= a) & (angle < b)], 88) if ((angle >= a) & (angle < b)).any() else np.nan for a, b in zip(bins, bins[1:])])
    mid = (bins[:-1] + bins[1:]) / 2
    outer = np.interp(mid, mid[np.isfinite(outer)], outer[np.isfinite(outer)])
    kernel = np.exp(-np.arange(-4, 5) ** 2 / 6.0)
    outer = np.convolve(np.r_[outer[-4:], outer, outer[:4]], kernel / kernel.sum(), 'valid')
    # Open at the front, where the shirt shows.
    opening = [np.arctan2(x - centre[0], 0.13) for x in OPENING]
    a = np.linspace(opening[1], opening[0] + 2 * np.pi, 110)
    r = np.interp((a + np.pi) % (2 * np.pi) - np.pi, np.r_[mid[-1] - 2 * np.pi, mid, mid[0] + 2 * np.pi], np.r_[outer[-1], outer, outer[0]])
    # Down the inside, round the bottom, up the outside.
    profile = [(-0.002, 0.958), (-0.003, 0.906), (0.001, 0.900), (0.005, 0.902), (0.0065, 0.915), (0.0065, 0.940), (0.005, 0.951), (0.000, 0.957)]
    points, uv = [], []
    for i, (angle_, rad) in enumerate(zip(a, r)):
        for j, (dr, y) in enumerate(profile):
            points.append([centre[0] + np.sin(angle_) * (rad + dr), y, centre[1] + np.cos(angle_) * (rad + dr)])
            uv.append([i / 109 * 8, 1 - (y - 0.900) / 0.058])
    n, m = len(a), len(profile)
    f = []
    for i in range(n - 1):
        for j in range(m - 1):
            p, s = i * m + j, (i + 1) * m + j
            f += [[p, s, p + 1], [p + 1, s, s + 1]]
    for end in (0, (n - 1) * m):
        f += [[end, end + j, end + j + 1] for j in range(1, m - 1)]
    points, f = np.array(points), np.array(f)
    _, i = cKDTree(v).query(points)
    rng = np.random.default_rng(5)
    noise = cv2.GaussianBlur(rng.normal(0, 1, (128, 256)).astype(np.float32), (0, 0), 2.2)
    noise /= np.abs(noise).max()
    y = np.linspace(0, 1, 128)[:, None]
    stitch = sum(np.exp(-(((y - at) / 0.018) ** 2)) for at in (0.16, 0.84)) * (np.sin(np.arange(256) * 2 * np.pi / 16)[None] > -0.3)
    luma = 0.36 + 0.09 * noise + 0.22 * stitch - 0.10 * (np.exp(-((y / 0.05) ** 2)) + np.exp(-(((y - 1) / 0.05) ** 2)))
    image = luma[..., None] * (DENIM * (1 - 0.6 * stitch[..., None]) + np.array([1.15, 1.0, 0.8]) * 0.6 * stitch[..., None])
    cv2.imwrite(str(CACHE / 'band.png'), cv2.cvtColor((np.clip(image, 0, 1) * 255).astype(np.uint8), cv2.COLOR_RGB2BGR))
    return dict(name='waistband', v=points, f=f, uv=np.array(uv), n=smooth_normals(points, f), image=CACHE / 'band.png', joints=jacket['joints'][i], weights=jacket['weights'][i])


def lasts(base):
    """Plain shoe shapes, not shown: what the trousers were hung over. Changing them changes how the
    hem falls, so the shoes that are shown (`shoes`) are made to fit inside these instead."""
    out = []
    for s, sign in (('Left', 1), ('Right', -1)):
        ankle, ball = base.joints[s + 'Foot'], base.joints[s + 'ToeBase']
        ahead = (ball - ankle) * [1, 0, 1]
        ahead /= np.linalg.norm(ahead)
        across = np.array([ahead[2], 0, -ahead[0]])  # to his left
        heel = ankle * [1, 0, 1] - ahead * 0.066
        length = 0.292
        place = lambda a, b, y: heel + ahead * a + across * b + np.array([0, y, 0])
        t = (1 - np.cos(np.pi * np.linspace(0.0, 1, 40))) / 2
        wide = np.interp(t, [0, 0.25, 0.45, 0.65, 0.8, 1], [0.036, 0.037, 0.039, 0.047, 0.050, 0.050])
        # Round at both ends: a tighter curve at the heel, a wide one at the toe.
        ends = np.sqrt(np.clip(1 - np.clip(1 - t / 0.12, 0, 1) ** 2, 0, 1)) * np.sqrt(np.clip(1 - np.clip((t - 0.76) / 0.24, 0, 1) ** 2.4, 0, 1))
        # The inner edge is straighter than the outer.
        lean = np.interp(t, [0, 0.45, 0.7, 1], [0, 0.003, 0.000, -0.008]) * sign
        top = np.interp(t, [0, 0.04, 0.12, 0.30, 0.42, 0.62, 0.8, 0.93, 1], [0.060, 0.088, 0.096, 0.100, 0.098, 0.082, 0.064, 0.052, 0.034])
        smooth = lambda q: np.convolve(np.pad(q, 2, mode='edge'), np.ones(5) / 5, 'valid')
        wide, top = smooth(wide) * np.maximum(ends, 0.02), smooth(top)
        spring = 0.014 * smoothstep(t, 0.75, 1) ** 1.5  # the toe lifts
        for part in ('sole', 'upper'):
            sides = 20
            v, w = [], []
            for i in range(len(t)):
                if part == 'sole':
                    a = np.linspace(0, 2 * np.pi, sides, endpoint=False)
                    b = (wide[i] + 0.005) * np.sign(np.cos(a)) * np.abs(np.cos(a)) ** 0.35 * sign
                    y = 0.016 + 0.016 * np.sign(np.sin(a)) * np.abs(np.sin(a)) ** 0.35 + spring[i]
                else:
                    a = np.linspace(-0.25, np.pi + 0.25, sides)
                    b = wide[i] * np.cos(a) * (1 - 0.18 * np.clip(np.sin(a), 0, 1)) * sign
                    y = 0.026 + spring[i] + (top[i] - 0.026) * np.sign(np.sin(a)) * np.abs(np.sin(a)) ** 0.75
                along = t[i] * (length + (0.004 if part == 'sole' else -0.004))
                v += [place(along, bb + lean[i], yy) for bb, yy in zip(b, y)]
                toe = smoothstep(t[i], 0.62, 0.78)
                row = np.zeros((sides, len(NAMES)))
                row[:, NAMES.index(s + 'Foot')], row[:, NAMES.index(s + 'ToeBase')] = 1 - toe, toe
                w.append(row)
            n = len(t)
            v += [np.mean(v[:sides], 0), np.mean(v[-sides:], 0)]
            w += [w[0][:1], w[-1][:1]]
            f = []
            for i in range(n - 1):
                for k in range(sides if part == 'sole' else sides - 1):
                    a, b = i * sides + k, i * sides + (k + 1) % sides
                    f += [[a, a + sides, b], [b, a + sides, b + sides]]
            for k in range(sides if part == 'sole' else sides - 1):
                f += [[n * sides, k, (k + 1) % sides], [n * sides + 1, (n - 1) * sides + (k + 1) % sides, (n - 1) * sides + k]]
            v, f = np.array(v), np.array(f)
            f = f[:, ::-1] if sign < 0 else f
            out.append((part, v, f, np.concatenate(w)))
        # Laces: short bars over the instep, as far up as the trousers leave it open.
        for i in range(3):
            at = 0.565 + i * 0.05
            y0 = np.interp(at, t, top)
            half = np.interp(at, t, wide) * 0.50
            a = np.linspace(0, 2 * np.pi, 8, endpoint=False)
            v = []
            for b in np.linspace(-1, 1, 7):
                centre = place(at * length, b * half + np.interp(at, t, lean), y0 - 0.0005 - 0.007 * b * b)
                v += [centre + ahead * 0.0042 * np.cos(q) + np.array([0, 0.0032 * np.sin(q), 0]) for q in a]
            f = []
            for r in range(6):
                for k in range(8):
                    p, q = r * 8 + k, r * 8 + (k + 1) % 8
                    f += [[p, p + 8, q], [q, p + 8, q + 8]]
            w = np.zeros((len(v), len(NAMES)))
            w[:, NAMES.index(s + 'Foot')] = 1
            out.append(('sole', np.array(v), np.array(f), w))
    parts = []
    for name, colour in (('sole', (0.86, 0.85, 0.83)), ('upper', (0.60, 0.60, 0.62))):
        chosen = [o for o in out if o[0] == name]
        # Every face outwards.
        chosen = [(q, v, f if ((v - v.mean(0)) * smooth_normals(v, f)).sum() > 0 else f[:, ::-1], w) for q, v, f, w in chosen]
        v = np.concatenate([o[1] for o in chosen])
        starts = np.cumsum([0] + [len(o[1]) for o in chosen])
        f = np.concatenate([o[2] + b for o, b in zip(chosen, starts)])
        parts.append(dict(name=f'shoes-{name}', v=v, f=f, uv=np.zeros((len(v), 2)), n=smooth_normals(v, f), color=colour, **pack(np.concatenate([o[3] for o in chosen]))))
    return parts


BEIGE, SUEDE, BROWN, GUM, CREAM = [np.array(c) / 255 for c in ((214, 195, 166), (190, 165, 132), (92, 60, 42), (158, 121, 90), (232, 220, 198))]


def shoes(base):
    """His favourite kind: low, slim indoor trainers. Beige leather, a suede toe, three brown stripes, a
    gum sole. No names or logos."""
    long, base_y = 0.290, 0.0175
    t = (1 - np.cos(np.pi * np.linspace(0, 1, 64))) / 2
    a = np.linspace(-0.22, np.pi + 0.22, 45)
    wide = lambda t: np.interp(t, [0, .12, .25, .45, .62, .75, .86, 1], [.034, .036, .036, .038, .0455, .0475, .0465, .043])
    ends = lambda t: np.sqrt(np.clip(1 - np.clip(1 - t / .11, 0, 1) ** 2, 0, 1)) * np.sqrt(np.clip(1 - np.clip((t - .74) / .26, 0, 1) ** 2.3, 0, 1))
    top = lambda t: np.interp(t, [0, .04, .12, .30, .44, .54, .64, .74, .84, .93, 1], [.058, .080, .086, .093, .091, .082, .0715, .061, .0525, .044, .028])
    lean = lambda t: np.interp(t, [0, .45, .7, 1], [0, .003, 0, -.008])
    spring = lambda t: .012 * smoothstep(t, .75, 1) ** 1.5
    soft = lambda f: lambda t: sum(f(np.clip(t + d, 0, 1)) for d in (-.03, -.015, 0, .015, .03)) / 5

    def upper(t, a):
        """Across and up, in metres, for a place along the shoe and an angle over it."""
        w, h = soft(wide)(t) * ends(t), soft(top)(t)
        h = base_y + (h - base_y) * np.where(t > .5, ends(t) ** .42, 1)  # the toe rounds down to the sole
        up = np.clip(np.sin(a), 0, 1)
        across = w * np.cos(a) * (1 - .24 * up ** 1.5 * smoothstep(-t, -.80, -.55))
        y = base_y + spring(t) + (h - base_y) * np.sign(np.sin(a)) * np.abs(np.sin(a)) ** .78
        y = np.maximum(y, base_y + spring(t) - .006)
        inside = smoothstep(-t, -.33, -.27) * smoothstep(t, .035, .07) * smoothstep(up, .90, .97)
        return across, y - .022 * inside, inside

    # The picture of the upper, on the same two directions.
    H, W = 768, 1536
    U, A = np.meshgrid(np.linspace(0, 1, W), np.linspace(a[0], a[-1], H))
    x, y, inside = upper(U, A)
    side, rise = np.abs(x), y - spring(U)
    rng = np.random.default_rng(6)
    noise = lambda s: (lambda q: q / q.std())(cv2.GaussianBlur(rng.normal(0, 1, (H, W)).astype(np.float32), (0, 0), s))
    image = BEIGE * (1 + .012 * noise(1.2) + .02 * noise(24))[..., None]
    grain = SUEDE * (1 + .028 * noise(1.0) + .010 * noise(9))[..., None]
    over = lambda image, colour, m: image * (1 - m[..., None]) + colour * m[..., None]
    line = lambda d, w: np.exp(-(d / w) ** 2)

    def piece(image, colour, d, seam=True):
        """Lay a piece on; d is how far inside its edge a place is, in metres. A dark edge, then stitches."""
        image = image * (1 - .30 * line(d + .0006, .0010))[..., None]
        image = over(image, colour, smoothstep(d, -.0003, .0003))
        if seam:
            image = image * (1 - .22 * line(d - .0024, .0005) * (np.sin(U * long / .0028 * 2 * np.pi) > -.2))[..., None]
        return image
    # Three stripes from the sole up to the laces, leaning forward.
    stay = .0215 - .006 * smoothstep(U, .52, .66)
    for foot in (.425, .497, .569):
        d = .0062 - np.abs((U - foot - (rise - .020) * 1.55) * long * .88)
        image = piece(image, BROWN * (1 + .04 * noise(1.0))[..., None], np.minimum(d, side - stay + .002), False)
    # The suede toe: low along the sides, with a tab up to the laces.
    toe = (U - np.interp(rise, [.018, .032, .047, .059], [.645, .705, .760, .782])) * long
    tab = np.minimum(.0105 - side, (U - .675) * long)
    image = piece(image, grain, np.maximum(toe, tab))
    # The panel that holds the laces, and the tongue between its two sides.
    image = piece(image, BEIGE * .97, np.minimum(np.minimum(stay - side, (.685 - U) * long), (U - .30) * long))
    image = piece(image, BEIGE * .90, np.minimum(.0085 - side, (.665 - U) * long), False)
    for u in np.arange(.38, .665, .048):
        image = over(image, BROWN * .5, smoothstep(-np.hypot((U - u) * long, side - .0145), -.0017, -.0011))
    image = piece(image, BROWN, np.minimum((.075 - U) * long, rise - .052))
    image = over(image, CREAM * .82, inside)
    image = image * (1 - .35 * line(rise - base_y, .0022))[..., None]  # where it meets the sole
    write = lambda name, image: cv2.imwrite(str(CACHE / name), cv2.cvtColor((np.clip(image, 0, 1) * 255).astype(np.uint8), cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 92])
    write('shoe-upper.jpg', image)
    u, turn = np.meshgrid(np.linspace(0, 1, 1024), np.linspace(0, 1, 256))
    ribs = np.sin(u * long / .0032 * 2 * np.pi) * smoothstep(u, .70, .78)
    height = np.abs(np.sin(turn * 2 * np.pi)) * np.sign(np.sin(turn * 2 * np.pi))
    write('shoe-sole.jpg', GUM * (1 + .05 * ribs - .22 * line(height - .45, .10) + .02 * rng.normal(0, 1, u.shape))[..., None])

    def sheet(v, uv, rows, columns, loop):
        n = np.arange(rows * columns).reshape(rows, columns)
        if loop:
            n = np.concatenate([n, n[:, :1]], 1)
        p, q, r, s = (k.ravel() for k in (n[:-1, :-1], n[:-1, 1:], n[1:, :-1], n[1:, 1:]))
        f = np.concatenate([np.stack([p, r, q], 1), np.stack([q, r, s], 1)])
        return f if ((v - v.mean(0)) * smooth_normals(v, f)).sum() > 0 else f[:, ::-1]

    made = {'upper': [], 'sole': [], 'laces': []}
    for s, sign in (('Left', 1), ('Right', -1)):
        ankle, ball = base.joints[s + 'Foot'], base.joints[s + 'ToeBase']
        ahead = (ball - ankle) * [1, 0, 1]
        ahead /= np.linalg.norm(ahead)
        out = np.array([ahead[2], 0, -ahead[0]])
        heel = ankle * [1, 0, 1] - ahead * .065

        def add(kind, along, across, y, uv, rows, columns, loop=False):
            v = heel + along.ravel()[:, None] * long * ahead + (across + lean(along) * sign).ravel()[:, None] * out + y.ravel()[:, None] * [0, 1, 0]
            toe = smoothstep(along.ravel(), .62, .78)
            w = np.zeros((len(v), len(NAMES)))
            w[:, NAMES.index(s + 'Foot')], w[:, NAMES.index(s + 'ToeBase')] = 1 - toe, toe
            made[kind].append((v, sheet(v, uv, rows, columns, loop), uv, w))
        T, B = np.meshgrid(t, a, indexing='ij')
        across, y, _ = upper(T, B)
        add('upper', T, across * sign, y, np.stack([T.ravel(), ((B - a[0]) / (a[-1] - a[0])).ravel()], 1), len(t), len(a))
        around = np.linspace(0, 2 * np.pi, 41)
        T, B = np.meshgrid(t, around, indexing='ij')
        flat = lambda q, p: np.sign(q) * np.abs(q) ** p
        rim = soft(wide)(T) * ends(T) + .0030 * ends(T) ** .3
        add('sole', T, rim * flat(np.cos(B), .30) * sign, .0105 + .0105 * flat(np.sin(B), .35) + spring(T), np.stack([T.ravel(), (B / (2 * np.pi)).ravel()], 1), len(t), 41)
        # Flat laces, each from one side of the panel over to the other.
        for i, u in enumerate(np.arange(.475, .66, .048)):
            c, ring = np.linspace(-1, 1, 15), np.linspace(0, 2 * np.pi, 11)[:-1]
            C, R = np.meshgrid(c, ring, indexing='ij')
            place = u + .010 * C * (-1) ** i
            half = .0150
            angle = np.linspace(0, np.pi, 181)
            grid = np.array([[np.interp(-q, -upper(p, angle)[0], upper(p, angle)[1]) for q in c * half] for p in [u]])[0]
            y = grid[:, None] + .0011 - .0016 * np.abs(C) ** 6 + .0013 * np.sin(R)
            add('laces', place + .0033 * np.cos(R) / long, C * half * sign, y, np.zeros((C.size, 2)), 15, 10, True)
    parts = []
    for kind, look in (('sole', dict(image=CACHE / 'shoe-sole.jpg')), ('upper', dict(image=CACHE / 'shoe-upper.jpg')), ('laces', dict(color=tuple(CREAM ** 2.2)))):
        starts = np.cumsum([0] + [len(o[0]) for o in made[kind]])
        v, uv, w = (np.concatenate([o[k] for o in made[kind]]) for k in (0, 2, 3))
        f = np.concatenate([o[1] + b for o, b in zip(made[kind], starts)])
        same = np.unique(v.round(6), axis=0, return_inverse=True)[1].ravel()
        parts.append(dict(name=f'shoes-{kind}', v=v, f=f, uv=uv, n=smooth_normals(v, f, same), **look, **pack(w)))
    return parts


def hands(base, skin):
    faces = [f for f in base.groups['body'] if hand_part(base, f[0])]
    tv, _ = quads_to_tris(faces)
    ids, index = np.unique(tv, return_inverse=True)
    v, f = base.v[ids], index.reshape(-1, 3)
    # Knuckles and fingertips a little warmer, painted by a two-colour strip.
    tip = base.weights[ids][:, [i for i, n in enumerate(NAMES) if n.endswith('3') and 'Hand' in n]].sum(1)
    strip = np.linspace(0, 1, 64)[None, :, None]
    image = np.tile(skin * (1 - strip * np.array([0.03, 0.14, 0.15])), (8, 1, 1))
    cv2.imwrite(str(CACHE / 'hands.png'), cv2.cvtColor((image * 255).astype(np.uint8).copy(), cv2.COLOR_RGB2BGR))
    uv = np.stack([0.02 + 0.9 * np.clip(tip, 0, 1), np.full(len(v), 0.5)], 1)
    return dict(name='hands', v=v, f=f, uv=uv, n=smooth_normals(v, f), image=CACHE / 'hands.png', **pack(base.weights[ids]))


def hand_part(base, ids):
    """Past the cuff, and a little way up inside it."""
    p = base.v[ids].mean(0)
    s = 'Left' if p[0] > 0 else 'Right'
    elbow, wrist = base.joints[s + 'ForeArm'], base.joints[s + 'Hand']
    if abs(p[0]) < 0.25:
        return False
    return (p - elbow) @ (wrist - elbow) / np.sum((wrist - elbow) ** 2) > 0.8


def scan_arms(k):
    """Shoulder, elbow and wrist in the scan, from the middle line of the sleeves."""
    left = [(0.200, 0.790, -0.250), (0.360, 0.625, -0.250), (0.535, 0.468, -0.190)]
    right = [(-0.100, 0.775, -0.285), (-0.262, 0.600, -0.293), (-0.415, 0.436, -0.247)]
    return {'Left': to_body(left, k), 'Right': to_body(right, k)}
