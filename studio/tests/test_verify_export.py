import hashlib
import io
import json
import unittest
import zipfile

from studio.cloud import _fit
from studio.tests.test_cloud import raw, upload
from studio.verify_export import verify


class ExportTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.archive = _fit(json.dumps(upload(raw('v3.0'))).encode())

    def test_replay_and_detect_stale_or_changed_preview(self):
        replay = verify(io.BytesIO(self.archive))
        self.assertEqual(set(replay), {'curated','unfiltered'})
        self.assertGreater(replay['curated']['values'], 0)
        with zipfile.ZipFile(io.BytesIO(self.archive)) as z:
            files = {key:z.read(key) for key in z.namelist()}
        report = json.loads(files['metrics.json'])
        report['preview']['curated'][0][0] += 100
        changed = json.dumps(report).encode()
        for rebuilt, message in [(False, 'digest mismatch'), (True, 'Prediction mismatch')]:
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, 'w') as out:
                for name, data in files.items():
                    if rebuilt and name == 'SHA256SUMS':
                        data = data.replace(hashlib.sha256(files['metrics.json']).hexdigest().encode(),
                                            hashlib.sha256(changed).hexdigest().encode())
                    out.writestr(name, changed if name == 'metrics.json' else data)
            with self.assertRaisesRegex(ValueError, message):
                verify(buf)
