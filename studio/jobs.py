"""Durable queue for one Kinetic server and a bounded set of isolated training workers."""
import contextlib
import hashlib
import json
import os
import re
import secrets
import shutil
import signal
import sqlite3
import subprocess
import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STORE = Path(os.environ.get("KINETIC_STORE", ROOT / ".runtime/studio")).resolve()
MAX_UPLOAD = 1024**3
RETENTION = 7 * 86400
MAX_JOBS = int(os.environ.get("KINETIC_QUEUE_LIMIT", 24))
MAX_DISK = int(os.environ.get("KINETIC_STORAGE_GIB", 12))*1024**3
WORKERS = max(1, min(4, int(os.environ.get("KINETIC_WORKERS", 1))))
TERMINAL = ("ready", "failed", "cancelled")
ACTIVE = ("receiving", "queued", "running", "stopping")
PROVIDER = os.environ.get("KINETIC_MANAGED") == "1" and bool(os.environ.get("SARVAM_API_KEY"))
LIVE_DAILY = int(os.environ.get("KINETIC_LIVE_DAILY", "3"))
TTL = 30*86400
CONTROL = threading.Event()

def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()

def checksum(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()

def safe_message(message):
    # No raw exceptions, local paths or provider payloads enter public logs.
    text = str(message).splitlines()[0] if message else "Check the dataset and try again."
    if any(part in text for part in (str(ROOT),str(STORE),"/Users/","/home/","Traceback","https://")):
        return "The selected data could not be read. Check the folder layout and field names."
    return text[:350]

@contextlib.contextmanager
def transaction(write=False):
    db = sqlite3.connect(STORE / "runs.sqlite", timeout=15)
    db.row_factory = sqlite3.Row
    try:
        if write:
            db.execute("BEGIN IMMEDIATE")
        yield db
        db.commit()
    finally:
        db.close()

def init():
    STORE.mkdir(exist_ok=True, parents=True, mode=0o700)
    with transaction() as db:
        db.executescript("""
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS workspaces(owner TEXT PRIMARY KEY, expires INTEGER);
        CREATE TABLE IF NOT EXISTS runs(
          id TEXT PRIMARY KEY, owner TEXT, name TEXT, source TEXT, suffix TEXT,
          epochs INTEGER, live INTEGER, size INTEGER, created INTEGER,
          status TEXT, message TEXT, progress INTEGER, sha256 TEXT DEFAULT '',
          input_hash TEXT DEFAULT '', completed INTEGER DEFAULT NULL);
        CREATE INDEX IF NOT EXISTS workspace_runs ON runs(owner,created);
        CREATE TABLE IF NOT EXISTS reservations(owner TEXT, stamp INTEGER);
        CREATE TABLE IF NOT EXISTS limits(key TEXT PRIMARY KEY,stamp INTEGER,n INTEGER);
        """)
        known={c[1] for c in db.execute("PRAGMA table_info(runs)")}
        if "saved" not in known:
            db.execute("ALTER TABLE runs ADD COLUMN saved INTEGER NOT NULL DEFAULT 0")
        if "mapping" not in known:
            db.execute("ALTER TABLE runs ADD COLUMN mapping TEXT NOT NULL DEFAULT ''")
        db.execute("""UPDATE runs SET status='failed',message='The server restarted. Start a new run.',
                      completed=? WHERE status IN ('running','receiving','stopping')""",(int(time.time()),))
    expire()

def expire():
    now = int(time.time())
    with transaction(True) as db:
        expired = db.execute("SELECT id FROM runs WHERE created<? AND status IN ('ready','failed','cancelled')",
                             (now-RETENTION,)).fetchall()
        db.executemany("DELETE FROM runs WHERE id=?",[(r[0],) for r in expired])
        db.execute("DELETE FROM workspaces WHERE expires<?",(now,))
        db.execute("DELETE FROM reservations WHERE stamp<?",(now-86400,))
        db.execute("DELETE FROM limits WHERE stamp<?",(now-7200,))
    for row in expired:
        shutil.rmtree(STORE/row[0], ignore_errors=True)

def update(run, expect, **fields):
    sql = "UPDATE runs SET "+",".join(k+"=?" for k in fields)+" WHERE id=? AND status=?"
    with transaction(True) as db:
        return db.execute(sql,(*fields.values(),run,expect)).rowcount == 1

def status(run):
    with transaction() as db:
        r = db.execute("SELECT status FROM runs WHERE id=?", (run,)).fetchone()
        return r[0] if r else None

def stop_child(child):
    if child.poll() is None:
        try:
            os.killpg(child.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        child.wait(timeout=10)

def execute(row):
    run = row["id"]
    root = STORE/run
    child = None
    error = "Training stopped unexpectedly. Check the format and try a smaller dataset."
    success = False
    try:
        env = {k:os.environ[k] for k in ("PATH","SSL_CERT_FILE","SSL_CERT_DIR") if k in os.environ}
        env.update(KINETIC_STORE=str(STORE),HOME=str(root),TMPDIR=str(root),
                   PYTHONDONTWRITEBYTECODE="1",OPENBLAS_NUM_THREADS="1",
                   VECLIB_MAXIMUM_THREADS="1",OMP_NUM_THREADS="1",MKL_NUM_THREADS="1")
        if row["live"] and PROVIDER:
            for key in ("SARVAM_API_KEY","KINETIC_LABEL_PROFILE","KINETIC_LABEL_MAX_CALLS","KINETIC_LABEL_LIMIT_INR"):
                if key in os.environ:
                    env[key]=os.environ[key]
        child=subprocess.Popen([sys.executable,"-B","-m","studio.worker",run],
            cwd=ROOT,env=env,start_new_session=True,stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        deadline=time.monotonic()+1200
        while child.poll() is None:
            if CONTROL.wait(.25) or status(run)!="running":
                error="Training stopped. Start a new run to retry."
                break
            if time.monotonic()>deadline or shutil.disk_usage(STORE).free<512*1024**2:
                error="The run exceeded the server's time or storage limit. Try fewer episodes."
                break
        stop_child(child)
        if child.returncode==0 and (root/"result.zip").is_file() and (root/"out/metrics.json").is_file():
            success=True
        elif (root/"error.txt").exists():
            error=safe_message((root/"error.txt").read_text())
    finally:
        if child is not None:
            stop_child(child)
        # Only retain an explicitly saved original on a successful run.
        for p in root.iterdir() if root.exists() else []:
            if success and (p.name in {"out","result.zip"} or (row["saved"] and p.name=="input."+row["suffix"])):
                continue
            if p.is_dir() and not p.is_symlink():
                shutil.rmtree(p,ignore_errors=True)
            else:
                p.unlink(missing_ok=True)
        done=int(time.time())
        if success and update(run,"running",status="ready",message="Policy ready",progress=100,
                completed=done,sha256=checksum(root/"result.zip")):
            return
        if update(run,"stopping",status="cancelled",message="Cancelled",completed=done):
            shutil.rmtree(root,ignore_errors=True)
        else:
            update(run,"running",status="failed",message=error,completed=done)

def loop(index):
    tick=0
    while not CONTROL.is_set():
        try:
            if not index and time.monotonic()>tick:
                expire()
                tick=time.monotonic()+300
            with transaction() as db:
                row=db.execute("SELECT * FROM runs WHERE status='queued' ORDER BY created,rowid LIMIT 1").fetchone()
            if row is None:
                CONTROL.wait(.35)
                continue
            if update(row["id"],"queued",status="running",message="Reading demonstrations",progress=5):
                try:
                    execute(row)
                except Exception:
                    update(row["id"],"running",status="failed",message="Unable to finish this run.",
                           completed=int(time.time()))
        except (sqlite3.Error,OSError):
            CONTROL.wait(2)
