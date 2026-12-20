'use strict';
// Geometry of the Russian shift charts, including events that share the same sample.
const assert = require('assert');
const path = require('path');
const stage = path.resolve(process.argv[2] || 'dist/redline/source/javascript');
const { Recorder } = require(path.join(stage, 'kit/record'));
const { theme } = require(path.join(stage, 'kit/themes'));
const { getLanguage, t, format } = require(path.join(stage, 'kit/i18n'));
const pages = require(path.join(stage, 'shiftpages'));
assert.strictEqual(getLanguage(), 'ru');
assert(require(path.join(stage, 'kit/fonts')).has('cyrillic'));

function draw(page, state) {
    const cv = new Recorder(1600, 520), text = cv.text.bind(cv), rect = cv.roundRect.bind(cv);
    const strings = [], bars = [];
    cv.text = function (source, x, y, size, colour, options) {
        const value = options && options.literal ? String(source) : t(source);
        const width = cv.textWidth(value, size, Object.assign({}, options, { literal: true }));
        const align = options && options.align;
        const left = align === 'center' ? x - width / 2 : align === 'right' ? x - width : x;
        strings.push({ value, left, right: left + width, top: y - size, y });
        return text.apply(null, arguments);
    };
    cv.roundRect = function (x, y, w, h) {
        bars.push({ left: x, right: x + w, y, bottom: y + h });
        return rect.apply(null, arguments);
    };
    pages.draw(cv, theme(), page, state);
    return { strings, bars };
}

for (const coldTime of [50, 400, 2450]) {
    const shifts = [{ gb: 0, ms: coldTime, to: 2 }, { gb: 85, ms: 200, to: 3 }];
    const kicks = [{ gb: 15, kind: 'down', doneMs: 2490 }];
    const page = draw('cold', { gb: 110, shifts, kicks });
    const rightPanel = page.strings.filter(s => s.left >= 1040);
    for (const s of rightPanel) assert(s.right <= 1553, s.value + ' extends to ' + s.right);
    const lines = rightPanel.filter(s => s.y > 152 && s.y < 230);
    assert.strictEqual(lines.map(s => s.value).join(' '), format('{0}: upshifts take {1} % longer than warm.', 'under 40 °C', Math.round((coldTime / 200 - 1) * 100)));
    assert(lines[lines.length - 1].y + 10 < 230, 'comparison overlaps the first band');
    const labels = rightPanel.filter(s => /^(Повышение|Кикдаун):/.test(s.value));
    assert.strictEqual(labels.length, 8);
    for (const label of labels) {
        assert(!label.value.includes('...'), label.value);
        const bar = page.bars.find(b => b.left > 1100 && b.y < label.y && b.bottom >= label.y);
        if (bar) assert(bar.right + 8 <= label.left, label.value + ' overlaps the bar');
    }
}

// Even two changes within one telemetry sample need separate captions.
for (const startMs of [0, 10, 300]) {
    const k = { kind: 'down', mode: 'sport', kmh: 50, gb: 85, from: 6, to: 2, startMs, doneMs: startMs + 10, at: 10000 };
    const page = draw('kick', { kicks: [k] });
    const labels = [t('kick'), t('revs start rising'), format('in gear {0}: {1} ms', 2, k.doneMs)].map(value => {
        const label = page.strings.find(s => s.value === value);
        assert(label && label.left >= 48 && label.right <= 768, value);
        return label;
    });
    labels.forEach((a, i) => labels.slice(i + 1).forEach(b => {
        assert(a.right + 4 <= b.left || b.right + 4 <= a.left || a.y + 4 <= b.top || b.y + 4 <= a.top, a.value + ' / ' + b.value);
    }));
}

// A full ten-speed history still leaves the note below the data rows.
const curves = {};
for (let g = 1; g <= 10; g++) curves[g] = [[1050, 0.1], [8000, 1.5]];
const pull = draw('pull', { curves, ratios: {} }).strings.filter(s => s.left >= 1140);
const foot = pull.find(s => s.y === 470);
const lastGear = pull.find(s => s.value === '10');
assert(lastGear && foot && lastGear.y + 4 < foot.top, 'tenth gear overlaps the note');
console.log('Russian Redline chart geometry passed for cold, warm, coincident events and ten gears');

// Exercise the largest animation frame deterministically. The tab preview can land
// at any age; the Russian shift grade must stay inside the HUD, off the next tile.
const hud = require(path.join(stage, 'hud-draw'));
for (const scale of [1, 2]) {
    for (const age of [0, 75, 150, 1200, 1400]) {
        const r = new Recorder(hud.RW * scale, hud.RH * scale);
        const cv = hud.scaled(r, scale, 0, 0);
        const seen = [];
        r.text = (key, x, y, size, colour, options) => {
            const width = r.textWidth(key, size, options);
            assert(x - width / 2 >= 0 && x + width / 2 <= hud.RW * scale,
                'shift grade extends past the preview at age ' + age + ' and scale ' + scale);
            seen.push(t(key));
        };
        hud.drawReadoutsBox(cv, { opts: { style: 'standard' }, chip: { verdict: 'SPOT ON', age, burst: true } });
        assert.deepStrictEqual(seen, ['ТОЧНОЕ ПЕРЕКЛЮЧЕНИЕ']);
    }
}
console.log('RU HUD grade fits at both scales, including peak size.');
