#!/usr/bin/env python3
"""Fork release gate: Russian catalogs, app metadata and SDK-free builds."""
import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path
import localize

ROOT = Path(__file__).resolve().parents[2]
LOCALES = ROOT / 'kit/runtime/locales'

def require(condition, message):
    if not condition:
        raise ValueError(message)

def pairs(items):
    result = {}
    for key, value in items:
        require(key not in result, 'Duplicate JSON key: ' + key)
        result[key] = value
    return result

def load(path):
    return json.loads(path.read_text(encoding='utf-8'), object_pairs_hook=pairs)

def version(value):
    require(isinstance(value, str) and re.fullmatch(r'\d+\.\d+\.\d+', value), 'Invalid release version: ' + str(value))
    return tuple(map(int, value.split('.')))

def labels(spec):
    yield spec['title']
    for screen in spec.get('screens', []):
        yield screen.get('title', '')
        for button in screen.get('buttons', []):
            yield button[1]
        for item in screen.get('items', []):
            if len(item) > 2:
                yield item[2]
    for setting in spec.get('settings', []):
        yield setting['label']
        for option in setting.get('options', []):
            yield option[1]
        yield from setting.get('labels', {}).values()

def check_placeholders(path, words):
    # The optional :text specifier localizes a nested label, preserving its slot.
    def slots(value):
        return sorted(re.findall(r'\{(\d+)(?::[^}]+)?\}', value))
    for key, value in words.items():
        require(isinstance(value, str) and value.strip() and '\ufffd' not in value,
                f'{path}: empty or invalid translation of {key!r}')
        require(slots(key) == slots(value), f'{path}: format arguments changed for {key!r}')

def check_other_catalogs(conf):
    garage = ROOT / 'third-party/garage-ru/kit/runtime/locales'
    ambient = ROOT / 'third-party/ambient-ru'
    check_placeholders(garage, load(garage / 'ru.json'))
    for item in conf['components']:
        if item['kind'] != 'app':
            continue
        app = item['id']
        if app == 'robertn_waze_cluster':
            root = ROOT / item['path']
            path, = root.glob(app + '@*/locales/ru.json')
            hmi = path.parents[1] / 'rhmiData/variantGroups/Common/texts'
            ru, en = load(hmi / 'ru_RU.json'), load(hmi / 'en_GB.json')
            require(ru.keys() == en.keys() and ru['SID_WOC_TITLE'] == 'Карты на приборах' and
                    ru['SID_WOC_LOGS'] == 'Журналы', app + ': missing Russian HMI labels')
            controls = load(path)
            require(controls.get("Hide phone's turn card") == 'Скрыть подсказки навигации с телефона' and
                    controls.get("Hide BMW's turn box") == 'Скрыть подсказки поворотов BMW',
                    app + ': check the phone and BMW hint labels')
            check_placeholders(path, controls)
            continue
        elif item['path'].startswith('third-party/garage-ru/apps/'):
            path = garage / 'apps' / app / 'ru.json'
        elif item['path'].startswith('third-party/ambient-ru/store/'):
            path = ambient / (app + '.json')
        else:
            continue
        check_placeholders(path, load(path))

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--preview', action='store_true')
    args = parser.parse_args()
    words = load(LOCALES / 'ru.json')
    tsv = {}
    for n, line in enumerate((LOCALES / 'ru.tsv').read_text(encoding='utf-8').splitlines(), 1):
        if not line or line.startswith('#'):
            continue
        row = line.split('\t')
        require(len(row) == 2, 'Invalid TSV row %d' % n)
        k, v = map(str.strip, row)
        require(k and v and k not in tsv, 'Empty or duplicate TSV row %d' % n)
        require('\ufffd' not in v and not re.search(r'[\x00-\x1f]', v), 'Invalid translation: ' + k)
        if '|' in k:
            require(k.count('|') == 1 and len(v.split('|')) == 3 and all(v.split('|')), 'Invalid Russian plural: ' + k)
        tsv[k] = v
    require(tsv == words, 'ru.tsv and ru.json differ; run sync_locales.py ru')
    conf = load(ROOT / 'mgu-repo.json')
    check_placeholders(LOCALES / 'ru.json', words)
    check_other_catalogs(conf)
    require(conf['apps']['build']['args'] == ['{id}', '--language', 'ru'], 'Store build no longer Russian')
    require(conf['apps']['build']['output'] == 'dist/{id}@{version}.tgz', 'Store output contract changed')
    # Store resolves a localized title before the default. Check both the
    # normal app glob and the components with their own package builders.
    # Keep the localized titles of the two reviewed Cockpit+ components.
    reference = load(ROOT / 'cockpit-plus/reference-catalog.json')['components']
    titles = {(i['id'], lang): row['title'] for i in reference
              if i['id'] in ('cockpit-fullview', 'id7_cockpit_plus')
              for lang, row in i.get('texts', {}).items() if 'title' in row}
    titles['cockpit-fullview', 'ru'] = 'Полноэкранный режим Cockpit+'
    def check_name(entry):
        name = entry.get('title')
        description = entry.get('texts', {}).get('ru', {}).get('description', entry.get('description', ''))
        require(re.search(r'[А-Яа-яЁё]', description), entry['id'] + ': missing Russian Store description')
        require(name and re.search(r'[A-Za-z]', name) and not re.search(r'[А-Яа-яЁё]', name),
                entry['id'] + ': expected English display name')
        for lang, table in entry.get('texts', {}).items():
            require(table.get('title', name) == titles.get((entry['id'], lang), name),
                    entry['id'] + ': ' + lang + ' Store title overrides the name')
    for entry in conf['tools'] + conf['components']:
        check_name(entry)
    tools = {}
    for entry in conf['tools']:
        spec = load(ROOT / entry['path'] / 'component.json')
        require(spec['id'] == entry['id'] and spec['id'] not in tools, 'Component ID mismatch')
        tools[spec['id']] = spec
        version(spec['version'])
    apps = {}
    for path in sorted(ROOT.glob('apps/*/app.json')):
        spec = load(path)
        key = spec['id']
        if key in conf['apps'].get('exclude', []):
            continue  # these entries use a separate package builder and locale
        require(key == path.parent.name and key not in apps, 'App ID mismatch: ' + key)
        version(spec['version'])
        check_name(spec)
        apps[key] = spec
    require(apps, 'No apps found')
    all_specs = {**tools, **apps}
    external = set()
    for key, spec in all_specs.items():
        for dep, minimum in spec.get('requires', {}).items():
            minimum_version = version(minimum)
            if dep in all_specs:
                require(version(all_specs[dep]['version']) >= minimum_version, key + ': incompatible dependency ' + dep)
            else:
                external.add((dep, minimum))
    missing = []
    for key, spec in apps.items():
        localized = localize.localize_spec(spec, 'ru')
        require(re.search(r'[А-Яа-яЁё]', localized.get('description', '')), key + ': missing Russian package description')
        require(localize.localize_spec(spec, 'en').get('description') == spec.get('description'),
                key + ': original package description changed')
        for field in ('id', 'title', 'version', 'signals', 'requires', 'config', 'assets'):
            require(localized.get(field) == spec.get(field), key + ': changed ' + field)
        for a,b in zip(spec.get('settings', []), localized.get('settings', [])):
            require(a['key'] == b['key'] and a['default'] == b['default'], key + ': changed setting identity/default')
            require([o[0] for o in a.get('options', [])] == [o[0] for o in b.get('options', [])], key + ': changed option values')
        for label in labels(spec):
            if isinstance(label, str) and re.search(r'[A-Za-z]', label) and label not in words:
                missing.append((key,label))
    mixed = [(k,v) for k,v in words.items() if re.search(r'[А-Яа-яЁё]',v) and re.search(r'[a-zA-Z]{3,}',v)]
    untranslated = [k for k,v in words.items() if k == v and re.search(r'[a-zA-Z]{3,}', k)]
    report = ROOT / 'dist/ru-quality-report.json'
    report.parent.mkdir(exist_ok=True)
    report.write_text(json.dumps({'apps':len(apps),'tools':{k:v['version'] for k,v in tools.items()},
        'catalog_entries':len(words),'external_requirements':sorted(external),'missing_static_labels':missing,
        'mixed_review_candidates':mixed,'identity_review_candidates':untranslated},ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    require(not missing, 'Missing static Russian labels: ' + repr(missing))
    print('PASS: %d Russian entries, %d app manifests, %d local components' % (len(words),len(apps),len(tools)))
    print('External dependencies (not validated on this runner):', sorted(external))
    print('Language review candidates:',len(mixed),'mixed,',len(untranslated),'identity; see',report)
    if args.preview:
        subprocess.run(['python3', 'kit/tools/build.py', '--language', 'ru', '--preview-only'], cwd=ROOT, check=True)
        for key,spec in apps.items():
            src = ROOT / 'dist' / key / 'source'
            pkg = load(src / 'package.json')
            lock = load(src / 'npm-shrinkwrap.json')
            runtime = load(src / 'javascript/kit/app-spec.json')
            locale = load(src / 'javascript/kit/locale.json')
            require(all(x['version'] == spec['version'] for x in (pkg,lock,runtime)),key + ': staged version mismatch')
            require(pkg['name'] == lock['name'] == runtime['id'] == key,key + ': staged identity mismatch')
            require(pkg.get('license') == spec.get('license', 'UNLICENSED'),
                    key + ': package license differs from the app manifest')
            if key == 'sys_monitor':
                require(spec.get('license') == 'GPL-3.0-or-later', 'System Monitor license changed')
                require((src / 'javascript/LICENSE').is_file() and (src / 'javascript/NOTICE').is_file(),
                        'System Monitor distribution is missing its license notices')
            require(locale['language'] == 'ru', key + ': wrong staged language')
            require(runtime['title'] == spec['title'], key + ': localized app name')
            for setting in runtime.get('settings', []):
                for field in ('label', 'group'):
                    caption = setting.get(field) or ''
                    require(not re.match(r'^\s*[а-яё]', caption),
                            '{}.{}: lowercase settings caption: {}'.format(key, setting['key'], caption))
            require(locale['strings'] == words and len(locale.get('revision', '')) == 10, key + ': wrong staged catalog')
            if key == 'dtc_scanner':
                # Pin the reviewed diagnostic release independently from interface revisions.
                release = load(ROOT / 'kit/localization/diagnostic-release.ru.json')
                pack = src / 'javascript/diagnostic_i18n.pack'
                require(hashlib.sha256(pack.read_bytes()).hexdigest() ==
                        release['pack_sha256'],
                        'Published diagnostic descriptions changed')
                require(hashlib.sha256((ROOT / 'apps/dtc_scanner/dtc_db.pack').read_bytes()).hexdigest() ==
                        release['database_sha256'], 'Diagnostic codes/source database changed')
            require((src/'javascript/app.js').is_file(),key + ': missing app entry')
        print('PASS: all %d Russian SDK-free preview builds; not installable archives' % len(apps))

if __name__ == '__main__':
    main()
