// SPDX-License-Identifier: GPL-3.0-only
// Build all previews with tools/build.py --preview-only first. No SDK, CAN or head unit needed.
'use strict';
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.resolve(__dirname, '..'), repo = path.resolve(root, '../..');
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const all = read(path.join(repo, 'mgu-repo.json')).components;
const released = ['p96_datalog', 'p96_electric', 'p96_exhaust', 'p96_health', 'p96_hud',
    'p96_lights', 'p96_roadconditions', 'silin_standby'];
const prev = read(path.join(repo, 'third_party/standby-runtime/legacy/app.json'));
const noop = () => {};
assert.strictEqual(all.filter(e => e.id === 'p96-renderd').length, 1);
const daemon = all.find(e => e.id === 'p96-renderd');
const renderer = read(path.join(repo, daemon.path, 'component.json'));
assert.strictEqual(daemon.optional, false);
assert.strictEqual(daemon.uninstallable, true);
assert.strictEqual(renderer.version, '0.3.8');
assert.deepStrictEqual(daemon.requires, renderer.requires);
assert.strictEqual(all.filter(e => e.id === 'p96_video' || e.id === 'p96_standby').length, 0);
for (const id of released.concat(['p96_video'])) {
    const matches = all.filter(e => e.id === id);
    const draft = id === 'p96_video';
    assert.strictEqual(matches.length, draft ? 0 : 1, id);
    const entry = matches[0], lights = id === 'p96_lights';
    const src = lights ? path.join(repo, entry.path, 'package/javascript') : path.join(repo, 'dist', id, 'source/javascript');
    const kit = f => require(path.join(src, 'kit', f));
    const spec = kit('app-spec.json'), tr = kit('i18n');
    const original = lights ? spec : read(path.join(root,'apps',id,'app.json'));
    assert.strictEqual(spec.id, id);
    assert.strictEqual(!!original.draft, draft);
    if (!draft) {
        assert.strictEqual(entry.title, spec.title);
        assert.strictEqual(entry.requires['p96-renderd'], renderer.version, id);
        // Runtime app-spec contains the UI only. Store reads the source manifest.
        if (!lights) assert.deepStrictEqual(original.requires, entry.requires, id);
        assert.strictEqual(entry.title, original.title, id);
    }
    assert(/^[A-Za-z ]+ RU$/.test(spec.title), spec.title);
    assert.strictEqual(spec.version, original.version);
    assert.strictEqual(tr.getLanguage(), 'ru');
    assert.strictEqual(tr.t('Done'), 'Готово');
    assert.strictEqual(tr.t('Back'), 'Назад');
    assert.strictEqual(tr.t('Settings'), 'Настройки');
    const font = kit('fonts'), str = 'Ёжик на стоянке';
    const face = font.get('label', 24, str);
    for (const c of str) assert.notStrictEqual(font.code(face, c.codePointAt(0)), 63, id + ' ' + c);
    const defs = {};
    for (const s of spec.settings) {
        defs[s.key] = s.default;
        assert(/[А-Яа-яЁё]/.test(s.label), id + ' untranslated ' + s.label);
        const old = original.settings.find(q => q.key === s.key);
        assert.deepStrictEqual(s.default, old.default, id+' default '+s.key);
        assert.deepStrictEqual((s.options || []).map(o => o[0]), (old.options || []).map(o => o[0]));
    }
    const Recorder = kit('record').Recorder;
    const frame = () => new Recorder(1600, 520);
    const sheet = kit('sheet').listSheet({schema:spec.settings, get:k=>defs[k], display:k=>String(defs[k])},
        spec.title, {version:spec.version});
    const rec = frame(), raw = rec.text, labels = [];
    rec.text = function (s,x,y,sz,col,opts) {
        labels.push(opts && opts.verbatim ? s : tr.t(s));
        return raw.apply(this, arguments);
    };
    const theme = kit('themes').theme('m_tricolour');
    sheet.draw(rec,theme);
    assert(labels.indexOf('Готово') >= 0 && labels.indexOf('Done') < 0, id + ' settings sheet');
    assert(rec.textWidth('Готово',24,{font:'bold',spacing:1}) <= 140);
    assert(rec.words().length > 100, id);
    const ui = require(path.join(src,'garage_ui'));
    const draw = frame();
    ui.settingsPage(draw, [], defs, noop, {title:spec.title,appLabel:spec.title,onBack:noop,onHelp:noop});
    assert(draw.words().length > 100, id);
    if (!draft) {
        const dialog = ui.shotRec(Recorder);
        ui.dialog(dialog, {title:'Reminder',buttons:[{label:'OK',kind:'primary',run:noop}]});
        const ok = dialog.targets.find(q => q.key === 'p96dlg|0');
        assert(ok && Math.abs(ok.r / ok.h - 8 / 48) < 1e-6, id + ' focus follows the button');
        const units = require(path.join(src, 'garage_units')).ROW;
        assert.strictEqual(tr.t(units.hint),
            'Для скорости, расстояния, давления и температуры во всех приложениях Garage.', id);
        // The large touch area must remain available, but focusing the info
        // circle must leave the temperature directly below it unobstructed.
        for (const scale of [1, 1.2]) {
            const pick = frame(), cv = ui.zoom(pick, scale, 90);
            ui.card(cv, 60, 112, 400, 220, 'Ice', {onInfo: noop});
            ui.toggle(cv, 440, 290, true, noop, 'power');
            const info = pick.targets.find(q => q.key.indexOf('p96info|') === 0);
            const toggle = pick.targets.find(q => q.key === 'p96tog|power');
            const near = (a, b) => assert(Math.abs(a - b) < 1e-5, id + ' ' + a + ' vs ' + b);
            near(info.w, 64 * scale); near(info.h, 60 * scale);
            near(toggle.w, 78 * scale); near(toggle.focusBox.w, 58 * scale);
            near(toggle.focusBox.r, 15 * scale);
            const display = Object.create(kit('display').Display.prototype);
            const chrome = frame(), rings = [];
            chrome.strokeRoundRect = (x, y, w, h, r, stroke) => rings.push({x,y,w,h,r,stroke});
            display.place = {scale:1, ox:0, oy:0, w:1600, h:520, fullEmbed:true};
            display.pageTargets = pick.targets;
            display.focusKey = 'tgt:' + info.key;
            display._drawBare(chrome, pick, theme);
            assert.strictEqual(rings.length, 2, id);
            for (const ring of rings) {
                near(ring.x + ring.w / 2, (460 - 26) * scale);
                near(ring.y + ring.h / 2, 90 + (112 + 26 - 90) * scale);
                near(ring.w, ring.h); near(ring.r, ring.h / 2);
                assert(ring.y + ring.h + ring.stroke / 2 < 90 + (112 + 84 - 32 - 90) * scale, id);
            }
        }
        assert.strictEqual(tr.t('Garage GPU'), 'Garage');
        assert.strictEqual(tr.t('Store GPU'), 'Store');
    }
    if (id === prev.id) {
        const pkg = read(path.join(src, '../package.json'));
        assert.strictEqual(pkg.oapAppSettings.loggingId, prev.loggingId);
        assert.strictEqual(original.autostart, false);
        assert.notStrictEqual(pkg.mguAppStartType, 'autostart');
        for (const s of prev.settings) assert.deepStrictEqual(defs[s.key],s.default,s.key);
        assert.strictEqual(tr.t('3 drives, 45 km, 1 h 17 min'), '3 поездки, 45 км, 1 ч 17 мин');
        assert.strictEqual(tr.t('Thursday, 26 November'), 'Четверг, 26 ноября');
        assert.strictEqual(tr.t('00:10 to 00:45'), '00:10–00:45');
    }
    if (id === 'p96_exhaust') {
        assert.strictEqual(tr.t('Move up'), 'Переместить выше');
        assert.strictEqual(tr.t('Do not'), 'По возможности');
        for (const tail of ['', ': keep driving steadily, above 2 000 rpm']) {
            assert(tr.t('switch off now if you can avoid it' + tail).startsWith('не глушите двигатель'));
        }
        assert.strictEqual(tr.t('Flap control'), 'Управление заслонкой');
    }
    if (id === 'p96_health' || id === 'p96_datalog') {
        assert.strictEqual(tr.t('Fuel rail'), 'Топливная рампа');
        assert.strictEqual(tr.t('FUEL RAIL'), 'ТОПЛИВНАЯ РАМПА');
    }
    if (id === 'p96_health') {
        assert.strictEqual(tr.t('Coming up'), 'Обратите внимание');
        assert.strictEqual(tr.t('Engine oil (our interval): 2 800 km'), 'Моторное масло — по графику Health осталось 2 800 км');
        assert.strictEqual(tr.t('Engine oil (your interval): 500 km'), 'Моторное масло — по вашему графику осталось 500 км');
        assert.strictEqual(tr.t('Engine oil: 1 700 km left'), 'До замены масла осталось 1 700 км');
        assert.strictEqual(tr.t('Clear 2 faults in 2 units?'), 'Стереть ошибки (2)? Блоков выбрано — 2');
        assert(tr.t('ENGINE UNIT TICKED: READINESS GOES BACK TO NOT READY').includes('СБРОС ГОТОВНОСТИ OBD'));
    }
    if (id === 'p96_datalog') {
        assert.strictEqual(tr.t('Manifold pressure'), 'Давление во впуске');
        assert.strictEqual(tr.t('Laps'), 'Круги');
        assert.strictEqual(tr.t('Lap times'), 'Время кругов');
        assert.strictEqual(tr.t('Could be'), 'Идеальный круг');
    }
    if (id === 'p96_hud') {
        const hud = require(path.join(src,'hud-draw'));
        assert(hud.drawable('Невский проспект', 24));
        assert(!hud.drawable('הרצל', 24));
    }
    // Check what the renderer receives, including values assembled after startup.
    const check = (source, expected) => {
        const output = tr.t(source);
        assert.strictEqual(output, expected, id + ' · ' + source + ' -> ' + output);
        assert.strictEqual(tr.t(output), output, id + ' translated twice: ' + source);
    };
    if (id === 'p96_lights') {
        check('About', 'О приложении');
        check('All four units: 14 %, 38 records found, about 32 min left at most',
            'Все блоки · 14 % · Найдено записей — 38 · Осталось до 32 мин');
        check('Body controller: searching at 36A4, the range 3000 to 3FFF',
            'Кузовной блок · Поиск по адресу 36A4 · Диапазон 3000–3FFF');
        check('Done: 512 records read, kept in the app', 'Готово · Прочитано записей — 512 · Сохранено в приложении');
    }
    if (id === 'p96_health') {
        for (const code of ['ATM','FLE','IHKA','KAFAS','PDC','FZD','VTG']) check(code, code);
        check('Bus message missing', 'Нет сообщения по шине');
        check('2 units hold a fault', 'Ошибки в двух блоках');
        check('1 pt', '1 балл');
        check('12 pts', '12 баллов');
        check('22 pts', '22 балла');
        check('Takes 4 off the score: a unit the car drives with', '−4 балла · Блок управления движением');
        check('Losing about 0.03 bar a week while the others hold.',
            'Давление падает примерно на 0,03 бар в неделю. В остальных шинах оно стабильно.');
    }
    if (id === 'p96_exhaust') {
        check('filter at 640 °C, soot burning off: 9.1 g to 6.6 g',
            'Фильтр 640 °C · При прожиге масса сажи снизилась с 9,1 г до 6,6 г');
        check('7 weeks ago, cut short', '7 нед. назад · Прервано');
    }
    if (id === 'p96_datalog') {
        check('Session, 23 laps', 'Заезд · 23 круга');
        check('Gearbox oil stays in its range.', 'Температура масла в коробке передач в норме.');
        check('E85 blend calculator', 'Расчёт смеси с E85');
        check('ckup|', 'ckup|');
    }
    if (id === 'p96_electric') check('Cells: 96, spread 24 mV', 'Ячеек 96 · Разброс 24 мВ');
    if (id === 'p96_hud') check('the gear and the speed', 'Передача и скорость');
    if (id === 'silin_standby') check('Parked here', 'Место парковки');
    if (id === 'p96_roadconditions') check('Ice risk', 'Риск гололёда');
    require('./screens.ru')(id, src, defs);
    console.log(id, spec.version, spec.title, spec.settings.length, draft ? 'draft' : 'OK');
}
