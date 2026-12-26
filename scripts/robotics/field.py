"""Make an offline Kinetic dataset from a local LeRobot v2.1 or v3.0 snapshot.
Requires PyArrow and NumPy. Conversion also uses ffmpeg and ffprobe. No remote or repository code is run.
"""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from collections import Counter
from threading import Event, Lock
import argparse, csv, hashlib, io, json, math, re, struct, subprocess, sys, tempfile
try:
    import numpy as np
    import pyarrow.parquet as pq
except ImportError as error:
    raise SystemExit("Install NumPy and PyArrow 20 in your Python 3.12 environment before running field.py.") from error


class StationOutputLimit(ValueError):
    pass


def checked_video(path, fps):
    """Hash decoded source pixels (not thumbnails or proxies) in presentation order."""
    command = ['ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-threads', '2',
               '-protocol_whitelist', 'file', '-f', 'mov', '-i', path, '-map', '0:v:0', '-fps_mode', 'passthrough',
               '-f', 'framehash', '-hash', 'sha256', '-']
    raw = subprocess.run(command, capture_output=True, text=True, check=True).stdout
    clock = re.search(r'^#tb 0: (\d+)/(\d+)$', raw, re.M)
    if not clock or int(clock[1]) == 0 or abs(int(clock[2])/int(clock[1])-fps) > .0001:
        raise ValueError('Source frame rate disagrees with telemetry: ' + str(path))
    frames = [x.split(',') for x in raw.splitlines() if x and not x.startswith('#')]
    if not frames or not all(int(x[2]) == n for n, x in enumerate(frames)):
        raise ValueError('Nonuniform video time base in ' + str(path))
    return [x[-1].strip() for x in frames]


def preview(path, target, first, count, fps):
    # Seek just inside the previous frame interval to avoid rounding to the next frame.
    start = max(0, first - 0.25) / fps
    subprocess.run(['ffmpeg', '-nostdin', '-y', '-v', 'error', '-xerror', '-threads', '2',
                    '-ss', str(start), '-protocol_whitelist', 'file', '-f', 'mov',
                    '-i', path, '-map', '0:v:0', '-an', '-sn', '-dn',
                    '-frames:v', str(count), '-vf', 'scale=min(640\\,iw):-2:flags=lanczos,setpts=PTS-STARTPTS',
                    '-fps_mode', 'passthrough', '-map_metadata', '-1', '-c:v', 'libx264',
                    '-threads', '2', '-preset', 'veryfast', '-crf', '25', '-pix_fmt', 'yuv420p',
                    '-g', '15', '-movflags', '+faststart', target], check=True)
    verify = subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v:0',
                                      '-show_entries', 'stream=nb_frames,avg_frame_rate,start_time',
                                      '-of', 'json', target])
    stream = json.loads(verify)['streams'][0]
    a, b = map(int, stream['avg_frame_rate'].split('/'))
    if int(stream['nb_frames']) != count or abs(a/b - fps) > .0001 or float(stream['start_time']) != 0:
        raise ValueError('Video proxy and telemetry do not align: ' + str(target))
    return hashlib.sha256(target.read_bytes()).hexdigest()


def integer(n, label, minimum=0, maximum=2147483647):
    if type(n) is not int or not minimum <= n <= maximum:
        raise ValueError(f'Expected {label} between {minimum} and {maximum}')
    return n


def local(root, path):
    if not path.resolve().is_relative_to(root):
        raise ValueError(f'File points outside the snapshot: {path.relative_to(root)}')
    return path


def records(root, pattern, limit, columns, label):
    result = []
    for path in sorted(root.glob(pattern)):
        with pq.ParquetFile(local(root, path)) as table:
            if table.metadata.num_rows > limit - len(result):
                raise ValueError(f'Extra {label} in {pattern}. Check for duplicate or stale files.')
            missing = set(columns) - set(table.schema_arrow.names)
            if missing:
                raise ValueError(f'Expected {", ".join(sorted(missing))} in {path.relative_to(root)}')
            result.extend(table.read(columns=columns).to_pylist())
    if len(result) != limit:
        raise ValueError(f'Found {len(result)} of {limit} {label}. Check {pattern}.')
    return result


def read_index(root, version, total, keys):
    if version == 'v3.0':
        columns = ['episode_index', 'length', 'tasks'] + [
            f'videos/{key}/{field}' for key in keys
            for field in ('chunk_index', 'file_index', 'from_timestamp', 'to_timestamp')]
        entries = records(root, 'meta/episodes/*/*.parquet', total, columns, 'episodes')
    else:
        path = local(root, root/'meta/episodes.jsonl')
        if path.stat().st_size > 8 * 1024**2:
            raise ValueError('The episode index exceeds 8 MiB.')
        entries = [json.loads(line) for line in path.read_text(encoding='utf-8').splitlines() if line.strip()]
    ids = {integer(e['episode_index'], 'episode ID') for e in entries}
    if len(entries) != total or len(ids) != total:
        raise ValueError(f'Expected {total} distinct episode IDs in the index.')
    return sorted(entries, key=lambda e: e['episode_index'])


def video_source(info, e, key, fps):
    i = e['episode_index']
    if info['codebase_version'] == 'v2.1':
        chunk = i // integer(info.get('chunks_size', 1000), 'chunk size', 1)
        return f'videos/chunk-{chunk:03d}/{key}/episode_{i:06d}.mp4', 0
    prefix = 'videos/'+key+'/'
    chunk = integer(e[prefix+'chunk_index'], 'video chunk')
    num = integer(e[prefix+'file_index'], 'video file')
    def frame(field):
        pos = e[prefix+field]*fps
        if not math.isfinite(pos) or pos < 0 or abs(pos-round(pos)) > .1:
            raise ValueError(f'Invalid {field} for {key} in episode {i}')
        return integer(round(pos), 'camera offset')
    first = frame('from_timestamp')
    if frame('to_timestamp') != first + e['length']:
        raise ValueError(f'Metadata frame span mismatch for {key} in episode {i}')
    return f'videos/{key}/chunk-{chunk:03d}/file-{num:03d}.mp4', first


def validate_export(args, root):
    if not args.output or not args.slug or not args.name or not args.name.strip():
        raise ValueError('Supply a new output folder, --slug and --name or choose --local or --inspect.')
    if not re.fullmatch(r'[a-z0-9-]{1,30}', args.slug):
        raise ValueError('Use a short lowercase slug')
    if not args.local:
        if not args.license or not args.license.strip():
            raise ValueError('Supply the dataset --license, or choose --local for unpublished recordings.')
        if not re.fullmatch(r'[\w.-]+/[\w.-]+', args.repo or '', re.ASCII) or set(args.repo.split('/')) & {'.', '..'}:
            raise ValueError('Supply --repo OWNER/DATASET')
        if not re.fullmatch(r'[a-f0-9]{40}', args.revision or ''):
            raise ValueError('Supply the complete lowercase 40-character commit hash for --revision')
    if args.output.exists() or args.output.is_symlink() or args.output.resolve().is_relative_to(root):
        raise ValueError('Choose a new output folder outside the snapshot. Existing files will not be replaced.')


def plan(args):
    root = args.snapshot.resolve(strict=True)
    if not args.inspect:
        validate_export(args, root)
    def load(rel):
        path = local(root, root/rel)
        if path.stat().st_size > 2 * 1024**2:
            raise ValueError(f'{rel} exceeds 2 MiB')
        return json.loads(path.read_text(encoding='utf-8'))
    info = load('meta/info.json')
    version = info['codebase_version']
    if version not in ('v2.1', 'v3.0'):
        raise ValueError('Expected LeRobot v2.1 or v3.0')
    fps = float(info['fps'])
    total = integer(info['total_episodes'], 'episode count', 1, 500)
    frames = integer(info['total_frames'], 'row count', total, 25000)
    if not 1 <= fps <= 120 or not isinstance(info['robot_type'], str) or not info['robot_type'].strip():
        raise ValueError('Expected a robot type and 1–120 FPS')
    specs = info['features']
    keys = [name for name, spec in specs.items() if spec.get('dtype') == 'video']
    if not 1 <= len(keys) <= 6 or any(not re.fullmatch(r'[\w-]+(?:\.[\w-]+)*', k, re.ASCII) or len(k)>180 for k in keys):
        raise ValueError('Expected one to six named camera channels')
    roles = [key.split('.')[-1] for key in keys]
    if len(set(r.lower() for r in roles)) != len(roles):
        raise ValueError('Ambiguous camera roles. Each video feature needs a unique final name.')
    chosen = args.camera or roles
    if len(chosen) != len(set(chosen)) or set(chosen) - set(roles):
        raise ValueError('Use --camera once per selected view. Available views: ' + ', '.join(roles))
    # Preserve feature order even if the switches were supplied in a different order.
    selected = [role for role in roles if role in chosen]
    def labels(key):
        shape = specs[key]['shape']
        if len(shape) != 1:
            raise ValueError('Expected a vector for ' + key)
        width = integer(shape[0], key+' width', 1, 64)
        names = specs[key].get('names')
        if not isinstance(names, list):
            return [key+'.'+str(n) for n in range(width)]
        if len(names) != width or any(not isinstance(x, str) or not x.strip() or len(x)>180 for x in names):
            raise ValueError('Check channel names and width for ' + key)
        return names
    actions, states = labels('action'), labels('observation.state')
    indexes = read_index(root, version, total, keys)
    tags = {}
    if local(root, root/'meta/segment_tags.json').is_file():
        for tag in load('meta/segment_tags.json'):
            i = integer(tag['episode_index'], 'segment ID')
            if i in tags or any(tag.get(k) is not None and
                                (not isinstance(tag[k], str) or not tag[k].strip() or tag[k].strip()!=tag[k])
                                for k in ('source','part')):
                raise ValueError(f'Invalid or duplicate segment tag for episode {i}')
            tags[i] = tag
        if set(tags) - {e['episode_index'] for e in indexes}:
            raise ValueError('Segment tags refer to unknown episodes')
    cols = ['episode_index', 'frame_index', 'timestamp', 'task_index', 'action', 'observation.state']
    rows = {}
    for x in records(root, 'data/*/*.parquet', frames, cols, 'telemetry rows'):
        rows.setdefault(integer(x['episode_index'], 'sample episode ID'), []).append(x)
    if set(rows) != {e['episode_index'] for e in indexes}:
        raise ValueError('Telemetry episode IDs differ from the index.')
    out = io.StringIO()
    writer = csv.writer(out, lineterminator='\n')
    writer.writerow(cols[:4]+['action.'+str(i) for i in range(len(actions))]+['observation.state.'+str(i) for i in range(len(states))])
    jobs, episodes = [], []
    # Each source file can carry many disjoint episode spans in v3.
    coverage = {role:{} for role in roles}
    for e in indexes:
        i, count = e['episode_index'], integer(e['length'], 'episode length', 1, frames)
        if len(rows[i]) != count:
            raise ValueError(f'Length mismatch in episode {i}')
        if (not isinstance(e['tasks'], list) or len(e['tasks']) != 1 or
                not isinstance(e['tasks'][0], str) or not e['tasks'][0].strip() or
                len({integer(row['task_index'], 'task ID') for row in rows[i]}) != 1):
            raise ValueError(f'Expected one task per episode. Check episode {i}.')
        for n, row in enumerate(rows[i]):
            time = np.float32(row['timestamp'])
            if integer(row['frame_index'], 'frame') != n or not math.isfinite(time) or abs(float(time)*fps-n) > .1:
                raise ValueError(f'Cannot establish camera alignment in episode {i}, row {n}. Use raw audit instead.')
            action = np.asarray(row['action'], dtype='float32')
            state = np.asarray(row['observation.state'], dtype='float32')
            if (action.shape!=(len(actions),) or state.shape!=(len(states),) or
                    not np.isfinite(action).all() or not np.isfinite(state).all()):
                raise ValueError(f'Invalid action or state vector in episode {i}, row {n}')
            writer.writerow([i,n,time,integer(row['task_index'], 'task ID'),*action,*state])
        tag = tags.get(i, {})
        episode = dict(id=i, frames=count, task=e['tasks'][0], cameras=[], source=tag.get('source'), part=tag.get('part'))
        for role, key in zip(roles, keys):
            original, first = video_source(info, e, key, fps)
            file = local(root, root/original)
            coverage[role].setdefault(file, []).append((first, first+count, i))
            if role in selected:
                target = f'field-{args.slug}-{i}-{selected.index(role)}.mp4'
                entry = dict(file=target, first=first, original=original, repeats=[])
                episode['cameras'].append(entry)
                jobs.append((file, first, count, entry))
        episodes.append(episode)
    cameras = []
    for role, files in coverage.items():
        missing, affected, size = [], 0, 0
        for file, spans in files.items():
            spans.sort()
            if any(a[1] > b[0] for a,b in zip(spans, spans[1:])):
                raise ValueError(f'Overlapping episode spans in {file.relative_to(root)}')
            if not file.is_file() or not file.stat().st_size:
                missing.append(file.relative_to(root).as_posix())
                affected += len(spans)
            else:
                size += file.stat().st_size
        cameras.append(dict(role=role, selected=role in selected, files=len(files),
                            bytes=size, missing=missing, missingEpisodes=affected))
    if out.tell() > 8 * 1024**2:
        raise ValueError('Telemetry CSV exceeds 8 MiB. Use a smaller snapshot.')
    body = dict(version='kinetic.field.v1', name=args.name, repo=args.repo, revision=args.revision,
                license=args.license, robot=info['robot_type'], format=version, fps=fps, frames=frames,
                actions=actions, states=states, episodes=episodes, cameras=selected, csv=out.getvalue())
    groups = Counter(e['source'] for e in episodes if e['source'])
    report = dict(version='kinetic.snapshot.v1', format=version, robot=body['robot'], fps=fps,
                  episodes=total, frames=frames, actions=len(actions), states=len(states),
                  sourceGroups=len(groups), linkedGroups=sum(v>1 for v in groups.values()),
                  cameras=cameras, previews=len(jobs), csvBytes=out.tell(),
                  ready=not any(c['selected'] and c['missing'] for c in cameras))
    return report, body, jobs


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False)


def fingerprint(text):
    return hashlib.sha256(text.encode('utf-8')).hexdigest()


def file_digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def layout(body):
    # Positional schema shared with localSource.ts. Preserve the precise binary64 frame rate.
    return [body['format'], body['robot'], struct.pack('>d', body['fps']).hex(), body['frames'],
            body['actions'], body['states'], body['cameras'],
            [[e['id'], e['frames'], e['task'], e['source'], e['part'],
              [[c['original'], c['first']] for c in e['cameras']]] for e in body['episodes']]]


def prepared_clips(body):
    return fingerprint(compact([[c['file'], c['sha256'], c['repeats']]
                                for e in body['episodes'] for c in e['cameras']]))


def receipt(root, body, jobs):
    """Commit to the consumed files without copying directory names or arbitrary paths."""
    root = root.resolve(strict=True)
    meta = [root/'meta/info.json']
    if body['format'] == 'v2.1':
        meta.append(root/'meta/episodes.jsonl')
    else:
        meta.extend(sorted(root.glob('meta/episodes/*/*.parquet')))
    if (root/'meta/segment_tags.json').is_file():
        meta.append(root/'meta/segment_tags.json')
    sources = [('metadata', meta), ('telemetry', sorted(root.glob('data/*/*.parquet'))),
               ('video', list(dict.fromkeys(j[0] for j in jobs)))]
    files = []
    for kind, paths in sources:
        if not paths or len(paths) + len(files) > 4096:
            raise ValueError('Expected at most 4096 source files including metadata')
        for path in paths:
            if not local(root, path).is_file():
                raise ValueError(f'Missing {kind} input')
            size = integer(path.stat().st_size, 'input bytes', 1, 2**53-1)
            files.append([kind, size, file_digest(path)])
    record = dict(version='kinetic.local.v1', inputs=files, csvSha256=fingerprint(body['csv']),
                  layoutSha256=fingerprint(compact(layout(body))))
    identity = fingerprint(compact([record['version'], files, record['csvSha256'], record['layoutSha256']]))
    return record, identity


def verify_local(args):
    folder = args.verify.resolve(strict=True)
    manifests = list(folder.glob('field-*.json'))
    if len(manifests)!=1 or manifests[0].is_symlink() or not manifests[0].is_file() or manifests[0].stat().st_size>15*1024**2:
        raise ValueError('Select one prepared folder with a field manifest up to 15 MiB')
    manifest = manifests[0]
    match = re.fullmatch(r'field-([a-z0-9-]{1,30})\.json', manifest.name)
    raw = manifest.read_bytes()
    saved = json.loads(raw)
    if (not match or saved.get('repo')!='local' or saved.get('license')!='NOASSERTION' or
            saved.get('version')!='kinetic.field.v1' or not isinstance(saved.get('local'), dict) or
            not isinstance(saved.get('cameras'), list) or not saved['cameras']):
        raise ValueError('Expected a prepared local snapshot. Use --local during conversion.')
    args.slug, args.camera = match[1], saved['cameras']
    args.inspect, args.local = True, True
    report, fresh, jobs = plan(args)
    if not report['ready']:
        raise ValueError(describe(report))
    record, identity = receipt(args.snapshot.resolve(), fresh, jobs)
    if (identity!=saved['revision'] or record!={k:v for k,v in saved['local'].items() if k!='clipsSha256'}
            or fresh['csv']!=saved['csv'] or layout(fresh)!=layout(saved)):
        raise ValueError('Original inputs, selected views or prepared sample data differ from this local snapshot.')
    if prepared_clips(saved)!=saved['local'].get('clipsSha256'):
        raise ValueError('Prepared clip records changed.')
    # Derive names from the validated source index and slug, never from embedded paths.
    clips = [c for e in saved['episodes'] for c in e['cameras']]
    for clip, job in zip(clips, jobs, strict=True):
        name = job[3]['file']
        path = folder/name
        if (clip['file']!=name or path.is_symlink() or not path.is_file() or path.stat().st_size>64*1024**2
                or file_digest(path)!=clip['sha256']):
            raise ValueError('Missing or changed prepared clip: ' + name)
    result = dict(version='kinetic.local-check.v1', verified=True, revision=identity,
                  fieldSha256=hashlib.sha256(raw).hexdigest(), inputs=len(record['inputs']),
                  clips=len(clips), frames=fresh['frames'])
    if args.json:
        print(json.dumps(result))
    else:
        print('Verified {inputs} original files, {frames:,} samples and {clips} prepared clips.'.format(**result))
        print('Local source SHA-256', identity)
        print('Field manifest SHA-256', result['fieldSha256'])
    return 0


def describe(report):
    lines = ["{robot} · LeRobot {format} · {fps:g} Hz · {episodes} episodes · {frames:,} rows".format(**report),
             "{actions} actions · {states} states · {sourceGroups} source groups ({linkedGroups} linked)".format(**report)]
    for c in report['cameras']:
        count = c['files'] - len(c['missing'])
        mark = 'selected' if c['selected'] else 'excluded'
        lines.append(f"  {c['role']} ({mark}) · {count}/{c['files']} files · {c['bytes']/1024**2:.1f} MiB")
        if c['missing']:
            lines.append(f"    {c['missingEpisodes']} episodes missing footage. First missing or empty file: {c['missing'][0]}")
    if 'revision' in report:
        lines.append(f"Local source SHA-256 {report['revision']} · {report['inputFiles']} files")
    if report['ready']:
        lines.append(f"Planned {report['previews']} clips. Decoding and video timing checks run during conversion.")
    else:
        usable = ' '.join('--camera='+c['role'] for c in report['cameras'] if not c['missing'])
        lines.append('Restore missing videos before conversion.' + (' To keep only complete views, specify '+usable if usable else ''))
    return '\n'.join(lines)


def encode(folder, body, jobs, station=False):
    sources = list(dict.fromkeys(j[0] for j in jobs))
    fps = body['fps']
    stop, lock, used = Event(), Lock(), 0
    if station:
        print('check', 0, len(sources), flush=True)
    else:
        print(f'Checking {len(sources)} video files', flush=True)
    with ThreadPoolExecutor(3) as pool:
        hashes = {}
        def check(path):
            if not stop.is_set():
                return checked_video(path, fps)
        try:
            for path, pixels in zip(sources, pool.map(check, sources)):
                hashes[path] = pixels
                if station:
                    print('check', len(hashes), len(sources), flush=True)
        except Exception:
            stop.set()
            raise
        def make(job):
            nonlocal used
            if stop.is_set():
                return
            path, first, count, entry = job
            frames = hashes[path][first:first+count]
            if len(frames) != count:
                raise ValueError('Truncated source ' + str(path))
            entry['repeats'] = [i for i in range(1,count) if frames[i] == frames[i-1]]
            target = folder / entry['file']
            entry['sha256'] = preview(path, target, first, count, fps)
            if target.stat().st_size > 64 * 1024**2:
                raise ValueError('A camera clip exceeds 64 MiB.')
            if station:
                with lock:
                    used += target.stat().st_size
                    if used > 256 * 1024**2:
                        stop.set()
                        raise StationOutputLimit('Prepared files exceed 256 MiB.')
        if station:
            print('encode', 0, len(jobs), flush=True)
        else:
            print(f'Encoding {len(jobs)} aligned previews', flush=True)
        try:
            for n, _ in enumerate(pool.map(make, jobs), 1):
                if station:
                    print('encode', n, len(jobs), flush=True)
        finally:
            stop.set()


def run(args):
    if args.verify:
        return verify_local(args)
    report, body, jobs = plan(args)
    if args.local and report['ready']:
        record, identity = receipt(args.snapshot.resolve(), body, jobs)
        body.update(repo='local', license='NOASSERTION', revision=identity, local=record)
        report.update(revision=identity, inputFiles=len(record['inputs']))
    if args.inspect:
        print(json.dumps(report) if args.json else describe(report))
        return 0 if report['ready'] else 2
    if not report['ready']:
        if args.station:
            return 4
        print(describe(report), file=sys.stderr)
        return 2
    if not args.station:
        print(describe(report), flush=True)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    manifest = f'field-{args.slug}.json'
    with tempfile.TemporaryDirectory(dir=args.output.parent, prefix='.kinetic-') as temp:
        folder = Path(temp)
        if args.station:
            encode(folder, body, jobs, station=True)
            print('verify 0 1', flush=True)
        else:
            encode(folder, body, jobs)
        if args.local:
            # Re-read the index, samples and source hashes before committing the result.
            _, fresh, current = plan(args)
            if receipt(args.snapshot.resolve(), fresh, current)!=(record, identity):
                raise ValueError('The original snapshot changed during conversion. Use a stable copy.')
            record['clipsSha256'] = prepared_clips(body)
        text = json.dumps(body, separators=(',',':'), allow_nan=False)
        if len(text) > 15 * 1024**2:
            raise ValueError('Field manifest exceeds 15 MiB.')
        (folder / manifest).write_text(text, encoding='utf-8')
        # Reserve the destination exclusively. Publish the manifest last, after the clips.
        if args.output.resolve().is_relative_to(args.snapshot.resolve()):
            raise ValueError('The output path now points inside the snapshot.')
        args.output.mkdir(mode=0o700)
        try:
            for _, _, _, entry in jobs:
                (folder / entry['file']).rename(args.output / entry['file'])
            (folder / manifest).rename(args.output / manifest)
        except OSError as exc:
            raise OSError('Could not finish the new output folder. Check disk space and retry in another folder.') from exc
    if not args.station:
        print(args.output / manifest, len(body['episodes']), body['frames'], 'repeats', sum(len(j[3]['repeats']) for j in jobs))
    return 0


def arguments(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('snapshot', type=Path)
    parser.add_argument('output', type=Path, nargs='?', help='New folder outside the snapshot')
    parser.add_argument('--inspect', action='store_true', help='Check rows, camera paths and spans without encoding or writing files')
    parser.add_argument('--local', action='store_true', help='Fingerprint an unpublished recording. No account or repository needed.')
    parser.add_argument('--verify', type=Path, metavar='PREPARED', help='Check a local folder against the original snapshot without encoding')
    parser.add_argument('--station', action='store_true', help=argparse.SUPPRESS)
    parser.add_argument('--json', action='store_true', help='Emit the inspection or verification as JSON')
    parser.add_argument('--camera', action='append', metavar='ROLE', help='Include this view. Repeat for more. Default: require every view.')
    for arg in ('slug','name','repo','revision','license'):
        parser.add_argument('--'+arg)
    args = parser.parse_args(argv)
    if args.station and (not args.local or args.inspect or not args.output):
        parser.error('Station progress requires local conversion')
    if args.verify and any(getattr(args, k) is not None for k in ('output','slug','camera','repo','revision','name','license')):
        parser.error('Use field.py SNAPSHOT --verify PREPARED [--json]')
    if args.verify and (args.inspect or args.local):
        parser.error('Use --verify separately from conversion and inspection')
    if args.local:
        if any(getattr(args, k) is not None for k in ('repo','revision','license')):
            parser.error('Choose either --local or a dataset repository, revision and license.')
        args.slug = args.slug or 'arm'
        args.name = args.name or 'Local recordings'
    if args.json and not (args.inspect or args.verify):
        parser.error('--json requires --inspect or --verify')
    if args.inspect and args.output:
        parser.error('Omit the output path with --inspect')
    return args


if __name__ == '__main__':
    args = arguments()
    try:
        raise SystemExit(run(args))
    except (ValueError, TypeError, KeyError, AttributeError, IndexError, OSError, RuntimeError, OverflowError, subprocess.CalledProcessError) as exc:
        message = f'Could not prepare the snapshot. {exc}'
        if isinstance(exc, subprocess.CalledProcessError):
            message = 'Could not decode or encode video. Check the MP4 files, ffprobe and FFmpeg with libx264.'
        if args.station and isinstance(exc, StationOutputLimit):
            raise SystemExit(3)
        if args.json:
            result = dict(version='kinetic.local-check.v1', verified=False) if args.verify else dict(version='kinetic.snapshot.v1', ready=False)
            print(json.dumps({**result, 'error':message}))
        else:
            print(message, file=sys.stderr)
        raise SystemExit(2)
