#!/usr/bin/env python3
"""Publish the actual Russian audit PNGs as a static, searchable screen catalog.

Run test_ru_all_apps.py first. This tool copies its existing output; it never
draws replacement screens or marks a failed audit as verified.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[2]
WORDS = json.loads((ROOT / 'kit/runtime/locales/ru.json').read_text(encoding='utf-8'))


def natural(value):
    return [int(part) if part.isdigit() else part for part in re.split(r'(\d+)', value)]


def monitor_title(scenario):
    titles = {
        'overview': 'Обзор', 'overview, first sample': 'Обзор · первое измерение',
        'overview, processor measured': 'Обзор · измерена загрузка процессора',
        'overview, back after a while': 'Обзор · возврат после паузы',
        'overview, no memory figures': 'Обзор · память недоступна',
        'overview, no processor figures': 'Обзор · процессор недоступен',
        'overview, own processes only': 'Обзор · только свои процессы',
        'overview, own processes only and no memory figures': 'Обзор · только свои процессы, память недоступна',
        'processor': 'Процессор', 'processor, no processor figures': 'Процессор · данные недоступны',
        'processor, own processes only': 'Процессор · ограниченный доступ',
        'processes': 'Процессы', 'processes, no memory figures': 'Процессы · память недоступна',
        'processes, own processes only': 'Процессы · только свои',
        'processes, scrolled to the end': 'Процессы · конец списка',
        'processes, not grouped': 'Процессы · без группировки',
        'processes, not grouped, scrolled to the end': 'Процессы · без группировки, конец списка',
        'details from the overview': 'Сведения · переход из обзора',
        'details of a process that ended': 'Сведения · завершённый процесс',
        'details of one process': 'Сведения · отдельный процесс',
    }
    if scenario in titles:
        return titles[scenario]
    match = re.fullmatch(r'processes by (name|count|mem|pct|grow|cpu)(, reversed)?', scenario)
    if match:
        column = {'name': 'имя', 'count': 'число процессов', 'mem': 'память',
                  'pct': 'доля памяти', 'grow': 'изменение памяти', 'cpu': 'процессор'}[match[1]]
        return 'Процессы · сортировка: ' + column + (' · обратный порядок' if match[2] else '')
    match = re.fullmatch(r'details (app|name):([^,]+)(, scrolled)?', scenario)
    if match:
        return 'Сведения · ' + ('приложение ' if match[1] == 'app' else '') + match[2] + (' · прокрутка' if match[3] else '')
    match = re.fullmatch(r'(m_red|ice|amber), tab ([012])', scenario)
    if match:
        return ['Обзор', 'Процессор', 'Процессы'][int(match[2])] + ' · ' + {
            'm_red': 'M Red', 'ice': 'Ice White', 'amber': 'Night Amber'}[match[1]]
    raise ValueError('Unreviewed System Monitor scenario: ' + scenario)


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
    parser.add_argument('--backup-ref', help='Existing repository backup branch for this release')
    parser.add_argument('--draft', action='store_true', help='Label an uncommitted local preview explicitly')
    parser.add_argument('--comparison', type=Path, help='Exact M Vitals tab-2 PNG from baseline 09b8d32')
    parser.add_argument('--diagnostic-examples', type=Path, help='Directory with verified demo PNGs and evidence.json')
    parser.add_argument('--service-examples', type=Path, help='Verified personal service journal scenarios and evidence.json')
    parser.add_argument('--service-comparison', type=Path, help='Service empty interval cards before this fix (9e5cba2)')
    parser.add_argument('--system-monitor-examples', type=Path, help='Verified synthetic System Monitor scenarios and evidence.json')
    parser.add_argument('--maps-hud-examples', type=Path, help='Native GLES HUD ETA scenes and evidence.json')
    parser.add_argument('--ambient-profile-examples', type=Path, help='Verified synthetic ambient profile interactions, PNGs and evidence.json')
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
                            'title': ('Пример описания · ' if name.startswith('fault-detail') else 'Пример сканирования · ') + evidence['dtc'],
                            'category': 'screens', 'src': target.relative_to(args.out).as_posix()})
    if args.service_examples:
        evidence = json.loads((args.service_examples / 'evidence.json').read_text(encoding='utf-8'))
        if evidence.get('synthetic') is not True or evidence.get('app') != 'service':
            raise ValueError('Service scenarios must identify their synthetic data')
        version = next(app['version'] for app in apps if app['id'] == 'service')
        if evidence.get('version') != version or not evidence.get('screens'):
            raise ValueError('Service scenarios do not match the audited application')
        titles = {
            'intervals-empty-after': 'Интервалы · пустые карточки после исправления',
            'intervals-empty-eight': 'Интервалы · восемь пустых карточек',
            'intervals-empty-four': 'Интервалы · четыре пустые карточки',
            'intervals-empty-no-odometer': 'Интервалы · нет текущего пробега',
            'intervals-empty-native': 'Интервалы · резервный интерфейс',
            'intervals-filled-after': 'Интервалы · заполненные карточки',
            'intervals-filled-eight': 'Интервалы · большие значения пробега',
            'intervals-stored-no-odometer': 'Интервалы · записи есть, текущего пробега нет',
            'previous-service-card': 'Карточка ТО · сегодня или прежняя работа',
            'previous-service-empty': 'Ранее выполненное ТО · пустая форма',
            'previous-service-input': 'Ранее выполненное ТО · ввод пробега и даты',
            'previous-service-confirmation': 'Ранее выполненное ТО · проверка перед сохранением',
            'previous-service-invalid-mileage': 'Ранее выполненное ТО · неверный пробег',
            'previous-service-invalid-date': 'Ранее выполненное ТО · будущая дата',
            'previous-service-no-odometer': 'Ранее выполненное ТО · текущий пробег недоступен',
            'previous-service-history': 'История ТО · старая и более поздняя записи',
        }
        for screen in evidence['screens']:
            name = screen['name']
            if screen.get('problems') or not screen.get('textRuns'):
                raise ValueError('Service scenario has layout errors or no text')
            if name not in titles and not re.fullmatch(r'previous-service-error-[0-9]', name):
                raise ValueError('Unexpected service scenario name')
            source = args.service_examples / (name + '.png')
            target = args.out / 'screens/service/history-input' / source.name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target)
            records.append({'key': 'service/history-input/' + name, 'app': 'service', 'profile': 'history-input',
                            'title': titles.get(name, 'Ранее выполненное ТО · проверка ввода ' + name.rsplit('-', 1)[-1]),
                            'category': 'screens', 'src': target.relative_to(args.out).as_posix()})
        profiles += 1
    if args.system_monitor_examples:
        evidence = json.loads((args.system_monitor_examples / 'evidence.json').read_text(encoding='utf-8'))
        version = next(app['version'] for app in apps if app['id'] == 'sys_monitor')
        if (evidence.get('synthetic') is not True or evidence.get('app') != 'sys_monitor'
                or evidence.get('version') != version or evidence.get('errors') or not evidence.get('screens')):
            raise ValueError('System Monitor scenarios do not match the audited application')
        seen = set()
        monitor_profiles = set()
        for screen in evidence['screens']:
            name, filename = screen['name'], screen['file']
            if (not re.fullmatch(r'[A-Za-z0-9_.-]+', name) or filename != name + '.png'
                    or screen.get('synthetic') is not True or screen.get('problems') or not screen.get('textRuns')):
                raise ValueError('Invalid System Monitor screenshot evidence')
            profile = {'emulator': 'layout-emulator', 'full screen': 'layout-full-screen',
                       '8.8 inch': 'layout-8-8-inch'}[screen['profile']]
            key = 'sys_monitor/' + profile + '/' + name
            if key in seen:
                raise ValueError('Duplicate System Monitor screenshot')
            seen.add(key)
            monitor_profiles.add(profile)
            source = args.system_monitor_examples / filename
            target = args.out / 'screens/sys_monitor' / profile / filename
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target)
            records.append({'key': key, 'app': 'sys_monitor', 'profile': profile,
                            'title': monitor_title(screen['scenario']), 'category': 'screens',
                            'src': target.relative_to(args.out).as_posix()})
        profiles += len(monitor_profiles)
    if args.maps_hud_examples:
        evidence = json.loads((args.maps_hud_examples / 'evidence.json').read_text(encoding='utf-8'))
        if (evidence.get('demo') is not True or evidence.get('carVerified') is not False
                or evidence.get('app') != 'robertn_waze_cluster' or not evidence.get('cases')
                or evidence.get('renderer') != 'cluster-render native text layout + GLES2 shaders (Mesa host)'
                or evidence.get('videoPixelsUnchanged') is not True):
            raise ValueError('Maps HUD evidence must identify native rendering and synthetic data')
        archive = ROOT / 'maps-x400/packaged/x400-source.tar.gz'
        if hashlib.sha256(archive.read_bytes()).hexdigest() != evidence.get('sourceArchiveSHA256'):
            raise ValueError('HUD preview differs from the packaged native source')
        maps = ROOT / 'maps-x400/packaged/robertn_waze_cluster'
        expected_sources = {'hud_eta_runtime.js', 'hud_eta_font.js', 'hud_eta_route.js',
                            'hud_nav_route.js', 'cluster_render_client.js',
                            'cluster_render_text.js', 'vendor/redline_nav.js'}
        if set(evidence.get('sourceSHA256', {})) != expected_sources:
            raise ValueError('HUD preview must identify all navigation and renderer sources')
        for filename, digest in evidence['sourceSHA256'].items():
            if not re.fullmatch(r'(?:vendor/)?[a-z_]+\.js', filename):
                raise ValueError('Unexpected HUD source file')
            if hashlib.sha256((maps / 'src' / filename).read_bytes()).hexdigest() != digest:
                raise ValueError('HUD preview differs from the packaged source: ' + filename)
        version = json.loads((maps / 'mgu-app.json').read_text())['version']
        apps.append({'id': 'robertn_waze_cluster', 'title': 'Карты на панели и проекции', 'version': version})
        map_profiles = set()
        for case in evidence['cases']:
            name = case['id']
            if not re.fullmatch(r'(800x480|480x240)-[a-z0-9]+(?:-[a-z0-9]+)*', name):
                raise ValueError('Unexpected HUD screenshot name')
            source = args.maps_hud_examples / (name + '.png')
            if hashlib.sha256(source.read_bytes()).hexdigest() != evidence['pngSHA256'].get(source.name):
                raise ValueError('HUD image differs from the native render output')
            profile = name.split('-')[0]
            map_profiles.add(profile)
            target = args.out / 'screens/robertn_waze_cluster' / profile / source.name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target)
            records.append({'key': 'robertn_waze_cluster/' + profile + '/' + name,
                            'app': 'robertn_waze_cluster', 'profile': profile, 'title': case['title'],
                            'category': 'screens', 'src': target.relative_to(args.out).as_posix(),
                            'notice': 'Стендовая отрисовка навигационных подсказок через нативный GLES. Сетка обозначает защищённую область видеопотока; это не изображение Яндекс Карт. Пиксели видеозоны после добавления текста проверены на неизменность. Видимая область проекции G30 требует проверки в автомобиле.'})
        profiles += len(map_profiles)
    if args.ambient_profile_examples:
        evidence = json.loads((args.ambient_profile_examples / 'evidence.json').read_text(encoding='utf-8'))
        version = next(app['version'] for app in apps if app['id'] == 'ambient_config')
        required_checks = {
            'explicit-selection-only', 'real-button-selection-and-g11-zones',
            'full-brightness-modes-and-favourites-preserved', 'restart-restores-explicit-choice',
            'pending-and-refused-release-ui-and-explicit-retry', 'startup-and-active-iterio-hold',
            'missing-map-has-no-colours-or-applied-claim', 'blind-and-unmapped-modules-fail-closed',
            'new-labels-fit-small-display-text-policy', 'separate-preset-targets-and-rotary-switching',
            'champagne-indigo-persistence-and-g11-zones', 'scarlet-petrol-persistence-and-g11-zones',
            'amber-plum-persistence-and-g11-zones',
        }
        if (evidence.get('app') != 'ambient_config' or evidence.get('version') != version
                or evidence.get('profiles') != ['tiffany-pink-v2', 'champagne-indigo-v1', 'scarlet-petrol-v1', 'amber-plum-v1']
                or evidence.get('synthetic') is not True
                or evidence.get('carVerified') is not False or evidence.get('errors')
                or evidence.get('renderer') != 'staged ambient_config + kit Recorder/Canvas'
                or set(evidence.get('checks', [])) != required_checks or not evidence.get('assertions')):
            raise ValueError('Ambient examples must identify the verified interactions and synthetic data')
        app_dir = ROOT / 'apps/ambient_config'
        staged = ROOT / 'dist/ambient_config/source/javascript'
        render_files = {'record.js', 'canvas.js', 'gauges.js', 'i18n.js', 'fonts.js', 'themes.js', 'text-layout.js', 'display.js'}
        app_files = {file.name for file in app_dir.glob('*.js')}
        font_files = {file.name for file in (staged / 'kit/fonts').glob('*.json')}
        expected_sources = {'apps/ambient_config/' + name for name in app_files}
        expected_sources.update({'apps/ambient_config/app.json', 'kit/runtime/locales/ru.json',
                                 'kit/tools/test_ambient_profile_layout.js'})
        expected_sources.update('kit/runtime/' + name for name in render_files)
        expected_sources.update('kit/localization/fonts/cyrillic-ru.json' if name == 'cyrillic.json'
                                else 'kit/runtime/fonts/' + name for name in font_files)
        expected_staged = {'app.js' if name == 'main.js' else name for name in app_files}
        expected_staged.update('kit/' + name for name in render_files)
        expected_staged.update('kit/fonts/' + name for name in font_files)
        expected_staged.update({'kit/app-spec.json', 'kit/locale.json'})
        if (set(evidence.get('sourceSHA256', {})) != expected_sources
                or set(evidence.get('stagedSHA256', {})) != expected_staged):
            raise ValueError('Ambient evidence must identify every app source, renderer, font and Russian dictionary')
        for filename, digest in evidence['sourceSHA256'].items():
            if hashlib.sha256((ROOT / filename).read_bytes()).hexdigest() != digest:
                raise ValueError('Ambient preview differs from current source: ' + filename)
        for filename, digest in evidence['stagedSHA256'].items():
            if hashlib.sha256((staged / filename).read_bytes()).hexdigest() != digest:
                raise ValueError('Ambient preview differs from the staged package: ' + filename)
        required_frames = {
            'scarlet-petrol-selected', 'scarlet-petrol-restored', 'small-text-policy-scarlet',
            'amber-plum-selected', 'amber-plum-restored', 'small-text-policy-amber',
            'fresh-install', 'tiffany-pink-selected', 'selected-lower-zone', 'tiffany-pink-restored',
            'profile-apply-pending', 'profile-apply-failed', 'tiffany-pink-conflict', 'conflict-animations',
            'tiffany-pink-waiting-map', 'missing-map-animations', 'blind-map', 'blind-map-animations',
            'only-unmapped-modules', 'only-unmapped-modules-animations', 'small-text-policy-selected',
            'small-text-policy-conflict', 'small-text-policy-waiting', 'small-text-policy-champagne',
            'champagne-indigo-selected', 'champagne-indigo-restored',
        }
        frames = evidence.get('frames', [])
        if ({frame.get('name') for frame in frames} != required_frames or len(frames) != len(required_frames)
                or any(frame.get('problems') or not frame.get('textRuns') for frame in frames)):
            raise ValueError('Ambient interaction layout evidence is incomplete')
        titles = {
            'scarlet-petrol-selected': 'Scarlet/Petrol · выбор готовой схемы',
            'amber-plum-selected': 'Amber/Plum · выбор готовой схемы',
            'champagne-indigo-selected': 'Champagne/Indigo · выбор готовой схемы',
            'tiffany-pink-selected': 'Tiffany/Pink · выбор готовой схемы',
            'tiffany-pink-restored': 'Tiffany/Pink · восстановление после запуска',
            'tiffany-pink-conflict': 'Tiffany/Pink · другое приложение управляет подсветкой',
        }
        screens = evidence.get('screens', [])
        if len(screens) != len(titles) or {screen.get('name') for screen in screens} != set(titles):
            raise ValueError('Ambient examples must contain all reviewed scenarios')
        ambient_profiles = set()
        for screen in screens:
            name, filename = screen['name'], screen['file']
            if (filename != name + '.png' or screen.get('title') != titles[name]
                    or screen.get('synthetic') is not True or screen.get('problems')
                    or not screen.get('textRuns') or screen.get('width') != 1600 or screen.get('height') != 520):
                raise ValueError('Invalid ambient screenshot evidence')
            source = args.ambient_profile_examples / filename
            if hashlib.sha256(source.read_bytes()).hexdigest() != screen.get('sha256'):
                raise ValueError('Ambient screenshot differs from the verified render: ' + filename)
            profile = name.removesuffix('-selected') if name.endswith('-selected') else 'tiffany-pink'
            ambient_profiles.add(profile)
            target = args.out / 'screens/ambient_config' / profile / filename
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target)
            records.append({'key': 'ambient_config/' + profile + '/' + name, 'app': 'ambient_config',
                            'profile': profile, 'title': titles[name], 'category': 'screens',
                            'src': target.relative_to(args.out).as_posix(),
                            'notice': 'Демонстрационная карта BDC_G11. Нажатия, сохранение и блокировки проверены стендом. Ответы диагностики имитируются; физические адреса и цвета в автомобиле не проверялись.'})
        profiles += len(ambient_profiles)
    comparison = None
    comparisons = {}
    if args.comparison:
        comparison = 'baseline/m-vitals-fuel-09b8d32.png'
        (args.out / 'baseline').mkdir(exist_ok=True)
        shutil.copy2(args.comparison, args.out / comparison)
        comparisons['car_vitals/default/tab-2'] = {'src': comparison, 'commit': '09b8d32', 'label': 'M Vitals'}
    if args.service_comparison:
        service_before = 'baseline/service-empty-9e5cba2.png'
        (args.out / 'baseline').mkdir(exist_ok=True)
        shutil.copy2(args.service_comparison, args.out / service_before)
        comparisons['service/history-input/intervals-empty-after'] = {'src': service_before, 'commit': '9e5cba2', 'label': 'Обслуживание'}
    manifest = {'sourceCommit': commit, 'draft': args.draft, 'baselineCommit': '09b8d32e857c7538ef8634e435ee03f534ce9761',
                'apps': apps, 'profiles': profiles, 'screenCount': len(records), 'auditScreenCount': audit_screen_count, 'screens': records,
                'comparison': comparison, 'comparisons': comparisons,
                'notice': 'Стендовые снимки с демонстрационными данными. Проверка не заменяет проверку на автомобиле.'}
    if args.backup_ref:
        if not re.fullmatch(r'backup/[A-Za-z0-9._/-]+', args.backup_ref):
            raise ValueError('Invalid backup branch')
        manifest['backupRef'] = args.backup_ref
    (args.out / 'catalog.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    shutil.copy2(ROOT / 'kit/tools/ru-catalog.html', args.out / 'index.html')
    print(json.dumps({'apps': len(apps), 'profiles': profiles, 'screens': len(records), 'source_commit': commit,
                      'out': str(args.out)}, ensure_ascii=False))


if __name__ == '__main__':
    main()
