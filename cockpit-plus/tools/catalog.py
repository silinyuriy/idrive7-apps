#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
"""Build/check the offline Cockpit+ candidate using only the supplied files."""
import argparse
from hashlib import sha256
import json
from pathlib import Path, PurePosixPath
import tarfile

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / 'packages'
CP = ROOT / 'src/cockpit'
NATIVE = ROOT / 'src/idrive-apps'
MAPS = NATIVE / 'apps/robertn_waze_cluster'
KIT = CP / 'vendor/cauliflowermossgrape-idrive7-apps/kit/runtime'
IDS = {'id7_cockpit_plus', 'cockpit-fullview', 'robertn_waze_cluster', 'cluster-render', 'waze-on-cluster'}
UUIDS = {'id7_cockpit_plus': 'a24d2302-bda3-530d-a33d-525097a813ab',
         'robertn_waze_cluster': '4cf1bcda-5c71-473a-b104-9819ff081a93'}


def check(condition, msg):
    if not condition:
        raise ValueError(msg)


def load(path):
    return json.loads(path.read_bytes())


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def read_archive(path):
    result = {}
    with tarfile.open(path, 'r:gz') as tar:
        for member in tar:
            key = member.name
            parts = PurePosixPath(key).parts
            check(not key.startswith('/') and '..' not in parts and 'oap-sdk' not in key
                  and 'node_modules' not in parts and key not in result, key)
            if member.isdir():
                continue
            check(member.isfile() and member.size < 32 * 2**20, key)
            result[key] = tar.extractfile(member).read()
    return result


def verify_app(cid, spec, files):
    ver = spec['version']
    folder = 'package'
    if cid == 'robertn_waze_cluster':
        folder = cid + '@' + ver
        meta = json.loads(files['mgu-app.json'])
        check((meta['id'], meta['tree'], meta['version']) == (cid, folder, ver), 'Maps tree')
        check(files[folder + '/manifest.json'] == (MAPS / 'package/manifest.json').read_bytes(),
              'Maps SOME/IP manifest differs from source')
        for module in meta['modules']:
            check(files[module] == (MAPS / module).read_bytes(), module)
        for shared in ('cluster_render_client.js', 'cluster_render_text.js'):
            check(files['src/' + shared] == (NATIVE / 'native/cluster-render/js' / shared).read_bytes(), shared)
        stable = ROOT.parent / 'maps-x400/overlays/hud-eta/files/src'
        if stable.is_dir():
            for module in ('hud_eta_runtime.js', 'hud_eta_route.js', 'hud_nav_route.js', 'hud_eta_font.js', 'redline_nav.js'):
                check(files['src/' + module] == (stable / module).read_bytes(), 'existing HUD ' + module)
    else:
        script = 'package/javascript/'
        for fn in ('overlay_renderer.js', 'nav_tracker.js', 'main.js', 'hud_nav_renderer.js', 'media_tracker.js'):
            check(files[script + ('app.js' if fn == 'main.js' else fn)] == (CP / 'apps' / cid / fn).read_bytes(), fn)
        check(files[script + 'kit/fonts/cyrillic.json'] == (KIT / 'fonts/cyrillic.json').read_bytes(), 'Cyrillic')
        app = json.loads(files[script + 'kit/app-spec.json'])
        check((app['id'], app['version']) == (cid, ver), 'app spec')
        ui = json.loads(files['package/rhmiData/variantGroups/Common/texts/ru_RU.json'])
        check(ui['SID_APP_LANG_DETECT'] == 'ru' and 'Стрелка по центру' in ui.values(), 'RHMI')
        ru = json.loads(files[script + 'kit/locales/ru.json'])
        keys = set()
        for screen in app['screens']:
            keys.add(screen['title'])
            keys.update(button[1] for button in screen.get('buttons', []))
            keys.update(i[2] for i in screen.get('items', []) if len(i) > 2 and isinstance(i[2], str))
        for setting in app['settings']:
            keys.add(setting['label'])
            keys.update(op[1] for op in setting.get('options', []))
        missing = [k for k in keys if not ru.get(k)]
        check(not missing, 'missing RU ' + str(missing))
        print(len(keys), 'unique RU labels on', len(app['screens']), 'screens')
    for file in ('package.json', 'npm-shrinkwrap.json', 'rhmiData/application.json'):
        data = json.loads(files[folder + '/' + file])
        if file.startswith('rhmiData'):
            data = data['application']
            check(data['uuid'] == UUIDS[cid], 'UUID ' + cid)
        check((data['name'], data['version']) == (cid, ver), cid + '/' + file)


def verify_tool(cid, spec, files, source):
    meta = json.loads(files['component.json'])
    for k in ('id', 'version', 'kind', 'mguHmi', 'activate', 'deactivate', 'restart'):
        check(meta.get(k) == spec.get(k), cid + '.' + k)
    names = {'component.json'}
    expected = {f['path']: f for f in spec['files']}
    check(len(meta['files']) == len(expected), cid + ' file count')
    for entry in meta['files']:
        name = entry['path']
        data = files['files/' + name]
        check(entry['sha256'] == sha256(data).hexdigest(), name + ' digest')
        check(entry['mode'] == expected[name]['mode'], name + ' mode')
        orig = expected[name].get('from', 'files/' + name if cid == 'cockpit-fullview' else name)
        if orig.startswith('build/target/'):
            check(data.startswith(b'\x7fELF\x02\x01') and data[18:20] == b'\x3e\x00', name + ' architecture')
        else:
            check(data == (source / orig).read_bytes(), orig)
        names.add('files/' + name)
    for category in ('units', 'dropins'):
        for entry in spec.get(category, []):
            prefix = category + '/' + (entry['unit'] + '.d/' if category == 'dropins' else '')
            names.add(prefix + entry['name'])
            check(files[prefix + entry['name']] == (source / entry['from']).read_bytes(), entry['name'])
    check(names == set(files), cid + ' inventory')
    if cid == 'waze-on-cluster':
        conf = files['files/waze-on-cluster.conf'].splitlines()
        check(b'tex_size = 1632x720' in conf and b'turn_card = off' in conf, 'map defaults')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--write', action='store_true', help='seal locally built packages')
    args = parser.parse_args()
    ref = ROOT / 'reference-catalog.json'
    check(digest(ref) == load(ROOT / 'upstream.json')['verifiedUpstreamSHA256']['catalog.json'], 'upstream catalog')
    catalog = load(ref)
    entries = catalog['components']
    check(catalog['schema'] == 2 and len(entries) == 5 and {c['id'] for c in entries} == IDS, 'schema')
    for c in entries:
        cid = c['id']
        if cid == 'id7_cockpit_plus':
            spec = load(CP / 'apps/id7_cockpit_plus/app.json')
            c['texts']['ru'] = {'title': 'Cockpit+', 'description': 'Карта на приборной панели, подсказки манёвров и время прибытия. Стандартный и полноэкранный режимы.'}
        elif cid == 'robertn_waze_cluster':
            spec = dict(load(MAPS / 'mgu-app.json'), **load(MAPS / 'release.json'))
            check(c['build'] == 'unit', 'map linking')
        else:
            source = (CP / 'tools' if cid == 'cockpit-fullview' else NATIVE / 'native') / cid
            spec = load(source / 'component.json')
            if cid == 'cockpit-fullview':
                c['texts']['ru'] = {'title': 'Полноэкранный режим Cockpit+', 'description': 'Настраивает вывод карты и предотвращает дублирование показаний на приборной панели.'}
        c['version'] = spec['version']
        if 'requires' in spec:
            c['requires'] = spec['requires']
        if c.get('icon'):
            c['iconSha256'] = digest(DIST / c['icon'])
        file = DIST / (cid + '@' + c['version'] + '.tgz')
        files = read_archive(file)
        if c['kind'] == 'app':
            verify_app(cid, spec, files)
        else:
            verify_tool(cid, spec, files, source)
        c['artifact'] = dict(name=file.name, size=file.stat().st_size, sha256=digest(file))
        print('OK', file.name, len(files), 'files')
    versions = {c['id']: c['version'] for c in entries}
    for c in entries:
        for name, ver in c.get('requires', {}).items():
            # Only the standalone Maps app requires the guarded G30 host.
            old_host = (c['id'] in ('id7_cockpit_plus', 'waze-on-cluster') and name == 'cluster-render'
                        and ver == '2.9.1011' and versions.get(name) == '2.9.1028')
            check(versions.get(name) == ver or old_host or name == 'mgu-deploy', name + ' ' + ver)
    check({f.name for f in DIST.glob('*.tgz')} == {c['artifact']['name'] for c in entries}, 'stale package')
    target = DIST / 'catalog.json'
    if args.write:
        target.write_text(json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')
    check(catalog == load(target), 'catalog does not match packages')
    print('Offline candidate verified', digest(target))


if __name__ == '__main__':
    main()
