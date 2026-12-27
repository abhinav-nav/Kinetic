"""Check the offline snapshot converter, with no network, credentials or external datasets."""
import contextlib
import hashlib
import io
import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT/'scripts/robotics'))
try:
    import numpy
    import pyarrow as pa
    import pyarrow.parquet as pq
except ImportError:
    pa = None
else:
    import field


@unittest.skipUnless(pa, 'PyArrow and NumPy are required for field tests')
class Snapshot(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.base = Path(scratch.name)
        self.root = self.base / 'snapshot'
        self.out = self.base / 'prepared'
        self.meta = self.root/'meta'
        self.data = self.root/'data/chunk-000/file-000.parquet'
        self.index = self.meta/'episodes/chunk-000/file-000.parquet'
        self.index.parent.mkdir(parents=True)
        self.data.parent.mkdir(parents=True)
        self.info = dict(codebase_version='v3.0', fps=30, total_episodes=2, total_frames=4,
                         robot_type='fixture', features={
                            'action': dict(shape=[1]), 'observation.state': dict(shape=[1]),
                            'images.front': dict(dtype='video'), 'images.wrist': dict(dtype='video')})
        self.files = {}
        self.entries = [dict(episode_index=i, length=2, tasks=['pick']) for i in (9, 17)]
        for view in ('front','wrist'):
            self.files[view] = self.root/f'videos/images.{view}/chunk-002/file-004.mp4'
            self.files[view].parent.mkdir(parents=True)
            for n,e in enumerate(self.entries):
                e.update({f'videos/images.{view}/{k}':v for k,v in
                          dict(chunk_index=2, file_index=4, from_timestamp=(4+n*2)/30,
                               to_timestamp=(6+n*2)/30).items()})
        self.files['wrist'].write_bytes(b'video placeholder for metadata tests')
        self.rows = [dict(episode_index=i, frame_index=j, task_index=0, timestamp=j/30,
                          action=[j*.1], **{'observation.state':[j/10]}) for i in (9,17) for j in (0,1)]
        self.tags = [dict(episode_index=i, source='paired', part=part) for i,part in [(9,'pre'),(17,'post')]]
        self.write()

    def write(self):
        (self.meta/'info.json').write_text(json.dumps(self.info))
        (self.meta/'segment_tags.json').write_text(json.dumps(self.tags))
        pq.write_table(pa.Table.from_pylist(self.rows), self.data)
        pq.write_table(pa.Table.from_pylist(self.entries), self.index)

    def inspect(self, *extras):
        return field.arguments([str(self.root),'--inspect',*extras])

    def prepare(self, *extras):
        return field.arguments([str(self.root),str(self.out),'--slug','arm','--repo','test/fixture',
                                '--revision','a'*40,'--license','test','--name','Example',*extras])

    def test_report_and_failure_are_read_only(self):
        capture = io.StringIO()
        with patch.object(field,'checked_video',side_effect=AssertionError), contextlib.redirect_stdout(capture):
            self.assertEqual(field.run(self.inspect('--json')),2)
            error = io.StringIO()
            with contextlib.redirect_stderr(error):
                self.assertEqual(field.run(self.prepare()),2)
            self.assertIn('--camera=wrist',error.getvalue())
        report = json.loads(capture.getvalue())
        self.assertFalse(report['ready'])
        self.assertNotIn(str(self.root),capture.getvalue())
        self.assertEqual(report['cameras'][0]['missing'],['videos/images.front/chunk-002/file-004.mp4'])
        self.assertEqual(report['cameras'][0]['missingEpisodes'],2)
        self.assertEqual(report['sourceGroups'],1)
        self.assertEqual(report['linkedGroups'],1)
        self.assertEqual(list(self.base.iterdir()), [self.root])

    def test_wrist_selection_and_v3_shared_shard_offsets(self):
        report, body, jobs = field.plan(self.prepare('--camera','wrist'))
        self.assertTrue(report['ready'])
        self.assertEqual(body['cameras'],['wrist'])
        self.assertEqual([e['id'] for e in body['episodes']],[9,17])
        self.assertEqual([job[1] for job in jobs],[4,6])
        self.assertEqual([job[3]['file'] for job in jobs],['field-arm-9-0.mp4','field-arm-17-0.mp4'])
        self.assertEqual(report['csvBytes'],len(body['csv'].encode()))
        self.assertIn('17,1,0.033333335,0,0.1,0.1',body['csv'])
        self.assertEqual(body['episodes'][1]['part'],'post')

    def test_camera_order_and_bad_selections(self):
        _, body, _ = field.plan(self.inspect('--camera=wrist','--camera=front'))
        self.assertEqual(body['cameras'],['front','wrist'])
        for args in [('--camera=other',),('--camera=wrist','--camera=wrist')]:
            with self.assertRaisesRegex(ValueError, 'Available views'):
                field.plan(self.inspect(*args))
        self.info['features']['extra.Wrist'] = dict(dtype='video')
        self.write()
        with self.assertRaisesRegex(ValueError, 'Ambiguous'):
            field.plan(self.inspect())

    def test_v21_sparse_episode_names_and_offsets(self):
        self.info.update(codebase_version='v2.1', chunks_size=10)
        self.write()
        (self.meta/'episodes.jsonl').write_text('\n'.join(map(json.dumps,self.entries)))
        report, _, jobs = field.plan(self.inspect('--camera=wrist'))
        self.assertEqual([j[1] for j in jobs],[0,0])
        self.assertEqual(report['cameras'][1]['missing'],[
            'videos/chunk-000/images.wrist/episode_000009.mp4',
            'videos/chunk-001/images.wrist/episode_000017.mp4'])

    def test_no_aliasing_a_source_frame_or_rounding_half_frames(self):
        for start,reason in [(5,'Overlapping'),(5.5,'from_timestamp')]:
            self.entries[1].update({'videos/images.wrist/from_timestamp':start/30,
                                    'videos/images.wrist/to_timestamp':(start+2)/30})
            self.write()
            with self.assertRaisesRegex(ValueError, reason):
                field.plan(self.inspect('--camera=wrist'))

    def test_avoid_labelling_a_mixed_task_as_the_first_task(self):
        self.rows[1]['task_index'] = 1
        self.write()
        with self.assertRaisesRegex(ValueError,'one task'):
            field.plan(self.inspect())

    def test_duplicate_episode_and_tag_ids(self):
        self.tags.append(self.tags[0])
        self.write()
        with self.assertRaisesRegex(ValueError,'duplicate segment'):
            field.plan(self.inspect())
        self.entries[1]['episode_index'] = 9
        self.write()
        with self.assertRaisesRegex(ValueError,'distinct episode'):
            field.plan(self.inspect())

    def test_reject_incomplete_or_invalid_telemetry(self):
        row = self.rows[1]
        for change,reason in [({'frame_index':0},'alignment'),({'timestamp':float('nan')},'alignment'),
                              ({'action':[float('inf')]},'vector'),({'action':[]},'vector'),
                              ({'observation.state':[1.,2.]},'vector')]:
            self.rows[1] = {**row,**change}
            self.write()
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, reason):
                field.plan(self.inspect())
        self.rows.pop()
        self.write()
        with self.assertRaisesRegex(ValueError,'3 of 4 telemetry'):
            field.plan(self.inspect())

    def test_untrusted_camera_paths_and_external_symlinks(self):
        self.files['wrist'].unlink()
        self.files['wrist'].symlink_to(self.base/'unrelated')
        with self.assertRaisesRegex(ValueError,'outside the snapshot'):
            field.plan(self.inspect())
        self.info['features']['..'] = dict(dtype='video')
        self.write()
        with self.assertRaisesRegex(ValueError,'camera channels'):
            field.plan(self.inspect())

    def private(self, *options):
        return field.arguments([str(self.root),str(self.out),'--local','--camera','wrist',*options])

    def test_station_reports_missing_shards_without_disclosing_names(self):
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            self.inspect('--station')
        self.files['wrist'].unlink()
        result = io.StringIO()
        with contextlib.redirect_stdout(result), contextlib.redirect_stderr(result):
            self.assertEqual(field.run(self.private('--station')), 4)
        self.assertFalse(self.out.exists())
        self.assertEqual(result.getvalue(), '')

    @unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'FFmpeg needed')
    def test_station_emits_only_counts_and_identical_local_records(self):
        shutil.copyfile(ROOT/'public/assets/field-ur5-16-1.mp4', self.files['wrist'])
        self.info['robot_type'] = 'test\nencode 1 1'
        self.write()
        result = io.StringIO()
        with contextlib.redirect_stdout(result):
            self.assertEqual(field.run(self.private('--station')), 0)
        self.assertEqual(result.getvalue().splitlines(),
                         ['check 0 1','check 1 1','encode 0 2','encode 1 2','encode 2 2','verify 0 1'])
        direct = self.private()
        direct.output = self.base/'cli'
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(field.run(direct), 0)
        self.assertEqual((direct.output/'field-arm.json').read_bytes(), (self.out/'field-arm.json').read_bytes())

    def test_local_requires_no_registry_and_never_embeds_input_paths(self):
        args = self.private()
        report, body, jobs = field.plan(args)
        self.assertTrue(report['ready'])
        record, identity = field.receipt(self.root,body,jobs)
        self.assertEqual(len(identity),64)
        self.assertNotIn('snapshot',json.dumps(record))
        self.assertNotIn(str(self.base),json.dumps(record))
        self.assertEqual(sum(k=='video' for k,_,_ in record['inputs']),1)
        self.files['front'].write_bytes(b'not selected')
        _, renamed, next_jobs = field.plan(self.private('--slug','different','--name','Other'))
        self.assertEqual(field.receipt(self.root,renamed,next_jobs),(record,identity))
        self.files['wrist'].write_bytes(b'new source')
        self.assertNotEqual(field.receipt(self.root,body,jobs)[1],identity)
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            self.private('--repo','example/lab')

    def test_local_rejects_changed_input_during_conversion(self):
        def mutate(*args):
            self.files['wrist'].write_bytes(b'changed')
        with patch.object(field,'encode',side_effect=mutate), contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(ValueError,'changed during conversion'):
                field.run(self.private())
        self.assertFalse(self.out.exists())

    def test_local_inspection_and_moved_source(self):
        report = io.StringIO()
        with contextlib.redirect_stdout(report):
            self.assertEqual(field.run(self.inspect('--camera=wrist','--json','--local')),0)
        expected = json.loads(report.getvalue())
        copy = self.base/'moved'
        shutil.copytree(self.root,copy)
        args = self.private()
        args.snapshot = copy
        _, body, jobs = field.plan(args)
        self.assertEqual(field.receipt(copy,body,jobs)[1],expected['revision'])
        self.tags[0]['source'] = 'different'
        self.write()
        _, body, jobs = field.plan(self.private())
        self.assertNotEqual(field.receipt(self.root,body,jobs)[1],expected['revision'])

    @unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'FFmpeg needed')
    def test_verify_original_recordings_and_detect_changed_source_or_proxy(self):
        shutil.copyfile(ROOT/'public/assets/field-ur5-16-1.mp4',self.files['wrist'])
        def verify():
            result = io.StringIO()
            with contextlib.redirect_stdout(result):
                field.run(field.arguments([str(self.root),'--verify',str(self.out),'--json']))
            return json.loads(result.getvalue())
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(field.run(self.private()),0)
        digest = hashlib.sha256((self.out/'field-arm.json').read_bytes()).hexdigest()
        with patch.object(field,'encode',side_effect=AssertionError):
            self.assertEqual(verify()['fieldSha256'],digest)
        self.files['front'].write_bytes(b'not selected')
        self.assertTrue(verify()['verified'])
        original = self.files['wrist'].read_bytes()
        self.files['wrist'].write_bytes(original[:-10])
        with self.assertRaisesRegex(ValueError,'Original inputs'):
            verify()
        self.files['wrist'].write_bytes(original)
        next(self.out.glob('*.mp4')).write_bytes(b'broken')
        with self.assertRaisesRegex(ValueError,'changed prepared clip'):
            verify()

    def test_numeric_v3_index_is_bound_to_metadata_without_tasks_or_telemetry(self):
        self.data.unlink()
        target = self.base/'kinetic-index.json'
        args = field.arguments([str(self.root),str(target),'--catalog'])
        self.assertEqual(field.run(args),0)
        raw = json.loads(target.read_bytes())
        self.assertEqual(raw['items'],[[9,2,2,4,2,4],[17,2,2,4,2,4]])
        self.assertEqual(raw['hashes'],[field.file_digest(self.meta/'info.json'),field.file_digest(self.index)])
        self.assertNotIn('pick',target.read_text())
        self.assertNotIn(str(self.base),target.read_text())
        with self.assertRaises(FileExistsError):
            field.run(args)
        args.output = self.root/'output.json'
        with self.assertRaisesRegex(ValueError,'outside'):
            field.run(args)

    def test_batch_requires_distinct_existing_whole_recordings(self):
        for ids,msg in [('9','Also include episodes 17'),('17','Also include episodes 9'),
                        ('9,9','distinct'),('-1','--episodes'),('18','Unknown episode'),('9;ls','--episodes')]:
            with self.subTest(ids=ids), self.assertRaisesRegex(ValueError,msg):
                field.plan(self.private('--episodes='+ids))
        _,batch,_ = field.plan(self.private('--episodes=17,9'))
        self.assertEqual([e['id'] for e in batch['episodes']],[9,17])
        self.tags = []
        self.write()
        _,batch,jobs = field.plan(self.private('--episodes=17'))
        self.assertEqual((batch['frames'],jobs[0][1]),(2,6))
        self.assertNotIn('\n9,',batch['csv'])
        self.entries[1]['videos/images.front/from_timestamp'] = 5/30
        self.entries[1]['videos/images.front/to_timestamp'] = 7/30
        self.write()
        with self.assertRaisesRegex(ValueError,'Overlapping'):
            field.plan(self.private('--episodes=17'))

    def test_large_shared_shard_checks_outside_counts_and_keeps_only_selected_rows(self):
        self.tags = []
        self.info['total_frames'] = 25003
        self.entries[1]['length'] = 25001
        for view in self.files:
            self.entries[1][f'videos/images.{view}/to_timestamp'] = 25007/30
        self.rows = self.rows[:2]+[dict(self.rows[2],frame_index=i,timestamp=i/30) for i in range(25001)]
        self.write()
        with self.assertRaisesRegex(ValueError,'25,000'):
            field.plan(self.private())
        with self.assertRaisesRegex(ValueError,'25,000'):
            field.plan(self.private('--episodes=17'))
        report,body,jobs = field.plan(self.private('--episodes=9'))
        self.assertEqual(report['batch'],dict(ids=[9],totalFrames=25003,totalEpisodes=2))
        self.assertEqual(body['frames'],2)
        self.assertEqual(len(jobs),1)
        self.rows[-1]['episode_index'] = 101
        self.write()
        with self.assertRaisesRegex(ValueError,'counts'):
            field.plan(self.private('--episodes=9'))

    def test_v2_batch_requires_only_the_selected_episode_tables_and_files(self):
        self.tags = []
        self.info.update(codebase_version='v2.1',chunks_size=10)
        self.write()
        (self.meta/'episodes.jsonl').write_text('\n'.join(map(json.dumps,self.entries)))
        table = self.root/'data/chunk-001/episode_000017.parquet'
        table.parent.mkdir()
        pq.write_table(pa.Table.from_pylist(self.rows[2:]),table)
        video = self.root/'videos/chunk-001/images.wrist/episode_000017.mp4'
        video.parent.mkdir(parents=True)
        video.write_bytes(b'index only')
        report,body,jobs = field.plan(self.private('--episodes=17'))
        self.assertTrue(report['ready'])
        record,identity = field.receipt(self.root,body,jobs)
        self.assertEqual(record['inputs'][-2],['telemetry',table.stat().st_size,field.file_digest(table)])
        self.data.unlink()
        self.assertEqual(field.receipt(self.root,body,jobs)[1],identity)
        pq.write_table(pa.Table.from_pylist(self.rows[:2]),table)
        with self.assertRaisesRegex(ValueError,'episode IDs'):
            field.plan(self.private('--episodes=17'))

    @unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'FFmpeg needed')
    def test_verify_selection_against_original_and_reject_a_changed_scope(self):
        self.tags = []
        self.write()
        shutil.copyfile(ROOT/'public/assets/field-ur5-16-1.mp4',self.files['wrist'])
        def verify():
            return field.run(field.arguments([str(self.root),'--verify',str(self.out)]))
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(field.run(self.private('--episodes=17')),0)
            self.assertEqual(verify(),0)
        path = self.out/'field-arm.json'
        saved = json.loads(path.read_bytes())
        saved['batch']['totalFrames'] = 2
        path.write_text(json.dumps(saved))
        with self.assertRaisesRegex(ValueError,'snapshot counts'):
            verify()

    def test_protect_output_and_source(self):
        self.out.mkdir()
        old = self.out/'field-arm.json'
        old.write_text('retained')
        for path in (self.out,self.root/'new'):
            self.out = path
            with self.assertRaisesRegex(ValueError,'new output folder'):
                field.run(self.prepare('--camera=wrist'))
        self.assertEqual(old.read_text(),'retained')
        self.out = self.base/'fresh'
        with self.assertRaisesRegex(ValueError,'commit hash'):
            field.run(self.prepare('--revision','main'))

    def test_cleanup_after_decoder_failure(self):
        def fail(folder,body,jobs):
            (folder/'partial.mp4').write_bytes(b'partial')
            raise ValueError('bad video')
        with patch.object(field,'encode',side_effect=fail), contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(ValueError,'bad video'):
                field.run(self.prepare('--camera=wrist'))
        self.assertEqual(list(self.base.iterdir()), [self.root])

    @unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'FFmpeg needed')
    def test_actual_video_previews_hash_and_fps(self):
        # Use a bundled physical clip with tiny test spans. The telemetry here is test-only.
        source = ROOT/'public/assets/field-ur5-16-1.mp4'
        shutil.copyfile(source,self.files['wrist'])
        with self.assertRaisesRegex(ValueError, 'frame rate'):
            field.checked_video(self.files['wrist'],25)
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(field.run(self.prepare('--camera=wrist')),0)
        body = json.loads((self.out/'field-arm.json').read_text())
        self.assertEqual(len(list(self.out.iterdir())),3)
        for e in body['episodes']:
            clip = e['cameras'][0]
            dest = self.out/clip['file']
            self.assertEqual(len(field.checked_video(dest,30)),2)
            self.assertEqual(clip['sha256'],hashlib.sha256(dest.read_bytes()).hexdigest())


if __name__ == '__main__':
    unittest.main()
