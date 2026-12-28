"""Bends the head until its outline lies on the outline in all five photos at once."""
import cv2
from scipy.interpolate import RBFInterpolator
from scipy.spatial import cKDTree

from common import *
from views import BACK, CLOTHES, FACE, HAIR, NECK, TOP, Views, project, towards

MIDDLE = np.array([0, 0.045, -0.085])  # of the skull
# Where the jaw ends and the neck begins, seen from the side (z, y), ear lobe to under the chin.
JAW = np.array([[-0.070, 0.02], [-0.066, -0.014], [-0.064, -0.032], [-0.052, -0.063], [-0.028, -0.087], [0.02, -0.12]])


def is_face(p):
    """In front of the jaw line, or an ear."""
    ear = (p[:, 1] > -0.03) & (np.abs(p[:, 0]) > 0.062)
    return ear | (p[:, 2] > np.interp(-p[:, 1], -JAW[:, 1], JAW[:, 0]))


def outline(mask):
    """Points along the edge of a mask with the direction that leads out of it."""
    c, _ = cv2.findContours(mask.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    p = max(c, key=len)[:, 0].astype(float)
    ahead = np.roll(p, -9, 0) - np.roll(p, 9, 0)
    out = np.stack([ahead[:, 1], -ahead[:, 0]], 1) / np.maximum(np.linalg.norm(ahead, axis=1, keepdims=True), 1e-9)
    # Point it outwards.
    probe = np.clip(np.round(p + 4 * out).astype(int), 0, 1079)
    if mask[probe[:, 1], probe[:, 0]].mean() > 0.5:
        out = -out
    return p, out


def shape(q, f):
    mask = np.zeros((1080, 1080), np.uint8)
    for t in np.round(q[f] * 8).astype(np.int32):
        cv2.fillConvexPoly(mask, t, 1, shift=3)
    return mask


class Fit:
    def __init__(self, v, f, marks, goals, rounds=6, front_rounds=5):
        """v, f: the head so far, in face space. marks: landmarks on it, goals: where they were measured."""
        self.views, self.steps = Views(), []
        v = v.copy()
        front = is_face(v)
        ff = f[front[f].all(1)]
        goal = {}
        for name in self.views.names:
            label = self.views.label[name]
            p, out = outline(cv2.morphologyEx((label == FACE).astype(np.uint8), cv2.MORPH_OPEN, np.ones((9, 9), np.uint8)))
            beyond = np.clip(np.round(p + 7 * out).astype(int), 0, 1079)
            beyond = label[beyond[:, 1], beyond[:, 0]]
            keep = (beyond != HAIR) & (beyond != FACE)
            goal[name] = p[keep][::6], out[keep][::6]
        base = v[(v[:, 1] < -0.135)][::4]
        for r in range(rounds + front_rounds):
            # The photos disagree by a millimetre or two. The front one has the last word.
            last = r >= rounds
            at, move = [], []
            total = []
            for name in ['front'] if last else self.views.names:
                pose = self.views.pose[name]
                q = (project(v, pose) - [0, TOP]) / 2
                edge, out = outline(shape(q, ff))
                want, want_out = goal[name]
                ids = np.flatnonzero(front)
                # The vertices that make the model's outline.
                d, k = cKDTree(edge).query(q[ids])
                rim = ids[d < 3.0]
                rim_out = out[k[d < 3.0]]
                tree = cKDTree(np.concatenate([q[rim], rim_out * 25], 1))
                far, j = tree.query(np.concatenate([want, want_out * 25], 1))
                ok = far < (45 if r < 3 else 30)
                gap = ((want - q[rim[j]]) * want_out).sum(1)[:, None] * want_out  # only across the outline
                total.append(np.abs(np.linalg.norm(gap[ok], axis=1)).mean())
                scale = 2 * -pose[5] / 5000
                back = towards(pose)
                right = np.cross([0, 1, 0], back)
                right /= np.linalg.norm(right)
                up = np.cross(back, right)
                at.append(v[rim[j[ok]]])
                move.append((gap[ok, :1] * right - gap[ok, 1:] * up) * scale)
            print(f'round {r}: outline off by', ' '.join(f'{t * 2 * 0.155:.1f}' for t in total), 'mm')
            at, move = np.concatenate(at), np.concatenate(move)
            # Many contour points share a vertex: average them.
            u, inv = np.unique(at.round(5), axis=0, return_inverse=True)
            count = np.bincount(inv.ravel())[:, None]
            mean = np.stack([np.bincount(inv.ravel(), move[:, c]) for c in range(3)], 1) / count
            centres = np.concatenate([u, marks, base])
            values = np.concatenate([mean * 0.8, goals - marks, np.zeros((len(base), 3))])
            step = RBFInterpolator(centres, values, kernel='linear', smoothing=np.concatenate([np.full(len(u), 0.002 if last else 0.02), np.full(len(marks), 0.004), np.full(len(base), 0.02)]))
            self.steps.append(step)
            v = v + step(v)
            marks = marks + step(marks)
        print('landmarks off by %.2f mm (median), %.2f (worst tenth)' % tuple(1000 * np.percentile(np.linalg.norm(goals - marks, axis=1), [50, 90])))
        self.ears = self.place_ears(v)
        v = v + self.ears(v)
        self.skull = self.fit_skull()
        self.v = self.skull(v)

    def place_ears(self, v):
        """Slide each ear, up or down and back or forth, to where the profile photo has its lobe and rim."""
        moves = []
        for side, name, lobe, rim in ((-1, 'side_r', (988, 2102), (818, 1905)), (1, 'side_l', (1042, 2177), (1192, 2000))):
            near = (v[:, 0] * side > 0.079) & (np.abs(v[:, 1] - 0.015) < 0.04) & (v[:, 2] < -0.075) & (v[:, 2] > -0.125)
            q = project(v[near], self.views.pose[name])
            # Lowest and rearmost point of the model's ear in that photo.
            low = q[:, 1].max()
            back = q[:, 0].min() if side < 0 else q[:, 0].max()
            scale = -self.views.pose[name][5] / 5000
            dy = -(lobe[1] - low) * scale
            dz = (rim[0] - back) * scale * (1 if side < 0 else -1)
            print(f'ear {name}: moved up {dy * 1000:.1f} mm, forward {dz * 1000:.1f} mm')
            moves.append((side, v[near].mean(0), np.array([0, dy, dz])))
        # A profile taken a few degrees off shifts one ear forward and the other back: share it.
        shared = np.mean([m for _, _, m in moves], axis=0)
        moves = [(side, centre, shared) for side, centre, _ in moves]
        # How far they stand out, from the front photo: the widest skin at the height of the ears.
        rows = self.views.label['front'][600:650] == FACE
        for i, (side, centre, move) in enumerate(moves):
            near = (v[:, 0] * side > 0.079) & (np.abs(v[:, 1] - 0.015) < 0.04) & (v[:, 2] < -0.075) & (v[:, 2] > -0.125)
            ear = v[near] + move
            edge = np.median([np.flatnonzero(row)[-1 if side > 0 else 0] for row in rows]) * 2
            q = project(ear, self.views.pose['front'])[:, 0]
            widest = ear[np.argmax(q * side)]
            dx = (edge - (q * side).max() * side) * (self.views.pose['front'][5] * -1 - widest[2]) / 5000
            print(f'ear {side:+d}: moved {dx * side * 1000:+.1f} mm outwards')
            moves[i] = (side, centre, move + [np.clip(dx, -0.012, 0.012), 0, 0])

        def ears(p):
            out = np.zeros_like(p)
            for side, centre, move in moves:
                d = np.linalg.norm((p - centre) * [0.8, 1, 1], axis=1)
                out += move * (smoothstep(-d, -0.068, -0.038) * smoothstep(p[:, 0] * side, 0.045, 0.062))[:, None]
            return out
        return ears

    def fit_skull(self):
        """The scalp lies under the hair: shrink it to a hand's breadth of hair inside the outline."""
        n = 900
        i = np.arange(n) + 0.5
        y = 1 - 2 * i / n
        a = np.pi * (1 + 5 ** 0.5) * i
        d = np.stack([np.cos(a) * np.sqrt(1 - y * y), y, np.sin(a) * np.sqrt(1 - y * y)], 1)
        reach = hull(self.views, d)
        up = d[:, 1] > -0.8
        self.reach = RBFInterpolator(d[up], reach[up], kernel='linear', smoothing=0.6)

        def skull(p):
            q = p - MIDDLE
            r = np.linalg.norm(q, axis=1)
            limit = self.reach(q / r[:, None]) - 0.014
            under = np.maximum(smoothstep(p[:, 1], 0.05, 0.085), smoothstep(-p[:, 2], 0.10, 0.125) * smoothstep(p[:, 1], -0.03, 0.01))
            scale = np.minimum(1, limit / r)
            return MIDDLE + q * (1 + (scale - 1) * under)[:, None]
        return skull

    def __call__(self, p):
        for step in self.steps:
            p = p + step(p)
        return self.skull(p + self.ears(p))


def hull(views, directions, middle=MIDDLE):
    """How far the head and hair can reach in each direction without leaving any photo's outline."""
    r = np.arange(0.05, 0.19, 0.001)
    inside = np.ones((len(directions), len(r)), bool)
    p = middle + directions[:, None] * r[None, :, None]
    for name in views.names:
        inside &= views.labels(p, name) != BACK
    first_out = np.where(inside.all(1), len(r), np.argmin(inside, 1))
    return r[np.maximum(first_out - 1, 0)]
