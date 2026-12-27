"""Build a deployable ZIP strictly from declared inputs. No snapshots of the working tree."""
import hashlib
import json
import re
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED, ZIP_STORED

root=Path(__file__).resolve().parents[1]
dest=root/".runtime/Kinetic-Policy-Studio.zip"
pending=dest.with_suffix('.tmp')
site=root/".runtime/public-build/site"
web=root/".runtime/studio-web"
files={}
def include(rel,src=None,expected=None):
    path=root/(src or rel)
    if path.is_symlink() or not path.is_file() or not path.resolve().is_relative_to(root) or rel in files:
        raise ValueError(rel)
    content=path.read_bytes()
    if expected and hashlib.sha256(content).hexdigest()!=expected:
        raise ValueError(rel)
    if rel.endswith(('.js','.py','.mjs','.md','.html','.json')) and any(b in content for b in (b'/Users/',b'-----BEGIN PRIVATE KEY')):
        if rel!="studio/jobs.py" or content.count(b'/Users/')!=1 or b'-----BEGIN PRIVATE KEY' in content:
            raise ValueError(rel)
    files[rel]=content

for name in ('__init__.py','service.py','jobs.py','launch.py','worker.py','ingest.py','policy.py',
             'portable.py','predict.py','verify_export.py','replay_project.py','PROJECTS.md','semantic.py','labeler.mjs','requirements.txt'):
    include('studio/'+name)
for name in ('Dockerfile','compose.yaml','README.md'):
    include(name,'studio/'+name)
include('studio/field.py','scripts/robotics/field.py')
include('src/mined.json')
for filename in ('assembly.csv','assembly.jsonl'):
    include('studio/templates/'+filename)
include('.runtime/Kinetic-Train.html')
for name in ('studio.js','studio.css','index.html','folder.js','ur5-example.csv','kinetic_policy_client-1.1.0-py3-none-any.whl'):
    include('.runtime/studio-web/'+name)
for path in web.glob('questrial-*.woff2'):
    include('.runtime/studio-web/'+path.name)
include('licenses/Questrial.txt','src/type/OFL.txt')
for name in ('react','react-dom','scheduler','lucide-react','three','fflate','zod'):
    include('licenses/'+name+'.txt','node_modules/'+name+'/LICENSE')

inventory=json.loads((site.parent/'inventory.json').read_text())
for name,digest in inventory.items():
    if not re.fullmatch(r'index\.html|favicon\.svg|assets/[\w.-]+\.(js|css|mp4|json|zip|woff2)',name):
        raise ValueError(name)
    include('.runtime/public-build/site/'+name,expected=digest)
assert len(inventory)>=270 and sum(k.endswith('.mp4') for k in inventory)==256
files['.dockerignore']=b'*\n!studio/\n!studio/**\n!src/\n!src/mined.json\n!.runtime/\n!.runtime/Kinetic-Train.html\n!.runtime/studio-web/\n!.runtime/studio-web/**\n!.runtime/public-build/\n!.runtime/public-build/site/\n!.runtime/public-build/site/**\n**/.env*\n**/__pycache__/\n**/*.sqlite*\n'
files['SHA256SUMS']=''.join(hashlib.sha256(files[k]).hexdigest()+'  '+k+'\n' for k in sorted(files)).encode()
with ZipFile(pending,"w") as z:
    for k in sorted(files):
        member=ZipInfo("Kinetic-Policy-Studio/"+k,(2026,1,1,0,0,0))
        member.external_attr=0o100644<<16
        member.compress_type=ZIP_STORED if k.endswith(('.zip','.mp4','.whl')) else ZIP_DEFLATED
        z.writestr(member,files[k])
with ZipFile(pending) as z:
    for k,v in files.items():
        if z.read('Kinetic-Policy-Studio/'+k)!=v:
            raise ValueError(k)
pending.replace(dest)
print(dest.name,len(files),'verified files',dest.stat().st_size,'bytes')
