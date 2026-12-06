/* SPDX-License-Identifier: GPL-3.0-or-later */
'use strict';
// Capture the real ETA layout and bitmap font. Synthetic navigation values
// are explicit fixtures; no vehicle, coordinates or phone data are used.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const src = path.resolve(__dirname, '../overlays/hud-eta/files/src');
const { sceneFor } = require(path.join(src, 'hud_eta_runtime.js'));
const { createFont } = require(path.join(src, 'hud_eta_font.js'));
const out = process.argv[2];
if (!out) throw Error('Usage: node capture_hud_preview.js OUTPUT_DIRECTORY');
fs.mkdirSync(out, { recursive: true });
const font = createFont();
const values = {
    normal: { arrival: '18:42', duration: '12 мин', distance: '8,4 км' },
    long: { arrival: '09:05', duration: '16 ч 50 мин', distance: '1 234,5 км' },
    'remaining-only': { arrival: null, duration: '< 1 мин', distance: '350 м' },
    'distance-only': { arrival: null, duration: null, distance: '8,4 км' },
    empty: null
};
const titles = {
    normal: 'Прибытие, время и расстояние', long: 'Длинные показания',
    'remaining-only': 'Навигатор не передал время прибытия',
    'distance-only': 'Доступно только расстояние',
    empty: 'Нет доступных показаний — строка скрыта'
};
const cases = [];
[{ w: 800, h: 480 }, { w: 480, h: 240 }].forEach((size) => {
    ['normal', 'long', 'remaining-only', 'distance-only', 'empty'].forEach((scenario) => {
        const layers = sceneFor(size, 'under', values[scenario]).filter((l) => l.visible);
        cases.push({ id: size.w + 'x' + size.h + '-under-' + scenario,
            title: titles[scenario], size, place: 'under', scenario, layers });
    });
    cases.push({ id: size.w + 'x' + size.h + '-over-normal', title: 'Верхнее положение ETA',
        size, place: 'over', scenario: 'normal', layers: sceneFor(size, 'over', values.normal).filter((l) => l.visible) });
});
const sources = {};
['hud_eta_runtime.js', 'hud_eta_font.js', 'hud_eta_route.js', 'cluster_render_client.js', 'cluster_render_text.js'].forEach((name) => {
    sources[name] = crypto.createHash('sha256').update(fs.readFileSync(path.join(src, name))).digest('hex');
});
fs.writeFileSync(path.join(out, 'atlas.r8'), font.pixels);
fs.writeFileSync(path.join(out, 'capture.json'), JSON.stringify({
    app: 'robertn_waze_cluster', demo: true, sourceSHA256: sources,
    atlas: 'atlas.r8', font: Object.assign({ w: font.w, h: font.h }, font.options()),
    cases
}, null, 2) + '\n');
console.log('Captured ' + cases.length + ' HUD scenes from actual runtime layout');
