"""Stateless, same-origin LeRobot fit service for a Python function runtime."""
from __future__ import annotations

import csv
import base64
import binascii
import hashlib
from email.message import Message
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler
import io
import json
import os
from pathlib import Path
import re
import tempfile
import threading
import time
import zipfile

# One fit per worker. Keep BLAS within the function's CPU budget.
for _setting in ('OPENBLAS_NUM_THREADS', 'MKL_NUM_THREADS', 'OMP_NUM_THREADS', 'VECLIB_MAXIMUM_THREADS'):
    os.environ[_setting] = '1'

from . import ingest as reader
from .policy import train, _split

MAX_ZIP = 2_800_000
MAX_BODY = 4 * ((MAX_ZIP+2)//3) + 65536
MAX_OUTPUT = 4_000_000
MAX_BYTES = 12 * reader.MIB
MAX_FILES = 128
MAX_ROWS = 30_000
MAX_EPISODES = 500
MAX_AXES = 32
EPOCHS = 6
INFO = dict(operations=['fit','inspect'], kinds=['hf', 'zip'], maxZipBytes=MAX_ZIP, maxResultBytes=MAX_OUTPUT,
            maxTelemetryBytes=MAX_BYTES, maxFiles=MAX_FILES, maxRows=MAX_ROWS,
            maxEpisodes=MAX_EPISODES, maxAxes=MAX_AXES, epochs=EPOCHS)
_ARTIFACTS = ('policy.npz', 'unfiltered.npz', 'metrics.json', 'model-card.md', 'predict.py')
_SLOT = threading.BoundedSemaphore(1)


class RequestError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def _one(headers, key):
    values = headers.get_all(key, [])
    return values[0] if len(values) == 1 else ''


def _authorize(headers):
    host = _one(headers, 'Host').lower()
    origin = _one(headers, 'Origin').lower()
    local = re.fullmatch(r'(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?', host)
    https = re.fullmatch(r'[a-z0-9][a-z0-9.-]{0,252}(?::[0-9]{1,5})?', host)
    if (_one(headers, 'X-Kinetic') != '1' or not (
            (https and origin == 'https://' + host) or (local and origin == 'http://' + host))
            or ('Sec-Fetch-Site' in headers and _one(headers, 'Sec-Fetch-Site') != 'same-origin')):
        raise RequestError(403, 'Start fitting from this site.')
    if ('Transfer-Encoding' in headers or 'Content-Encoding' in headers or
            _one(headers, 'Content-Type').split(';')[0].strip().lower() != 'application/json'):
        raise RequestError(415, 'Send an uncompressed JSON request.')
    size = _one(headers, 'Content-Length')
    if not re.fullmatch('[0-9]{1,10}', size) or not 0 < int(size) <= MAX_BODY:
        raise RequestError(413, 'Send a bounded request with a ZIP of at most 2,800,000 bytes.')
    return int(size)


def _unpack(encoded: str, work: Path, dest: Path):
    if not isinstance(encoded, str) or not encoded.isascii() or len(encoded) > 4*((MAX_ZIP+2)//3):
        raise RequestError(413, 'Use a base64 ZIP of at most 2,800,000 decoded bytes.')
    try:
        blob = base64.b64decode(encoded, validate=True)
    except binascii.Error:
        raise RequestError(400, 'Invalid base64 ZIP.') from None
    if len(blob) > MAX_ZIP:
        raise RequestError(413, 'ZIP exceeds 2,800,000 bytes.')
    archive = work/'input.zip'
    archive.write_bytes(blob)
    extracted = work/'extracted'
    extracted.mkdir(mode=0o700)
    with zipfile.ZipFile(archive) as z:
        files = [f for f in z.infolist() if not f.is_dir()]
        if len(z.infolist()) > MAX_FILES+64 or len(files) > MAX_FILES or sum(f.file_size for f in files) > MAX_BYTES:
            raise RequestError(413, 'Limit ZIP contents to 128 files and 12 MiB expanded.')
        if any(Path(f.filename).suffix.lower() not in {'.json', '.jsonl', '.parquet'} for f in files):
            raise RequestError(422, 'Include only LeRobot metadata and Parquet telemetry. Remove videos and other files.')
    # The shared extractor validates every name and forbids symlinks, encrypted
    # members, duplicate paths, traversal and unexpected compression methods.
    reader._expand(archive, extracted, prepare=False)
    roots = [f.parent.parent for f in extracted.rglob('meta/info.json')]
    if len(roots) != 1:
        raise RequestError(422, 'Include a single LeRobot dataset with meta/info.json.')
    for path in reader._files(extracted):
        if not path.is_relative_to(roots[0]):
            raise RequestError(422, 'Move all metadata and data into the same dataset folder.')
        relative = path.relative_to(roots[0]).as_posix()
        if not reader.HF_PATH.fullmatch(relative):
            if relative.startswith('meta/'):
                continue  # e.g., unused episode stats
            raise RequestError(422, 'Expected LeRobot data/chunk-*/episode_*.parquet or file-*.parquet.')
        target = dest/relative
        target.parent.mkdir(parents=True, exist_ok=True)
        path.rename(target)
    return hashlib.sha256(blob).hexdigest()


def _preflight(root: Path):
    """Check physical counts and encoded sizes before materializing any batches."""
    info = reader._manifest(root/'meta/info.json', 512*1024)
    count = reader._index(info['total_frames'])
    episodes = reader._index(info['total_episodes'])
    if not 2 <= episodes <= min(count, MAX_EPISODES) or count > MAX_ROWS:
        raise RequestError(422, 'Use 2–500 complete episodes and up to 30,000 total frames.')
    for key in ('action', 'observation.state'):
        width, = info['features'][key]['shape']
        if not 1 <= reader._index(width) <= MAX_AXES:
            raise RequestError(422, 'Use at most 32 state channels and 32 action channels.')
    decoded = frames = 0
    for path in reader._files(root):
        if path.suffix != '.parquet':
            if path.stat().st_size > 2*reader.MIB:
                raise RequestError(413, 'Use smaller metadata files.')
            continue
        telemetry = path.is_relative_to(root/'data')
        with reader.pq.ParquetFile(path, pre_buffer=False, thrift_string_size_limit=1*reader.MIB,
                                   thrift_container_size_limit=40_000) as table:
            meta = table.metadata
            if (meta.num_rows > (count if telemetry else MAX_EPISODES)
                    or meta.num_columns > 256 or meta.num_row_groups > 256):
                raise RequestError(413, 'The Parquet shard exceeds the online fit limits.')
            if telemetry:
                frames += meta.num_rows
            for n in range(meta.num_row_groups):
                group = meta.row_group(n)
                for j in range(group.num_columns):
                    column = group.column(j)
                    size = column.total_uncompressed_size
                    if column.file_path or not 0 <= size <= MAX_BYTES or column.num_values > 1_000_000:
                        raise RequestError(422, 'Use small, self-contained Parquet shards.')
                    decoded += size
                    if decoded > 40*reader.MIB:
                        raise RequestError(413, 'Select a smaller recording batch.')
    if frames != count:
        raise RequestError(422, 'Telemetry row counts differ from meta/info.json. Include all data shards.')


_LANGUAGES = {part+'-IN' for part in 'en hi ta te mr gu kn bn od pa ml'.split()}


def _apply_review(review, data, identity):
    """The source revision and seeded split determine which IDs are eligible."""
    if not isinstance(review, dict) or set(review) != {'snapshot','decisions'} or review['snapshot'] != identity:
        raise RequestError(409, 'These edits belong to another recording. Reopen the matching dataset or ZIP.')
    edits = review['decisions']
    if not isinstance(edits, list) or not 1 <= len(edits) <= 20:
        raise RequestError(422, 'Submit one to twenty training decisions.')
    _, _, split = _split(data['episodes'], len(data['states']), len(data['actions']), 42)
    allowed = set(split['train'])
    rows = {ep['id']:ep for ep in data['episodes']}
    seen = set()
    for item in edits:
        if (not isinstance(item,dict) or set(item) != {'id','language','action','instruction','operator','excerpt'}
                or type(item['id']) is not int or item['id'] not in allowed or item['id'] in seen
                or item['action'] not in ('hold','keep')
                or not isinstance(item['language'],str) or item['language'] not in _LANGUAGES):
            raise RequestError(422, 'Only unique training episodes may be edited. Validation stays fixed.')
        for key, cap in [('instruction',640),('operator',240),('excerpt',360)]:
            text = item[key]
            if (not isinstance(text,str) or len(text)>cap or any(not c.isprintable() and ord(c) not in (8204,8205) for c in text)):
                raise RequestError(422, 'Check the length and characters in the correction.')
        if not item['operator'].strip() or not item['instruction'].strip():
            raise RequestError(422, 'Add a label or explain the hold.')
        seen.add(item['id'])
        rows[item['id']]['hold'] = 'Operator hold' if item['action']=='hold' else ''
    if sum(e['action']=='hold' for e in edits) >= len(allowed):
        raise RequestError(422, 'At least one training episode must remain.')


def _fit(body: bytes) -> bytes:
    try:
        req = reader._json(body.decode('utf-8'))
    except ValueError:
        raise RequestError(400, 'Send one valid JSON object.') from None
    if not isinstance(req, dict):
        raise RequestError(400, 'Expected a JSON object.')
    review = req.pop('review',None)
    operation = req.pop('operation', 'fit')
    if operation not in ('inspect', 'fit') or (operation == 'inspect' and review is not None):
        raise RequestError(400, 'Choose inspect or fit.')
    kind = req.get('kind')
    if kind == 'hf' and set(req) == {'kind', 'source'} and isinstance(req['source'], str):
        source = 'hf:' + req['source']
        if not reader.HF_SOURCE.fullmatch(source) or '..' in source:
            raise RequestError(400, 'Use a public dataset ID such as owner/dataset.')
    elif kind == 'zip' and set(req) == {'kind', 'data'}:
        source = 'zip'
    else:
        raise RequestError(400, 'Provide a public dataset ID or a base64 LeRobot ZIP.')

    deadline = time.monotonic() + 48

    def progress(_):
        if time.monotonic() >= deadline:
            raise RequestError(504, 'Fit timed out. Choose a smaller snapshot.')

    with tempfile.TemporaryDirectory(prefix='kinetic-fit-') as temp:
        work = Path(temp)
        root, out = work/'source', work/'out'
        root.mkdir(mode=0o700)
        if kind == 'hf':
            try:
                pinned = reader._fetch_hf(source, root, progress, file_limit=MAX_FILES,
                                          byte_limit=MAX_BYTES, timeout=32)
            except (ValueError, OSError, KeyError, TypeError, AttributeError):
                raise RequestError(422, 'Use a public, ungated LeRobot ID with at most 128 metadata and telemetry files totaling 12 MiB. Check the revision or try a ZIP.') from None
            provenance = {'source': source, 'provenance': pinned}
        else:
            digest = _unpack(req['data'], work, root)
            provenance = {'source': source, 'provenance': 'Uploaded LeRobot telemetry', 'sha256': digest}
        _preflight(root)
        data = reader.ingest(root, work/'validation', progress)
        if kind == 'hf':
            data['name'] = req['source'].split('@')[0]
        if len({ep['group'].strip() for ep in data['episodes']}) < 2:
            raise RequestError(422, 'Use at least two independent recording groups for validation.')
        identity = provenance.get('sha256') or provenance['provenance']
        if operation == 'inspect':
            # Compact numeric transfer. Use the same group boundaries as a server fit.
            _, _, split = _split(data['episodes'],len(data['states']),len(data['actions']),42)
            meta = dict(source=identity, states=data['states'], actions=data['actions'], fps=data['fps'], episodes=[])
            buf = io.StringIO()
            writer = csv.writer(buf)
            writer.writerow(['episode_index','frame_index']+
                            ['state.'+str(i) for i in range(len(data['states']))]+
                            ['action.'+str(i) for i in range(len(data['actions']))])
            for e in data['episodes']:
                meta['episodes'].append(dict(id=e['id'],group=e['group'],task=e['task'][:480],
                    split='train' if e['id'] in split['train'] else 'validation'))
                for j,(x,y) in enumerate(zip(e['state'],e['action'])):
                    writer.writerow([e['id'],j,*x,*y])
                progress('')
            stream=io.BytesIO()
            with zipfile.ZipFile(stream,'w',compression=zipfile.ZIP_DEFLATED) as z:
                z.writestr('table.csv',buf.getvalue())
                z.writestr('info.json',json.dumps(meta,allow_nan=False,sort_keys=True))
            if stream.tell()>MAX_OUTPUT:
                raise RequestError(413,'Use Cloud fit or a private worker for this volume of telemetry.')
            return stream.getvalue()
        if review is not None:
            _apply_review(review, data, identity)
        report = train(data, out, progress, epochs=EPOCHS)
        report['operator'] = dict(snapshot=identity, decisions=review['decisions'] if review else [],
                                  training=[dict(id=ep['id'], task=ep['task'][:480], frames=len(ep['state']))
                                            for ep in data['episodes'] if ep['id'] in report['split']['train']])
        artifacts = list(_ARTIFACTS)
        if review:
            artifacts.append('review.json')
            (out/'review.json').write_text(json.dumps(report['operator'],ensure_ascii=False,indent=2),encoding='utf-8')
            with (out/'model-card.md').open('a', encoding='utf-8') as card:
                card.write('\n## Operator decisions\n\nSee review.json for original training labels, operator notes, translated text and procedure excerpts. Holds remove training examples from the curated policy only. All labels remain annotations. Review the exported text before sharing.\n')

        report['input'] = provenance
        (out/'metrics.json').write_text(json.dumps(report, allow_nan=False, separators=(',', ':')), encoding='utf-8')
        manifest = ''.join(hashlib.sha256((out/name).read_bytes()).hexdigest()+'  '+name+'\n' for name in artifacts)
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, 'w', compression=zipfile.ZIP_DEFLATED) as z:
            for name in artifacts:
                z.write(out/name, name)
            z.writestr('SHA256SUMS', manifest)
        if stream.tell() > MAX_OUTPUT:
            raise RequestError(413, 'The exported policy exceeds 4 MB. Select a smaller batch.')
        return stream.getvalue()


def _dispatch(method, path, headers, stream):
    if path.split('?', 1)[0] != '/api/fit':
        return 404, {'error': 'Unknown endpoint.'}
    if method in ('HEAD', 'GET'):
        return 200, INFO
    if method != 'POST':
        return 405, {'error': 'Unsupported request.'}
    try:
        size = _authorize(headers)
        if not _SLOT.acquire(blocking=False):
            raise RequestError(429, 'This worker is already fitting. Try again shortly.')
        try:
            raw = stream.read(size)
            if len(raw) != size:
                raise RequestError(400, 'Incomplete request.')
            return 200, _fit(raw)
        finally:
            _SLOT.release()
    except RequestError as error:
        return error.status, {'error': str(error)}
    except Exception:
        return 422, {'error': 'Cannot fit this recording. Check LeRobot v2.1/v3.0 metadata, complete numeric trajectories and distinct train and validation groups.'}


def _response(payload):
    binary = isinstance(payload, bytes)
    body = payload if binary else json.dumps(payload, ensure_ascii=True).encode()
    headers = [('Content-Type', 'application/zip' if binary else 'application/json; charset=utf-8'),
               ('Content-Length', str(len(body))), ('Cache-Control', 'private, no-store'),
               ('Cross-Origin-Resource-Policy', 'same-origin'), ('X-Content-Type-Options', 'nosniff')]
    if binary:
        headers.extend([('Content-Disposition', 'attachment; filename="kinetic-policy.zip"'),
                        ('X-Checksum-SHA256', hashlib.sha256(body).hexdigest())])
    return headers, body


class handler(BaseHTTPRequestHandler):
    """Standard HTTP entry point. Avoid logging user-provided request paths."""
    server_version = 'Kinetic'
    sys_version = ''

    def log_message(self, *args):
        pass

    def _reply(self, code, payload):
        headers, body = _response(payload)
        self.send_response(code)
        for key, value in headers:
            self.send_header(key, value)
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(body)

    def send_error(self, code, message=None, explain=None):
        self.close_connection = True
        self._reply(code, {'error': 'Unsupported request.'})

    def do_POST(self):
        self.close_connection = True
        self._reply(*_dispatch(self.command, self.path, self.headers, self.rfile))

    do_GET = do_HEAD = do_POST


def app(environ, start_response):
    """WSGI adapter for hosts expecting an app callable."""
    method = environ.get('REQUEST_METHOD', '')
    headers = Message()
    for key, value in environ.items():
        if key.startswith('HTTP_') or key in ('CONTENT_TYPE', 'CONTENT_LENGTH'):
            headers[key.removeprefix('HTTP_').replace('_', '-')] = value
    code, payload = _dispatch(method, environ.get('PATH_INFO', ''), headers, environ.get('wsgi.input'))
    response_headers, body = _response(payload)
    start_response(f'{code} {HTTPStatus(code).phrase}', response_headers)
    return [] if method == 'HEAD' else [body]


async def serverless(scope, receive, send):
    """ASGI hosts terminate transfer framing. Count actual bytes before dispatch."""
    import asyncio
    if scope['type'] != 'http':
        if scope['type'] == 'lifespan':
            while True:
                event = await receive()
                if event['type'] == 'lifespan.startup':
                    await send({'type': 'lifespan.startup.complete'})
                else:
                    await send({'type': 'lifespan.shutdown.complete'})
                    break
        return
    headers = Message()
    for name, value in scope['headers']:
        if name.lower() not in (b'transfer-encoding', b'content-length'):
            headers[name.decode('ascii')] = value.decode('latin1')
    data = bytearray()
    while True:
        event = await receive()
        if event['type'] == 'http.disconnect':
            return
        data.extend(event.get('body', b''))
        if len(data) > MAX_BODY:
            code, payload = 413, {'error': 'Upload exceeds the 2.8 MB ZIP limit.'}
            break
        if not event.get('more_body'):
            headers['content-length'] = str(len(data))
            code, payload = await asyncio.to_thread(
                _dispatch, scope['method'], scope['path'], headers, io.BytesIO(data))
            break
    response_headers, body = _response(payload)
    await send({'type': 'http.response.start', 'status': code,
                'headers': [(k.lower().encode(), v.encode()) for k, v in response_headers]})
    await send({'type': 'http.response.body', 'body': body})
