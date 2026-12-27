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
from read_training import (verify_source, load_windows, load_grips, examples, CameraDataset,
                           camera_history, check_camera_history)  # noqa: E402
from forecast import report, matches, evaluate, samples, fit, predict, ALPHA, grip_study, selections, study_step, columns  # noqa: E402


class TrainingInterop(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.temp.cleanup)
        cls.folder = Path(cls.temp.name)
        for script in ('scripts/semantic/export.ts', 'tests/robotics/training-fixtures.ts'):
            subprocess.run(['node', '--import', 'tsx', script, str(cls.folder)], cwd=ROOT,
                           check=True, stdout=subprocess.DEVNULL)
        for name in ['Kinetic-training-drafts', 'so101-fixture', 'ur5-fixture', 'prior-fixture', 'local-fixture']:
            with ZipFile(cls.folder / (name + '.zip')) as archive:
                archive.extractall(cls.folder if name.startswith('Kinetic') else cls.folder / name)

    def copy(self, key):
        path = self.folder / self._testMethodName
        shutil.copytree(self.folder / key, path)
        return path


    def test_local_receipt_checks_selected_rows_and_original_clips(self):
        path = self.copy('local-fixture')
        result = verify_source(path,self.folder/'prepared')
        self.assertEqual(result['rows'],745)
        self.assertEqual(result['clips'],4)
        self.assertEqual(len(list(examples(path,'train',allow_draft=True))),745)
        csv = path/'train.csv'
        lines = csv.read_text().splitlines()
        row = lines[1].split(',')
        row[4] = str(float(row[4])+.0001)
        lines[1] = ','.join(row)
        csv.write_text('\n'.join(lines)+'\n')
        with self.assertRaisesRegex(ValueError,'Retained samples'):
            verify_source(path,self.folder/'prepared')

    def test_local_source_record_checks_layout_group_and_input_identity(self):
        path = self.copy('local-fixture')
        file = path/'manifest.json'
        source = file.read_text()
        for change in ('file','group','offset','clip','field','repo'):
            m = json.loads(source)
            if change=='file':
                m['local']['inputs'][0][1] += 1
            if change=='group':
                m['items'][0]['group'] = 'source:unrelated'
            if change=='offset':
                m['items'][0]['cameras'][0]['first'] += 1
            if change=='clip':
                m['items'][0]['cameras'][0]['sha256'] = '0'*64
            if change=='field':
                m['fieldSha256'] = '0'*64
            if change=='repo':
                m['repo'] = 'sample/repo'
            file.write_text(json.dumps(m))
            with self.subTest(change=change), self.assertRaisesRegex(ValueError,'Local'):
                list(examples(path,'train',allow_draft=True))

    def test_local_verification_rejects_replaced_prepared_inputs(self):
        path = self.folder/'local-fixture'
        prepared = self.copy('prepared')
        manifest = prepared/'field-reindexed.json'
        before = manifest.read_bytes()
        manifest.write_bytes(before+b' ')
        with self.assertRaisesRegex(ValueError,'exact prepared field'):
            verify_source(path,prepared)
        manifest.write_bytes(before)
        next(prepared.glob('*.mp4')).write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError,'Camera SHA-256'):
            verify_source(path,prepared)

    def test_rgb_confirmed_history_and_same_grip_targets(self):
        folder = self.folder / 'ur5-fixture'
        ds = CameraDataset(folder, ROOT / 'public/assets', 'validation', views=['wrist', 'global'])
        self.assertEqual(len(ds), 316)
        self.assertEqual(ds.views, ('wrist', 'global'))
        np.testing.assert_array_equal(ds.grip_rows('return'), np.arange(137, 257))
        self.assertEqual(ds.grip_rows('place').size, 0)
        rows = [256, 0, 155, 315, 155]
        batch = ds.batch(rows)
        self.assertEqual(batch['rgb'].shape, (5, 8, 2, 224, 224, 3))
        self.assertEqual(batch['rgb'].dtype, np.uint8)
        self.assertEqual(batch['review'], ['confirmed'] * 5)
        self.assertEqual(batch['frame_index'].tolist(), rows)
        self.assertEqual(batch['episode_index'].tolist(), [16] * 5)
        self.assertEqual(batch['observation_frame'][2].tolist(), list(range(148, 156)))
        self.assertEqual(batch['state_is_pad'][1].tolist(), [True] * 7 + [False])
        self.assertFalse(batch['action_is_pad'][0, 1])
        self.assertEqual(batch['action_is_pad'][3].sum(), 63)
        self.assertEqual(batch['grip_action_mask'][0].sum(), 1)
        self.assertEqual(batch['grip_action_mask'][2].sum(), 64)
        np.testing.assert_array_equal(batch['rgb'][2], batch['rgb'][4])
        np.testing.assert_array_equal(batch['rgb'][1, 0], batch['rgb'][1, -1])
        a = load_grips(folder, 'validation')
        np.testing.assert_array_equal(batch['action'], a['action'][a['action_row'][rows]])
        np.testing.assert_array_equal(batch['state'], a['state'][a['state_row'][rows]])
        self.assertIn('wrist', batch['camera_original'][2][0])
        self.assertIn('global', batch['camera_original'][2][1])
        for view, channel in enumerate([1, 0]):
            expected = self.decode(f'field-ur5-16-{channel}.mp4', 155, 224)
            self.assertEqual(batch['rgb'][2, -1, view].tobytes(), expected)

    def decode(self, name, frame, size):
        # Independent decode via the file input, discarding everything outside a trim.
        filt = (f'trim=start_frame={frame}:end_frame={frame+1},'
                f'scale={size}:{size}:force_original_aspect_ratio=decrease,'
                f'pad={size}:{size}:(ow-iw)/2:(oh-ih)/2')
        return subprocess.check_output(['ffmpeg', '-v', 'error', '-nostdin', '-threads', '1',
                                        '-i', str(ROOT / 'public/assets' / name), '-map', '0:v:0',
                                        '-filter_threads', '1', '-vf', filt, '-frames:v', '1',
                                        '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-threads', '1', 'pipe:1'])

    def test_rgb_trim_uses_local_frames_but_preserves_shard_offsets_and_padding(self):
        folder = self.folder / 'so101-fixture'
        name = 'field-so101-27-1.mp4'
        media = self.folder / 'review.zip'
        with ZipFile(media, 'w') as archive:
            archive.write(ROOT / 'public/assets' / name, 'Kinetic-review/dist/assets/' + name)
        ds = CameraDataset(folder, media, size=96, views=['handeye'])
        batch = ds.batch(np.array([317, 1, 0], dtype=np.int32))
        self.assertEqual(batch['observation_frame'][2].tolist(), [38] * 8)
        self.assertEqual(batch['observation_frame'][1].tolist(), [38] * 7 + [39])
        self.assertEqual(batch['observation_frame'][0].tolist(), list(range(348, 356)))
        first = json.loads((folder / 'manifest.json').read_text())['items'][27]['cameras'][1]['first']
        self.assertGreater(first, 422)
        np.testing.assert_array_equal(batch['camera_frame'][:, :, 0], batch['observation_frame'] + first)
        for i, n in enumerate([355, 39, 38]):
            self.assertEqual(batch['rgb'][i, -1, 0].tobytes(), self.decode(name, n, 96))
        empty = CameraDataset(folder, media, 'validation', size=96)
        self.assertEqual(empty.batch([])['rgb'].shape, (0, 8, 2, 96, 96, 3))
        with self.assertRaisesRegex(ValueError, 'within this partition'):
            empty.batch([0])

    def test_rgb_cross_episode_gather_is_causal_and_requires_draft_consent(self):
        folder = self.folder / 'd1v1'
        media = ROOT / 'public/assets'
        with self.assertRaisesRegex(ValueError, 'Unreviewed'):
            CameraDataset(folder, media)
        ds = CameraDataset(folder, media, allow_draft=True, size=64)
        a = load_windows(folder, allow_draft=True)
        cut = int(np.flatnonzero(np.diff(a['episode_index']))[0]) + 1
        batch = ds.batch([cut, cut - 1])
        self.assertEqual(batch['review'], ['draft', 'draft'])
        self.assertEqual(batch['observation_frame'][0].tolist(), [0, 0])
        self.assertTrue(batch['state_is_pad'][0, 0])
        self.assertTrue(batch['action_is_pad'][1, 1:].all())
        for i in [0, 1]:
            self.assertEqual(batch['rgb'][i, -1, 0].tobytes(), self.decode(
                batch['camera_proxy'][i][0], batch['frame_index'][i], 64))

    def test_source_repeat_history_is_causal_with_duplicate_indices_and_at_the_next_change(self):
        folder = self.folder / 'd1v1'
        ds = CameraDataset(folder, ROOT / 'public/assets', allow_draft=True, size=48)
        a = load_windows(folder, allow_draft=True)
        start = int(np.flatnonzero(a['episode_index'] == 1)[0])
        batch = ds.batch([start + offset for offset in [144, 146, 143, 0, 144]])
        self.assertEqual(batch['camera_frame'][:, :, 0].tolist(),
                         [[539, 540], [541, 542], [538, 539], [396, 396], [539, 540]])
        self.assertEqual(batch['camera_first_frame'][:, :, 0].tolist(),
                         [[538, 538], [538, 542], [538, 538], [396, 396], [538, 538]])
        self.assertEqual(batch['camera_is_repeat'][:, :, 0].tolist(),
                         [[True, True], [True, False], [False, True], [False, False], [True, True]])
        self.assertEqual(batch['camera_first_frame'].dtype, np.int32)
        self.assertEqual(batch['camera_is_repeat'].dtype, np.bool_)
        self.assertTrue(batch['state_is_pad'][3, 0])
        self.assertFalse(batch['action_is_pad'][0].any())

    def test_source_repeats_follow_reordered_cameras_and_do_not_invalidate_actions(self):
        folder = self.folder / 'so101'
        a = load_windows(folder, allow_draft=True)
        row = int(np.flatnonzero((a['episode_index'] == 7) & (a['frame_index'] == 225))[0])
        ds = CameraDataset(folder, ROOT / 'public/assets', views=['handeye', 'fixed'], allow_draft=True, size=32)
        batch = ds.batch([row])
        self.assertEqual(batch['camera_is_repeat'][0, -1].tolist(), [True, False])
        self.assertEqual(batch['camera_first_frame'][0, -1].tolist(), [3290, 3291])
        self.assertEqual(batch['camera_frame'][0, -1].tolist(), [3291, 3291])
        self.assertFalse(batch['action_is_pad'][0, 0])
        self.assertEqual(ds.batch([])['camera_is_repeat'].shape, (0, 2, 2))

    def test_repeat_at_the_trim_boundary_has_an_earlier_origin_but_padding_does_not_repeat(self):
        # Deliberate metadata fixture: a run starts before the retained range.
        folder = self.copy('so101-fixture')
        file = folder / 'manifest.json'
        m = json.loads(file.read_text())
        clip = m['items'][27]['cameras'][1]
        clip['repeats'] = [37, 38, 39]
        file.write_text(json.dumps(m))
        ds = CameraDataset(folder, ROOT / 'public/assets', views=['handeye'], size=48)
        sample = ds.batch([0])
        self.assertEqual(sample['camera_first_frame'][0, :, 0].tolist(), [clip['first'] + 36] * 8)
        self.assertEqual(sample['camera_is_repeat'][0, :, 0].tolist(), [False] * 7 + [True])
        self.assertEqual(sample['state_is_pad'][0].tolist(), [True] * 7 + [False])
        report = camera_history(folder)
        self.assertEqual(report['train']['views'][1], dict(view='handeye', repeated=2, unchanged=0))
        self.assertEqual(report['validation']['complete'], 0)

    def test_invalid_camera_repeat_indices_stop_loading_before_media(self):
        folder = self.copy('so101-fixture')
        file = folder / 'manifest.json'
        m = json.loads(file.read_text())
        clip = m['items'][27]['cameras'][0]
        for repeats in [None, '1', [0], [1, 1], [10, 9], [True], [38.0], [422], [-1]]:
            with self.subTest(repeats=repeats):
                clip['repeats'] = repeats
                file.write_text(json.dumps(m))
                with self.assertRaisesRegex(ValueError, 'repeat index'):
                    load_windows(folder)

    def test_camera_report_verifies_all_retained_views_and_never_bypasses_draft_consent(self):
        with self.assertRaisesRegex(ValueError, 'Unreviewed'):
            camera_history(self.folder / 'd1v1')
        for key, expected in [('ur5', (16533, 0, 0)), ('so101', (19128, 703, 0)), ('d1v1', (21113, 11923, 11923))]:
            report = camera_history(self.folder / key, allow_draft=True)
            parts = [report['train'], report['validation']]
            self.assertEqual((sum(i['complete'] for i in parts), sum(i['views'][-1]['unchanged'] for i in parts),
                              sum(i['unchangedAll'] for i in parts)), expected)
            check_camera_history(report, self.folder / key / 'camera-history.json')
            out = self.folder / 'camera-history.json'
            out.write_text(json.dumps(report, sort_keys=True))
            check_camera_history(report, out)
            for tamper in [dict(report, history=True), dict(report, manifestSha256='0'*64),
                           dict(report, train=report['validation']), dict(report, extra=True)]:
                out.write_text(json.dumps(tamper))
                with self.assertRaisesRegex(ValueError, 'Camera report differs'):
                    check_camera_history(report, out)

    def test_browser_and_python_counts_match_after_trim_and_private_camera_reordering(self):
        for key in ['ur5', 'so101', 'local']:
            report = camera_history(self.folder / (key + '-fixture'), allow_draft=key == 'local')
            check_camera_history(report, self.folder / (key + '-cameras.json'))

    def test_rgb_invalid_sampler_or_shape_never_opens_media(self):
        path = self.folder / 'so101-fixture'
        absent = self.folder / 'absent'
        for views in [['fixed', 'fixed'], ['wrist'], 'fixed', []]:
            with self.assertRaisesRegex(ValueError, 'distinct views'):
                CameraDataset(path, absent, views=views)
        for size in [0, 641, 33, 32.0, True]:
            with self.assertRaisesRegex(ValueError, 'image size'):
                CameraDataset(path, absent, size=size)
        ds = CameraDataset(path, absent)
        for rows in [[-1], [len(ds)], [1.5], [[1]], [True], 0, [0] * 256, np.arange(257)]:
            with self.assertRaisesRegex(ValueError, 'row indices|batch size'):
                ds.batch(rows)

    def test_rgb_rejects_changed_files_links_and_ambiguous_zip_members(self):
        folder = self.folder / 'so101-fixture'
        name = 'field-so101-27-1.mp4'
        original = ROOT / 'public/assets' / name
        media = self.folder / 'media'
        media.mkdir()
        ds = CameraDataset(folder, media, views=['handeye'], size=64)
        with self.assertRaisesRegex(ValueError, 'regular camera'):
            ds.batch([1])
        (media / name).symlink_to(original)
        with self.assertRaisesRegex(ValueError, 'regular camera'):
            ds.batch([1])
        (media / name).unlink()
        shutil.copyfile(original, media / name)
        ds.batch([1])
        (media / name).write_bytes(b'modified')
        with self.assertRaisesRegex(ValueError, 'SHA-256'):
            ds.batch([1])
        path = self.folder / 'ambiguous.zip'
        with ZipFile(path, 'w') as z:
            z.write(original, name)
            z.write(original, 'site/assets/' + name)
        with self.assertRaisesRegex(ValueError, 'ambiguous'):
            CameraDataset(folder, path, views=['handeye']).batch([0])

    def test_rgb_fails_on_manifest_camera_traversal_role_and_duration(self):
        path = self.copy('so101-fixture')
        file = path / 'manifest.json'
        m = json.loads(file.read_text())
        cam = m['items'][27]['cameras'][1]
        name = cam['file']
        for invalid in ['../' + name, 'file:///private/cam.mp4', 'field-video-0-1.mp4\n', 'field-so101-27-0.mp4']:
            cam['file'] = invalid
            file.write_text(json.dumps(m))
            with self.assertRaisesRegex(ValueError, 'camera reference'):
                CameraDataset(path, ROOT / 'public/assets')
        cam['file'] = name
        m['cameras'].reverse()
        file.write_text(json.dumps(m))
        with self.assertRaisesRegex(ValueError, 'role'):
            CameraDataset(path, ROOT / 'public/assets')
        m['cameras'].reverse()
        file.write_text(json.dumps(m))
        review = json.loads((path / 'review.json').read_text())
        review['episodes'][27]['frames'] += 1
        (path / 'review.json').write_text(json.dumps(review))
        with self.assertRaisesRegex(ValueError, 'clock mismatch'):
            CameraDataset(path, ROOT / 'public/assets').batch([1])

    def test_real_grip_study_reproduces_three_horizons_and_all_selections(self):
        stored = json.loads((self.folder / 'grip-study.json').read_text())
        self.assertEqual(stored, json.loads((ROOT / 'src/grip-study.json').read_text()))
        actual = grip_study(self.folder, allow_draft=True)
        self.assertTrue(matches(actual, stored))
        baseline = json.loads((self.folder / 'forecast.json').read_text())['datasets']['ur5']
        for row, original in zip(actual['scores'], baseline['scores'], strict=True):
            self.assertEqual(row['step'], original['step'])
            self.assertEqual(row['scale'], original['scale'])
            self.assertEqual(row['heldout']['full']['full']['mae'], original['ridge'])
            self.assertEqual(row['sensitivity']['return_grip']['improved'], 0)
            self.assertEqual([r['excludedEpisodes'] for r in row['folds']],
                             [[13, 14], [17, 18], [27, 28], [32, 33], [40, 41], [45, 46]])
            self.assertEqual([x['episodes'] for x in row['heldout']['full']['returns']['byRecording']], [[16], [35]])
            for scores in row['heldout'].values():
                self.assertEqual(scores['returns']['windows'], 248 - 2 * row['step'])
                self.assertEqual(scores['returns']['groups'], 2)
                self.assertEqual(scores['full']['windows'], original['validationWindows'])
        last = actual['scores'][-1]
        self.assertEqual({k: d['trainWindows'] for k, d in last['heldout'].items()},
                         dict(full=12625, grip=5127, whole_recovery=2274, place=4549, return_grip=578))
        self.assertLess(last['heldout']['return_grip']['returns']['mae'], last['heldout']['full']['returns']['mae'])
        self.assertGreater(last['sensitivity']['return_grip']['mae'], last['sensitivity']['full']['mae'])
        last['folds'][0]['models']['full']['mae'] += 0.01
        self.assertFalse(matches(actual, stored))

    def study_parts(self):
        path = self.folder / 'ur5'
        m = json.loads((path / 'manifest.json').read_text())
        names, axes = columns(m)
        states = [m['states'].index(n) for n in names]
        actions = [m['actions'].index(n) for n in axes]
        groups, episodes = {}, {}
        for item in m['items']:
            if item['split'] != 'omit':
                source = next(i['episode'] for i in m['items'] if i['group'] == item['group'])
                groups[item['episode']] = source
                episodes.setdefault(source, []).append(item['episode'])
        parts = [selections(load_grips(path, part, allow_draft=True), 15, states, actions, groups,
                            [14, 16, 18, 28, 33, 35, 41, 46]) for part in ('train', 'validation')]
        return parts[0], parts[1], episodes

    def test_sensitivity_never_fits_validation_or_the_sibling_segment(self):
        train, test, episodes = self.study_parts()
        before = study_step(train, test, 15, episodes)
        test[0]['y'] += 10
        after = study_step(train, test, 15, episodes)
        self.assertEqual(before['folds'], after['folds'])
        self.assertNotEqual(before['heldout'], after['heldout'])
        train[0]['y'][train[0]['ep'] == 13] += 10
        mutated = study_step(train, test, 15, episodes)
        self.assertEqual(after['folds'][0], mutated['folds'][0])
        self.assertNotEqual(after['folds'][1], mutated['folds'][1])
        with self.assertRaisesRegex(ValueError, 'entered an evaluation fold'):
            study_step(train, train, 15, episodes)

    def test_selection_study_rejects_insufficient_data_and_unapproved_drafts(self):
        with self.assertRaisesRegex(ValueError, 'Unreviewed'):
            grip_study(self.folder)
        with self.assertRaisesRegex(ValueError, 'UR5'):
            grip_study(self.folder / 'so101', allow_draft=True)
        with self.assertRaisesRegex(ValueError, 'both train and validation'):
            grip_study(self.folder / 'ur5-fixture')
        train, test, episodes = self.study_parts()
        train[2]['return_grip'] &= train[0]['ep'] == 14
        with self.assertRaisesRegex(ValueError, 'at least two train recordings'):
            study_step(train, test, 15, episodes)

    def test_grip_matches_reproduce_trimmed_paths_on_both_robot_profiles(self):
        from grip_match import verify
        for key in ('ur5', 'so101'):
            with self.subTest(key=key):
                path = self.folder / (key + '-match')
                with ZipFile(self.folder / (key + '-scored.zip')) as archive:
                    archive.extractall(path)
                result = verify(path, self.folder / (key + '-grip-match.json'))
                self.assertFalse(result['draft'])
                self.assertTrue(result['matches'])
                self.assertTrue(result['matches'][0]['support'])

    def test_grip_matches_bind_source_frames_roles_and_measured_motion(self):
        from grip_match import verify, equivalent
        path = self.folder / 'ur5'
        check = self.folder / 'ur5-grip-draft.json'
        with self.assertRaises(ValueError):
            verify(path, check)
        result = verify(path, check, True)
        self.assertEqual((result['disagreements'], result['validation']), (8, 13))
        case = next(i for i, m in enumerate(result['matches']) if m['query']['episode'] == 16)
        self.assertEqual(result['matches'][case]['same']['segment']['frame'], 267)
        for field in ('distance', 'frame', 'support', 'color', 'hash'):
            report = json.loads(check.read_bytes())
            pair = report['matches'][case]
            if field == 'distance':
                pair['closest']['distance'] += .0001
            if field == 'frame':
                pair['same']['segment']['frame'] = 80
            if field == 'support':
                pair['support'] = True
            if field == 'color':
                pair['query']['color'] = 'red'
            if field == 'hash':
                report['manifestSha256'] = 'a' * 64
            self.assertFalse(equivalent(result, report), field)

    def test_wrist_comparison_rebuilds_evidence_and_all_paired_macro_errors(self):
        from wrist_study import verify, matches as same
        path, check = self.folder / 'ur5', self.folder / 'wrist.json'
        with self.assertRaises(ValueError):
            verify(path, check)
        result = verify(path, check, allow_draft=True)
        self.assertEqual(result['excludedTrain'], [12, 40, 41, 45, 46])
        score = result['scores'][1]
        self.assertEqual((score['validationWindows'], score['keptWindows'], score['worse']), (3364, 10788, 5))
        for field in ('source', 'score', 'count', 'units', 'hash', 'missing'):
            saved = json.loads(check.read_bytes())
            if field == 'source':
                saved['unchangedValidationBelowMinimum'][1]['weakest']['episode'] = 35
            if field == 'score':
                saved['scores'][1]['groups'][2]['stricter'] += 0.01
            if field == 'count':
                saved['scores'][1]['keptWindows'] += 1
            if field == 'units':
                saved['scores'][0]['scale'][1] = 0
            if field == 'hash':
                saved['manifestSha256'] = 'a' * 64
            if field == 'missing':
                saved['scores'].pop()
            self.assertFalse(same(result, saved), field)

    def test_wrist_study_checks_an_omitted_prior_from_trimmed_confirmed_data(self):
        from wrist_study import verify
        path = self.folder / 'paired-wrist'
        with ZipFile(path.with_suffix('.zip')) as archive:
            archive.extractall(path)
        result = verify(path, path.with_suffix('.json'))
        self.assertFalse(result['draft'])
        self.assertEqual(result['excludedTrain'], [46])
        self.assertEqual(result['omittedTraining'][0]['weakest']['episode'], 45)
        self.assertEqual(result['unchangedValidationBelowMinimum'][0]['weakest']['episode'], 34)
        self.assertEqual([s['step'] for s in result['scores']], [1, 7])

    def test_browser_forecasts_verify_against_the_independent_numpy_reader(self):
        for key in ('ur5', 'so101'):
            with self.subTest(key=key):
                path = self.folder / (key + '-scored')
                with ZipFile(path.with_suffix('.zip')) as archive:
                    archive.extractall(path)
                browser = json.loads(path.with_suffix('.json').read_text())
                actual = report(path)
                self.assertTrue(matches(actual, browser))
                local = browser['datasets']['local']
                self.assertFalse(local['draft'])
                self.assertEqual(local['history'], 1 if key == 'ur5' else 8)
                self.assertEqual([r['step'] for r in local['scores']], [1, 7] if key == 'ur5' else [1, 8, 63])
                local['scores'][-1]['worst']['target'] += 1
                self.assertFalse(matches(actual, browser))

    def test_forecasts_reproduce_every_group_and_highlight(self):
        reference = json.loads((self.folder / 'forecast.json').read_text())
        self.assertEqual(reference, json.loads((ROOT / 'src/forecast.json').read_text()))
        result = report(self.folder, allow_draft=True)
        self.assertTrue(matches(result, reference))
        counts = [0, 0]
        for key, dataset in result['datasets'].items():
            self.assertEqual([s['step'] for s in dataset['scores']], [1, 8, 15])
            row = dataset['scores'][-1]
            self.assertEqual(row['validationGroups'], 6 if key == 'ur5' else 10)
            self.assertEqual(row['ridge'] < row['hold'], key != 'so101')
            self.assertEqual(row['validationWindows'], sum(g['windows'] for g in row['groups']))
            counts[0] += row['trainWindows']
            counts[1] += row['validationWindows']
        self.assertEqual(counts, [43555, 11134])
        result['datasets']['ur5']['scores'][0]['worst']['episode'] += 1
        self.assertFalse(matches(result, reference))

    def test_forecasts_require_consent_and_two_partitions(self):
        with self.assertRaisesRegex(ValueError, 'Unreviewed'):
            evaluate(self.folder / 'ur5')
        with self.assertRaisesRegex(ValueError, 'both train and validation'):
            evaluate(self.folder / 'so101-fixture')

    def test_forecast_features_stop_before_the_target(self):
        a = load_windows(self.folder / 'ur5', 'validation', allow_draft=True)
        before = samples(a, 15, [0, 1, 2], [0, 1, 2])
        self.assertEqual(before['frame'][99], 100)
        np.testing.assert_array_equal(before['previous'][99], a['action'][99, :3])
        np.testing.assert_array_equal(before['y'][99], a['action'][115, :3])
        a['action'][100:] += 99
        a['state'][101:] += 99
        after = samples(a, 15, [0, 1, 2], [0, 1, 2])
        for field in ('x', 'previous'):
            np.testing.assert_array_equal(before[field][:100], after[field][:100])
        self.assertFalse(np.array_equal(before['y'][99], after['y'][99]))
        with self.assertRaisesRegex(ValueError, 'future offset'):
            samples(a, 16, [0], [0])

    def test_ridge_matches_independent_augmented_least_squares(self):
        train, test = [samples(load_windows(self.folder / 'd1v1', side, allow_draft=True),
                               8, list(range(6)), list(range(5))) for side in ('train', 'validation')]
        x = train['x']
        z = (x - x.mean(axis=0)) / x.std(axis=0)
        target = train['y'] - train['previous']
        features = np.column_stack([np.ones(len(z)), z])
        penalty = np.sqrt(ALPHA * len(z)) * np.eye(features.shape[1])[1:]
        weights = np.linalg.lstsq(np.vstack([features, penalty]),
                                  np.vstack([target, np.zeros((len(penalty), 5))]), rcond=None)[0]
        inputs = (test['x'] - x.mean(axis=0)) / x.std(axis=0)
        expected = test['previous'] + np.column_stack([np.ones(len(inputs)), inputs]) @ weights
        actual = predict(fit(train), test['x'], test['previous'])
        np.testing.assert_allclose(actual, expected, rtol=1e-9, atol=1e-9)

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
        self.assertEqual((count, targets, padded, would_cross), (56913, 16680, 2224, 2128))

    def test_reviewed_split_cannot_keep_a_recovery_after_an_earlier_grip_dispute(self):
        path = self.copy('prior-fixture')
        file = path / 'review.json'
        review = json.loads(file.read_text())
        prior = review['episodes'][15]
        self.assertEqual(prior['flag']['reason'], 'wording')
        for reason in ('wording', 'destination', 'recovery', 'order', 'other'):
            prior['flag']['reason'] = reason
            file.write_text(json.dumps(review))
            self.assertEqual(len(load_windows(path, 'validation')['episode_index']), 316)
        for reason in ('object', 'action', 'evidence', 'unknown'):
            prior['flag']['reason'] = reason
            file.write_text(json.dumps(review))
            with self.assertRaisesRegex(ValueError, 'Disputed earlier grip'):
                load_windows(path, 'validation')
        prior['decision'] = 'pending'
        del prior['flag']
        file.write_text(json.dumps(review))
        with self.assertRaisesRegex(ValueError, 'Earlier review'):
            load_windows(path, 'validation')

    def test_held_manifest_item_cannot_be_used_for_training(self):
        path = self.copy('ur5-fixture')
        file = path / 'manifest.json'
        manifest = json.loads(file.read_text())
        manifest['items'][16]['blockedBy'] = {'episode': 15, 'camera': 1, 'frame': 337, 'reason': 'action'}
        file.write_text(json.dumps(manifest))
        with self.assertRaisesRegex(ValueError, 'Recovery on hold'):
            load_windows(path, 'validation')

    def test_return_evidence_survives_omitted_predecessor(self):
        # Only episode 16 is included. Earlier grip metadata stays available independently.
        path = self.copy('ur5-fixture')
        file = path / 'training/annotations.jsonl'
        label = json.loads(file.read_text())
        self.assertEqual(label['prior_grips']['episode_index'], 15)
        self.assertEqual([e['color'] for e in label['prior_grips']['events']], ['red', 'blue'])
        self.assertEqual(len(load_windows(path, 'validation')['episode_index']), 316)
        label['prior_grips']['events'].pop()
        file.write_text(json.dumps(label) + '\n')
        with self.assertRaisesRegex(ValueError, 'Unsupported return'):
            load_windows(path, 'validation')

    def test_unrelated_recording_cannot_supply_earlier_evidence(self):
        path = self.copy('ur5-fixture')
        file = path / 'training/annotations.jsonl'
        label = json.loads(file.read_text())
        label['prior_grips']['episode_index'] = 13
        label['annotation']['window']['first'] = 13
        file.write_text(json.dumps(label) + '\n')
        with self.assertRaisesRegex(ValueError, 'Earlier grip'):
            load_windows(path, 'validation')

    def test_return_claim_requires_a_scene_change_on_the_same_target(self):
        path = self.copy('ur5-fixture')
        file = path / 'training/annotations.jsonl'
        label = json.loads(file.read_text())
        label['annotation']['window']['scene']['choice'] = 'red'
        file.write_text(json.dumps(label) + '\n')
        with self.assertRaisesRegex(ValueError, 'Unsupported return'):
            load_windows(path, 'validation')

    def test_grip_masks_stop_at_the_command_and_scope_the_correct_verb(self):
        totals = np.zeros(6, dtype=int)
        for key in ('ur5', 'so101', 'd1v1'):
            for part in ('train', 'validation'):
                a = load_grips(self.folder / key, part, allow_draft=True)
                tags, mask = a['grip_index'], a['grip_action_mask']
                self.assertEqual(tags.dtype, np.int32)
                self.assertEqual(mask.dtype, np.bool_)
                self.assertFalse((mask & a['action_is_pad']).any())
                self.assertFalse(mask[tags < 0].any())
                for i, g in enumerate(a['grips']):
                    active = (a['episode_index'] == g['episode_index']) & (a['frame_index'] >= g['close']) & (
                        a['frame_index'] < g['open'])
                    np.testing.assert_array_equal(tags == i, active)
                    valid = (a['frame_index'][active, None] + np.arange(16)) < g['open']
                    np.testing.assert_array_equal(mask[active], valid)
                    ret = int(g['verb'] == 'return')
                    totals += [1, active.sum(), valid.sum(), valid.all(axis=1).sum(), active.sum()*ret,
                               valid.all(axis=1).sum()*ret]
        self.assertEqual(totals.tolist(), [163, 14619, 214344, 12174, 916, 796])

    def test_confirmed_grip_and_empty_partition_at_64_steps(self):
        for robot, part, other in [('so101', 'train', 'validation'), ('ur5', 'validation', 'train')]:
            folder = self.folder / (robot + '-fixture')
            a = load_grips(folder, part)
            g, = a['grips']
            self.assertEqual(g['review'], 'confirmed')
            self.assertEqual(g['boundary'], 'estimated_valley' if robot == 'so101' else 'binary_command')
            self.assertEqual(g['verb'], 'place' if robot == 'so101' else 'return')
            self.assertEqual(a['grip_action_mask'].shape, (len(a['action']), 64))
            self.assertEqual((a['grip_index'] == 0).sum(), g['endExclusive'] - g['first'])
            self.assertEqual(a['grip_action_mask'].all(axis=1).sum(), max(0, g['endExclusive'] - g['first'] - 63))
            empty = load_grips(folder, other)
            self.assertEqual(empty['grips'], [])
            self.assertEqual(empty['grip_action_mask'].shape, (0, 64))
        with self.assertRaisesRegex(ValueError, 'Unreviewed'):
            load_grips(self.folder / 'ur5')

    def test_grip_sidecar_tampering_fails_before_first_training_row(self):
        path = self.copy('ur5-fixture')
        file = path / 'training/grips.jsonl'
        raw = file.read_text()
        grip = json.loads(raw)
        for key, bad in [('verb', 'place'), ('order', True), ('split', 'train'), ('object', 'cylinder'),
                         ('first', 0), ('wrist_id', 'xyz'), ('witnesses', []), ('scene_id', None),
                         ('review', 'draft'), ('grip_index', 1), ('endExclusive', 258)]:
            file.write_text(json.dumps({**grip, key: bad}))
            with self.assertRaisesRegex(ValueError, 'Grip target'):
                next(examples(path, 'validation'))
        file.write_text(raw + raw)
        with self.assertRaisesRegex(ValueError, 'additional grip'):
            load_grips(path, 'validation')
        file.unlink()
        with self.assertRaisesRegex(ValueError, 'Missing or unsupported grip'):
            next(examples(path, 'validation'))
        # Original episode windows remain readable for legacy exports.
        labels = path / 'training/annotations.jsonl'
        row = json.loads(labels.read_text())
        row.pop('grip_schema')
        labels.write_text(json.dumps(row))
        self.assertEqual(len(load_windows(path, 'validation')['action']), 316)
        with self.assertRaisesRegex(ValueError, 'Missing or unsupported grip'):
            load_grips(path, 'validation')

    def test_agreeing_json_files_cannot_move_a_binary_grip_off_the_recorded_command(self):
        path = self.copy('ur5-fixture')
        labels = path / 'training/annotations.jsonl'
        grips = path / 'training/grips.jsonl'
        row, target = json.loads(labels.read_text()), json.loads(grips.read_text())
        target['open'] = target['endExclusive'] = row['annotation']['events'][0]['open'] = 256
        labels.write_text(json.dumps(row))
        grips.write_text(json.dumps(target))
        with self.assertRaisesRegex(ValueError, 'gripper command at episode 16 F256'):
            load_grips(path, 'validation')

    def test_gripper_intervals_cannot_overlap(self):
        path = self.copy('ur5')
        file = path / 'training/annotations.jsonl'
        rows = [json.loads(line) for line in file.read_text().splitlines()]
        grips = next(r for r in rows if r['episode_index'] == 14)['annotation']['events']
        grips[1]['close'] = grips[0]['open'] - 1
        file.write_text(''.join(json.dumps(r) + '\n' for r in rows))
        with self.assertRaisesRegex(ValueError, 'overlapping grip'):
            load_grips(path, allow_draft=True)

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
