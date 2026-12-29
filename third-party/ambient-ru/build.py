#!/usr/bin/env python3
"""Build a Russian-only Store feed from pinned, hashed inputs. Never contact an MGU."""
import argparse
import gzip
import io
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
UP = HERE.parent / 'ambient-comparison'
sys.path.insert(0, str(UP))
sys.dont_write_bytecode = True
import catalog as original

LANG = {
    'ambient_rgb': ('0.6.5', 'Ambient RGB', 'Цветовой круг, два контура и эффекты. По умолчанию имитация BDC. Только для личного некоммерческого использования.'),
    'szs_ambient': ('0.3.13', 'Ambient', 'Шесть схем для 19 зон, включая «Золото / Изумруд», «Полярную ночь» и «Коньяк». В палитре 35 цветов, в том числе тёмный Petrol и сливовый. Схемы для профилей и режимов езды.'),
    'p96_lights': ('0.6.196', 'Lights RU', 'Для G30 доступны 7 основных и 7 зеркальных схем. На стоянке и в движении все схемы G30 используют общий старт. Приложение готовит цвета при нулевой яркости и включает 19 зон одной командой. При открытии двери её полоса мигает красным. Сигнал можно выключить. Световые шоу только на стоянке.'),
}
CREDIT = 'Based on Paget96 Garage by Danijel Markov (Paget96) - github.com/Paget96/Paget96-Garage'
GAVIN = 'Based on Ambient RGB by Gavin Cunningham — https://github.com/gavincunningham2003-dot/bmw'
PUBLISHED = HERE / 'published'
COMMON = 'package/rhmiData/variantGroups/Common/'
JS = 'package/javascript/'
KIT = JS + 'kit/'
SYNC_LABEL = 'Одновременный старт контуров'
SYNC_ID = 'SID_SZS_AMBIENT_SET_SYNCSTART'


def lights_ui():
    # Keep the shared Garage sources unchanged for other releases.
    with tempfile.TemporaryDirectory() as d:
        target = Path(d) / 'garage_ui.js'
        target.write_bytes((HERE.parent / 'garage-ru/lib/ui.js').read_bytes())
        for patch in ('lights-help.patch', 'lights-park-ui.patch'):
            subprocess.run(['patch', '-s', '--batch', '--fuzz=0', '-i', str(HERE / patch),
                            target.name], cwd=d, check=True)
        return target.read_bytes()


def encode(obj):
    return (json.dumps(obj, ensure_ascii=False, indent=2) + '\n').encode()


def once(source, old, new):
    original.require(source.count(old) == 1, 'source changed at ' + old[:60])
    return source.replace(old, new)


def unpack(path):
    with tarfile.open(path, 'r:gz') as f:
        return {name: f.extractfile(m).read() for name, m in original.names(f).items()}


def pack(path, tree):
    with path.open('wb') as stream, gzip.GzipFile(filename='', mode='wb', fileobj=stream, mtime=0) as gz:
        with tarfile.open(fileobj=gz, mode='w', format=tarfile.GNU_FORMAT) as tf:
            for name, data in sorted(tree.items()):
                entry = tarfile.TarInfo(name)
                entry.size = len(data)
                tf.addfile(entry, io.BytesIO(data))


def translate(app, tree):
    ver, title, about = LANG[app]
    words = json.loads((HERE / (app + '.json')).read_text())
    text_dir = COMMON + 'texts/'
    strings = json.loads(tree[text_dir + 'en_US.json'])
    for k, s in strings.items():
        if s and not s.isdecimal() and not s.startswith('GitHub '):
            strings[k] = words[s]
    for name in tree:
        if name.startswith(text_dir) and name.endswith('.json'):
            original.require(json.loads(tree[name]).keys() == strings.keys(), 'different SID set')
            translated = dict(strings)
            if app == 'szs_ambient':
                translated[SYNC_ID] = SYNC_LABEL
            tree[name] = encode(translated)
    for name in ['package/package.json', 'package/npm-shrinkwrap.json', 'package/rhmiData/application.json',
                 KIT + 'app-spec.json'] + (['mgu-app.json'] if 'mgu-app.json' in tree else []):
        obj = json.loads(tree[name])
        obj.get('application', obj)['version'] = ver
        if name == 'package/package.json':
            obj['description'] = about
            obj['license'] = {'ambient_rgb': 'SEE LICENSE IN licenses/LICENSE',
                              'szs_ambient': 'MIT', 'p96_lights': 'GPL-3.0-only'}[app]
        if name == KIT + 'app-spec.json':
            obj['title'] = title
            for screen in obj['screens']:
                screen['title'] = words[screen['title']]
                for row in screen.get('buttons', []):
                    row[1] = words[row[1]]
            for setting in obj['settings']:
                setting['label'] = words[setting['label']]
                for row in setting.get('options', []):
                    if not str(row[1]).isdecimal():
                        row[1] = words[row[1]]
            if app == 'szs_ambient':
                obj['settings'].append(dict(key='syncStart', label=SYNC_LABEL, type='bool', default=True))
        tree[name] = encode(obj)
    tree[KIT + 'locale.json'] = encode({'language': 'ru', 'strings': words})
    tree[KIT + 'fonts/cyrillic.json'] = (REPO / 'kit/localization/fonts/cyrillic-ru.json').read_bytes()
    source = tree[KIT + 'i18n.js'].decode()
    tree[KIT + 'i18n.js'] = (source[:source.index('const folded = ')] + (HERE / 'display.js').read_text()).encode()
    tree['package/licenses/Ubuntu-font.txt'] = (REPO / 'maps-x400/overlays/hud-eta/files/licenses/LICENSE-Ubuntu-font.txt').read_bytes()
    for path in (HERE / 'licenses' / app).glob('*'):
        tree['package/licenses/' + path.name] = path.read_bytes()
    credit = {'ambient_rgb': GAVIN, 'p96_lights': CREDIT, 'szs_ambient': 'Based on https://github.com/SzymonStach19/ambient-modes'}[app]
    tree['package/licenses/MODIFICATIONS.txt'] = (credit + '\n2026-12-13. Independent Russian adaptation. UI text, font, package metadata and layout. Ambient also coalesces static scene transitions. '
        'Original terms apply. Source: https://github.com/silinyuriy/idrive7-apps/tree/main/third-party/ambient-ru\n').encode()
    tree['package/licenses/MODIFICATIONS.txt'] += b'2026-12-14. Localize the settings version label.\n'
    tree['package/licenses/MODIFICATIONS.txt'] += b'2026-12-14. Review Russian UI and format reading progress as complete messages.\n'
    if app == 'p96_lights':
        tree['package/licenses/MODIFICATIONS.txt'] += b'2026-12-14. Require the original Garage renderer in MGU Store.\n'
        tree[COMMON + 'images/p96_lights_icon.png'] = (HERE / 'icon.png').read_bytes()
        # Share the localized Garage UI, including help layout, focus geometry and settings.
        tree[JS + 'garage_ui.js'] = lights_ui()
        tree[KIT + 'display.js'] = (HERE.parent / 'garage-ru/kit/runtime/display.js').read_bytes()
        tree['package/licenses/MODIFICATIONS.txt'] += b'2026-12-14. Russian UI, focus outlines, shared settings and seven G30 cabin presets with Mint / Pink first.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.154. Keep footwell colours when doors open and apply door signal changes immediately.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.155. Localize time zones and car paint options in Settings.\n'
        # Raw captions are common on the Garage pages. Measure their displayed string too.
        # Exempt the text editor, names and URLs, even when a name happens to be an English UI term.
        for file in ('record.js', 'canvas.js'):
            source = tree[KIT + file].decode()
            original.require(source.count('opts.literal ? String(str) : t(str)') == 2, 'text and width must agree')
            tree[KIT + file] = source.replace('opts.literal ? String(str) : t(str)', 'opts.verbatim ? String(str) : t(str)').encode()
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / 'pages.js'
            path.write_bytes(tree[JS + 'pages.js'])
            subprocess.run(['patch', '-s', '--batch', '--fuzz=0', '-i', str(HERE / 'palette.patch'), 'pages.js'], cwd=d, check=True)
            source = path.read_text()
        source = once(source, "const TITLE = 'LIGHTS';", "const TITLE = 'LIGHTS RU';")
        # A missing model pack produces a list of long paths. Show a short, actionable reason.
        source = once(source, "drawCarView(cv, t, viewBox(), shown, colourOf, view);",
                      "const box = viewBox(); box.y += 24; box.h -= 24;\n        drawCarView(cv, t, box, shown, colourOf, view);")
        source = once(source, "cv.text('3D car: ' + why, L + 20, T + UI.hh() - 40, 12, C.dim, { literal: true });",
                      """const hint = /ENOENT/.test(why) ? 'Файл 3D-модели не найден. Проверьте p96-renderd.'
            : /EACCES/.test(why) ? 'Нет доступа к файлу 3D-модели.' : 'Модель салона недоступна. Проверьте p96-renderd.';
        UI.fitText(cv, hint, L + 20, T + 82, 14, C.dim, { literal: true }, lw - 40);""")
        source = once(source, "font: 'bold', literal: true }, cw - 28", "font: 'bold', literal: true, verbatim: true }, cw - 28")
        source = once(source, "o = { font: 'label', literal: true };", "o = { font: 'label', literal: true, verbatim: true };")
        source = once(source, "'On now: ' + list[onNow].name + '. Up to 8 looks; pick one to save over it, rename or delete it.'",
                      "'Сейчас — ' + list[onNow].name + '. Можно заменить, переименовать или удалить выбранную схему.'")
        tree[JS + 'pages.js'] = source.encode()
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.157. Grouped G30 contour start, stationary readback test and guarded colour staging.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.158. Prioritize the closed door and isolate the open-door warning timer.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.159. Restore all active cabin zones on a G30 door close, including delayed BMW fades.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.160. Keep G30 background colours separate, add timed or factory door warning and verify individual module readback.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.161. Separate the G30 initial line colour from door recovery, check contrasting tray hues and default to BMW door timing.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.162. Restore the door switch, soften single-door pulses and verify stable G30 readings per zone.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.163. Colour bands instead of models. Keep the G30 upper lines together on cold starts at a different brightness.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.164. Smooth red door pulses, keep adjacent lower strips together and recheck transient G30 module status.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.165. Wait for clear footwells, confirm stale LIN frames and keep redundant colour renewals out of door pulses.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.166. Optional lit scene changes, finer G30 door signal, Russian settings and control focus bounds.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.167. Automatic checked G30 scene start and native door warning cadence.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.168. One on/off switch for the app door signal. Keep selected colours on active zones. Combine both white slots on G30 and restore the exact original BMW slot.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.169. Local G30 menu calibration, automatic checks, deep open-door pulse and complete Russian help paragraphs.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.170. Removed the G30 colour coding note from the picker and assignment view.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.171. Increase G30 red door pulse resolution and adjust the ramp to acknowledged write times.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.172. Update G30 colours and provide seven mirrored schemes on a second tab.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.173. Name G30 pairs by strip colour and distinguish Petrol from the previous Emerald on readback.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.174. Use Petrol #005F6A for both G30 pairs and their mirrors. Preserve saved RGB values.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.178. Restore saved G30 colours on wake, stage at zero and verify the shared brightness command.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.179. Verify corrected G30 petrol readbacks per module and recover delayed colours before shared brightness.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.180. Restore two-hue G30 start and direct static cabin colours when moving.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.181. Require shared reveal for all G30 pairs at rest and in motion. No visible per-lamp fallback.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.182. Restore the original Paget96 on/off blink on the open door.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.183. Retain the active static G30 pair at drive end. Respect central locking and sleep.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.184. Pace the original red and dark door warning per strip using monotonic dispatch time. Resume a deferred G30 choice after white entry lighting and check drive readiness.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.185. Begin dark staging on a confirmed G30 entry with front footwell white, verify two clean maps before one shared reveal and shorten deferred retries.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.186. Check repeated multi-zone 07/00/07/00 status by actual addresses before zero-output preparation. Require two clean dark maps before the shared start. Report complete flag bytes.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.187. Cross-check persistent paired G30 status against fresh BDC fault memory and dark and live colour and brightness readings. No sequential fallback.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.188. Bound G30 staging to eight zero-output commands. Confirm stable dark maps under the actual deadline before a single shared reveal.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.189. Recheck a single paired LIN indication with independent BDC checks. Resume interrupted read-only G30 wake probes.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.190. Keep retrying temporary G30 startup reads and missing signal subscriptions with capped backoff until success or parking. Preserve the single shared reveal.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.191. Keep the saved G30 shared start pending across a driving lock when ignition is reported but drive readiness is missing.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.192. Renew the verified group at drive end. Guard late resets until parking lock or sleep.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.193. Maintain a reserve for drive end. Defer renewal on transient BDC memory reads without giving back a verified scene.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.194. Restore the saved G30 group at entry with the door open. Verify live colours before repeating a start and retain the door warning.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.195. Restore late door warnings without restarting an active cabin.\n'
        tree['package/licenses/MODIFICATIONS.txt'] += b'Lights RU 0.6.196. Bound wake checks, retry explicit transport busy and verify ambiguous G30 staging before reveal.\n'
        tree[JS + 'g30_park.js'] = (HERE / 'g30_park.js').read_bytes()
        tree[JS + 'g30_start.js'] = (HERE / 'g30_start.js').read_bytes()
        tree[JS + 'g30.js'] = (HERE / 'g30.js').read_bytes()
        with tempfile.TemporaryDirectory() as d:
            names = ('pages.js', 'garage_app.js', 'looks.js', 'scenes.js', 'lights.js', 'turns.js')
            for n in names:
                (Path(d) / n).write_bytes(tree[JS + n])
            for patch in ('lights-ru.patch', 'lights-start.patch', 'lights-doors.patch', 'lights-preview.patch', 'lights-level.patch', 'lights-smooth.patch', 'lights-switch.patch', 'lights-auto.patch', 'lights-bmw.patch', 'lights-g30-fix.patch', 'lights-mirrors.patch', 'lights-wake-g30.patch', 'lights-static-g30.patch', 'lights-original-door.patch', 'lights-park-g30.patch', 'lights-door-clock.patch', 'lights-entry-g30.patch', 'lights-quick-g30.patch', 'lights-quick-entry.patch', 'lights-retry-g30.patch', 'lights-exit-hold.patch', 'lights-retain-g30.patch', 'lights-open-g30.patch', 'lights-status-g30.patch'):
                subprocess.run(['patch', '-s', '--batch', '--fuzz=0', '-p0', '-i', str(HERE / patch)], cwd=d, check=True)
            for n in names:
                tree[JS + n] = (Path(d) / n).read_bytes()
    if app == 'ambient_rgb':
        source = tree[JS + 'app.js'].decode()
        source = once(source, "cv.text('›',", "cv.text('>',")
        source = once(source, "'+ ' + (s.slaves.length - 15) + ' more modules'", "'Ещё модулей — ' + (s.slaves.length - 15)")
        source = once(source, "+ '  ›',", "+ '  >',")
        source = once(source, "HUE.cx, 56 + 14,", "HUE.cx, 58,")
        source = once(source, "f.name.toUpperCase().slice(0, 6), cx + 35, 488, 11,",
                      "require('./kit/i18n').t(f.name), cx + 35, 487, 11,")
        source = once(source, "font: 'bold', spacing: 1 });\n                cv.target(cx, 462", "font: 'bold', spacing: 0 });\n                cv.target(cx, 462")
        tree[JS + 'app.js'] = source.encode()
    if app == 'szs_ambient':
        tree['package/licenses/MODIFICATIONS.txt'] += b'2026-12-14. Add synchronized zone start and a Russian setting.\n'
        # Mirror the settings sheet in the native HMI, retaining all old IDs.
        ui = 'package/rhmiData/uiDescriptions/ID7/'
        desc = json.loads(tree[ui + 'uiDescription.json'])
        components = desc['containers']['8']['components']
        original.require('15' not in components and components['10']['name'] == 'SET_PERPROFILE', 'settings changed')
        checkbox = json.loads(json.dumps(components['10']))
        checkbox['name'] = 'SET_SYNCSTART'
        checkbox['rows'][0]['Text']['value'] = SYNC_ID
        components['15'] = checkbox
        tree[ui + 'uiDescription.json'] = encode(desc)
        xml = tree[ui + 'application.xml'].decode()
        start = xml.index('            <component id="10" type="checkBox"')
        end = xml.index('            <component id="11"', start)
        xml = xml[:end] + once(xml[start:end], 'component id="10"', 'component id="15"') + xml[end:]
        tree[ui + 'application.xml'] = xml.encode()
        source = tree[JS + 'app.js'].decode()
        source = once(source, 'new Lights({ diag: link,', "new Lights({ syncStart: get('syncStart') !== false, diag: link,")
        source = once(source, "if (k === 'perProfile')", "if (k === 'syncStart') lights.syncStart = get(k) !== false;\n                if (k === 'perProfile')")
        # Avoid starting the old look between updating ownership and show()/carColour().
        for test in ('null', 'sc.car'):
            source = once(source, "lights.carOwn('zones', " + test + ");", "lights.carOwn('zones', " + test + ", true);")
        source = once(source, 'blind: !!l.blind', 'blind: !!l.blind, fault: !!l.fault')
        tree[JS + 'app.js'] = source.encode()
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / 'lights.js'
            path.write_bytes(tree[JS + 'lights.js'])
            subprocess.run(['patch', '-s', '--batch', '--fuzz=0', '-i', str(HERE / 'zones.patch'), 'lights.js'], cwd=d, check=True)
            tree[JS + 'lights.js'] = path.read_bytes()
        # Leave the driver's own name untouched, even if it equals a UI label.
        source = tree[JS + 'pages.js'].decode()
        source = once(source, "align: align || 'left', font: font || 'label'", "align: align || 'left', font: font || 'label', literal: !!raw")
        source = once(source, 'const text = (cv, s, x, y, size, c, align, font)', 'const text = (cv, s, x, y, size, c, align, font, raw)')
        for label in ('ELECTRIC  ', 'ENGINE + ELECTRIC  ', ' kW  OF  ', '    STARTS AT ', ' kW, FULL AT ', ' kW', 'LIGHT  '):
            source = once(source, repr(label), repr(words[label]))
        source = once(source, "TOP + 100, 30, C.text, 'left', 'bold');", "TOP + 100, 30, C.text, 'left', 'bold', p && p.name && !p.guest);")
        source = once(source, "y + 100, 18, C.text, 'center', 'bold');", "y + 100, 18, C.text, 'center', 'bold', !!n.name);")
        tree[JS + 'pages.js'] = source.encode()
        tree['package/licenses/MODIFICATIONS.txt'] += b'2026-12-14. Add five G30 cabin presets and a palette with dark Petrol and plum, restore eighth saved look, prioritize adjacent light strips.\n'
        tree[JS + 'cabin.js'] = (HERE / 'cabin.js').read_bytes()
        with tempfile.TemporaryDirectory() as d:
            files = ('pages.js', 'app.js', 'lights.js')
            for name in files:
                (Path(d) / name).write_bytes(tree[JS + name])
            subprocess.run(['patch', '-s', '--batch', '--fuzz=0', '-p0', '-i', str(HERE / 'cabin.patch')], cwd=d, check=True)
            for name in files:
                tree[JS + name] = (Path(d) / name).read_bytes()


def build(cache, out):
    feed = json.loads((UP / 'published/catalog.json').read_text())
    out.mkdir(exist_ok=True, parents=True)
    for entry in feed['components']:
        if entry['kind'] == 'tool':
            continue
        app = entry['id']
        ver, title, about = LANG[app]
        source = entry['artifact']
        path = (UP / 'published' if app == 'szs_ambient' else cache) / source['name']
        if not path.exists():
            original.fetch(source['url'], path, source['sha256'], source['size'])
        original.require(original.digest(path) == source['sha256'], 'input hash mismatch')
        unit = entry.get('build') == 'unit'
        original.inspect_app(path, app, entry['version'], unit=unit)
        tree = unpack(path)
        translate(app, tree)
        dest = out / f'{app}@{ver}.tgz'
        pack(dest, tree)
        original.inspect_app(dest, app, ver, unit=unit)
        icon = out / (app + '.png')
        icon.write_bytes(tree[COMMON + 'images/' + app + '_icon.png'])
        entry.update(version=ver, title=title, description=about, icon=icon.name, iconSha256=original.digest(icon),
                     author='silinyuriy · RU', artifact=original.artifact(dest, dest.name))
    (out / 'catalog.json').write_bytes(encode(feed))


if __name__ == '__main__':
    cli = argparse.ArgumentParser()
    cli.add_argument('--cache', type=Path, help='optional directory with pinned original archives')
    cli.add_argument('--out', type=Path, default=PUBLISHED)
    args = cli.parse_args()
    with tempfile.TemporaryDirectory() as scratch:
        build(args.cache or Path(scratch), args.out)
