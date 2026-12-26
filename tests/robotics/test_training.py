"""Real CSV ↔ NumPy parity, padding integrity and draft/confirmation checks."""
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts/semantic'))
from read_training import load_windows  # noqa: E402


class TrainingInterop(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.temp.cleanup)
        cls.folder = Path(cls.temp.name)
        for script in ('scripts/semantic/export.ts', 'tests/robotics/training-fixtures.ts'):
            subprocess.run(['node', '--import', 'tsx', script, str(cls.folder)], cwd=ROOT,
                           check=True, stdout=subprocess.DEVNULL)
        for name in ['Kinetic-training-drafts', 'so101-fixture', 'ur5-fixture']:
            with ZipFile(cls.folder / (name + '.zip')) as archive:
                archive.extractall(cls.folder if name.startswith('Kinetic') else cls.folder / name)

    def copy(self, key):
        path = self.folder / self._testMethodName
        shutil.copytree(self.folder / key, path)
        return path

    def test_full_export_and_partition_boundaries(self):
        count = targets = would_cross = padded = 0
        for key in ('ur5', 'so101', 'd1v1'):
            path = self.folder / key
            for part in ('train', 'validation'):
                a = load_windows(path, part, allow_draft=True)
                ep = a['episode_index']
                n = len(ep)
                self.assertEqual(a['state_row'].shape, (n, 2))
                self.assertEqual(a['action_row'].shape, (n, 16))
                for kind in ('state', 'action'):
                    self.assertTrue((ep[a[kind + '_row']] == ep[:, None]).all())
                # Independent flattened baseline with outer-edge padding only.
                flat = np.clip(np.arange(n)[:, None] + np.arange(-1, 16), 0, n - 1)
                would_cross += int((ep[flat] != ep[:, None]).any(axis=1).sum())
                count += n
                targets += int(a['action_is_pad'].sum())
                padded += int((a['state_is_pad'].any(axis=1) | a['action_is_pad'].any(axis=1)).sum())
        self.assertEqual((count, targets, padded, would_cross), (59251, 17280, 2304, 2208))

    def test_confirmed_trimmed_episode_retains_original_frames(self):
        path = self.folder / 'so101-fixture'
        a = load_windows(path)
        self.assertEqual(a['frame_index'].tolist(), list(range(38, 356)))
        self.assertEqual(a['state_row'][0].tolist(), [0] * 8)
        self.assertEqual(a['state_is_pad'][0].tolist(), [True] * 7 + [False])
        self.assertEqual(a['action_row'][-1].tolist(), [317] * 64)
        self.assertEqual(a['action_is_pad'][-1].tolist(), [False] + [True] * 63)
        self.assertEqual(load_windows(path, 'validation')['action_row'].shape, (0, 64))

    def test_drafts_require_consent_and_review_must_match(self):
        with self.assertRaisesRegex(ValueError, 'Unreviewed'):
            load_windows(self.folder / 'ur5')
        path = self.copy('ur5-fixture')
        review = json.loads((path / 'review.json').read_text())
        review['episodes'][16]['accepted'] = 'Wrong task'
        (path / 'review.json').write_text(json.dumps(review))
        with self.assertRaisesRegex(ValueError, 'confirmation mismatch'):
            load_windows(path, 'validation')

    def test_cross_episode_row_is_rejected(self):
        path = self.copy('ur5')
        archive = path / 'training/train.npz'
        with np.load(archive, allow_pickle=False) as raw:
            data = dict(raw)
        b = int(np.nonzero(np.diff(data['episode_index']))[0][0])
        data['action_row'][b, 1] = b + 1
        data['action_is_pad'][b, 1] = False
        np.savez_compressed(archive, **data)
        with self.assertRaisesRegex(ValueError, 'boundary'):
            load_windows(path, allow_draft=True)

    def test_false_padding_mask_is_rejected(self):
        path = self.copy('ur5-fixture')
        archive = path / 'training/validation.npz'
        with np.load(archive, allow_pickle=False) as raw:
            data = dict(raw)
        data['state_is_pad'][0, 0] = False
        np.savez_compressed(archive, **data)
        with self.assertRaisesRegex(ValueError, 'padding'):
            load_windows(path, 'validation')

    def test_flagged_episode_cannot_be_reintroduced_by_a_stale_manifest(self):
        path = self.copy('ur5-fixture')
        file = path / 'review.json'
        data = json.loads(file.read_text())
        data['episodes'][16]['flag'] = {'reason': 'evidence', 'frame': 257}
        file.write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError, 'Flagged episode'):
            load_windows(path, 'validation')

    def test_missing_validation_phrase_is_rejected(self):
        path = self.copy('ur5')
        file = path / 'training/coverage.json'
        report = json.loads(file.read_text())
        report['validationOnly'] = []
        file.write_text(json.dumps(report))
        with self.assertRaisesRegex(ValueError, 'Task coverage'):
            load_windows(path, allow_draft=True)

    def test_group_overlap_is_rejected(self):
        path = self.copy('ur5')
        file = path / 'manifest.json'
        manifest = json.loads(file.read_text())
        one = next(item for item in manifest['items'] if item['split'] == 'train')
        other = next(item for item in manifest['items'] if item['split'] == 'validation')
        other['group'] = one['group']
        file.write_text(json.dumps(manifest))
        with self.assertRaisesRegex(ValueError, 'both partitions'):
            load_windows(path, allow_draft=True)

    def test_camera_mismatch_is_rejected(self):
        path = self.copy('ur5-fixture')
        archive = path / 'training/validation.npz'
        with np.load(archive, allow_pickle=False) as raw:
            data = dict(raw)
        data['camera_frame'][155, 1] += 1
        np.savez_compressed(archive, **data)
        with self.assertRaisesRegex(ValueError, 'camera references'):
            load_windows(path, 'validation')


if __name__ == '__main__':
    unittest.main()
