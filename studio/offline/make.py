"""Assemble the file-only training edition. Every resource runs inside a local worker."""
import base64, gzip, hashlib, html, json, sys, zipfile
from pathlib import Path

deps=Path(sys.argv[1])
out=Path(sys.argv[2])
base=Path(__file__).resolve().parent
repo=base.parents[1]
runtime=deps/"node_modules/pyodide"
wheel=next(deps.glob("numpy-2.0.2-*.whl"))
lock=json.loads((runtime/"pyodide-lock.json").read_text())
assert lock["info"]["version"]=="0.27.7"
assert hashlib.sha256(wheel.read_bytes()).hexdigest()==lock["packages"]["numpy"]["sha256"]

def b64(b):
    return base64.b64encode(b).decode()
def gz(b):
    return b64(gzip.compress(b,mtime=0))

s=(base.parent/"ingest.py").read_text()
def part(a,b):
    return s[s.index(a):s.index(b,s.index(a))]
reader="""from __future__ import annotations
from pathlib import Path
from array import array
from collections import defaultdict
import csv, json, re, math, io, unicodedata
import numpy as np
MIB=1024**2
MAX_ROWS=50000
MAX_AXES=128
MAX_EPISODES=10000
MAX_VALUES=2000000
""" + part("def _json(","def _manifest(")+part("def _number(","def _parquet(")+part("def _bounded_lines(","def _spec(")
reader=reader.replace("500,000","50,000").replace("20 million","2 million")
files={"studio/__init__.py":"","studio/ingest.py":reader}
for name in ("predict.py","policy.py","portable.py"):
    files["studio/"+name]=(base.parent/name).read_text()
reference=base.parent/'reference'
decisions=json.loads((reference/'decisions.json').read_text())
assert hashlib.sha256((reference/'ur5.npz').read_bytes()).hexdigest()==decisions['telemetrySHA256']
files['studio/replay.py']=(reference/'replay.py').read_text()
files['studio/review.py']=(base/'review.py').read_text()
files['studio/decisions.json']=(reference/'decisions.json').read_text()
assets={'ur5.npz':gz((reference/'ur5.npz').read_bytes()),"pyodide.asm.wasm":gz((runtime/"pyodide.asm.wasm").read_bytes()),
        "pyodide-lock.json":gz((runtime/"pyodide-lock.json").read_bytes()),
        "python_stdlib.zip":gz((runtime/"python_stdlib.zip").read_bytes()),
        wheel.name:gz(wheel.read_bytes())}
loader=(runtime/"pyodide.js").read_text()+"\n"+(runtime/"pyodide.asm.js").read_text()+"\n"
worker=loader+(base/"engine.js").read_text().replace("/*FILES*/",json.dumps(files)).replace("/*ASSETS*/",json.dumps(assets)).replace("/*RUNNER*/",json.dumps((base/"run.py").read_text()))
legal=["Pyodide 0.27.7 · unmodified distribution · https://github.com/pyodide/pyodide/tree/0.27.7",
       "Python 3.12.7 · https://github.com/python/cpython/tree/v3.12.7",
       "NumPy 2.0.2 · https://github.com/numpy/numpy/tree/v2.0.2",
       "Emscripten 3.1.58 · https://github.com/emscripten-core/emscripten/tree/3.1.58"]
legal+=[(deps/("LICENSE-"+n)).read_text() for n in ("pyodide","python","emscripten")]
with zipfile.ZipFile(wheel) as z:
    legal.extend(z.read(n).decode() for n in z.namelist() if "LICENSE" in n)
legal.append((repo/"src/type/OFL.txt").read_text())
text=(base/"index.html").read_text().replace("@LICENSE@",html.escape("\n\n".join(legal)))
summary={key:decisions[key] for key in ('dataset','telemetrySHA256')}
summary['training']=[[row['id'], row['frames'], bool(row['hold'])] for row in decisions['episodes']
                     if row['id'] in decisions['split']['train']]
text=text.replace('/*REVIEW*/',(base/'review.js').read_text().replace(
    '/*REFERENCE*/',json.dumps(summary).replace('<',r'\u003c')))
text=text.replace("@FONT@",b64((repo/"src/type/questrial.woff2").read_bytes()))
text=text.replace("@SAMPLE@",gz((repo/".runtime/studio-web/ur5-example.csv").read_bytes()))
text=text.replace("@WORKER@",gz(worker.encode())).replace("/*COLUMNS*/",(repo/".runtime/offline-columns.js").read_text())
for eid in (14,20):
    cam=(repo/f'public/assets/field-ur5-{eid}-1.mp4').read_bytes()
    field=json.loads((repo/'public/assets/field-ur5.json').read_text())
    assert hashlib.sha256(cam).hexdigest()==field['episodes'][eid]['cameras'][1]['sha256']
    text=text.replace(f'@EP{eid}@',b64(cam))
if len(sys.argv)>3:
    Path(sys.argv[3]).write_text(worker+"\n/*\n"+"\n".join(legal).replace("*/","* /")+"\n*/")
out.write_text(text)
print(out.name,out.stat().st_size,hashlib.sha256(out.read_bytes()).hexdigest())
