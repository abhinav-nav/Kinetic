"""Offline, isolated Policy Studio ingestion tests."""
import hashlib
import json
from pathlib import Path
import shutil
import stat
import tempfile
import time
import unittest
from unittest.mock import patch
import zipfile

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq

from studio import ingest as reader

ORIGINALS = reader.ROOT.parent.parent/'work/real'
UR5 = ORIGINALS/'EvntCN_ur5-pickplace-2obj'


def lines(records):
    return ''.join(json.dumps(row) + '\n' for row in records)


def parquet(rows):
    stream = pa.BufferOutputStream()
    pq.write_table(pa.Table.from_pylist(rows), stream)
    return stream.getvalue().to_pybytes()


def raw(version):
    features = {'observation.state': {'shape': [2], 'names': ['left', 'right']},
                'action': {'shape': [1], 'names': ['grip']}}
    info = dict(codebase_version=version, features=features, fps=10, total_episodes=2,
                total_frames=4, robot_type='bench', splits={'train': '0:1', 'validation': '1:2'})
    files = {'meta/info.json': json.dumps(info).encode()}
    index = [dict(episode_index=i, length=2, tasks=['lift']) for i in (0, 1)]
    rows = [dict(episode_index=i, frame_index=f, timestamp=f/10, action=[f],
                 **{'observation.state': [i, f], 'images.camera': b'ignored'})
            for i in (0, 1) for f in (0, 1)]
    if version == 'v2.1':
        files['meta/episodes.jsonl'] = lines(index).encode()
        for i in (0, 1):
            files[f'data/chunk-000/episode_{i:06d}.parquet'] = parquet(rows[i*2:i*2+2])
    else:
        files['meta/episodes/chunk-000/file-000.parquet'] = parquet(index)
        files['data/chunk-000/file-000.parquet'] = parquet(rows[:3])
        files['data/chunk-000/file-001.parquet'] = parquet(rows[3:])
    return files


class IngestTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.work = self.root/'work'
        self.work.mkdir()
        self.messages = []

    def read(self, source, **kwargs):
        return reader.ingest(source, self.work, self.messages.append, **kwargs)

    def file(self, name, data):
        path = self.root/name
        path.write_text(data, encoding='utf8')
        return path

    def archive(self, files):
        path = self.root/'input.zip'
        with zipfile.ZipFile(path, 'w') as z:
            for name, data in files.items():
                z.writestr(name, data)
        return path

    def test_csv_index_order_split_and_cadence(self):
        source = self.file('sample.csv',
            'episode_index,frame_index,timestamp,task,recording_id,split,state_1,action_0,state_0\n'
            '7,12,2.1,Pick,A,train,4,-3,1\n'
            '8,0,0,Pick,B,validation,5,4,1\n'
            '7,13,2.2,Pick,A,train,4,-4,2\n')
        result = self.read(source)
        a, b = result['episodes']
        self.assertEqual((a['id'], a['group'], b['split']), (7, 'source:A', 'validation'))
        self.assertEqual(result['fps'], 10.)
        np.testing.assert_array_equal(a['state'], [[1, 4], [2, 4]])
        self.assertEqual(a['action'].dtype, np.float32)
        self.assertEqual(a['action'].shape, (2, 1))
        source.write_text(source.read_text().replace(',B,', ',A,'))
        with self.assertRaisesRegex(ValueError, 'crosses'):
            self.read(source)

    def test_jsonl_vector_aliases_and_untrusted_holds(self):
        for row in [{'state': [2]}, {'observation.state': [2]}, {'observation': {'state': [2]}}]:
            row.update(action=[-1], task_index=9, hold='unverified')
            data = self.read(self.file('rows.jsonl', lines([row])))
            self.assertEqual(data['episodes'][0]['hold'], '')
            self.assertEqual(data['episodes'][0]['task'], 'Task 9')
            self.assertIn('Assumed 30 Hz', data['provenance'])
            self.assertNotIn('labels', data)

    def test_reject_corruption(self):
        row = dict(episode_index=3, frame_index=0, timestamp=0, fps=10, state=[1], action=[1])
        second = dict(row, frame_index=1, timestamp=.1)
        for diff in [dict(frame_index=2), dict(timestamp=.3), dict(timestamp=0), dict(fps=30),
                     dict(action=[True]), dict(action=[float('nan')]), dict(action=[1e39]),
                     dict(state=[]), dict(state=[1, 2]), dict(state=[1]*129), dict(episode_index=-1),
                     dict(episode_index=True), dict(episode_index=.1), dict(action=None)]:
            with self.subTest(diff=diff), self.assertRaises(ValueError):
                self.read(self.file('bad.jsonl', lines([row, second | diff])))
        for text in ['state_0,action_0,action_0\n1,2,3', 'state_1,action_0\n1,2',
                     'state_0,action_0\n0,inf', 'state_0,action_0\n0']:
            with self.assertRaises(ValueError):
                self.read(self.file('bad.csv', text))
        with self.assertRaises(ValueError):
            self.read(self.file('bad.jsonl', '{"state":[2],"state":[1],"action":[1]}'))
        with self.assertRaisesRegex(ValueError, 'sampling gap'):
            self.read(self.file('missing.csv', 'timestamp,state_0,action_0\n0,1,1\n0.1,1,1\n0.3,1,1'))
        self.assertEqual(list(self.work.iterdir()), [])

    def test_archive_guard_and_cleanup(self):
        base = {'a/part.csv': 'state_0,action_0\n1,2'}
        self.assertEqual(self.read(self.archive(base))['episodes'][0]['state'].item(), 1.)
        target = self.file('precious.csv', 'keep')
        link = zipfile.ZipInfo('link.csv')
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        for entry in ('../../precious.csv', '/absolute.csv', 'a/Part.csv', 'b\\..\\a.csv', link):
            with self.assertRaises(ValueError):
                self.read(self.archive(base | {entry: 'bad'}))
        with patch.object(reader, 'MAX_EXPANDED', 5), self.assertRaises(ValueError):
            self.read(self.archive(base))
        self.assertEqual(target.read_text(), 'keep')
        self.assertEqual(list(self.work.iterdir()), [])

    def test_lerobot_zip_and_raw_parquet(self):
        for version in ('v2.1', 'v3.0'):
            files = raw(version)
            result = self.read(self.archive({'folder/'+p: b for p, b in files.items()}))
            self.assertEqual(result['states'], ['left', 'right'])
            self.assertEqual(result['actions'], ['grip'])
            self.assertEqual([e['split'] for e in result['episodes']], ['train', 'validation'])
            self.assertEqual(result['episodes'][0]['task'], 'lift')
            np.testing.assert_array_equal(result['episodes'][1]['state'], [[1, 0], [1, 1]])
            path = self.root/'only.parquet'
            path.write_bytes(files.pop(next(k for k in files if k.startswith('data/'))))
            self.assertEqual(self.read(path)['episodes'][0]['action'].shape, (2, 1))
            with self.assertRaises(ValueError):
                self.read(self.archive(files))

    def test_split_uses_retained_intervals_only(self):
        items = [dict(episode=2, group='trial', first=5, endExclusive=7, split='train', rows=2),
                 dict(episode=4, split='omit', rows=0),
                 dict(episode=5, group='other', first=0, endExclusive=1, split='validation', rows=1)]
        manifest = dict(version='kinetic.split.v1', fps=10, states=['x'], actions=['dx'], rows=3, items=items)
        header = 'episode_index,frame_index,timestamp,state_0,action_0\n'
        files = {'manifest.json': json.dumps(manifest),
                 'train.csv': header+'2,5,.5,1,3\n2,6,.6,2,4\n', 'validation.csv': header+'5,0,0,3,2\n'}
        result = self.read(self.archive(files))
        self.assertEqual([e['id'] for e in result['episodes']], [2, 5])
        self.assertEqual(result['episodes'][0]['group'], 'trial')
        with self.assertRaises(ValueError):
            self.read(self.archive(files | {'validation.csv': header+'4,0,0,3,2\n'}))

    def test_prepared_media_only_with_matching_hash(self):
        clip = b'synthetic checksum test'
        camera = dict(file='field-arm-0-0.mp4', sha256=hashlib.sha256(clip).hexdigest())
        field = dict(version='kinetic.field.v1', name='bench', robot='arm', frames=1, fps=10,
                     actions=['dx'], states=['x'], episodes=[dict(id=0, frames=1, cameras=[camera])],
                     csv='episode_index,frame_index,timestamp,state_0,action_0\n0,0,0,1,2\n')
        files = {'field-arm.json': json.dumps(field), camera['file']: clip,
                 'kinetic-labels.json': '{"hold":"user"}'}
        result = self.read(self.archive(files), prepare=True)
        self.assertEqual((result['prepared']/camera['file']).read_bytes(), clip)
        self.assertFalse((result['prepared']/'kinetic-labels.json').exists())
        self.assertNotIn('labels', result)
        with self.assertRaisesRegex(ValueError, 'checksum'):
            self.read(self.archive(files | {camera['file']: b'wrong'}), prepare=True)

    def test_hub_pinning_allowlist_and_integrity(self):
        files = raw('v3.0')
        pin = 'c'*40
        index = dict(sha=pin, private=False, gated=False, siblings=[
            {'rfilename': p, 'size': len(b), 'lfs': {'sha256': hashlib.sha256(b).hexdigest()}}
            for p, b in files.items()
        ] + [{'rfilename': 'videos/camera.mp4'}, {'rfilename': '../escape.py'}])

        def fetch(url, cap, deadline):
            if '/api/' in url:
                return json.dumps(index).encode()
            return files[url.split('/resolve/'+pin+'/')[1]]

        with patch.object(reader, '_public_get', side_effect=fetch) as get:
            source = 'hf:org/bench@'+pin
            self.assertEqual(self.read(source)['provenance'], source)
            self.assertEqual(get.call_count, 1+len(files))
            with self.assertRaisesRegex(ValueError, 'revision'):
                self.read('hf:org/bench@'+'d'*40)
            index['siblings'][0]['lfs']['sha256'] = '0'*64
            with self.assertRaisesRegex(ValueError, 'differs'):
                self.read(source)
            with self.assertRaisesRegex(ValueError, 'telemetry only'):
                self.read(source, prepare=True)
            self.assertEqual(list(self.work.iterdir()), [])

    def test_reject_non_hub_requests(self):
        with patch.object(reader.http.client, 'HTTPSConnection') as conn:
            for url in ('http://huggingface.co/a', 'https://huggingface.co:443/a',
                        'https://huggingface.co.other/a', 'https://user@huggingface.co/a',
                        'https://127.0.0.1/local'):
                with self.assertRaises(ValueError):
                    reader._public_get(url, 4, time.monotonic()+5)
            conn.assert_not_called()

    def test_redirects_cannot_leave_hub_and_no_credential_discovery(self):
        with patch.object(reader.http.client, 'HTTPSConnection') as conn:
            response = conn.return_value.getresponse.return_value.__enter__.return_value
            response.status = 302
            response.getheader.return_value = 'https://other.invalid/download'
            with self.assertRaisesRegex(ValueError, 'host'):
                reader._public_get('https://huggingface.co/a', 20, time.monotonic()+5)
            conn.assert_called_once()
            send = conn.return_value.request
            self.assertEqual(set(send.call_args.kwargs['headers']), {'User-Agent'})
            response.status = 200
            response.getheader.return_value = '21'
            with self.assertRaisesRegex(ValueError, 'byte limit'):
                reader._public_get('https://huggingface.co/b', 20, time.monotonic()+5)
            response.read1.assert_not_called()
            conn.return_value.close.assert_called()

    def test_no_implicit_fallback_when_holdouts_are_unknown(self):
        files = raw('v3.0')
        info = json.loads(files['meta/info.json'])
        for split in [{'train':'0:1'}, {'test': '0:1', 'train':'1:2'}, {'train': '0:2', 'validation':'1:2'},
                      {'train':'0:1', 'validation':'1:1'}]:
            files['meta/info.json'] = json.dumps(info | {'splits': split}).encode()
            with self.assertRaises(ValueError):
                self.read(self.archive(files))

    @unittest.skipUnless((UR5/'videos').exists() and shutil.which('ffmpeg') and shutil.which('ffprobe'),
                         'Local public UR5 snapshot and FFmpeg required')
    def test_prepare_real_raw_zip_and_linked_camera_clips(self):
        meta = UR5/'meta'
        indices = [json.loads(s) for s in (meta/'episodes.jsonl').read_text().splitlines()]
        indices = [row for row in indices if row['episode_index'] in (15, 16)]
        tags = [row for row in json.loads((meta/'segment_tags.json').read_text())
                if row['episode_index'] in (15, 16)]
        info = json.loads((meta/'info.json').read_text())
        info.update(total_episodes=2, total_frames=sum(r['length'] for r in indices), splits={'train': '0:2'})
        archive = self.root/'raw.zip'
        with zipfile.ZipFile(archive, 'w') as z:
            z.writestr('meta/info.json', json.dumps(info))
            z.writestr('meta/episodes.jsonl', lines(indices))
            z.writestr('meta/segment_tags.json', json.dumps(tags))
            z.write(meta/'tasks.jsonl', 'meta/tasks.jsonl')
            for i in (15, 16):
                for p in UR5.glob(f'**/episode_{i:06d}.*'):
                    z.write(p, str(p.relative_to(UR5)))
        result = self.read(archive, prepare=True)
        a, b = result['episodes']
        self.assertEqual(a['group'], b['group'])
        self.assertTrue(result['prepared'].is_relative_to(self.work.resolve()))
        self.assertEqual(len(list(result['prepared'].glob('*.mp4'))), 4)
        self.assertFalse((result['prepared'].parent/'input').exists())
        reread = self.read(result['prepared'], prepare=True)
        for e, other in zip(result['episodes'], reread['episodes'], strict=True):
            self.assertEqual(e['task'], other['task'])
            np.testing.assert_array_equal(e['state'], other['state'])
            np.testing.assert_array_equal(e['action'], other['action'])

    @unittest.skipUnless((reader.ROOT/'public/assets/field-ur5.json').exists(), 'No bundled examples')
    def test_saved_reviews_and_original_recordings(self):
        cases = [('ur5', 'EvntCN_ur5-pickplace-2obj', 53, 34, 13),
                 ('so101', 'Z0217_so101-pick-cube-dataset', 50, 50, 0),
                 ('d1v1', 'lsalomme_so101-d1v1-cube-pick-place', 50, 50, 1)]
        for key, source, count, groups, withheld in cases:
            data = self.read('example:'+key)
            episodes = data['episodes']
            self.assertEqual(len(episodes), count)
            self.assertEqual(sum(bool(e['hold']) for e in episodes), withheld)
            self.assertEqual(len(set(e['group'] for e in episodes)), groups)
            self.assertEqual([x['episode'] for x in data['labels']], [e['id'] for e in episodes])
            if (ORIGINALS/source).is_dir():
                original = self.read(ORIGINALS/source)
                self.assertNotIn('labels', original)
                for a, b in zip(episodes, original['episodes'], strict=True):
                    self.assertEqual((a['id'], a['task'], a['group']), (b['id'], b['task'], b['group']))
                    for k in ('state', 'action'):
                        np.testing.assert_allclose(a[k], b[k], atol=1e-5, rtol=1e-5)
