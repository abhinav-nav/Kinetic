"""Fit a CPU-only motion forecast on exported Kinetic arrays and evaluate held-out commands."""
import argparse
import hashlib
import json
from pathlib import Path

import numpy as np

from read_training import load_windows

ALPHA = 0.01
KEYS = ('ur5', 'so101', 'd1v1')


def columns(manifest):
    """Choose comparable continuous channels by name, preserving input array order."""
    if manifest['robot'] == 'ur5':
        actions = ['target_x', 'target_y', 'target_z']
        states = ['robot_x', 'robot_y', 'robot_z', 'q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'gripper']
    elif manifest['robot'] in ('so101_follower', 'so_follower', 'so101'):
        actions = ['shoulder_pan.pos', 'shoulder_lift.pos', 'elbow_flex.pos', 'wrist_flex.pos', 'wrist_roll.pos']
        states = actions + ['gripper.pos']
    else:
        raise ValueError('No motion forecast profile for this robot')
    for field, names in [('actions', actions), ('states', states)]:
        if any(manifest[field].count(name) != 1 for name in names):
            raise ValueError('Missing or ambiguous ' + field + ' for the forecast')
    return states, actions


def samples(arrays, step, states, actions):
    """All features end at t. The last available command is t-1. The target is t+step."""
    if step < 1 or step >= arrays['action_row'].shape[1]:
        raise ValueError('Select a future offset within the action window')
    ep = arrays['episode_index']
    keep = ~(arrays['state_is_pad'].any(axis=1) | arrays['action_is_pad'][:, step])
    keep &= (np.arange(len(ep)) > 0) & (ep == np.roll(ep, 1))
    i = np.flatnonzero(keep)
    if not len(i):
        raise ValueError('No valid windows. Include longer episodes on both sides of the split.')
    obs = arrays['state'][:, states][arrays['state_row'][i]].astype(np.float64)
    x = obs.reshape(len(i), -1)
    if obs.shape[1] > 1:
        x = np.column_stack((x, obs[:, -1] - obs[:, -2]))
    targets = arrays['action'][:, actions].astype(np.float64)
    return dict(x=x, previous=targets[i - 1], y=targets[arrays['action_row'][i, step]],
                ep=ep[i], frame=arrays['frame_index'][i])


def fit(train):
    # The objective is mean squared residual per training window plus ALPHA * ||W||².
    # Intercept, features, and scoring scales are all estimated on training windows alone.
    x = train['x']
    center, spread = x.mean(axis=0), x.std(axis=0)
    spread = np.where(spread > 1e-10, spread, 1.0)
    z = (x - center) / spread
    delta = train['y'] - train['previous']
    intercept = delta.mean(axis=0)
    gram = z.T @ z + ALPHA * len(z) * np.eye(z.shape[1])
    weights = np.linalg.solve(gram, z.T @ (delta - intercept))
    scale = train['y'].std(axis=0)
    if np.any(scale < 1e-10):
        raise ValueError('A motion channel is constant in train. Include a more varied training set.')
    return dict(center=center, spread=spread, weights=weights, intercept=intercept, scale=scale)


def predict(model, x, previous):
    z = (x - model['center']) / model['spread']
    return previous + model['intercept'] + z @ model['weights']


def rounded(x):
    return round(float(x), 7)


def score(train, test, groups, names, step):
    model = fit(train)
    output = predict(model, test['x'], test['previous'])
    error = np.abs(output - test['y']) / model['scale']
    hold = np.abs(test['previous'] - test['y']) / model['scale']
    by_group = {}
    for i, episode in enumerate(test['ep']):
        by_group.setdefault(groups[int(episode)], []).append(i)
    units = []
    for idx in by_group.values():
        units.append(dict(episodes=sorted(set(map(int, test['ep'][idx]))), windows=len(idx),
                          ridge=rounded(error[idx].mean()), hold=rounded(hold[idx].mean())))
    ridge = np.mean([error[idx].mean() for idx in by_group.values()])
    baseline = np.mean([hold[idx].mean() for idx in by_group.values()])
    # One inspectable high-error case. The landing page links to these exact frames.
    i = int(error.mean(axis=1).argmax())
    j = int(error[i].argmax())
    worst = dict(episode=int(test['ep'][i]), anchor=int(test['frame'][i]),
                 target=int(test['frame'][i]) + step, channel=names[j],
                 held=rounded(test['previous'][i, j]), forecast=rounded(output[i, j]),
                 recorded=rounded(test['y'][i, j]), meanError=rounded(error[i].mean()))
    return dict(step=step, trainWindows=len(train['ep']), validationWindows=len(test['ep']),
                trainGroups=len({groups[int(n)] for n in train['ep']}), validationGroups=len(units),
                ridge=rounded(ridge), hold=rounded(baseline),
                reductionPct=rounded(100 * (1 - ridge / baseline)) if baseline > 1e-10 else None,
                groupsImproved=sum(u['ridge'] < u['hold'] for u in units), groups=units,
                scale=[rounded(x) for x in model['scale']], worst=worst)


def evaluate(folder, allow_draft=False):
    folder = Path(folder)
    path = folder / 'manifest.json'
    manifest = json.loads(path.read_text(encoding='utf8'))
    parts = [load_windows(folder, s, allow_draft) for s in ('train', 'validation')]
    states, actions = columns(manifest)
    state_idx = [manifest['states'].index(k) for k in states]
    action_idx = [manifest['actions'].index(k) for k in actions]
    groups = {c['episode']: c['group'] for c in manifest['items'] if c['split'] != 'omit'}
    history = parts[0]['state_row'].shape[1]
    horizon = parts[0]['action_row'].shape[1]
    if horizon < 2:
        raise ValueError('Choose at least two action steps to forecast a future command.')
    if any(not len(part['episode_index']) for part in parts):
        raise ValueError('The motion forecast needs both train and validation episodes.')
    steps = sorted({s for s in (1, 8, horizon - 1) if 0 < s < horizon})
    scores = []
    for step in steps:
        train, test = [samples(part, step, state_idx, action_idx) for part in parts]
        if {groups[int(i)] for i in train['ep']} & {groups[int(i)] for i in test['ep']}:
            raise ValueError('A training recording entered validation')
        scores.append(score(train, test, groups, actions, step))
    return dict(repo=manifest['repo'], revision=manifest['revision'], run=manifest['semantics']['run'],
                manifestSha256=hashlib.sha256(path.read_bytes()).hexdigest(), draft=manifest['draft'],
                groupUnit='recording' if all(g.startswith('source:') for g in groups.values()) else
                          'episode' if all(g.startswith('episode:') for g in groups.values()) else 'mixed',
                fps=manifest['fps'], history=history, horizon=horizon, states=states, actions=actions, scores=scores)


def report(root, allow_draft=False):
    root = Path(root)
    if (root / 'manifest.json').is_file():
        sets = {'local': evaluate(root, allow_draft)}
    else:
        sets = {k: evaluate(root / k, allow_draft) for k in KEYS}
    return dict(version='kinetic.forecast.v1', alpha=ALPHA,
                method='Predict the change from the command at t-1 using states through t and the last state difference when available. Fit a separate ridge regression per dataset and offset.',
                hold='Predict the command at t-1 unchanged.',
                error='Mean absolute error per channel in training target standard deviations. Average over channels and valid anchors within each validation group, then equally over groups. Lower is better.',
                limits='Offline diagnostic on selected recordings. No images, label text, task IDs or future observations as inputs. No evidence of improved policies, robot success or causal gains from labelling.',
                datasets=sets)


def matches(actual, expected):
    if isinstance(actual, dict):
        return (isinstance(expected, dict) and actual.keys() == expected.keys() and
                all(matches(actual[k], expected[k]) for k in actual))
    if isinstance(actual, list):
        return (isinstance(expected, list) and len(actual) == len(expected) and
                all(matches(a, b) for a, b in zip(actual, expected)))
    if isinstance(actual, float) and isinstance(expected, float):
        return abs(actual - expected) <= 1e-6
    return type(actual) is type(expected) and actual == expected


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path, help='Extracted dataset or combined draft root')
    parser.add_argument('--allow-draft', action='store_true', help='Inspect pending data for diagnostics only')
    dest = parser.add_mutually_exclusive_group()
    dest.add_argument('--output', type=Path, help='Create a new JSON report')
    dest.add_argument('--check', type=Path, help='Verify results against an existing JSON report')
    args = parser.parse_args()
    try:
        result = report(args.folder, args.allow_draft)
        text = json.dumps(result, indent=2, allow_nan=False) + '\n'
        if args.check:
            if not matches(result, json.loads(args.check.read_text(encoding='utf8'))):
                raise ValueError('Results differ from the saved forecast report')
            print('Verified', sum(len(d['scores']) for d in result['datasets'].values()), 'held-out forecasts')
        elif args.output:
            with args.output.open('x', encoding='utf8') as out:
                out.write(text)
        else:
            print(text, end='')
    except (OSError, ValueError, KeyError, TypeError, np.linalg.LinAlgError) as exc:
        parser.error(str(exc))
