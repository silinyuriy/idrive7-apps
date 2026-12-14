#!/usr/bin/env python3
"""Materialise the main MGU Store entries from the verified Russian feed."""
import argparse
import hashlib
import json
from pathlib import Path
import os
import subprocess
import tempfile
from build import HERE, REPO, PUBLISHED, original, unpack, encode
from catalog import require

ROOT = HERE / 'store'
MANIFEST = REPO / 'mgu-repo.json'
RENDERER = 'e212cd2a4854eaacd3cbfbdf91763f89a85040c2'  # upstream prebuilt git tree
SOURCE = 'fc75f26ab7b7382b3e8ed63e3d2f7627a19a50a4e13df5360cd62b471e535254'


def rel(path):
    return path.relative_to(REPO).as_posix()


def renderer(folder):
    # All official files including both services, their modes, assets and notices.
    entries = bytearray()
    for path in sorted(folder.iterdir()):
        require(path.is_file() and not path.is_symlink(), str(path))
        data = path.read_bytes()
        digest = hashlib.sha1(f'blob {len(data)}\0'.encode() + data).digest()
        mode = '100755' if path.stat().st_mode & 0o111 else '100644'
        entries.extend(f'{mode} {path.name}\0'.encode() + digest)
    require(hashlib.sha1(f'tree {len(entries)}\0'.encode() + entries).hexdigest() == RENDERER, 'renderer mismatch')
    require(original.digest(ROOT / 'renderer-source.tar.gz') == SOURCE, 'renderer source mismatch')


def files(folder, tree, write):
    for name, data in tree.items():
        path = folder / name
        require(not Path(name).is_absolute() and '..' not in Path(name).parts, 'invalid path')
        if write:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        require(not path.is_symlink() and path.read_bytes() == data, 'wrong bytes: ' + name)
    require({p.relative_to(folder).as_posix() for p in folder.rglob('*') if p.is_file()} == set(tree),
            'unexpected files in ' + str(folder))


def check_build(entry, item, node):
    # Test with only the files supplied by the Store, under a fixed output contract.
    with tempfile.TemporaryDirectory() as work:
        spec = entry['build']
        for name in (entry['path'], spec['node'], *spec['shared']):
            path = REPO / name
            for src in ([path] if path.is_file() else path.rglob('*')):
                if src.is_file():
                    dest = Path(work) / rel(src)
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    dest.write_bytes(src.read_bytes())
        out = Path(work) / 'out'
        out.mkdir()
        subprocess.run([node, spec['node'], entry['id']], cwd=work, check=True,
                       env={**os.environ, 'MGU_OUT': str(out)}, timeout=30)
        dest = out / item['artifact']['name']
        require(list(out.iterdir()) == [dest] and original.digest(dest) == item['artifact']['sha256'], 'store output')


def main(write, node):
    feed = json.loads((PUBLISHED / 'catalog.json').read_bytes())['components']
    doc = json.loads(MANIFEST.read_bytes())
    ids = {i['id'] for i in feed}
    require(ids == {'ambient_rgb', 'szs_ambient', 'p96_lights', 'p96-renderd'}, 'unexpected release set')
    require(ids.isdisjoint(t['id'] for t in doc['tools']) and all(not (REPO / 'apps' / i).exists() for i in ids),
            'duplicate MGU Store component')
    entries = [e for e in doc['components'] if e['id'] not in ids]
    for item in feed:
        app = item['id']
        folder = ROOT / app
        entry = {k: item[k] for k in ('id', 'kind', 'mguHmi', 'uninstallable', 'requires') if k in item}
        entry['path'] = rel(folder)
        if app == 'p96-renderd':
            renderer(folder)
            spec = json.loads((folder / 'component.json').read_bytes())
            require((spec['id'], spec['version']) == (app, item['version']), 'wrong renderer')
            entry.update(title='Paget96 Garage renderer', optional=spec['optional'],
                         description='Оригинальный модуль Paget96 Garage. Отрисовка интерфейса и автомобиля.')
        else:
            pkg = PUBLISHED / item['artifact']['name']
            require(original.digest(pkg) == item['artifact']['sha256'], 'archive mismatch')
            entry.update(title=item['title'], description=item['description'])
            if item.get('build') == 'unit':
                files(folder, unpack(pkg), write)
                entry['build'] = 'unit'
            else:
                meta = dict(id=app, version=item['version'], size=pkg.stat().st_size, sha256=original.digest(pkg))
                files(folder, {'app.json': encode(meta), 'icon.png': (PUBLISHED / item['icon']).read_bytes()}, write)
                entry['build'] = dict(node=rel(ROOT / 'package.js'), args=['{id}'], shared=[rel(pkg)])
                check_build(entry, item, node)
        entries.append(entry)
    if write:
        doc['components'] = entries
        MANIFEST.write_bytes(encode(doc))
    require(doc['components'] == entries, 'run repo_tree.py --write after rebuilding the release')
    print('MGU Store main: two offline packages, Lights source tree and original renderer verified')


if __name__ == '__main__':
    cli = argparse.ArgumentParser()
    cli.add_argument('--node', default='node')
    cli.add_argument('--write', action='store_true')
    args = cli.parse_args()
    main(args.write, str(Path(args.node).absolute()) if '/' in args.node else args.node)
