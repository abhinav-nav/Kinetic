"""Policy Studio input readers. Only numeric telemetry and declared metadata enter the trainer."""
from __future__ import annotations

from array import array
from concurrent.futures import ThreadPoolExecutor
import csv
import hashlib
import http.client
import io
import json
import math
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time
from typing import Callable
import unicodedata
from urllib.parse import urljoin, urlsplit
import zipfile
import zlib

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq

ROOT = Path(__file__).resolve().parents[1]
MIB = 1024**2
MAX_FILE = 1024 * MIB
MAX_EXPANDED = 2 * MAX_FILE
MAX_ROWS = 500_000
MAX_AXES = 128
MAX_VALUES = 20_000_000
MAX_EPISODES = 10_000
MAX_FILES = 16_384
TABLES = {'.csv', '.jsonl', '.parquet'}
FIELD = re.compile(r'field-[a-z0-9-]{1,40}\.json')
HF_HOSTS = frozenset({'huggingface.co', 'cdn-lfs.huggingface.co', 'cdn-lfs.hf.co',
                     'cdn-lfs-us-1.hf.co', 'cdn-lfs-eu-1.hf.co', 'cas-bridge.xethub.hf.co',
                     'us.aws.cdn.hf.co', 'eu.aws.cdn.hf.co'})
HF_SOURCE = re.compile(r'hf:([A-Za-z0-9_][\w.-]{0,95}/[A-Za-z0-9_][\w.-]{0,95})(?:@([0-9a-fA-F]{40}))?', re.ASCII)
HF_PATH = re.compile(r'(?:meta/(?:info\.json|segment_tags\.json|tasks\.(?:jsonl|parquet)|episodes\.jsonl|'
                     r'episodes/chunk-[0-9]+/file-[0-9]+\.parquet)|'
                     r'data/chunk-[0-9]+/(?:episode_[0-9]+|file-[0-9]+)\.parquet)')
Progress = Callable[[str], None]


def _json(text: str | bytes):
    def unique(pairs):
        result = dict(pairs)
        if len(result) != len(pairs):
            raise ValueError('Duplicate keys in a JSON record.')
        return result

    def invalid(_):
        raise ValueError('Non-finite number in JSON.')

    try:
        return json.loads(text, object_pairs_hook=unique, parse_constant=invalid)
    except (json.JSONDecodeError, UnicodeError, RecursionError):
        raise ValueError('Invalid JSON. Provide one complete record per JSONL line.') from None


def _manifest(path, limit=16 * MIB):
    if path.is_symlink() or not path.is_file() or path.stat().st_size > limit:
        raise ValueError('Dataset manifest is missing or too large.')
    return _json(path.read_bytes())


def _public_get(url: str, cap: int, deadline: float) -> bytes:
    """No credential discovery, cookies, proxy credentials or implicit redirects."""
    for _ in range(6):
        parts = urlsplit(url)
        if (parts.scheme != 'https' or parts.netloc not in HF_HOSTS or parts.fragment
                or any(ord(c) <= 32 or ord(c) == 127 for c in url)
                or not parts.path.startswith('/') or '\\' in url or not url.isascii()):
            raise ValueError('Unexpected download host. Use a public dataset on Hugging Face.')
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise ValueError('Public dataset download timed out. Upload a local ZIP instead.')
        conn = http.client.HTTPSConnection(parts.netloc, timeout=min(15, remaining))
        try:
            target = parts.path + ('?' + parts.query if parts.query else '')
            conn.request('GET', target, headers={'User-Agent': 'Kinetic-Policy-Studio/1.0'})
            with conn.getresponse() as response:
                if response.status in (301, 302, 303, 307, 308):
                    if not response.getheader('Location'):
                        raise ValueError('Invalid Hugging Face redirect.')
                    url = urljoin(url, response.getheader('Location'))
                    continue
                if response.status != 200:
                    raise ValueError(f'Hugging Face returned HTTP {response.status}. Check the public dataset ID and revision.')
                if int(response.getheader('Content-Length', '0')) > cap:
                    raise ValueError('Hugging Face response exceeds the byte limit.')
                raw = bytearray()
                while True:
                    if time.monotonic() > deadline:
                        raise ValueError('Public dataset download timed out.')
                    chunk = response.read1(min(128 * 1024, cap + 1 - len(raw)))
                    if not chunk:
                        return bytes(raw)
                    raw.extend(chunk)
                    if len(raw) > cap:
                        raise ValueError('Hugging Face response exceeds the byte limit.')
        except (OSError, http.client.HTTPException):
            raise ValueError('Public dataset download failed. Retry or upload a local ZIP.') from None
        finally:
            conn.close()
    raise ValueError('Too many redirects from the dataset host.')


def _fetch_hf(source: str, root: Path, progress: Progress, *, file_limit: int=256,
              byte_limit: int=256*MIB, timeout: float=150) -> str:
    match = HF_SOURCE.fullmatch(source)
    if not match or '..' in source:
        raise ValueError('Use hf:owner/dataset or hf:owner/dataset@ followed by a 40-character revision.')
    repo, pin = match.groups()
    deadline = time.monotonic() + timeout
    suffix = '/revision/' + pin.lower() if pin else ''
    progress('Resolving a public Hugging Face dataset revision')
    index = _json(_public_get('https://huggingface.co/api/datasets/'+repo+suffix+'?blobs=true', 8*MIB, deadline))
    revision = index.get('sha', '')
    if (not re.fullmatch('[0-9a-f]{40}', revision) or pin and pin.lower() != revision
            or index.get('private') or index.get('gated')):
        raise ValueError('Expected a public, ungated dataset with a matching revision.')
    selected = [x for x in index.get('siblings', []) if HF_PATH.fullmatch(x['rfilename'])]
    paths = {x['rfilename'] for x in selected}
    if 'meta/info.json' not in paths or not any(p.startswith('data/') for p in paths):
        raise ValueError('Expected a LeRobot v2.1 or v3.0 dataset with meta/info.json and numeric data shards.')
    if (len(selected) != len(paths) or len(selected) > file_limit or
            any(type(x.get('size')) is not int or not 0 < x['size'] <= byte_limit for x in selected)
            or sum(x['size'] for x in selected) > byte_limit):
        raise ValueError(f'Use at most {file_limit} LeRobot metadata and telemetry files totaling {byte_limit//MIB} MiB.')

    def fetch(record):
        name, size = record['rfilename'], record['size']
        url = 'https://huggingface.co/datasets/'+repo+'/resolve/'+revision+'/'+name
        raw = _public_get(url, size, deadline)
        if 'lfs' in record:
            ok = hashlib.sha256(raw).hexdigest() == record['lfs']['sha256']
        else:
            ok = hashlib.sha1(b'blob %d\x00' % size + raw, usedforsecurity=False).hexdigest() == record['blobId']
        if len(raw) != size or not ok:
            raise ValueError('A public dataset file differs from the pinned Hub revision.')
        path = root/name
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open('xb') as out:
            out.write(raw)

    progress(f'Fetching {len(selected)} pinned metadata and telemetry files without videos')
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = [pool.submit(fetch, item) for item in selected]
        try:
            for n, future in enumerate(futures, 1):
                future.result()
                if n % 8 == 0:
                    progress(f'Verified {n} of {len(futures)} public files')
        finally:
            for future in futures:
                future.cancel()
    return f'hf:{repo}@{revision}'


def _expand(path: Path, target: Path, prepare: bool):
    """Validate the full directory before extracting any member into a new private root."""
    if path.stat().st_size > MAX_FILE:
        raise ValueError('ZIP must be at most 1 GiB.')
    # ZipFile builds one Python object for *every* central-directory entry
    # before infolist(). Reject oversized directories before allocating them.
    # Python 3.12's EOCD reader accounts for ZIP64 and archive comments.
    with path.open('rb') as stream:
        end = zipfile._EndRecData(stream)
        if not end or end[zipfile._ECD_ENTRIES_TOTAL] > MAX_FILES or end[zipfile._ECD_SIZE] > 16*MIB:
            raise ValueError('Invalid ZIP or oversized directory index.')
    with zipfile.ZipFile(path) as archive:
        entries = archive.infolist()
        if len(entries) > MAX_FILES or sum(entry.file_size for entry in entries) > MAX_EXPANDED:
            raise ValueError('ZIP exceeds 16,384 files or 2 GiB expanded.')
        names = set()
        has_field = any(FIELD.fullmatch(PurePosixPath(e.filename).name) for e in entries)
        copy = []
        for entry in entries:
            raw = entry.filename.rstrip('/')
            mode = entry.external_attr >> 16
            key = unicodedata.normalize('NFC', raw).casefold()
            if (not raw or entry.orig_filename != entry.filename or len(raw) > 650 or
                    any(ord(c) < 32 or c in '\\:' for c in raw) or
                    any(part in ('', '.', '..') for part in raw.split('/')) or
                    len(raw.split('/')) > 20 or key in names or entry.flag_bits & 1 or
                    entry.compress_type not in (zipfile.ZIP_DEFLATED, zipfile.ZIP_STORED) or
                    stat.S_IFMT(mode) not in (0, stat.S_IFREG, stat.S_IFDIR)):
                raise ValueError('Unsafe or duplicate ZIP entry. Use standard, unencrypted ZIP compression.')
            names.add(key)
            if entry.is_dir() or raw.startswith('__MACOSX/') or PurePosixPath(raw).name.startswith('._'):
                continue
            suffix = PurePosixPath(raw).suffix.lower()
            if suffix in TABLES | {'.json'} or (suffix == '.mp4' and (prepare or has_field)):
                copy.append(entry)
        remaining = MAX_EXPANDED
        for entry in copy:
            dest = target/entry.filename
            dest.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(entry) as src, dest.open('xb') as out:
                while chunk := src.read(256 * 1024):
                    remaining -= len(chunk)
                    if remaining < 0:
                        raise ValueError('ZIP exceeded the extraction budget.')
                    out.write(chunk)
                if out.tell() != entry.file_size:
                    raise ValueError('An archive file was truncated.')


def _files(root: Path):
    if root.is_symlink() or not root.exists():
        raise ValueError('Select a regular local file or folder, without symbolic links.')
    if root.is_file():
        if root.stat().st_size > MAX_FILE:
            raise ValueError('Individual input files must not exceed 1 GiB.')
        return [root]
    if not root.is_dir():
        raise ValueError('Select a regular local file or folder.')
    found, total = [], 0
    for base, dirs, files in os.walk(root):
        dirs[:] = [s for s in dirs if s not in ('.git', '.cache', '__MACOSX')]
        for name in dirs + files:
            path = Path(base)/name
            if path.is_symlink() or len(path.relative_to(root).parts) > 20:
                raise ValueError('Symbolic links and deeply nested folders are unsupported.')
        for name in files:
            path = Path(base)/name
            if not path.is_file():
                raise ValueError('Use regular files only.')
            if name.startswith('._') or path.suffix.lower() not in TABLES | {'.json', '.mp4'}:
                continue
            found.append(path)
            total += path.stat().st_size
            if len(found) > MAX_FILES or total > MAX_EXPANDED:
                raise ValueError('Folder exceeds 16,384 data files or 2 GiB.')
    return sorted(found)


def _number(value, name):
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        raise ValueError(f'Expected finite numeric {name}.')
    try:
        result = float(value)
    except (ValueError, OverflowError):
        raise ValueError(f'Expected finite numeric {name}.') from None
    if not math.isfinite(result):
        raise ValueError(f'Expected finite numeric {name}.')
    return result


def _index(value, name='episode_index'):
    if type(value) is str and re.fullmatch('[0-9]{1,16}', value):
        value = int(value)
    if type(value) is not int or not 0 <= value < 2**53:
        raise ValueError(f'Expected a nonnegative integer {name}.')
    return value


def _text(value, name):
    if not isinstance(value, str) or not value.strip() or len(value) > 2048 or '\x00' in value:
        raise ValueError(f'Expected a nonempty {name} up to 2,048 characters.')
    return value


def _partition(value):
    if value in ('validation', 'val'):
        return 'validation'
    if value != 'train':
        raise ValueError('Expected train or validation split assignments.')
    return 'train'


def _group(record, eid):
    if record.get('group') not in (None, ''):
        return _text(record['group'], 'recording group').strip()
    for k in ('recording_id', 'source', 'recording'):
        if record.get(k) not in (None, ''):
            if type(record[k]) not in (str, int):
                raise ValueError('Use a text or integer recording ID.')
            return 'source:' + _text(str(record[k]), 'recording ID').strip()
    return 'episode:' + str(eid)


CHANNEL = re.compile(r'(action|state|observation[._]state)(?:[._]([0-9]+)|\[([0-9]+)\])')
ROW_KEYS = {'episode_index', 'frame_index', 'timestamp', 'task_index', 'task', 'instruction',
            'recording_id', 'recording', 'source', 'group', 'split', 'fps',
            'action', 'state', 'observation.state', 'observation_state'}


def _parquet(path, keys=None, limit=MAX_ROWS):
    with pq.ParquetFile(path, pre_buffer=False, page_checksum_verification=True,
                        thrift_string_size_limit=8*MIB, thrift_container_size_limit=100_000) as table:
        meta = table.metadata
        names = table.schema_arrow.names
        if len(names) != len(set(names)) or len(names) > 4096 or meta.num_rows > limit:
            raise ValueError('Parquet schema is ambiguous or has too many rows or columns.')
        columns = [n for n in names if n in keys] if keys is not None else [
            n for n in names if n in ROW_KEYS or CHANNEL.fullmatch(n)]
        if not columns:
            raise ValueError('No compatible telemetry or metadata columns found in Parquet.')
        # Avoid decoding camera columns or expanding arbitrary nested payloads.
        for n in columns:
            typ = table.schema_arrow.field(n).type
            if pa.types.is_list(typ) or pa.types.is_fixed_size_list(typ) or pa.types.is_large_list(typ):
                if pa.types.is_fixed_size_list(typ) and typ.list_size > MAX_AXES:
                    raise ValueError('A Parquet vector exceeds 128 channels.')
                typ = typ.value_type
            if not (pa.types.is_integer(typ) or pa.types.is_floating(typ) or pa.types.is_string(typ)
                    or pa.types.is_large_string(typ) or pa.types.is_null(typ)):
                raise ValueError('Use numeric vectors and simple metadata columns in Parquet.')
        for r in range(meta.num_row_groups):
            rg = meta.row_group(r)
            for c in range(rg.num_columns):
                col = rg.column(c)
                if any(col.path_in_schema == k or col.path_in_schema.startswith(k+'.list.') for k in columns):
                    if col.total_uncompressed_size > 128*MIB or col.num_values > MAX_VALUES:
                        raise ValueError('Parquet column chunk is too large. Use smaller row groups.')
        for batch in table.iter_batches(batch_size=512, columns=columns, use_threads=False):
            for column in batch.columns:
                if hasattr(column, 'values') and len(column.values) > 512*MAX_AXES:
                    raise ValueError('Oversized vector in Parquet.')
            yield from batch.to_pylist()


def _bounded_lines(stream):
    while raw := stream.readline(MIB + 1):
        if len(raw) > MIB:
            raise ValueError('A telemetry line exceeds 1 MiB.')
        yield raw


def _jsonlines(stream):
    for line, raw in enumerate(_bounded_lines(stream), 1):
        if raw.strip():
            obj = _json(raw)
            if not isinstance(obj, dict):
                raise ValueError(f'Expected an object on JSONL line {line}.')
            yield obj


def _csv(stream):
    reader = csv.reader(_bounded_lines(stream), strict=True)
    names = [n.strip() for n in next(reader, [])]
    if not names or len(names) > 512 or '' in names or len(set(names)) != len(names):
        raise ValueError('Use unique, nonempty CSV column names.')
    for row in reader:
        if not row:
            continue
        if len(row) != len(names):
            raise ValueError(f'CSV row {reader.line_num} does not match the column count.')
        yield dict(zip(names, row))


def _rows(path):
    kind = path.suffix.lower()
    if kind == '.parquet':
        yield from _parquet(path)
    elif kind in ('.csv', '.jsonl'):
        with path.open(encoding='utf-8-sig', newline='') as stream:
            yield from (_csv(stream) if kind == '.csv' else _jsonlines(stream))
    else:
        raise ValueError('Use CSV, JSONL, Parquet or a supported ZIP archive.')


def _axes(keys, kind):
    direct = [k for k in (('action',) if kind == 'action' else ('state', 'observation.state', 'observation_state')) if k in keys]
    indexed = {}
    for k in keys:
        match = CHANNEL.fullmatch(k)
        if not match or not match[1].endswith(kind):
            continue
        i = _index(match[2] or match[3], 'axis number')
        if i in indexed:
            raise ValueError('Duplicate axis index.')
        indexed[i] = k
    if len(direct) == 1 and not indexed:
        return direct[0]
    if not direct and 0 < len(indexed) <= MAX_AXES and sorted(indexed) == list(range(len(indexed))):
        return tuple(indexed[i] for i in range(len(indexed)))
    raise ValueError(f'Expected one {kind} array or consecutive {kind}_0, {kind}_1 columns with no gaps.')


def _vector(row, columns, kind):
    values = row[columns] if isinstance(columns, str) else [row[k] for k in columns]
    if isinstance(values, str):
        values = _json(values)
    if not isinstance(values, list) or not 1 <= len(values) <= MAX_AXES:
        raise ValueError(f'Expected 1 to 128 numeric {kind} channels.')
    vector = [_number(value, kind) for value in values]
    if any(abs(v) > 1e15 for v in vector):
        raise ValueError(f'Extreme {kind} value. Check units and missing samples.')
    return vector


class _Data:
    """Accumulate compact episode arrays in source order. Never repair or reorder a trace."""

    def __init__(self, name, provenance, *, fps=None, states=None, actions=None, robot='', spec=None, tasks=None):
        self.name = _text(name, 'dataset name')
        self.provenance = provenance
        self.names = {'state': states, 'action': actions}
        self.fps = _number(fps, 'fps') if fps is not None else None
        self.robot = robot
        self.spec = spec
        self.tasks = tasks or {}
        self.count = 0
        self.parts = {}
        self.structure = None

    def add(self, rows, split=None, fallback=0):
        axes, layout = None, None
        for row in rows:
            self.count += 1
            if self.count > MAX_ROWS:
                raise ValueError('Use at most 500,000 rows.')
            if 'observation' in row and isinstance(row['observation'], dict) and 'state' in row['observation']:
                if 'observation.state' in row:
                    raise ValueError('Ambiguous observation state.')
                row['observation.state'] = row['observation']['state']
            if axes is None:
                axes = {k: _axes(row, k) for k in self.names}
                layout = {k for k in row if k in ROW_KEYS or CHANNEL.fullmatch(k)}
                shape = (axes, 'frame_index' in row, 'timestamp' in row, 'episode_index' in row)
                if self.structure is not None and shape != self.structure:
                    raise ValueError('Motion columns differ across files.')
                self.structure = shape
            elif {k for k in row if k in ROW_KEYS or CHANNEL.fullmatch(k)} != layout:
                raise ValueError('Telemetry columns changed within a file.')
            eid = _index(row.get('episode_index', fallback))
            if self.spec is not None and eid not in self.spec:
                raise ValueError('Episode ID is missing from the dataset index.')
            metadata = self.spec[eid] if self.spec is not None else {}
            if metadata and not {'episode_index','frame_index','timestamp'}.issubset(row):
                raise ValueError('Indexed recordings require episode_index, frame_index and timestamp.')
            assigned = _partition(row['split']) if 'split' in row else split
            if (split and assigned != split) or (assigned and metadata.get('split', assigned) != assigned):
                raise ValueError('Conflicting train and validation metadata.')
            assigned = assigned or metadata.get('split')
            task_index = _index(row['task_index'], 'task index') if 'task_index' in row else None
            task = metadata.get('task') or row.get('task') or row.get('instruction') or self.tasks.get(task_index)
            task = _text(task or ('Task '+str(task_index) if task_index is not None else 'Unspecified task'), 'task')
            if self.tasks and task_index is not None and self.tasks.get(task_index) != task:
                raise ValueError(f'Episode {eid} disagrees with the task index.')
            group = _group(row, eid)
            if 'group' in metadata:
                if group != f'episode:{eid}' and group != metadata['group']:
                    raise ValueError(f'Episode {eid} has conflicting source recordings.')
                group = metadata['group']
            if 'fps' in row:
                rate = _number(row['fps'], 'fps')
                if self.fps is not None and rate != self.fps:
                    raise ValueError('Frame rate changed inside the input.')
                self.fps = rate
            if eid not in self.parts:
                if len(self.parts) >= MAX_EPISODES:
                    raise ValueError('Use at most 10,000 episodes.')
                self.parts[eid] = dict(group=group, task=task, task_index=task_index, split=assigned,
                                       state=array('f'), action=array('f'), times=array('d'), n=0,
                                       first=metadata.get('first', _index(row.get('frame_index', 0), 'frame index')))
            ep = self.parts[eid]
            if (ep['task'], ep['task_index'], ep['group'], ep['split']) != (task, task_index, group, assigned):
                raise ValueError(f'Episode {eid} has conflicting tasks, partitions or source recordings.')
            frame = ep['first'] + ep['n']
            if 'frame_index' in row and _index(row['frame_index'], 'frame index') != frame:
                raise ValueError(f'Gap or unordered frame index in episode {eid}. Expected frame {frame}.')
            if 'timestamp' in row:
                timestamp = _number(row['timestamp'], 'timestamps')
                if abs(timestamp) > 2**53:
                    raise ValueError('Use timestamps in seconds.')
                if ep['times'] and timestamp <= ep['times'][-1]:
                    raise ValueError(f'Duplicate or backward timestamps in episode {eid}.')
                ep['times'].append(timestamp)
            for kind, columns in axes.items():
                values = _vector(row, columns, kind)
                if self.names[kind] is None:
                    self.names[kind] = [kind+'_'+str(i) for i in range(len(values))]
                if len(values) != len(self.names[kind]):
                    raise ValueError(f'Unexpected {kind} dimensions in episode {eid}, frame {frame}.')
                ep[kind].extend(values)
            if self.count * (len(self.names['state']) + len(self.names['action'])) > MAX_VALUES:
                raise ValueError('Use at most 20 million combined action and state values.')
            ep['n'] += 1

    def finish(self):
        if not self.parts:
            raise ValueError('No state and action observations found.')
        if self.spec is not None and set(self.parts) != set(self.spec):
            raise ValueError('Missing episodes or unexpected IDs in the recording index.')
        for names in self.names.values():
            if (not isinstance(names, list) or len(set(names)) != len(names) or
                    any(not isinstance(n, str) or not n.strip() or len(n) > 180 for n in names)):
                raise ValueError('Use unique numeric channel names, one per dimension.')
        sequences = [np.diff(e['times']) for e in self.parts.values() if len(e['times']) > 1]
        if self.fps is None:
            if sequences:
                # Use an observed interval. Averaging the central two can
                # manufacture a cadence that hides a single dropped frame.
                intervals = np.concatenate(sequences)
                middle = (len(intervals)-1)//2
                interval = float(np.partition(intervals, middle)[middle])
                self.fps = 1 / interval if interval else 0
                if math.isfinite(self.fps) and round(self.fps) and abs(self.fps-round(self.fps)) < .001:
                    self.fps = float(round(self.fps))
                self.provenance += ' · Rate estimated from timestamps'
            else:
                self.fps = 30.
                self.provenance += ' · Assumed 30 Hz because cadence was unavailable'
        if not .1 <= self.fps <= 2000:
            raise ValueError('Expected a consistent frame rate of 0.1–2,000 Hz.')
        parts, groups, assigned = [], {}, set()
        for eid in self.spec if self.spec is not None else self.parts:
            ep = self.parts[eid]
            if self.spec is not None and ep['n'] != self.spec[eid]['length']:
                raise ValueError(f'Episode {eid} length does not match its index.')
            if ep['times']:
                ticks = np.asarray(ep['times']) * self.fps
                if self.spec is not None and np.any(np.abs(ticks - np.arange(ep['first'], ep['first']+ep['n'])) > .1):
                    raise ValueError(f'Episode {eid} has a timestamp gap or does not align with its frame clock.')
                if len(ticks)>1 and np.any(np.abs(np.diff(ticks)-1) > .5):
                    raise ValueError(f'Irregular timestamp or sampling gap in episode {eid}. Check FPS and frame order.')
            part = dict(id=eid, task=ep['task'], group=ep['group'], hold='')
            if ep['split']:
                part['split'] = ep['split']
                if groups.setdefault(ep['group'], ep['split']) != ep['split']:
                    raise ValueError('A source recording crosses the train/validation split.')
            assigned.add(ep['split'])
            for k in self.names:
                part[k] = np.asarray(ep[k], dtype=np.float32).reshape(ep['n'], -1)
            parts.append(part)
        if None in assigned and len(assigned)>1:
            raise ValueError('Complete every episode split assignment or omit the split column.')
        return dict(name=self.name, robot=self.robot, provenance=self.provenance, fps=self.fps,
                    states=self.names['state'], actions=self.names['action'], episodes=parts)


def mapped_csv(path: Path, columns: str):
    """Bind explicit roles in source order and keep original channel names on the policy."""
    keys={"e":"episode_index","f":"frame_index","g":"group","t":"timestamp","r":"fps","p":"split"}
    try:
        with path.open(encoding="utf-8-sig",newline="") as stream:
            rows=_csv(stream)
            first=next(rows)
            if len(first)!=len(columns) or any(columns.count(c)>1 for c in keys) or not all(c in columns for c in "esa"):
                raise ValueError("Column selection does not match the CSV header.")
            names=list(first)
            def channels(role):
                return [k for k,code in zip(names,columns) if code==role]
            state,action=channels("s"),channels("a")
            data=_Data("Selected channels","CSV · user-selected channels",states=state,actions=action)
            episode_ids={}
            def selected():
                from itertools import chain
                for row in chain([first],rows):
                    record={keys[code]:row[k] for k,code in zip(names,columns) if code in keys}
                    eid=_text(record["episode_index"],"episode ID")
                    record["episode_index"]=episode_ids.setdefault(eid,len(episode_ids))
                    record["state"]=[row[k] for k in state]
                    record["action"]=[row[k] for k in action]
                    yield record
            data.add(selected())
            result=data.finish()
            result["originalIds"]={str(v):k for k,v in episode_ids.items()}
            return result
    except (csv.Error,StopIteration,UnicodeError):
        raise ValueError("Expected UTF-8 CSV data with a header row.") from None


def _spec(records, key, length):
    result = {}
    for record in records:
        i = _index(record[key])
        n = _index(record[length], 'episode length')
        if not n or i in result:
            raise ValueError('Duplicate episode ID or empty recording in the index.')
        if len(result) >= MAX_EPISODES:
            raise ValueError('Use at most 10,000 episodes.')
        result[i] = {'length': n, 'first': 0}
        group = _group(record, i)
        if group != f'episode:{i}':
            result[i]['group'] = group
        if 'split' in record:
            result[i]['split'] = _partition(record['split'])
        if record.get('task'):
            result[i]['task'] = _text(record['task'], 'task')
        elif record.get('tasks'):
            tasks = record['tasks']
            if not isinstance(tasks, list) or len(tasks) != 1:
                raise ValueError('Use one task per episode.')
            result[i]['task'] = _text(tasks[0], 'task')
    if len(result) > MAX_EPISODES or sum(v['length'] for v in result.values()) > MAX_ROWS:
        raise ValueError('Select at most 10,000 episodes and 500,000 samples.')
    return result


def _raw(root, provenance):
    meta = root/'meta'
    info = _manifest(meta/'info.json', 2*MIB)
    version = info['codebase_version']
    if version not in ('v2.1', 'v3.0'):
        raise ValueError('Expected LeRobot v2.1 or v3.0.')
    total = _index(info['total_episodes'], 'episode count')
    count = _index(info['total_frames'], 'frame count')
    if not 0 < total <= MAX_EPISODES or not total <= count <= MAX_ROWS:
        raise ValueError('Select up to 10,000 complete episodes and 500,000 rows.')
    features = info['features']

    def names(key):
        feature = features[key]
        width, = feature['shape']
        if not 1 <= _index(width, 'vector width') <= MAX_AXES:
            raise ValueError('Use vector features with 1–128 channels.')
        labels = feature.get('names')
        if not isinstance(labels, list):
            return [key+'.'+str(i) for i in range(width)]
        if len(labels) != width:
            raise ValueError('Feature names do not match the declared vector dimensions.')
        return labels

    if version == 'v2.1':
        index = _rows(meta/'episodes.jsonl')
    else:
        cols = {'episode_index', 'length', 'tasks', 'source', 'recording_id', 'recording', 'group', 'split'}
        index = (row for path in sorted((meta/'episodes').glob('*/*.parquet'))
                 for row in _parquet(path, cols, MAX_EPISODES))
    spec = _spec(index, 'episode_index', 'length')
    if len(spec) != total or sum(e['length'] for e in spec.values()) != count:
        raise ValueError('LeRobot counts differ from the episode index. Include all shards and metadata.')
    spec = dict(sorted(spec.items()))
    tags = meta/'segment_tags.json'
    if tags.is_file():
        seen = set()
        for record in _manifest(tags, 8*MIB):
            i = _index(record['episode_index'])
            if i not in spec or i in seen:
                raise ValueError('Segment tags have duplicate or missing episode references.')
            seen.add(i)
            if record.get('source'):
                group = _group(record, i)
                if spec[i].get('group', group) != group:
                    raise ValueError('Segment tags conflict with source recording IDs.')
                spec[i]['group'] = group
    # LeRobot commonly marks the entire collection as "train". Only keep a
    # preexisting evaluation partition when the exporter actually defines one.
    splits = info.get('splits') or {}
    if splits and not set(splits) <= {'train', 'validation', 'val'}:
        raise ValueError('Only train and validation partitions are supported. Preserve other holdouts separately.')
    if set(splits) == {'train'} and splits['train'] != f'0:{total}':
        raise ValueError('The train-only range must cover the entire recording index.')
    if 'validation' in splits or 'val' in splits:
        members = {}
        for name, interval in splits.items():
            part = _partition(name)
            match = re.fullmatch(r'([0-9]+):([0-9]+)', interval)
            if not match:
                raise ValueError('Expected start:end LeRobot split ranges.')
            start, end = (int(i) for i in match.groups())
            if not 0 <= start <= end <= total:
                raise ValueError('LeRobot split range exceeds the episode index.')
            for i in range(start, end):
                if i in members:
                    raise ValueError('LeRobot splits overlap.')
                members[i] = part
        if set(members) != set(spec):
            raise ValueError('LeRobot partition does not cover all episodes.')
        for i in spec:
            if spec[i].get('split', members[i]) != members[i]:
                raise ValueError('LeRobot metadata contains conflicting split assignments.')
            spec[i]['split'] = members[i]
    tasks = {}
    if (meta/'tasks.jsonl').exists():
        dictionary = _rows(meta/'tasks.jsonl')
    elif (meta/'tasks.parquet').exists():
        dictionary = _parquet(meta/'tasks.parquet', {'task_index','task','__index_level_0__'}, MAX_EPISODES)
    else:
        dictionary = ()
    for entry in dictionary:
        number = _index(entry['task_index'], 'task index')
        if number in tasks:
            raise ValueError('Duplicate task index.')
        tasks[number] = _text(entry.get('task') or entry.get('__index_level_0__'), 'task')
    robot = _text(info.get('robot_type') or 'Robot', 'robot type')
    name = provenance.split('@')[0][3:] if provenance.startswith('hf:') else robot+' · LeRobot '+version
    data = _Data(name, provenance, fps=info['fps'], robot=robot, spec=spec, tasks=tasks,
                 states=names('observation.state'), actions=names('action'))
    for path in sorted((root/'data').glob('*/*.parquet')):
        data.add(_parquet(path))
    return data.finish()


def _split(path):
    m = _manifest(path)
    if m['version'] != 'kinetic.split.v1':
        raise ValueError('Expected a Kinetic split manifest.')
    keep, ids = [], set()
    for row in m['items']:
        index = _index(row['episode'])
        if index in ids:
            raise ValueError('Repeated Kinetic split episode ID.')
        ids.add(index)
        if row['split'] == 'omit':
            if row.get('rows', 0):
                raise ValueError('An omitted episode cannot have retained samples.')
            continue
        if row.get('status') == 'hold' or row.get('decision') in ('exclude','flag') or row.get('blockedBy'):
            raise ValueError('A Kinetic split includes a withheld episode.')
        keep.append(row)
    spec = _spec(keep, 'episode', 'rows')
    for row in keep:
        entry = spec[row['episode']]
        entry['first'] = _index(row['first'], 'first frame')
        entry['split'] = _partition(row['split'])
        if _index(row['endExclusive'], 'end frame') != entry['first'] + entry['length']:
            raise ValueError('Kinetic split interval and row count disagree.')
    if sum(e['length'] for e in spec.values()) != _index(m['rows'], 'split length'):
        raise ValueError('Kinetic split row count mismatch.')
    data = _Data('Kinetic split', 'Kinetic split · Original source telemetry'+(' · Draft' if m.get('draft') else ''),
                 robot=m.get('robot', ''), fps=m['fps'], actions=m['actions'], states=m['states'], spec=spec)
    for split in ('train','validation'):
        expected = sum(e['split']==split for e in spec.values())
        if m.get(split, expected) != expected:
            raise ValueError('Kinetic partition count differs from manifest.')
        table = path.parent/(split+'.csv')
        if expected or table.exists():
            data.add(_rows(table), split)
    return data.finish()


def _field(path: Path, staging: Path, *, example=None, prepare=False):
    raw = _manifest(path, 15*MIB)
    if raw['version'] != 'kinetic.field.v1':
        raise ValueError('Expected a Kinetic field manifest.')
    spec = _spec(raw['episodes'], 'id', 'frames')
    if sum(v['length'] for v in spec.values()) != _index(raw['frames'], 'frame count'):
        raise ValueError('The prepared field frame count differs from its episode list.')
    data = _Data(raw['name'], 'Local Kinetic field export', robot=raw['robot'], fps=raw['fps'],
                 actions=raw['actions'], states=raw['states'], spec=spec)
    data.add(_csv(io.StringIO(raw['csv'], newline='')))
    result = data.finish()
    if example:
        saved = _manifest(ROOT/'src'/'mined.json')
        source = next(s for s in saved['sources'] if s['key'] == example)
        with path.open('rb') as stream:
            checksum = hashlib.file_digest(stream, 'sha256').hexdigest()
        if (source['sha256'] != checksum or source['repo'] != raw['repo'] or
                source['revision'] != raw['revision']):
            raise ValueError('The bundled labels do not match their original recording manifest.')
        labels = saved['labels'][example]
        if [label['episode'] for label in labels] != list(spec):
            raise ValueError('The bundled labels do not match the episode IDs.')
        for episode, label in zip(result['episodes'], labels, strict=True):
            proposal = label['proposed']
            if label['flags']:
                episode['hold'] = ' · '.join(label['flags'])
            elif (proposal['kind']=='inspect' or not proposal['instruction'].strip()
                  or (label.get('check') or {}).get('choice') != 'supported' or not label['events']):
                episode['hold'] = 'No supported instruction'
        result.update(example=example, labels=labels,
                      provenance=f"{source['repo']}@{source['revision']} · {raw['license']} · Saved Kinetic review")
    clips = {}
    for e in raw['episodes']:
        for clip in e.get('cameras', []):
            name = clip['file']
            if (not re.fullmatch(r'field-[a-z0-9-]+-[0-9]+-[0-9]+\.mp4', name)
                    or name in clips or not re.fullmatch('[a-f0-9]{64}', clip['sha256'])):
                raise ValueError('Invalid or repeated prepared camera reference.')
            clips[name] = clip['sha256']
    if not clips or not all((path.parent/name).is_file() for name in clips):
        if prepare and not example:
            raise ValueError('Include all referenced camera clips for live labeling.')
        return result
    dest = staging/'prepared'
    dest.mkdir(mode=0o700)
    shutil.copyfile(path, dest/path.name)
    for name, expected in clips.items():
        clip = path.parent/name
        if clip.is_symlink() or not 0 < clip.stat().st_size <= 64*MIB:
            raise ValueError('Expected regular prepared clips of at most 64 MiB each.')
        shutil.copyfile(clip, dest/name)
        with (dest/name).open('rb') as stream:
            if hashlib.file_digest(stream,'sha256').hexdigest() != expected:
                raise ValueError('Prepared camera checksum mismatch.')
    result['prepared'] = dest
    return result


def _prepare(root: Path, staging: Path, data: dict, progress: Progress):
    if len(data['episodes']) > 500 or sum(len(e['action']) for e in data['episodes']) > 25_000:
        raise ValueError('Live camera preparation supports up to 500 episodes and 25,000 rows.')
    converter = ROOT/'scripts/robotics/field.py'
    if not converter.is_file():
        converter = ROOT/'studio/field.py'
    if not converter.is_file() or any(not shutil.which(k) for k in ('ffmpeg','ffprobe')):
        raise ValueError('Live preparation needs the bundled field converter, FFmpeg and FFprobe.')
    dest = staging/'prepared'
    args = [sys.executable, '-I', '-B', str(converter), str(root), str(dest), '--local', '--station']
    features = _manifest(root/'meta/info.json', 2*MIB)['features']
    roles = [k.split('.')[-1] for k,v in features.items() if v.get('dtype')=='video'
             and any(p.is_file() for p in (root/'videos').rglob('*.mp4') if k in p.parts)]
    if not roles:
        raise ValueError('Include original camera MP4s in the LeRobot videos directory for live labeling.')
    for role in roles:
        args += ['--camera', role]
    progress('Verifying original camera clocks and preparing aligned video clips')
    try:
        # Remain in the parent worker's process group so cancellation also
        # reaps decoder subprocesses. No job credentials enter this process.
        result = subprocess.run(args, cwd=ROOT, env={'PATH': os.environ.get('PATH', os.defpath)},
                                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL, timeout=600)
    except subprocess.TimeoutExpired:
        raise ValueError('Camera preparation timed out. Use a smaller recording batch.') from None
    if result.returncode:
        raise ValueError('Camera preparation failed. Include complete compatible LeRobot footage and metadata.')
    pack = _manifest(dest/'field-arm.json', 15*MIB)
    if (pack['fps'] != data['fps'] or pack['actions'] != data['actions'] or pack['states'] != data['states']
            or [(e['id'],e['task'],e['frames']) for e in pack['episodes']] !=
               [(e['id'],e['task'],len(e['state'])) for e in data['episodes']]):
        raise ValueError('Prepared cameras and telemetry no longer match.')
    data['prepared'] = dest


def _read(root, staging, progress, *, prepare, provenance):
    files = _files(root)
    fields = [p for p in files if FIELD.fullmatch(p.name)]
    raw = [p.parent.parent for p in files if p.name == 'info.json' and p.parent.name == 'meta']
    splits = [p for p in files if p.name == 'manifest.json']
    if len(fields)+len(raw)+len(splits) > 1:
        raise ValueError('Submit one field folder, Kinetic split or LeRobot source per job.')
    if raw:
        progress('Checking LeRobot episode boundaries, channel names and recording groups')
        data = _raw(raw[0], provenance)
        if prepare:
            _prepare(raw[0], staging, data, progress)
        return data
    if fields:
        progress('Checking prepared field rows and original camera checksums')
        return _field(fields[0], staging, prepare=prepare)
    if splits:
        progress('Checking Kinetic split membership and retained frame intervals')
        return _split(splits[0])
    tables = [path for path in files if path.suffix.lower() in TABLES]
    if not tables:
        raise ValueError('Expected CSV, JSONL, Parquet, a Kinetic split, or LeRobot with meta/info.json.')
    progress(f'Validating {len(tables)} numeric telemetry file(s)')
    data = _Data(root.stem if root.is_file() else 'Robot trajectories', provenance)
    partitioned = {'train','validation'} <= {table.stem for table in tables}
    for i, table in enumerate(tables):
        split = table.stem if partitioned and table.stem in ('train','validation') else None
        data.add(_rows(table), split, fallback=i)
    return data.finish()


def ingest(source: Path | str, work: Path, progress: Progress, *, prepare: bool=False) -> dict:
    """Read one local or pinned public dataset. Keep only validated prepared media under work."""
    work = Path(work)
    work.mkdir(mode=0o700, parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix='ingest-', dir=work)).resolve()
    retained = False
    try:
        if isinstance(source,str) and source.startswith('example:'):
            key = source[8:]
            if key not in ('ur5','so101','d1v1'):
                raise ValueError('Unknown bundled recording.')
            progress('Matching saved recording evidence to the bundled field manifest')
            assets = ROOT/'public/assets'
            if not assets.is_dir():
                assets = ROOT/'.runtime/public-build/site/assets'
            result = _field(assets/('field-'+key+'.json'), staging, example=key)
        else:
            remote = isinstance(source,str) and source.startswith('hf:')
            provenance = 'Local telemetry'
            if remote:
                if prepare:
                    raise ValueError('Public imports fetch telemetry only. Upload a local camera ZIP for live labeling.')
                root = staging/'input'
                root.mkdir(mode=0o700)
                provenance = _fetch_hf(source, root, progress)
            else:
                if not isinstance(source, Path):
                    raise ValueError('Use a local Path, hf:owner/dataset or example:ur5, so101 or d1v1.')
                root = source.absolute()
                if root.is_file() and root.suffix.lower()=='.zip':
                    progress('Checking archive paths, sizes and recording files')
                    if root.is_symlink():
                        raise ValueError('Choose a regular ZIP file.')
                    compressed, root = root, staging/'input'
                    root.mkdir(mode=0o700)
                    _expand(compressed, root, prepare)
            result = _read(root, staging, progress, prepare=prepare, provenance=provenance)
        progress(f"Validated {len(result['episodes'])} episodes and {sum(len(e['state']) for e in result['episodes']):,} samples")
        retained = 'prepared' in result
        return result
    except (OSError, KeyError, TypeError, AttributeError, StopIteration, UnicodeError, csv.Error,
            zipfile.BadZipFile, zipfile.LargeZipFile, zlib.error, NotImplementedError, OverflowError, pa.ArrowException):
        raise ValueError('Incomplete or malformed recording. Check the archive, metadata and telemetry columns.') from None
    finally:
        if retained:
            shutil.rmtree(staging/'input', ignore_errors=True)
        else:
            shutil.rmtree(staging, ignore_errors=True)
