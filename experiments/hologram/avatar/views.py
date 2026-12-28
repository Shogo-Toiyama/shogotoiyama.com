"""Step 2. The five photos as cameras, with what each pixel shows: hair, face, neck, clothes.

Writes cache/views.npz. The outlines found here are what the head and the hair are fitted to.
"""
import cv2
import numpy as np
from scipy.optimize import least_squares
from scipy.spatial.transform import Rotation

from common import *

FILES = {'front': '080604914', 'right': '080614835', 'left': '080618930', 'side_r': '080624876', 'side_l': '080632536'}
FOCAL = 5000.0
CENTRE = np.array([1080, 1920])
TOP = 700  # the labels cover the photo's full width, from this row down, at half size
BACK, HAIR, NECK, FACE, CLOTHES = range(5)


def photo(name):
    return PRIVATE / f'PXL_20261228_{FILES[name]}.jpg'


def project(p, pose):
    """Face space to photo pixels."""
    y = Rotation.from_rotvec(pose[:3]).apply(np.reshape(p, (-1, 3))) + pose[3:]
    q = np.stack([CENTRE[0] - FOCAL * y[:, 0] / y[:, 2], CENTRE[1] + FOCAL * y[:, 1] / y[:, 2]], 1)
    return q.reshape(*np.shape(p)[:-1], 2)


def towards(pose):
    """The direction from the face to the camera."""
    return Rotation.from_rotvec(pose[:3]).inv().apply([0, 0, 1])


def eye(pose):
    return -Rotation.from_rotvec(pose[:3]).inv().apply(pose[3:])


def look_up(image, q, half=False):
    q = (np.asarray(q, np.float32) - (np.float32([0, TOP]) if half else 0)) / (2 if half else 1)
    shape = q.shape[:-1]
    q = q.reshape(-1, 1, 2)
    out = [cv2.remap(image, q[i:i + 30000, :, 0], q[i:i + 30000, :, 1], cv2.INTER_NEAREST if half else cv2.INTER_AREA, borderMode=cv2.BORDER_REPLICATE) for i in range(0, len(q), 30000)]
    return np.concatenate(out).reshape(*shape, *image.shape[2:])


def segment():
    import mediapipe as mp
    from mediapipe.tasks.python import BaseOptions, vision
    model = vision.ImageSegmenter.create_from_options(vision.ImageSegmenterOptions(base_options=BaseOptions(model_asset_path=str(CACHE / 'selfie_multiclass.tflite')), output_confidence_masks=True))
    out = {}
    for name in FILES:
        crop = cv2.imread(str(photo(name)))[TOP:TOP + 2160]
        masks = model.segment(mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(crop, cv2.COLOR_BGR2RGB).copy())).confidence_masks
        grey = cv2.cvtColor(cv2.resize(crop, (1080, 1080), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY).astype(np.float32) / 255
        mean = lambda x: cv2.blur(x, (14, 14))
        sharp = []
        for m in masks[:5]:
            # The network's masks are 256 across: let the photo's own edges sharpen them.
            m = cv2.resize(m.numpy_view().squeeze().astype(np.float32), (1080, 1080), interpolation=cv2.INTER_CUBIC)
            a = (mean(grey * m) - mean(grey) * mean(m)) / (mean(grey * grey) - mean(grey) ** 2 + 4e-4)
            sharp.append(mean(a) * grey + mean(mean(m) - a * mean(grey)))
        out[name] = np.argmax(sharp, 0).astype(np.uint8)
    return out


# In true profile no landmarks are found, so these were read off the photos by hand:
# nose tip, below the nose, both lips, front of the chin, wing of the nose, corner of mouth and eye.
SIDES = {
    'side_r': {4: (1619, 2095), 2: (1548, 2152), 0: (1557, 2215), 16: (1536, 2310), 129: (1498, 2090), 61: (1462, 2244), 33: (1418, 1838)},
    'side_l': {4: (450, 2185), 2: (526, 2235), 0: (519, 2300), 16: (540, 2378), 358: (588, 2155), 291: (618, 2328), 263: (652, 1922)},
}


def solve_sides(face):
    out = {}
    for name, seen in SIDES.items():
        ids, at = list(seen), np.array(list(seen.values()), float)
        side = -1 if name == 'side_r' else 1  # which of his cheeks faces the camera
        middle = (at.mean(0) - CENTRE) * 0.78 / FOCAL
        pose = np.concatenate([Rotation.from_euler('y', -side * 90, degrees=True).as_rotvec(), [-middle[0], middle[1], -0.78]])
        pose[3:5] = [middle[0], -middle[1]]
        miss = lambda q: np.append((project(face[ids], q) - at).ravel(), (q[5] + 0.78) * 300)
        pose = least_squares(miss, pose, loss='soft_l1', f_scale=8, x_scale=[0.1, 0.1, 0.1, 0.05, 0.05, 0.3]).x
        print(name, 'error px', np.linalg.norm(project(face[ids], pose) - at, axis=1).round(0).tolist(), 'towards camera', towards(pose).round(2), 'distance %.2f' % -pose[5])
        out[name] = pose
    return out


class Views:
    def __init__(self):
        data = np.load(CACHE / 'views.npz')
        self.names = list(FILES)
        self.pose = {n: data[f'pose_{n}'] for n in FILES}
        self.label = {n: data[f'label_{n}'] for n in FILES}

    def labels(self, p, name):
        return look_up(self.label[name], project(p, self.pose[name]), half=True)


if __name__ == '__main__':
    data = np.load(CACHE / 'face.npz')
    poses = {n: data[f'camera_{n}'] for n in ('front', 'right', 'left')} | solve_sides(data['face'])
    np.savez_compressed(CACHE / 'views.npz', **{f'pose_{n}': p for n, p in poses.items()}, **{f'label_{n}': m for n, m in segment().items()})
