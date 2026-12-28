"""Compare fixed-head gaze regressions and write local CSV, JSON and HTML results."""

import csv
import json
import math
import statistics as stats
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RESULTS = ROOT / "analysis/results"
SHORT = "gaze-2026-12-28T02-58-22-597Z"
LONG = "gaze-2026-12-28T02-22-40-715Z"
OPEN_LIMIT = .12


def load_session(key, mode, sample_step=1):
    log = json.loads((ROOT / "records" / f"{key}.json").read_text())
    suffix = "" if sample_step == 1 else f"-step{sample_step}"
    with (RESULTS / f"{key}-{mode.lower()}{suffix}.jsonl").open() as source:
        metadata = json.loads(next(source))
        frames = [json.loads(line) for line in source]
    if (metadata["frames"] != len(frames)
            or abs(frames[-1]["t"] - log["durationMs"] / 1000) > .25):
        raise ValueError(f"{key}: video frame count or duration does not match")
    return log, frames


def phase_windows(log, frames, trim=.7, end_trim=.2):
    i = 0
    for event in log["events"]:
        if not event.get("target") or event["phase"] == "settle":
            continue
        start = event["startMs"] / 1000 + trim
        stop = event["endMs"] / 1000 - end_trim
        while i < len(frames) and frames[i]["t"] < start:
            i += 1
        j = i
        while j < len(frames) and frames[j]["t"] < stop:
            j += 1
        batch = frames[i:j]
        good = [frame for frame in batch if "eyes" in frame
                and all(eye and eye["openness"] >= OPEN_LIMIT for eye in frame["eyes"])]
        yield event, batch, good
        i = j


def iris(frame, key="eyes"):
    return tuple(eye[axis] for eye in frame[key] for axis in ("u", "v"))


def average(values):
    u, v, ur, vr = values
    return ((u + ur) / 2, (v + vr) / 2)


def openness(frame):
    return tuple(eye["openness"] for eye in frame["eyes"])


def rotation_components(frame):
    matrix = frame["rotationMatrix"]
    return (math.degrees(math.atan2(matrix[6], matrix[10])),
            math.degrees(math.atan2(matrix[8], matrix[10])),
            math.degrees(math.atan2(matrix[1], matrix[0])))


def quadratic(frame):
    u, v = average(iris(frame))
    return u, v, u * u, u * v, v * v


MODELS = {
    "four iris coordinates": (iris, .8),
    "eye average": (lambda f: average(iris(f)), .8),
    "left eye": (lambda f: iris(f)[:2], .8),
    "right eye": (lambda f: iris(f)[2:], .8),
    "average + lid openness": (lambda f: (*average(iris(f)), stats.mean(openness(f))), .8),
    "average + face position and scale": (lambda f: (*average(iris(f)), *f["pose"][:3]), .8),
    "average + face matrix rotation": (lambda f: (*average(iris(f)), *rotation_components(f)), .8),
    "average + face orientation proxies": (lambda f: (*average(iris(f)), *f["pose"][3:]), .8),
    "iris ring average": (lambda f: average(iris(f, "irisRing")), .8),
    "quadratic eye average": (quadratic, 2.0),
}


def median_vector(rows):
    return tuple(map(stats.median, zip(*rows)))


def target(event):
    return event["target"]["x"], event["target"]["y"]


def solve(matrix, rhs):
    rows = [entries[:] + [value] for entries, value in zip(matrix, rhs)]
    n = len(rows)
    for col in range(n):
        pivot = max(range(col, n), key=lambda i: abs(rows[i][col]))
        rows[col], rows[pivot] = rows[pivot], rows[col]
        value = rows[col][col]
        rows[col] = [entry / value for entry in rows[col]]
        for i in range(n):
            if i == col:
                continue
            multiplier = rows[i][col]
            rows[i] = [a - multiplier * b for a, b in zip(rows[i], rows[col])]
    return [row[-1] for row in rows]


def fit(calibration, features, alpha):
    rows = [(median_vector(map(features, good)), target(event))
            for event, _, good in calibration if good]
    means = tuple(map(stats.mean, zip(*(x for x, _ in rows))))
    scales = tuple(max(stats.pstdev(v), 1e-6) for v in zip(*(x for x, _ in rows)))

    def standard(x):
        return (1, *((value - mean) / scale for value, mean, scale in zip(x, means, scales)))

    xs = [standard(x) for x, _ in rows]
    indices = range(len(xs[0]))
    gram = [[sum(x[i] * x[j] for x in xs) + (alpha if i == j and i else 0)
             for j in indices] for i in indices]
    weights = [solve(gram, [sum(x[i] * y[axis] for x, (_, y) in zip(xs, rows))
                            for i in indices]) for axis in (0, 1)]

    def predict(x):
        return tuple(sum(a * b for a, b in zip(w, standard(x))) for w in weights)

    return predict


def measure(windows, predict, features, dimensions, minimum_fraction=0):
    for event, batch, good in windows:
        if len(good) < max(3, minimum_fraction * len(batch)):
            continue
        series = [predict(features(frame)) for frame in good]
        point = predict(median_vector(map(features, good)))
        dx, dy = ((a - b) * size for a, b, size in zip(point, target(event), dimensions))
        rms = math.sqrt(stats.mean(sum(((a - b) * size) ** 2
                                       for a, b, size in zip(frame, point, dimensions)) for frame in series))
        yield {"target": event["target"]["id"], "round": event.get("round"),
               "phase": event["phase"], "motion": event.get("motion"), "start_s": event["startMs"] / 1000,
               "dx_px": dx, "dy_px": dy, "error_px": math.hypot(dx, dy), "rms_px": rms,
               "good": len(good), "total": len(batch), "x": point[0], "y": point[1]}


def metrics(rows, diagonal):
    if not rows:
        return {}
    values = [row["error_px"] for row in rows]
    def percentile(values):
        if len(values) == 1:
            return values[0]
        return stats.quantiles(values, n=10, method="inclusive")[-1]

    median = stats.median(values)
    return {"trials": len(rows), "median_px": median, "median_pct": median / diagonal * 100,
            "p90_px": percentile(values), "bias_x_px": stats.median(row["dx_px"] for row in rows),
            "bias_y_px": stats.median(row["dy_px"] for row in rows),
            "rms_px": stats.median(row["rms_px"] for row in rows)}


def fixed_models(log, frames):
    dimensions = tuple(log["viewport"][key] for key in ("width", "height"))
    windows = list(phase_windows(log, frames))
    calibration = [w for w in windows if w[0]["round"] == 1]
    validation = [w for w in windows if w[0]["round"] == 2]
    if len(calibration) != 9 or len(validation) != 9 or any(not good for _, _, good in calibration):
        raise ValueError("Expected two complete nine-point rounds")
    comparisons = {}
    for name, (features, alpha) in MODELS.items():
        predictor = fit(calibration, features, alpha)
        rows = list(measure(validation, predictor, features, dimensions))
        comparisons[name] = metrics(rows, math.hypot(*dimensions))
    return comparisons, fit(calibration, iris, .8), calibration, validation, dimensions


def diagnostics(calibration, validation, validation_rows, dimensions):
    def signals(windows):
        return {e["target"]["id"]: (median_vector(map(iris, good)),
                                    median_vector(map(openness, good)),
                                    median_vector((*f["pose"], *rotation_components(f)) for f in good))
                for e, _, good in windows}
    first, second = signals(calibration), signals(validation)
    paired = []
    for key in first:
        eye1, lid1, pose1 = first[key]
        eye2, lid2, pose2 = second[key]
        paired.append({"target": key, "delta_left_v": eye2[1] - eye1[1],
                       "delta_right_v": eye2[3] - eye1[3],
                       "delta_openness": stats.mean(lid2) - stats.mean(lid1),
                       **{name: b-a for name, a, b in zip(
                           ["delta_face_x", "delta_face_y", "delta_face_width", "delta_nose_x",
                            "delta_nose_y", "delta_cheek_depth", "delta_roll", "delta_matrix_pitch_deg",
                            "delta_matrix_yaw_deg", "delta_matrix_roll_deg"], pose1, pose2)}})
    return {"paired": paired, "center_posthoc": center_check(validation_rows, dimensions)}


def center_check(rows, dimensions):
    center = next(row for row in rows if row["target"] == "center")
    others = [row for row in rows if row is not center]
    diagonal = math.hypot(*dimensions)
    results = {"before": metrics(others, diagonal)}
    for key, x_offset in [("after", center["dx_px"]), ("vertical_only", 0)]:
        adjusted = []
        for row in others:
            x = row["dx_px"] - x_offset
            y = row["dy_px"] - center["dy_px"]
            adjusted.append({**row, "dx_px": x, "dy_px": y, "error_px": math.hypot(x, y)})
        results[key] = metrics(adjusted, diagonal)
    return results


def render_plot(windows, predict, dimensions):
    rows = []
    for e, _, good in windows:
        for frame in good:
            estimate = predict(iris(frame))
            rows.append([round(frame["t"], 3), round((estimate[1]-target(e)[1])*dimensions[1], 2),
                         round(average(iris(frame))[1], 5), round(stats.mean(openness(frame)), 5),
                         round(frame["pose"][1], 5), e["round"], round(rotation_components(frame)[0], 4),
                         round(estimate[1]*dimensions[1], 2), round(target(e)[1]*dimensions[1], 2),
                         round(estimate[0]*dimensions[0], 2), round(target(e)[0]*dimensions[0], 2)])
    data = json.dumps({"rows": rows}, separators=(",", ":"))
    template = (ROOT / "analysis/plot.html").read_text()
    (RESULTS / "vertical-diagnostics.html").write_text(template.replace("__DATA__", data))


def main():
    report = {}
    for mode in ("VIDEO", "IMAGE"):
        log, frames = load_session(SHORT, mode)
        comparison, predict, calibration, validation, dimensions = fixed_models(log, frames)
        rows = list(measure(validation, predict, iris, dimensions))
        diagonal = math.hypot(*dimensions)
        timing = {str(trim): metrics(list(measure(
            [w for w in phase_windows(log, frames, trim) if w[0]["round"] == 2],
            predict, iris, dimensions)), diagonal) for trim in (.4, .7, 1.1)}
        decimation = {}
        stride5_path = RESULTS / f"{SHORT}-{mode.lower()}-step5.jsonl"
        if stride5_path.exists():
            _, sparse = load_session(SHORT, mode, 5)
            decimation["every_fifth_at_input"] = fixed_models(log, sparse)[0]["four iris coordinates"]
        decimation["every_fifth_at_output"] = fixed_models(log, frames[::5])[0]["four iris coordinates"]
        counts = {str(r): {"accepted": sum(len(g) for _, _, g in w),
                           "total": sum(len(b) for _, b, _ in w)}
                  for r, w in [(1, calibration), (2, validation)]}
        reverse = {}
        for name in ("four iris coordinates", "average + lid openness"):
            features, alpha = MODELS[name]
            backward = fit(validation, features, alpha)
            reverse[name] = metrics(list(measure(calibration, backward, features, dimensions)), diagonal)
        report[mode.lower()] = {"models": comparison, "reverse_rounds": reverse, "timing": timing,
                                "decimation": decimation, "counts": counts,
                                "face": sum("eyes" in f for f in frames), "frames": len(frames),
                                **diagnostics(calibration, validation, rows, dimensions)}
        if mode == "VIDEO":
            live_predict, live_rows, live_dimensions = predict, rows, dimensions
            live_candidates = {name: fit(calibration, features, alpha)
                               for name, (features, alpha) in MODELS.items()}
            render_plot(calibration + validation, predict, dimensions)

    log, frames = load_session(LONG, "VIDEO")
    if tuple(log["viewport"][key] for key in ("width", "height")) != live_dimensions:
        raise ValueError("The recordings use different viewport sizes")
    windows = list(phase_windows(log, frames))
    phases = defaultdict(list)
    for row in measure(windows, live_predict, iris, live_dimensions):
        phases[row["phase"]].append(row)
    long_report = {
        "frames": len(frames), "face_frames": sum("eyes" in f for f in frames),
        "starting_center": center_check(phases["baseline"], live_dimensions),
    }
    for phase, rows in sorted(phases.items()):
        samples = [(b, g) for e, b, g in windows if e["phase"] == phase]
        long_report[phase] = {**metrics(rows, math.hypot(*live_dimensions)),
                              "all_trials": len(samples), "face": sum("eyes" in f for b, _ in samples for f in b),
                              "samples": sum(len(b) for b, _ in samples)}
    strict = defaultdict(list)
    for row in measure(windows, live_predict, iris, live_dimensions, minimum_fraction=.5):
        strict[row["phase"]].append(row)
    long_report["half_coverage"] = {phase: metrics(rows, math.hypot(*live_dimensions))
                                    for phase, rows in strict.items()}
    long_report["baseline_models"] = {
        name: metrics(list(measure([w for w in windows if w[0]["phase"] == "baseline"],
                     live_candidates[name], features, live_dimensions)), math.hypot(*live_dimensions))
        for name, (features, _) in MODELS.items()
    }
    long_report["down"] = [
        {"t": e["startMs"] / 1000, "face": sum("eyes" in f for f in b), "samples": len(b)}
        for e, b, _ in windows if e.get("motion") == "down" and e["phase"] == "translate"
    ]
    motion_groups = defaultdict(list)
    baseline = {r["target"]: (r["x"], r["y"]) for r in phases["baseline"]}
    for phase in ("rotate", "translate"):
        for row in phases[phase]:
            key = phase + "/" + row["motion"]
            motion_groups[key].append(row)
    long_report["motion_groups"] = {}
    for key, rows in motion_groups.items():
        shifts = [
            math.hypot(*((p - t) * size for p, t, size in zip(
                (row["x"], row["y"]), baseline[row["target"]], live_dimensions)))
            for row in rows
        ]
        long_report["motion_groups"][key] = {
            "valid": len(rows), "shift_from_same_target_baseline_px": stats.median(shifts)}
    report["long"] = long_report
    (RESULTS / "comparison.json").write_text(json.dumps(report, indent=2, allow_nan=False) + "\n")
    with (RESULTS / "trial-errors.csv").open("w", newline="") as output:
        columns = ["recording", *live_rows[0]]
        writer = csv.DictWriter(output, columns)
        writer.writeheader()
        writer.writerows({"recording": "fixed", **r} for r in live_rows)
        for rows in phases.values():
            writer.writerows({"recording": "motion", **r} for r in rows)
    for label in ("video", "image"):
        print(label, {name: round(v["median_px"], 1) for name, v in report[label]["models"].items()})
        print("vertical", round(report[label]["models"]["four iris coordinates"]["bias_y_px"], 1))
    print("long", {k: round(v["median_px"],1) for k,v in long_report.items() if isinstance(v, dict) and "median_px" in v})


if __name__ == "__main__":
    main()
