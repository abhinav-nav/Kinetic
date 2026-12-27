"""Offline HTTP tests for the isolated Python fit function."""
import base64
import hashlib
import http.client
from http.server import ThreadingHTTPServer
import io
import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch
import zipfile

from studio import cloud
from studio.tests.test_ingest import raw


SITE = 'kinetic-policy-studio.vercel.app'
HEADERS = {'Host': SITE, 'Origin': 'https://'+SITE, 'X-Kinetic': '1',
           'Content-Type': 'application/json; charset=utf-8', 'Sec-Fetch-Site': 'same-origin'}


def upload(files):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, 'w', compression=zipfile.ZIP_DEFLATED) as bundle:
        for name, body in files.items():
            bundle.writestr('recording/'+name, body)
    return dict(kind='zip', data=base64.b64encode(stream.getvalue()).decode('ascii'))


class CloudTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(('127.0.0.1', 0), cloud.handler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def request(self, obj=None, headers=None, path='/api/fit', method='POST'):
        if headers is None:
            headers = HEADERS
        payload = obj if isinstance(obj, bytes) else json.dumps(obj).encode()
        con = http.client.HTTPConnection(*self.server.server_address, timeout=20)
        try:
            con.request(method, path, None if method == 'GET' else payload, headers)
            r = con.getresponse()
            body = r.read()
            self.assertIn('no-store', r.headers['Cache-Control'])
            self.assertIsNone(r.headers.get('Access-Control-Allow-Origin'))
            if r.status != 200:
                self.assertEqual(set(json.loads(body)), {'error'})
                self.assertNotIn(b'Traceback', body)
            return r.status, r.headers, body
        finally:
            con.close()

    def test_project_inspection(self):
        for version in ('v2.1','v3.0'):
            sample = upload(raw(version))
            code, headers, body = self.request(dict(sample, operation='inspect'))
            self.assertEqual(code, 200, body[:150])
            with zipfile.ZipFile(io.BytesIO(body)) as z:
                info = json.loads(z.read("info.json"))
                self.assertEqual({e["split"] for e in info["episodes"]},{"train","validation"})
                self.assertIn(b"episode_index,frame_index,state.0",z.read("table.csv"))
            self.assertEqual(headers['X-Checksum-SHA256'],hashlib.sha256(body).hexdigest())
            self.assertEqual(self.request(dict(sample,operation='upload'))[0],400)

    def test_info_and_routes(self):
        code, _, body = self.request(method='GET', headers={})
        self.assertEqual(code, 200)
        self.assertEqual(json.loads(body)['kinds'], ['hf', 'zip'])
        self.assertEqual(json.loads(body)['maxZipBytes'], 2_800_000)
        self.assertEqual(self.request(method='GET', path='/api/nope')[0], 404)
        self.assertEqual(self.request(method='PUT')[0], 501)

    def test_wsgi_entrypoint_runs_same_guards_and_fit(self):
        raw_body = json.dumps(upload(raw('v3.0'))).encode()
        env = dict(REQUEST_METHOD='POST', PATH_INFO='/api/fit', HTTP_HOST=SITE,
                   HTTP_ORIGIN='https://'+SITE, HTTP_X_KINETIC='1', CONTENT_TYPE='application/json',
                   CONTENT_LENGTH=str(len(raw_body)))
        def call():
            env['wsgi.input'] = io.BytesIO(raw_body)
            statuses = []
            data = b''.join(cloud.app(env, lambda status, headers: statuses.append(status)))
            return statuses, data
        status, result = call()
        self.assertEqual(status, ['200 OK'])
        self.assertIn('metrics.json', zipfile.ZipFile(io.BytesIO(result)).namelist())
        env['HTTP_ORIGIN'] = 'https://other.invalid'
        self.assertEqual(call()[0], ['403 Forbidden'])

    def test_reject_foreign_or_missing_origin(self):
        for changed in [{'X-Kinetic': ''}, {'Host': 'other.invalid'}, {'Origin': 'null'},
                        {'Origin': 'https://'+SITE+'.other.invalid'}, {'Origin': 'http://'+SITE},
                        {'Origin': 'https://malicious@'+SITE}, {'Sec-Fetch-Site': 'cross-site'}]:
            with self.subTest(changed=changed):
                self.assertEqual(self.request({}, HEADERS | changed)[0], 403)
        self.assertEqual(self.request({}, {k:v for k,v in HEADERS.items() if k!='Origin'})[0], 403)
        self.assertEqual(self.request({}, HEADERS | {'Content-Type':'text/plain'})[0], 415)
        self.assertEqual(self.request({}, HEADERS | {'Content-Length':'40000000'})[0], 413)
        local = HEADERS | {'Host':'localhost:8080', 'Origin':'http://localhost:8080'}
        self.assertEqual(self.request({}, local)[0], 400)

    def test_strict_api_rejects_external_inputs_without_fetch(self):
        with patch.object(cloud.reader, '_public_get') as get:
            for invalid in [b'{', b'{"kind":"hf","kind":"zip"}', [], {'kind':'example','source':'ur5'},
                            {'kind':'hf','source':'org/repo','secret':'abc'},
                            {'kind':'hf','source':'https://other.invalid/data'},
                            {'kind':'hf','source':'org/../raw'}, {'kind':'hf','source':'org/repo@main'},
                            {'kind':'zip','data':'@notbase64'}]:
                self.assertEqual(self.request(invalid)[0], 400)
            get.assert_not_called()

    def test_fit_both_formats_checkpoints_and_cleanup(self):
        for version in ('v2.1','v3.0'):
            sample = upload(raw(version))
            with tempfile.TemporaryDirectory() as sandbox, patch.object(tempfile, 'tempdir', sandbox):
                code, headers, body = self.request(sample)
                self.assertEqual(code, 200, body[:128])
                self.assertEqual(list(Path(sandbox).iterdir()), [])
            self.assertEqual(headers['Content-Type'], 'application/zip')
            self.assertEqual(headers['X-Checksum-SHA256'], hashlib.sha256(body).hexdigest())
            self.assertLessEqual(len(body), cloud.MAX_OUTPUT)
            with zipfile.ZipFile(io.BytesIO(body)) as bundle:
                self.assertEqual(set(bundle.namelist()), {'metrics.json','policy.npz','unfiltered.npz',
                                                          'model-card.md','predict.py','SHA256SUMS'})
                for entry in bundle.read('SHA256SUMS').decode().splitlines():
                    digest, name = entry.split('  ')
                    self.assertEqual(digest, hashlib.sha256(bundle.read(name)).hexdigest())
                metrics = json.loads(bundle.read('metrics.json'))
                self.assertEqual(metrics['input']['sha256'], hashlib.sha256(base64.b64decode(sample['data'])).hexdigest())
                self.assertEqual(metrics['epochs'], 6)
                self.assertEqual(metrics['split']['strategy'], 'provided')
                self.assertEqual(metrics['split']['validation'], [1])
                self.assertEqual(metrics['counts']['validationFrames'], 2)

    def test_public_repository_download_pins_revision_and_sizes(self):
        files = raw('v3.0')
        sha = 'c'*40
        records = [dict(rfilename=n, size=len(b), lfs={'sha256':hashlib.sha256(b).hexdigest()}) for n,b in files.items()]
        def fetch(url, cap, deadline):
            if '/api/' in url:
                return json.dumps(dict(sha=sha, siblings=records)).encode()
            return files[url.split('/resolve/'+sha+'/')[1]]
        with patch.object(cloud.reader, '_public_get', side_effect=fetch) as get:
            request = dict(kind='hf', source='org/robot')
            code, _, body = self.request(request)
            self.assertEqual(code, 200)
            metrics = json.loads(zipfile.ZipFile(io.BytesIO(body)).read('metrics.json'))
            self.assertEqual(metrics['input']['provenance'], 'hf:org/robot@'+sha)
            get.reset_mock()
            records[0]['size'] = cloud.MAX_BYTES+1
            self.assertEqual(self.request(request)[0], 422)
            self.assertEqual(get.call_count, 1)

    def test_failures_are_bounded_and_sanitized(self):
        data = raw('v3.0')
        for extra in ['film.mp4','etc.py','../../../evil.json','nested/meta/info.json']:
            self.assertEqual(self.request(upload(data | {extra:b'bad'}))[0], 422)
        with patch.object(cloud, 'MAX_BYTES', 900):
            self.assertEqual(self.request(upload(data))[0], 413)
        with patch.object(cloud, 'MAX_OUTPUT', 2):
            self.assertEqual(self.request(upload(data))[0], 413)
        with tempfile.TemporaryDirectory() as sandbox, patch.object(tempfile, 'tempdir', sandbox):
            with patch.object(cloud, 'train', side_effect=RuntimeError('private-path')):
                code, _, body = self.request(upload(data))
            self.assertEqual(code, 422)
            self.assertNotIn(b'private-path', body)
            self.assertEqual(list(Path(sandbox).iterdir()), [])
        with cloud._SLOT:
            self.assertEqual(self.request(upload(data))[0], 429)

    def test_declared_row_and_dimension_limits(self):
        files = raw('v3.0')
        info = json.loads(files['meta/info.json'])
        for field, val in [('total_frames',30001),('total_episodes',501)]:
            files['meta/info.json'] = json.dumps(info | {field:val})
            self.assertEqual(self.request(upload(files))[0], 422)
        info['features']['action']['shape'] = [33]
        files['meta/info.json'] = json.dumps(info)
        self.assertEqual(self.request(upload(files))[0], 422)
