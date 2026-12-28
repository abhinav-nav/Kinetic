"""Replay a training hold (episode 20 by default) with paired training seeds and a frozen split."""
from __future__ import annotations

import csv
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

import numpy as np

from studio.policy import train
from studio.reference.replay import load


def compare(seed: int, episode: int = 20) -> dict:
    data, manifest = load()
    fixed = {**manifest["split"], "strategy": "provided"}
    by_id = {e["id"]: e for e in data["episodes"]}
    if episode not in fixed["train"] or not by_id[episode]["hold"]:
        raise ValueError("The episode must be held in the original training partition.")
    # Explicit tags stop the optimizer seed from also changing validation sources.
    for side in ("train", "validation"):
        for key in fixed[side]:
            by_id[key]["split"] = side

    def fit():
        with TemporaryDirectory() as path:
            result = train(data, Path(path), lambda _: None, epochs=6, seed=seed, trim_seconds=0.5)
        if result["split"] != fixed:
            raise ValueError("Reference split changed.")
        return result

    before = fit()
    by_id[episode]["hold"] = ""  # Only membership changes. Instructions are not policy inputs.
    after = fit()
    base = before["models"]["unfiltered"]["nmae"]
    if (before["normalization"] != after["normalization"]
            or not np.isclose(base, after["models"]["unfiltered"]["nmae"], rtol=1e-6, atol=1e-8)):
        raise ValueError("The paired control changed.")
    counts, updated = before["counts"], after["counts"]
    if counts["validationFrames"] != updated["validationFrames"] or updated["heldEpisodes"] != counts["heldEpisodes"] - 1:
        raise ValueError("Only one training hold should have changed.")
    held = before["models"]["curated"]["nmae"]
    released = after["models"]["curated"]["nmae"]
    return dict(seed=seed, validation_frames=counts["validationFrames"],
                curated_if_held=counts["curatedFrames"], curated_if_released=updated["curatedFrames"],
                unfiltered=base, held=held, released=released, delta=released - held)


if __name__ == "__main__":
    writer = None
    for seed in range(42, 52):
        result = compare(seed)
        if writer is None:
            writer = csv.DictWriter(sys.stdout, fieldnames=list(result), lineterminator="\n")
            writer.writeheader()
        writer.writerow(result)
        sys.stdout.flush()
