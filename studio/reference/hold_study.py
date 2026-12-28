"""Restore each training hold in isolation over the same ten paired seeds."""
from __future__ import annotations

import json
import sys

from studio.reference.paired_review import compare
from studio.reference.replay import load


def study():
    _, source = load()
    rows = []
    seeds = list(range(42, 52))
    controls = {}
    for episode in source["episodes"]:
        key = episode["id"]
        if key not in source["split"]["train"] or not episode["hold"]:
            continue
        runs = []
        for seed in seeds:
            r = compare(seed, key)
            control = [r[c] for c in ("unfiltered", "held", "curated_if_held", "validation_frames")]
            if control != controls.setdefault(seed, control):
                raise ValueError("Inconsistent paired control")
            runs.append(r)
        if len({r["curated_if_released"] for r in runs}) != 1:
            raise ValueError("Seed altered the amount of training data")
        rows.append(dict(episode=key, reason=episode["hold"], original=episode["frames"],
                         restored=runs[0]["curated_if_released"] - runs[0]["curated_if_held"],
                         scores=[r["released"] for r in runs]))
        print(f"Episode {key} complete", file=sys.stderr)
    if len({tuple(v[2:]) for v in controls.values()}) != 1:
        raise ValueError("Expected common frame counts across seeds")
    return dict(dataset=source["dataset"], revision=source["revision"], split=source["split"],
                epochs=6, trimSeconds=0.5, seeds=seeds, trainFrames=controls[seeds[0]][2],
                validationFrames=controls[seeds[0]][3], unfiltered=[controls[s][0] for s in seeds],
                held=[controls[s][1] for s in seeds], rows=rows)


if __name__ == "__main__":
    print(json.dumps(study(), ensure_ascii=False, allow_nan=False, indent=2))
