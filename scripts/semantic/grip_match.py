"""Check validation-to-training grip matches on a semantic split using Python 3.10+."""
import argparse
import hashlib
import json
import math
from pathlib import Path

from read_training import examples

INTERVALS = 32
FIELDS = ('order', 'verb', 'object', 'color', 'frame', 'first', 'endExclusive',
          'split', 'review', 'wrist_id', 'boundary')


def descriptor(grip, states, axes):
    """Linearly sample the retained trajectory. Do not extend beyond actual endpoints."""
    ep = grip['episode_index']
    segment = dict(episode=ep, **{k: grip[k] for k in FIELDS})
    first, last = grip['first'], grip['endExclusive'] - 1
    curve = []
    for i in range(INTERVALS + 1):
        x = (last-first) * i / INTERVALS
        frame = first + int(x)
        a, b = states[ep, frame], states[ep, min(frame+1, last)]
        curve.extend(a[k]+(x-int(x))*(b[k]-a[k]) for k in axes)
    return segment, curve


def ranks(query, training, groups, arm):
    def task(g):
        return g['verb'], g['color'], g['object']
    segment, curve = query
    closest, same = None, None
    support = set()
    for other, path in training:
        if groups[other['episode']] == groups[segment['episode']]:
            raise ValueError('A training recording entered validation')
        total = 0.
        for v, w in zip(curve, path, strict=True):
            total += (v-w)*(v-w)
        distance = math.sqrt(total / (INTERVALS+1 if arm else len(curve)))
        if not math.isfinite(distance):
            raise ValueError('Invalid motion values')
        if closest is None or distance < closest['distance']:
            closest = dict(segment=other, distance=distance)
        if task(other) == task(segment):
            support.add(groups[other['episode']])
            if same is None or distance < same['distance']:
                same = dict(segment=other, distance=distance)
    agrees = task(closest['segment']) == task(segment) if closest else None
    return dict(query=segment, closest=closest, same=same, support=len(support), agrees=agrees)


def compute(folder, allow_draft=False):
    base = Path(folder)
    manifest = (base / 'manifest.json').read_bytes()
    m = json.loads(manifest)
    groups = {i['episode']: i['group'] for i in m['items'] if i['split'] != 'omit'}
    arm = m['robot'] == 'ur5'
    channels = ['robot_x', 'robot_y', 'robot_z'] if arm else [
        'shoulder_pan.pos', 'shoulder_lift.pos', 'elbow_flex.pos', 'wrist_flex.pos', 'wrist_roll.pos']
    if not arm and m['robot'] not in ('so101_follower', 'so_follower', 'so101'):
        raise ValueError('Unsupported robot')
    if any(m['states'].count(c) != 1 for c in channels):
        raise ValueError('Missing or ambiguous state channels')
    axes = [m['states'].index(k) for k in channels]
    # The matching reader validates reviews, earlier evidence, grip boundaries,
    # frame identities and both CSVs. Keep the original CSV precision.
    states = {(r['episode_index'], r['frame_index']): r['state']
              for split in ('train', 'validation') for r in examples(base, split, allow_draft)}
    if len(states) > 25000:
        raise ValueError('Expected at most 25,000 states')
    with (base / 'training/grips.jsonl').open(encoding='utf8') as stream:
        grips = [descriptor(json.loads(line), states, axes) for line in stream]
    train = [g for g in grips if g[0]['split'] == 'train']
    matches = [ranks(g, train, groups, arm) for g in grips if g[0]['split'] == 'validation']
    return dict(version='kinetic.grip-match.v1', manifestSha256=hashlib.sha256(manifest).hexdigest(),
                run=m['semantics']['run'], draft=m['draft'], robot=m['robot'], channels=channels, points=INTERVALS+1,
                groupUnit='recording' if all(g.startswith('source:') for g in groups.values()) else
                'episode' if all(g.startswith('episode:') for g in groups.values()) else 'mixed',
                metric='RMS Euclidean position distance' if arm else 'RMS joint difference',
                method='Linearly interpolate retained states at uniform fractions from first through last sample. Compare each validation grip to training grips only. Exact ties use export order.',
                task='Same verb, colour and object. Support counts distinct training groups.',
                limits='Source units. Duration, tool orientation on UR5, scene content and grasp success are outside this metric.',
                training=len(train), validation=len(matches),
                disagreements=sum(r['agrees'] is False for r in matches),
                missing=sum(r['same'] is None for r in matches), matches=matches)


def equivalent(a, b):
    if isinstance(a, dict):
        return isinstance(b, dict) and a.keys() == b.keys() and all(equivalent(v, b[k]) for k, v in a.items())
    if isinstance(a, list):
        return isinstance(b, list) and len(a) == len(b) and all(equivalent(x, y) for x, y in zip(a, b))
    if isinstance(a, float):
        return type(b) in (int, float) and math.isclose(a, b, rel_tol=1e-10, abs_tol=1e-10)
    return type(a) is type(b) and a == b


def verify(folder, check, allow_draft=False):
    if Path(check).stat().st_size > 12 * 1024 * 1024:
        raise ValueError('Comparison report too large')
    expected = json.loads(Path(check).read_bytes())
    result = compute(folder, allow_draft)
    if not equivalent(result, expected):
        raise ValueError('Grip matches differ. Check the manifest, labels, evidence frames and trajectory rows.')
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    parser.add_argument('--check', type=Path, required=True)
    parser.add_argument('--allow-draft', action='store_true')
    args = parser.parse_args()
    try:
        result = verify(args.folder, args.check, args.allow_draft)
        print('Verified', result['validation'], 'validation grips against', result['training'], 'training grips.')
        print('Closest paths with a different task', result['disagreements'])
        print('Without same-task training support', result['missing'])
    except (OSError, ValueError, KeyError, IndexError, TypeError, OverflowError, RecursionError) as error:
        parser.error(str(error))
