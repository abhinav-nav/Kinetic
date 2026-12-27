"""A fresh process for each job. User data never supplies executable modules."""
import json
import os
import sys
import re
import zipfile
from .jobs import STORE, checksum, update, safe_message, transaction

def main(run):
    from .ingest import ingest, mapped_csv
    from .semantic import enrich
    from .policy import train
    folder=STORE/run
    with transaction() as db:
        row=db.execute("SELECT * FROM runs WHERE id=? AND status='running'",(run,)).fetchone()
    if not row:
        raise SystemExit(2)
    work=folder/"work"
    out=folder/"out"
    work.mkdir()
    out.mkdir()
    source=folder/("input."+row["suffix"]) if row["source"]=="upload" else row["source"]
    def stage(start,end,text):
        value=start
        def report(msg):
            nonlocal value
            if not update(run,"running",message=safe_message(msg),progress=value):
                raise SystemExit(2)
            value=min(end,value+1)
        report(text)
        return report
    checking=stage(6,26,"Checking state and action channels")
    if row["suffix"] == "kproject":
        from .portable import load_project,run_project
        bundle=load_project(source)
        if bundle["project"]["fit"]["epochs"] != row["epochs"]:
            raise ValueError("Set the epoch count in the project and submit the same count.")
        report=run_project(bundle,out,stage(43,93,"Replaying the project with its locked split"))
    else:
        data=mapped_csv(source,row["mapping"]) if row["mapping"] else ingest(source,work,checking,prepare=bool(row["live"]))
        # Check the full motion split before an optional billed step.
        if row["live"]:
            from .policy import _split
            _split(data["episodes"],len(data["states"]),len(data["actions"]),42)
        audit=enrich(data,work,stage(28,40,"Checking labels and recording quality"),live=bool(row["live"]))
        report=train(data,out,stage(43,93,"Fitting policies on the same split"),epochs=row["epochs"])
        report["semantic"]=audit
        report["input"]={"sha256":row["input_hash"],"source":row["source"],"provenance":data.get("provenance","")}
        if "originalIds" in data:
            report["input"]["originalIds"]=data["originalIds"]
    stage(95,97,"Verifying the exported checkpoint")
    from .predict import load, predict
    import numpy as np
    for key,name in (("curated","policy.npz"),("unfiltered","unfiltered.npz")):
        pred=predict(load(out/name),np.array(report["preview"]["states"]))
        if not np.allclose(pred,report["preview"][key],rtol=0.0002,atol=0.0001):
            raise ValueError("Saved policy could not reproduce the evaluation. No artifact was released.")
    (out/"metrics.json").write_text(json.dumps(report,allow_nan=False,indent=2)+"\n")
    names=["policy.npz","unfiltered.npz","metrics.json","model-card.md","predict.py"]
    if row["suffix"] == "kproject":
        names.extend(["project.json","review.json","instructions.json"])
    (out/"SHA256SUMS").write_text("".join(checksum(out/f)+"  "+f+"\n" for f in names))
    with zipfile.ZipFile(folder/"result.zip","w",compression=zipfile.ZIP_DEFLATED) as archive:
        for name in names+["SHA256SUMS"]:
            archive.write(out/name,name)

if __name__=="__main__":
    run=sys.argv[1]
    assert re.fullmatch("[a-f0-9]{32}",run)
    try:
        main(run)
    except ValueError as exc:
        (STORE/run/"error.txt").write_text(safe_message(exc))
        raise SystemExit(2)
    except Exception as exc:
        (STORE/run/"error.txt").write_text("Processing failed ("+type(exc).__name__+"). Check the dataset or contact the host.")
        raise
