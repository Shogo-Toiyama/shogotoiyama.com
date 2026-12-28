"""Train the live gaze model from random-point, click and head-movement recordings. Needs numpy and scikit-learn.

Usage: python analysis/train.py [--output FILE] RECORDING_KEY[:ROUNDS] ...
ROUNDS is a comma-separated list of blocks to train on (default: all), for example KEY:1,2,3.
"""

import argparse
import json
import warnings
from pathlib import Path

import numpy as np
from sklearn.decomposition import PCA
from sklearn.gaussian_process import GaussianProcessRegressor
from sklearn.gaussian_process.kernels import RBF, ConstantKernel, DotProduct, WhiteKernel
from sklearn.preprocessing import StandardScaler

import evaluate as ev

WIDTH, HEIGHT, FACTOR, COMPONENTS = 96, 40, 2, 50
MOVING_PROTOCOLS = {"nine-point-head-movement-v1", "moving-head-random-points-v1"}


def pieces(frames, moving):
    """Split a fixation with a moving head, so that one average does not mix head poses."""
    if not moving or len(frames) < 8:
        return [frames]
    parts = np.array_split(np.arange(len(frames)), max(2, len(frames) // 8))
    return [[frames[i] for i in parts[index]] for index in (0, len(parts) // 2)]


def fixations(log, frames):
    """Yield each event with the frames in which the eyes were on its point."""
    if not any("clickMs" in event for event in log["events"]):
        for event, _, good in ev.phase_windows(log, frames):
            yield event, good
        return
    times = np.array([frame["t"] for frame in frames])
    for event in log["events"]:
        if "clickMs" not in event:
            continue
        # The point stays for 0.5 s after the click.
        click = event["clickMs"] / 1000
        first, last = np.searchsorted(times, [click - .15, click + .42])
        yield event, [frame for frame in frames[first:last] if "eyes" in frame
                      and all(eye and eye["openness"] >= ev.OPEN_LIMIT for eye in frame["eyes"])]


def load_fixations(key):
    log = json.loads((ev.ROOT / "records" / f"{key}.json").read_text())
    frames = {}
    for path in sorted(ev.RESULTS.glob(f"{key}-video*.jsonl")):
        with path.open() as source:
            next(source)
            for line in source:
                frame = json.loads(line)
                if "patch" in frame:
                    frames[frame["t"]] = frame
    if not frames:
        raise SystemExit(f"No extracted eye images for {key}. Run analysis/extract.mjs first.")
    features, patches, targets, rounds = [], [], [], []
    moving = log["protocol"] in MOVING_PROTOCOLS
    samples = [(event, piece) for event, good in fixations(log, [frames[t] for t in sorted(frames)])
               for piece in pieces(good, moving and event.get("motion") != "natural")]
    for event, good in samples:
        if len(good) < 4:
            continue
        features.append(np.median([(*ev.iris(f), *ev.openness(f), *ev.rotation_components(f),
                                    *f["rotationMatrix"][12:15]) for f in good], axis=0))
        patches.append([np.mean([np.frombuffer(bytes.fromhex(f["patch"][eye]), np.uint8) for f in good], axis=0)
                        for eye in (0, 1)])
        targets.append(ev.target(event))
        rounds.append(event.get("round", 0))
    return np.array(features), np.array(patches), np.array(targets), np.array(rounds)


def images(patches):
    small = patches.reshape(-1, 2, HEIGHT // FACTOR, FACTOR, WIDTH // FACTOR, FACTOR).mean(axis=(3, 5))
    flat = small.reshape(len(patches), 2, -1)
    flat = (flat - flat.mean(axis=2, keepdims=True)) / flat.std(axis=2, keepdims=True)
    return flat.reshape(len(patches), -1)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("recordings", nargs="+", metavar="RECORDING_KEY[:ROUNDS]")
    parser.add_argument("--output", type=Path, default=ev.RESULTS / "gaze-model.json")
    arguments = parser.parse_args()
    parts, sources = [], []
    for recording in arguments.recordings:
        key, _, chosen = recording.partition(":")
        *data, rounds = load_fixations(key)
        use = np.isin(rounds, [int(r) for r in chosen.split(",")]) if chosen else np.full(len(rounds), True)
        parts.append([values[use] for values in data])
        sources.append({"recording": key, "rounds": sorted(set(rounds[use].tolist())), "points": int(use.sum())})
    features, patches, targets = (np.concatenate(values) for values in zip(*parts))
    output = arguments.output

    scaler = StandardScaler().fit(features)
    pca = PCA(min(COMPONENTS, len(features) - 1), random_state=0).fit(images(patches))
    projected = pca.transform(images(patches))
    image_scale = projected[:, :3].std() / 1.5
    inputs = np.hstack([scaler.transform(features), projected / image_scale])
    kernel = ConstantKernel(1) * DotProduct() + ConstantKernel(1) * RBF(4) + WhiteKernel(.05)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        process = GaussianProcessRegressor(kernel, normalize_y=True, random_state=0).fit(inputs, targets)
    linear, smooth, noise = process.kernel_.k1.k1, process.kernel_.k1.k2, process.kernel_.k2
    model = {
        "sources": sources, "points": len(targets),
        "patch": {"width": WIDTH, "height": HEIGHT, "factor": FACTOR},
        "featureMean": scaler.mean_.tolist(), "featureScale": scaler.scale_.tolist(),
        "imageMean": pca.mean_.round(5).tolist(), "components": pca.components_.round(6).tolist(),
        "imageScale": float(image_scale), "inputs": inputs.round(6).tolist(),
        "targets": targets.tolist(),
        "targetMean": targets.mean(axis=0).tolist(), "targetScale": targets.std(axis=0).tolist(),
        "kernel": {"linear": linear.k1.constant_value, "bias": linear.k2.sigma_0 ** 2,
                   "amplitude": smooth.k1.constant_value, "length": smooth.k2.length_scale,
                   "noise": noise.noise_level},
    }
    output.write_text(json.dumps(model))
    print(f"{output}: {model['points']} points from {sources}")


if __name__ == "__main__":
    main()
