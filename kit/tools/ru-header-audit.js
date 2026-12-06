'use strict';

// Check the captions and touch targets emitted by the installed kit. The page-only
// screenshot does not contain Display's separately composed GPU header.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

function auditHeaders(kit, id, report) {
    const G = require(path.join(kit, 'gauges'));
    const {Canvas} = require(path.join(kit, 'canvas'));
    const {Recorder, play} = require(path.join(kit, 'record'));
    const {t} = require(path.join(kit, 'i18n'));
    const {ECU} = require(path.join(kit, 'ecus'));
    const unitNames = new Set(Object.values(ECU).map(name => name.split(' ')[0]).filter(name => /^[A-Z]+$/.test(name)));
    const expected = {
        'Shift log': 'Журнал переключений', 'HUD looks': 'Вид проекции', 'Shift times': 'Время переключений',
        'Cold vs hot': 'Прогрев АКПП', Settings: 'Настройки', 'Ready?': 'Готовность',
        'Engine Map': 'Карта двигателя', 'Max Cooling': 'Макс. охлаждение', 'xDrive live': 'Данные xDrive',
        Clutches: 'Фрикционы', Shifts: 'Переключения', Thermal: 'Температуры',
        Head: 'Головное устройство', Unit: 'Блок управления',
        Bus: 'Шина', Plausibility: 'Проверка сигналов'
    };
    const results = new Map(), layouts = new Set();
    const frame = G.frame, header = G.header;
    const embeddedSets = new Set();
    let snapshot = false;

    function check(draw, cv, tabs, left, right, mode) {
        const labels = [], original = cv.text;
        cv.text = function(value, x, y, size, colour, options) {
            const text = options && options.literal ? String(value) : t(value);
            const width = original.apply(this, arguments);
            labels.push({text, x, width, centered: options && options.align === 'center'});
            return width;
        };
        let end;
        try { end = draw(); } finally { delete cv.text; }
        const rects = cv.tabRects;
        assert(rects && rects.length === tabs.length, mode + ': missing touch target in ' + tabs.join(' | '));
        const tabLabels = new Set();
        for (let i = 0; i < tabs.length; i++) {
            const r = rects[i], source = tabs[i], context = mode + ' tab "' + source + '"';
            assert(r.i === i && r.x >= left - 0.01 && r.x + r.w <= right + 0.01, context + ': out of bounds');
            const caption = labels.find(l => l.centered && Math.abs(l.x - r.x - r.w / 2) < 0.01);
            assert(caption && caption.width > 0 && caption.width <= r.w, context + ': missing or truncated caption');
            tabLabels.add(caption);
            const base = source.replace(/\s+\d+\/\d+$/, ''), suffix = source.slice(base.length).trim();
            const actual = caption.text.trim().replace(/\s+/g, ' ');
            assert(!suffix || actual.endsWith(' ' + suffix), context + ': page counter lost in ' + actual);
            const name = suffix ? actual.slice(0, -suffix.length - 1) : actual;
            if (Object.prototype.hasOwnProperty.call(expected, base)) assert.strictEqual(name, expected[base], context);
            if (id === 'zf8hp' && base === 'Live') assert.strictEqual(name, 'Текущие данные', context);
            if (id === 'live_data' && unitNames.has(base)) assert.strictEqual(name, base, context);
            else {
                const prose = name.replace(/\b(?:HUD|xDrive)\b/g, '');
                assert(!/[A-Za-z]/.test(prose) && name, context + ': needs translation: ' + name);
            }
            if (results.has(source)) assert.strictEqual(actual, results.get(source), context + ': layouts disagree');
            results.set(source, actual);
            left = r.x + r.w;
        }
        for (const other of labels.filter(l => !tabLabels.has(l))) {
            const x = other.centered ? other.x - other.width / 2 : other.x;
            assert(x + other.width <= rects[0].x || x >= left, mode + ': tabs overlap "' + other.text + '"');
        }
        layouts.add(mode);
        return end;
    }

    G.header = function(cv, theme, x, y, w, h, title, tabs, selected, badges) {
        if (!tabs || !tabs.length) return header.apply(this, arguments);
        const end = check(() => header.apply(this, arguments), cv, tabs, x, x + w, 'compact');
        // Keep a preview of the same glyph commands the GPU receives, before Display adds the page.
        if (!snapshot && (id !== 'redline' || tabs[selected] === 'Shift times')) {
            const image = new Canvas(cv.w, h);
            play(cv.words(), image);
            fs.writeFileSync(report + '.header.png', image.png());
            snapshot = true;
        }
        return end;
    };

    function embedded(tabs, theme, selected, badges) {
        const key = JSON.stringify([tabs, badges]);
        if (embeddedSets.has(key)) return;
        const cv = new Recorder(1600, G.BAR_H);
        check(() => frame(cv, theme, tabs, selected, badges), cv, tabs, 0, cv.w, 'embedded');
        embeddedSets.add(key);
    }
    function summary() {
        assert(snapshot && layouts.has('compact') && layouts.has('embedded'), 'missing rendered header');
        return Object.fromEntries(results);
    }
    return {embedded, summary};
}

module.exports = {auditHeaders};
