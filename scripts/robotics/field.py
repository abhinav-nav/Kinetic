"""Make an offline Kinetic dataset from a local LeRobot v2.1 or v3.0 snapshot.
Requires PyArrow, NumPy, ffmpeg and ffprobe. No remote or repository code is run.
"""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import argparse, csv, hashlib, io, json, math, re, subprocess
import numpy as np
import pyarrow.parquet as pq


def checked_video(path):
    """Hash decoded source pixels (not thumbnails or proxies) in presentation order."""
    command = ['ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-threads', '2',
               '-i', path, '-map', '0:v:0', '-fps_mode', 'passthrough',
               '-f', 'framehash', '-hash', 'sha256', '-']
    raw = subprocess.run(command, capture_output=True, text=True, check=True).stdout
    frames = [x.split(',') for x in raw.splitlines() if x and not x.startswith('#')]
    if not all(int(x[2]) == n for n, x in enumerate(frames)):
        raise ValueError('Nonuniform video time base in ' + str(path))
    return [x[-1].strip() for x in frames]


def preview(path, target, first, count, fps):
    # Seek just inside the previous frame interval to avoid rounding to the next frame.
    start = max(0, first - 0.25) / fps
    subprocess.run(['ffmpeg', '-nostdin', '-y', '-v', 'error', '-xerror', '-threads', '2',
                    '-ss', str(start), '-i', path, '-map', '0:v:0', '-an', '-sn', '-dn',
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


def run(args):
    root = args.snapshot.resolve()
    load = lambda rel: json.loads((root / rel).read_text(encoding='utf-8'))
    info = load('meta/info.json')
    version = info['codebase_version']
    if version not in ('v2.1', 'v3.0'):
        raise ValueError('Expected LeRobot v2.1 or v3.0')
    if not re.fullmatch(r'[a-z0-9-]{1,30}', args.slug):
        raise ValueError('Use a short lowercase slug')
    fps = float(info['fps'])
    if not 1 <= fps <= 120 or not 1 <= info['total_frames'] <= 25000:
        raise ValueError('Expected 1–120 FPS and at most 25,000 rows per dataset')
    specs = info['features']
    keys = [name for name, spec in specs.items() if spec.get('dtype') == 'video']
    if not keys or len(keys) > 6 or any(not re.fullmatch(r'[\w.\-]+', k) for k in keys):
        raise ValueError('Expected one to six camera channels')
    tags = {e['episode_index']: e for e in load('meta/segment_tags.json')} if (root/'meta/segment_tags.json').is_file() else {}
    if version == 'v3.0':
        indexes = [e for p in sorted(root.glob('meta/episodes/*/*.parquet')) for e in pq.read_table(p).to_pylist()]
    else:
        indexes = [json.loads(line) for line in (root/'meta/episodes.jsonl').read_text().splitlines() if line.strip()]
    indexes.sort(key=lambda e: e['episode_index'])
    rows = {}
    cols = ['episode_index', 'frame_index', 'timestamp', 'task_index', 'action', 'observation.state']
    for p in sorted(root.glob('data/*/*.parquet')):
        for x in pq.read_table(p, columns=cols).to_pylist():
            rows.setdefault(x['episode_index'], []).append(x)
    if len(rows) != len(indexes) or len(rows) != info['total_episodes'] or sum(map(len, rows.values())) != info['total_frames']:
        raise ValueError('Snapshot is incomplete')
    def labels(key):
        width = specs[key]['shape'][0]
        names = specs[key].get('names')
        return names if isinstance(names, list) and len(names) == width else [key+'.'+str(n) for n in range(width)]
    actions, states = labels('action'), labels('observation.state')
    out = io.StringIO()
    writer = csv.writer(out, lineterminator='\n')
    writer.writerow(cols[:4]+['action.'+str(i) for i in range(len(actions))]+['observation.state.'+str(i) for i in range(len(states))])
    jobs, episodes, inputs = [], [], {}
    for e in indexes:
        i, count = e['episode_index'], e['length']
        if len(rows[i]) != count or not count:
            raise ValueError(f'Length mismatch in episode {i}')
        for n, row in enumerate(rows[i]):
            if row['frame_index'] != n or abs(row['timestamp']-n/fps) > 0.1/fps:
                raise ValueError(f'Cannot establish camera alignment in episode {i}, row {n}. Use raw audit instead.')
            # Round-trip the original float32 values through shortest decimal strings.
            writer.writerow([i,n,np.float32(row['timestamp']),row['task_index'],*np.array(row['action'],dtype='float32'),*np.array(row['observation.state'],dtype='float32')])
        tag = tags.get(i, {})
        episode = dict(id=i, frames=count, task=e['tasks'][0], cameras=[], source=tag.get('source'), part=tag.get('part'))
        for j, key in enumerate(keys):
            if version == 'v2.1':
                chunk = i // int(info.get('chunks_size', 1000))
                file = root / f'videos/chunk-{chunk:03d}/{key}/episode_{i:06d}.mp4'
                first = 0
            else:
                k = 'videos/'+key+'/'
                chunk, num = e[k+'chunk_index'], e[k+'file_index']
                file = root / f'videos/{key}/chunk-{chunk:03d}/file-{num:03d}.mp4'
                first = round(e[k+'from_timestamp'] * fps)
                if round(e[k+'to_timestamp']*fps) != first + count:
                    raise ValueError('Metadata frame span mismatch')
            if first < 0 or not file.resolve().is_relative_to(root) or not file.is_file():
                raise ValueError('Missing camera recording')
            target = f'field-{args.slug}-{i}-{j}.mp4'
            entry = dict(file=target, first=first, original=str(file.relative_to(root)), repeats=[])
            episode['cameras'].append(entry)
            jobs.append((file, first, count, entry))
            inputs[file] = None
        episodes.append(episode)
    args.output.mkdir(parents=True, exist_ok=True)
    def read_source(p):
        return p, checked_video(p)
    print(f'Checking {len(inputs)} video files', flush=True)
    with ThreadPoolExecutor(3) as pool:
        sources = dict(pool.map(read_source, inputs))
        def make(job):
            path, first, count, entry = job
            frames = sources[path][first:first+count]
            if len(frames) != count:
                raise ValueError('Truncated source ' + str(path))
            entry['repeats'] = [i for i in range(1,count) if frames[i] == frames[i-1]]
            target = args.output / entry['file']
            entry['sha256'] = preview(path, target, first, count, fps)
        print(f'Encoding {len(jobs)} aligned previews', flush=True)
        list(pool.map(make, jobs))
    body = dict(version='kinetic.field.v1', name=args.name, repo=args.repo, revision=args.revision,
                license=args.license, robot=info['robot_type'], format=version, fps=fps, frames=info['total_frames'],
                actions=actions, states=states, episodes=episodes, cameras=[k.split('.')[-1] for k in keys], csv=out.getvalue())
    dest = args.output / f'field-{args.slug}.json'
    dest.write_text(json.dumps(body, separators=(',',':')), encoding='utf-8')
    print(dest, len(episodes), body['frames'], 'repeats', sum(len(j[3]['repeats']) for j in jobs))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('snapshot', type=Path)
    parser.add_argument('output', type=Path)
    for arg in ('slug','name','repo','revision','license'):
        parser.add_argument('--'+arg, required=True)
    run(parser.parse_args())
