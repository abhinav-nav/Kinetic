"""Collect the public reviewer and the no-upload trainer. No server routes or workspace files."""
import hashlib
import json
import os
from pathlib import Path

root = Path(__file__).resolve().parent.parent
out = root/'.runtime/kinetic-policy-studio'
site = root/'.runtime/public-build/site'
inventory = json.loads((site.parent/'inventory.json').read_text())
assert 'index.html' in inventory and len(inventory) > 260
assets = {}
for name,checksum in inventory.items():
    src = site/name
    if src.is_symlink() or not src.resolve().is_relative_to(site.resolve()):
        raise ValueError('Unexpected build input')
    content = src.read_bytes()
    if hashlib.sha256(content).hexdigest() != checksum:
        raise ValueError(name)
    assets[name] = content
assets['index.html'] = assets['index.html'].replace(b'<html lang="en">',b'<html lang="en" data-studio="browser">')
assert b'data-studio="browser"' in assets['index.html']
trainer = (root/'.runtime/Kinetic-Train.html').read_text()
assert "connect-src 'none'" in trainer and 'Train on 53 real UR5' in trainer
assets['train.html'] = trainer.replace('<!--NAV-->', '<a href="/">Home</a><a href="/?station&amp;set=ur5&amp;episode=14&amp;labels">Review data</a>').encode()
config = {
    'framework': None, 'buildCommand': None, 'installCommand': None, 'cleanUrls': True,
    'headers': [
        {'source':'/(.*)', 'headers':[
            {'key':'X-Content-Type-Options','value':'nosniff'},
            {'key':'Referrer-Policy','value':'no-referrer'},
            {'key':'Permissions-Policy','value':'microphone=(), camera=(), geolocation=()'},
            {'key':'X-Frame-Options','value':'SAMEORIGIN'}]},
        {'source':'/assets/(.*)', 'headers':[{'key':'Cache-Control','value':'public, max-age=3600, must-revalidate'}]}
    ]}
assets['vercel.json'] = (json.dumps(config,indent=2)+'\n').encode()
key=os.getenv('SARVAM_API_KEY','').encode()
out.mkdir(exist_ok=True)
for file in out.rglob('*'):
    name=file.relative_to(out).as_posix()
    if file.is_file() and name not in assets and not name.startswith('.vercel/') and name!='.gitignore':
        raise ValueError('Build into an empty directory to avoid stale files.')
for name,content in assets.items():
    if (key and key in content) or b'/Users/' in content:
        raise ValueError(name)
    dest=out/name
    dest.parent.mkdir(exist_ok=True, parents=True)
    dest.write_bytes(content)
print(f'Built {len(assets)} public files in {out.name}')
