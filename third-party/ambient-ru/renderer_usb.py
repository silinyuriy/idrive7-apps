#!/usr/bin/env python3
"""Make a single-component USB mirror of the unchanged Paget96 Garage release."""
import argparse
import json
from pathlib import Path
import shutil
import tarfile
import tempfile

from build import CREDIT, PUBLISHED, encode, original
from repo_tree import ROOT, renderer
from catalog import require

ORIGIN = 'Paget96/Paget96-Garage'
NAME = 'p96-renderd@0.3.8.tgz'
SHA256 = 'a693ac97120502f287c0af380ab61c69b5f6f52dc3a4ff124e45ed676c0730b1'


def verify(archive, folder, spec):
    require(original.digest(archive) == SHA256, 'not the pinned upstream release')
    with tarfile.open(archive, 'r:gz') as package:
        paths = {'files/' + r['path']: int(r['mode'], 8) for r in spec['files']}
        paths.update({'units/' + r['name']: 0o644 for r in spec['units']})
        require(sorted(package.getnames()) == sorted(list(paths) + ['component.json']), 'unexpected files')
        for name, mode in paths.items():
            member = package.getmember(name)
            require(member.isfile() and member.mode == mode, name + ' mode')
            require(package.extractfile(member).read() == (folder / Path(name).name).read_bytes(), name)
        header = json.load(package.extractfile('component.json'))
        for key in ('id', 'kind', 'version', 'units', 'enable', 'postInstall', 'restart'):
            require(header[key] == spec[key], key)


def main(out, cache):
    require(not out.exists(), 'choose a new output directory')
    folder = ROOT / 'p96-renderd'
    renderer(folder)
    spec = json.loads((folder / 'component.json').read_bytes())
    entry, = [e for e in json.loads((PUBLISHED / 'catalog.json').read_bytes())['components'] if e['id'] == spec['id']]
    asset = entry['artifact']
    require(asset['name'] == NAME and asset['sha256'] == SHA256, 'unexpected release')
    require(asset['url'] == 'https://github.com/' + ORIGIN + '/releases/download/catalog/' + NAME.replace('@', '%40'), 'unexpected source')
    require(entry['requires'] == spec['requires'] and entry['version'] == spec['version'], 'release manifest')
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        root = Path(tmp) / 'usb'
        dest = root / 'mgu-repo' / 'paget96-garage'
        dest.mkdir(parents=True)
        archive = dest / NAME
        if cache:
            shutil.copyfile(cache / NAME, archive)
        else:
            original.fetch(asset['url'], archive, SHA256, asset['size'])
        require(archive.stat().st_size == asset['size'], 'wrong size')
        verify(archive, folder, spec)
        # Match the author's release metadata and the Store's usb-repo format.
        entry.pop('optional', None)
        entry.update(description=spec['description'], highest=spec['version'])
        asset['url'] = NAME
        (dest / 'catalog.json').write_bytes(encode(dict(schema=2, components=[entry])))
        (dest / 'mgu-copy.json').write_bytes(encode(dict(copyOf='github:' + ORIGIN)))
        shutil.copyfile(ROOT / 'renderer-source.tar.gz', root / 'renderer-source.tar.gz')
        for notice in ('LICENSE', 'LICENSE.mgu-renderd', 'NOTICE'):
            shutil.copyfile(folder / notice, root / notice)
        (root / 'README.txt').write_text(CREDIT + '\n\n'
            'Распакуйте содержимое архива в корень пустой флешки. Папка mgu-repo должна находиться в корне.\n'
            'На стоянке откройте MGU Store и обновите Paget96 Garage renderer из USB. '
            'Копия предназначена для исходного GitHub-каталога Paget96/Paget96-Garage.\n'
            'Если версия 0.3.8 или выше уже работает, обновите только приложения. '
            'Не удаляйте mgu-render и idrive7-renderd.\n'
            'https://github.com/silinyuriy/idrive7-apps/blob/main/docs/paget96-renderer-import.md\n', encoding='utf-8')
        root.rename(out)
    print(NAME, SHA256, 'verified, USB root:', out)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache', type=Path)
    parser.add_argument('--out', required=True, type=Path)
    args = parser.parse_args()
    main(args.out, args.cache)
