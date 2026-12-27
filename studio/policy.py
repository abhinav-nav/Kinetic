"""Fit two causal state-to-action policies on the same episode-level split."""

from __future__ import annotations

import json
import math
import shutil
import tempfile
from pathlib import Path
from typing import Callable

import numpy as np

from .predict import (CHUNK, HIDDEN, HISTORY, MAX_ABS, MAX_AXES, VERSION,
                      _features, _forward, _inference, _standardize, load, predict)

_BATCH = 256
_IDLE_SECONDS = 0.5
_RIDGE = 0.001


def _channels(names: list[str]) -> list[str]:
    if (not isinstance(names, list) or not 1 <= len(names) <= MAX_AXES
            or any(not isinstance(n, str) or not n.strip() or len(n) > 256 for n in names)
            or len(set(names)) != len(names)):
        raise ValueError("Each state and action channel must have a distinct nonempty name.")
    return list(names)


def _matrix(value, width: int) -> np.ndarray:
    arr = np.asarray(value)
    if arr.ndim != 2 or arr.shape[1] != width or not len(arr) or arr.dtype.kind not in "fiu":
        raise ValueError("Every episode requires nonempty numeric state and action matrices of consistent width.")
    if not np.isfinite(arr).all() or arr.min() < -MAX_ABS or arr.max() > MAX_ABS:
        raise ValueError("Non-finite or extreme values in a trajectory. Check units and missing rows.")
    return arr.astype(np.float32, copy=False)


def _split(episodes: list[dict], state_dim: int, action_dim: int, seed: int):
    if not isinstance(episodes, list) or not episodes:
        raise ValueError("Provide episodes with at least two independent source groups.")
    rows, seen, groups = [], set(), {}
    frames = 0
    for episode in episodes:
        if not isinstance(episode, dict):
            raise ValueError("Invalid episode record.")
        key, group = episode.get("id"), episode.get("group")
        if type(key) is not int or key < 0 or key in seen:
            raise ValueError("Episode IDs must be distinct nonnegative integers.")
        seen.add(key)
        if not isinstance(group, str) or not group.strip():
            raise ValueError("A source group is required for every episode.")
        group = group.strip()
        tag = episode.get("split") or ""
        if tag not in ("", "train", "validation"):
            raise ValueError("Split labels must be train or validation.")
        if groups.setdefault(group, tag) != tag:
            raise ValueError("Split conflict. Keep all parts from one source group together.")
        hold = episode.get("hold", "")
        if not isinstance(hold, str):
            raise ValueError("Invalid episode hold.")
        states = _matrix(episode.get("state"), state_dim)
        actions = _matrix(episode.get("action"), action_dim)
        if len(states) != len(actions):
            raise ValueError("State and action frame counts must agree within each episode.")
        frames += len(states)
        if frames > 500_000 or frames * (state_dim + action_dim) > 20_000_000:
            raise ValueError("Too many samples for one run. Split the dataset by source group.")
        rows.append(dict(id=key, group=group, hold=hold.strip(), state=states, action=actions))

    if len(groups) < 2:
        raise ValueError("At least two independent source groups are needed for held-out validation.")
    labels = set(groups.values())
    if labels == {""}:
        # Sort before the seeded permutation so input row order has no effect.
        keys = sorted(groups)
        order = np.random.default_rng(seed).permutation(len(keys))
        val_groups = {keys[j] for j in order[:max(1, round(len(keys) / 5))]}
        strategy = "seeded"
    elif labels == {"train", "validation"}:
        val_groups = {group for group, tag in groups.items() if tag == "validation"}
        strategy = "provided"
    else:
        raise ValueError("Supply a complete train and validation split, or leave every split blank.")
    rows.sort(key=lambda row: row["id"])
    train = [row for row in rows if row["group"] not in val_groups]
    val = [row for row in rows if row["group"] in val_groups]
    split = {"strategy": strategy, "train": [row["id"] for row in train],
             "validation": [row["id"] for row in val],
             "trainGroups": len(groups) - len(val_groups), "validationGroups": len(val_groups)}
    return train, val, split


def _stack(episodes: list[dict]) -> tuple[np.ndarray, np.ndarray]:
    n = sum(len(ep["action"]) for ep in episodes)
    x = np.empty((n, 3 * episodes[0]["state"].shape[1]), np.float32)
    y = np.empty((n, episodes[0]["action"].shape[1]), np.float32)
    start = 0
    for ep in episodes:
        end = start + len(ep["action"])
        _features(ep["state"], x[start:end])  # past states never cross episodes
        y[start:end] = ep["action"]
        start = end
    return x, y


def _curate(training: list[dict], fps: float, trim_seconds=_IDLE_SECONDS):
    # Apply only to training labels. Features keep their original frame clock,
    # including preceding states during long commands. Never join across gaps.
    masks, removed = [], []
    held_frames = idle_frames = held_episodes = 0
    if type(trim_seconds) not in (float, int) or not 0 <= trim_seconds <= 60:
        raise ValueError("Trimming must be between zero (off) and sixty seconds.")
    limit = max(1, math.ceil(trim_seconds * fps))
    for ep in training:
        a = ep["action"]
        if ep["hold"]:
            keep = np.zeros(len(a), dtype=bool)
            held_episodes += 1
            held_frames += len(a)
            reason = "Held episode"
        else:
            starts = np.r_[True, np.any(a[1:] != a[:-1], axis=1)]
            index = np.arange(len(a))
            age = index - np.maximum.accumulate(np.where(starts, index, 0))
            keep = age < (min(limit, len(a)) if trim_seconds else len(a))
            idle_frames += int((~keep).sum())
            reason = f"Repeated action beyond {trim_seconds:g} s"
        if not keep.all():
            removed.append({"id": ep["id"], "frames": int((~keep).sum()), "reason": reason})
        masks.append(keep)
    selected = np.flatnonzero(np.concatenate(masks))
    if not len(selected):
        raise ValueError("All training episodes are held. Review the holds or supply additional training sources.")
    counts = {"curatedFrames": len(selected), "removedFrames": held_frames + idle_frames,
              "heldFrames": held_frames, "idleFrames": idle_frames,
              "heldEpisodes": held_episodes, "curatedEpisodes": len(training) - held_episodes}
    rules = [
        "Exclude training episodes carrying a hold.",
        (f"Keep the first {limit} rows of each unchanged action vector run, about {trim_seconds:g} s. "
        "Keep the original state history for subsequent rows." if trim_seconds else "Retain repeated commands."),
        "Apply neither rule to validation. Both policies are scored on every held-out frame.",
    ]
    return selected, counts, {"removed": removed, "rules": rules}


def _batches(indices: np.ndarray, size: int = CHUNK):
    for i in range(0, len(indices), size):
        yield indices[i:i + size]


def _stats(values: np.ndarray, rows: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    # Two passes with bounded 64-bit accumulators avoid a second full dataset.
    mean = sum(values[b].sum(axis=0, dtype=np.float64) for b in _batches(rows)) / len(rows)
    variance = sum(np.square(values[b] - mean).sum(axis=0) for b in _batches(rows)) / len(rows)
    scale = np.sqrt(variance)
    scale[scale <= 1e-12] = 1.0
    return mean.astype(np.float32), scale.astype(np.float32)


def _initialize(x, y, rows, states, actions, fps, seed, variant):
    rng = np.random.default_rng(seed)
    inputs, outputs = x.shape[1], y.shape[1]
    xm, xs = _stats(x, rows)
    ym, ys = _stats(y, rows)
    model = {
        "version": np.array(VERSION), "variant": np.array(variant), "history": np.array(HISTORY),
        "state_names": np.asarray(states), "action_names": np.asarray(actions), "fps": np.array(fps),
        "x_mean": xm, "x_scale": xs, "y_mean": ym, "y_scale": ys,
        "w1": rng.normal(0, math.sqrt(2 / inputs), (inputs, HIDDEN)).astype(np.float32),
        "b1": np.zeros(HIDDEN, np.float32), "w2": np.zeros((HIDDEN, outputs), np.float32),
        "b2": np.zeros(outputs, np.float32),
    }
    # Start the direct path with a regularized least squares fit. This gives
    # small datasets a useful linear prior while the MLP learns the residual.
    gram = np.eye(inputs) * (_RIDGE * len(rows))
    cross = np.zeros((inputs, outputs), np.float64)
    for batch in _batches(rows):
        xx = _standardize(model, x[batch])
        gram += xx.T @ xx
        cross += xx.T @ ((y[batch] - ym) / ys)
    model["skip"] = np.linalg.solve(gram, cross).astype(np.float32)
    return model, rng


def _metrics(x, y, rows, shared_scale, model=None, constant=None):
    absolute = np.zeros(y.shape[1], np.float64)
    squared = np.zeros_like(absolute)
    for batch in _batches(rows):
        pred = constant if model is None else _inference(model, x[batch])
        delta = np.subtract(pred, y[batch], dtype=np.float64)
        absolute += np.abs(delta).sum(axis=0)
        squared += np.square(delta).sum(axis=0)
    mae = absolute / len(rows)
    mse = squared / len(rows)
    return mae, mse, mae / shared_scale


def _summary(values, channels, curve):
    mae, mse, normalized = values
    return {"mae": float(mae.mean()), "rmse": float(np.sqrt(mse.mean())),
            "nmae": float(normalized.mean()), "curve": curve,
            "channels": [{"name": name, "mae": float(mae[i]), "rmse": float(np.sqrt(mse[i])),
                          "nmae": float(normalized[i])} for i, name in enumerate(channels)]}


def _fit(model, rng, train_data, rows, validation, val_rows, shared_scale, epochs, progress):
    x, y = train_data
    params = ("w1", "b1", "w2", "b2", "skip")
    first = {key: np.zeros_like(model[key]) for key in params}
    second = {key: np.zeros_like(model[key]) for key in params}
    curve = []
    step = 0
    for epoch in range(1, epochs + 1):
        progress(f"Training {model['variant'].item()} policy · epoch {epoch} of {epochs}")
        lr = 0.0002 + 0.0009 * (1 + math.cos(math.pi * (epoch - 1) / max(1, epochs - 1)))
        for batch in _batches(rng.permutation(rows), _BATCH):
            step += 1
            xx = _standardize(model, x[batch])
            yy = (y[batch] - model["y_mean"]) / model["y_scale"]
            h, pred = _forward(model, xx)
            dy = (pred - yy) / len(batch)
            dh = (dy @ model["w2"].T) * (h > 0)
            gradients = {"w1": xx.T @ dh, "b1": dh.sum(axis=0),
                         "w2": h.T @ dy, "b2": dy.sum(axis=0), "skip": xx.T @ dy}
            # Adam with bias correction and bounded elementwise gradients.
            alpha = lr * math.sqrt(1 - 0.999**step) / (1 - 0.9**step)
            for key, grad in gradients.items():
                np.clip(grad, -5, 5, out=grad)
                m, v = first[key], second[key]
                m *= 0.9
                m += 0.1 * grad
                v *= 0.999
                v += 0.001 * grad * grad
                model[key] -= alpha * m / (np.sqrt(v) + 1e-8)
        # Monitoring only. Never early-stop, select checkpoints, fit scales or
        # adjust the learning rate using validation data.
        training_error = _metrics(x, y, rows, shared_scale, model)[2].mean()
        values = _metrics(*validation, val_rows, shared_scale, model)
        curve.append({"epoch": epoch, "train": float(training_error), "validation": float(values[2].mean())})
    return _summary(values, model["action_names"].tolist(), curve)


def _card(r: dict) -> str:
    c, split = r["counts"], r["split"]
    lines = [
        "# Kinetic state policy", "",
        "This model estimates the recorded action at frame t from current and past state vectors. "
        "Use it for offline comparison on logged trajectories. It has no camera or language inputs.", "",
        "## Evaluation", "",
        f"The {split['strategy']} split uses {split['trainGroups']} training groups and "
        f"{split['validationGroups']} independent source groups for validation. "
        f"Both policies see the same {c['validationFrames']} validation rows, including "
        f"{c['validationHeldEpisodes']} held episodes. Episode IDs are in `metrics.json`.", "",
        "| Predictor | Native MAE | Native RMSE | Normalized MAE |",
        "|---|---:|---:|---:|",
    ]
    for key, row in r["models"].items():
        lines.append(f"| {key} | {row['mae']:.6g} | {row['rmse']:.6g} | {row['nmae']:.6g} |")
    lines.extend([
        "", "Lower errors indicate closer agreement with recorded actions. The constant predictor uses "
        "the unfiltered training mean for each action. The normalized metric divides each channel's "
        "absolute errors by its unfiltered training standard deviation, then averages across frames and "
        "channels. A standard deviation at or below 1e-12 uses a divisor of one native unit. Both curves "
        "show normalized MAE. Native aggregate errors mix units, so inspect per-channel values as well.",
        "", "## Training", "",
        f"Logged cadence is {r['fps']:g} Hz. The model uses state at t and its differences from t−1 and "
        "t−3. Initial history repeats the first state of each episode. Each model fits its own feature "
        "and action scales from its training rows. Standardized input features are clipped to ±10.",
        "", f"A {HIDDEN}-unit ReLU layer and a trainable linear skip predict normalized actions. "
        f"Ridge regression initializes the skip. Adam updates all weights for {r['epochs']} epochs "
        f"with a batch size of {_BATCH} and seed {r['seed']}. The final epoch is exported for both runs.",
        "", f"Of {c['trainFrames']} training rows, {c['heldFrames']} were held and {c['idleFrames']} "
        f"repeated commands were trimmed. The curated policy used {c['curatedFrames']} rows.", "",
        *["- " + line for line in r["curation"]["rules"]],
        "", "## Reproduce the preview", "",
        "Use Python 3 and NumPy. The checkpoints contain numeric arrays and channel names in input order.",
        "", "```sh", "python predict.py policy.npz --input metrics.json",
        "python predict.py unfiltered.npz --input metrics.json", "```", "",
        "For another recording replace `metrics.json` with a JSON array of consecutive state vectors. "
        "Start a fresh call per episode. The CLI writes JSON containing action names and predictions.",
        "", "```python", "import json", "from pathlib import Path",
        "from predict import load, predict", "", "model = load('policy.npz')",
        "states = json.loads(Path('metrics.json').read_text(encoding='utf-8'))['preview']['states']",
        "actions = predict(model, states)", "```", "",
        "## Limits", "", *["- " + line for line in r["caveats"]], "",
        "The preview includes recorded state and action values. Keep it private when sharing the model.", "",
    ])
    return "\n".join(lines)


def train(data: dict, out: Path, progress: Callable[[str], None], *, epochs: int = 20, seed: int = 42, trim_seconds: float = _IDLE_SECONDS) -> dict:
    """Fit final-epoch checkpoints for both variants and score one immutable validation split."""
    if type(epochs) is not int or not 1 <= epochs <= 500 or type(seed) is not int or not 0 <= seed < 2**32:
        raise ValueError("Use 1–500 epochs and a nonnegative 32-bit seed.")
    if not isinstance(data, dict) or not isinstance(data.get("name"), str):
        raise ValueError("Expected a named trajectory dataset.")
    fps = data.get("fps")
    if not isinstance(fps, (int, float)) or isinstance(fps, bool) or not 0 < fps <= 1e6:
        raise ValueError("Provide a finite positive frame rate.")
    fps = float(fps)
    states, actions = _channels(data.get("states")), _channels(data.get("actions"))
    progress("Separating training and validation source groups")
    training, val, split = _split(data.get("episodes"), len(states), len(actions), seed)
    selected, counts, curation = _curate(training, fps, trim_seconds)
    train_data, validation = _stack(training), _stack(val)
    train_rows = np.arange(len(train_data[0]))
    val_rows = np.arange(len(validation[0]))
    counts.update(
        episodes=len(training) + len(val), frames=len(train_rows) + len(val_rows),
        trainEpisodes=len(training), validationEpisodes=len(val),
        trainFrames=len(train_rows), validationFrames=len(val_rows),
        validationHeldEpisodes=sum(bool(row["hold"]) for row in val),
    )
    models, checkpoints = {}, {}
    try:
        with np.errstate(over="raise", invalid="raise", divide="raise"):
            for key, rows in (("unfiltered", train_rows), ("curated", selected)):
                model, rng = _initialize(*train_data, rows, states, actions, fps, seed, key)
                if key == "unfiltered":
                    shared_scale = model["y_scale"]
                    baseline = _metrics(*validation, val_rows, shared_scale, constant=model["y_mean"])
                    models["baseline"] = _summary(baseline, actions, [])
                models[key] = _fit(model, rng, train_data, rows, validation, val_rows,
                                   shared_scale, epochs, progress)
                checkpoints[key] = model
    except (FloatingPointError, np.linalg.LinAlgError) as error:
        raise ValueError("Numerical failure during fitting. Check scaling and data quality.") from error

    sample = val[0]
    n = min(240, len(sample["state"]))
    preview = {"episode": sample["id"], "frames": list(range(n)), "states": sample["state"][:n].tolist(),
               "actual": sample["action"][:n].tolist()}
    report = {
        "version": VERSION, "name": data["name"], "fps": fps, "states": states, "actions": actions,
        "epochs": epochs, "seed": seed, "history": HISTORY, "counts": counts, "split": split,
        "curation": curation, "models": models, "preview": preview,
        "normalization": {"actionScale": shared_scale.tolist(),
                          "baseline": checkpoints["unfiltered"]["y_mean"].tolist()},
        "caveats": [
            "These are offline action errors. Physical success, safety and rollout stability are untested.",
            "Generalization depends on correct source grouping and representative held-out episodes. "
            "Related sessions under different source labels may still overlap.",
            "Current joint positions can closely resemble target commands. Small errors can reflect "
            "that correlation even when task intent is ambiguous.",
            "Removing repeated commands can also remove intentional pauses. Curation may increase validation error.",
        ],
    }
    progress("Checking both exported policies against logged states")
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out) as directory:
        staging = Path(directory)
        for key, filename in (("curated", "policy.npz"), ("unfiltered", "unfiltered.npz")):
            path = staging / filename
            np.savez_compressed(path, **checkpoints[key])
            expected = predict(checkpoints[key], preview["states"])
            replay = predict(load(path), preview["states"])
            if not np.allclose(expected, replay, rtol=1e-5, atol=1e-6):
                raise ValueError("Saved policy failed its replay check.")
            preview[key] = replay.tolist()
        (staging / "metrics.json").write_text(json.dumps(report, allow_nan=False, indent=2) + "\n", encoding="utf-8")
        (staging / "model-card.md").write_text(_card(report), encoding="utf-8")
        shutil.copyfile(Path(__file__).with_name("predict.py"), staging / "predict.py")
        for artifact in staging.iterdir():
            artifact.replace(out / artifact.name)
    return report
