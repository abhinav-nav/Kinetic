"""Offline NumPy policy inference for one episode. No Kinetic installation required.

    python predict.py policy.npz --input metrics.json
    python predict.py policy.npz --input states.json

Use a JSON state vector or array of vectors in the checkpoint's state_names
order. Pass the entire episode to preserve history. Each call starts afresh.
"""
from __future__ import annotations

import argparse
import json
import sys
import zipfile
from pathlib import Path

import numpy as np

VERSION = "kinetic.policy.v1"
HISTORY = 4
HIDDEN = 64
CHUNK = 4096
MAX_AXES = 128
MAX_ABS = 1e15
_WEIGHTS = ("w1", "b1", "w2", "b2", "skip")
_FIELDS = {
    "version", "variant", "fps", "history", "state_names", "action_names",
    "x_mean", "x_scale", "y_mean", "y_scale", *_WEIGHTS,
}


def _check(model: dict) -> None:
    if (not isinstance(model, dict) or set(model) != _FIELDS
            or any(not isinstance(value, np.ndarray) for value in model.values())
            or any(model[k].shape != () for k in ("version", "variant", "fps", "history"))
            or model["version"].item() != VERSION
            or model["variant"].item() not in ("curated", "unfiltered")
            or model["history"].item() != HISTORY
            or model["fps"].dtype.kind != "f" or not 0 < float(model["fps"]) < np.inf):
        raise ValueError("Unsupported policy metadata.")
    for key in ("state_names", "action_names"):
        names = model[key]
        if (names.ndim != 1 or names.dtype.kind != "U" or not 1 <= names.size <= MAX_AXES
                or len(set(names)) != names.size or any(not n.strip() for n in names)):
            raise ValueError("Invalid channel order in policy.")
    width, outputs = 3 * model["state_names"].size, model["action_names"].size
    shapes = {
        "x_mean": (width,), "x_scale": (width,),
        "y_mean": (outputs,), "y_scale": (outputs,),
        "w1": (width, HIDDEN), "b1": (HIDDEN,), "w2": (HIDDEN, outputs),
        "b2": (outputs,), "skip": (width, outputs),
    }
    for key, shape in shapes.items():
        arr = model[key]
        if arr.shape != shape or arr.dtype != np.float32 or not np.isfinite(arr).all():
            raise ValueError("Invalid policy weights or normalizers.")
    if np.any(model["x_scale"] <= 0) or np.any(model["y_scale"] <= 0):
        raise ValueError("Policy scales must be positive.")


def load(path: str | Path) -> dict:
    """Load a Kinetic NPZ without evaluating Python objects or importing plugins."""
    try:
        with Path(path).open("rb") as stream:
            if stream.seek(0, 2) > 8 * 1024**2:
                raise ValueError("Checkpoint is too large.")
            stream.seek(0)
            with zipfile.ZipFile(stream) as archive:
                members = archive.infolist()
                if (len(members) != len(_FIELDS)
                        or {m.filename for m in members} != {k + ".npy" for k in _FIELDS}
                        or sum(m.file_size for m in members) > 8 * 1024**2):
                    raise ValueError("Unexpected checkpoint contents.")
            stream.seek(0)
            with np.load(stream, allow_pickle=False) as archive:
                model = {k: archive[k] for k in _FIELDS}
        _check(model)
    except (ValueError, TypeError, KeyError, zipfile.BadZipFile, EOFError, OverflowError, RuntimeError) as error:
        raise ValueError("Invalid or unsupported Kinetic policy checkpoint.") from error
    return model


def _features(states: np.ndarray, out: np.ndarray) -> None:
    """State, one-frame change and three-frame change. Repeat the initial state on the left."""
    width = states.shape[1]
    out[:, :width] = states
    for k, lag in enumerate((1, HISTORY - 1), 1):
        dest = out[:, k * width:(k + 1) * width]
        dest[:lag] = states[:lag] - states[0]
        dest[lag:] = states[lag:] - states[:-lag]


def _standardize(model: dict, x: np.ndarray) -> np.ndarray:
    return np.clip((x - model["x_mean"]) / model["x_scale"], -10.0, 10.0)


def _forward(model: dict, x: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    hidden = np.maximum(x @ model["w1"] + model["b1"], 0)
    return hidden, x @ model["skip"] + hidden @ model["w2"] + model["b2"]


def _inference(model: dict, features: np.ndarray) -> np.ndarray:
    # Native BLAS and WebAssembly sum float32 products in different orders.
    # Accumulate with guard precision before rounding once to the checkpoint dtype.
    x = _standardize(model, features).astype(np.float64)
    _, normalized = _forward(model, x)
    return (normalized * model["y_scale"] + model["y_mean"]).astype(np.float32)


def predict(model: dict, states) -> np.ndarray:
    """Predict one action per supplied row, with no lookahead or cross-call memory.

    A single S-vector returns one A-vector with zero motion history. For
    incremental analysis, supply up to the last four consecutive states and use
    the final output row. Never concatenate different episodes.
    """
    _check(model)
    raw = np.asarray(states)
    single = raw.ndim == 1
    if single:
        raw = raw[None, :]
    if (raw.ndim != 2 or raw.shape[1] != model["state_names"].size or not len(raw)
            or raw.dtype.kind not in "fiu" or not np.isfinite(raw).all()
            or raw.min() < -MAX_ABS or raw.max() > MAX_ABS):
        raise ValueError("Provide finite numeric rows in this checkpoint's state channel order.")
    x = raw.astype(np.float32, copy=False)
    outputs = np.empty((len(x), model["action_names"].size), np.float32)
    try:
        with np.errstate(over="raise", invalid="raise", divide="raise"):
            for start in range(0, len(x), CHUNK):
                left = max(0, start - HISTORY + 1)
                window = x[left:start + CHUNK]
                features = np.empty((len(window), 3 * x.shape[1]), np.float32)
                _features(window, features)
                outputs[start:start + CHUNK] = _inference(model, features[start - left:])
    except FloatingPointError as error:
        raise ValueError("Numerical failure during inference.") from error
    if not np.isfinite(outputs).all():
        raise ValueError("The policy produced non-finite values.")
    return outputs[0] if single else outputs


def main() -> None:
    parser = argparse.ArgumentParser(description="Predict logged actions offline from JSON states.")
    parser.add_argument("checkpoint", type=Path)
    parser.add_argument("--input", type=Path, help="State JSON or metrics.json. Defaults to standard input.")
    args = parser.parse_args()
    try:
        model = load(args.checkpoint)
        data = json.loads(args.input.read_text(encoding="utf-8")) if args.input else json.load(sys.stdin)
        if isinstance(data, dict):
            data = data.get("preview", data)["states"]
        values = predict(model, data)
        print(json.dumps({"actions": model["action_names"].tolist(), "predictions": values.tolist()},
                         allow_nan=False))
    except (ValueError, OSError, TypeError, KeyError, RecursionError):
        parser.error("Check the NPZ file and provide JSON state rows in recorded channel order.")


if __name__ == "__main__":
    main()
