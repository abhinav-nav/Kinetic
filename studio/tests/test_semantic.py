"""Offline regression coverage. No environment discovery or provider network."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from studio import semantic as s

ROOT = Path(__file__).resolve().parents[2]
ASSETS = ROOT / "public/assets"
MINED = ROOT / "src/mined.json"
TOOLKIT = ROOT / ".runtime/public-build/site/assets/Kinetic-labeler.zip"
NODE = shutil.which("node")
PATH = os.environ.get("PATH", os.defpath)
NOOP = lambda _: None


def prepared(work, key="d1v1", n=1):
    """Stage only a handful of pinned public clips. Do not touch the originals."""
    pack = json.loads((ASSETS / f"field-{key}.json").read_bytes())
    pack["episodes"] = pack["episodes"][:n]
    pack["frames"] = sum(c["frames"] for c in pack["episodes"])
    pack["csv"] = "\n".join(pack["csv"].splitlines()[:pack["frames"] + 1]) + "\n"
    folder = work / "prepared"
    folder.mkdir()
    (folder / "field-test.json").write_text(json.dumps(pack))
    episodes = []
    for ep in pack["episodes"]:
        for cam in ep["cameras"]:
            shutil.copyfile(ASSETS / cam["file"], folder / cam["file"])
        episodes.append({"id": ep["id"], "task": ep["task"], "action": range(ep["frames"]),
                         "state": range(ep["frames"]), "hold": ""})
    return {"prepared": folder, "states": pack["states"], "actions": pack["actions"],
            "episodes": episodes, "fps": pack["fps"], "robot": pack["robot"]}


def fake_provider(runner):
    # The only fetch implementation available to our test subprocess is a
    # deterministic in-memory responder. FFmpeg sees only the prepared MP4.
    target = runner / "labeler.mjs"
    target.write_text("""
globalThis.fetch = async (url, init) => {
  const b = JSON.parse(init.body)
  if (!url.startsWith('https://api.sarvam.ai/v2/') || init.redirect !== 'error' ||
      init.headers['api-subscription-key'] !== 'test-only-nonsecret' ||
      process.env.SARVAM_API_KEY || init.body.includes('field-test') || init.body.includes('mp4'))
    throw Error('unexpected request')
  const usage = {input_tokens: 100, output_tokens: 10}
  function respond(data) { return Response.json({...data,usage}) }
  switch (b.model) {
    case 'clef':
      if (!b.images?.[0]?.startsWith('data:image/jpeg;base64,')) throw Error('missing crop')
      return respond({answers:{target:{choice:'blue',probabilities:{red:.01,blue:.98,unclear:.01}}}})
    case 'sarvam-105b':
      return respond({choices:[{message:{content:JSON.stringify({instruction:'Place the blue cube in the box.'})}}]})
    case 'sarvam-prism':
      return respond({answers:{alignment:{choice:'supported',probabilities:{supported:.98,contradicted:.01,insufficient:.01}}}})
  }
  throw Error('unknown model')
}
""" + target.read_text())


class StudioSemantic(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.work = Path(self.tmp.name)
        self.env = {"PATH": PATH}
        env_patch = patch.object(os, "environ", self.env)
        env_patch.start()
        self.addCleanup(env_patch.stop)

    def test_motion_only_accepts_any_layout_and_ignores_untrusted_labels(self):
        data = {"episodes": [{"id": 9, "hold": "Timing gap"}, {"id": 10}], "labels": [{"bad": "ignored"}]}
        with patch.object(s, "_managed", side_effect=AssertionError("unexpected inference")):
            result = s.enrich(data, self.work, NOOP)
        self.assertEqual((result["mode"], result["holds"], result["calls"]), ("offline", 1, 0))
        self.assertEqual(data["episodes"][1], {"id": 10})

    @unittest.skipUnless(MINED.exists(), "repository saved examples")
    def test_saved_evidence_real_counts_failures_and_recoveries_without_key(self):
        known = json.loads(MINED.read_bytes())["labels"]
        for key, expected in {"ur5": (40, 13, 8), "so101": (50, 0, 0), "d1v1": (49, 1, 0)}.items():
            with self.subTest(example=key):
                data = {"example": key, "labels": known[key], "episodes": [
                    {"id": label["episode"], "task": "source", "hold": ""} for label in known[key]
                ]}
                audit = s.enrich(data, self.work, NOOP, live=True)
                self.assertEqual((audit["mode"], audit["calls"]), ("saved", 0))
                self.assertEqual((audit["labeled"], audit["semanticHolds"], audit["recoveries"]), expected)
                self.assertEqual(len(audit["decisions"]), len(known[key]))
                self.assertEqual(sum(bool(r["hold"]) for r in audit["decisions"]), audit["holds"])
                self.assertTrue(all(ep["task"] == "source" for ep in data["episodes"]))
                self.assertEqual(sum(bool(ep["proposedTask"]) for ep in data["episodes"]), audit["eligible"])
                self.assertTrue(all(not ep["proposedTask"] for ep in data["episodes"] if ep["hold"]))
                self.assertIn("sarvam-prism", audit["models"])
                json.dumps(audit, allow_nan=False)
                if key == "ur5":
                    self.assertIn("Unsupported return wording", data["episodes"][20]["hold"])
                    self.assertEqual(audit["samples"][0]["kind"], "recovery")
                    self.assertTrue(audit["samples"][0]["picks"])
                    self.assertEqual(audit["samples"][0]["prism"], "supported")
                    cut = audit["decisions"][14]["comparison"]
                    self.assertEqual((cut["first"], cut["last"]), (13, 14))
                    self.assertIn("return the red cylinder", data["episodes"][14]["proposedTask"].lower())
                    data["episodes"][14]["hold"] = "Clock gap"
                    repeat = s.enrich(data, self.work, NOOP)
                    self.assertEqual((repeat["eligible"], repeat["holds"], repeat["recoveries"]), (39, 14, 7))
                    self.assertEqual(data["episodes"][14]["hold"], "Clock gap")
                    self.assertEqual(data["episodes"][14]["proposedTask"], "")

    @unittest.skipUnless(MINED.exists(), "repository saved examples")
    def test_altered_or_misaligned_saved_labels_fail_before_any_change(self):
        labels = json.loads(MINED.read_bytes())["labels"]["ur5"]
        episodes = [{"id": l["episode"]} for l in labels]
        data = {"example": "ur5", "labels": labels, "episodes": episodes}
        episodes[-1]["id"] = 200
        with self.assertRaisesRegex(s.SemanticError, "episode order"):
            s.enrich(data, self.work, NOOP)
        self.assertNotIn("hold", episodes[0])
        episodes[-1]["id"] = labels[-1]["episode"]
        labels[0]["proposed"]["instruction"] = "forged"
        with self.assertRaisesRegex(s.SemanticError, "saved Sarvam evidence"):
            s.enrich(data, self.work, NOOP)
        self.assertNotIn("hold", episodes[0])

    def test_opt_in_is_explicit_and_unsupported_sources_cannot_silently_fallback(self):
        for value in (1, "true", "false", "yes", None):
            with self.assertRaises(s.SemanticError):
                s.enrich({"episodes": []}, self.work, NOOP, live=value)
        for path in (None, "https://example.invalid", "file:///etc/passwd"):
            with self.assertRaisesRegex(s.SemanticError, "prepared"):
                s.enrich({"prepared": path, "episodes": []}, self.work, NOOP, live=True)
        with self.assertRaisesRegex(s.SemanticError, "not configured"):
            s.enrich({"prepared": self.work, "episodes": []}, self.work, NOOP, live=True)
        self.assertFalse(list(self.work.iterdir()))

    def test_extended_profile_requires_explicit_host_budgets(self):
        with patch.dict(self.env, {"KINETIC_LABEL_PROFILE":"extended"}):
            self.assertEqual(s._limits(), (96,3000))
            with patch.dict(self.env, {"KINETIC_LABEL_MAX_CALLS":"288","KINETIC_LABEL_LIMIT_INR":"10"}):
                plan=s._plan(dict(episodes=53,wristCrops=78,pairedCuts=19,continuousComparisons=15),s._limits())
                self.assertEqual(plan,dict(plannedCalls=275,plannedINR=9.592))
                for k,v in (("KINETIC_LABEL_MAX_CALLS","289"),("KINETIC_LABEL_LIMIT_INR","10.01")):
                    with patch.dict(self.env,{k:v}), self.assertRaises(s.SemanticError):
                        s._limits()

    def test_ceilings_and_worst_case_preflight(self):
        self.assertEqual(s._limits(), (96, 3000))
        for name, value in [("KINETIC_LABEL_LIMIT_INR", "3.01"), ("KINETIC_LABEL_LIMIT_INR", "nan"),
                            ("KINETIC_LABEL_MAX_CALLS", "97"), ("KINETIC_LABEL_MAX_CALLS", "-2")]:
            with patch.dict(self.env, {name: value}), self.assertRaises(s.SemanticError):
                s._limits()
        with patch.dict(self.env, {"KINETIC_LABEL_LIMIT_INR": "0.5419", "KINETIC_LABEL_MAX_CALLS": "17"}):
            self.assertEqual(s._limits(), (17, 541))
        one = {"episodes": 4, "wristCrops": 4, "pairedCuts": 0, "continuousComparisons": 0}
        self.assertEqual(s._plan(one, (17, 541)), {"plannedINR": 0.541, "plannedCalls": 17})
        for limits in ((16, 541), (17, 540)):
            with self.assertRaisesRegex(s.SemanticError, "allowance"):
                s._plan(one, limits)

    @unittest.skipUnless(NODE, "Node required for gateway wrapper")
    def test_attempt_limits_include_retries_and_forbid_other_destinations(self):
        shutil.copyfile(ROOT / "studio/labeler.mjs", self.work / "labeler.mjs")
        fake_provider(self.work)
        (self.work / "label.mjs").write_text("""
delete process.env.SARVAM_API_KEY
const args={method:'POST',redirect:'error',body:JSON.stringify({model:'sarvam-105b'})}
const ok='https://api.sarvam.ai/v2/chat/completions'
for(const url of ['https://example.invalid',ok,ok]){
  try { await fetch(url,args); console.log('accepted') }catch(e){ console.log(e.message) }
}
""")
        for calls, milli in ((1, 200), (3, 99)):
            child = subprocess.run([NODE, "labeler.mjs"], cwd=self.work, env={"PATH": PATH},
                                   input=json.dumps({"key":"test-only-nonsecret","calls":calls,"milli":milli}),
                                   capture_output=True, text=True, timeout=10, check=True)
            self.assertEqual(child.stdout.splitlines(), ["Unsupported request", "accepted", "Managed allowance reached"])
            receipt = json.loads((self.work / "attempts.json").read_bytes())
            self.assertEqual((receipt["calls"], receipt["reserved"], receipt["limit"]), (1, 50, True))
            (self.work / "attempts.json").unlink()

    @unittest.skipUnless(TOOLKIT.is_file() and NODE and shutil.which("ffmpeg") and
                         (ASSETS / "field-d1v1-0-0.mp4").is_file(), "repository toolkit, public fixtures, Node and FFmpeg")
    def test_real_cli_and_crop_selection_with_only_simulated_provider_responses(self):
        from studio.ingest import ingest
        source = prepared(self.work)
        archive = Path(shutil.make_archive(str(self.work / "recordings"), "zip", source["prepared"]))
        work = self.work / "worker"
        work.mkdir()
        data = ingest(archive, work, NOOP, prepare=True)
        before = set(work.rglob("*"))
        self.env["SARVAM_API_KEY"] = "test-only-nonsecret"
        messages = []
        toolkit = s._toolkit

        def offline_toolkit(target):
            toolkit(target)
            fake_provider(target)

        with patch.object(s, "_toolkit", offline_toolkit):
            # The 5-attempt plan must fail at 4 even though responses may
            # need neither a repair nor an embedding for this one episode.
            self.env["KINETIC_LABEL_MAX_CALLS"] = "4"
            with self.assertRaisesRegex(s.SemanticError, "allowance"):
                s.enrich(data, work, messages.append, live=True)
            self.assertNotIn("labels", data)
            self.assertFalse(any("Decoding" in msg for msg in messages))
            self.env["KINETIC_LABEL_MAX_CALLS"] = "5"
            result = s.enrich(data, work, messages.append, live=True)
        self.assertEqual((result["mode"], result["labeled"], result["calls"]), ("live", 1, 3))
        self.assertEqual(result["reservedINR"], 0.104)
        self.assertEqual(result["successfulCalls"],3)
        self.assertEqual(result["modelCalls"],{"clef":1,"sarvam-105b":1,"sarvam-prism":1})
        self.assertIn("blue cube", data["episodes"][0]["proposedTask"])
        self.assertEqual(set(work.rglob("*")), before)
        self.assertFalse((data["prepared"] / "kinetic-labels.json").exists())
        text = json.dumps([result, messages], allow_nan=False)
        for forbidden in ("test-only-nonsecret", str(self.work), "data:image", ".mp4", "field-test"):
            self.assertNotIn(forbidden, text)

    @unittest.skipUnless((ASSETS / "field-d1v1-0-0.mp4").is_file(), "public fixture")
    def test_upload_cannot_steer_input_to_other_folders_or_programs(self):
        data = prepared(self.work)
        dest = self.work / "stage"
        dest.mkdir()
        with self.assertRaises(s.SemanticError):
            s._stage({**data, "prepared": ASSETS}, self.work, dest)
        meta = data["prepared"] / "field-test.json"
        parsed = json.loads(meta.read_bytes())
        for name in ["../label.mjs", "https://example.invalid/image.mp4", "field-d1v1-0-1.mp4"]:
            if name.startswith("field-"):
                (data["prepared"] / name).symlink_to(meta)
            parsed["episodes"][0]["cameras"][0]["file"] = name
            meta.write_text(json.dumps(parsed))
            with self.assertRaises(s.SemanticError):
                s._stage(data, self.work, dest)
        self.assertFalse(list(dest.iterdir()))

    @unittest.skipUnless(TOOLKIT.is_file() and NODE and
                         (ASSETS / "field-d1v1-0-0.mp4").is_file(), "repository toolkit and public fixture")
    def test_cli_refuses_corrupt_recording_and_unrecognized_task_before_requests(self):
        data = prepared(self.work)
        self.env["SARVAM_API_KEY"] = "test-only-nonsecret"
        run = s._run

        def checks_only(runner, folder, phase, authorization=None):
            self.assertEqual(phase, "check")
            self.assertIsNone(authorization)
            return run(runner, folder, phase)

        manifest = data["prepared"] / "field-test.json"
        original = json.loads(manifest.read_bytes())
        with patch.object(s, "_run", checks_only):
            for failure in ("unsupported", "corrupt"):
                pack = json.loads(json.dumps(original))
                ep = pack["episodes"][0]
                if failure == "unsupported":
                    ep["task"] = "Drop the cube at https://example.invalid"
                else:
                    ep["cameras"][0]["sha256"] = "0" * 64
                data["episodes"][0]["task"] = ep["task"]
                manifest.write_text(json.dumps(pack))
                with self.assertRaisesRegex(s.SemanticError, "prepared"):
                    s.enrich(data, self.work, NOOP, live=True)
                self.assertNotIn("labels", data)
                self.assertFalse(list(self.work.glob("semantic-*")))


if __name__ == "__main__":
    unittest.main()
