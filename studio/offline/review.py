"""Replay a bounded, explicitly requested local review of the UR5 exercise."""
import json
import re

from studio.policy import train
from studio.replay import load


def _checked(raw, manifest):
    invalid = "Invalid local review. Reopen Review and check the training decisions."
    if type(raw) is not str or not 1 <= len(raw) <= 200_000:
        raise ValueError(invalid)
    try:
        review = json.loads(raw)
    except (ValueError, RecursionError):
        raise ValueError(invalid) from None
    if (type(review) is not dict or set(review) != {"version", "dataset", "telemetrySHA256", "decisions"}
            or type(review["version"]) is not int or review["version"] != 1
            or review["dataset"] != manifest["dataset"]
            or review["telemetrySHA256"] != manifest["telemetrySHA256"]):
        raise ValueError("Local review does not match this reference dataset.")
    allowed = set(manifest["split"]["train"])
    choices = review["decisions"]
    if type(choices) is not list or not 1 <= len(choices) <= len(allowed):
        raise ValueError(invalid)
    seen = set()
    for choice in choices:
        if (type(choice) is not dict or set(choice) != {"id", "action", "instruction", "reason", "source"}
                or type(choice["id"]) is not int or choice["id"] not in allowed
                or choice["id"] in seen or choice["action"] not in ("hold", "keep")):
            raise ValueError(invalid)
        seen.add(choice["id"])
        for field, size in (("instruction", 500), ("source", 80), ("reason", 240)):
            text = choice[field]
            if (type(text) is not str or len(text) > size
                    or re.search(r"[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069\ud800-\udfff]", text)
                    or len(text.encode("utf-16-le")) // 2 > size):
                raise ValueError(invalid)
    return review


def reviewed(dest, raw, epochs):
    data, manifest = load(holds=True)  # Also checks the embedded telemetry bytes.
    review = _checked(raw, manifest)
    train_ids = set(manifest["split"]["train"])
    choices = {item["id"]: item for item in review["decisions"]}
    saved, applied, labels, effective = [], [], [], []
    for ep, original in zip(data["episodes"], manifest["episodes"], strict=True):
        eid = original["id"]
        if ep["id"] != eid:
            raise ValueError("Reference episodes changed. Check the telemetry.")
        row = original.copy()
        effective.append(row)
        if eid not in train_ids:
            continue
        if original["hold"]:
            saved.append(eid)
        choice = choices.get(eid)
        if choice:
            # Never use editable text as a hold flag, feature, task ID, or split.
            ep["hold"] = row["hold"] = "Reviewer hold" if choice["action"] == "hold" else ""
            row["instruction"] = choice["instruction"]
        if ep["hold"]:
            applied.append(eid)
        labels.append(dict(id=eid, action="hold" if ep["hold"] else "keep", instruction=row["instruction"],
                           origin="human" if choice else "saved",
                           source=choice["source"] if choice else "Saved Sarvam review",
                           reason=choice["reason"] if choice else original["hold"],
                           savedInstruction=original["instruction"], savedHold=original["hold"]))
    if len(applied) == len(train_ids):
        raise ValueError("Keep at least one training episode before fitting the policy.")
    metrics = train(data, dest, print, epochs=epochs)
    if metrics["split"] != manifest["split"]:
        raise ValueError("Reference split changed. Check source groups and seed.")
    metrics["input"] = {"sha256": manifest["telemetrySHA256"], "provenance": data["provenance"]}
    metrics["review"] = dict(mode="human", liveRequests=0, referenceResponses=manifest["modelResponses"],
                             appliedHolds=applied, savedHolds=saved, overrides=review["decisions"],
                             addedHolds=sorted(set(applied) - set(saved)),
                             restored=sorted(set(saved) - set(applied)), decisions=effective)
    instructions = dict(dataset=manifest["dataset"], revision=manifest["revision"],
                        telemetrySHA256=manifest["telemetrySHA256"], training=labels)
    for filename, obj in (("review.json", review), ("instructions.json", instructions)):
        (dest / filename).write_text(json.dumps(obj, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    with (dest / "model-card.md").open("a", encoding="utf-8") as card:
        card.write("\n## Local UR5 review\n\n"
                   f"{len(choices)} local decisions overrode saved labels for the curated run. "
                   f"The number of held training episodes changed from {len(saved)} to {len(applied)}. "
                   "Every validation episode was preserved. No live labeling requests were made. "
                   "Instructions are annotations only. The policy receives state history.\n\n"
                   "Review the human text in review.json, instructions.json and metrics.json before sharing. "
                   "Only review.json contains the original override list in the browser format. "
                   "See instructions.json for all training decisions and their saved defaults.\n")
    return metrics
