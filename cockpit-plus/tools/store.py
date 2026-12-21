#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
"""Stage or verify the five reviewed Cockpit+ components for MGU repo-tree."""
import argparse
from hashlib import sha256
import json
from pathlib import PurePosixPath

from catalog import ROOT, DIST, IDS, check, digest, load, read_archive

APP = 'id7_cockpit_plus'
MAPS = 'robertn_waze_cluster'
FULL = 'cockpit-fullview'
STORE = ROOT / 'store'
REPO = ROOT.parent / 'mgu-repo.json'


def encoded(data):
    return (json.dumps(data, ensure_ascii=False, indent=2) + '\n').encode()


def tool(files, cid, version):
    # Store reads "from" in the repository and regenerates the target paths
    # and hashes in the deploy manifest. No hook or service changes here.
    meta = json.loads(files['component.json'])
    check((meta['id'], meta['kind'], meta['version']) == (cid, 'tool', version), cid)
    paths = {'component.json'}
    for item in meta['files']:
        name = 'files/' + item['path']
        check(sha256(files[name]).hexdigest() == item['sha256'], name)
        item['from'] = name
        paths.add(name)
    for unit in meta['units']:
        unit['from'] = 'units/' + unit['name']
        paths.add(unit['from'])
    for item in meta.get('dropins', []):
        item['from'] = 'dropins/' + item['unit'] + '.d/' + item['name']
        paths.add(item['from'])
    check(paths == set(files), 'Unmapped files in ' + cid)
    files['component.json'] = encoded(meta)


def payload(c):
    cid, v, art = c['id'], c['version'], c['artifact']
    check(art['name'] == cid + '@' + v + '.tgz', cid)
    archive = DIST / art['name']
    check(archive.stat().st_size == art['size'] and digest(archive) == art['sha256'], cid)
    if cid == APP:
        icon = DIST / c['icon']
        check(digest(icon) == c['iconSha256'], 'icon')
        return {'app.json': encoded(dict(id=cid, version=v, size=art['size'], sha256=art['sha256'])),
                'icon.png': icon.read_bytes()}
    files = read_archive(archive)
    if cid == MAPS:
        app = json.loads(files['mgu-app.json'])
        check((app['id'], app['version']) == (cid, v), cid)
    else:
        tool(files, cid, v)
    return files


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--write', action='store_true', help='stage from approved packages')
    write = parser.parse_args().write
    entries = load(DIST / 'catalog.json')['components']
    parts = {c['id']: c for c in entries}
    check(len(entries) == len(IDS) and set(parts) == IDS, 'Unexpected component set')
    spec = load(REPO)
    rows = spec['components']
    for cid in ('cluster-render', 'waze-on-cluster', MAPS, FULL, APP):
        c = parts[cid]
        files = payload(c)
        directory = STORE / cid
        executable = set()
        if c['kind'] == 'tool':
            manifest = json.loads(files['component.json'])
            executable = {item['from'] for item in manifest['files'] if int(item['mode'], 8) & 0o111}
        for key, data in files.items():
            path = PurePosixPath(key)
            check(path.as_posix() == key and not path.is_absolute() and '..' not in path.parts
                  and '\\' not in key, key)
            dest = directory / key
            if write:
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(data)
                dest.chmod(0o755 if key in executable else 0o644)
            check(not dest.is_symlink() and dest.read_bytes() == data, str(dest))
            check(bool(dest.stat().st_mode & 0o111) == (key in executable), 'Mode ' + str(dest))
        check(set(files) == {str(p.relative_to(directory)) for p in directory.rglob('*') if p.is_file()},
              'Stale Store input in ' + cid)
        matches = [r for r in rows + spec['tools'] if r['id'] == cid]
        if not matches and write and cid in (APP, FULL):
            row = {k: c[k] for k in ('id', 'kind', 'title', 'description', 'texts', 'uninstallable', 'mguHmi')}
            rows.insert(next(i for i, r in enumerate(rows) if r['id'] == (FULL if cid == APP else MAPS)) + 1, row)
            matches.append(row)
        check(len(matches) == 1 and not (ROOT.parent / 'apps' / cid).exists(), 'Store id: ' + cid)
        row = matches[0]
        required = dict(c.get('requires', {}))
        if cid == FULL:
            # FullView configures the decoder at activation and skips absent services.
            required.update(parts[MAPS]['requires'])
            required.update(parts['waze-on-cluster']['requires'])
        if cid == APP:
            # The published overlay still requires its original minimum.
            # An independent Maps update must not rewrite other Store entries.
            required[MAPS] = '0.7.1001'
            check(tuple(map(int, parts[MAPS]['version'].split('.'))) >= (0, 7, 1001), 'Maps minimum')
        fields = {'path': 'cockpit-plus/store/' + cid, 'requires': required}
        if cid == APP:
            fields['build'] = {'node': 'cockpit-plus/store/package.js', 'args': ['{id}'],
                               'shared': ['cockpit-plus/packages/' + c['artifact']['name']]}
        if cid == MAPS:
            fields['build'] = 'unit'
        if write:
            row.update(fields)
        for key, value in dict(fields, kind=c['kind'], mguHmi=c['mguHmi']).items():
            check(row.get(key) == value, cid + ' ' + key)
        print(cid, c['version'], len(files), 'Store inputs verified')
    if write:
        REPO.write_bytes(encoded(spec))


if __name__ == '__main__':
    main()
