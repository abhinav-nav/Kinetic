"""Local integration tests for the Python and TypeScript interoperability path."""
import copy
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
TOOL = ROOT / "scripts/robotics"
FIX = TOOL / "example"
sys.path.insert(0, str(TOOL))
import align as k


class ClockJoin(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.clock = json.loads((FIX / "anchors.json").read_text())
        cls.take = k.read_export(FIX / "synthetic-export.json")
        cls.rows, cls.src = k.read_episode(FIX / "index.csv", 7)

    def join(self, **updates):
        inputs = dict(evidence=self.take, rows=self.rows, source=self.src,
                      clock=copy.deepcopy(self.clock), simulation=True)
        inputs.update(updates)
        return k.align(**inputs)

    def test_clock_fit_and_original_identifiers(self):
        result = self.join()
        self.assertEqual(result["quality"]["matched"], 61)
        self.assertEqual(result["quality"]["coverage"], 1)
        self.assertEqual(result["quality"]["max_abs_delta_ms"], 7.2)
        self.assertEqual(result["clock"]["skew_ppm"], 1200)
        self.assertAlmostEqual(result["clock"]["offset_ms"], 400)
        self.assertEqual(result["window"]["kind"], "violation")
        self.assertEqual(result["window"]["first_frame_index"], 112)
        self.assertEqual(result["window"]["last_frame_index"], 120)
        self.assertEqual(result["window"]["start_index"], 240)
        self.assertEqual(result["window"]["end_index"], 248)
        self.assertTrue(all(m["episode_index"] == 7 for m in result["pairs"]))
        self.assertNotIn("text", json.dumps(result))

    def test_insufficient_anchors_and_extrapolation(self):
        for anchors in (self.clock["anchors"][:2], self.clock["anchors"][::-1],
                        [dict(kinetic_ms=2, recorder_ms=402), *self.clock["anchors"][1:]]):
            with self.subTest(anchors=anchors), self.assertRaises(k.Reject):
                self.join(clock=dict(self.clock, anchors=anchors))

    def test_skew_and_residual_gate(self):
        clock = copy.deepcopy(self.clock)
        clock["anchors"][1]["recorder_ms"] += 50
        with self.assertRaisesRegex(k.Reject, "residual"):
            self.join(clock=clock)
        clock["anchors"][2]["recorder_ms"] += 200
        with self.assertRaisesRegex(k.Reject, "rate mismatch"):
            self.join(clock=clock)

    def test_ambiguous_identity_and_origin(self):
        for field, value in (("take_id", "bad"), ("take_sha256", "bad"), ("shard_sha256", "bad"),
                             ("episode_index", 8), ("index_clock_sha256", "bad")):
            with self.subTest(field=field), self.assertRaises(k.Reject):
                self.join(clock={**self.clock, field: value})
        for origin in ("test", "fixture"):
            with self.assertRaisesRegex(k.Reject, "simulation"):
                self.join(evidence=dict(self.take, origin=origin), simulation=False)
        with self.assertRaisesRegex(k.Reject, "simulation"):
            self.join(evidence=dict(self.take, origin="camera"))
        for origin in ("video", "camera"):
            projection = self.join(evidence=dict(self.take, origin=origin), simulation=False)
            self.assertFalse(projection["simulation"])
            self.assertEqual(projection["purpose"], "review_only")

    def test_dropped_robot_row_between_matched_times(self):
        # Dropped index 241 is between matching Kinetic frames. Pairwise nearest
        # neighbors alone cannot detect the gap.
        rows = self.rows[:113] + self.rows[114:]
        with self.assertRaisesRegex(k.Reject, "dropout") as error:
            self.join(rows=rows)
        self.assertEqual(error.exception.details["first_gaps_after_index"], [240])
        with self.assertRaisesRegex(k.Reject, "Kinetic clock gap"):
            self.join(evidence=dict(self.take, time=[0, 400, 500]))

    def test_unsorted_and_duplicate_nan_rejected(self):
        header = "index,episode_index,frame_index,timestamp\n0,7,0,0\n1,7,1,0.025\n"
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "bad.csv"
            for row in ("2,7,1,0.05", "3,7,2,nan", "1,7,2,0.05", "2,7,2,0.015"):
                path.write_text(header + row)
                with self.subTest(row=row), self.assertRaises(k.Reject):
                    k.read_episode(path, 7)

    def test_replay_detects_tampered_export(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "take.kinetic.json"
            path.write_text((FIX / "synthetic-export.json").read_text().replace('"block"', '"ready"'))
            with self.assertRaisesRegex(k.Reject, "replay rejected"):
                k.read_export(path)

    def test_cli_consent_no_overwrite_and_no_output_on_error(self):
        with tempfile.TemporaryDirectory() as temp:
            out = Path(temp) / "audit.json"
            command = [sys.executable, str(TOOL / "align.py"), "--evidence", str(FIX / "synthetic-export.json"),
                       "--source", str(FIX / "index.csv"), "--episode", "7", "--clock", str(FIX / "anchors.json"),
                       "--out", str(out)]
            def run(*flags):
                return subprocess.run(command + list(flags), capture_output=True, timeout=20)
            for flags in [(), ("--consent",), ("--simulation",)]:
                self.assertEqual(run(*flags).returncode, 2)
                self.assertFalse(out.exists())
            self.assertEqual(run("--consent", "--simulation").returncode, 0)
            first = out.read_bytes()
            self.assertEqual(json.loads(first), self.join())
            self.assertEqual(run("--consent", "--simulation").returncode, 2)
            self.assertEqual(out.read_bytes(), first)
            if os.name == "posix":
                self.assertEqual(out.stat().st_mode & 0o077, 0)

    @unittest.skipUnless(importlib.util.find_spec("pyarrow"), "Optional Parquet tests need pyarrow")
    def test_v3_parquet_shard_and_episode_metadata(self):
        import pyarrow as pa
        import pyarrow.parquet as pq
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            data = root / "data/chunk-002/file-004.parquet"
            meta = root / "meta/episodes/chunk-000/file-000.parquet"
            for path in (data, meta):
                path.parent.mkdir(parents=True)
            (root / "meta/info.json").write_text(json.dumps({"fps": 40, "codebase_version": "v3.0"}))
            raw = [(127, 6, 127, 3175.), *self.rows, (409, 8, 0, 0.)]
            table = pa.table({
                "index": [r[0] for r in raw], "episode_index": [r[1] for r in raw],
                "frame_index": [r[2] for r in raw],
                "timestamp": pa.array([r[3]/1000 for r in raw], type=pa.float32())
            })
            pq.write_table(table, data, row_group_size=33)
            ep = {"episode_index": [7], "data/chunk_index": [2], "data/file_index": [4],
                  "dataset_from_index": [128], "dataset_to_index": [409], "length": [281]}
            pq.write_table(pa.table(ep), meta)
            for path in (data, root):
                rows, src = k.read_episode(path, 7)
                clock = dict(self.clock, index_clock_sha256=src["index_clock_sha256"],
                             shard_sha256=src["shard_sha256"])
                result = self.join(rows=rows, source=src, clock=clock)
                self.assertEqual(result["quality"]["coverage"], 1)
                self.assertEqual(result["window"]["start_index"], 240)
            ep["dataset_to_index"] = [410]
            pq.write_table(pa.table(ep), meta)
            with self.assertRaisesRegex(k.Reject, "bounds"):
                k.read_episode(root, 7)


if __name__ == "__main__":
    unittest.main()
