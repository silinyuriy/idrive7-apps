#!/usr/bin/env python3
"""Check the actual Store packages. No car, SDK or network needed."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
from build import HERE, LANG, UP, JS, KIT, COMMON, PUBLISHED, original, unpack, build, lights_ui
from catalog import require


def read(path):
    return json.loads(path.read_bytes())


def verify(out, root, node, source):
    feed = read(out / 'catalog.json')
    ref = read(UP / 'published/catalog.json')
    require(feed['schema'] == ref['schema'] == 2, 'invalid schema')
    require([a['id'] for a in feed['components']] == [a['id'] for a in ref['components']], 'component list changed')
    for item, base in zip(feed['components'], ref['components']):
        if base['kind'] == 'tool':
            require(item == base, 'renderer pin changed')
            continue
        app = item['id']
        ver, title, about = LANG[app]
        if app == 'p96_lights':
            require(item['requires']['p96-renderd'] == '0.3.8', 'missing Garage renderer dependency')
        for key in ('kind', 'requires', 'mguHmi', 'build', 'uninstallable'):
            require(item.get(key) == base.get(key), key + ' changed')
        require((item['version'], item['title'], item['description']) == (ver, title, about), 'catalog mismatch')
        tgz = out / (app + '@' + ver + '.tgz')
        require(item['artifact'] == original.artifact(tgz, tgz.name), 'size or digest mismatch')
        original.inspect_app(tgz, app, ver, unit=item.get('build') == 'unit')
        tree = unpack(tgz)
        icon = out / (app + '.png')
        require(item['icon'] == icon.name and item['iconSha256'] == original.digest(icon)
                and icon.read_bytes() == tree[COMMON + 'images/' + app + '_icon.png'], 'icon mismatch')
        require(tree.get('package/licenses/LICENSE') and tree.get('package/licenses/MODIFICATIONS.txt'), 'license missing')
        if app == 'p96_lights':
            require(tree.get('package/licenses/NOTICE') and tree[JS + 'garage_ui.js'].find(b'Based on Paget96 Garage') >= 0,
                    'missing attribution')
        spec = json.loads(tree[KIT + 'app-spec.json'])
        require(spec['version'] == ver and spec['title'] == title, 'settings mismatch')
        locale = json.loads(tree[KIT + 'locale.json'])
        require(locale == dict(language='ru', strings=read(HERE / (app + '.json'))), 'wrong locale')
        for button, expected in [('Done', 'Готово'), ('Back', 'Назад'), ('Settings', 'Настройки')]:
            require(locale['strings'].get(button) == expected, 'sheet label missing: ' + button)
        bundle = tree[COMMON + 'texts/en_US.json']
        launcher, = json.loads(tree['package/rhmiData/application.json'])['application']['entryPoints']
        require(json.loads(bundle)[launcher['textId']] == title, 'launcher title mismatch')
        if app == 'szs_ambient':
            import xml.etree.ElementTree as ET
            ui = 'package/rhmiData/uiDescriptions/ID7/'
            components = json.loads(tree[ui + 'uiDescription.json'])['containers']['8']['components']
            xml = ET.fromstring(tree[ui + 'application.xml'])
            ids = [e.get('id') for e in xml.iter('component')]
            require(len(ids) == len(set(ids)) and set(components) <= set(ids), 'settings ID mismatch')
            sync, = [s for s in spec['settings'] if s['key'] == 'syncStart']
            require(sync['type'] == 'bool' and sync['default'] is True, 'start default')
            ident, = [key for key, c in components.items() if c['name'] == 'SET_SYNCSTART']
            require(xml.find(".//container[@id='8']//component[@id='" + ident + "']").get('type') == 'checkBox', 'start checkbox')
            sid = components[ident]['rows'][0]['Text']['value']
            require(json.loads(bundle)[sid] == sync['label'] == 'Одновременный старт контуров', 'start label')
        for name, data in tree.items():
            if name.startswith(COMMON + 'texts/') and name.endswith('.json'):
                require(data == bundle, 'inconsistent RHMI labels')
            if name.startswith(JS):
                target = root / app / name[len(JS):]
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data)
        print(app, ver, 'OK', flush=True)
    subprocess.run([node, HERE / 'test_zones.js', root / 'szs_ambient'], check=True, timeout=15)
    subprocess.run([node, HERE / 'test_cabin.js', root / 'szs_ambient'], check=True, timeout=15)
    subprocess.run([node, HERE / 'test_lights_g30.js', root / 'p96_lights'], check=True, timeout=15)
    subprocess.run([node, HERE / 'test_g30_stage.js', root / 'p96_lights'], check=True, timeout=45)
    subprocess.run([node, HERE / 'test_lights_start.js', root / 'p96_lights'], check=True, timeout=90)
    subprocess.run([node, HERE / 'test_lights_doors.js', root / 'p96_lights'], check=True, timeout=45)
    subprocess.run([node, HERE / 'test_lights_park.js', root / 'p96_lights'], check=True, timeout=15)
    subprocess.run([node, HERE / 'test_lights_retry.js', root / 'p96_lights'], check=True, timeout=45)
    subprocess.run([node, HERE / 'test_lights_retry.js', root / 'p96_lights', '--hold'], check=True, timeout=35)
    subprocess.run([node, HERE / 'test_lights_retry.js', root / 'p96_lights', '--arrival'], check=True, timeout=60)
    for extra in ('0', '150'):
        print('Lights RU layout 1600x' + str(520 + int(extra)), flush=True)
        subprocess.run([node, HERE / 'screens.js', root], check=True, timeout=100,
                       env=dict(os.environ, GARAGE_EXTRA=extra))
    if source:
        import smoke
        smoke.run(node, root, source)


def compare(cache, out, scratch):
    """Compare every unpacked byte so zlib differences between systems do not hide changes."""
    build(cache, scratch)
    for app, (ver, _, _) in LANG.items():
        name = f'{app}@{ver}.tgz'
        require(unpack(out / name) == unpack(scratch / name), 'different rebuild: ' + app)
        src = next(a for a in read(UP / 'published/catalog.json')['components'] if a['id'] == app)
        original_dir = UP / 'published' if app == 'szs_ambient' else cache
        old, new = unpack(original_dir / src['artifact']['name']), unpack(out / name)
        files = ['package/permissions.json', 'package/manifest.json', KIT + 'mgu.js']
        files += [file for file in old if file.startswith(JS) and file.endswith('.js')
                  and file not in {KIT + x for x in ('canvas.js', 'record.js', 'i18n.js')}
                  and file not in {'ambient_rgb': {JS + 'app.js'}, 'szs_ambient': {JS + 'pages.js', JS + 'lights.js', JS + 'app.js'},
                                   'p96_lights': {JS + n for n in ('pages.js', 'garage_ui.js', 'kit/display.js', 'scenes.js', 'looks.js', 'garage_app.js', 'lights.js', 'turns.js')}}[app]]
        if app == 'p96_lights':
            for dest, source in [('garage_ui.js','lib/ui.js'),('kit/display.js','kit/runtime/display.js')]:
                expected = lights_ui() if dest == 'garage_ui.js' else (HERE.parent / 'garage-ru' / source).read_bytes()
                require(new[JS + dest] == expected, 'different Garage UI ' + dest)
        require(all(old[file] == new[file] for file in files), 'unexpected code or permission change')
        require(not set(new).difference(old).difference(k for k in new if k.startswith('package/licenses/')
                    or (app == 'szs_ambient' and k == JS + 'cabin.js')
                    or (app == 'p96_lights' and k in {JS + 'g30.js', JS + 'g30_start.js', JS + 'g30_park.js'})
                    or k in {KIT + 'fonts/cyrillic.json', KIT + 'locale.json'}), 'unexpected file')
        print(app, 'rebuild and protected files OK', flush=True)


if __name__ == '__main__':
    cli = argparse.ArgumentParser()
    cli.add_argument('--node', default='node')
    cli.add_argument('--out', type=Path, default=PUBLISHED)
    cli.add_argument('--cache', type=Path, help='also rebuild and check against pinned originals')
    cli.add_argument('--paget', type=Path, help='source checkout for the optional simulated Lights integration test')
    args = cli.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        if args.cache:
            compare(args.cache, args.out, Path(tmp) / 'rebuild')
        verify(args.out, Path(tmp) / 'run', args.node, args.paget)
