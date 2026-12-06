#!/usr/bin/env python3
"""Package a prepared app and verified local renderer build without Docker.

Run the compatible target build twice and verify its ABI before this command.
The renderer's build/target executables are copied to a temporary packing tree;
its tracked component.json and ordinary upstream Docker build remain unchanged.
The capture daemon is reused only when its artifact is byte-identical to main.
This command does not stage, commit or publish the idrive7 repository.
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from finalize import finalize
from local_app import run_upstream_app_tests
from prepare import (APP_ID, COMPONENT_REVISIONS, HERE, IDS, check_reviewed_metadata,
                     git, overlay_digest, own_version)
from publish import digest, read, require, safe, write


def run(root, *args, env=None):
    subprocess.run(args,cwd=root,env=env,check=True)


def stage_built_tool(source, target):
    """Use exactly the manifest's files; retain the complete source manifest."""
    spec=read(source/'component.json')
    require(spec.get('id')=='cluster-render' and spec.get('kind')=='tool',
            'Local native packing is limited to cluster-render')
    require(spec.get('build')==['make','target'], 'Unexpected renderer source build command')
    files=[]
    for field,key in (('files','path'),('units','name'),('dropins','name')):
        for item in spec.get(field,[]):
            rel=safe(item.get('from',item[key]))
            file=source/rel
            require(file.is_file() and not file.is_symlink() and source.resolve() in file.resolve().parents,
                    'Missing or unsafe prepared native file: '+str(file))
            files.append((file,target/rel))
    # Preflight the full file set before creating the packing manifest.
    for src,dst in files:
        dst.parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(src,dst)
    spec.pop('build')
    write(target/'component.json',spec)


def check_prepared(source, meta):
    check_reviewed_metadata(meta)
    require(meta.get('componentRevisions')==COMPONENT_REVISIONS,'Prepared source has an older revision policy')
    for key,name in (('hudEtaOverlay','hud-eta'),('hudCollisionOverlay','hud-collision')):
        require(meta.get(key)=={'sha256':overlay_digest(HERE/'overlays'/name)},
                'Prepared source differs from the current production overlay: '+name)
    require(not git(source,'status','--porcelain','--untracked-files=no'),
            'Tracked prepared source changed after its release commit')
    for ident in IDS:
        file=source/('apps' if ident==APP_ID else 'native')/ident/(
            'mgu-app.json' if ident==APP_ID else 'component.json')
        require(read(file)['version']==own_version(meta['upstreamVersions'][ident],ident),
                'Prepared source version mismatch: '+ident)


def assemble(source, out, packaged, skip_socket_tests=False):
    meta=read(out/'upstream.json')
    check_prepared(source,meta)
    prior={c['id']:c for c in read(packaged/'catalog.json')['components']}
    require(set(prior)==set(IDS),'Unexpected saved catalog')
    epochs=meta['componentEpochs']
    require(all(isinstance(epochs.get(i),int) and epochs[i]>0 for i in IDS),
            'Prepared source is missing component epochs')
    daemon='waze-on-cluster'
    require(prior[daemon]['version']==own_version(meta['upstreamVersions'][daemon],daemon),
            'Daemon revision changed; it cannot be reused')

    app=source/'apps'/APP_ID
    for module in read(app/'mgu-app.json')['modules']:
        run(source,'node','--check',str(app/module))
    run_upstream_app_tests(source,skip_socket_tests,out/'validation')
    run(HERE.parent,sys.executable,str(HERE/'test_overlay.py'),'--app',str(app))
    run(source,'node','release/release.js','check',APP_ID)
    run(source,'node','release/release.js','build',APP_ID)
    build=source/'release/out'
    cat=read(build/'catalog.json')
    require(len(cat['components'])==1 and cat['components'][0]['id']==APP_ID,
            'Expected the isolated app build catalog')

    with tempfile.TemporaryDirectory(prefix='maps-native-pack-') as tmp:
        renderer=Path(tmp)/'cluster-render'
        renderer.mkdir()
        stage_built_tool(source/'native/cluster-render',renderer)
        for ident,folder in (('cluster-render',renderer),(daemon,packaged/daemon)):
            require(not read(folder/'component.json').get('build'),'Packing tree must not invoke a build')
            run(source,'node','release/tool_artifact.js',str(folder),'--out',str(build),
                env=dict(os.environ,SOURCE_DATE_EPOCH=str(epochs[ident])))
            version=own_version(meta['upstreamVersions'][ident],ident)
            artifact=build/(ident+'@'+version+'.tgz')
            if ident==daemon:
                saved=prior[ident]['artifact']
                require(artifact.stat().st_size==saved['size'] and digest(artifact)==saved['sha256'],
                        'Recovered daemon artifact is not byte-identical')
            # Use upstream's real catalogue builder and current source texts.
            code="""const r=require('./release/release');
const c=r.components().find(c=>c.id===process.argv[1]);
if(!c)throw new Error('component missing');
console.log(JSON.stringify(r.catalogEntry(c,process.argv[2])));"""
            entry=json.loads(subprocess.check_output(['node','-e',code,ident,str(artifact)],
                                                       cwd=source,text=True))
            cat['components'].append(entry)
    cat['components'].sort(key=lambda c:c['id'])
    write(build/'catalog.json',cat)
    check_prepared(source,meta)
    finalize(source,out)
    run(HERE.parent,sys.executable,str(HERE/'publish.py'),str(out),'--check')
    print('PASS: prepared app and locally built renderer packaged; capture daemon unchanged; output '+str(out))


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source',type=Path,required=True)
    parser.add_argument('--out',type=Path,required=True,help='Existing prepare.py output directory')
    parser.add_argument('--packaged',type=Path,default=HERE/'packaged')
    parser.add_argument('--skip-socket-tests',action='store_true',
                        help='Run every test, but permit confirmed listen EPERM on a restricted local host; CI stays strict')
    args=parser.parse_args()
    assemble(args.source.resolve(),args.out.resolve(),args.packaged.resolve(),args.skip_socket_tests)


if __name__=='__main__':
    main()
