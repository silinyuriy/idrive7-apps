#!/usr/bin/env python3
"""Collect per-app source candidates and actual Russian demo output. Fail closed on unresolved review."""
import argparse
import json
from pathlib import Path
import re
import shutil
import subprocess

ROOT=Path(__file__).resolve().parents[2]
REPORT=ROOT/'dist/ru-audit'
WORDS=json.loads((ROOT/'kit/runtime/locales/ru.json').read_text())
LITERAL=re.compile(r"""'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|\x60(?:\\.|[^\x60\\])*\x60""")
DISPLAY=re.compile(r'\b(?:cv|r|c|canvas)\.text\s*\(|\b(?:G\.frame|G\.panel|G\.pill|G\.readout|G\.stat)\s*\(|\b(?:label|title|targetLabel|description|sub)\s*:')
TECH={'BMW','HUD','QR','CSV','GPU','MGU','IAT','UDS','OBD','DME','EGS','KOMBI','DSC','SWT','ECU','DID','NRC','ACC','DTC','E85','MHD','BM3','M','M Vitals','Doom','Freedoom','Sport','Comfort','Eco Pro','P','R','N','D','S','xDrive','eDrive','ID7','ID8','I','II','III','km/h','rpm','bar','psi','kPa','ms','kg','min','g','kWh'}
# Exclude only the literal in a reviewed program expression. A second occurrence
# of the same word drawn as text on the same line must still be audited.
LOOKUP = re.compile(r"(?:\bsettings\.get|\bval)\(\s*$")
LOG_LEVEL = re.compile(r"(?:\blv\s*!==\s*|\blv\.replace\(\s*)$")
def internal_operand(line, literal):
    before, after = line[:literal.start()], line[literal.end():].lstrip()
    if LOOKUP.search(before) and after.startswith(')'):
        return True
    if LOG_LEVEL.search(before) and literal.group() in ("'INFO'", "'SDK_'"):
        return True
    if before.endswith("n[") and after.startswith(']') and literal.group() == "'NO DATA'":
        return True
    return before.rstrip().endswith('{ k:') and after.startswith(', label:')

FORMAT_IMPORT = re.compile(r"""const\s*\{([^{}]*)\}\s*=\s*require\(['"][^'"]*/i18n['"]\)""")

def format_candidates(file, source):
    result = []
    for imports in FORMAT_IMPORT.findall(source):
        for item in imports.split(','):
            parts = [s.strip() for s in item.split(':')]
            if parts[0] != 'format':
                continue
            calls = re.compile(r'(?<![.\w])' + re.escape(parts[-1]) + r'\s*\(\s*(' + LITERAL.pattern + ')')
            for match in calls.finditer(source):
                value = match.group(1)[1:-1].replace("\\'","'").replace('\\"','"')
                if value not in WORDS:
                    result.append({'file': str(file.relative_to(ROOT)), 'line': source.count('\n', 0, match.start()) + 1, 'source': value})
    return result

def candidates(files):
    result=[]
    for p in files:
        source = p.read_text(encoding='utf-8')
        result.extend(format_candidates(p, source))
        for i,line in enumerate(source.splitlines(),1):
            if line.lstrip().startswith(('//','*','/*')) or not DISPLAY.search(line):
                continue
            for m in LITERAL.finditer(line):
                if internal_operand(line, m):
                    continue
                v=m.group()[1:-1].replace("\\'","'").replace('\\"','"').strip()
                if len(v)<3 or len(v)>220 or v in WORDS or v in TECH or not re.search(r'[A-Za-z]{3}',v):
                    continue
                if not re.search(r'\s|[A-Z]',v) or not re.match(r'[A-Za-z]',v):
                    continue
                result.append({'file':str(p.relative_to(ROOT)),'line':i,'source':v})
    return result

# Mutually exclusive powertrains and tuning menus use their normal settings
# in isolated hu-stub processes. Each run also retains the default profile.
PROFILES = {
    'adam_vitals': {
        'metric-warmup': {'units': 'metric'},
        'metric-main': {'units': 'metric', 'showWarmup': False},
        'ready': {'units': 'metric', '_demoSeconds': 300},
        'car': {'units': 'car', 'showWarmup': False, 'showEgs': 'off', 'xdrive': 'off'},
    },
    'ambient_config': {'exterior': {'strobe': True, 'stealth': True}},
    'car_vitals': {'blend': {'flexBlend': True}},
    'edrive': {mode: {'hybrid': mode, 'diagPage': True} for mode in ('yes', 'bev', '48v', 'no')},
    'live_adjustments': {tuner: {'tuner': tuner, 'xdrive': 'on'} for tuner in ('bm3', 'mhd')},
    'live_data': {'developer': {'advanced': True, 'hunter': True, 'details': True}},
    'service': {'diagnostics': {'diagPage': True}},
    'redline': {'m-hud': {'hud': 'on', 'hudAll': True, 'hudMEnabled': True,
                           'hudMMode': 'custom', 'hudNav': 'route', 'hudShowIat': True,
                           'hudBlindSeen': True, 'hudIndicators': True}},
}

# Reviewed names from System Monitor's fictional SampleSampler, plus its two
# captions containing those names. Keep the raw audit on disk. These exact
# strings identify programs, not UI labels; no word-wide exception is allowed.
REVIEWED_IDENTIFIERS = {
    # Industry standard and names printed on the car's controls.
    'dyno': {'DIN 70020'},
    'edrive': {'Sport Plus'},
    'redline': {
        'Auto Hold', 'Режим M в SPORT и TRACK',
    },
    # The owner chose these exact names for the ambient preset buttons.
    'ambient_config': {'Tiffany/Pink', 'Champagne/Indigo', 'Scarlet/Petrol', 'Amber/Plum'},
    'silin_cabin_diag': {'Кнопка SET', 'Автозапуск · 1CR', 'Автозапуск · FSC 017C'},
    'sys_monitor': {
        'включая MainApp', 'HmiMain3D, mgu-render', 'HmiMain3D', 'MainApp',
        'Spotify', 'MGU STORE', 'MGU Store', 'M-Copilot', 'mgu-render',
        'pulseaudio', 'oapcontroller',
    },
}
# BMW mode names and Store components in translated HUD texts, checked as exact
# pairs so a changed message or an untranslated English sentence still fails.
REVIEWED_HUD_MESSAGES = {
    'A sample: the left turn signal and Auto Hold holding':
        'Пример с левым поворотником и активной системой Auto Hold',
    'SPORT and TRACK  ·  Simulated display  ·  Positions are approximate':
        'SPORT и TRACK · Пример расположения элементов',
    'BMW HUD only in SPORT and TRACK':
        'В SPORT и TRACK видна только проекция BMW',
    'Choose Custom to add Redline widgets. ROAD uses your usual driving profile.':
        'Выберите «Свой» для виджетов тахометра. В ROAD действует обычный профиль.',
    'HUD: cluster-render not running · install Cluster renderer from the MGU Store':
        'HUD: служба cluster-render не запущена. Установите Cluster renderer из MGU Store',
    'The HUD needs cluster-render: install Cluster renderer from the MGU Store':
        'Для HUD нужен cluster-render. Установите Cluster renderer из MGU Store',
}


def reviewed_label(app, item, identifiers):
    source, output = item.get('source'), item.get('output')
    if source == output and output in identifiers:
        return True
    return app == 'redline' and source in REVIEWED_HUD_MESSAGES and REVIEWED_HUD_MESSAGES[source] == output


# The Store badge is a product name; PID is the process identifier column.
REVIEWED_SOURCE_IDENTIFIERS = {'sys_monitor': {'MGU STORE', 'PID'}}


def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('--require-clean',action='store_true')
    ap.add_argument('--published-translations', action='store_true', help='Check the apps in the partial Russian release')
    args=ap.parse_args()
    REPORT.mkdir(parents=True,exist_ok=True)
    total=[]
    for p in sorted(ROOT.glob('apps/*/app.json')):
        i=p.parent.name
        # Keep the exact published English product title. Never exclude
        # individual words or a different app's title from review.
        identifiers = REVIEWED_IDENTIFIERS.get(i, set()) | {json.loads(p.read_text())['title']}
        runs = []
        for profile, values in {'default': {}, **PROFILES.get(i, {})}.items():
            tag = i if profile == 'default' else i + '.' + profile
            target=REPORT/(tag+'.json')
            coverage=Path(str(target)+'.coverage.json')
            # A previous invocation must never satisfy coverage for this run.
            target.unlink(missing_ok=True)
            coverage.unlink(missing_ok=True)
            screens = Path(str(target) + '.screens')
            if screens.is_dir():
                shutil.rmtree(screens)
            error=None
            try:
                run=subprocess.run(['node','kit/tools/test_ru_render_audit.js',str(ROOT/'dist'/i),str(target),json.dumps(values)],cwd=ROOT,
                    stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,timeout=40)
                (REPORT/(tag+'.log')).write_text(run.stdout,encoding='utf-8')
                if run.returncode: error='preview exit '+str(run.returncode)
                elif not target.is_file() or not coverage.is_file(): error='preview report missing'
            except subprocess.TimeoutExpired:
                error='preview timed out'
            observed=json.loads(target.read_text()) if target.exists() else []
            counts=json.loads(coverage.read_text()) if coverage.exists() else {}
            reviewed = [item for item in observed if reviewed_label(i, item, identifiers)]
            observed = [item for item in observed if item not in reviewed]
            for item in observed:
                print('REVIEW '+tag+' '+json.dumps(item,ensure_ascii=False),flush=True)
            runs.append({'profile': profile, 'rendered_unresolved': len(observed),
                         'reviewed_identifiers': reviewed, 'coverage': counts, 'error': error})
        source=candidates(p.parent.rglob('*.js'))
        reviewed_source = [item for item in source
                           if item['source'] in REVIEWED_SOURCE_IDENTIFIERS.get(i, set())]
        source = [item for item in source if item not in reviewed_source]
        for item in source:
            print('SOURCE '+i+' '+json.dumps(item,ensure_ascii=False),flush=True)
        (REPORT/(i+'.source.json')).write_text(json.dumps(source,ensure_ascii=False,indent=2),encoding='utf-8')
        row={'app': i, 'rendered_unresolved': sum(r['rendered_unresolved'] for r in runs),
             'source_candidates': len(source), 'profiles': runs,
             'reviewed_source_identifiers': reviewed_source,
             'coverage': runs[0]['coverage'], 'error': runs[0]['error']}
        total.append(row)
        print(json.dumps(row,ensure_ascii=False),flush=True)
    common=candidates((ROOT/'kit/runtime').glob('*.js'))
    for item in common:
        print('SOURCE common '+json.dumps(item,ensure_ascii=False),flush=True)
    (REPORT/'common.source.json').write_text(json.dumps(common,ensure_ascii=False,indent=2),encoding='utf-8')
    (REPORT/'summary.json').write_text(json.dumps({'apps':total,'common_source_candidates':len(common)},ensure_ascii=False,indent=2),encoding='utf-8')
    def covered(r):
        c = r['coverage']
        if r['error'] or c.get('errors') or not c.get('pages'):
            return False
        if r['app'] == 'doom':
            return bool(c.get('hmiTexts') and c.get('gameImages') and c['pages'] >= 2)
        return bool(c.get('draws'))
    incomplete = [r['app'] + '/' + p['profile'] for r in total for p in r['profiles']
                  if not covered(dict(p, app=r['app'])) or not p['coverage'].get('captured')]
    unresolved = sum(r['rendered_unresolved'] for r in total)
    source_pending = sum(r['source_candidates'] for r in total) + len(common)
    print(json.dumps({'incomplete_previews': incomplete, 'rendered_unresolved': unresolved,
                      'source_review_pending': source_pending}, ensure_ascii=False), flush=True)
    # A clean demo is not evidence that every source path is translated.
    # Do not publish until candidates are translated or explicitly reviewed.
    if args.require_clean and (incomplete or unresolved or source_pending):
        raise SystemExit('Russian audit incomplete: %d previews, %d rendered strings, %d source candidates; do not publish'
                         % (len(incomplete), unresolved, source_pending))

if __name__=='__main__':
    main()
