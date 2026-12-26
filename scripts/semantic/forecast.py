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
                ep=ep[i], frame=arrays['frame_index'][i], row=i)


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


def selections(arrays, step, states, actions, groups, recoveries):
    """Select examples only after building features from observed motion."""
    batch = samples(arrays, step, states, actions)
    row = batch['row']
    inside = arrays['grip_action_mask'][row, step]
    ids = [g['grip_index'] for g in arrays['grips'] if g['verb'] == 'return']
    returns = inside & np.isin(arrays['grip_index'][row], ids)
    masks = dict(full=np.ones(len(row), dtype=bool), grip=inside, whole_recovery=np.isin(batch['ep'], recoveries),
                 place=inside & ~returns, return_grip=returns)
    group = np.array([groups[int(ep)] for ep in batch['ep']])
    return batch, group, masks


def select_batch(batch, mask):
    return {name: value[mask] for name, value in batch.items()}


def compare_models(train, test, train_mask, test_mask, returns_only=False):
    """Use one scoring scale from all fitting recordings, fixed across the five selectors."""
    a, sources, masks = train
    b, targets, tests = test
    if np.intersect1d(sources[train_mask], targets[test_mask]).size:
        raise ValueError('A training recording entered an evaluation fold')
    scale = a['y'][train_mask].std(axis=0)
    if np.any(scale < 1e-10):
        raise ValueError('A motion channel is constant in this fold. Include more recordings.')
    result = {}
    for name, mask in masks.items():
        rows = train_mask & mask
        if not rows.any():
            raise ValueError('No usable ' + name + ' windows in a fit. Include more recordings or shorten the horizon.')
        model = fit(select_batch(a, rows))
        predictions = predict(model, b['x'][test_mask], b['previous'][test_mask])
        error = (np.abs(predictions - b['y'][test_mask]) / scale).mean(axis=1)
        metrics = dict(trainWindows=int(rows.sum()), trainGroups=len(np.unique(sources[rows])))
        if returns_only:
            # One excluded recording, restricted to its return windows.
            metrics['mae'] = rounded(error.mean())
        else:
            for kind, selector in [('returns', 'return_grip'), ('placements', 'place'), ('full', 'full')]:
                keep = tests[selector][test_mask]
                selected = targets[test_mask]
                entries = []
                means = []
                for source in np.unique(selected[keep]):
                    group = keep & (selected == source)
                    means.append(error[group].mean())
                    entries.append(dict(episodes=np.unique(b['ep'][test_mask][group]).tolist(),
                                        windows=int(group.sum()), mae=rounded(means[-1])))
                metrics[kind] = dict(windows=int(keep.sum()), groups=len(entries), byRecording=entries,
                                     mae=rounded(np.mean(means)) if means else None)
        result[name] = metrics
    return result, [rounded(v) for v in scale]


def study_step(train, test, step, group_episodes):
    _, sources, masks = train
    _, _, tests = test
    return_sources = np.unique(sources[masks['return_grip']])
    if len(return_sources) < 2 or not tests['return_grip'].any():
        raise ValueError('Need usable return grips from at least two train recordings and one validation recording '
                         'at offset ' + str(step) + '. Include more examples or shorten the horizon.')
    heldout, scale = compare_models(train, test, masks['full'], tests['full'])
    folds = []
    for source in return_sources:
        # Remove all siblings before re-fitting, including pre-cut placements.
        outside = sources != source
        score = (~outside) & masks['return_grip']
        models, fold_scale = compare_models(train, train, outside, score, returns_only=True)
        folds.append(dict(excludedEpisodes=group_episodes[int(source)],
                          returnEpisodes=np.unique(train[0]['ep'][score]).tolist(),
                          windows=int(score.sum()), models=models, scale=fold_scale))
    sensitivity = {name: dict(mae=rounded(np.mean([f['models'][name]['mae'] for f in folds])),
                              improved=sum(f['models'][name]['mae'] < f['models']['full']['mae'] for f in folds))
                   for name in masks}
    return dict(step=step, scale=scale, heldout=heldout, folds=folds, sensitivity=sensitivity)


def grip_study(root, allow_draft=False):
    """Compare UR5 training selections without putting annotations into inference features."""
    from read_training import load_grips
    folder = Path(root)
    if not (folder / 'manifest.json').is_file():
        folder = folder / 'ur5'
    path = folder / 'manifest.json'
    manifest = json.loads(path.read_text(encoding='utf8'))
    if manifest['robot'] != 'ur5':
        raise ValueError('The grip study needs UR5 recordings with proposed returns and placements.')
    parts = [load_grips(folder, s, allow_draft) for s in ('train', 'validation')]
    if any(not len(a['episode_index']) for a in parts):
        raise ValueError('The grip study needs both train and validation episodes.')
    groups, by_source, episodes = {}, {}, {}
    for item in manifest['items']:
        if item['split'] == 'omit':
            continue
        index = by_source.setdefault(item['group'], len(by_source))
        groups[item['episode']] = index
        episodes.setdefault(index, []).append(item['episode'])
    history, horizon = parts[0]['state_row'].shape[1], parts[0]['action_row'].shape[1]
    if horizon < 2:
        raise ValueError('Choose at least two action steps for the grip study.')
    annotations = (folder / 'training/annotations.jsonl').read_text(encoding='utf8').splitlines()
    recoveries = [r['episode_index'] for r in map(json.loads, annotations)
                  if r['annotation']['proposed']['kind'] == 'recovery']
    states, actions = columns(manifest)
    state_idx = [manifest['states'].index(k) for k in states]
    action_idx = [manifest['actions'].index(k) for k in actions]
    scores = []
    for step in sorted({s for s in (1, 8, horizon - 1) if 0 < s < horizon}):
        train, test = [selections(a, step, state_idx, action_idx, groups, recoveries) for a in parts]
        scores.append(study_step(train, test, step, episodes))
    evidence = [dict(episode=g['episode_index'], split=g['split'], frame=g['frame'], order=g['order'],
                     color=g['color'], object=g['object'], first=g['first'], endExclusive=g['endExclusive'])
                for a in parts for g in a['grips'] if g['verb'] == 'return']
    fingerprints = {name: hashlib.sha256((folder / name).read_bytes()).hexdigest()
                    for name in ('manifest.json', 'train.csv', 'validation.csv', 'training/grips.jsonl',
                                 'training/annotations.jsonl')}
    return dict(version='kinetic.grip-study.v1', repo=manifest['repo'], revision=manifest['revision'],
                run=manifest['semantics']['run'], sha256=fingerprints, draft=manifest['draft'],
                fps=manifest['fps'], history=history, horizon=horizon, states=states, actions=actions, alpha=ALPHA,
                method='Fit the same ridge estimator to five training selections. Use states through t and the '
                       'previous command to predict XYZ at t + step. A grip requires both endpoints in that grip.',
                error='Absolute error divided by the full fitting set target standard deviation for each axis. '
                      'Average over axes and windows per recording, then equally over recordings. Lower is better.',
                folds='For each return recording in train, exclude its entire group and refit all five models. '
                      'Evaluate on its return windows only. No validation recordings participate in these folds.',
                limits='Retrospective slices from proposed labels and command timing. Grouping depends on the '
                       'supplied source IDs. Overlapping windows are correlated. No policy or hardware assessment.',
                returns=evidence, scores=scores)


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
    parser.add_argument('--grip-study', action='store_true', help='Compare five UR5 training selections on the same targets')
    dest = parser.add_mutually_exclusive_group()
    dest.add_argument('--output', type=Path, help='Create a new JSON report')
    dest.add_argument('--check', type=Path, help='Verify results against an existing JSON report')
    args = parser.parse_args()
    try:
        result = (grip_study if args.grip_study else report)(args.folder, args.allow_draft)
        text = json.dumps(result, indent=2, allow_nan=False) + '\n'
        if args.check:
            if not matches(result, json.loads(args.check.read_text(encoding='utf8'))):
                raise ValueError('Results differ from the saved forecast report')
            if args.grip_study:
                print('Verified five training selections at', len(result['scores']), 'offsets')
            else:
                print('Verified', sum(len(d['scores']) for d in result['datasets'].values()), 'held-out forecasts')
        elif args.output:
            with args.output.open('x', encoding='utf8') as out:
                out.write(text)
        else:
            print(text, end='')
    except (OSError, ValueError, KeyError, TypeError, np.linalg.LinAlgError) as exc:
        parser.error(str(exc))
