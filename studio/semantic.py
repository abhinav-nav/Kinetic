"""Optional Sarvam enrichment for policy jobs.

Offline jobs do not open the runner, media or credential. Only the ingestion
service may attach a bundled example ID. Source tasks and existing holds are
never replaced. A proposal is a review aid, not a human approval.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
import zipfile
from collections.abc import Callable
from decimal import Decimal, InvalidOperation
from pathlib import Path

_HERE = Path(__file__).resolve().parent
_MIB = 1024 * 1024
_MODELS = ("clef", "sarvam-105b", "sarvam-105b-conversations", "sarvam-prism", "embeddinggemma-2")
# Pinned canonical label digests for the three server-owned src/mined.json
# collections. Never infer an example from uploaded robot names or episode IDs.
_SAVED = {
    "ur5": "3715ddefd7ed79a9799f7a54d81d4d0e2d1bb573a2049867e36bafb674259521",
    "so101": "a8a9a3b1f1266a317a26be96af75ffb34da67d6c2cbf2618f4e9337a09eabb95",
    "d1v1": "804c9f700ca6f8fa9287daf61ddd89dad14dfd35d435de3d39ba30da50ebdfcc",
}
_LAYOUT = "Managed labeling needs a prepared 30 Hz UR5 or SO-101 recording with supported tasks, cameras and gripper events."
_TOO_LARGE = "The planned Sarvam requests exceed this job’s allowance. Use fewer recordings and keep paired segments together."
_FAILED = "Sarvam labeling could not finish and validate all proposals. No partial labels were applied."


class SemanticError(ValueError):
    """Only fixed, user-safe explanations cross the worker boundary."""


def _limits() -> tuple[int, int]:
    """Maximum HTTP attempts and milli-INR of conservative reservations."""
    try:
        calls = int(os.environ.get("KINETIC_LABEL_MAX_CALLS", "96"))
        amount = Decimal(os.environ.get("KINETIC_LABEL_LIMIT_INR", "3"))
        # The larger reservation envelope is an explicit operator option only.
        extended = os.environ.get("KINETIC_LABEL_PROFILE") == "extended"
        if (0 < calls <= (288 if extended else 96) and amount.is_finite()
                and Decimal("0.001") <= amount <= (10 if extended else 3)):
            return calls, int(amount * 1000)
    except (ValueError, InvalidOperation):
        pass
    raise SemanticError("The managed request or cost allowance is invalid. Contact the station owner.")


def _plan(check: dict, limits: tuple[int, int]) -> dict:
    # One Clef per grip or image pair, one generation + possible repair +
    # Prism per episode, and at most one embedding call per 16 instructions.
    # This assumes no cache savings. Retries use the remaining allowance.
    n = check["episodes"]
    vision = check["wristCrops"] + check["pairedCuts"] + check["continuousComparisons"]
    batches = (n + 15) // 16
    calls = vision + 3 * n + batches
    milli = vision * 45 + (50 + 25 + 9) * n + batches * 25
    if calls > limits[0] or milli > limits[1]:
        raise SemanticError(_TOO_LARGE)
    return {"plannedCalls": calls, "plannedINR": milli / 1000}


def _toolkit(dest: Path) -> None:
    # Resolve only relative to the installed service. No lookups under the
    # dataset, job workspace or caller's working directory.
    bundle = _HERE / "label.mjs"
    if bundle.is_file():
        shutil.copyfile(bundle, dest / "label.mjs")
    else:
        archive = _HERE / "Kinetic-labeler.zip"
        if not archive.is_file():
            archive = _HERE.parent / ".runtime/public-build/site/assets/Kinetic-labeler.zip"
        if not archive.is_file():
            raise SemanticError("The managed labeling toolkit is not installed on this station.")
        with zipfile.ZipFile(archive) as z:
            (dest / "label.mjs").write_bytes(z.read("label.mjs"))
    shutil.copyfile(_HERE / "labeler.mjs", dest / "labeler.mjs")


def _stage(data: dict, work: Path, dest: Path) -> str:
    """Snapshot only the declared files into the job's private runner input."""
    source = data.get("prepared")
    if not isinstance(source, Path) or source.is_symlink() or not source.is_dir():
        raise SemanticError(_LAYOUT)
    source = source.resolve()
    if not source.is_relative_to(work.resolve()):
        raise SemanticError(_LAYOUT)
    manifests = [p for p in source.iterdir() if re.fullmatch(r"field-[a-z0-9-]+\.json", p.name)]
    if len(manifests) != 1:
        raise SemanticError(_LAYOUT)
    manifest = manifests[0]
    if manifest.is_symlink() or not manifest.is_file() or manifest.stat().st_size > 15 * _MIB:
        raise SemanticError(_LAYOUT)
    raw = manifest.read_bytes()
    pack = json.loads(raw)
    episodes = data["episodes"]
    if (pack["version"] != "kinetic.field.v1" or pack["fps"] != 30 or data["fps"] != 30
            or pack["actions"] != data["actions"] or pack["states"] != data["states"]
            or pack["robot"] not in ("ur5", "so101", "so101_follower", "so_follower")
            or not episodes or len(pack["episodes"]) != len(episodes)):
        raise SemanticError(_LAYOUT)
    seen = set()
    total = 0
    for ep, meta in zip(episodes, pack["episodes"]):
        if (meta["id"] != ep["id"] or meta["task"] != ep["task"]
                or meta["frames"] != len(ep["action"]) or meta["frames"] != len(ep["state"])
                or not 1 <= len(meta["cameras"]) <= 2):
            raise SemanticError(_LAYOUT)
        for cam in meta["cameras"]:
            name = cam["file"]
            if not re.fullmatch(r"field-[a-z0-9-]+-[0-9]+-[0-9]+\.mp4", name) or name in seen:
                raise SemanticError(_LAYOUT)
            seen.add(name)
            clip = source / name
            if clip.is_symlink() or not clip.is_file() or clip.stat().st_size > 64 * _MIB:
                raise SemanticError(_LAYOUT)
            total += clip.stat().st_size
            if total > 1024 * _MIB:
                raise SemanticError("Use at most 1 GiB of prepared camera files per labeling job.")
            shutil.copyfile(clip, dest / name)
    (dest / manifest.name).write_bytes(raw)
    return hashlib.sha256(raw).hexdigest()


def _run(runner: Path, folder: Path, phase: str, authorization: dict | None = None) -> dict:
    """Never forward subprocess output, environment or file paths to clients."""
    live = phase == "live"
    if live != bool(authorization) or phase not in ("check", "preview", "live"):
        raise SemanticError(_FAILED)
    args = ["node", "labeler.mjs" if live else "label.mjs", str(folder)]
    if live:
        args.extend(["--use-credits", "--send-crops", "--limit-inr", str(min(9, authorization["milli"] / 1000))])
    else:
        args.append("--" + phase)
    # No inherited NODE_OPTIONS, API credentials, proxies or .env loaders.
    env = {"PATH": os.environ.get("PATH", os.defpath), "HOME": str(runner), "TMPDIR": str(runner), "LANG": "C"}
    # Keep Node and FFmpeg in the worker's process group. Cancelling a job
    # kills the entire group, including any in-flight provider request.
    child = subprocess.run(
        args, cwd=runner, env=env, input=json.dumps(authorization).encode() if live else b"",
        stdout=subprocess.PIPE if phase == "check" else subprocess.DEVNULL,
        stderr=subprocess.DEVNULL, timeout={"check": 60, "preview": 180, "live": 600}[phase],
    )
    if not live:
        if child.returncode:
            raise SemanticError(_LAYOUT if phase == "check" else "The station could not decode every selected camera frame.")
        return json.JSONDecoder().raw_decode(child.stdout.decode())[0] if phase == "check" else {}
    receipt = json.loads((runner / "attempts.json").read_bytes())
    if receipt["limit"]:
        raise SemanticError("The managed inference allowance was reached. No partial labels were applied.")
    if child.returncode and receipt.get("status") in (400,401,402,403,404,408,413,422,429,500,502,503,504):
        raise SemanticError(f"Sarvam returned HTTP {receipt['status']} after {receipt['calls']} attempts. No partial labels were applied.")
    if child.returncode or not 0 < receipt["calls"] <= authorization["calls"]:
        raise SemanticError(_FAILED)
    meter = json.loads((runner / ".runtime/semantic/meter.json").read_bytes())
    if not 0 <= meter["spent"] <= authorization["milli"] / 1000:
        raise SemanticError(_FAILED)
    counts = receipt["byModel"]
    if (not counts or not set(counts).issubset(_MODELS) or any(type(v) is not int or v <= 0 for v in counts.values())
            or not 0 < sum(counts.values()) == receipt["succeeded"] <= receipt["calls"]):
        raise SemanticError(_FAILED)
    return {"calls": receipt["calls"], "successfulCalls": receipt["succeeded"], "modelCalls": counts,
            "reservedINR": receipt["reserved"] / 1000, "estimatedINR": meter["spent"]}


def _watch_counts(path: Path, finished: threading.Event, progress: Callable[[str], None]) -> None:
    """Report successful provider responses only. Never forward generated text or raw logs."""
    last = 0
    while not finished.wait(.6):
        try:
            counts = json.loads(path.read_bytes())
            total = counts["succeeded"]
            models = counts["byModel"]
            if type(total) is not int or not last < total <= 288 or not set(models).issubset(_MODELS):
                continue
            last = total
            if "embeddinggemma-2" in models:
                stage = "Matching related instructions"
            elif "sarvam-105b" in models:
                stage = "Writing and checking instructions"
            else:
                stage = "Checking camera evidence"
            progress(f"Sarvam · {stage} · {total} responses")
        except (OSError, KeyError, ValueError, TypeError):
            continue


def _managed(data: dict, work: Path, progress: Callable[[str], None]) -> tuple[list, list, dict]:
    if not isinstance(data.get("prepared"), Path):
        raise SemanticError(_LAYOUT)
    limits = _limits()
    if len(data["episodes"]) * 3 + 1 > limits[0]:
        raise SemanticError(_TOO_LARGE)
    key = os.environ.get("SARVAM_API_KEY", "").strip()
    if not re.fullmatch(r"[!-~]{1,1024}", key):
        raise SemanticError("Managed Sarvam labeling is not configured on this station.")
    progress("Checking camera hashes, task profile and gripper intervals")
    with tempfile.TemporaryDirectory(prefix="semantic-", dir=work) as tmp:
        root = Path(tmp).resolve()
        folder, runner = root / "input", root / "runner"
        folder.mkdir(mode=0o700)
        runner.mkdir(mode=0o700)
        _toolkit(runner)
        digest = _stage(data, work, folder)
        check = _run(runner, folder, "check")
        plan = _plan(check, limits)
        progress("Decoding selected camera crops before provider requests")
        _run(runner, folder, "preview")
        progress("Running Sarvam on selected crops and checking proposed instructions")
        finished = threading.Event()
        watcher = threading.Thread(target=_watch_counts, args=(runner / "counts.json", finished, progress), daemon=True)
        watcher.start()
        try:
            usage = _run(runner, folder, "live", {"key": key, "calls": limits[0], "milli": limits[1],
                                                "extended": os.environ.get("KINETIC_LABEL_PROFILE") == "extended"})
        finally:
            finished.set()
            watcher.join()
        if set(usage["modelCalls"]) - set(_MODELS):
            raise SemanticError(_FAILED)
        # The trusted CLI validates its own sidecar against the input gripper
        # intervals, frame indices, label schema and flags before returning.
        output = folder / "kinetic-labels.json"
        if output.is_symlink() or not output.is_file() or output.stat().st_size > 5_000_000:
            raise SemanticError(_FAILED)
        raw = output.read_bytes()
        result = json.loads(raw)
        if (result["version"] != "kinetic.folder.v1" or result["source"] != digest
                or not result["models"] or not set(result["models"]).issubset(_MODELS)
                or key.encode() in raw):
            raise SemanticError(_FAILED)
        return result["labels"], result["models"], {**plan, **usage, "maxCalls": limits[0], "limitINR": limits[1] / 1000}


def _saved(data: dict) -> tuple[list, list]:
    labels = data.get("labels")
    canonical = json.dumps(labels, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False)
    if hashlib.sha256(canonical.encode()).hexdigest() != _SAVED[data["example"]]:
        raise SemanticError("The saved Sarvam evidence does not match this bundled example.")
    models = list(_MODELS)
    if not any(label["proposed"].get("repair") for label in labels):
        models.remove("sarvam-105b-conversations")
    return labels, models


def _apply(data: dict, labels: list, models: list, mode: str, usage: dict) -> dict:
    episodes = data["episodes"]
    if len(episodes) != len(labels) or any(e["id"] != l["episode"] for e, l in zip(episodes, labels)):
        raise SemanticError("The Sarvam results do not match the episode order.")
    # Match src/semantic.ts canUse. A supported instruction never clears
    # telemetry, train/validation or any other independently established hold.
    changes = []
    rows = []
    for ep, label in zip(episodes, labels):
        proposal = label["proposed"]
        instruction = proposal["instruction"].strip()
        flags = label["flags"]
        check = label.get("check", {}).get("choice", "not checked")
        supported = bool(not flags and proposal["kind"] != "inspect" and instruction
                         and check == "supported" and label["events"])
        hold = ep.get("hold", "")
        if not supported:
            # Bundled ingestion may have already recorded the same concerns.
            reasons = flags or ["No supported instruction"]
            parts = hold.split(" · ") if hold else []
            hold = " · ".join(dict.fromkeys([*parts, *reasons]))
        changes.append({"label": label, "hold": hold, "proposedTask": instruction if supported and not hold else ""})
        window = label.get("window")
        rows.append({
            "episode": label["episode"], "kind": proposal["kind"], "instruction": instruction, "hold": hold,
            "flags": flags, "supported": supported, "prism": check,
            "picks": [{k: o[k] for k in ("close", "frame", "open", "color")} for o in label["events"]],
            "displacement": window["scene"]["choice"] if window else None,
            "comparison": {k: window[k] for k in ("first", "last", "left", "right")} if window else None,
        })
    # Include both a recovery and an abstention when available, rather than
    # returning the first few near-identical transfer instructions.
    samples = []
    for pick in (
        lambda r: not r["hold"] and r["kind"] == "recovery",
        lambda r: not r["supported"] and bool(r["instruction"]),
        lambda r: not r["hold"] and r["kind"] == "transfer",
        lambda r: not r["instruction"],
    ):
        row = next((r for r in rows if pick(r) and r not in samples), None)
        if row:
            samples.append(row)
    labeled = sum(r["supported"] for r in rows)
    summary = {
        "mode": mode, "models": models, "calls": 0, **usage, "reviewed": len(rows),
        "proposed": sum(bool(r["instruction"]) for r in rows), "labeled": labeled,
        "eligible": sum(not r["hold"] for r in rows), "holds": sum(bool(r["hold"]) for r in rows),
        "semanticHolds": len(rows) - labeled, "recoveries": sum(
            r["kind"] == "recovery" and not r["hold"] for r in rows
        ),
        "samples": samples or rows[:1], "decisions": rows,
        "note": ("Saved Sarvam evidence. No provider calls. " if mode == "saved" else "Live Sarvam evidence. ")
                + "Instructions are model proposals. Check the recordings before use.",
    }
    for ep, change in zip(episodes, changes):
        ep.update(change)
    data["labels"] = labels
    return summary


def enrich(data: dict, work: Path, progress: Callable[[str], None], *, live: bool = False) -> dict:
    """Apply verified labels atomically, or retain a motion-only offline job."""
    if type(live) is not bool:
        raise SemanticError("A boolean opt-in is required for managed labeling.")
    try:
        if data.get("example") in _SAVED:
            progress("Checking saved Sarvam evidence against the bundled example")
            labels, models = _saved(data)
            return _apply(data, labels, models, "saved", {})
        if live:
            labels, models, usage = _managed(data, work, progress)
            progress("Matching verified proposals and review holds to episode IDs")
            return _apply(data, labels, models, "live", usage)
    except SemanticError:
        raise
    except (OSError, ValueError, KeyError, IndexError, TypeError, AttributeError, RecursionError,
            zipfile.BadZipFile, subprocess.SubprocessError):
        raise SemanticError(_FAILED) from None
    return {
        "mode": "offline", "models": [], "calls": 0, "reviewed": 0, "proposed": 0, "labeled": 0,
        "eligible": 0, "holds": sum(bool(ep.get("hold")) for ep in data["episodes"]),
        "semanticHolds": 0, "recoveries": 0, "samples": [], "decisions": [],
        "note": "Motion-only analysis. No Sarvam requests or semantic labels.",
    }
