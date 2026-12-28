"""Step 1. Measures the face: the 478 landmarks of three photos, solved together into 3D.

Also finds the same landmarks on the base head, from three renders of it. Writes cache/face.npz.
"""
import cv2
import mediapipe as mp
import trimesh
from mediapipe.tasks.python import BaseOptions, vision
from scipy.optimize import least_squares
from scipy.spatial.transform import Rotation

from common import *

PHOTOS = {'front': 'PXL_20261228_080604914.jpg', 'right': 'PXL_20261228_080614835.jpg', 'left': 'PXL_20261228_080618930.jpg'}
FOCAL = 5000.0  # pixels; the 2x lens. A wrong guess here mostly changes the distance, not the face.
IRIS = 0.0117  # metres across; nearly the same in everyone, so it sets the scale

detector = vision.FaceLandmarker.create_from_options(
    vision.FaceLandmarkerOptions(base_options=BaseOptions(model_asset_path=str(CACHE / 'face_landmarker.task')), output_facial_transformation_matrixes=True,
                                 min_face_detection_confidence=0.2, min_face_presence_confidence=0.2))


def landmarks(image):
    result = detector.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(image, cv2.COLOR_BGR2RGB).copy()))
    if not result.face_landmarks:
        return None, None
    h, w = image.shape[:2]
    return np.array([[p.x * w, p.y * h, p.z * w] for p in result.face_landmarks[0]]), result.facial_transformation_matrixes[0]


FACES = np.array([[int(c.split('/')[0]) - 1 for c in line.split()[1:4]] for line in open(CACHE / 'canonical_face.obj') if line.startswith('f ')])


def facing(points, towards):
    """How squarely each landmark faces a direction."""
    n = np.zeros((478, 3))
    face = np.cross(points[FACES[:, 1]] - points[FACES[:, 0]], points[FACES[:, 2]] - points[FACES[:, 0]])
    for k in range(3):
        np.add.at(n, FACES[:, k], face)
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    n[468:] = [0, 0, 1]
    return n @ towards


def solve_photos():
    seen, turns = {}, {}
    for name, file in PHOTOS.items():
        image = cv2.imread(str(PRIVATE / file))
        seen[name], turns[name] = landmarks(image)
        h, w = image.shape[:2]
    # Start from the front view's own guess of depth.
    start = seen['front'] * [1, -1, -1]
    iris = np.mean([np.linalg.norm(start[a, :2] - start[b, :2]) for a, b in [(469, 471), (474, 476)]])
    scale = IRIS / iris
    points = (start - start[:468].mean(0)) * scale
    centre = np.array([w / 2, h / 2])

    def project(x, pose):
        y = Rotation.from_rotvec(pose[:3]).apply(x) + pose[3:]
        return np.stack([centre[0] - FOCAL * y[:, 0] / y[:, 2], centre[1] + FOCAL * y[:, 1] / y[:, 2]], 1)

    prior, poses, weights = points.copy(), {}, {}
    distance = FOCAL * scale
    for name in PHOTOS:
        turn = np.linalg.svd(turns[name][:3, :3])
        r = Rotation.from_matrix(turn[0] @ turn[2])
        middle = seen[name][:468, :2].mean(0)
        t = np.array([(middle[0] - centre[0]) * scale, -(middle[1] - centre[1]) * scale, -distance])
        poses[name] = np.concatenate([r.as_rotvec(), t])
        weights[name] = np.clip(facing(points, r.inv().apply([0, 0, 1])), 0.02, 1) ** 2
    for round_ in range(12):
        for name in PHOTOS:
            fit = least_squares(lambda q: ((project(points, q) - seen[name][:, :2]) * weights[name][:, None]).ravel(), poses[name], loss='soft_l1', f_scale=4, x_scale=[0.1, 0.1, 0.1, 0.05, 0.05, 0.3])
            poses[name] = fit.x
        # Each landmark on its own: where the three rays meet, held a little to the first guess.
        for i in range(478):
            def miss(x):
                r = [(project(x[None], poses[n])[0] - seen[n][i, :2]) * weights[n][i] for n in PHOTOS]
                return np.concatenate([*r, (x - prior[i]) * 700])
            points[i] = least_squares(miss, points[i], loss='soft_l1', f_scale=4, method='trf').x
    for name in PHOTOS:
        e = np.linalg.norm(project(points, poses[name]) - seen[name][:, :2], axis=1)
        print(name, 'error px: median %.1f, facing %.1f' % (np.median(e), np.median(e[weights[name] > 0.5])), 'turn', Rotation.from_rotvec(poses[name][:3]).as_euler('yxz', True).round(1))
    # Face straight ahead: undo the front photo's own small turn.
    level = Rotation.from_rotvec(poses['front'][:3])
    cameras = {}
    for name in PHOTOS:
        r = Rotation.from_rotvec(poses[name][:3])
        cameras[name] = np.concatenate([(r * level.inv()).as_rotvec(), poses[name][3:]])
    return level.apply(points), cameras


def solve_base():
    """The same landmarks on the base head, picked by casting rays through renders of it."""
    v, vt, groups = load_base()
    tris = np.concatenate([quads_to_tris(groups[k])[0] for k in ('body', 'helper-l-eye', 'helper-r-eye')])
    mesh = trimesh.Trimesh(v, tris, process=False)
    sheet = cv2.imread(str(CACHE / 'base-head.jpg'))
    size = sheet.shape[0]
    best, score = np.zeros((478, 3)), np.full(478, -1.0)
    # The base head is symmetrical, so each landmark has a twin on the other side to check it by.
    shape = np.array([[float(x) for x in line.split()[1:4]] for line in open(CACHE / 'canonical_face.obj') if line.startswith('v ')])
    twin = np.arange(478)
    twin[:468] = [np.argmin(np.linalg.norm(shape - p * [-1, 1, 1], axis=1)) for p in shape]
    twin[468:] = [473, 474 + 2, 475, 474, 477, 468, 471, 470, 469, 472]
    views = []
    for k, yaw in enumerate([0, 35, -35]):
        points, _ = landmarks(sheet[:, k * size:(k + 1) * size])
        assert points is not None, yaw
        a = np.radians(yaw)
        height, centre = 0.36, np.array([0, 0.8, 0.05])
        d = height / 2 / np.tan(np.radians(10))
        back = np.array([np.sin(a), 0, np.cos(a)])
        right, up = np.array([np.cos(a), 0, -np.sin(a)]), np.array([0, 1, 0])
        ndc = (points[:, :2] / size - 0.5) * height
        rays = ndc[:, :1] * right - ndc[:, 1:2] * up - back * d
        hits, index, tri = mesh.ray.intersects_location(np.tile(centre + back * d, (478, 1)), rays, multiple_hits=False)
        n = mesh.face_normals[tri] @ back
        found = np.full((478, 3), np.nan)
        square = np.zeros(478)
        found[index], square[index] = hits, n
        views.append((found, square))
        views.append((found[twin] * [-1, 1, 1], square[twin]))
    # Keep the middle of what the views agree on, trusting those that see a point squarely.
    for i in range(478):
        p = np.array([f[i] for f, s in views if s[i] > 0.25 and np.isfinite(f[i, 0])])
        w = np.array([s[i] for f, s in views if s[i] > 0.25 and np.isfinite(f[i, 0])])
        if not len(p):
            continue
        middle = p[np.argmin([(np.linalg.norm(p - q, axis=1) * w).sum() for q in p])]
        near = np.linalg.norm(p - middle, axis=1) < 0.006
        best[i], score[i] = np.average(p[near], axis=0, weights=w[near]), w[near].mean()
    print('base landmarks found', (score > 0).sum())
    return best, score


if __name__ == '__main__':
    face, cameras = solve_photos()
    base, score = solve_base()
    np.savez(CACHE / 'face.npz', face=face, base=base, score=score, **{f'camera_{k}': c for k, c in cameras.items()})
    for label, a, b in [('eyes apart (pupils)', 468, 473), ('face width', 234, 454), ('nose width', 129, 358), ('mouth width', 61, 291), ('brow to chin', 9, 152)]:
        print(label, 'photo %.1f mm' % (1000 * np.linalg.norm(face[a] - face[b])), 'base %.1f mm' % (1000 * np.linalg.norm(base[a] - base[b])))
