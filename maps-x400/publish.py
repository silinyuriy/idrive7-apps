#!/usr/bin/env python3
"""Publish verified artifacts to the same repository's separate Releases channel."""
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

out=Path(sys.argv[1]).resolve()
repo=os.environ['GITHUB_REPOSITORY']
if repo!='silinyuriy/idrive7-apps':
    raise SystemExit('Wrong destination')
cat=json.loads((out/'catalog.json').read_text())
sha=cat['upstreamCommit']
assert re.fullmatch('[0-9a-f]{40}',sha)
tag='maps-x400-'+sha[:12]+'-r'+str(int(cat['x400Revision']))
ids={'cluster-render','waze-on-cluster','robertn_waze_cluster'}
assert cat['schema']==2 and len(cat['components'])==3 and {c['id'] for c in cat['components']}==ids

def gh(*args,check=True):
    return subprocess.run(['gh',*args,'--repo',repo],text=True,capture_output=True,check=check)

def view(name):
    r=gh('release','view',name,'--json','assets,tagName',check=False)
    if r.returncode:
        if 'release not found' in r.stderr.lower() or 'http 404' in r.stderr.lower():
            return None
        raise RuntimeError(r.stderr)
    return json.loads(r.stdout)

def download(name,file,d):
    gh('release','download',name,'--pattern',file,'--dir',str(d))
    return d/file

def digest(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()

with tempfile.TemporaryDirectory() as tmp:
    tmp=Path(tmp)
    old=view('catalog')
    previous={}
    if old:
        prev=json.loads(download('catalog','catalog.json',tmp).read_text())
        previous={c['id']:c for c in prev['components']}
        assert set(previous)==ids, 'Existing catalog belongs to another collection'
    files=[]
    for c in cat['components']:
        a=c['artifact']; name=a['name']
        assert name==c['id']+'@'+c['version']+'.tgz'
        f=out/name
        assert f.stat().st_size==a['size'] and digest(f)==a['sha256']
        v=tuple(map(int,c['version'].split('.')))
        prior=previous.get(c['id'])
        if prior:
            pv=tuple(map(int,prior['version'].split('.')))
            assert v>=pv,'Version downgrade refused'
            if v==pv:
                assert a['sha256']==prior['artifact']['sha256'],'Same version has different bytes: review and increment X400 revision'
                a['url']=prior['artifact']['url']
            else:
                files.append(f)
        else:
            files.append(f)
        a.setdefault('url','https://github.com/'+repo+'/releases/download/'+tag+'/'+name)
    # Do not overwrite any previously published package. An interrupted release
    # can be resumed if every already uploaded asset matches.
    source=out/'x400-source.tar.gz'
    assert source.is_file()
    if files:
        files += [source,out/'upstream.json']
        release=view(tag)
        if not release:
            gh('release','create',tag,*map(str,files),'--target',os.environ['GITHUB_SHA'],'--title','Maps on Cluster X400 '+sha[:12],
               '--notes','Dedicated X400 build. GPL corresponding source included. Upstream: https://github.com/robertnisipeanu/idrive-apps')
        else:
            existing={a['name'] for a in release['assets']}
            for f in files:
                if f.name in existing:
                    d=tmp/('asset-'+f.name); d.mkdir()
                    assert digest(download(tag,f.name,d))==digest(f),'Existing release asset differs'
                else:
                    gh('release','upload',tag,str(f))
    icon=out/'robertn_waze_cluster.png'
    iconfile=None
    for c in cat['components']:
        if c.get('icon'):
            assert c['icon']=='robertn_waze_cluster.png' and digest(icon)==c['iconSha256']
            name='robertn_waze_cluster-'+c['iconSha256'][:16]+'.png'
            iconfile=out/name
            iconfile.write_bytes(icon.read_bytes())
            c['icon']=name
    file=out/'catalog.json'
    file.write_text(json.dumps(cat,ensure_ascii=False,indent=2)+'\n')
    if not old:
        args=['release','create','catalog',str(file)]
        if iconfile: args.append(str(iconfile))
        gh(*args,'--target',os.environ['GITHUB_SHA'],'--title','MGU Maps on Cluster X400 catalog','--notes','Separate Releases source; the main branch still serves the Russian app collection.')
    else:
        existing={a['name'] for a in old['assets']}
        if iconfile and iconfile.name not in existing:
            gh('release','upload','catalog',str(iconfile))
        gh('release','upload','catalog',str(file),'--clobber')
    print('Published verified X400 catalog',tag)
