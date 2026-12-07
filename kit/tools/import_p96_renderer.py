#!/usr/bin/env python3
"""Import the original, pinned Paget96 Garage renderer; never advertise an incomplete tool."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile

UPSTREAM = 'https://github.com/Paget96/Paget96-Garage.git'
COMMIT = '0a6212766e8898d9a857ee1aa1eec287dac755f6'
RENDERER_TREE = 'd85b0c4679e58d3eb75984acb4e8d4f1b952fe34'
PREBUILT_TREE = '633dfc19e1225b2288f45965fb6675b88ccc4324'
DEST = Path('third_party/paget96-garage')
SELECTED = ('renderer', 'LICENSE', 'NOTICE', 'TRADEMARKS.md', 'README.md', 'tools/pack_car.py')
LOCKED = {
    'p96-renderd': ('a2739d1231b3ad05dd72c78feb559e763ebf2c0c', 189008),
    'garage_car.bin': ('5e5cb2258a56b3f6ced95e5fb4992ee49c6f6b2e', 56845803),
    'component.json': ('9236e84e80065200acec18bb97dd70b7a6041047', 1739),
}
ENTRY = {'id': 'p96-renderd', 'path': str(DEST / 'renderer/prebuilt'),
         'optional': True, 'uninstallable': True, 'mguHmi': ['ID7', 'ID8']}


def need(ok, message):
    if not ok:
        raise ValueError(message)


def git(repo, *args):
    return subprocess.check_output(['git', '-C', str(repo), *args])


def blob_id(path):
    h = hashlib.sha1()
    h.update(('blob %d\0' % path.stat().st_size).encode('ascii'))
    with path.open('rb') as src:
        for chunk in iter(lambda: src.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def tracked(repo):
    need(git(repo, 'rev-parse', COMMIT + ':renderer').decode().strip() == RENDERER_TREE, 'Renderer tree mismatch')
    need(git(repo, 'rev-parse', COMMIT + ':renderer/prebuilt').decode().strip() == PREBUILT_TREE, 'Prebuilt tree mismatch')
    raw = git(repo, 'ls-tree', '-r', '-z', COMMIT, '--', *SELECTED)
    files = {}
    for row in raw.split(b'\0'):
        if not row:
            continue
        meta, name = row.split(b'\t', 1)
        mode, kind, sha = meta.decode('ascii').split()
        p = Path(name.decode('utf-8'))
        need(kind == 'blob' and mode in ('100644', '100755') and not p.is_absolute() and '..' not in p.parts,
             'Unsupported upstream entry: ' + str(p))
        files[p] = (mode, sha)
    return files


def verify(folder, files):
    for rel, (mode, sha) in files.items():
        p = folder / rel
        need(p.is_file() and not p.is_symlink() and blob_id(p) == sha, 'Missing or changed upstream file: ' + str(rel))
        need(bool(p.stat().st_mode & 0o111) == (mode == '100755'), 'File mode mismatch: ' + str(rel))
    pre = folder / 'renderer/prebuilt'
    for name, (sha, size) in LOCKED.items():
        p = pre / name
        need(p.stat().st_size == size and blob_id(p) == sha, 'Locked prebuilt mismatch: ' + name)
    comp = json.loads((pre / 'component.json').read_text(encoding='utf-8'))
    need((comp['id'], comp['version'], comp['kind']) == ('p96-renderd', '0.3.3', 'tool'), 'Wrong component identity')
    for item in comp['files'] + comp['units']:
        rel = Path(item.get('from', item.get('path', item.get('name'))))
        need(not rel.is_absolute() and '..' not in rel.parts and (pre / rel).is_file(), 'Missing tool member: ' + str(rel))
    with (pre / 'p96-renderd').open('rb') as fp:
        need(fp.read(4) == b'\x7fELF', 'Not the original ELF renderer')
    with (pre / 'garage_car.bin').open('rb') as fp:
        need(fp.read(8) == b'G20CAR04', 'Not the original rendered image pack')
    # The publisher's source fingerprint check is run on the pinned, verified source.
    subprocess.check_call(['python3', str(folder / 'renderer/tools/prebuilt.py'), 'check'])
    return comp


def import_renderer(root, local):
    root = root.resolve()
    manifest = root / 'mgu-repo.json'
    config = json.loads(manifest.read_text(encoding='utf-8'))
    need(config['schema'] == 1, 'Expected a repo-tree Store manifest')
    existing = [c for c in config.get('components', []) + config.get('tools', []) if c.get('id') == ENTRY['id']]
    need(not existing or existing == [ENTRY], 'Another p96-renderd entry already exists; refusing to overwrite it')
    with tempfile.TemporaryDirectory(prefix='.p96-import-', dir=root) as td:
        work = Path(td)
        if local:
            source = local.resolve()
        else:
            source = work / 'upstream'
            source.mkdir()
            git(source, 'init', '-q')
            git(source, 'fetch', '--depth=1', '--no-tags', UPSTREAM, COMMIT)
            need(git(source, 'rev-parse', 'FETCH_HEAD').decode().strip() == COMMIT, 'Unexpected fetched commit')
        files = tracked(source)
        stage = work / 'staged'
        stage.mkdir()
        archive = work / 'renderer.tar'
        with archive.open('wb') as out:
            subprocess.check_call(['git', '-C', str(source), 'archive', '--format=tar', COMMIT, *SELECTED], stdout=out)
        with tarfile.open(archive, 'r:') as tar:
            for m in tar:
                rel = Path(m.name)
                need(not rel.is_absolute() and '..' not in rel.parts, 'Unsafe archive path')
                if m.isdir():
                    continue
                need(m.isfile() and rel in files, 'Unexpected archive member: ' + m.name)
                p = stage / rel
                p.parent.mkdir(parents=True, exist_ok=True)
                with tar.extractfile(m) as src, p.open('xb') as out:
                    shutil.copyfileobj(src, out)
                p.chmod(0o755 if files[rel][0] == '100755' else 0o644)
        verify(stage, files)
        (stage / 'MIRROR.md').write_text(
            'Based on Paget96 Garage by Danijel Markov (Paget96) - github.com/Paget96/Paget96-Garage\n\n'
            'Unmodified original renderer 0.3.3, source commit ' + COMMIT + '. '
            'Original NOTICE, LICENSE, TRADEMARKS and README are retained. The rendered car images '
            'retain the original credit to Gerda on Sketchfab (BMW G20 330i, Sketchfab Free Standard license); '
            'no original 3D model is included. This mirror does not imply endorsement.\n', encoding='utf-8')
        dest = root / DEST
        if dest.exists():
            verify(dest, files)
            need((dest / 'MIRROR.md').read_bytes() == (stage / 'MIRROR.md').read_bytes(), 'Existing mirror metadata differs')
        else:
            dest.parent.mkdir(parents=True, exist_ok=True)
            os.replace(stage, dest)
        if not existing:
            config.setdefault('tools', []).append(ENTRY)
            new = work / 'mgu-repo.json'
            new.write_text(json.dumps(config, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
            os.replace(new, manifest)
    print('Verified original p96-renderd 0.3.3, source and all tool members; optional entry ready in mgu-repo.json')


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[2])
    ap.add_argument('--upstream', type=Path, help='An existing Git checkout containing the pinned source commit')
    args = ap.parse_args()
    import_renderer(args.root, args.upstream)
