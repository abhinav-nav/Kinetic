"""Fit on public telemetry with the saved decisions from one Sarvam run."""
import argparse
import hashlib
import json
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent

def load(holds=True, root=HERE):
    m = json.loads((root/'decisions.json').read_text())
    path = root/'ur5.npz'
    if hashlib.sha256(path.read_bytes()).hexdigest() != m['telemetrySHA256']:
        raise ValueError('The reference telemetry does not match the review manifest.')
    with np.load(path, allow_pickle=False) as archive:
        x, y = archive['state'], archive['action']
    episodes, start = [], 0
    for ep in m['episodes']:
        stop = start + ep['frames']
        episodes.append(dict(id=ep['id'], group=ep['group'], hold=ep['hold'] if holds else '',
                             state=x[start:stop], action=y[start:stop]))
        start = stop
    if start != len(x) or len(y) != start:
        raise ValueError('The episode boundaries do not match the reference data.')
    return dict(name='UR5 two-object sorting', episodes=episodes, states=m['states'], actions=m['actions'],
                fps=m['fps'], provenance=m['dataset']+' @ '+m['revision']+' · '+m['license']), m

def run(dest, *, holds=True, epochs=20, progress=print):
    from studio.policy import train
    data,m=load(holds)
    metrics=train(data, dest, progress, epochs=epochs)
    if metrics['split'] != m['split']:
        raise ValueError('Reference split changed. Check source groups and seed.')
    metrics['input']={'sha256':m['telemetrySHA256'],'provenance':data['provenance']}
    metrics['review']={'mode':'saved' if holds else 'motion-only','liveRequests':0,
                       'referenceResponses':m['modelResponses'],
                       'appliedHolds':[e['id'] for e in data['episodes'] if e['hold'] and e['id'] in m['split']['train']],
                       'decisions':m['episodes'] if holds else []}
    return metrics

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('out', type=Path)
    p.add_argument('--motion-only', action='store_true')
    args=p.parse_args()
    if args.out.exists() and any(args.out.iterdir()):
        p.error("Choose an empty directory.")
    result=run(args.out, holds=not args.motion_only)
    (args.out/'metrics.json').write_text(json.dumps(result,allow_nan=False,indent=2)+'\n')
    for k in ['unfiltered','curated']:
        print(k, result['models'][k]['nmae'])
