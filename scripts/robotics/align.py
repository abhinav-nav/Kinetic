#!/usr/bin/env python3
"""Read-only alignment of one Kinetic export with one recorded telemetry episode."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import os
import statistics
import subprocess
import sys
import tempfile
from bisect import bisect_left, bisect_right
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
COLUMNS = ("index", "episode_index", "frame_index", "timestamp")
EPISODE_COLUMNS = (
    "episode_index", "data/chunk_index", "data/file_index",
    "dataset_from_index", "dataset_to_index", "length",
)
MAX_ROWS = 2_000_000
LIMITS = {
    "max_abs_skew_ppm": 5000,
    "max_anchor_residual_ms": 20,
    "max_frame_gap_periods": 1.6,
    "max_pair_error_ms": 55,
    "max_kinetic_gap_ms": 320,
}


class Reject(ValueError):
    """An alignment is unsafe or insufficiently supported by evidence."""

    def __init__(self, reason, **details):
        super().__init__(reason)
        self.details = details


def require(condition, reason, **details):
    if not condition:
        raise Reject(reason, **details)


def index(v):
    # Prevent accidental coercion of nulls, floats, booleans or scientific notation.
    require(type(v) is int or (isinstance(v, str) and v.isascii() and v.isdigit()),
            "Expected nonnegative integer frame identifiers")
    i = int(v)
    require(0 <= i < 2**63, "Identifier outside the signed 64-bit range")
    return i


def number(v):
    require(type(v) in (str, float, int), "Expected a numeric timestamp")
    value = float(v)
    require(math.isfinite(value), "Non-finite number")
    return value


def read_export(path):
    require(path.is_file() and path.stat().st_size <= 32 * 1024**2,
            "Evidence file missing or above 32 MiB")
    reader = (["--import", "tsx", "scripts/robotics/read.mts"]
              if (ROOT / "scripts/robotics/read.mts").is_file()
              else ["scripts/robotics/read.mjs"])
    p = subprocess.run(
        ["node", *reader, str(path.resolve())],
        cwd=ROOT, capture_output=True, timeout=30, text=True, check=False,
    )
    require(p.returncode == 0, "Kinetic replay rejected the export or Node dependencies are missing")
    return json.loads(p.stdout)


def csv_rows(path, episode):
    with path.open(encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        fields = reader.fieldnames or []
        require(len(fields) == len(set(fields)) and set(COLUMNS).issubset(fields),
                "CSV must include unique index, episode_index, frame_index and timestamp columns")
        for r in reader:
            require(None not in r, "Telemetry row has extra values")
            if index(r["episode_index"]) == episode:
                yield r


def parquet_rows(path, episode, keys):
    try:
        import pyarrow.parquet as pq
    except ImportError as exc:
        raise Reject("Install pyarrow for Parquet. See docs/robotics.md") from exc
    pf = pq.ParquetFile(path)
    require(set(keys).issubset(pf.schema_arrow.names), "Parquet shard missing required columns")
    # Never load action vectors, images, task descriptions or joint positions.
    for batch in pf.iter_batches(columns=list(keys), batch_size=65536):
        import pyarrow.compute as pc
        yield from batch.filter(pc.equal(batch.column("episode_index"), episode)).to_pylist()


def dataset_shard(root, episode):
    meta = json.loads((root / "meta/info.json").read_text(encoding="utf-8"))
    require(str(meta["codebase_version"]).lstrip("v").split(".")[0] == "3",
            "Expected LeRobot v3 metadata")
    rows = []
    for p in sorted((root / "meta/episodes").glob("chunk-*/file-*.parquet")):
        rows.extend(parquet_rows(p, episode, EPISODE_COLUMNS))
        require(len(rows) <= 1, "Duplicate episode metadata")
    require(len(rows) == 1, "Episode missing in meta/episodes")
    m = {k: index(v) for k, v in rows[0].items()}
    require(m["dataset_to_index"] - m["dataset_from_index"] == m["length"],
            "Conflicting LeRobot episode bounds")
    chunk, file = m["data/chunk_index"], m["data/file_index"]
    path = root / "data" / f"chunk-{chunk:03d}" / f"file-{file:03d}.parquet"
    return path, m, number(meta["fps"])


def file_digest(path):
    h = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024**2), b""):
            h.update(chunk)
    return h.hexdigest()


def read_episode(source, episode):
    """Return only keys and timestamps. Never infer an episode from file order."""
    meta = fps = None
    if source.is_dir():
        source, meta, fps = dataset_shard(source, episode)
    before = source.stat()
    if source.suffix.lower() == ".csv":
        iterator = csv_rows(source, episode)
        kind = "csv"
    else:
        require(source.suffix.lower() == ".parquet", "Source must be CSV, Parquet or a v3 root")
        iterator = parquet_rows(source, episode, COLUMNS)
        kind = "lerobot-v3" if meta else "parquet"
    rows = []
    fingerprint = hashlib.sha256()
    for r in iterator:
        require(len(rows) < MAX_ROWS, "Episode exceeds two million rows")
        row = tuple(index(r[k]) for k in COLUMNS[:3]) + (number(r["timestamp"]) * 1000,)
        i, ep, fi, t = row
        require(ep == episode and 0 <= t < 1e12, "Wrong episode or invalid timestamp")
        if rows:
            last_i, _, last_fi, last_t = rows[-1]
            require(i > last_i and fi > last_fi and t > last_t,
                    "Duplicate or regressing telemetry index, frame_index or timestamp")
        if meta:
            require(fi == len(rows) and i == meta["dataset_from_index"] + fi,
                    "LeRobot row IDs do not match episode metadata")
        fingerprint.update(f"{i},{ep},{fi},{t.hex()}\n".encode())
        rows.append(row)
    require(len(rows) >= 3, "Episode is absent or has fewer than three rows")
    require(not meta or len(rows) == meta["length"], "LeRobot shard is incomplete")
    digest = file_digest(source)
    after = source.stat()
    # A capture that was still being appended can have a stale timebase.
    require((before.st_ino, before.st_size, before.st_mtime_ns) ==
            (after.st_ino, after.st_size, after.st_mtime_ns), "Source changed during read")
    return rows, dict(kind=kind, episode_index=episode, row_count=len(rows), shard_sha256=digest,
                      index_clock_sha256=fingerprint.hexdigest(), fps=fps)


def fit(anchors, samples, times):
    require(isinstance(anchors, list) and 3 <= len(anchors) <= 100,
            "Supply at least three paired clock observations")
    x = [number(a["kinetic_ms"]) for a in anchors]
    y = [number(a["recorder_ms"]) for a in anchors]
    for axis in (x, y):
        require(all(b > a for a, b in zip(axis, axis[1:])),
                "Anchors must strictly increase on both clocks")
    require(x[0] <= samples[0] and x[-1] >= samples[-1] and x[-1] - x[0] >= 500,
            "Clock anchors must bracket all samples and span at least 500 ms")
    require(y[0] >= times[0] - .01 and y[-1] <= times[-1] + .01,
            "Clock anchors outside the recorder episode")
    require(any(.15 <= (u - x[0]) / (x[-1] - x[0]) <= .85 for u in x[1:-1]),
            "Need an interior clock observation")
    mx, my = statistics.fmean(x), statistics.fmean(y)
    scale = sum((a - mx) * (b - my) for a, b in zip(x, y)) / sum((a - mx)**2 for a in x)
    offset = my - scale * mx
    residuals = [b - (scale * a + offset) for a, b in zip(x, y)]
    max_error = max(map(abs, residuals))
    skew = (scale - 1) * 1e6
    require(abs(skew) <= LIMITS["max_abs_skew_ppm"] + 1e-6,
            "Clock rate mismatch", skew_ppm=round(skew, 4))
    require(max_error <= LIMITS["max_anchor_residual_ms"],
            "Clock residual is too large", max_residual_ms=round(max_error, 4))
    return dict(scale=scale, offset_ms=offset, skew_ppm=round(skew, 5),
                max_residual_ms=round(max_error, 6),
                rms_residual_ms=round(math.sqrt(statistics.fmean(e*e for e in residuals)), 6),
                anchors=[dict(kinetic_ms=a, recorder_ms=b) for a, b in zip(x, y)])


def align(evidence, rows, source, clock, simulation):
    samples = evidence["time"]
    require(clock["take_id"] == evidence["id"], "Clock belongs to another take")
    require(clock["take_sha256"] == evidence["sha256"], "Evidence changed since anchors were recorded")
    require(clock["shard_sha256"] == source["shard_sha256"], "Recorder file changed or incorrect dataset")
    require(index(clock["episode_index"]) == source["episode_index"], "Clock episode mismatch")
    require(clock["index_clock_sha256"] == source["index_clock_sha256"],
            "Clock does not match this episode's frame IDs and timestamps")
    require((evidence["origin"] in {"fixture", "test"}) == simulation,
            "Simulated evidence requires --simulation and real evidence forbids it")
    require(len(samples) >= 3, "Insufficient Kinetic evidence")
    gaps = [b - a for a, b in zip(samples, samples[1:])]
    require(min(gaps) > 0 and max(gaps) <= LIMITS["max_kinetic_gap_ms"],
            "Kinetic clock gap", max_gap_ms=max(gaps))
    fps = number(clock["fps"])
    require(1 <= fps <= 5000, "Invalid nominal recorder FPS")
    require(source["fps"] is None or abs(fps-source["fps"]) < .001,
            "FPS disagrees with LeRobot metadata")
    times = [r[-1] for r in rows]
    model = fit(clock["anchors"], samples, times)
    def convert(t):
        return t * model["scale"] + model["offset_ms"]

    mapped = [convert(t) for t in samples]
    require(mapped[0] >= times[0] - .01 and mapped[-1] <= times[-1] + .01,
            "Fitted clock requires extrapolation past recorded data")
    # Include bracketing frames and every interval intersecting the take.
    lo = max(0, bisect_right(times, mapped[0] + .01) - 1)
    hi = min(len(times) - 1, bisect_left(times, mapped[-1] - .01))
    require(hi > lo, "Not enough bracketing rows")
    period = 1000 / fps
    intervals = [times[j+1] - times[j] for j in range(lo, hi)]
    dropped = [rows[j][0] for j in range(lo, hi)
               if rows[j+1][0] - rows[j][0] != 1 or rows[j+1][2] - rows[j][2] != 1
               or times[j+1] - times[j] > period * LIMITS["max_frame_gap_periods"]]
    require(not dropped, "Recorder dropout in mapped window",
            gap_count=len(dropped), first_gaps_after_index=dropped[:8],
            max_gap_ms=round(max(intervals), 4))
    require(abs(statistics.median(intervals) - period) <= period * .2,
            "Recorder cadence differs from nominal FPS")
    tolerance = min(LIMITS["max_pair_error_ms"], .65 * period)
    mapping = []
    for k, mapped_t in enumerate(mapped):
        j = bisect_left(times, mapped_t)
        nearest = min((v for v in (j-1, j) if lo <= v <= hi),
                      key=lambda v: abs(times[v]-mapped_t))
        i, ep, fi, t = rows[nearest]
        delta = t - mapped_t
        if abs(delta) > tolerance:
            continue
        mapping.append(dict(sample=k, kinetic_ms=samples[k], index=i, episode_index=ep,
                            frame_index=fi, recorder_ms=round(t, 6), delta_ms=round(delta, 6)))
    coverage = len(mapping)/len(samples)
    require(coverage == 1, "Incomplete temporal coverage", coverage=coverage,
            paired=len(mapping), requested=len(samples))
    require(len({r["index"] for r in mapping}) == len(mapping),
            "Recorder cadence too low for unique frame associations")
    outcome = evidence["result"]
    status = outcome["status"]
    require(outcome["onset"] in samples and outcome["at"] in samples,
            "Incident bounds missing from evidence")
    start, end = convert(outcome["onset"]), convert(outcome["at"])
    first = mapping[samples.index(outcome["onset"])]
    last = mapping[samples.index(outcome["at"])]
    status_kind = {"block": "violation", "bin": "violation", "ready": "settle", "review": "review"}
    return {
        "format": "kinetic.alignment.v1", "simulation": simulation,
        "purpose": "review_only", "consent_attested": True, "source": {**source, "fps": fps},
        "evidence": {k: evidence[k] for k in ("id", "sha256", "version", "origin", "review")},
        "clock": model, "policy": LIMITS,
        "quality": dict(coverage=coverage, matched=len(mapping), kinetic_max_gap_ms=max(gaps),
                        recorder_max_gap_ms=round(max(intervals), 6), recorder_gap_count=0,
                        max_abs_delta_ms=max(abs(m["delta_ms"]) for m in mapping),
                        pair_tolerance_ms=round(tolerance, 6)),
        "window": dict(kind=status_kind[status], verdict=status,
                       onset_ms=outcome["onset"], decision_ms=outcome["at"],
                       recorder_start_ms=round(start, 6), recorder_end_ms=round(end, 6),
                       start_index=first["index"], end_index=last["index"],
                       first_frame_index=first["frame_index"], last_frame_index=last["frame_index"]),
        "pairs": mapping,
    }


def write_once(path, result):
    # Same-directory atomic installation, refusing existing paths and symlinks.
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", delete=False, encoding="utf8") as f:
        temp = Path(f.name)
        try:
            json.dump(result, f, allow_nan=False, ensure_ascii=False, indent=2)
            f.write("\n")
            f.flush()
            os.fsync(f.fileno())
            os.link(temp, path)
        finally:
            temp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True, help="CSV, v3 Parquet shard or v3 root")
    parser.add_argument("--episode", type=int, required=True, help="Exact recorder episode_index")
    parser.add_argument("--consent", action="store_true", required=True,
                        help="I am authorized to process these recordings and create a local sidecar")
    parser.add_argument("--inspect", action="store_true", help="Only print timing fingerprint and bounds")
    parser.add_argument("--simulation", action="store_true", help="For test and fixture takes only")
    parser.add_argument("--evidence", type=Path)
    parser.add_argument("--clock", type=Path)
    parser.add_argument("--out", type=Path, help="New local JSON sidecar path, never overwritten")
    args = parser.parse_args()
    if not args.inspect and not (args.evidence and args.clock and args.out):
        parser.error("--evidence, --clock and --out are required unless using --inspect")
    try:
        rows, source = read_episode(args.source, index(args.episode))
        if args.inspect:
            report = dict(**source, first_ms=rows[0][-1], last_ms=rows[-1][-1])
            if args.evidence:
                take = read_export(args.evidence)
                report.update(take_id=take["id"], take_sha256=take["sha256"],
                              take_first_ms=take["time"][0], take_last_ms=take["time"][-1])
            print(json.dumps(report))
            return 0
        require(not args.out.exists() and not args.out.is_symlink(), "Output already exists")
        evidence = read_export(args.evidence)
        clock = json.loads(args.clock.read_text(encoding="utf8"))
        result = align(evidence, rows, source, clock, args.simulation)
        write_once(args.out, result)
        print(json.dumps({k: result[k] for k in ("simulation", "purpose", "quality", "clock", "window")}))
        return 0
    except Reject as e:
        report = {"error": str(e), **e.details}
    except (OSError, subprocess.SubprocessError, KeyError, TypeError, ValueError, ArithmeticError) as e:
        report = {"error": "Invalid input, missing dependency or storage failure", "type": type(e).__name__}
    print(json.dumps(report), file=sys.stderr)
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
