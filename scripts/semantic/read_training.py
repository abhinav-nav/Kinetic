"""Validate Kinetic training CSVs, optionally loading NumPy action windows and RGB observations."""
from pathlib import Path
from itertools import zip_longest, chain
from zipfile import ZipFile
from hashlib import sha256
import struct
import argparse
import csv
import json
import math
import re


def check_coverage(base, manifest, items, labels, tasks):
    """Recompute the held-out vocabulary rather than trusting reported counts."""
    vocabulary = {'train': {}, 'validation': {}}
    recoveries = {'train': 0, 'validation': 0}
    for ep, item in items.items():
        split = item['split']
        proposal = labels[ep]['annotation']['proposed']
        name = proposal['instruction']
        recoveries[split] += int(proposal['kind'] == 'recovery')
        task = vocabulary[split].setdefault(name, dict(instruction=name, episodes=[], rows=0))
        task['episodes'].append(ep)
        task['rows'] += item['rows']
    if (set(tasks) != set(range(len(tasks))) or set(tasks) != {label['task_index'] for label in labels.values()} or
            len({row['task'] for row in tasks.values()}) != len(tasks)):
        raise ValueError('Task dictionary disagrees with annotations')
    pending = sum(item['decision'] == 'pending' for item in items.values())
    if (manifest['draft'] is not bool(pending) or manifest['pending'] != pending or
            manifest['rows'] != sum(item['rows'] for item in items.values()) or
            any(manifest[split] != sum(item['split'] == split for item in items.values()) for split in vocabulary)):
        raise ValueError('Manifest totals disagree with the selected episodes')
    path = base / 'coverage.json'
    if path.exists() or manifest['options'].get('windows'):  # Early CSV-only exports predate coverage.
        report = dict(version='kinetic.coverage.v1',
                      validationOnly=[row for task, row in vocabulary['validation'].items()
                                      if task not in vocabulary['train']])
        for split, phrases in vocabulary.items():
            report[split] = dict(instructions=len(phrases), recoveries=recoveries[split])
        if report != json.loads(path.read_text(encoding='utf8')):
            raise ValueError('Task coverage does not match the selected episodes')


def check_returns(lab, labels, items, decisions):
    """Rejoin the two segments even when the earlier episode is omitted from the split."""
    ep = lab['episode_index']
    ann, item = lab['annotation'], items[ep]
    window = ann.get('window')
    earlier = lab.get('prior_grips')
    paired = window is not None and window['first'] != window['last']
    if paired != (item['part'] == 'post') or paired != (earlier is not None):
        raise ValueError('Incomplete return evidence')
    prior = set()
    displacement = None
    if paired:
        first = window['first']
        if (window['last'] != ep or earlier.get('episode_index') != first or first not in items or
                items[first]['part'] != 'pre' or items[first]['group'] != item['group'] or
                not isinstance(earlier.get('events'), list) or
                (first in labels and earlier['events'] != labels[first]['annotation']['events'])):
            raise ValueError('Earlier grip does not match its recording')
        displacement = window['scene']['choice']
        if displacement not in ('red', 'blue', 'both'):
            raise ValueError('Unresolved scene change')
        previous = 0
        for event in earlier['events']:
            if (not all(type(event[k]) is int for k in ('close', 'open', 'frame')) or
                    not previous <= event['close'] <= event['frame'] < event['open'] < decisions[first]['frames'] or
                    event['model']['choice'] != event['color']):
                raise ValueError('Invalid earlier grip')
            previous = event['open']
            if event['open'] - event['close'] >= 5:
                prior.add(event['color'])
    previous = 0
    for event in ann['events']:
        if (not all(type(event[k]) is int for k in ('close', 'open', 'frame')) or
                not previous <= event['close'] <= event['frame'] < event['open'] < decisions[ep]['frames']):
            raise ValueError('Invalid or overlapping grip interval in episode ' + str(ep))
        previous = event['open']
    colors = [event['color'] for event in ann['events']]
    if (not colors or any(e['open'] - e['close'] < 5 or e['model']['choice'] != e['color'] or
                          e['color'] not in ('red', 'blue') for e in ann['events']) or
            colors != ann['proposed']['targets'] or colors != re.findall(r'\b(?:red|blue)\b', lab['task'].lower())):
        raise ValueError('Grip colors disagree with the instruction')
    expected = [('return' if color in prior and displacement in (color, 'both') else 'place', color)
                for color in colors]
    kind = 'recovery' if any(verb == 'return' for verb, _ in expected) else 'transfer'
    text = lab['task'].lower()
    words = re.findall(r"\b(?:return(?:s|ed|ing)?|back|again|restor(?:e|es|ed|ing))\b", text)
    verbs = re.findall(r'\b(place|return)\s+(?:the\s+)?(red|blue)\b', text)
    if kind == 'recovery':
        source = decisions[window['first']]
        dispute = source.get('flag')
        if source['decision'] != items[window['first']]['decision']:
            raise ValueError('Earlier review does not match manifest')
        if (source['decision'] == 'flag' or dispute is not None) and (
                source['decision'] != 'flag' or not isinstance(dispute, dict) or
                dispute.get('episode') != window['first'] or
                dispute.get('reason') not in ('order', 'destination', 'wording', 'recovery', 'other')):
            raise ValueError('Disputed earlier grip in recovery episode ' + str(ep))
    if (kind != ann['proposed']['kind'] or len(words) != sum(v == 'return' for v, _ in expected) or
            (kind == 'recovery' and (verbs != expected or re.search(r"\b(?:not|never|avoid|don't|skip)\b", text)))):
        raise ValueError('Unsupported return wording in episode ' + str(ep))
    return expected


def verify_grips(base, manifest, items, labels, steps, split, result):
    """Rebuild each verb, time range and evidence link from the checked annotations."""
    path = base / 'grips.jsonl'
    schemas = {lab.get('grip_schema') for lab in labels.values()}
    if not path.exists() and schemas == {None} and result is None:
        return  # CSVs and NumPy windows from before the grip layer.
    if schemas != {'kinetic.grips.v1'} or not path.is_file() or not steps:
        raise ValueError('Missing or unsupported grip data. Export a new semantic split.')
    counters = {'train': 0, 'validation': 0}
    boundary = 'binary_command' if manifest['robot'] == 'ur5' else 'estimated_valley'
    with path.open(encoding='utf8') as stream:
        for ep, item in items.items():
            lab = labels[ep]
            ann, part = lab['annotation'], lab['split']
            earlier = lab.get('prior_grips')
            for order, (verb, color) in enumerate(steps[ep]):
                event = ann['events'][order]
                first, end = max(item['first'], event['close']), min(item['endExclusive'], event['open'])
                if end <= first:
                    continue
                obj = 'cylinder' if color == 'red' and 'cylinder' in item['task'] else 'cube'
                witnesses = []
                scene = None
                if verb == 'return':
                    scene = ann['window']['scene']['id']
                    witnesses = [dict(episode_index=earlier['episode_index'], frame=g['frame'], wrist_id=g['model']['id'])
                                 for g in earlier['events'] if g['color'] == color and g['open'] - g['close'] >= 5]
                row = dict(split=part, grip_index=counters[part], episode_index=ep, review=lab['review'],
                           order=order, verb=verb, color=color, object=obj, close=event['close'], open=event['open'],
                           frame=event['frame'], wrist_id=event['model']['id'], witnesses=witnesses, scene_id=scene,
                           first=first, endExclusive=end, boundary=boundary)
                line = stream.readline()
                if not line or json.dumps(json.loads(line), sort_keys=True) != json.dumps(row, sort_keys=True):
                    raise ValueError('Grip target disagrees with annotation in episode ' + str(ep))
                counters[part] += 1
                if result is not None and part == split:
                    result.append(row)
        if stream.readline():
            raise ValueError('Unexpected additional grip targets')


def examples(folder, split='train', allow_draft=False):
    """Yield numeric rows, instructions and source video offsets after checking references."""
    yield from _examples(folder, split, allow_draft, None)


def _check_local_record(m, review):
    """Validate the compact source record without assuming access to the original files."""
    record = m['local']
    def sha(value):
        return isinstance(value,str) and re.fullmatch(r'[a-f0-9]{64}', value)
    def digest(value):
        return sha256(json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()).hexdigest()
    if (not isinstance(record,dict) or set(record)!={'version','inputs','csvSha256','layoutSha256','clipsSha256'} or
            record['version']!='kinetic.local.v1' or m['repo']!='local' or m['license']!='NOASSERTION' or
            m['source']!='local:sha256:'+m['revision'] or not sha(m.get('fieldSha256')) or
            review.get('fieldSha256')!=m['fieldSha256'] or review['version']!='kinetic.decisions.v1' or
            review['source']!={'repo':'local','revision':m['revision'],'license':'NOASSERTION'} or
            not sha(record['csvSha256'])):
        raise ValueError('Local source and review do not match.')
    inputs = record['inputs']
    if (not isinstance(inputs,list) or not 4<=len(inputs)<=4096 or
            any(not isinstance(row,list) or len(row)!=3 or row[0] not in ('metadata','telemetry','video')
                or type(row[1]) is not int or not 0<row[1]<2**53 or not sha(row[2]) for row in inputs) or
            not re.fullmatch('m{2,}t+v+', ''.join(row[0][0] for row in inputs)) or
            digest([record['version'],inputs,record['csvSha256'],record['layoutSha256']])!=m['revision']):
        raise ValueError('Local input hashes do not match their source ID.')
    layout, clips, videos = [], [], set()
    for item,r in zip(m['items'],review['episodes'],strict=True):
        group = item['group']
        tag = group[7:] if group.startswith('source:') else None
        if (tag is None and group!='episode:'+str(item['episode']) or r['episode']!=item['episode'] or
                item['decision']!=r['decision'] or item['status']!=r['status'] or
                len(item['cameras'])!=len(m['cameras'])):
            raise ValueError('Local recording groups or review decisions do not match.')
        layout.append([r['episode'],r['frames'],item['task'],tag,item.get('part'),
                       [[c['original'],c['first']] for c in item['cameras']]])
        for c in item['cameras']:
            videos.add(c['original'])
            clips.append([c['file'],c['sha256'],c['repeats']])
    frames = sum(r['frames'] for r in review['episodes'])
    if (len(videos)!=sum(row[0]=='video' for row in inputs) or digest(clips)!=record['clipsSha256'] or
            digest([m['format'],m['robot'],struct.pack('>d',m['fps']).hex(),frames,
                    m['actions'],m['states'],m['cameras'],layout])!=record['layoutSha256']):
        raise ValueError('Local camera, task or recording layout has changed.')


def verify_source(folder, prepared):
    """Compare retained rows and camera references to the exact prepared field folder."""
    root, original = Path(folder), Path(prepared)
    m = json.loads((root/'manifest.json').read_text(encoding='utf8'))
    review = json.loads((root/'review.json').read_text(encoding='utf8'))
    if m['version']!='kinetic.split.v1' or not m.get('local'):
        raise ValueError('Expected a split exported from a private local recording.')
    _check_local_record(m, review)
    files = list(original.glob('field-*.json'))
    if len(files)!=1 or files[0].is_symlink() or not files[0].is_file() or files[0].stat().st_size>15*1024**2:
        raise ValueError('Expected one local field manifest in the prepared folder.')
    raw = files[0].read_bytes()
    if sha256(raw).hexdigest()!=m['fieldSha256']:
        raise ValueError('Choose the exact prepared field folder used for review.')
    p = json.loads(raw)
    if (p.get('local')!=m['local'] or p['revision']!=m['revision'] or p['repo']!='local' or
            sha256(p['csv'].encode()).hexdigest()!=m['local']['csvSha256'] or
            any(p[k]!=m[k] for k in ('format','robot','fps','actions','states','cameras'))):
        raise ValueError('Prepared samples or source ID differ from the local record.')
    header, *rows = p['csv'].splitlines()
    parts = {'train':[header], 'validation':[header]}
    cursor = clips = 0
    for ep,item,r in zip(p['episodes'],m['items'],review['episodes'],strict=True):
        a,b,count = item['first'], item['endExclusive'], ep['frames']
        source = 'source:'+ep['source'] if ep['source'] else 'episode:'+str(ep['id'])
        if (item['episode']!=ep['id'] or item['task']!=ep['task'] or item['group']!=source or
                r['frames']!=count or ep['cameras']!=item['cameras'] or
                type(a) is not int or type(b) is not int or not 0<=a<b<=count):
            raise ValueError('Split metadata differs from the prepared episode.')
        split = item['split']
        if split in parts:
            if item['rows']!=b-a or item['decision'] in ('flag','exclude') or item['status']=='hold':
                raise ValueError('Invalid included episode.')
            parts[split].extend(rows[cursor+a:cursor+b])
            for c in ep['cameras']:
                if not re.fullmatch(r'field-[a-z0-9-]+-\d+-\d+\.mp4',c['file']):
                    raise ValueError('Invalid prepared camera name.')
                _camera_bytes(original, None, c)
                clips += 1
        elif split!='omit' or item['rows']!=0:
            raise ValueError('Invalid split assignment.')
        cursor += count
    if cursor!=len(rows) or sum(len(lines)-1 for lines in parts.values())!=m['rows']:
        raise ValueError('Source row counts differ.')
    for split,lines in parts.items():
        if (root/(split+'.csv')).read_bytes()!=('\n'.join(lines)+'\n').encode():
            raise ValueError('Retained samples differ from the prepared recording in '+split+'.')
    return {'rows':m['rows'],'clips':clips,'revision':m['revision']}


def _examples(folder, split, allow_draft, grips, meta=None):
    root = Path(folder)
    m = json.loads((root / 'manifest.json').read_text(encoding='utf8'))
    if m['version'] != 'kinetic.split.v1' or not m.get('semantics') or split not in ('train', 'validation'):
        raise ValueError('Expected a semantic Kinetic split and train or validation')
    if m['draft'] and not allow_draft:
        raise ValueError('Unreviewed labels. Pass allow_draft=True only for inspection.')
    base = root / 'training'
    def records(name, key):
        rows = [json.loads(s) for s in (base / name).read_text(encoding='utf8').splitlines()]
        mapping = {r[key]: r for r in rows}
        if len(mapping) != len(rows):
            raise ValueError('Duplicate index in ' + name)
        return mapping

    tasks = records('tasks.jsonl', 'task_index')
    labels = records('annotations.jsonl', 'episode_index')
    review = json.loads((root / 'review.json').read_text(encoding='utf8'))
    if m.get('local') is not None or m.get('repo')=='local' or review['source']['repo']=='local':
        _check_local_record(m, review)
    decisions = {r['episode']: r for r in review['episodes']}
    if (review['version'] != 'kinetic.decisions.v1' or review['synthetic'] or
            review['semanticRun'] != m['semantics']['run'] or
            review['source']['repo'] != m['repo'] or review['source']['revision'] != m['revision'] or
            len(decisions) != len(review['episodes']) or len(decisions) != len(m['items']) or
            len({i['episode'] for i in m['items']}) != len(decisions) or
            set(decisions) != {i['episode'] for i in m['items']}):
        raise ValueError('Review does not match this dataset and inference run')
    if any(i['split'] not in ('train', 'validation', 'omit') for i in m['items']):
        raise ValueError('Unknown split assignment')
    all_items = {i['episode']: i for i in m['items']}
    rule = m['semantics'].get('returnRule')
    if rule not in (None, 'kinetic.return.v1'):
        raise ValueError('Unknown return rule')
    items = {i['episode']: i for i in m['items'] if i['split'] != 'omit'}
    if set(items) != set(labels):
        raise ValueError('Manifest and annotation episodes differ')
    groups = {}
    for ep, item in items.items():
        lab = labels[ep]
        ann = lab['annotation']
        r = decisions[ep]
        if item.get('blockedBy') is not None:
            raise ValueError('Recovery on hold in training data')
        if r.get('flag') is not None or r['decision'] == 'flag':
            raise ValueError('Flagged episode in training data')
        if (item['decision'] != r['decision'] or item['status'] != r['status'] or
                not 0 <= item['first'] < item['endExclusive'] <= r['frames'] or
                len(item['cameras']) != len(m['cameras']) or any(c['first'] < 0 for c in item['cameras'])):
            raise ValueError('Recording range or review mismatch')
        if groups.setdefault(item['group'], item['split']) != item['split']:
            raise ValueError('A recording appears in both partitions')
        if (item['status'] == 'hold' or item['decision'] == 'exclude' or
                item['split'] != lab['split'] or item['first'] != lab['first'] or
                item['endExclusive'] != lab['endExclusive'] or item['rows'] != item['endExclusive'] - item['first'] or
                item['task'] != lab['source_task'] or ann['flags'] or ann['episode'] != ep or
                ann['check']['choice'] != 'supported' or lab['task'] != ann['proposed']['instruction'] or
                tasks[lab['task_index']]['task'] != lab['task']):
            raise ValueError('Unsupported annotation in episode ' + str(ep))
        confirmed = (lab['review'] == 'confirmed' and item['accepted'] and
                     item['decision'] == 'keep' and r.get('accepted') == lab['task'])
        if not confirmed and not (allow_draft and m['draft'] and lab['review'] == 'draft' and item['decision'] == 'pending'):
            raise ValueError('Label confirmation mismatch')
    steps = {}
    if rule or any('prior_grips' in lab for lab in labels.values()):
        for ep, lab in labels.items():
            steps[ep] = check_returns(lab, labels, all_items, decisions)
    check_coverage(base, m, items, labels, tasks)
    verify_grips(base, m, items, labels, steps, split, grips)
    if meta is not None:
        meta.update(manifest=m, decisions=decisions, labels=labels)
    expected = ((ep, n) for ep, i in items.items() if i['split'] == split
                for n in range(i['first'], i['endExclusive']))
    with (base / (split + '.csv')).open(newline='') as csvfile, (root / (split + '.csv')).open(newline='') as source:
        rows, raw = csv.reader(csvfile), csv.reader(source)
        header = next(rows)
        width = len(m['actions'])
        gripper = m['actions'].index('gripper') if m['robot'] == 'ur5' and steps else None
        fields = (['episode_index', 'frame_index', 'timestamp', 'task_index'] +
                  ['action.' + str(i) for i in range(width)] +
                  ['observation.state.' + str(i) for i in range(len(m['states']))])
        if header != next(raw) or header != fields:
            raise ValueError('Inconsistent channel schema')
        for row, original, target in zip_longest(rows, raw, expected):
            if row is None or original is None or target is None or len(row) != len(header):
                raise ValueError('Unexpected row count or width')
            ep, n = target
            if (int(row[0]), int(row[1])) != target or row[:3] != original[:3] or row[4:] != original[4:]:
                raise ValueError('Robot samples were reordered or changed')
            if abs(float(row[2]) * m['fps'] - n) > .1:
                raise ValueError('Frame clock mismatch')
            if int(row[3]) != labels[ep]['task_index']:
                raise ValueError('Task mapping mismatch')
            values = list(map(float, row[4:]))
            if not all(math.isfinite(v) for v in values + [float(row[2])]):
                raise ValueError('Nonfinite sample')
            if gripper is not None:
                # Validate retained portions of the binary command against the actual
                # action channel, even if both JSON files have the same wrong times.
                for event in labels[ep]['annotation']['events']:
                    close, opened = event['close'], event['open']
                    if close - 1 <= n <= opened and values[gripper] != int(n < close or n == opened):
                        raise ValueError('Grip does not match the gripper command at episode %s F%s' % (ep, n))
            yield dict(episode_index=ep, frame_index=n, timestamp=float(row[2]), task_index=int(row[3]),
                       task=labels[ep]['task'], action=values[:width], state=values[width:],
                       cameras=[(c['original'], n + c['first']) for c in items[ep]['cameras']])


def load_windows(folder, split='train', allow_draft=False):
    """Return verified arrays including per-row source camera repeats and run origins.

    Gather action[action_row] and skip action_is_pad positions. For camera
    history use camera_is_repeat[state_row] & ~state_is_pad[..., None].
    """
    return _load_windows(folder, split, allow_draft, None)


def _load_windows(folder, split, allow_draft, grips, meta=None):
    if meta is None:
        meta = {}
    stream = _examples(folder, split, allow_draft, grips, meta)
    first = next(stream, None)  # Run review and draft checks before opening any array.
    import numpy as np
    root = Path(folder)
    m = meta['manifest']
    shape = m['options'].get('windows')
    if not shape:
        raise ValueError('This export has no NumPy arrays. Enable them in Prepare split.')
    h, k = shape['history'], shape['horizon']
    info = json.loads((root / 'training/windows.json').read_text(encoding='utf8'))
    if (type(h) is not int or type(k) is not int or not 1 <= h <= 8 or not 1 <= k <= 64 or
            info['version'] != 'kinetic.windows.v1' or info['history'] != h or info['horizon'] != k):
        raise ValueError('Window settings do not match the manifest')
    clips = [i for i in m['items'] if i['split'] == split]
    n = sum(i['rows'] for i in clips)
    schema = {
        'episode_index': ('<i4', (n,)), 'frame_index': ('<i4', (n,)),
        'task_index': ('<i4', (n,)), 'timestamp': ('<f8', (n,)),
        'camera_frame': ('<i4', (n, len(m['cameras']))),
        'state': ('<f4', (n, len(m['states']))), 'action': ('<f4', (n, len(m['actions']))),
        'state_row': ('<i4', (n, h)), 'action_row': ('<i4', (n, k)),
        'state_is_pad': ('|b1', (n, h)), 'action_is_pad': ('|b1', (n, k)),
    }
    path = root / 'training' / (split + '.npz')
    with ZipFile(path) as z:
        if (sorted(z.namelist()) != sorted(name + '.npy' for name in schema) or
                sum(x.file_size for x in z.infolist()) > 65 * 1024 * 1024):
            raise ValueError('Unexpected files or size in NumPy archive')
    with np.load(path, allow_pickle=False) as data:
        a = {name: data[name] for name in schema}
    for name, (dtype, dims) in schema.items():
        if a[name].dtype != np.dtype(dtype) or a[name].shape != dims or not a[name].flags.c_contiguous:
            raise ValueError('Incorrect array schema for ' + name)

    rows = chain([first], stream) if first is not None else ()
    for t, row in enumerate(rows):
        if (any(a[name][t] != row[name] for name in ('episode_index', 'frame_index', 'timestamp', 'task_index')) or
                any(a['camera_frame'][t, j] != value for j, (_, value) in enumerate(row['cameras'])) or
                any(not np.array_equal(a[name][t], np.asarray(row[name], dtype=np.float32))
                    for name in ('state', 'action'))):
            raise ValueError('Arrays disagree with CSV or camera references at row ' + str(t))
    cursor, crossings = 0, 0
    origins = np.empty_like(a['camera_frame'])
    for clip in clips:
        end = cursor + clip['rows']
        # First identical source frame, independently per camera. A retained
        # sample may repeat an image before the trim, never in another episode.
        count = meta['decisions'][clip['episode']]['frames']
        if type(count) is not int or not 0 < count <= 100_000:
            raise ValueError('Invalid recording length')
        for j, cam in enumerate(clip['cameras']):
            repeats = cam.get('repeats')
            if (type(cam['first']) is not int or not 0 <= cam['first'] <= 2**31 - count or
                    not isinstance(repeats, list) or len(repeats) >= count or
                    any(type(t) is not int or t <= 0 or t >= count or (i and t <= repeats[i-1])
                        for i, t in enumerate(repeats))):
                raise ValueError('Invalid source camera offset or repeat index')
            # A cumulative maximum only reads through the current frame.
            first = np.arange(count, dtype=np.int32)
            first[repeats] = 0
            np.maximum.accumulate(first, out=first)
            origins[cursor:end, j] = cam['first'] + first[clip['first']:clip['endExclusive']]
        anchor = np.arange(cursor, end).reshape(-1, 1)
        observed = anchor + np.arange(1 - h, 1)
        target = anchor + np.arange(k)
        for name, wanted in [('state', observed), ('action', target)]:
            idx = np.clip(wanted, cursor, end - 1)
            if (not np.array_equal(a[name + '_row'][cursor:end], idx) or
                    not np.array_equal(a[name + '_is_pad'][cursor:end], idx != wanted)):
                raise ValueError('Bad ' + name + ' boundary or padding mask for episode ' + str(clip['episode']))
        crossings += int(np.count_nonzero(((cursor > 0) & (observed[:, 0] < cursor)) |
                                          ((end < n) & (target[:, -1] >= end))))
        cursor = end
    padded = int(np.count_nonzero(a['state_is_pad'].any(axis=1) | a['action_is_pad'].any(axis=1)))
    counts = dict(anchors=n, full=n - padded, padded=padded, crossings=crossings,
                  maskedActions=int(a['action_is_pad'].sum()), maskedStates=int(a['state_is_pad'].sum()))
    if counts != info[split]:
        raise ValueError('Window summary mismatch')
    a['camera_first_frame'] = origins
    a['camera_is_repeat'] = origins < a['camera_frame']
    return a


def camera_history(folder, allow_draft=False):
    """Recompute the browser's camera counts from validated NumPy gathers, without decoding proxies."""
    import numpy as np
    raw = (Path(folder) / 'manifest.json').read_bytes()
    manifest = json.loads(raw)
    report = dict(version='kinetic.camera-history.v1', manifestSha256=sha256(raw).hexdigest())
    for part in ('train', 'validation'):
        a = load_windows(folder, part, allow_draft)
        h = a['state_row'].shape[1]
        report['history'] = h
        full = ~a['state_is_pad'].any(axis=1)
        origin = a['camera_first_frame']
        # Same origin at both ends requires every intervening image to match.
        unchanged = (origin[a['state_row'][:, 0]] == origin) & full[:, None]
        views = [dict(view=name, repeated=int(a['camera_is_repeat'][:, j].sum()),
                      unchanged=int(unchanged[:, j].sum()) if h > 1 else None)
                 for j, name in enumerate(manifest['cameras'])]
        report[part] = dict(rows=len(full), complete=int(full.sum()), views=views,
                            unchangedAll=int(unchanged.all(axis=1).sum()) if h > 1 else None)
    if (Path(folder) / 'manifest.json').read_bytes() != raw:
        raise ValueError('Split changed while reading camera history')
    return report


def check_camera_history(report, file):
    """Require the full manifest identity, partition counts, view order and history length."""
    def encode(obj):
        return json.dumps(obj, sort_keys=True, allow_nan=False)
    if Path(file).stat().st_size > 65536 or encode(json.loads(Path(file).read_bytes())) != encode(report):
        raise ValueError('Camera report differs. Use matching split settings, reviews and camera options.')


def load_grips(folder, split='train', allow_draft=False):
    """Return verified windows plus split-local grip IDs and a True = use target mask.

    Grip boundaries use future recording information. Use only to supervise or
    evaluate predictions. An index of -1 means outside any retained grip.
    """
    return _load_grips(folder, split, allow_draft, None)


def _load_grips(folder, split, allow_draft, meta):
    grips = []
    a = _load_windows(folder, split, allow_draft, grips, meta)
    import numpy as np
    ep = a['episode_index']
    starts = np.flatnonzero(ep[1:] != ep[:-1]) + 1
    offsets = {int(ep[i]): int(i) - int(a['frame_index'][i]) for i in [0, *starts]} if ep.size else {}
    tags = np.full(len(ep), -1, dtype=np.int32)
    for grip in grips:
        offset = offsets[grip['episode_index']]
        tags[offset + grip['first']:offset + grip['endExclusive']] = grip['grip_index']
    keep = (tags[:, None] >= 0) & (tags[a['action_row']] == tags[:, None]) & ~a['action_is_pad']
    return dict(a, grips=grips, grip_index=tags, grip_action_mask=keep)


_MAX_CLIP = 64 * 1024 * 1024
_MAX_RGB = 96 * 1024 * 1024


def _camera_bytes(root, archive, camera):
    """Read once, verify those exact bytes and send only those bytes to the decoder."""
    from hashlib import sha256
    import stat
    import os

    name = camera['file']
    if archive is not None:
        options = {prefix + name for prefix in ('', 'Kinetic-review/dist/assets/', 'site/assets/')}
        entries = [i for i in archive.infolist() if i.filename in options]
        if len(entries) != 1:
            raise ValueError('Missing or ambiguous camera member ' + name)
        info, = entries
        if (info.orig_filename != info.filename or not 0 < info.file_size <= _MAX_CLIP or
                info.compress_type not in (0, 8) or stat.S_ISLNK(info.external_attr >> 16)):
            raise ValueError('Invalid camera member or size ' + name)
        with archive.open(info) as stream:
            data = stream.read(_MAX_CLIP + 1)
    else:
        path = root / name
        if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= _MAX_CLIP:
            raise ValueError('Expected a regular camera file up to 64 MiB at ' + str(path))
        def direct(file, flags):
            return os.open(file, flags | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0))
        with open(path, 'rb', opener=direct) as stream:
            if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
                raise ValueError('Expected a regular camera file ' + name)
            data = stream.read(_MAX_CLIP + 1)
    if not 0 < len(data) <= _MAX_CLIP or sha256(data).hexdigest() != camera['sha256']:
        raise ValueError('Camera SHA-256 mismatch for ' + name)
    return data


def _decoder(program, args, data, name):
    import subprocess
    # Clip names and original video paths are never passed to FFmpeg.
    try:
        return subprocess.run([program, '-v', 'error', '-threads', '1', '-max_pixels', '4194304',
                               '-f', 'mov', '-protocol_whitelist', 'pipe', '-enable_drefs', '0', *args],
                              input=data, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              check=True, timeout=30).stdout
    except FileNotFoundError as exc:
        raise RuntimeError('Install FFmpeg with ffprobe to read camera batches.') from exc
    except (subprocess.TimeoutExpired, subprocess.CalledProcessError) as exc:
        raise ValueError('Could not decode the prepared MP4 ' + name) from exc


def _check_clock(data, name, frames, fps):
    info = _decoder('ffprobe', [
        '-select_streams', 'v:0', '-read_intervals', '%+#' + str(frames + 1),
        '-show_entries', 'stream=codec_name,width,height,nb_frames:frame=best_effort_timestamp_time',
        '-of', 'json', 'pipe:0'], data, name)
    try:
        result = json.loads(info)
        stream, = result['streams']
        stamps = [float(f['best_effort_timestamp_time']) for f in result['frames']]
        if (stream['codec_name'] != 'h264' or not 0 < stream['width'] <= 4096 or
                not 0 < stream['height'] <= 4096 or int(stream['nb_frames']) != frames or
                len(stamps) != frames or any(not abs(s * fps - i) <= .1 for i, s in enumerate(stamps))):
            raise ValueError
    except (ValueError, TypeError, KeyError) as exc:
        raise ValueError('Camera format, frame count or clock mismatch for ' + name) from exc


def _decode_rgb(data, name, frames, side):
    """Decode the selected, distinct local indices in presentation order."""
    import numpy as np
    select = '+'.join(r'eq(n\,%d)' % n for n in frames)
    filt = (f'select={select},scale={side}:{side}:force_original_aspect_ratio=decrease,'
            f'pad={side}:{side}:(ow-iw)/2:(oh-ih)/2')
    raw = _decoder('ffmpeg', [
        '-nostdin', '-xerror', '-i', 'pipe:0', '-map', '0:v:0', '-filter_threads', '1',
        '-vf', filt, '-frames:v', str(len(frames)), '-fps_mode', 'passthrough',
        '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-threads', '1', 'pipe:1'], data, name)
    if len(raw) != len(frames) * side * side * 3:
        raise ValueError('Missing RGB frames for ' + name)
    return np.frombuffer(raw, dtype=np.uint8).reshape(len(frames), side, side, 3)


class CameraDataset:
    """Verified, partition-local samples for a vision-conditioned policy.

    media is the directory of Kinetic episode MP4s or a local reviewer ZIP.
    batch(rows) accepts 1-D integer indices in sampler order, including repeats.
    camera_is_repeat is false on padding. camera_first_frame points to the
    original run start even if the trim removed it. Use state_is_pad to ignore
    all padded observations. A repeat does not invalidate an action target.
    Only RGB, state and their valid history are camera/state observations.
    Action chunks, grip data, labels and review evidence are supervision or audit data.
    """

    def __init__(self, folder, media, split='train', *, allow_draft=False, views=None, size=224):
        meta = {}
        self._a = _load_grips(folder, split, allow_draft, meta)
        m = meta['manifest']
        roles = m['cameras']
        if (not roles or len(roles) > 2 or not all(isinstance(r, str) and r for r in roles) or
                len(roles) != len(set(roles)) or m['fps'] != 30):
            raise ValueError('Ambiguous cameras or unsupported recording clock')
        if views is None:
            views = roles
        if (not isinstance(views, (list, tuple)) or not views or any(v not in roles for v in views)
                or len(views) != len(set(views))):
            raise ValueError('Select distinct views from ' + ', '.join(roles))
        if type(size) is not int or size < 32 or size > 640 or size % 2:
            raise ValueError('Use an even RGB image size between 32 and 640 pixels')
        self.views = tuple(views)
        self.size = size
        self._columns = [roles.index(v) for v in views]
        self._root = Path(media)
        self._fps = m['fps']
        self._checked = set()
        self._episodes = {}
        self._labels = meta['labels']
        seen = set()
        for item in m['items']:
            if item['split'] != split:
                continue
            ep = item['episode']
            count = meta['decisions'][ep]['frames']
            if type(count) is not int or not 0 < count <= 100_000:
                raise ValueError('Invalid recording length')
            for role, cam in zip(roles, item['cameras']):
                name = cam['file']
                if (not isinstance(name, str) or len(name) > 255 or name in seen or
                        not re.fullmatch(r'field-[a-z0-9-]+-[0-9]+-[0-9]+\.mp4', name) or
                        type(cam['first']) is not int or not isinstance(cam['sha256'], str) or
                        not re.fullmatch('[a-f0-9]{64}', cam['sha256'])):
                    raise ValueError('Invalid or duplicate camera reference')
                seen.add(name)
                parts = cam['original'].split('/')
                if (len(parts) != 4 or parts[0] != 'videos' or
                        parts[2 if parts[1].startswith('chunk-') else 1].split('.')[-1] != role):
                    raise ValueError('Camera role disagrees with its source')
            self._episodes[ep] = (count, [item['cameras'][j] for j in self._columns])

    def __len__(self):
        return len(self._a['episode_index'])

    def grip_rows(self, verb=None):
        """Select supervised rows. Grip membership uses future information."""
        import numpy as np
        if verb not in (None, 'place', 'return'):
            raise ValueError('Use place or return for grip selection')
        ids = [g['grip_index'] for g in self._a['grips'] if verb is None or g['verb'] == verb]
        return np.flatnonzero(np.isin(self._a['grip_index'], ids))

    def batch(self, rows):
        import numpy as np
        from contextlib import nullcontext
        a = self._a
        idx = np.asarray(rows)
        if (idx.ndim != 1 or (idx.size and idx.dtype.kind not in 'iu') or
                (idx < 0).any() or (idx >= len(self)).any()):
            raise ValueError('Expected one-dimensional integer row indices within this partition')
        h = a['state_row'].shape[1]
        shape = (idx.size, h, len(self.views), self.size, self.size, 3)
        if idx.size > 256 or math.prod(shape) > _MAX_RGB:
            raise ValueError('Reduce batch size, views or image size to fit 256 anchors and 96 MiB of RGB')
        idx = idx.astype(np.intp, copy=False)
        observed = a['state_row'][idx]
        episode = a['episode_index'][idx]
        local = a['frame_index'][observed]
        images = np.empty(shape, dtype=np.uint8)
        original = []
        proxies = []
        labels = []
        groups = {}
        for i, ep in enumerate(episode.tolist()):
            groups.setdefault(ep, []).append(i)
            cams = self._episodes[ep][1]
            original.append(tuple(c['original'] for c in cams))
            proxies.append(tuple(c['file'] for c in cams))
            labels.append(self._labels[ep])
        zipped = groups and self._root.is_file()
        if groups and (self._root.is_symlink() or not (self._root.is_dir() or zipped)):
            raise ValueError('Choose a local prepared camera folder or Kinetic reviewer ZIP')
        with ZipFile(self._root) if zipped else nullcontext() as archive:
            for ep, positions in groups.items():
                count, cameras = self._episodes[ep]
                frames, order = np.unique(local[positions].ravel(), return_inverse=True)
                for v, cam in enumerate(cameras):
                    data = _camera_bytes(self._root, archive, cam)
                    if cam['file'] not in self._checked:
                        _check_clock(data, cam['file'], count, self._fps)
                        self._checked.add(cam['file'])
                    rgb = _decode_rgb(data, cam['file'], frames, self.size)
                    for i, offsets in zip(positions, order.reshape(-1, h)):
                        images[i, :, v] = rgb[offsets]
                    del data, rgb
        return dict(rgb=images, views=self.views, state=a['state'][observed], state_is_pad=a['state_is_pad'][idx],
                    action=a['action'][a['action_row'][idx]], action_is_pad=a['action_is_pad'][idx],
                    grip_index=a['grip_index'][idx], grip_action_mask=a['grip_action_mask'][idx],
                    task_index=a['task_index'][idx], task=[lab['task'] for lab in labels],
                    review=[lab['review'] for lab in labels], episode_index=episode,
                    frame_index=a['frame_index'][idx], observation_frame=local,
                    observation_timestamp=a['timestamp'][observed], camera_frame=a['camera_frame'][observed][:, :, self._columns],
                    camera_first_frame=a['camera_first_frame'][observed][:, :, self._columns],
                    camera_is_repeat=a['camera_is_repeat'][observed][:, :, self._columns] & ~a['state_is_pad'][idx, :, None],
                    camera_original=original, camera_proxy=proxies)


def _check_rgb(dataset, part):
    """Read one history per episode, verifying every selected camera clock and digest."""
    import numpy as np
    a = dataset._a
    _, rows, counts = np.unique(a['episode_index'], return_index=True, return_counts=True)
    for start in range(0, len(rows), 16):
        batch = dataset.batch((rows + counts // 2)[start:start + 16])
        if batch['rgb'].dtype != np.uint8:
            raise ValueError('Unexpected RGB dtype')
    print(part, len(dataset), 'anchors ·', len(rows), 'sampled histories ·', len(dataset._checked),
          'verified camera clips ·', ', '.join(dataset.views), '· RGB', dataset.size, '×', dataset.size)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    parser.add_argument('--allow-draft', action='store_true')
    parser.add_argument('--arrays', action='store_true', help='Verify NumPy arrays, padding and camera offsets')
    parser.add_argument('--camera-history', action='store_true', help='Print source repeat counts for both partitions as JSON')
    parser.add_argument('--check-history', type=Path, metavar='REPORT', help='Verify a Camera report JSON from the browser')
    parser.add_argument('--grips', action='store_true', help='Verify arrays and show per-grip action coverage')
    parser.add_argument('--rgb', type=Path, metavar='MEDIA',
                        help='Check camera files and sample RGB histories from a prepared folder or reviewer ZIP')
    parser.add_argument('--verify-source', type=Path, metavar='PREPARED',
                        help='Check a local split against its prepared folder, including retained samples and camera files')
    args = parser.parse_args()
    if args.verify_source:
        checked = verify_source(args.folder, args.verify_source)
        print('Matched {rows:,} rows and {clips} prepared clips to local source {revision}'.format(**checked))
    if args.camera_history or args.check_history:
        report = camera_history(args.folder, args.allow_draft)
        if args.check_history:
            check_camera_history(report, args.check_history)
            print('Verified camera history for both partitions against', report['manifestSha256'])
        if args.camera_history:
            print(json.dumps(report, indent=2))
    if (args.verify_source or args.camera_history or args.check_history) and not (args.arrays or args.grips or args.rgb):
        raise SystemExit(0)
    for part in ('train', 'validation'):
        if args.rgb:
            dataset = CameraDataset(args.folder, args.rgb, part, allow_draft=args.allow_draft)
            _check_rgb(dataset, part)
        if args.grips:
            a = dataset._a if args.rgb else load_grips(args.folder, part, args.allow_draft)
            mask = a['grip_action_mask']
            print(part, len(a['grips']), 'grips ·', int(mask[:, 0].sum()), 'grip rows ·',
                  int(mask.all(axis=1).sum()), 'complete chunks ·', int(mask.sum()), 'usable targets')
        elif args.arrays:
            arrays = dataset._a if args.rgb else load_windows(args.folder, part, args.allow_draft)
            print(part, len(arrays['task_index']), 'verified windows ·',
                  int(arrays['action_is_pad'].sum()), 'masked targets')
        elif not args.rgb:
            print(part, sum(1 for _ in examples(args.folder, part, args.allow_draft)), 'validated rows')
