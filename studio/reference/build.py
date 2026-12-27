"""Produce the public UR5 exercise from the pinned EvntCN input and the completed Kinetic run."""
import hashlib
import json
from pathlib import Path
import sys
import tempfile

import numpy as np
from studio.ingest import ingest
from studio.policy import train

HERE = Path(__file__).resolve().parent

def build(source, metrics):
    field = json.loads((HERE.parents[1] / 'public/assets/field-ur5.json').read_text())
    report = json.loads(metrics.read_text())
    log = report['semantic']
    if log['mode'] != 'live' or log['successfulCalls'] != 149 or report['counts']['frames'] != 20613:
        raise ValueError("Use the complete 53-episode reference run.")
    with source.open('rb') as f:
        if hashlib.file_digest(f, 'sha256').hexdigest() != report['input']['sha256']:
            raise ValueError("Archive does not match this policy report.")
    with tempfile.TemporaryDirectory() as tmp:
        data = ingest(source, Path(tmp), print)
        choices = {item['episode']: item for item in log['decisions']}
        for ep in data['episodes']:
            ep['hold'] = choices[ep['id']]['hold']
        confirmed = train(data, Path(tmp) / 'out', lambda msg: None, epochs=20)
        if confirmed['counts'] != report['counts'] or confirmed['split'] != report['split']:
            raise ValueError('The training selection changed.')
        for k in ['curated','unfiltered']:
            np.testing.assert_allclose(confirmed['models'][k]['nmae'], report['models'][k]['nmae'], atol=.0001)
        lengths = [len(e['action']) for e in data['episodes']]
        if lengths != [e['frames'] for e in field['episodes']]:
            raise ValueError('Episodes differ from the camera manifest.')
        np.savez_compressed(HERE/'ur5.npz',**{name:np.concatenate([e[name] for e in data['episodes']]) for name in ['state','action']})
        manifest = dict(dataset=field['repo'], revision=field['revision'], license='CC BY 4.0',
            telemetrySHA256=hashlib.sha256((HERE/'ur5.npz').read_bytes()).hexdigest(),
            fps=data['fps'], states=data['states'], actions=data['actions'], split=report['split'],
            referenceErrors={k:v['nmae'] for k,v in report['models'].items()},
            modelResponses=log['modelCalls'], episodes=[])
        for e,n in zip(data['episodes'],lengths):
            choice=choices[e['id']]
            manifest['episodes'].append(dict(id=e['id'], group=e['group'], frames=n,
                **{key:choice[key] for key in ['kind','instruction','hold','picks','supported','comparison','displacement'] if key in choice}))
        (HERE/'decisions.json').write_text(json.dumps(manifest,indent=2,ensure_ascii=False)+'\n')

if __name__ == '__main__':
    build(Path(sys.argv[1]),Path(sys.argv[2]))
