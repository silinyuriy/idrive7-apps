#!/usr/bin/env python3
"""Read upstream metadata only. The observation file is never an install manifest."""
import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
SNAPSHOT = ROOT / 'tools/upstream-review.json'
BASE = 'cauliflowermossgrape/idrive7-apps'
GARAGE = 'Paget96/Paget96-Garage'
MAPS = 'robertnisipeanu/idrive-apps'
COCKPIT = 'Hyperionism/idrive7-cockpit-plus'
STORE = 'robertnisipeanu/mgu-store'
RGB = 'gavincunningham2003-dot/bmw'
SZS = 'SzymonStach19/ambient-modes'
LOCAL = 'silinyuriy/idrive7-apps'
BASE_IDS = ('ambient_config brake_test car_vitals doom draggy dtc_scanner dyno edrive gforce '
            'live_adjustments live_data redline service warmup zf8hp').split()
NATIVE = {'idrive7-renderd': 'kit/renderd/prebuilt/component.json',
          'mgu-inputgate': 'kit/renderd/inputgate/tool/component.json'}
GARAGE_IDS = ('p96_datalog p96_electric p96_exhaust p96_health p96_hud p96_lights '
              'p96_roadconditions p96_standby p96-renderd').split()
MAP_IDS = ['cluster-render', 'waze-on-cluster', 'robertn_waze_cluster']
ALIASES = {'p96_standby': 'silin_standby'}
# Explicit ownership catches additions or removals in the Russian Store catalog.
OWNERS = {
    BASE: BASE_IDS + list(NATIVE),
    GARAGE: [ALIASES.get(i, i) for i in GARAGE_IDS],
    MAPS: MAP_IDS,
    COCKPIT: ['id7_cockpit_plus', 'cockpit-fullview'],
    SZS: ['szs_ambient'],
    RGB: ['ambient_rgb'],
    'pinguinooo/idrive7-apps': ['adam_vitals'],
    'hexlay/idrive7-system-monitor': ['sys_monitor'],
    LOCAL: ['silin_cabin_diag', 'silin-bmw-diag-export'],
}
# References and external applications are monitored without importing them.
FILES = {
    COCKPIT: {'id7_cockpit_plus': 'apps/id7_cockpit_plus/app.json',
              'cockpit-fullview': 'tools/cockpit-fullview/component.json'},
    BASE: {**{i: 'apps/' + i + '/app.json' for i in BASE_IDS}, **NATIVE},
    'pinguinooo/idrive7-apps': {'adam_vitals': 'apps/adam_vitals/app.json'},
    'hexlay/idrive7-system-monitor': {'sys_monitor': 'apps/sys_monitor/app.json'},
    SZS: {'szs_ambient': 'apps/szs_ambient/app.json'},
    'IterioDev/car-apps': {'iteriodev_ambient': 'apps/iteriodev_ambient/app.json',
                           'iteriodev-comfort': 'tools/iteriodev-comfort/component.json'},
    'DarkMuse1/idrive7-apps-ru': {'mgu_unified': 'apps/mgu_unified/app.json'},
    'arefahmad/idrive7-apps': {'aref_eta': 'apps/aref_eta/app.json'},
}
TAGS = {
    MAPS: {i: i + '@' for i in MAP_IDS},
    STORE: {i: i + '@' for i in ['robertn_store', 'mgu-store-fonts', 'mgu-updater', 'mgu-deploy', 'mgu-render', 'mgu-uplink']},
    RGB: {'ambient_rgb': 'v'},
    'freedoom/freedoom': {'freedoom': 'v'},
}
REPOS = set(FILES) | set(TAGS) | {GARAGE, 'ozkl/doomgeneric', 'emdzej/ediabasx-docs-sgbd'}


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def require(ok, message):
    if not ok:
        raise ValueError(message)


def version(data, name):
    require(data['id'] == name and isinstance(data['version'], str) and data['version'],
            'Unexpected manifest for ' + name)
    return data['version']


def local_catalog(root=ROOT):
    spec = read(root / 'mgu-repo.json')
    found = {}

    def add(name, file):
        require(name not in found, 'Repeated Store ID: ' + name)
        found[name] = version(read(file), name)

    for path in sorted(root.glob(spec['apps']['path'] + '/' + spec['apps']['manifest'])):
        add(path.parent.name, path)
    for entry in spec['components'] + spec['tools']:
        files = [root / entry['path'] / f for f in ('app.json', 'component.json', 'mgu-app.json')]
        manifest, = [f for f in files if f.is_file()]
        add(entry['id'], manifest)
    expected = [i for ids in OWNERS.values() for i in ids]
    require(len(expected) == len(set(expected)), 'Two owners for the same ID')
    require(set(found) == set(expected), 'Review Store ownership: ' + str(sorted(set(found) ^ set(expected))))
    return found


def github(path, accept='application/vnd.github+json', binary=False):
    for attempt in range(3):
        try:
            body = subprocess.check_output(
                ['gh', 'api', '--method', 'GET', '-H', 'Accept: ' + accept, 'repos/' + path],
                timeout=45, stderr=subprocess.PIPE)
            return body if binary else json.loads(body)
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
            if attempt == 2:
                raise RuntimeError('Cannot read ' + path) from exc
            time.sleep(2 ** attempt)


def stable_tags(repo, prefixes, fetch):
    # The lists are shared by several products. Do not equate the newest release
    # of one with the newest release of a different product.
    hits = {}
    for page in range(1, 11):
        releases = fetch(repo + '/releases?per_page=100&page=' + str(page))
        for item in releases:
            if item['draft'] or item['prerelease'] or not item.get('published_at'):
                continue
            for name, prefix in prefixes.items():
                m = re.fullmatch(re.escape(prefix) + r'(\d+\.\d+\.\d+)', item['tag_name'])
                if m:
                    v = tuple(map(int, m[1].split('.')))
                    if name not in hits or v > hits[name][0]:
                        hits[name] = (v, m[1], item['id'], item['published_at'])
        if len(releases) < 100:
            break
    else:
        raise ValueError('Too many releases to verify ' + repo)
    require(hits.keys() == prefixes.keys(), 'Missing stable tags ' + str(sorted(prefixes.keys() - hits.keys())))
    return {k: {'version': v, 'release': rid, 'published': date} for k, (_, v, rid, date) in hits.items()}


def garage_catalog(fetch):
    release = fetch(GARAGE + '/releases/tags/catalog')
    require(not release['draft'] and not release['prerelease'], 'Garage catalog is a draft or preview')
    assets = {x['name']: x for x in release['assets']}
    asset = assets['catalog.json']
    data = fetch(GARAGE + '/releases/assets/' + str(int(asset['id'])), 'application/octet-stream', True)
    require('sha256:' + hashlib.sha256(data).hexdigest() == asset['digest'], 'Garage catalog checksum')
    products = {}
    for entry in json.loads(data)['components']:
        name, file = entry['id'], entry['artifact']
        require(name not in products, 'Duplicate Garage entry: ' + name)
        require(assets[file['name']]['digest'] == 'sha256:' + file['sha256'], 'Garage asset mismatch: ' + name)
        products[name] = {'version': version(entry, name), 'sha256': file['sha256']}
    require(set(GARAGE_IDS) <= products.keys(), 'Incomplete Garage catalog')
    return products


def inspect(repo, fetch=github):
    sha = fetch(repo + '/commits/HEAD')['sha']
    require(re.fullmatch('[0-9a-f]{40}', sha), 'Bad commit for ' + repo)
    versions = {}
    if repo == GARAGE:
        versions = garage_catalog(fetch)
    elif repo in TAGS:
        versions = stable_tags(repo, TAGS[repo], fetch)
    elif repo in FILES:
        for name, file in FILES[repo].items():
            data = fetch(repo + '/contents/' + file + '?ref=' + sha, 'application/vnd.github.raw+json')
            versions[name] = {'version': version(data, name)}
    return {'commit': sha, 'products': versions}


def observe():
    results, errors = {}, []
    with ThreadPoolExecutor(max_workers=4) as pool:
        jobs = {pool.submit(inspect, repo): repo for repo in sorted(REPOS)}
        for job in as_completed(jobs):
            try:
                results[jobs[job]] = job.result()
            except Exception as exc:
                errors.append(jobs[job] + ' — ' + str(exc))
    require(not errors, 'Incomplete scan:\n' + '\n'.join(sorted(errors)))
    return results


def validate(record, local):
    require(record['catalog'] == local, 'Store versions changed. Check the update and refresh the snapshot.')
    require(set(record['sources']) == REPOS, 'Source inventory changed')
    for repo, item in record['sources'].items():
        require(re.fullmatch('[0-9a-f]{40}', item['commit']), 'Invalid commit: ' + repo)
        keys = set(FILES.get(repo, TAGS.get(repo, {})))
        if repo == GARAGE:
            keys = set(GARAGE_IDS)
        require(keys <= item['products'].keys(), 'Missing product: ' + repo)
        for name, product in item['products'].items():
            require(product.get('version'), 'Missing version: ' + name)


def changes(old, new):
    for repo in sorted(old.keys() | new.keys()):
        before, after = old.get(repo, {}), new.get(repo, {})
        if before == after:
            continue
        a, b = before.get('commit'), after.get('commit')
        print(repo, a, '→', b)
        if a and b and a != b:
            print('  https://github.com/' + repo + '/compare/' + a + '...' + b)
        prev, current = before.get('products', {}), after.get('products', {})
        for name in sorted(prev.keys() | current.keys()):
            if prev.get(name) != current.get(name):
                print(' ', name, prev.get(name), '→', current.get(name))


def pinned_sources(root=ROOT):
    # Compare like with like. RU version numbers are independent of their bases.
    # Update these source versions only after a reviewed port, never on a scan.
    ambient = read(root / 'third-party/ambient-comparison/sources.json')
    # Original idrive-apps at 115018dc before the Cockpit+ FullView patch.
    maps = {'cluster-render': '0.9.4', 'waze-on-cluster': '0.16.0', 'robertn_waze_cluster': '0.7.1'}
    reference = read(root / 'cockpit-plus/reference-catalog.json')['components']
    cockpit = {c['id']: c['version'] for c in reference if c['id'] in OWNERS[COCKPIT]}
    require(set(cockpit) == set(OWNERS[COCKPIT]), 'Review Cockpit+ source pins')
    garage = {i['id']: i['version'] for i in ambient['official'] if i['id'] in GARAGE_IDS}
    # Seven other apps were ported from Paget96-Garage d655b4ff.
    garage.update({'p96_datalog': '1.3.166', 'p96_electric': '0.1.108',
                   'p96_exhaust': '1.2.143', 'p96_health': '1.4.68', 'p96_hud': '0.1.139',
                   'p96_roadconditions': '1.0.51', 'p96_standby': '1.1.139'})
    require(set(garage) == set(GARAGE_IDS), 'Review Garage source pins')
    require(set(maps) == set(MAP_IDS), 'Review map source pins')
    return {GARAGE: garage, MAPS: maps, COCKPIT: cockpit,
            SZS: {'szs_ambient': ambient['szs']['version']},
            'arefahmad/idrive7-apps': {'aref_eta': '1.37.0'}}


def pending(sources):
    for repo, pins in pinned_sources().items():
        for name, base in sorted(pins.items()):
            seen = sources[repo]['products'][name]['version']
            if seen != base:
                yield repo, name, base, seen


def compare_manifest(before, after):
    name = before['id']
    for key in ('id', 'autostart', 'vendor', 'title', 'loggingId', 'iconGlyph', 'texts', 'mguHmi'):
        require(before.get(key) == after.get(key), 'Review app identity or localization: ' + name + '/' + key)

    def settings(app):
        rows = app.get('settings', [])
        keys = {row['key']: row for row in rows}
        require(len(keys) == len(rows), 'Duplicate setting in ' + name)
        return keys

    def choices(row):
        return {entry[0] for entry in row.get('options', [])}

    old, new = settings(before), settings(after)
    for key, row in old.items():
        current = new.get(key)
        require(current is not None and current['type'] == row['type']
                and json.dumps(current.get('default')) == json.dumps(row.get('default'))
                and choices(row) <= choices(current), 'Review setting: ' + name + '/' + key)
    return len(old)


def compare_translations(before, after):
    changed = sorted(k for k, v in before.items() if k not in after or after[k] != v)
    require(not changed, 'Review existing Russian strings: ' + str(changed[:10]))
    return len(before)


def check_base(base):
    def git(*args):
        return subprocess.check_output(['git', *args], cwd=ROOT, text=True)

    sha = git('rev-parse', '--verify', '--end-of-options', base + '^{commit}').strip()

    def previous(path):
        return json.loads(git('show', sha + ':' + path))

    paths = git('ls-tree', '-r', '--name-only', sha, '--', 'apps').splitlines()
    apps = [p for p in paths if re.fullmatch('apps/[^/]+/app[.]json', p)]
    require(apps, 'No application manifests found in ' + sha)
    count = sum(compare_manifest(previous(p), read(ROOT / p)) for p in apps)
    locale = 'kit/runtime/locales/ru.json'
    words = compare_translations(previous(locale), read(ROOT / locale))
    print('Compared', len(apps), 'apps,', count, 'settings and', words, 'RU strings with', sha)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument('--check', action='store_true', help='verify local coverage offline')
    modes.add_argument('--snapshot', action='store_true', help='print complete observed JSON on stdout')
    parser.add_argument('--base', help='also protect existing settings and Russian text against a Git revision')
    args = parser.parse_args()
    if args.base and not args.check:
        parser.error('--base requires --check')
    local = local_catalog()
    if args.check:
        record = read(SNAPSHOT)
        validate(record, local)
        if args.base:
            check_base(args.base)
    else:
        observed = observe()
        record = {'catalog': local, 'sources': observed}
        validate(record, local)
        if args.snapshot:
            print(json.dumps(record, indent=2, sort_keys=True))
            return
        old = read(SNAPSHOT)
        changes(old['sources'], observed)
        if old['catalog'] != local:
            print('Local Store versions changed')
    for repo, name, base, seen in pending(record['sources']):
        print('Отложено для проверки', repo, name, base, '→', seen)
    print('Checked', len(local), 'Store entries and', len(REPOS), 'external repositories')


if __name__ == '__main__':
    try:
        main()
    except (RuntimeError, ValueError, OSError, KeyError) as exc:
        sys.exit(str(exc))
