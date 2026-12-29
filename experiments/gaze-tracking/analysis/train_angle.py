"""Train the angle model: from the eyes and the head pose to the gaze direction, measured from the line to the camera.

The screen, the camera and the person are not part of the model. The live page estimates them from the calibration.
src/angle-model.js has the same geometry and must be changed together with this file.

Usage: python analysis/train_angle.py --screen 32.66x20.5 --camera-gap 1.3 RECORDING_KEY[:ROUNDS] ...
--screen is the visible size of the page in cm, --camera-gap the distance from the camera down to its top edge.
All recordings must come from the same screen, with an uncropped 16:9 picture. Needs numpy, scipy and scikit-learn.
"""

import argparse
import json
import warnings
from pathlib import Path

import numpy as np
from scipy.linalg import cholesky, solve_triangular
from scipy.optimize import least_squares
from sklearn.decomposition import PCA
from sklearn.gaussian_process import GaussianProcessRegressor
from sklearn.gaussian_process.kernels import RBF, ConstantKernel, DotProduct, WhiteKernel

import evaluate as ev
import train

ASPECT = 9 / 16
HALF_VIEW = np.tan(np.radians(31.5))  # MediaPipe assumes a camera with a vertical field of view of 63 degrees.
EYES = np.array([0, 2.66, 3.4])  # Between the eyes, in cm in MediaPipe's face model.
DEGREE = np.pi / 180


def turn(angle):
    c, s, zero, one = np.cos(angle), np.sin(angle), np.zeros_like(angle), np.ones_like(angle)
    return np.stack([np.stack([c, -s, zero], 1), np.stack([s, c, zero], 1), np.stack([zero, zero, one], 1)], 1)


def head_pose(rotation, position):
    """The parts that do not depend on the device. MediaPipe's rotation is relative to the line of sight."""
    depth = -position[:, 2]
    roll = np.arctan2(rotation[:, 1, 0], rotation[:, 0, 0])
    level = turn(-roll) @ rotation
    unit = ASPECT / (2 * HALF_VIEW)
    return {"x": position[:, 0] / depth * unit, "y": position[:, 1] / depth * unit, "size": depth / unit,
            "roll": roll, "level": level, "pitch": np.degrees(np.arcsin(-level[:, 1, 2])),
            "yaw": np.degrees(np.arctan2(level[:, 0, 2], level[:, 2, 2]))}


def eye_frame(device, pose):
    """Axes of the levelled view from the camera to the eyes, and the position of the eyes, in cm from the camera."""
    focal = np.exp(device[0])
    depth = focal * pose["size"]
    position = np.c_[pose["x"] / focal * depth, pose["y"] / focal * depth, -depth]
    back = -position / np.linalg.norm(position, axis=1, keepdims=True)
    right = np.cross([0., 1, 0], back)
    right /= np.linalg.norm(right, axis=1, keepdims=True)
    axes = np.stack([right, np.cross(back, right), back], 2) @ turn(pose["roll"])
    return axes, position + axes @ pose["level"] @ EYES


def screen_plane(device):
    c, s = np.cos(device[5]), np.sin(device[5])
    tilt = np.array([[1, 0, 0], [0, c, -s], [0, s, c]])
    c, s = np.cos(device[6]), np.sin(device[6])
    width = np.exp(device[1])
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]]) @ tilt, width, width * np.exp(device[2])


def to_screen(device, pose, angles):
    axes, eyes = eye_frame(device, pose)
    plane, width, height = screen_plane(device)
    a = angles[:, 0] * np.exp(device[9]) + device[7]
    b = angles[:, 1] * np.exp(device[10]) + device[8]
    gaze = np.einsum("nij,nj->ni", axes, np.c_[np.sin(a) * np.cos(b), np.sin(b), np.cos(a) * np.cos(b)]) @ plane
    eyes = eyes @ plane
    hit = eyes - gaze * (eyes[:, 2] / np.maximum(gaze[:, 2], .05))[:, None]
    return np.c_[.5 - (hit[:, 0] - device[3]) / width, -(hit[:, 1] + device[4]) / height]


def to_angles(device, pose, targets):
    axes, eyes = eye_frame(device, pose)
    plane, width, height = screen_plane(device)
    points = np.c_[(.5 - targets[:, 0]) * width + device[3], -targets[:, 1] * height - device[4], np.zeros(len(targets))]
    gaze = points @ plane.T - eyes
    gaze = np.einsum("nji,nj->ni", axes, gaze / np.linalg.norm(gaze, axis=1, keepdims=True))
    return np.c_[(np.arctan2(gaze[:, 0], gaze[:, 2]) - device[7]) / np.exp(device[9]),
                 (np.arcsin(gaze[:, 1]) - device[8]) / np.exp(device[10])]


def fit_device(pose, angles, targets, mean, spread, start):
    def residuals(z):
        errors = (to_screen(mean + z * spread, pose, angles) - targets) * [1920 / 70, 1205 / 70]
        size = np.maximum(np.hypot(*errors.T), 1e-9)
        weight = np.sqrt(2 * (np.sqrt(1 + size ** 2) - 1)) / size  # Large errors count less.
        return np.r_[(errors * weight[:, None]).ravel(), z]
    return mean + least_squares(residuals, (start - mean) / spread, max_nfev=40).x * spread


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("recordings", nargs="+", metavar="RECORDING_KEY[:ROUNDS]")
    parser.add_argument("--screen", required=True, help="WIDTHxHEIGHT in cm")
    parser.add_argument("--camera-gap", type=float, required=True, help="cm")
    parser.add_argument("--output", type=Path, default=ev.RESULTS / "angle-model.json")
    arguments = parser.parse_args()
    width, height = map(float, arguments.screen.split("x"))
    # Focal length (in picture widths), screen width, screen shape, camera offset (cm), camera tilt and turn,
    # then the person: angle offsets and gains. The recordings share a screen, but not the camera setting or the seat.
    mean = np.array([np.log(.83), np.log(width), np.log(height / width), 0, arguments.camera_gap, 0, 0, 0, 0, 0, 0])
    spread = np.array([.12, .01, .01, .1, .3, 3 * DEGREE, DEGREE, 2.5 * DEGREE, 2.5 * DEGREE, .08, .15])

    ev.rotation_components = lambda frame: tuple(frame["rotationMatrix"][i] for i in (0, 1, 2, 4, 5, 6, 8, 9, 10))
    parts, sources = [], []
    for recording in arguments.recordings:
        key, _, chosen = recording.partition(":")
        *data, rounds = train.load_fixations(key)
        use = np.isin(rounds, [int(r) for r in chosen.split(",")]) if chosen else np.full(len(rounds), True)
        parts.append([values[use] for values in data])
        sources.append({"recording": key, "rounds": sorted(set(rounds[use].tolist())), "points": int(use.sum())})
    features, patches, targets = (np.concatenate(values) for values in zip(*parts))
    ends = np.cumsum([0] + [len(part[0]) for part in parts])
    sessions = [slice(a, b) for a, b in zip(ends, ends[1:])]

    pose = head_pose(features[:, 6:15].reshape(-1, 3, 3).transpose(0, 2, 1), features[:, 15:18])
    only = lambda session: {name: values[session] for name, values in pose.items()}
    raw = np.c_[features[:, :6], pose["pitch"], pose["yaw"], pose["x"], pose["y"], pose["size"]]
    feature_mean, feature_scale = raw.mean(axis=0), raw.std(axis=0)
    pixels = train.images(patches)
    pca = PCA(train.COMPONENTS, random_state=0, svd_solver="randomized").fit(pixels)
    projected = pca.transform(pixels)
    image_scale = projected[:, :3].std() / 1.5
    inputs = np.hstack([(raw - feature_mean) / feature_scale, projected / image_scale])

    devices = [mean for _ in sessions]
    label = lambda: np.concatenate([to_angles(d, only(s), targets[s]) for d, s in zip(devices, sessions)])
    angles = label()
    subset = np.random.default_rng(0).permutation(len(inputs))[:1000]
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        kernel = GaussianProcessRegressor(ConstantKernel(.014) * DotProduct(.01) + ConstantKernel(2) * RBF(6)
                                          + WhiteKernel(.01), normalize_y=True).fit(inputs[subset], angles[subset]).kernel_
    linear, smooth, noise = kernel.k1.k1, kernel.k1.k2, kernel.k2
    inverse = solve_triangular(cholesky(kernel(inputs), lower=True), np.eye(len(inputs)), lower=True)
    # Each recording's own values and the angles depend on each other, so improve them in turn. The estimate for a
    # point leaves that point out, so that it cannot confirm itself.
    for _ in range(3):
        centre, scale = angles.mean(axis=0), angles.std(axis=0)
        left_out = angles - inverse.T @ (inverse @ ((angles - centre) / scale)) / (inverse ** 2).sum(axis=0)[:, None] * scale
        devices = [fit_device(only(s), left_out[s], targets[s], mean, spread, d) for d, s in zip(devices, sessions)]
        angles = label()

    arguments.output.write_text(json.dumps({
        "sources": sources, "points": len(targets),
        "patch": {"width": train.WIDTH, "height": train.HEIGHT, "factor": train.FACTOR},
        "featureMean": feature_mean.tolist(), "featureScale": feature_scale.tolist(),
        "imageMean": pca.mean_.astype(float).round(5).tolist(), "components": pca.components_.astype(float).round(6).tolist(),
        "imageScale": float(image_scale), "inputs": inputs.round(6).tolist(), "targets": angles.round(7).tolist(),
        "targetMean": angles.mean(axis=0).tolist(), "targetScale": angles.std(axis=0).tolist(),
        "kernel": {"linear": linear.k1.constant_value, "bias": linear.k2.sigma_0 ** 2,
                   "amplitude": smooth.k1.constant_value, "length": smooth.k2.length_scale, "noise": noise.noise_level},
    }))
    errors = [(to_screen(d, only(s), left_out[s]) - targets[s]) * [1920, 1205] for d, s in zip(devices, sessions)]
    print(f"{arguments.output}: {len(targets)} points, left-out error",
          round(float(np.median(np.hypot(*np.concatenate(errors).T)))), "px of 1920x1205")


if __name__ == "__main__":
    main()
