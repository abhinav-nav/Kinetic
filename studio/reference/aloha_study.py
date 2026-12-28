"""Independent, CPU-only stress test of an action-based filter on ALOHA telemetry."""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen

import numpy as np

from studio.policy import train

# LeRobot v3.0, single Parquet shard per task. No videos or provider credentials.
TASKS = {
    "coffee": ("b144896feb1f37398a862927b22cd3abdf005a6b", "ed62be90cd794f6672b26485be2b01af47409ba4cd31042fe261ddc79090bcc1", 50, 55000),
    "battery": ("06dc3da83c4fd3d1889b00f1dfd3780da8421f64", "0e3bd584b8f4f442d84458f3a4f27ed8c6b1fc6557911bcedf55c345ff3a17d4", 49, 29400),
    "tape": ("92955878beb0da15eee5d4d869841577f87e903e", "ff4e1640f3ab7586863332f333dc9341e3cf86b919664c6be90110d37e0ad6d4", 50, 35000),
}
SEEDS = [42, 43, 44]


def read_task(task, cache):
    import pyarrow.parquet as pq

    revision, checksum, count, frames = TASKS[task]
    path = cache / (task + ".parquet")
    if not path.exists():
        url = (f"https://huggingface.co/datasets/lerobot/aloha_static_{task}/resolve/"
               f"{revision}/data/chunk-000/file-000.parquet")
        with urlopen(url, timeout=90) as response:
            content = response.read(16_000_001)
        if hashlib.sha256(content).hexdigest() != checksum:
            raise ValueError("Dataset download differs from the pinned reference")
        path.write_bytes(content)
    if hashlib.sha256(path.read_bytes()).hexdigest() != checksum:
        raise ValueError("Inconsistent dataset digest")
    table = pq.read_table(path, columns=["episode_index", "frame_index", "observation.state", "action"])
    ids = table["episode_index"].to_numpy()
    indices = table["frame_index"].to_numpy()
    if len(ids) != frames or not np.array_equal(np.unique(ids), np.arange(count)):
        raise ValueError("Unexpected episode inventory")
    states, actions = [np.asarray(table[key].to_pylist(), dtype=np.float32) for key in ("observation.state", "action")]
    if any(x.shape != (frames, 14) or not np.isfinite(x).all() for x in (states, actions)):
        raise ValueError("Unexpected joint channels")
    episodes = []
    for key in range(count):
        rows = ids == key
        if not np.array_equal(indices[rows], np.arange(len(indices[rows]))):
            raise ValueError("Inconsistent frame order")
        episodes.append(dict(id=key, group=str(key), state=states[rows], action=actions[rows]))
    if len({len(e['action']) for e in episodes}) != 1:
        raise ValueError("Equal-sized episodes required for matched data budgets")
    return episodes


def select_filter(episodes, validation, fold):
    """Select on the training side alone. Keep the random set fixed across training seeds."""
    training = [e for e in episodes if e["id"] not in validation]
    scale = np.std(np.concatenate([e["action"] for e in training]), axis=0, dtype=np.float64)
    def score(ep):
        acceleration = np.diff(ep["action"].astype(np.float64), n=2, axis=0) / np.maximum(1e-6, scale)
        return float(np.percentile(np.sqrt(np.mean(acceleration ** 2, axis=1)), 95))

    k = max(1, round(len(training) * 0.1))
    ranked = sorted(training, key=lambda e: (-score(e), e["id"]))
    control = np.random.default_rng(20261228 + fold).choice([e["id"] for e in training], k, replace=False)
    return sorted(e["id"] for e in ranked[:k]), sorted(control.tolist())


def evaluate(task, episodes, validation, held, seed):
    rows = [dict(e, split="validation" if e["id"] in validation else "train",
                 hold="Study exclusion" if e["id"] in held else "") for e in episodes]
    data = dict(name="ALOHA " + task, episodes=rows, fps=50,
                states=[f"state_{n}" for n in range(14)], actions=[f"action_{n}" for n in range(14)])
    with TemporaryDirectory() as dest:
        result = train(data, Path(dest), lambda _: None, epochs=6, seed=seed, trim_seconds=0)
    if result["split"]["validation"] != validation or result["counts"]["validationHeldEpisodes"]:
        raise ValueError("Validation mismatch")
    return result


def experiment(task, cache):
    episodes = read_task(task, cache)
    revision, checksum, n, frames = TASKS[task]
    folds = []
    for i, ids in enumerate(np.array_split(np.arange(n), 5)):
        validation = ids.tolist()
        high, random = select_filter(episodes, validation, i)
        runs = []
        for seed in SEEDS:
            a, b = [evaluate(task, episodes, validation, subset, seed) for subset in (high, random)]
            full = a["models"]["unfiltered"]["nmae"]
            if (not math.isclose(full, b["models"]["unfiltered"]["nmae"], rel_tol=1e-7)
                    or a["normalization"] != b["normalization"] or a["counts"] != b["counts"]):
                raise ValueError("Control or training budget mismatch")
            runs.append(dict(seed=seed, full=full, high=a["models"]["curated"]["nmae"],
                             random=b["models"]["curated"]["nmae"]))
        counts = a["counts"]
        folds.append(dict(validation=validation, high=high, random=random, runs=runs,
                          trainFrames=counts["trainFrames"], keptFrames=counts["curatedFrames"],
                          validationFrames=counts["validationFrames"]))
        print(task, i + 1, "of 5", file=sys.stderr, flush=True)
    return dict(task=task, dataset="lerobot/aloha_static_" + task, revision=revision, sha256=checksum,
                episodes=n, frames=frames, folds=folds)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, default=Path(".runtime/aloha"))
    args = parser.parse_args()
    args.cache.mkdir(exist_ok=True, parents=True)
    print(json.dumps(dict(epochs=6, trimSeconds=0, fps=50, seeds=SEEDS,
                          tasks=[experiment(key, args.cache) for key in TASKS]), allow_nan=False, indent=2))
