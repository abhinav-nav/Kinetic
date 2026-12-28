"""Single-host Kinetic ASGI service. Run one app process per persistent volume."""
import asyncio
import contextlib
import fcntl
import hashlib
import json
import os
import re
import secrets
import shutil
import threading
import time
from urllib.parse import urlsplit
from pathlib import Path
from fastapi import FastAPI, Request, Response, HTTPException
from fastapi.responses import FileResponse, JSONResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles
from fastapi.exceptions import RequestValidationError
from . import jobs as q

SITE=q.ROOT / ".runtime/public-build/site"
WEB=q.ROOT / ".runtime/studio-web"
ORIGIN=os.environ.get("KINETIC_ORIGIN","").rstrip("/")
COOKIE="kinetic_workspace"
CSP=("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
     "img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self' blob:; "
     "connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")

@contextlib.asynccontextmanager
async def lifespan(app):
    os.umask(0o077)
    q.STORE.mkdir(exist_ok=True,parents=True)
    with (q.STORE/"service.lock").open("ab") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        q.CONTROL.clear()
        q.init()
        with q.transaction() as db:
            stale=db.execute("SELECT id FROM runs WHERE status IN ('failed','cancelled')").fetchall()
        for row in stale:
            shutil.rmtree(q.STORE/row[0],ignore_errors=True)
        threads=[threading.Thread(target=q.loop,args=(i,),daemon=True) for i in range(q.WORKERS)]
        for t in threads:
            t.start()
        try:
            yield
        finally:
            q.CONTROL.set()
            for t in threads:
                await asyncio.to_thread(t.join,12)

app=FastAPI(title="Kinetic Policy API",version="1.0.0",lifespan=lifespan,docs_url=None,redoc_url=None)

@app.middleware("http")
async def protect(request,call_next):
    host=request.headers.get("host","").lower()
    allowed=(host==urlsplit(ORIGIN).netloc.lower() if ORIGIN else bool(
        re.fullmatch(r"(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?",host)))
    origin=request.headers.get("origin")
    local_origin="http://"+host
    bad_origin=origin is not None and origin!=(ORIGIN or local_origin)
    if not allowed or bad_origin or (request.headers.get("sec-fetch-site")=="cross-site" and request.url.path.startswith("/v1/")):
        return JSONResponse({"detail":"Use the configured Kinetic address."},403)
    if request.method not in ("HEAD","GET") and request.headers.get("x-kinetic")!="1":
        return JSONResponse({"detail":"Expected the Kinetic request header."},403)
    response=await call_next(request)
    response.headers.update({"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",
        "Content-Security-Policy":CSP,"Referrer-Policy":"no-referrer","X-Frame-Options":"DENY",
        "Permissions-Policy":"camera=(), microphone=(), geolocation=()"})
    return response

@app.exception_handler(RequestValidationError)
async def invalid(request,exc):
    return JSONResponse({"detail":"Check the run settings and try again."},422)

def rate(key,n,period=3600):
    now=int(time.time())
    with q.transaction(True) as db:
        row=db.execute("SELECT stamp,n FROM limits WHERE key=?",(key,)).fetchone()
        if row and row["stamp"]>now-period:
            if row["n"]>=n:
                raise HTTPException(429,"Too many requests. Please wait and try again.")
            db.execute("UPDATE limits SET n=n+1 WHERE key=?",(key,))
        else:
            db.execute("INSERT OR REPLACE INTO limits VALUES (?,?,1)",(key,now))

def token(request):
    auth=request.headers.get("authorization")
    return auth.removeprefix("Bearer ") if auth is not None else request.cookies.get(COOKIE,"")

def authorize(request):
    raw=token(request)
    if re.fullmatch("kin_[a-zA-Z0-9_-]{43}",raw):
        owner=q.digest(raw)
        with q.transaction() as db:
            if db.execute("SELECT 1 FROM workspaces WHERE owner=? AND expires>?",(owner,int(time.time()))).fetchone():
                return owner
    raise HTTPException(401,"Workspace key is invalid or has expired.")

def row_for(run,owner):
    with q.transaction() as db:
        row=db.execute("SELECT * FROM runs WHERE id=? AND owner=?",(run,owner)).fetchone()
    if not row:
        raise HTTPException(404,"Run unavailable in this workspace.")
    return row

def view(row):
    return {key:row[key] for key in ("id","name","source","epochs","live","size","created","completed",
           "status","progress","message","sha256","input_hash","saved")}

@app.head("/healthz",include_in_schema=False)
@app.get("/healthz")
def health():
    with q.transaction() as db:
        db.execute("SELECT 1")
    return Response("ok",media_type="text/plain")

@app.post("/v1/session")
def session(request:Request,response:Response):
    """Issue a browser workspace or reconnect with a bearer key."""
    raw=token(request)
    now=int(time.time())
    try:
        owner=authorize(request)
    except HTTPException:
        if "authorization" in request.headers:
            raise
        rate("sessions:"+q.digest(request.client.host if request.client else "remote"),120)
        raw="kin_"+secrets.token_urlsafe(32)
        owner=q.digest(raw)
        with q.transaction(True) as db:
            db.execute("INSERT INTO workspaces VALUES (?,?)",(owner,now+q.TTL))
    with q.transaction(True) as db:
        db.execute("UPDATE workspaces SET expires=? WHERE owner=?",(now+q.TTL,owner))
    response.set_cookie(COOKIE,raw,max_age=q.TTL,httponly=True,secure=ORIGIN.startswith("https:"),
                        samesite="lax",path="/")
    return {"workspace":owner[:10],"managed":q.PROVIDER,"retentionDays":7,"maxUpload":q.MAX_UPLOAD}

@app.post("/v1/key")
def key(request:Request):
    """Explicitly request the workspace credential for transfer or SDK use."""
    authorize(request)
    return {"key":token(request)}

@app.post("/v1/logout")
def logout(response:Response):
    response.delete_cookie(COOKIE,path="/")
    return {"signedOut":True}

@app.get("/v1/runs")
def runs(request:Request):
    owner=authorize(request)
    with q.transaction() as db:
        rows=db.execute("SELECT * FROM runs WHERE owner=? ORDER BY created DESC,rowid DESC",(owner,)).fetchall()
    return {"runs":[view(r) for r in rows]}

@app.get("/v1/runs/{run}")
def get(run:str,request:Request):
    row=row_for(run,authorize(request))
    return view(row)

@app.get("/v1/capabilities")
def capabilities(request: Request):
    authorize(request)
    return dict(formats=["csv","jsonl","parquet","zip","hf","kinetic.project.v1"], maxBytes=q.MAX_UPLOAD,
                projectBytes=64<<20, projectRows=60000, projectAxes=32, projectEpisodes=500,
                maxRows=500000,maxAxes=128,epochs=[2,60],operations=["run","status","cancel","predict","download","delete"])


@app.post("/v1/runs",status_code=202)
async def submit(request:Request,source:str="upload",format:str="",name:str="",epochs:int=20,live:bool=False,
                 consent:bool=False,save:bool=False,columns:str="",reuse:str=""):
    """Send a file as the raw request body, or name a public data source."""
    owner=authorize(request)
    if not 2<=epochs<=60:
        raise HTTPException(400,"Select 2–60 epochs.")
    source=source.strip()
    if source.startswith("https://huggingface.co/datasets/"):
        source="hf:"+source.split("/datasets/",1)[1].rstrip("/")
    if not re.fullmatch(r"(upload|example:(?:ur5|so101|d1v1)|hf:[A-Za-z0-9_][\w.-]{0,95}/[A-Za-z0-9_][\w.-]{0,95}(?:@[0-9a-f]{40})?)",source,re.ASCII):
        raise HTTPException(400,"Use a public Hugging Face dataset ID such as owner/dataset.")
    length=request.headers.get("content-length","0")
    size=int(length) if re.fullmatch(r"[0-9]{1,12}",length) else -1
    original=None
    if reuse:
        if source!="upload" or size or format or live or save or columns:
            raise HTTPException(400,"Reuse is for saved motion data only. Do not send additional input.")
        original=row_for(reuse,owner)
        if original["status"]!="ready" or not original["saved"]:
            raise HTTPException(409,"This run has no saved dataset.")
        size,format,columns=original["size"],original["suffix"],original["mapping"]
        name=name or original["name"][:68]+" · Refit"
    if source=="upload":
        if format not in ("csv","jsonl","parquet","zip","kproject"):
            raise HTTPException(400,"Use CSV, JSONL, Parquet, ZIP or a Kinetic project.")
        if format=="kproject" and (size>64<<20 or live or save or reuse):
            raise HTTPException(422,"Submit a project up to 64 MiB as a standalone run.")
        if not 0<size<=q.MAX_UPLOAD:
            raise HTTPException(413,"Select a nonempty file up to 1 GiB with a known size.")
    elif size!=0 or format:
        raise HTTPException(400,"Do not send files for a hosted data source.")
    if columns and (format!="csv" or not re.fullmatch(r"[esafgtrp-]{3,512}",columns) or
            columns.count("e")!=1 or any(columns.count(c)>1 for c in "fgtrp") or "s" not in columns or "a" not in columns):
        raise HTTPException(400,"Assign an episode ID, at least one state and one action. Use each metadata role once.")
    if save and source!="upload":
        raise HTTPException(400,"Only an uploaded dataset can be saved.")
    if live:
        if not q.PROVIDER:
            raise HTTPException(403,"Managed labelling is off on this host. Train with motion only.")
        if not consent or source!="upload" or format!="zip":
            raise HTTPException(400,"Managed labels require a recording ZIP and explicit consent to share selected evidence.")
    name=" ".join(name.split())[:80] or ({"example:ur5":"UR5 · Two-object sort","example:so101":"SO-101 · Red cube",
        "example:d1v1":"SO-101 · Blue cube","upload":"My demonstrations"}.get(source,source[3:]))
    rate("submit:"+owner,30)
    now=int(time.time())
    run=secrets.token_hex(16)
    with q.transaction(True) as db:
        count,volume=db.execute("SELECT count(*),coalesce(sum(size),0) FROM runs WHERE status IN ('receiving','queued','running','stopping')").fetchone()
        retained,owned=db.execute("SELECT coalesce(sum(size),0), coalesce(sum(CASE WHEN owner=? THEN size ELSE 0 END),0) FROM runs WHERE saved=1 AND status IN ('ready','receiving','queued','running')",(owner,)).fetchone()
        if save and owned+size>2*q.MAX_UPLOAD:
            raise HTTPException(413,"This workspace can keep up to 2 GiB of saved datasets. Delete a saved run or train without saving.")
        if count>=q.MAX_JOBS or size+volume+retained>q.MAX_DISK or shutil.disk_usage(q.STORE).free<volume+size+1024**3:
            raise HTTPException(503,"The training queue is full. Please try again later.")
        if db.execute("SELECT count(*) FROM runs WHERE owner=? AND status IN ('receiving','queued','running','stopping')",(owner,)).fetchone()[0]>=3:
            raise HTTPException(429,"Wait for an active run to finish.")
        if db.execute("SELECT count(*) FROM runs WHERE owner=?",(owner,)).fetchone()[0]>=50:
            raise HTTPException(429,"This workspace has 50 runs. Delete older runs first.")
        if live:
            n=db.execute("SELECT count(*) FROM reservations WHERE stamp>?",(now-86400,)).fetchone()[0]
            if n>=q.LIVE_DAILY:
                raise HTTPException(429,"The host's managed labelling allowance is full. Train without new labels.")
            db.execute("INSERT INTO reservations VALUES (?,?)",(owner,now))
        db.execute("""INSERT INTO runs(id,owner,name,source,suffix,epochs,live,size,created,status,message,progress,saved,mapping)
                    VALUES(?,?,?,?,?,?,?,?,?,'receiving','Receiving data',1,?,?)""",
                    (run,owner,name,source,format,epochs,int(live),size,now,int(save),columns))
    root=q.STORE/run
    try:
        root.mkdir(mode=0o700)
        input_hash=""
        if original:
            target=root/("input."+format)
            try:
                os.link(q.STORE/original["id"]/target.name,target)
            except FileNotFoundError:
                raise HTTPException(409,"The saved dataset has expired or was deleted.")
            input_hash=await asyncio.to_thread(q.checksum,target)
            if input_hash!=original["input_hash"]:
                raise HTTPException(409,"Saved data differs from its original checksum.")
        elif size:
            h=hashlib.sha256()
            with (root/("input."+format)).open("xb") as stream:
                async with asyncio.timeout(900):
                    async for chunk in request.stream():
                        if stream.tell()+len(chunk)>size:
                            raise HTTPException(400,"Upload size changed during transfer.")
                        h.update(chunk)
                        stream.write(chunk)
                if stream.tell()!=size:
                    raise HTTPException(400,"The upload did not finish. Retry the original file.")
            input_hash=h.hexdigest()
        if not q.update(run,"receiving",status="queued",message="Waiting for a worker",progress=3,input_hash=input_hash):
            raise HTTPException(409,"Upload cancelled.")
    except BaseException:
        shutil.rmtree(root,ignore_errors=True)
        q.update(run,"receiving",status="failed",message="Upload interrupted.",completed=int(time.time()))
        raise
    return view(row_for(run,owner))

@app.delete("/v1/runs/{run}")
def remove(run:str,request:Request):
    owner=authorize(request)
    row=row_for(run,owner)
    if row["status"] not in q.TERMINAL:
        raise HTTPException(409,"Stop this run before deleting it.")
    with q.transaction(True) as db:
        db.execute("DELETE FROM runs WHERE owner=? AND id=?",(owner,run))
    shutil.rmtree(q.STORE/run,ignore_errors=True)
    return {"deleted":run}

@app.post("/v1/runs/{run}/cancel")
def cancel(run:str,request:Request):
    owner=authorize(request)
    row_for(run,owner)
    if q.update(run,"queued",status="cancelled",message="Cancelled",completed=int(time.time())):
        shutil.rmtree(q.STORE/run,ignore_errors=True)
    else:
        q.update(run,"running",status="stopping",message="Stopping training")
    return view(row_for(run,owner))

@app.get("/v1/runs/{run}/metrics")
def metrics(run:str,request:Request):
    row=row_for(run,authorize(request))
    if row["status"]!="ready":
        raise HTTPException(409,"No report available yet.")
    return FileResponse(q.STORE/run/"out/metrics.json",media_type="application/json")

@app.get("/v1/runs/{run}/bundle")
def bundle(run:str,request:Request):
    row=row_for(run,authorize(request))
    if row["status"]!="ready":
        raise HTTPException(409,"No checkpoint available yet.")
    return FileResponse(q.STORE/run/"result.zip",media_type="application/zip",
        filename="kinetic-"+run[:10]+".zip",headers={"X-Checksum-SHA256":row["sha256"]})

@app.post("/v1/runs/{run}/predict")
async def infer(run:str,request:Request,model:str="curated"):
    owner=authorize(request)
    row=row_for(run,owner)
    if row["status"]!="ready":
        raise HTTPException(409,"No checkpoint available yet.")
    if model not in ("curated","unfiltered"):
        raise HTTPException(400,"Model must be curated or unfiltered.")
    rate("predict:"+owner,120,60)
    size=request.headers.get("content-length","")
    if not size.isdigit() or len(size)>7 or int(size)>512*1024:
        raise HTTPException(413,"Send a JSON batch up to 512 KiB.")
    try:
        body=await request.json()
        return await asyncio.to_thread(predict_batch,run,model,body["states"])
    except (KeyError,TypeError,ValueError,OverflowError,RecursionError):
        raise HTTPException(400,"Send 1–512 finite numeric state vectors with the trained state width.")

def predict_batch(run,model,states):
    import numpy as np
    from .predict import load,predict
    path=q.STORE/run/"out"
    x=np.asarray(states)
    if x.dtype.kind not in "iuf" or x.ndim!=2 or not 1<=len(x)<=512 or not np.isfinite(x).all():
        raise ValueError()
    policy=load(path/("policy.npz" if model=="curated" else "unfiltered.npz"))
    output=np.asarray(predict(policy,x))
    if not np.isfinite(output).all():
        raise ValueError()
    return {"model":model,"actions":output.tolist()}

@app.get("/offline",include_in_schema=False)
def offline():
    return FileResponse(q.ROOT/".runtime/Kinetic-Train.html",filename="Kinetic-Train.html",media_type="application/octet-stream")

@app.head("/train",include_in_schema=False)
@app.get("/train",include_in_schema=False)
def train_ui():
    return FileResponse(WEB/"index.html")

@app.head("/",include_in_schema=False)
@app.get("/",include_in_schema=False)
def home():
    return HTMLResponse((SITE/"index.html").read_text().replace('<html lang="en">','<html lang="en" data-studio="yes">'))

app.mount("/studio-assets", StaticFiles(directory=WEB,check_dir=False))
app.mount("/assets", StaticFiles(directory=SITE/"assets",check_dir=False))

@app.get("/favicon.svg",include_in_schema=False)
def icon():
    return FileResponse(SITE/"favicon.svg")
