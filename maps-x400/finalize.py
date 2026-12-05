#!/usr/bin/env python3
"""Verify the produced catalog and preserve complete corresponding source."""
import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path

src=Path(sys.argv[1]).resolve()
out=Path(sys.argv[2]).resolve()
meta=json.loads((out/'upstream.json').read_text())
build=src/'release/out'
cat=json.loads((build/'catalog.json').read_text())
ids={'cluster-render','waze-on-cluster','robertn_waze_cluster'}
assert cat['schema']==2 and {c['id'] for c in cat['components']}==ids and len(cat['components'])==3
for c in cat['components']:
    a=c['artifact']
    assert a['name']==c['id']+'@'+c['version']+'.tgz'
    f=build/a['name']
    assert f.stat().st_size==a['size'] and hashlib.sha256(f.read_bytes()).hexdigest()==a['sha256']
    shutil.copyfile(f,out/f.name)
    if c.get('icon'):
        assert c['icon']=='robertn_waze_cluster.png'
        f=build/c['icon']
        assert hashlib.sha256(f.read_bytes()).hexdigest()==c['iconSha256']
        shutil.copyfile(f,out/f.name)
    if c['id']=='robertn_waze_cluster':
        c.setdefault('texts',{}).setdefault('ru',{})['title']='Карты на приборках X400'
    assert c['version'].split('.')[:2]==meta['upstreamVersions'][c['id']].split('.')[:2]
cat.update(meta)
(out/'catalog.json').write_text(json.dumps(cat,ensure_ascii=False,indent=2)+'\n')
# Full source, including license files and build instructions. Submodules
# are included by upstream exportHead; use its own export function.
export=subprocess.check_output(['node','-e',"console.log(require('./release/release').exportHead())"],cwd=src,text=True).strip()
try:
    with (out/'x400-source.tar.gz').open('wb') as f:
        subprocess.run(['tar','-czf','-','-C',export,'.'],stdout=f,check=True)
finally:
    shutil.rmtree(export)
print('Verified catalog, all three artifacts and corresponding source')
