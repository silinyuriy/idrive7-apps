#!/usr/bin/env python3
"""Publish the actual Russian audit PNGs as a static, searchable screen catalog.

Run test_ru_all_apps.py first. This tool copies its existing output; it never
draws replacement screens or marks a failed audit as verified.
"""
import argparse
import json
from pathlib import Path
import re
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[2]
WORDS = json.loads((ROOT / 'kit/runtime/locales/ru.json').read_text(encoding='utf-8'))


def natural(value):
    return [int(part) if part.isdigit() else part for part in re.split(r'(\d+)', value)]


def screen_title(stem, coverage, spec):
    if stem == 'home':
        return 'Главный экран'
    if stem.startswith('tab-'):
        match = re.fullmatch(r'tab-(\d+)(?:-page-(\d+))?', stem)
        if match:
            tab, page = map(lambda value: int(value or 0), match.groups())
            tabs = coverage.get('tabs', [])
            source = tabs[tab] if tab < len(tabs) else 'Вкладка ' + str(tab + 1)
            title = coverage.get('headerLabels', {}).get(source, source)
            return title + (' · страница ' + str(page + 1) if page else '')
    if stem.startswith('settings-group-'):
        group, *page = stem.removeprefix('settings-group-').split('-')
        groups = list(dict.fromkeys(row['group'] for row in spec.get('settings', []) if row.get('group')))
        name = groups[int(group)] if int(group) < len(groups) else 'Группа ' + str(int(group) + 1)
        name = WORDS.get(name, name)
        return 'Настройки · ' + name + (' · страница ' + str(int(page[0]) + 1) if page else '')
    if stem.startswith('settings'):
        page = stem.removeprefix('settings').lstrip('-')
        return 'Настройки' + (' · страница ' + str(int(page) + 1) if page else '')
    titles = {'widget-big': 'Большой виджет', 'widget-small': 'Малый виджет',
              'scan-results': 'Результаты сканирования', 'game': 'Игровой экран'}
    if stem.startswith('fault-detail-'):
        return 'Описание ошибки ' + stem.removeprefix('fault-detail-')
    return titles.get(stem, stem)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--audit', type=Path, default=ROOT / 'dist/ru-audit')
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--commit')
    parser.add_argument('--draft', action='store_true', help='Label an uncommitted local preview explicitly')
    parser.add_argument('--comparison', type=Path, help='Exact M Vitals tab-2 PNG from baseline 09b8d32')
    parser.add_argument('--diagnostic-examples', type=Path, help='Directory with verified demo PNGs and evidence.json')
    args = parser.parse_args()
    summary = json.loads((args.audit / 'summary.json').read_text(encoding='utf-8'))
    if summary.get('common_source_candidates'):
        raise ValueError('Common source audit is not clean')
    commit = args.commit or subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    if not re.fullmatch(r'[0-9a-f]{40}', commit):
        raise ValueError('A full, exact source commit is required')
    dirty = subprocess.check_output(['git', 'status', '--porcelain'], cwd=ROOT, text=True).strip()
    if dirty and not args.draft:
        raise ValueError('Commit the verified source before publication, or use --draft for internal preview')
    args.out.mkdir(parents=True, exist_ok=True)
    records = []
    profiles = 0
    apps = []
    for app in summary['apps']:
        app_id = app['app']
        if app['rendered_unresolved'] or app['source_candidates']:
            raise ValueError('Unresolved Russian audit for ' + app_id)
        spec = json.loads((ROOT / 'dist' / app_id / 'source/javascript/kit/app-spec.json').read_text(encoding='utf-8'))
        apps.append({'id': app_id, 'title': spec['title'], 'version': spec['version']})
        for profile in app['profiles']:
            coverage = profile['coverage']
            if profile.get('error') or coverage.get('errors') or not coverage.get('captured'):
                raise ValueError('Incomplete screen audit: ' + app_id + '/' + profile['profile'])
            profiles += 1
            profile_id = profile['profile']
            tag = app_id + ('.' + profile_id if profile_id != 'default' else '')
            source = args.audit / (tag + '.json.screens')
            def screen_order(path):
                stem = path.stem
                order = (0 if stem == 'home' else 1 if stem.startswith('tab-') else
                         3 if stem.startswith('widget') else 4 if stem.startswith('settings') else 2)
                return (order, natural(stem))
            screens = sorted(source.glob('*.png'), key=screen_order)
            if len(screens) != coverage['captured']:
                raise ValueError('Screenshot count differs from audit: ' + tag)
            for path in screens:
                key = '/'.join((app_id, profile_id, path.stem))
                target = args.out / 'screens' / app_id / profile_id / path.name
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(path, target)
                category = ('settings' if path.stem.startswith('settings') else
                            'widgets' if path.stem.startswith('widget') else 'screens')
                records.append({'key': key, 'app': app_id, 'profile': profile_id,
                                'title': screen_title(path.stem, coverage, spec),
                                'category': category, 'src': target.relative_to(args.out).as_posix()})
    audit_screen_count = len(records)
    if args.diagnostic_examples:
        evidence = json.loads((args.diagnostic_examples / 'evidence.json').read_text(encoding='utf-8'))
        if evidence.get('demo') is not True or evidence['app'] != 'dtc_scanner':
            raise ValueError('Diagnostic example must identify its demonstration data')
        version = next(app['version'] for app in apps if app['id'] == 'dtc_scanner')
        if evidence['version'] != version:
            raise ValueError('Diagnostic example version differs from the audited application')
        for screen in evidence['screens']:
            if screen.get('errors'):
                raise ValueError('Diagnostic example has layout errors')
            name = screen['name']
            if not re.fullmatch(r'(?:scan-results|fault-detail)-[0-9A-F]{6}', name):
                raise ValueError('Unexpected diagnostic screenshot name')
            source = args.diagnostic_examples / (name + '.png')
            target = args.out / 'screens/dtc_scanner/default' / source.name
            shutil.copy2(source, target)
            records.append({'key': 'dtc_scanner/default/' + name, 'app': 'dtc_scanner', 'profile': 'default',
                            'title': ('Новое описание · ' if name.startswith('fault-detail') else 'Пример сканирования · ') + evidence['dtc'],
                            'category': 'screens', 'src': target.relative_to(args.out).as_posix()})
    comparison = None
    if args.comparison:
        comparison = 'baseline/m-vitals-fuel-09b8d32.png'
        (args.out / 'baseline').mkdir(exist_ok=True)
        shutil.copy2(args.comparison, args.out / comparison)
    manifest = {'sourceCommit': commit, 'draft': args.draft, 'baselineCommit': '09b8d32e857c7538ef8634e435ee03f534ce9761',
                'apps': apps, 'profiles': profiles, 'screenCount': len(records), 'auditScreenCount': audit_screen_count, 'screens': records,
                'comparison': comparison,
                'notice': 'Стендовые снимки с демонстрационными данными. Проверка не заменяет проверку на автомобиле.'}
    (args.out / 'catalog.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    shutil.copy2(ROOT / 'kit/tools/ru-catalog.html', args.out / 'index.html')
    print(json.dumps({'apps': len(apps), 'profiles': profiles, 'screens': len(records), 'source_commit': commit,
                      'out': str(args.out)}, ensure_ascii=False))


if __name__ == '__main__':
    main()
