"""The downloadable example should explain setup and fail locally on bad inputs."""
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
from urllib.error import URLError

from studio import replay_project
from studio.sdk import kinetic_client
from studio.tests.test_portable import fixture


class ReplayExample(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.project = self.root / "experiment.kproject"
        self.project.write_text(json.dumps(fixture()))
        self.output = self.root / "policies.zip"

    def invoke(self, *args, sdk=None, status=2):
        text = StringIO()
        with patch.dict(sys.modules, {"kinetic_client": sdk}), patch.object(sys, "argv", ["replay_project.py", *map(str, args)]), \
                redirect_stderr(text), redirect_stdout(text), self.assertRaises(SystemExit) as result:
            replay_project.main()
        self.assertEqual(result.exception.code, status)
        self.assertNotIn("Traceback", text.getvalue())
        return text.getvalue()

    def test_usage_without_sdk(self):
        self.assertIn("KINETIC_URL", self.invoke("--help", status=0))
        self.assertIn("pip install", self.invoke(self.project, self.output))

    def test_invalid_files_never_start_a_session(self):
        sdk = Mock()
        self.assertIn("Export with telemetry", self.invoke(self.root / "absent.kproject", self.output, sdk=sdk))
        self.assertIn("Export with telemetry", self.invoke(self.root / "project.json", self.output, sdk=sdk))
        self.project.write_text("{")
        self.assertIn("complete .kproject", self.invoke(self.project, self.output, sdk=sdk))
        bundle = fixture()
        bundle["telemetry"] += " "
        self.project.write_text(json.dumps(bundle))
        self.assertIn("data changed", self.invoke(self.project, self.output, sdk=sdk))
        self.output.write_bytes(b"keep")
        self.assertIn("new ZIP path", self.invoke(self.project, self.output, sdk=sdk))
        self.assertEqual(self.output.read_bytes(), b"keep")
        sdk.Client.assert_not_called()

    def test_worker_setup_diagnostics(self):
        for exc, hint in [(URLError("connection refused"), "KINETIC_URL"),
                          (kinetic_client.KineticError("401 unauthorized"), "KINETIC_KEY")]:
            with patch.object(kinetic_client, "Client", side_effect=exc):
                self.assertIn(hint, self.invoke(self.project, self.output, sdk=kinetic_client))
            self.assertFalse(self.output.exists())
