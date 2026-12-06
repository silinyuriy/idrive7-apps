#!/usr/bin/env python3
"""Verify the produced catalog and preserve complete corresponding source."""
import argparse
import gzip
import hashlib
import json
import shutil
import subprocess
import tarfile
from pathlib import Path

from prepare import APP_ID, IDS, check_reviewed_metadata, own_version
from publish import require, read, write, digest


def archive_source(export, target, epoch):
    """The complete exported tree, stable across machines and checkout times."""
    with target.open('wb') as raw:
        with gzip.GzipFile(filename='', fileobj=raw, mode='wb', mtime=0) as compressed:
            with tarfile.open(fileobj=compressed, mode='w', format=tarfile.PAX_FORMAT) as tar:
                for p in [export] + sorted(export.rglob('*')):
                    rel = p.relative_to(export).as_posix()
                    info = tar.gettarinfo(str(p), '.' if rel == '.' else './'+rel)
                    require(info.isfile() or info.isdir(), 'Unexpected source member: '+rel)
                    info.uid = info.gid = 0
                    info.uname = info.gname = ''
                    info.mtime = epoch
                    info.mode = 0o755 if info.isdir() or info.mode & 0o111 else 0o644
                    if info.isfile():
                        with p.open('rb') as src:
                            tar.addfile(info, src)
                    else:
                        tar.addfile(info)


def check_exported_app(export, artifact):
    """No new module/font/license may be missing from git archive HEAD."""
    app = export/'apps'/APP_ID
    source_manifest = read(app/'mgu-app.json')
    with tarfile.open(artifact, 'r:gz') as tar:
        manifest = json.load(tar.extractfile('mgu-app.json'))
        tree = manifest['tree']
        manifest['tree'] = source_manifest['tree']
        require(manifest == source_manifest, 'App artifact/source manifest mismatch')
        for member in tar:
            if not member.isfile() or member.name == 'mgu-app.json':
                continue
            name = member.name
            if name.startswith(tree+'/'):
                name = source_manifest['tree']+name[len(tree):]
            source = app/name
            require(source.is_file(), 'File absent from committed source: '+name)
            require(digest(source) == hashlib.sha256(tar.extractfile(member).read()).hexdigest(),
                    'App artifact/source content mismatch: '+name)


def finalize(src, out):
    # Local saved-source builds and fresh upstream builds construct metadata in
    # different insertion orders. Canonicalize it before recording provenance.
    meta = json.loads(json.dumps(read(out/'upstream.json'), sort_keys=True))
    check_reviewed_metadata(meta)
    write(out/'upstream.json',meta)
    build = src/'release/out'
    cat = read(build/'catalog.json')
    require(cat['schema'] == 2 and {c['id'] for c in cat['components']} == set(IDS)
            and len(cat['components']) == 3, 'Expected exactly three X400 components')
    app_artifact = None
    for c in cat['components']:
        a = c['artifact']
        require(a['name'] == c['id']+'@'+c['version']+'.tgz', 'Wrong artifact name')
        f = build/a['name']
        require(f.stat().st_size == a['size'] and digest(f) == a['sha256'],
                'Artifact hash/size mismatch: '+c['id'])
        shutil.copyfile(f, out/f.name)
        if c.get('icon'):
            require(c['icon'] == APP_ID+'.png', 'Wrong app icon name')
            f = build/c['icon']
            require(digest(f) == c['iconSha256'], 'App icon hash mismatch')
            shutil.copyfile(f, out/f.name)
        if c['id'] == APP_ID:
            c.setdefault('texts', {}).setdefault('ru', {})['title'] = 'Карты на приборках X400'
            app_artifact = build/a['name']
        require(c['version'] == own_version(meta['upstreamVersions'][c['id']], c['id']),
                'Wrong component channel version: '+c['id'])
    cat.update(meta)
    # Full source, including license files, build instructions and submodules.
    # Use upstream's clean committed-source export, then normalize tar metadata.
    export = Path(subprocess.check_output(
        ['node', '-e', "console.log(require('./release/release').exportHead())"],
        cwd=src, text=True).strip())
    source = out/'x400-source.tar.gz'
    try:
        check_exported_app(export, app_artifact)
        provenance=export/'x400-build'
        provenance.mkdir(exist_ok=True)
        write(provenance/'upstream.json',meta)
        write(provenance/'reviewed-upstream.json',meta['reviewedUpstream'])
        archive_source(export, source, max(meta['componentEpochs'].values()))
    finally:
        shutil.rmtree(export)
    cat['correspondingSource'] = {'name': source.name, 'size': source.stat().st_size,
                                 'sha256': digest(source)}
    write(out/'catalog.json', cat)
    print('Verified catalog, all three artifacts and complete corresponding source')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('out', type=Path)
    args = parser.parse_args()
    finalize(args.source.resolve(), args.out.resolve())


if __name__ == '__main__':
    main()
