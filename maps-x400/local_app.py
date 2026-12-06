#!/usr/bin/env python3
"""Build only the HUD app from saved corresponding source; retain native bytes.

For a legacy package without componentEpochs, pass each native release tag's
commit timestamp with --native-epoch ID=SECONDS. A recovered artifact is accepted
only if its hash and size are identical to the already published catalog.
Nothing in this command stages, commits or publishes to the idrive7 repository.
"""
import argparse
import hashlib
import os
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path

from finalize import finalize
from prepare import (APP_ID, COMPONENT_REVISIONS, HERE, IDS, apply_overlay,
                     check_reviewed_metadata, component_commit, own_version,
                     reviewed_upstream, version_component)
from publish import MAX_FILE, digest, read, require, safe, semver, write


def unpack_source(archive, target):
    seen=set()
    total=0
    epoch=None
    with tarfile.open(archive, 'r:gz') as tar:
        for member in tar:
            name=member.name
            if name in ('.','./') and member.isdir():
                continue
            if name.startswith('./'):
                name=name[2:]
            path=safe(name)
            require('.git' not in path.parts, 'Source archive must not contain Git administration files')
            require(member.isfile() or member.isdir(), 'Unexpected source member: '+name)
            require(name not in seen, 'Duplicate source member: '+name)
            seen.add(name)
            dest=target/path
            if member.isdir():
                dest.mkdir(parents=True,exist_ok=True)
                continue
            total+=member.size
            require(member.size<=MAX_FILE and total<200*1024*1024, 'Source archive exceeds size limit')
            dest.parent.mkdir(parents=True,exist_ok=True)
            with tar.extractfile(member) as src, dest.open('xb') as out:
                shutil.copyfileobj(src,out)
            dest.chmod(0o755 if member.mode & 0o111 else 0o644)
            if name=='apps/'+APP_ID+'/mgu-app.json':
                epoch=int(member.mtime)
    require(epoch is not None, 'Source archive has no Maps app')
    return epoch


def tree_digest(root):
    h=hashlib.sha256()
    for p in sorted(root.rglob('*')):
        if p.is_file():
            h.update(p.relative_to(root).as_posix().encode()+b'\0')
            h.update(hashlib.sha256(p.read_bytes()).digest())
    return h.hexdigest()


def run(root, *args, env=None):
    subprocess.run(args,cwd=root,env=env,check=True)


def rebuild(packaged, work, out, native_epochs, skip_socket_tests=False):
    require(not work.exists() or not any(work.iterdir()), 'Use an empty work directory')
    require(not out.exists() or not any(out.iterdir()), 'Use an empty output directory')
    require(work!=out, 'Work and output directories must differ')
    work.mkdir(parents=True,exist_ok=True)
    out.mkdir(parents=True,exist_ok=True)
    previous=read(packaged/'catalog.json')
    meta=read(packaged/'upstream.json')
    meta['reviewedUpstream']=reviewed_upstream()
    check_reviewed_metadata(meta)
    prior={c['id']:c for c in previous['components']}
    require(set(prior)==set(IDS), 'Unexpected saved catalog')
    archive=packaged/'x400-source.tar.gz'
    if previous.get('correspondingSource'):
        desc=previous['correspondingSource']
        require(desc['size']==archive.stat().st_size and desc['sha256']==digest(archive),
                'Saved source hash/size mismatch')
    app_epoch=unpack_source(archive,work)
    epochs=dict(meta.get('componentEpochs',{}))
    epochs.setdefault(APP_ID,app_epoch)
    for i in IDS[:-1]:
        if i in native_epochs:
            require(i not in epochs or epochs[i]==native_epochs[i], 'Native epoch conflicts with saved metadata')
            epochs[i]=native_epochs[i]
        require(isinstance(epochs.get(i),int) and epochs[i]>0,
                'Supply the released native tag commit time with --native-epoch '+i+'=SECONDS')
    for i in IDS:
        file=work/('apps' if i==APP_ID else 'native')/i/('mgu-app.json' if i==APP_ID else 'component.json')
        require(read(file)['version']==prior[i]['version'], 'Saved source/catalog version mismatch: '+i)
    new=own_version(meta['upstreamVersions'][APP_ID],APP_ID)
    require(semver(new)>semver(prior[APP_ID]['version']),
            'Local overlay build requires the preceding app revision; use released upstream source for daily builds')
    env=dict(os.environ,GIT_AUTHOR_DATE=str(epochs[APP_ID])+' +0000',
             GIT_COMMITTER_DATE=str(epochs[APP_ID])+' +0000')
    run(work,'git','init','--quiet')
    run(work,'git','add','-f','-A','--','.')
    run(work,'git','-c','user.name=X400 build',
        '-c','user.email=41898282+github-actions[bot]@users.noreply.github.com',
        'commit','--quiet','-m','Saved X400 corresponding source: '+previous['commit'],env=env)
    native_before=tree_digest(work/'native')
    overlay=apply_overlay(work)
    require(tree_digest(work/'native')==native_before, 'App overlay modified native source')
    version_component(work,APP_ID,prior[APP_ID]['version'],new,dependencies=False)
    # Existing requirements already use the native channel; a newly added
    # requirement in the overlay starts at its upstream version.
    release=work/'apps'/APP_ID/'release.json'
    app_release=read(release)
    for dep,v in app_release.get('requires',{}).items():
        if dep in IDS and semver(v)[2]<1000:
            app_release['requires'][dep]=own_version(v,dep)
    write(release,app_release)
    component_commit(work,'HEAD','X400 HUD ETA: '+APP_ID+' '+new,['apps/'+APP_ID])
    app=work/'apps'/APP_ID
    for module in read(app/'mgu-app.json')['modules']:
        run(work,'node','--check',str(app/module))
    tests=('i18n',) if skip_socket_tests else ('control','page','profiles','i18n')
    if skip_socket_tests:
        print('SKIPPED locally by explicit option: upstream control/page/profiles require Unix socket bind; CI still requires them',flush=True)
    for name in tests:
        run(work,'node',str(app/'tools'/('test_'+name+'.js')))
    run(HERE.parent,sys.executable,str(HERE/'test_overlay.py'),'--app',str(app))
    run(work,'node','release/release.js','check',APP_ID)
    run(work,'node','release/release.js','build',APP_ID)
    build=work/'release/out'
    cat=read(build/'catalog.json')
    require(len(cat['components'])==1 and cat['components'][0]['id']==APP_ID, 'Unexpected app build catalog')
    for i in IDS[:-1]:
        # The published native manifests no longer have a build command. The
        # upstream packer merely repacks their existing files and service units.
        require(not read(packaged/i/'component.json').get('build'), 'Native reuse must not run a build')
        run(work,'node','release/tool_artifact.js',str(packaged/i),'--out',str(build),
            env=dict(os.environ,SOURCE_DATE_EPOCH=str(epochs[i])))
        a=prior[i]['artifact']; artifact=build/a['name']
        require(artifact.stat().st_size==a['size'] and digest(artifact)==a['sha256'],
                'Recovered native artifact is not byte-identical: '+i)
        cat['components'].append(prior[i])
    cat['components'].sort(key=lambda c:c['id'])
    write(build/'catalog.json',cat)
    meta.update({'componentRevisions':COMPONENT_REVISIONS,'componentEpochs':epochs,
                 'hudEtaOverlay':overlay})
    write(out/'upstream.json',meta)
    finalize(work,out)
    run(HERE.parent,sys.executable,str(HERE/'publish.py'),str(out),'--check')
    print('PASS: app '+new+' built reproducibly; both native artifacts are unchanged; output '+str(out))


def epoch_argument(value):
    name,sep,seconds=value.partition('=')
    if not sep or name not in IDS[:-1] or not seconds.isdigit() or int(seconds)<=0:
        raise argparse.ArgumentTypeError('Expected native-component-id=positive-unix-seconds')
    return name,int(seconds)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--packaged',type=Path,default=HERE/'packaged')
    parser.add_argument('--work',type=Path,required=True)
    parser.add_argument('--out',type=Path,required=True)
    parser.add_argument('--native-epoch',type=epoch_argument,action='append',default=[])
    parser.add_argument('--skip-socket-tests',action='store_true',
                        help='For restricted local environments only; CI retains control/page/profiles socket tests')
    args=parser.parse_args()
    rebuild(args.packaged.resolve(),args.work.resolve(),args.out.resolve(),dict(args.native_epoch),args.skip_socket_tests)


if __name__=='__main__':
    main()
