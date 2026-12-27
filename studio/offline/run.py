import json,hashlib,zipfile
from pathlib import Path
from studio.ingest import _Data, _rows, mapped_csv
from studio.policy import train
dest=Path('out')
if project_json:
    from studio.portable import run_project
    metrics=run_project(json.loads(project_json),dest)
elif review_json:
    if not reference or not holds:
        raise ValueError('Local decisions require the reviewed UR5 reference.')
    from studio.review import reviewed
    metrics=reviewed(dest,review_json,epochs)
elif reference:
    from studio.replay import run
    metrics=run(dest,holds=holds,epochs=epochs)
else:
    if columns:
        dataset=mapped_csv(Path(path),columns)
    else:
        data=_Data("Local demonstrations","Browser CSV or JSONL")
        data.add(_rows(Path(path)))
        dataset=data.finish()
    metrics=train(dataset,dest,print,epochs=epochs)
    metrics['input']={'sha256':hashlib.sha256(Path(path).read_bytes()).hexdigest(),'provenance':dataset['provenance']}
    if "originalIds" in dataset:
        metrics["input"]["originalIds"]=dataset["originalIds"]
(dest/'metrics.json').write_text(json.dumps(metrics,allow_nan=False,indent=2)+'\n')
names=['metrics.json','policy.npz','unfiltered.npz','model-card.md','predict.py']
if project_json:
    names.append('project.json')
if project_json or review_json:
    names.extend(['review.json','instructions.json'])
(dest/'SHA256SUMS').write_text(''.join(hashlib.sha256((dest/n).read_bytes()).hexdigest()+'  '+n+'\n' for n in names))
with zipfile.ZipFile('policies.zip','w',compression=zipfile.ZIP_DEFLATED) as z:
    for name in names+['SHA256SUMS']:
        z.write(dest/name,name)
