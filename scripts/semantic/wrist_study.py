"""Check a Kinetic wrist comparison against an extracted split with NumPy.

Place beside the matching trusted forecast.py and read_training.py, or run
from Kinetic source. This script never imports code from the folder argument.
"""
import argparse
import json
import math
from pathlib import Path

import numpy as np

from forecast import columns, fit, predict, report, rounded, samples, select_batch
from read_training import load_grips


def impacts(folder, items, minimum):
    """Use whole-episode annotations, even if a trim removed part of a grip."""
    omitted, retained = [], []
    with (folder / 'training/annotations.jsonl').open(encoding='utf8') as stream:
        for line in stream:
            lab = json.loads(line)
            ep = lab['episode_index']
            ann, earlier = lab['annotation'], lab.get('prior_grips')
            displacement = ann['window']['scene']['choice'] if earlier else None
            evidence = []
            for event in ann['events']:
                color = event['color']
                evidence.append((ep, event))
                if earlier and displacement in (color, 'both'):
                    evidence.extend((earlier['episode_index'], e) for e in earlier['events']
                                    if e['color'] == color and e['open'] - e['close'] >= 5)
            candidates = []
            for source, event in evidence:
                model = event['model']
                value = model['probabilities'][event['color']]
                if type(value) not in (float, int) or not 0 <= value <= 1:
                    raise ValueError('Invalid colour score')
                candidates.append(dict(episode=source, frame=event['frame'], id=model['id'],
                                       color=event['color'], score=value))
            weakest = min(candidates, key=lambda e: e['score'])
            if weakest['score'] < minimum:
                item = items[ep]
                rows = omitted if item['split'] == 'train' else retained
                rows.append(dict(episode=ep, split=item['split'], rows=item['rows'],
                                 kind=ann['proposed']['kind'], weakest=weakest))
    for part in (omitted, retained):
        part.sort(key=lambda e: (e['weakest']['score'], e['episode']))
    return omitted, retained


def paired(train, test, groups, step, excluded):
    kept = select_batch(train, ~np.isin(train['ep'], excluded))
    if not len(kept['ep']):
        raise ValueError('No training windows remain')
    base = fit(train)
    units = {}
    for i, ep in enumerate(test['ep']):
        units.setdefault(groups[int(ep)], []).append(i)

    def errors(model):
        pred = predict(model, test['x'], test['previous'])
        err = np.abs(pred - test['y']) / base['scale']
        return np.array([err[idx].mean() for idx in units.values()])

    original, stricter = errors(base), errors(fit(kept))
    a, b = original.mean(), stricter.mean()
    rows = [dict(episodes=sorted(set(map(int, test['ep'][idx]))), windows=len(idx),
                 current=rounded(x), stricter=rounded(y), difference=rounded(y-x))
            for idx, x, y in zip(units.values(), original, stricter)]
    return dict(step=step, current=rounded(a), stricter=rounded(b),
                relativeChangePct=rounded(100*(b/a-1)) if a > 1e-10 else None,
                trainWindows=len(train['ep']), keptWindows=len(kept['ep']),
                trainGroups=len({groups[int(ep)] for ep in train['ep']}),
                keptGroups=len({groups[int(ep)] for ep in kept['ep']}),
                validationWindows=len(test['ep']), validationGroups=len(rows),
                scale=list(map(rounded, base['scale'])), groups=rows,
                better=int((stricter < original-1e-10).sum()), worse=int((stricter > original+1e-10).sum()))


def compute(folder, minimum, allow_draft=False):
    if type(minimum) is not float or minimum not in (.85, .90, .95, .98, .99):
        raise ValueError('Unknown wrist minimum')
    folder = Path(folder)
    manifest = json.loads((folder / 'manifest.json').read_bytes())
    parts = [load_grips(folder, split, allow_draft) for split in ('train', 'validation')]
    current = report(folder, allow_draft)
    baseline = current['datasets']['local']
    items = {i['episode']: i for i in manifest['items'] if i['split'] != 'omit'}
    omitted, retained = impacts(folder, items, minimum)
    excluded = sorted(i['episode'] for i in omitted)
    groups = {ep: item['group'] for ep, item in items.items()}
    states, actions = columns(manifest)
    si = [manifest['states'].index(name) for name in states]
    ai = [manifest['actions'].index(name) for name in actions]
    scores = []
    for row in baseline['scores']:
        step = row['step']
        train, test = [samples(part, step, si, ai) for part in parts]
        scores.append(paired(train, test, groups, step, excluded))
    keys = ['manifestSha256', 'run', 'draft', 'history', 'horizon', 'groupUnit', 'fps', 'actions']
    return dict(version='kinetic.wrist-study.v1', **{key: baseline[key] for key in keys},
                method=current['method'], alpha=current['alpha'],
                selection='Skip training episodes below the chosen colour minimum on any current or matching return witness wrist frame. Validation stays fixed.',
                metric='Macro mean absolute command error in units of the original training target SD. Negative change means lower error.',
                limits='Exploratory offline diagnostic. Scores do not measure grasp or robot success. The split is unchanged.',
                minimum=minimum, excludedRows=sum(i['rows'] for i in omitted), excludedTrain=excluded,
                omittedTraining=omitted, unchangedValidationBelowMinimum=retained, scores=scores)


def matches(actual, expected):
    if isinstance(actual, dict):
        return (isinstance(expected, dict) and actual.keys() == expected.keys()
                and all(matches(v, expected[k]) for k, v in actual.items()))
    if isinstance(actual, list):
        return (isinstance(expected, list) and len(actual) == len(expected)
                and all(matches(a, b) for a, b in zip(actual, expected)))
    if isinstance(actual, float):
        # JavaScript serializes whole-valued measurements without a decimal point.
        return type(expected) in (float, int) and math.isclose(actual, expected, abs_tol=1e-6, rel_tol=0)
    return type(actual) is type(expected) and actual == expected


def verify(folder, path, allow_draft=False):
    path = Path(path)
    if path.stat().st_size > 2_000_000:
        raise ValueError('Comparison is too large')
    saved = json.loads(path.read_bytes())
    actual = compute(folder, saved['minimum'], allow_draft)
    if (not matches(actual, saved) or
            any(actual[k] != saved[k] for k in ('minimum', 'alpha', 'omittedTraining', 'unchangedValidationBelowMinimum'))):
        raise ValueError('Wrist comparison does not match the split, evidence or refitted scores')
    return actual


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path, help='Extracted semantic dataset with training arrays')
    parser.add_argument('--check', type=Path, required=True, help='Saved kinetic-wrist-study.json')
    parser.add_argument('--allow-draft', action='store_true', help='Inspect unreviewed data for diagnostics only')
    args = parser.parse_args()
    try:
        result = verify(args.folder, args.check, args.allow_draft)
        print('Verified wrist minimum', result['minimum'], 'at', len(result['scores']), 'offsets.')
        for row in result['scores']:
            print('+', row['step'], 'current', row['current'], 'stricter', row['stricter'],
                  'fixed validation windows', row['validationWindows'])
    except (OSError, ValueError, KeyError, IndexError, TypeError, OverflowError, RecursionError) as error:
        parser.error(str(error))
