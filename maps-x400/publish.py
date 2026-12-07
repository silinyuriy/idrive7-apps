#!/usr/bin/env python3
"""Stage tested Maps X400 artifacts as ordinary main-branch MGU Store entries."""
import argparse
import hashlib
import json
import re
import shutil
import subprocess
import tarfile
import tempfile
from pathlib import Path, PurePosixPath

from prepare import APP_ID, COMPONENT_REVISIONS, check_reviewed_metadata, localize_component_name, own_version

IDS = ('cluster-render', 'waze-on-cluster', 'robertn_waze_cluster')
DEST = Path('maps-x400/packaged')
MAX_FILE = 95 * 1024 * 1024

def require(ok, message):
    if not ok:
        raise ValueError(message)

def read(p):
    return json.loads(p.read_text(encoding='utf-8'))

def write(p, data):
    p.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

def digest(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()

def semver(v):
    require(isinstance(v,str) and re.fullmatch(r'\d+\.\d+\.\d+',v), 'Invalid version')
    return tuple(map(int,v.split('.')))

def safe(name):
    require(isinstance(name,str) and name and not name.startswith('/') and '\\' not in name
            and all(x not in ('','.','..') for x in name.split('/')), 'Unsafe archive path: '+str(name))
    return Path(*PurePosixPath(name).parts)

def extract(archive, dest):
    seen=set()
    total=0
    with tarfile.open(archive, 'r:gz') as tar:
        for member in tar:
            name=member.name
            require(member.isfile() or member.isdir(), 'Unexpected archive member: '+name)
            p=safe(name)
            require(name not in seen, 'Duplicate archive member: '+name)
            seen.add(name)
            target=dest/p
            if member.isdir():
                target.mkdir(parents=True,exist_ok=True)
                continue
            total+=member.size
            require(member.size<=MAX_FILE and total<200*1024*1024, 'Archive exceeds size limit')
            target.parent.mkdir(parents=True,exist_ok=True)
            with tar.extractfile(member) as f, target.open('xb') as out:
                shutil.copyfileobj(f,out)
            target.chmod(0o755 if member.mode & 0o111 else 0o644)

def tool_manifest(folder,c):
    file=folder/'component.json'
    obj=read(file)
    require(obj['id']==c['id'] and obj['version']==c['version'] and obj['kind']=='tool' and not obj.get('build'),
            'Tool package identity mismatch')
    for f in obj.get('files',[]):
        rel='files/'+f['path']
        p=folder/safe(rel)
        require(p.is_file() and digest(p)==f['sha256'], 'Tool member hash mismatch: '+rel)
        require(re.fullmatch(r'[0-7]{3,4}',f['mode']), 'Invalid tool member mode')
        # Repo-tree Store reads from f.from (not the artifact's files/ layout).
        f['from']=rel
    for u in obj.get('units',[]):
        require('/' not in u['name'], 'Invalid unit name')
        rel='units/'+u['name']
        require((folder/safe(rel)).is_file(),'Missing unit: '+rel)
        u['from']=rel
    for d in obj.get('dropins',[]):
        rel='dropins/'+d['unit']+'.d/'+d['name']
        require((folder/safe(rel)).is_file(),'Missing drop-in: '+rel)
        d['from']=rel
    # Retain all activation, recovery and boot-safety metadata from the artifact.
    write(file,obj)

def app_manifest(folder,c):
    m=read(folder/'mgu-app.json')
    require(m['id']==c['id'] and m['version']==c['version'] and m['schema']==1,'App package identity mismatch')
    staged=folder/safe(m['tree'])
    require(read(staged/'package.json')['name']==c['id'] and read(staged/'package.json')['version']==c['version'],'Staged app identity mismatch')
    require((staged/'rhmiData/application.json').is_file(), 'Missing RHMI app')
    for module in m['modules']:
        require((folder/safe(module)).is_file(), 'Missing app module: '+module)
    require(not any(p.name=='oap-sdk' for p in folder.rglob('*')), 'BMW SDK must not be published')
    require(c.get('build')=='unit','Expected source app')

def source_matches_app(source, folder, expected_meta=None):
    """Verify shipped JS, font, translations and licenses against full source."""
    with tarfile.open(source, 'r:gz') as tar:
        members={}
        total=0
        for member in tar:
            name=member.name
            if name in ('.','./') and member.isdir():
                continue
            if name.startswith('./'):
                name=name[2:]
            safe(name)
            require(member.isfile() or member.isdir(), 'Unexpected source archive member: '+name)
            require(name not in members, 'Duplicate source archive member: '+name)
            total+=member.size
            require(member.size<=MAX_FILE and total<200*1024*1024, 'Source archive exceeds size limit')
            members[name]=member
        if expected_meta is not None:
            for name,expected in [('x400-build/upstream.json',expected_meta),
                                  ('x400-build/reviewed-upstream.json',expected_meta['reviewedUpstream'])]:
                member=members.get(name)
                require(member is not None and member.isfile(), 'Missing source provenance: '+name)
                require(json.load(tar.extractfile(member))==expected, 'Source provenance mismatch: '+name)
        base='apps/'+APP_ID+'/'
        def contents(name):
            member=members.get(base+name)
            require(member is not None and member.isfile(), 'Missing corresponding source: '+name)
            return tar.extractfile(member).read()
        shipped=read(folder/'mgu-app.json')
        original=json.loads(contents('mgu-app.json'))
        tree=shipped['tree']
        shipped['tree']=original['tree']
        require(shipped==original, 'Corresponding source manifest does not match app')
        for p in folder.rglob('*'):
            if not p.is_file() or p.name=='mgu-app.json':
                continue
            rel=p.relative_to(folder).as_posix()
            if rel.startswith(tree+'/'):
                rel=original['tree']+rel[len(tree):]
            require(digest(p)==hashlib.sha256(contents(rel)).hexdigest(),
                    'Corresponding source differs from app: '+rel)

def source_matches_tools(source, staged, components):
    """Keep native versions and shipped non-generated files tied to full source.

    Compiled build/* files are verified by the native ABI/reproducibility gates;
    they are not expected in an archive exported from committed source.
    """
    with tarfile.open(source, 'r:gz') as tar:
        members={m.name[2:] if m.name.startswith('./') else m.name:m for m in tar if m.isfile()}
        for component in components:
            if component['kind']!='tool':
                continue
            ident=component['id']
            base='native/'+ident+'/'
            original_member=members.get(base+'component.json')
            require(original_member is not None, 'Missing native corresponding source: '+ident)
            original=json.load(tar.extractfile(original_member))
            require(original.get('id')==ident and original.get('kind')=='tool'
                    and original.get('version')==component['version'],
                    'Native source/package version mismatch: '+ident)
            folder=staged/ident
            shipped=read(folder/'component.json')
            for field,key in (('files','path'),('units','name')):
                items=original.get(field,[])
                require({f[key] for f in items}=={f[key] for f in shipped.get(field,[])},
                        'Native source/package member mismatch: '+ident+'/'+field)
                for item in items:
                    rel=safe(item.get('from',item[key]))
                    member=members.get(base+rel.as_posix())
                    if member is None and field=='files' and rel.parts[0]=='build':
                        continue
                    require(member is not None, 'Missing native static source: '+base+rel.as_posix())
                    packed=folder/field/safe(item[key])
                    require(digest(packed)==hashlib.sha256(tar.extractfile(member).read()).hexdigest(),
                            'Native static source differs from package: '+ident+'/'+item[key])
            dropins=original.get('dropins',[])
            require({(d['unit'],d['name']) for d in dropins}==
                    {(d['unit'],d['name']) for d in shipped.get('dropins',[])},
                    'Native source/package drop-in mismatch: '+ident)
            for item in dropins:
                rel=safe(item.get('from',item['name']))
                member=members.get(base+rel.as_posix())
                require(member is not None, 'Missing native drop-in source: '+base+rel.as_posix())
                packed=folder/'dropins'/safe(item['unit']+'.d/'+item['name'])
                require(digest(packed)==hashlib.sha256(tar.extractfile(member).read()).hexdigest(),
                        'Native drop-in source differs from package: '+ident+'/'+item['name'])

def stage(out,repo,staged):
    cat=read(out/'catalog.json')
    require(cat['schema']==2 and len(cat['components'])==3 and {c['id'] for c in cat['components']}==set(IDS),'Wrong catalog')
    require(cat['geometry']=='504x368+400+72','Wrong X400 calibration')
    meta=read(out/'upstream.json')
    check_reviewed_metadata(meta)
    require(cat.get('componentRevisions')==COMPONENT_REVISIONS, 'Wrong component revision policy')
    require(re.fullmatch(r'[0-9a-f]{64}',cat.get('hudEtaOverlay',{}).get('sha256','')),
            'Missing permanent HUD ETA overlay fingerprint')
    require(re.fullmatch(r'[0-9a-f]{64}',cat.get('hudCollisionOverlay',{}).get('sha256','')),
            'Missing permanent HUD collision overlay fingerprint')
    require(all(cat.get(k)==v for k,v in meta.items()), 'Catalog/upstream metadata mismatch')
    config=read(repo/'mgu-repo.json')
    require(config['apps']['build']['args']==['{id}','--language','ru'],'Existing Russian build config changed')
    prev_file=repo/DEST/'catalog.json'
    prior={c['id']:c for c in read(prev_file)['components']} if prev_file.exists() else {}
    if prior:
        require(set(prior)==set(IDS),'Unexpected previous catalog')
    require(not (repo/DEST).exists() or prev_file.exists(),'Unmanaged destination exists')
    entries=[]
    versions={c['id']:semver(c['version']) for c in cat['components']}
    # List the native dependencies first, then the app; preserve this on every main publication.
    for c in sorted(cat['components'], key=lambda c: IDS.index(c['id'])):
        localize_component_name(c)
        i=c['id']; a=c['artifact']
        require(c['version']==own_version(cat['upstreamVersions'][i],i), 'Wrong channel version: '+i)
        require(a['name']==i+'@'+c['version']+'.tgz','Wrong artifact name')
        f=out/safe(a['name'])
        require(f.stat().st_size==a['size'] and digest(f)==a['sha256'],'Artifact hash/size mismatch: '+i)
        if i in prior:
            pv=semver(prior[i]['version'])
            require(versions[i]>=pv,'Downgrade refused: '+i)
            if versions[i]==pv:
                require(a['sha256']==prior[i]['artifact']['sha256'],'Same version has different bytes: '+i)
        for dep,v in c.get('requires',{}).items():
            if dep in versions:
                require(versions[dep]>=semver(v),'Unsatisfied local dependency: '+dep)
        folder=staged/i; folder.mkdir()
        extract(f,folder)
        if c['kind']=='tool':
            require(i!='robertn_waze_cluster','Unexpected tool')
            tool_manifest(folder,c)
        else:
            require(i=='robertn_waze_cluster','Unexpected app')
            app_manifest(folder,c)
        entry={k:c[k] for k in ('id','kind','title','description','requires','uninstallable','mguHmi','mguProvides','texts') if k in c}
        entry['path']=(DEST/i).as_posix()
        if c['kind']=='app':
            entry['build']='unit'
        entries.append(entry)
    # Keep all previous entries outside our own managed namespace.
    old=config.get('components',[])
    require(isinstance(old,list),'Unsupported components field')
    require(all(e.get('id') not in IDS or e.get('path')==(DEST/e['id']).as_posix() for e in old),'Component ID conflict')
    require(not set(IDS).intersection(t.get('id') for t in config.get('tools',[])), 'Tool ID conflict')
    require(not any((repo/'apps'/i/'app.json').exists() for i in IDS),'App pattern ID conflict')
    config['components']=entries+[e for e in old if e.get('id') not in IDS]
    write(staged/'catalog.json',cat)
    source=out/'x400-source.tar.gz'
    require(source.is_file() and 0<source.stat().st_size<=MAX_FILE,'Missing or oversized corresponding source archive')
    descriptor=cat.get('correspondingSource',{})
    require(descriptor.get('name')==source.name and descriptor.get('size')==source.stat().st_size
            and descriptor.get('sha256')==digest(source), 'Corresponding source hash/size mismatch')
    source_matches_app(source,staged/APP_ID,meta)
    source_matches_tools(source,staged,cat['components'])
    shutil.copyfile(source,staged/source.name)
    shutil.copyfile(out/'upstream.json',staged/'upstream.json')
    return config, bool(prior) and all(versions[i]==semver(prior[i]['version']) for i in IDS)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('out',type=Path)
    parser.add_argument('--check',action='store_true')
    args=parser.parse_args()
    repo=Path.cwd()
    with tempfile.TemporaryDirectory() as tmp:
        staged=Path(tmp)/'packaged'; staged.mkdir()
        config,unchanged=stage(args.out.resolve(),repo,staged)
        if args.check:
            print('PASS: all three packages fit the mixed repo-tree schema, manifests and hashes validated')
            return
        if unchanged:
            require(read(repo/'mgu-repo.json')==config,'Existing main catalog differs from validated entries')
            print('Verified component versions are unchanged; existing main packages retained')
            return
        dst=repo/DEST
        if dst.exists():
            shutil.rmtree(dst)
        shutil.copytree(staged,dst)
        write(repo/'mgu-repo.json',config)
        subprocess.run(['git','add','-f','--',str(DEST),'mgu-repo.json'],check=True,cwd=repo)
        print('Staged verified Maps X400 components for a single main-branch commit')

if __name__=='__main__':
    main()
