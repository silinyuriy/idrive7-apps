/* SPDX-License-Identifier: GPL-3.0-or-later */
'use strict';
// Capture the real HUD layout and bitmap font. The map rectangles follow
// the pinned native map_quad/MapFeed::quad functions; their pixels are a
// synthetic diagnostic grid, not a photograph or a Yandex Maps capture.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const src = path.resolve(__dirname, '../overlays/hud-eta/files/src');
const { sceneFor, layoutFor, formatLines, videoGeometry, overlaps } = require(path.join(src, 'hud_eta_runtime.js'));
const { createFont } = require(path.join(src, 'hud_eta_font.js'));
const out = process.argv[2];
if (!out) throw Error('Usage: node capture_hud_preview.js OUTPUT_DIRECTORY');
fs.mkdirSync(out, { recursive: true });
const font = createFont();
const normal = { arrival: '18:42', duration: '12 мин', distance: '8,4 км' };
const long = { arrival: '09:05', duration: '16 ч 50 мин', distance: '1 234,5 км' };
const turn = { label: 'Направо', distance: '350 м' };
const large = { w: 800, h: 480 }, small = { w: 480, h: 240 };
// Both defaults are verified by the native map_geometry.cpp in test_native.py.
const map800 = { x: 173, y: 140, w: 453, h: 200 };
const map480 = { x: 0, y: 14, w: 480, h: 212 };
// Explicit custom settings, never automatically applied to the vehicle:
// 50% of480 =240 wide, height round(240*480/1088)=106, offset y=-47/+47.
const smallUp = { x: 120, y: 20, w: 240, h: 106 };
const smallDown = { x: 120, y: 114, w: 240, h: 106 };
function geometry(size, shown, pending, known) {
    pending = pending || shown;
    return videoGeometry('layer 4 video of waze-on-cluster-hud on hud, content z 0: shown\nvideo_geometry ' +
        JSON.stringify({ v: 1, id: 4, app: 'waze-on-cluster-hud', target: 'hud', state: 'shown',
            known: known === false ? 0 : 1, px: pending.x, py: pending.y, pw: pending.w, ph: pending.h, pv: 1,
            sx: shown.x, sy: shown.y, sw: shown.w, sh: shown.h, sv: 1 }), size);
}
const cases = [];
function add(id, title, size, place, shown, data, navigation, extra) {
    const e = extra || {}, g = geometry(size, shown, e.pending, e.known);
    const offsets = e.offsets || { x: 0, y: 0 };
    const lines = formatLines(data, navigation);
    const layers = sceneFor(size, place, data, offsets, g, navigation).filter((l) => l.visible);
    const box = layoutFor(size, place, offsets, g, lines);
    const hiddenReason = layers.length ? null : !lines.some(Boolean) ? 'Нет данных маршрута' :
        !g.known ? 'Геометрия карты недоступна' : !box ? 'Нет свободного места вне карты' : 'Текст не помещается при читаемом размере';
    const videos = [Object.assign({ role: 'shown', synthetic: true }, shown)];
    if (e.pending) videos.push(Object.assign({ role: 'pending', synthetic: true }, e.pending));
    if (layers.some((l) => videos.some((v) => overlaps(l, v)))) throw Error('Runtime overlap in ' + id);
    cases.push({ id, title, size, place, scenario: id, layers, videos, box, hiddenReason,
        syntheticMap: true, geometryKnown: g.known, customMap: !!e.customMap,
        mapSettings: e.mapSettings || null, priorOverlapPx: e.priorOverlapPx || null });
}
add('800x480-under-normal', 'Манёвр и ETA вне стандартной карты', large, 'under', map800, normal, turn,
    { priorOverlapPx: 22 });
add('800x480-over-normal', 'Верхнее положение вне карты', large, 'over', map800, normal, turn);
add('800x480-under-eta-only', 'ETA без данных о манёвре', large, 'under', map800, normal, null);
add('800x480-under-maneuver-only', 'Манёвр без ETA', large, 'under', map800, null, turn);
add('800x480-under-long', 'Длинные показания и полный манёвр', large, 'under', map800, long,
    { label: 'Перестройтесь вправо', distance: '1 234,5 км' });
add('800x480-under-remaining-only', 'Без времени прибытия: манёвр и остаток', large, 'under', map800,
    { arrival: null, duration: '< 1 мин', distance: '350 м' }, turn);
add('800x480-under-empty', 'Нет данных: подсказки скрыты', large, 'under', map800, null, null);
add('800x480-map-moved', 'Карта вручную сдвинута вниз: подсказки найдены выше', large, 'under',
    { x: 173, y: 220, w: 453, h: 200 }, normal, turn, { customMap: true, mapSettings: { offsetY: 80 } });
add('800x480-map-moving', 'Сдвиг ещё не завершён: защищены оба прямоугольника', large, 'under', map800, normal, turn,
    { pending: { x: 173, y: 220, w: 453, h: 200 }, customMap: true });
add('800x480-unsafe-offset', 'Ручной сдвиг подсказок в карту: подсказки скрыты', large, 'under', map800, normal, turn,
    { offsets: { x: 0, y: -30 } });
add('800x480-unknown-geometry', 'Геометрия неизвестна: подсказки скрыты', large, 'under', map800, normal, turn,
    { known: false });
add('480x240-under-default-hidden', 'Стандартная карта 480 × 240: места для подсказок нет', small, 'under', map480, normal, turn);
add('480x240-over-default-hidden', 'Даже сверху стандартная карта не оставляет места', small, 'over', map480, normal, null);
add('480x240-under-custom', 'Карта 50%, сдвиг вверх: манёвр и ETA помещаются', small, 'under', smallUp, normal, turn,
    { customMap: true, mapSettings: { widthPercent: 50, offsetY: -47 } });
add('480x240-over-custom', 'Карта 50%, сдвиг вниз: свободная область сверху', small, 'over', smallDown, normal, turn,
    { customMap: true, mapSettings: { widthPercent: 50, offsetY: 47 } });
add('480x240-under-custom-long', 'Длинный манёвр при уменьшенной карте', small, 'under', smallUp, long,
    { label: 'Перестройтесь вправо', distance: '1 234,5 км' },
    { customMap: true, mapSettings: { widthPercent: 50, offsetY: -47 } });

const sources = {};
['hud_eta_runtime.js', 'hud_eta_font.js', 'hud_eta_route.js', 'hud_nav_route.js', 'cluster_render_client.js',
    'cluster_render_text.js', 'vendor/redline_nav.js'].forEach((name) => {
    sources[name] = crypto.createHash('sha256').update(fs.readFileSync(path.join(src, name))).digest('hex');
});
fs.writeFileSync(path.join(out, 'atlas.r8'), font.pixels);
fs.writeFileSync(path.join(out, 'capture.json'), JSON.stringify({
    app: 'robertn_waze_cluster', demo: true, sourceSHA256: sources,
    videoEvidence: 'Native map_quad1088x480 source geometry; synthetic diagnostic pixels. No vehicle verification.',
    atlas: 'atlas.r8', font: Object.assign({ w: font.w, h: font.h }, font.options()), cases
}, null, 2) + '\n');
console.log('Captured ' + cases.length + ' combined HUD scenes from actual runtime layout');
