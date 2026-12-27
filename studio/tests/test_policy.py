"""Independent training, numerical and offline checkpoint tests. All inputs stay local."""
import io
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
import zipfile

import numpy as np

from studio.policy import train
from studio.predict import load, predict


ASSETS = Path(__file__).resolve().parents[2] / "public" / "assets"


def _field(path):
    """Read bundled numeric rows without relying on the Studio ingestion service."""
    field = json.loads(path.read_text(encoding="utf-8"))
    matrix = np.loadtxt(io.StringIO(field["csv"]), delimiter=",", skiprows=1)
    end = 4 + len(field["actions"])
    rows = []
    for meta in field["episodes"]:
        values = matrix[matrix[:, 0] == meta["id"]]
        rows.append(dict(id=meta["id"], group=meta["source"] or "episode:" + str(meta["id"]),
                         task=meta["task"], hold="", state=values[:, end:], action=values[:, 4:end]))
    return {**{k: field[k] for k in ("name", "states", "actions", "fps")}, "episodes": rows}


def _synthetic(n=8, frames=128, labelled=False):
    rows = []
    for i in range(n):
        s = np.random.default_rng(123 + i).uniform(-1, 1, (frames, 2))
        y = np.column_stack((s[:, 0] ** 2 + s[:, 1] * 0.2, s[:, 0] * s[:, 1]))
        episode = dict(id=i, group=f"source-{i // 2}", task="Synthetic", state=s, action=y, hold="")
        if labelled:
            episode["split"] = "train" if i < n - 2 else "validation"
        rows.append(episode)
    return dict(name="Synthetic regression", states=["x", "y"], actions=["a", "b"], fps=10., episodes=rows)


class PolicyTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.messages = []

    def fit(self, data, folder="run", epochs=2, seed=42):
        return train(data, self.root / folder, self.messages.append, epochs=epochs, seed=seed)

    def test_real_field_data_both_checkpoints_and_metrics_on_identical_held_out_rows(self):
        for name in ("field-d1v1", "field-so101", "field-ur5"):
            with self.subTest(dataset=name):
                data = _field(ASSETS / (name + ".json"))
                out = self.root / name
                r = self.fit(data, name, epochs=4)
                self.assertEqual(r["version"], "kinetic.policy.v1")
                self.assertEqual(r, json.loads((out / "metrics.json").read_text()))
                self.assertIn("offline", (out / "model-card.md").read_text())
                split = r["split"]
                index = {row["id"]: row for row in data["episodes"]}
                training = [index[i] for i in split["train"]]
                val = [index[i] for i in split["validation"]]
                self.assertTrue({row["group"] for row in training}.isdisjoint({row["group"] for row in val}))
                self.assertEqual(sorted(split["train"] + split["validation"]), sorted(index))
                y = np.concatenate([row["action"] for row in training])
                actual = np.concatenate([row["action"] for row in val])
                np.testing.assert_allclose(r["normalization"]["actionScale"], y.std(axis=0), rtol=1e-5)
                self.assertEqual(r["counts"]["validationFrames"], len(actual))
                self.assertEqual(r["counts"]["trainFrames"], len(y))
                self.assertGreater(r["counts"]["idleFrames"], 0)
                self.assertEqual(r["preview"]["episode"], val[0]["id"])
                self.assertEqual(r["preview"]["frames"], list(range(min(240, len(val[0]["state"])))))
                self.assertTrue(any("epoch 1 of 4" in m and "unfiltered" in m for m in self.messages))
                self.assertTrue(any("epoch 1 of 4" in m and "curated" in m for m in self.messages))
                for variant, filename in (("baseline", None), ("curated", "policy.npz"),
                                          ("unfiltered", "unfiltered.npz")):
                    metrics = r["models"][variant]
                    if filename:
                        model = load(out / filename)
                        self.assertTrue(all(not arr.dtype.hasobject for arr in model.values()))
                        self.assertEqual(model["variant"].item(), variant)
                        self.assertEqual(model["state_names"].tolist(), data["states"])
                        self.assertEqual(model["action_names"].tolist(), data["actions"])
                        pred = np.concatenate([predict(model, row["state"]) for row in val])
                        n = len(r["preview"]["frames"])
                        np.testing.assert_allclose(pred[:n], r["preview"][variant], rtol=2e-4, atol=1e-4)
                        self.assertEqual(len(metrics["curve"]), 4)
                        self.assertEqual(metrics["curve"][-1]["validation"], metrics["nmae"])
                        self.assertLess(metrics["nmae"], r["models"]["baseline"]["nmae"])
                    else:
                        pred = y.mean(axis=0)
                        self.assertEqual(metrics["curve"], [])
                    diff = pred - actual
                    mae = np.abs(diff).mean(axis=0)
                    self.assertEqual([c["name"] for c in metrics["channels"]], data["actions"])
                    np.testing.assert_allclose([c["mae"] for c in metrics["channels"]], mae,
                                               rtol=2e-4, atol=1e-5)
                    np.testing.assert_allclose([metrics["nmae"], metrics["mae"], metrics["rmse"]],
                                               [(mae / y.std(axis=0)).mean(), mae.mean(), np.sqrt((diff**2).mean())],
                                               rtol=2e-4, atol=1e-5)

    def test_reordering_and_changing_validation_cannot_change_learned_parameters(self):
        data = _synthetic()
        original = self.fit(data, "a")
        data["episodes"].reverse()
        repeated = self.fit(data, "b")
        self.assertEqual(original, repeated)
        for ep in data["episodes"]:
            if ep["id"] in original["split"]["validation"]:
                ep["state"] *= -3
                ep["action"] += 40
                ep["hold"] = "Validation only"
        modified = self.fit(data, "c")
        self.assertEqual(modified["split"], original["split"])
        self.assertGreater(modified["models"]["curated"]["nmae"], 10)
        self.assertEqual(modified["curation"], original["curation"])
        for filename in ("policy.npz", "unfiltered.npz"):
            a, c = (load(self.root / folder / filename) for folder in ("a", "c"))
            for key in a:
                np.testing.assert_array_equal(a[key], c[key], err_msg=key)

    def test_provided_split_curation_counts_holds_idle_rows_and_does_not_trim_validation(self):
        data = _synthetic(n=6, frames=20, labelled=True)
        rows = data["episodes"]
        rows[0]["hold"] = "Excluded episode"
        rows[0]["action"] += 100
        rows[1]["action"][:8] = [0.25, 0.5]  # 5 frames retained at 10 Hz
        rows[4]["hold"] = "Validation hold"
        rows[4]["action"][:] = 9
        for row in rows:
            row["state"].setflags(write=False)
            row["action"].setflags(write=False)
        report = self.fit(data, epochs=6)
        self.assertEqual(report["split"]["train"], [0, 1, 2, 3])
        self.assertEqual(report["split"]["validation"], [4, 5])
        self.assertEqual(report["split"]["strategy"], "provided")
        counts = report["counts"]
        self.assertEqual([counts[k] for k in ("frames", "trainFrames", "validationFrames", "curatedFrames",
                                              "heldFrames", "idleFrames", "removedFrames")],
                         [120, 80, 40, 57, 20, 3, 23])
        self.assertEqual(counts["heldEpisodes"], 1)
        self.assertEqual(counts["validationHeldEpisodes"], 1)
        self.assertEqual([(r["id"], r["frames"]) for r in report["curation"]["removed"]], [(0, 20), (1, 3)])
        selected = np.r_[0:5, 8:20]
        retained = np.concatenate([rows[1]["action"][selected], rows[2]["action"], rows[3]["action"]])
        curated = load(self.root / "run" / "policy.npz")
        np.testing.assert_allclose(curated["y_mean"], retained.mean(axis=0), atol=1e-6)
        # Excluding labels must not create a fictitious jump over masked samples
        # or a derivative across the two independent episodes.
        d1 = [np.diff(r["state"], axis=0, prepend=r["state"][:1]) for r in rows[1:4]]
        expected = np.concatenate([d1[0][selected], d1[1], d1[2]])
        np.testing.assert_allclose(curated["x_mean"][2:4], expected.mean(axis=0), atol=1e-6)
        np.testing.assert_allclose(report["preview"]["actual"], np.full((20, 2), 9.))

    def test_excluding_inverted_labels_improves_predictions_on_clean_held_out_states(self):
        data = _synthetic(frames=256, labelled=True)
        for row in data["episodes"]:
            row["action"] = row["state"] @ np.array([[1., -0.6], [-0.5, -1.]])
            if row["id"] < 3:
                row["action"] *= -1
                row["hold"] = "Inverted action convention"
        r = self.fit(data, epochs=8)
        self.assertEqual(r["counts"]["heldFrames"], 3 * 256)
        self.assertLess(r["models"]["curated"]["mae"], 0.1 * r["models"]["unfiltered"]["mae"])

    def test_nonlinear_regression_learns_beyond_constant_and_linear_fits(self):
        data = _synthetic(frames=512, labelled=True)
        r = self.fit(data, epochs=20)
        model = load(self.root / "run" / "policy.npz")
        self.assertGreater(float(np.abs(model["w2"]).sum()), 0)
        self.assertEqual(r["counts"]["removedFrames"], 0)
        self.assertEqual(r["models"]["unfiltered"], r["models"]["curated"])
        curve = r["models"]["curated"]["curve"]
        self.assertLess(curve[-1]["validation"], curve[0]["validation"] * 0.5)
        self.assertLess(curve[-1]["validation"], r["models"]["baseline"]["nmae"] * 0.45)

    def test_predict_has_no_lookahead_and_preserves_history_across_chunks(self):
        self.fit(_synthetic())
        model = load(self.root / "run" / "policy.npz")
        states = np.random.default_rng(11).normal(size=(4200, 2))
        whole = predict(model, states)
        np.testing.assert_allclose(predict(model, states[:22]), whole[:22], atol=1e-5)
        np.testing.assert_allclose(predict(model, states[0]), whole[0], atol=1e-5)
        for i in (1, 3, 4095, 4096, 4097, 4199):
            last = predict(model, states[max(0, i - 3):i + 1])[-1]
            np.testing.assert_allclose(last, whole[i], atol=1e-5)
        for bad in ([], [[0]], [[True, False]], [1, np.inf], ["x", "y"], [np.nan, 1]):
            with self.assertRaises(ValueError):
                predict(model, bad)

    def test_constant_channels_are_finite_and_have_no_spurious_prediction_noise(self):
        data = _synthetic()
        for row in data["episodes"]:
            row["state"][:, 0] = 0
            row["action"][:, 0] = 7
        r = self.fit(data)
        json.dumps(r, allow_nan=False)
        self.assertEqual(r["normalization"]["actionScale"][0], 1)
        self.assertTrue(all(a[0] == 7 for a in r["preview"]["curated"]))

    def test_downloaded_script_runs_standalone_with_metrics_or_a_raw_vector(self):
        r = self.fit(_synthetic())
        out = self.root / "run"
        for variant, name in (("curated", "policy.npz"), ("unfiltered", "unfiltered.npz")):
            args = [sys.executable, "-I", "-B", str(out / "predict.py"), str(out / name)]
            kwargs = dict(cwd=self.root, env={"PATH": os.environ["PATH"]}, timeout=15,
                          capture_output=True, text=True, check=True)
            result = subprocess.run([*args, "--input", str(out / "metrics.json")], **kwargs)
            response = json.loads(result.stdout)
            self.assertEqual(response["actions"], r["actions"])
            np.testing.assert_allclose(response["predictions"], r["preview"][variant], atol=1e-5)
            result = subprocess.run(args, input=json.dumps(r["preview"]["states"][0]), **kwargs)
            np.testing.assert_allclose(json.loads(result.stdout)["predictions"], r["preview"][variant][0], atol=1e-5)

    def test_bad_checkpoints_fail_closed(self):
        self.fit(_synthetic())
        good = load(self.root / "run" / "policy.npz")
        invalid = self.root / "invalid.npz"
        invalid.write_bytes(b"not an archive")
        with self.assertRaises(ValueError):
            load(invalid)
        with zipfile.ZipFile(self.root / "run" / "policy.npz") as source, zipfile.ZipFile(invalid, "w") as dest:
            for name in source.namelist():
                dest.writestr(name, b"broken" if name == "skip.npy" else source.read(name))
        with self.assertRaises(ValueError):
            load(invalid)
        for bad in ({"x_scale": np.zeros_like(good["x_scale"])},
                    {"w1": np.full_like(good["w1"], np.nan)},
                    {"skip": good["skip"][:-1]}, {"version": np.array("unknown")},
                    {"extra": np.ones(1)}):
            np.savez_compressed(invalid, **{**good, **bad})
            with self.assertRaises(ValueError):
                load(invalid)

    def test_bad_rows_impossible_splits_and_unsafe_values_fail_before_export(self):
        def invalid(change):
            data = _synthetic(labelled=True)
            change(data, data["episodes"])
            with self.assertRaises(ValueError):
                self.fit(data)
            self.assertFalse((self.root / "run" / "policy.npz").exists())

        invalid(lambda d, e: d.update(episodes=[]))
        invalid(lambda d, e: d.update(episodes=e[:2]))
        invalid(lambda d, e: d.update(actions=["duplicate", "duplicate"]))
        invalid(lambda d, e: d.update(fps=float("inf")))
        invalid(lambda d, e: e[2].update(id=0))
        invalid(lambda d, e: e[0].update(group=e[-1]["group"]))
        invalid(lambda d, e: e[0].update(split="unsupported"))
        invalid(lambda d, e: e[0].pop("split"))
        invalid(lambda d, e: e[0].update(action=np.zeros((128, 3))))
        invalid(lambda d, e: e[0].update(state=np.zeros((127, 2))))
        invalid(lambda d, e: e[1].update(action=np.full((128, 2), float("nan")), hold="Held"))
        invalid(lambda d, e: e[-1].update(state=np.full((128, 2), 1e300)))
        invalid(lambda d, e: [row.update(hold="Held") for row in e if row["split"] == "train"])
        for config in ({"epochs": 0}, {"epochs": 1.2}, {"seed": -1}):
            with self.assertRaises(ValueError):
                self.fit(_synthetic(), **config)

    def test_progress_cancellation_prevents_incomplete_artifacts(self):
        def stop(msg):
            if "epoch 1" in msg and "curated" in msg:
                raise InterruptedError("Test interruption")

        with self.assertRaises(InterruptedError):
            train(_synthetic(), self.root / "stopped", stop, epochs=2)
        self.assertFalse((self.root / "stopped").exists())


if __name__ == "__main__":
    unittest.main()
