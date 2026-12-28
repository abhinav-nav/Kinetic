"""Small, custom recordings exercise the same project boundary as a Studio export."""
import hashlib
import json
import tempfile
import unittest
from pathlib import Path

from studio.portable import run_project, reproduce
from studio.verify_export import verify


def fixture():
    source = hashlib.sha256(b"custom").hexdigest()
    data = dict(source=source, fps=20, states=["theta"], actions=["target"], units=["rad","rad"], episodes=[])
    for i in range(3):
        data["episodes"].append(dict(id=i,label=str(i),group=str(i),task="align",
            split="train" if i<2 else "validation", times=[0,.05,.10,.15],
            state=[[1+i],[i],[2+i],[1+i]],action=[[1],[1],[1],[1]]))
    raw=json.dumps(data)
    profile=dict(robot="Bench",space="Joint",gripper="none",task="align",objects="fixture",destinations="jig",
                 verbs="align",reasons="noise",language="en-IN",evidence="trace",steps=[],fps=20)
    project=dict(version="kinetic.project.v1", name="Custom", source=dict(kind="local",label="fixture",digest=source),
        snapshot=hashlib.sha256(raw.encode()).hexdigest(), profile=profile,assets=[],fit=dict(epochs=2,seed=42,trim=0),
        mapping=[dict(field="state_0",role="state",name="theta",unit="rad"),
                 dict(field="command",role="action",name="target",unit="rad")],
        split=dict(train=[0,1],validation=[2]),
        decisions=[dict(id=0,action="hold",instruction="align",operator="skip",language="en-IN",
                        excerpt="",reason="noise",evidence="Frame 1")])
    return dict(project=project,telemetry=raw)


class Portable(unittest.TestCase):
    def test_large_project_limit_precedes_fit(self):
        bundle = fixture()
        data = json.loads(bundle["telemetry"])
        data["episodes"][0]["state"] = [[0]] * 60_001
        bundle["telemetry"] = json.dumps(data)
        bundle["project"]["snapshot"] = hashlib.sha256(bundle["telemetry"].encode()).hexdigest()
        with tempfile.TemporaryDirectory() as folder, self.assertRaisesRegex(ValueError, "60,000 frames"):
            run_project(bundle, Path(folder), lambda _: None)

    def test_sustained_drift_despite_valid_individual_intervals(self):
        bundle = fixture()
        data = json.loads(bundle["telemetry"])
        # Each interval is 1.25 ticks. Across the full episode the clock is wrong.
        data["episodes"][2].update(times=[i / 16 for i in range(12)],
                                   state=[[1]] * 12, action=[[1]] * 12)
        bundle["telemetry"] = json.dumps(data)
        bundle["project"]["snapshot"] = hashlib.sha256(bundle["telemetry"].encode()).hexdigest()
        with tempfile.TemporaryDirectory() as folder, self.assertRaisesRegex(ValueError, "Episode 2.*sample rate"):
            run_project(bundle, Path(folder), lambda _: None)

    def test_replay_and_trim(self):
        with tempfile.TemporaryDirectory() as folder:
            base=Path(folder)
            path=base/"test.kproject"
            bundle=fixture()
            path.write_text(json.dumps(bundle))
            report=reproduce(path,base/"run.zip")
            verify(base/"run.zip")
            self.assertEqual(report["counts"]["curatedFrames"],4)
            bundle["project"]["fit"]["trim"]=.05
            next_run=run_project(bundle,base/"trim",lambda _:None)
            self.assertEqual(next_run["counts"]["curatedFrames"],1)
            self.assertEqual(report["split"],next_run["split"])

    def test_reject_drift_and_unsupported_options(self):
        for mutate in (lambda b:b.update(telemetry=b["telemetry"]+" "),
                       lambda b:b["project"]["fit"].update(learningRate=.4),
                       lambda b:b["project"]["mapping"][0].update(unit="deg"),
                       lambda b:b["project"]["decisions"][0].update(id=2),
                       lambda b:b["project"]["split"].update(validation=[1]),
                       lambda b:b["project"]["decisions"].append(b["project"]["decisions"][0])):
            bundle=fixture()
            mutate(bundle)
            with self.assertRaises(ValueError), tempfile.TemporaryDirectory() as folder:
                run_project(bundle,Path(folder),lambda _:None)
