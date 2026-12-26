"""Read a Kinetic semantic split without third-party dependencies."""
from pathlib import Path
from itertools import zip_longest
import argparse
import csv
import json
import math


def examples(folder, split='train', allow_draft=False):
    """Yield numeric rows, instructions and source video offsets after checking references."""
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
    items = {i['episode']: i for i in m['items'] if i['split'] != 'omit'}
    if set(items) != set(labels):
        raise ValueError('Manifest and annotation episodes differ')
    groups = {}
    for ep, item in items.items():
        lab = labels[ep]
        ann = lab['annotation']
        if groups.setdefault(item['group'], item['split']) != item['split']:
            raise ValueError('A recording appears in both partitions')
        if (item['status'] == 'hold' or item['decision'] == 'exclude' or
                item['split'] != lab['split'] or item['first'] != lab['first'] or
                item['endExclusive'] != lab['endExclusive'] or item['rows'] != item['endExclusive'] - item['first'] or
                item['task'] != lab['source_task'] or ann['flags'] or ann['episode'] != ep or
                ann['check']['choice'] != 'supported' or lab['task'] != ann['proposed']['instruction'] or
                tasks[lab['task_index']]['task'] != lab['task']):
            raise ValueError('Unsupported annotation in episode ' + str(ep))
        confirmed = lab['review'] == 'confirmed' and item['accepted'] and item['decision'] == 'keep'
        if not confirmed and not (allow_draft and m['draft'] and lab['review'] == 'draft' and item['decision'] == 'pending'):
            raise ValueError('Label confirmation mismatch')
    expected = ((ep, n) for ep, i in items.items() if i['split'] == split
                for n in range(i['first'], i['endExclusive']))
    with (base / (split + '.csv')).open(newline='') as csvfile, (root / (split + '.csv')).open(newline='') as source:
        rows, raw = csv.reader(csvfile), csv.reader(source)
        header = next(rows)
        width = len(m['actions'])
        if header != next(raw) or len(header) != 4 + width + len(m['states']):
            raise ValueError('Inconsistent channel schema')
        for row, original, target in zip_longest(rows, raw, expected):
            if row is None or original is None or target is None or len(row) != len(header):
                raise ValueError('Unexpected row count or width')
            ep, n = target
            if (int(row[0]), int(row[1])) != target or row[:3] != original[:3] or row[4:] != original[4:]:
                raise ValueError('Robot samples were reordered or changed')
            if int(row[3]) != labels[ep]['task_index']:
                raise ValueError('Task mapping mismatch')
            values = list(map(float, row[4:]))
            if not all(math.isfinite(v) for v in values + [float(row[2])]):
                raise ValueError('Nonfinite sample')
            yield dict(episode_index=ep, frame_index=n, timestamp=float(row[2]), task_index=int(row[3]),
                       task=labels[ep]['task'], action=values[:width], state=values[width:],
                       cameras=[(c['original'], n + c['first']) for c in items[ep]['cameras']])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    parser.add_argument('--allow-draft', action='store_true')
    args = parser.parse_args()
    for part in ('train', 'validation'):
        print(part, sum(1 for _ in examples(args.folder, part, args.allow_draft)), 'validated rows')
