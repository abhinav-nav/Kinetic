"""Fit an exported Kinetic project on an offline machine or a private worker."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
import tempfile
import zipfile

from .policy import train


def require(condition, message):
    if not condition:
        raise ValueError(message)


def keys(obj, names):
    require(isinstance(obj, dict) and set(obj) == set(names.split()), "Unknown or missing project fields.")


def run_project(bundle, out, progress=print):
    keys(bundle, "project telemetry")
    p, raw = bundle["project"], bundle["telemetry"]
    keys(p, "version name source snapshot profile mapping fit decisions split assets")
    require(p["version"] == "kinetic.project.v1", "Unsupported project version.")
    require(isinstance(raw, str) and hashlib.sha256(raw.encode()).hexdigest() == p["snapshot"],
            "Changed dataset. Reconnect the original data.")
    keys(p["source"], "kind label digest")
    keys(p["profile"], "robot space gripper task objects destinations verbs reasons language evidence steps fps")
    for m in p["mapping"]:
        keys(m, "field role name unit")
    for a in p["assets"]:
        keys(a, "id file digest offset name kind")
    fit = p["fit"]
    keys(fit, "epochs seed trim")
    require(type(fit["epochs"]) is int and 2 <= fit["epochs"] <= 60, "Use 2–60 epochs.")
    require(type(fit["trim"]) in (float, int) and 0 <= fit["trim"] <= 60, "Invalid trimming duration.")
    require(len(json.dumps(p, ensure_ascii=False)) <= 2_000_000, "Project description is too large.")
    data = json.loads(raw)
    keys(data, "source fps units states actions episodes")
    units = [m["unit"] for role in ("state", "action") for m in p["mapping"] if m["role"] == role]
    require(units == data["units"] and all(v.strip() for v in units), "Unit mismatch.")
    require(data["source"] == p["source"]["digest"] and data["fps"] == p["profile"]["fps"],
            "The saved source or sampling rate has changed.")
    for name in ("state", "action"):
        names = [x["name"] for x in p["mapping"] if x["role"] == name]
        require(names == data[name+"s"] and 1 <= len(names) <= 32, "Check channel names and order.")
    eps = data["episodes"]
    rows = sum(len(e["state"]) for e in eps)
    require(2 <= len(eps) <= 500 and rows <= 60_000,
            "Use 2–500 episodes and up to 60,000 frames for a portable project.")
    require(rows * (len(data["states"]) + len(data["actions"])) <= 2_000_000,
            "Use up to 2 million state and action values per portable project.")
    split = {"train": [], "validation": []}
    index, training = {}, []
    for e in eps:
        keys(e, "id label group split task state action times")
        k = e["id"]
        require(type(k) is int and k >= 0 and k not in index and e["split"] in split,
                "Expected distinct episode IDs with a fixed split.")
        require(len(e["times"]) == len(e["state"]) and all(
            abs((t - s) * data["fps"] - 1) <= 0.5 for s, t in zip(e["times"], e["times"][1:])),
            "Missing or irregular timestamps. Resample before fitting.")
        # Match Studio's mapping check for sustained drift across a recording.
        steps = len(e["times"]) - 1
        require(steps >= 0, "Every episode needs timestamps.")
        span = e["times"][-1] - e["times"][0]
        require(abs(span * data["fps"] - steps) <= max(1, steps * .05),
                f"Episode {e['label']} has a different sample rate. Check time units and remap the original files at one rate.")
        index[k] = e
        split[e["split"]].append(k)
        if e["split"] == "train":
            training.append(dict(id=k, label=e["label"], frames=len(e["state"]), task=e["task"]))
    require(split == p["split"], "The validation set or episode order changed.")
    edits = p["decisions"]
    seen = set()
    for edit in edits:
        keys(edit, "id action instruction operator language excerpt reason evidence")
        k = edit["id"]
        require(type(k) is int and k in split["train"] and k not in seen,
                "Edit each training episode once. Validation is locked.")
        require(edit["action"] in ("hold", "keep", "relabel") and edit["instruction"].strip()
                and edit["operator"].strip() and edit["evidence"].strip(), "Review the label and its evidence.")
        if edit["action"] == "hold":
            require(edit["reason"].strip(), "Provide the reason for the hold.")
            index[k]["hold"] = edit["reason"]
        seen.add(k)
    data["name"] = p["name"]
    out = Path(out)
    report = train(data, out, progress, epochs=fit["epochs"], seed=fit["seed"], trim_seconds=fit["trim"])
    report["input"] = {"sha256":p["snapshot"], "provenance":p["source"]["label"], "source":p["source"]["digest"]}
    report["operator"] = {"snapshot":p["snapshot"], "decisions":edits, "training":training}
    by_id = {d["id"]: d for d in edits}
    labels = [dict(id=r["id"],original=r["task"], instruction=by_id.get(r["id"],{}).get("instruction", r["task"]),
                   action=by_id.get(r["id"],{}).get("action","unreviewed")) for r in training]
    for file, content in [("project",p),("review",report["operator"]),("instructions",labels),("metrics",report)]:
        (out/(file+".json")).write_text(json.dumps(content,allow_nan=False,ensure_ascii=False,indent=2)+"\n",encoding="utf8")
    with (out/"model-card.md").open("a", encoding="utf8") as card:
        card.write("\n## Project review\n\nDataset SHA-256 " + p["snapshot"] + ".\n\n"
                   "The policy uses state histories. Corrected text travels with the data as annotation. "
                   "Only holds and repeated-command trimming change membership. See project.json for "
                   "channel units and review settings. This bundle contains private sample rows and review notes.\n")
    return report


def load_project(path):
    path = Path(path)
    require(path.stat().st_size <= 64 << 20, "Project exceeds 64 MiB.")
    return json.loads(path.read_text(encoding="utf-8"))


def reproduce(path, target):
    bundle = load_project(path)
    with tempfile.TemporaryDirectory() as folder:
        dest = Path(folder)
        report = run_project(bundle, dest)
        names = sorted(p.name for p in dest.iterdir())
        sums = "".join(hashlib.sha256((dest/n).read_bytes()).hexdigest()+"  "+n+"\n" for n in names)
        with zipfile.ZipFile(target, "x", compression=zipfile.ZIP_DEFLATED) as z:
            for name in names:
                z.write(dest/name, name)
            z.writestr("SHA256SUMS",sums)
        return report


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    reproduce(args.project, args.output)
