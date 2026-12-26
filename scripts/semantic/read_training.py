"""Validate Kinetic training CSVs, optionally loading NumPy action windows."""
from pathlib import Path
from itertools import zip_longest, chain
from zipfile import ZipFile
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


def _examples(folder, split, allow_draft, grips):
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
    """Return verified arrays. Gather action[action_row] and skip action_is_pad positions."""
    return _load_windows(folder, split, allow_draft, None)


def _load_windows(folder, split, allow_draft, grips):
    stream = _examples(folder, split, allow_draft, grips)
    first = next(stream, None)  # Run review and draft checks before opening any array.
    import numpy as np
    root = Path(folder)
    m = json.loads((root / 'manifest.json').read_text(encoding='utf8'))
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
    for clip in clips:
        end = cursor + clip['rows']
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
    return a


def load_grips(folder, split='train', allow_draft=False):
    """Return verified windows plus split-local grip IDs and a True = use target mask.

    Grip boundaries use future recording information. Use only to supervise or
    evaluate predictions. An index of -1 means outside any retained grip.
    """
    grips = []
    a = _load_windows(folder, split, allow_draft, grips)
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


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    parser.add_argument('--allow-draft', action='store_true')
    parser.add_argument('--arrays', action='store_true', help='Verify NumPy arrays, padding and camera offsets')
    parser.add_argument('--grips', action='store_true', help='Verify arrays and show per-grip action coverage')
    args = parser.parse_args()
    for part in ('train', 'validation'):
        if args.grips:
            a = load_grips(args.folder, part, args.allow_draft)
            mask = a['grip_action_mask']
            print(part, len(a['grips']), 'grips ·', int(mask[:, 0].sum()), 'grip rows ·',
                  int(mask.all(axis=1).sum()), 'complete chunks ·', int(mask.sum()), 'usable targets')
        elif args.arrays:
            arrays = load_windows(args.folder, part, args.allow_draft)
            print(part, len(arrays['task_index']), 'verified windows ·',
                  int(arrays['action_is_pad'].sum()), 'masked targets')
        else:
            print(part, sum(1 for _ in examples(args.folder, part, args.allow_draft)), 'validated rows')
