// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The HUD app's own screen: pure drawing from the state, so the head unit and the screenshots draw the same.
 *
 *   draw(cv, f, st, t, act)
 *     f:   the HUD frame now (hud-draw.js), the demo's or the car's
 *     st:  { page: 'main' | 'help' | 'settings', tab, topic, settings, status, statusColor, demo, report }
 *     act: { tab(i), help(), settings(), back(), topic(i), set(key, v), nudge(key, d), demoOff() }
 *
 * HUD: the glass as the driver sees it (left), the layouts as picture tiles and what goes on the glass (right).
 * Position: the same glass with the picture's frame, and its size and place.
 */
function ui() { try { return require('./garage_ui'); } catch (e) { return require('../../lib/ui'); } }
const UI = ui();
const REC = (function () { try { return require('./kit/record'); } catch (e) { return require('../../kit/runtime/record'); } })();
const { Canvas } = (function () { try { return require('./kit/canvas'); } catch (e) { return require('../../kit/runtime/canvas'); } })();
const H = require('./hud-draw');
const PV = require('./preview');
const ART = require('./art');
const UNITS = (function () { try { return require('./garage_units'); } catch (e) { return require('../../lib/units'); } })();
const C = UI.C, T = UI.CONTENT_TOP, L = UI.MARGIN, R = UI.W - UI.MARGIN;
// the shared control face of the OS X pass (lib/ui.js: buttons, pickers, inset fields)
const ctlFace = UI.ctlFace;
const lit = { literal: true };
const TITLE = 'HUD RU';
const TABS = ['HUD', 'Position'];

const LAYOUTS = [['drive', 'Drive', 'Your values'], ['track', 'Track', 'Shift lights'], ['turn', 'Turn', 'Next turn'], ['minimal', 'Minimal', 'Gear, speed'], ['map', 'Map', 'Roads']];
// no rev settings (owner 2026-12-02 01:54): the redline, the scale and the shift point come from the engine found
const APP_ROWS = [
    // the one Units choice of every Garage app (lib/units.js, T52)
    UNITS.ROW,
    { key: 'speedAs', label: 'Speed', hint: 'The dashboard reads a little above the true speed', type: 'choice', default: 'true', options: [['true', 'True speed'], ['dash', 'As the dashboard']] },
    // the road's limit from an OpenStreetMap map pack in the car (limit.js, T303): off until turned on, no cameras
    { key: 'clusterLook', label: 'Instrument cluster', hint: 'Our own dials, or six values between BMW\'s. BMW\'s gear, lamps and messages stay', type: 'choice', default: 'off', options: [['off', 'BMW\'s own'], ['theme', 'Our dials'], ['tiles', 'Six values']] },
    { key: 'clusterWhen', label: 'Cluster picture in', hint: 'Comfort and Eco Pro give BMW\'s cluster back', type: 'choice', default: 'sport', options: [['sport', 'Sport only'], ['always', 'Every mode']] },
    // the M cars' yellow band on the revs once the engine is warm (I451): from the shift point, or this far before it
    { key: 'shiftBand', label: 'Yellow band', hint: 'Warm engine: the revs from here to the red zone in yellow', type: 'choice', default: 0, options: [['off', 'Off'], [0, 'At the shift point'], [500, '500 rpm before'], [1000, '1000 rpm before'], [1500, '1500 rpm before']] },
    // the Map layout only while a route runs (I458): Minimal on the glass otherwise
    { key: 'mapWhen', label: 'Map layout shows', hint: 'With a route: the gear and the speed while no route runs', type: 'choice', default: 'always', options: [['always', 'Always'], ['route', 'With a route']] },
    { key: 'speedLimit', label: 'Speed limit', hint: 'From an OpenStreetMap map in the car. No cameras', type: 'bool', default: false },
    { key: 'limitOver', label: 'Limit in red over', hint: 'How far over the limit the sign turns red', type: 'choice', default: 10, options: [[5, '5 km/h'], [10, '10 km/h'], [15, '15 km/h'], [20, '20 km/h']] },
];
const DEFAULTS = { hudOn: 'off', hudLayout: 'drive', navTurn: true, hudSize: 100, hudX: 0, hudY: 0 };
UI.DISPLAY_SETTINGS.concat(APP_ROWS).forEach((r) => { DEFAULTS[r.key] = r.default; });

const INFO = {
    glass: { label: 'On the glass', title: 'What the HUD shows', draw: ART.glassArt,
        text: 'The HUD as you see it through the windscreen: everything is light and black is clear glass.\n\n' +
            'Calls, messages and the lists you open with the steering wheel come first: the app steps aside and comes back a moment after.\n\n' +
            'After a start it comes about half a minute after the car\'s display. How to use says more.' },
    layout: { label: 'Layout', title: 'Five ways to use the glass', draw: ART.layoutArt,
        text: 'Drive: the gear, up to four values and the revs with your shift point.\n\n' +
            'Track: twelve shift lights, the gear, the lap time and the delta to your best.\n\n' +
            'Turn: the next turn with its distance and street, while a route runs.\n\nMinimal: the gear and the speed.\n\nMap: the roads round you from OpenStreetMap, the speed, the limit sign and the next turn.' },
    position: { label: 'Position', title: 'Where it sits on the glass', draw: ART.positionArt,
        text: 'Every HUD shows a slightly different part of its picture, and every driver sits a little differently. Move the picture and change its size until all of it is in view and it does not cover BMW\'s own speed and limit sign.' },
};
const TOPICS = [
    { title: 'Put it on the glass', draw: ART.showArt, note: 'New, seen on one car so far: start with Test.',
        text: 'On the HUD page, Show on the HUD: Off shows the picture in the app only. Test puts a frame on the glass, so you can set its place. On puts your picture there. Test ends by itself once the car drives, and the HUD goes to On.\n\nEverything is light: black is clear glass, and the picture fades out towards the edge of the HUD\'s window.' },
    { title: 'Drive', draw: ART.driveArt,
        text: 'The gear big in the middle, up to four values beside it and the revs as a bar: a yellow mark at your shift point, the red zone always shown.\n\nWhile the oil is cold the red zone starts lower and climbs as it warms.\n\nThe gear is the car\'s own. A manual that does not send it gets it from the revs and the speed, in mint.' },
    { title: 'Track', draw: ART.trackArt, note: 'Only on a closed track, never on the road.',
        text: 'Twelve shift lights count you into the shift and all flash at it. Beside them the gear, the lap time and how far you are ahead of or behind your best.' },
    { title: 'Turn', draw: ART.turnArt,
        text: 'While a route runs (BMW\'s navigation, Android Auto or CarPlay): the next turn, its distance and its street. The arrival time shows on the turn card when the phone\'s time and the car\'s clock agree.\n\nThe switch The next turn while a route runs, on the HUD page, turns it on and off.' },
    { title: 'Minimal', draw: ART.minimalArt, text: 'The gear and the speed, with the revs as a fine scale under them. For when less is more.' },
    { title: 'Map', draw: ART.mapArt, note: 'New: not tried on a car yet.',
        text: 'Our own map on the glass: the roads round you, the way you drive always up, the road you are on in light blue. On the right the speed, the limit sign when Speed limit is on, and the next turn while a route runs.\n\nMap layout shows, in Settings: Always, or With a route, which keeps the glass to the gear and the speed while no route runs.\n\nThe roads come from the same OpenStreetMap map the speed limit reads; the app fetches your region once when you drive there with the internet on. CarPlay and Android Auto keep their own map: a phone\'s picture never reaches an app.' },
    { title: 'Calls come first', draw: ART.glassArt,
        text: 'Calls, messages and the lists you open with the steering wheel (the media source, playlists, recent calls) come first: our picture steps aside and comes back a moment after. While a call rings it stays off until 2 seconds after the ringing stops; during the call it is back.\n\nWhile The next turn is on, our picture stays during a route; off, the car\'s or the phone\'s own turn card has the HUD.\n\niDrive 8 picks by itself what it shows. If it does not bring our picture back, the app offers it again after 8 seconds, then less and less often.' },
    { title: 'Where it sits', draw: ART.positionArt,
        text: 'Every HUD shows a slightly different part of its picture, and every driver sits a little differently.\n\nSet Show on the HUD to Test, open Position, and move the picture and change its size until all of it is in view and BMW\'s own speed and limit sign stay free. Back to the middle starts again.\n\niDrive 8 gives apps only one part of the HUD, over its own speed, not the whole width. The picture fills that part.' },
    { title: 'After the car starts', draw: ART.startArt,
        text: 'The picture comes about half a minute after the car\'s display is up. It goes as soon as the car switches off, and none comes while the car is starting or switching off.\n\nIf that display drops out twice just after something was put on the HUD, Cluster renderer turns the HUD off to protect the car, until it is updated in the Store. The line under the picture then says so.' },
    { title: 'Speed limit', draw: ART.limitArt, note: 'Off until you turn it on. No speed cameras.',
        text: 'With Speed limit on in Settings, a round sign shows the limit of the road you are on, from an OpenStreetMap map stored in the car. Your position stays in memory and is never logged.\n\nThe map of your region is fetched once, the first time you drive there with the internet on (a phone by USB or its hotspot, through the MGU Store). Only the map is asked for; nothing about the car is sent. The HUD page says how it goes.\n\n' +
            'A red ring is a limit someone mapped. A grey ring is the country\'s usual limit for that kind of road, because nobody mapped one, or a limit that changes with the time or the weather. The number turns red when you are over it by the margin you set (Limit in red over).\n\n' +
            'Map limits can be wrong or out of date. The signs on the road always come first.\n\nMap data (c) OpenStreetMap contributors, ODbL.' },
    { title: 'Instrument cluster', draw: ART.clusterArt, note: 'Off until you turn it on. Not tried on a car yet.',
        text: 'Instrument cluster in Settings puts our own picture on the cluster: our dials (Our dials), or six values between BMW\'s dials with the tyre pressures under them (Six values). Cluster picture in says when: in Sport only, or in every mode.\n\n' +
            'BMW\'s warning lamps, its gear and its Check Control messages always stay in sight: they are left free, and a renderer that cannot leave them free gets no picture from us. Nothing is drawn small.\n\n' +
            'While the oil is cold, the revs above the safe limit glow amber and the limit moves up as the oil warms, as on the HUD.\n\n' +
            'The picture comes two minutes after the car\'s display is up, to protect the cluster. It needs Cluster renderer from the Store. With its usual settings the cluster and the HUD share one place, so the HUD picture may wait while ours is on the cluster.' },
    UI.DEMO_TOPIC,
];
const HELP_TOPICS = TOPICS.concat([UI.REPORT_TOPIC, UI.DATA_TOPIC]);

/** A layout's picture on a dark tile: the HUD picture as it is, black being the glass. */
const TILE_ID = { drive: 0x6b0d0011, track: 0x6b0d0012, turn: 0x6b0d0013, minimal: 0x6b0d0014, map: 0x6b0d0015 };
const tileKey = {};
function layoutTile(cv, x, y, w, h, id, name, on, f, onPress) {
    const key = JSON.stringify(f);
    if (tileKey[id] !== key) {
        const c = new Canvas(H.IW, H.IH);
        H.draw(c, Object.assign({}, f, { layout: id }));
        REC.setImage(TILE_ID[id], H.IW, H.IH, c.d);
        tileKey[id] = key;
    }
    // the tile a control face (it is a choice), the picture on its own dark glass (black is the glass)
    // in the OS X look the same glass tile as every other tile of the app (UI.osxFace), else a control face
    if (!(UI.osxFace && UI.osxFace(cv, x, y, w, h, on))) ctlFace(cv, x, y, w, h, 'ctl');
    const ih = Math.round((w - 16) * H.IH / H.IW);
    cv.roundRect(x + 8, y + 8, w - 16, ih, 6, [3, 10, 24, 235]);
    if (cv.image) cv.image(TILE_ID[id], x + 8, y + 8, w - 16, ih);
    if (on) cv.strokeRoundRect(x, y, w, h, 8, 2, C.accent);
    // The short title fits even at the minimum font size enforced by Garage.
    UI.fitText(cv, name, x + w / 2, y + ih + 33, 17, on ? C.accent : C.text,
        { font: 'bold', align: 'center', literal: true }, w - 8);
    if (cv.target) cv.target(x, y, w, h, onPress, 'hudlay|' + id, 10);
}

/** Where the picture sits in the preview (0..1), from the size and position settings. */
function placeOf(s) {
    return { cx: 0.5 + (Number(s.hudX) || 0) / 600, cy: 0.62 + (Number(s.hudY) || 0) / 500, s: 0.62 * (Number(s.hudSize) || 100) / 100 };
}

/** The line under the glass: what the HUD says now (glass.js says(): cluster-render's target state), as [text, colour]. */
function glassLine(glass, s) {
    const g = String(glass || 'off');
    // F214: something other than BMW's own content holds the HUD (another app's picture, or its panel on the shared
    // scene): named as the renderer names it, so the driver knows which one to turn off
    const holder = (/ behind (\S+)/.exec(g) || [])[1];
    const other = holder && holder !== 'stock' && holder !== 'p96_hud' && !/^shown/.test(g);
    return s.hudOn === 'off' ? ['Off: shown here only', C.dim]
        : g === 'blocked' ? ['The renderer turned the HUD off. Update Cluster renderer in the Store', C.red]
        : g === 'wait' ? ['Waiting for the car\'s display to be ready', C.amber]
        : g === 'held: switching off' ? ['Off while the car switches off', C.dim]
        : g === 'held: starting' ? ['Waiting for the car to be ready to drive', C.amber]
        : g === 'held: call' ? ['Giving way to a ringing call', C.amber]
        : g === 'held: errors' ? ['Stopped after repeated errors: turn Show on the HUD off and on', C.red]
        // F381: the cluster's display service gone; only a sleeping car brings it back (F369: no HUD place for apps)
        : g === 'dcsm' ? ['The cluster\'s display service stopped. It comes back after the car is off and locked a few minutes', C.amber]
        : g === 'noslot' ? ['This car\'s cluster gives apps no place on the HUD (seen on a Z4 and on F-series cars)', C.amber]
        : /^refused: /.test(g) ? ['Cluster renderer will not draw: ' + g.slice(9), C.red]
        : /^shown/.test(g) ? [s.hudOn === 'test' ? 'Test pattern on the HUD' : 'On the HUD now', C.green]
        : other ? ['The HUD is held by ' + holder + ': ours comes back when it lets go', C.amber]
        : /yield|^parked/.test(g) ? ['Giving way to the car\'s own HUD content', C.amber]
        : g === 'off' ? ['Waiting for cluster-render (Store: Cluster renderer)', C.amber]
        : ['HUD: ' + g, C.amber];
}

function pageHud(cv, f, st, act) {
    const s = st.settings, lw = UI.pw(760), hh = UI.hh();
    UI.card(cv, L, T, lw, hh, 'On the glass', { info: INFO.glass });
    // Map attribution belongs under the preview. Keep the two status lines, map
    // and navigation warning apart even on the shortest display.
    const cluster = s.clusterLook === 'theme' || s.clusterLook === 'tiles';
    const map = s.speedLimit === true && st.mapLine ? UI.wrap(cv, st.mapLine[0], 13, lw - 40).slice(0, 3) : [];
    const notes = map.length * 19 + (cluster ? 20 : 0);
    PV.draw(cv, L + 20, T + 56, lw - 40, hh - 106 - notes, Object.assign({}, f, { layout: s.hudOn === 'test' ? f.layout : s.hudLayout }), placeOf(s));
    map.forEach((line, i) => cv.text(line, L + 20, T + hh - 20 - notes + i * 19, 13,
        st.mapLine[1] === 'warn' ? C.amber : C.dim, lit));
    const on = glassLine(st.glass, s);
    UI.fitText(cv, on[0], L + 20, T + hh - 20, 14, on[1], lit, lw - 40);
    // what the cluster says now (panel.js), while Instrument cluster is on
    if (cluster) {
        const p = String(st.panel || 'off');
        const cl = p === 'nocut' ? ['Cluster: this renderer cannot keep BMW\'s gear and messages free, so nothing is shown. Update Cluster renderer', C.amber]
            : p === 'blocked' ? ['Cluster: the renderer turned pictures off. Update Cluster renderer in the Store', C.red]
            : p === 'wait' ? ['Cluster: waiting for the car\'s display (two minutes after it is up)', C.amber]
            : /^shown/.test(p) ? ['Cluster: our picture is on', C.green]
            : p === 'off' ? ['Cluster: ' + (s.clusterWhen === 'always' ? 'waiting for the car' : 'shown in Sport'), C.dim]
            : ['Cluster: ' + p, C.amber];
        UI.fitText(cv, cl[0], L + 20, T + hh - 40, 14, cl[1], lit, lw - 40);
    }
    const x = L + lw + 14, w = R - x;
    UI.card(cv, x, T, w, hh, 'Layout', { info: INFO.layout });
    const n = LAYOUTS.length, tw = (w - 40 - 12 * (n - 1)) / n, th = Math.round((tw - 16) * H.IH / H.IW) + 46;
    // the tiles show one still example (st.tileFrame) where the app gives one: drawn once, not every frame (D36)
    LAYOUTS.forEach((l, i) => layoutTile(cv, x + 20 + i * (tw + 12), T + 52, tw, th, l[0], l[1], s.hudLayout === l[0], st.tileFrame || f, () => act.set('hudLayout', l[0])));
    // Give the selected layout the full row. Russian captions used to wrap outside the five tiles.
    const selected = LAYOUTS.find(l => l[0] === s.hudLayout) || LAYOUTS[0];
    UI.fitText(cv, selected[2], x + 20, T + 52 + th + 25, 14, C.sub || C.dim, lit, w - 40);
    const tight = st.navMute && hh < 340;
    let ry = T + 52 + th + (tight ? 61 : 68);
    cv.text('Show on the HUD', x + 20, ry + 6, 16, C.dim, lit);
    UI.segmented(cv, x + w - 20, ry, [['off', 'Off'], ['on', 'On'], ['test', 'Test']], s.hudOn, (v) => act.set('hudOn', v), 'hudon');
    ry += tight ? 48 : 56;
    cv.text('The next turn while a route runs', x + 20, ry + 6, 16, C.dim, lit);
    UI.toggle(cv, x + w - 20, ry, s.navTurn !== false, (v) => act.set('navTurn', v), 'hudnav');
    // I392: the two car settings that leave the turn empty; no app named, as Waze's beta now gives CarPlay its turns
    if (st.navMute) UI.wrap(cv, 'No arrow: the phone guides but the car gets no turns. In iDrive, keep BMW\'s turn instructions on and the cluster\'s centre area on something other than Off or Assisted Driving View.', 14, w - 40).forEach((ln, i) => cv.text(ln, x + 20, ry + 31 + i * 19, 14, C.amber, lit));
}

function pagePosition(cv, f, st, act) {
    const s = st.settings, lw = UI.pw(760), hh = UI.hh();
    UI.card(cv, L, T, lw, hh, 'On the glass', { info: INFO.position });
    const bx = L + 20, by = T + 56, bw = lw - 40, bh = hh - 106, p = placeOf(s);
    PV.draw(cv, bx, by, bw, bh, Object.assign({}, f, { layout: s.hudLayout }), p);
    // the picture's frame, so its edge shows while it is moved
    const fw = bw * p.s, fh = fw * H.IH / H.IW;
    cv.strokeRoundRect(bx + bw * p.cx - fw / 2, by + bh * p.cy - fh / 2, fw, fh, 8, 1.5, UI.withAlpha(C.accent, 0.7));
    const x = L + lw + 14, w = R - x;
    UI.card(cv, x, T, w, hh, 'Position', { info: INFO.position });
    // OS X sliders (UI rework 2026-12-11): the explanation under the title, a slider per value, the reset as a text action
    const small = st.scene && st.scene.w < 480, ix = x + 24, iw = w - 48;
    UI.explain(cv, ix, T + 66, iw, small ? 'iDrive 8 gives apps one part of the HUD, over its speed: the picture moves inside it.' : 'Set Show on the HUD to Test to see the frame on the glass while you move it.');
    const LIM = { hudSize: [60, 140], hudX: [-200, 200], hudY: [-160, 160] };
    const rows = [['hudSize', 'Size', '%', 10], ['hudX', 'Left and right', 'px', 20], ['hudY', 'Up and down', 'px', 20]];
    rows.forEach((r, i) => {
        const v = Number(s[r[0]]) || 0, l = LIM[r[0]];
        UI.sliderRow(cv, ix, T + 112 + i * Math.min(60, Math.floor((hh - 112 - 52) / 3)), iw, { name: r[1], text: (r[0] !== 'hudSize' && v > 0 ? '+' : '') + v + ' ' + r[2], part: (v - l[0]) / (l[1] - l[0]),
            from: r[0] === 'hudSize' ? 0 : 0.5, key: 'hud' + r[0], onMinus: () => act.nudge(r[0], -r[3]), onPlus: () => act.nudge(r[0], r[3]) });
    });
    UI.textAction(cv, ix, T + hh - 24, 'reset', 'Back to the middle', act.recentre, 'hudcentre');
}

function head(cv, st, act) {
    UI.background(cv);
    UI.tabs(cv, TABS, st.tab, { onSelect: act.tab });
    UI.title(cv, TITLE, null, null, { clock: false });
    UI.header(cv, { status: st.status, statusColor: st.statusColor, demo: !!st.demo, onDemo: act.demoOff, onHelp: act.help, onSettings: act.settings });
}

/**
 * The frame in the shared Units choice (lib/units.js, T52): the speed and the readouts in °C, bar and km/h converted
 * for the screen and the glass; the frame itself stays metric. u: of() or the setting's value. The turn's distance is
 * the car's own text in the car's own unit and stays as it is.
 */
function shown(f, u) {
    if (!f) return f;
    const U = u && u.temp ? u : UNITS.of(u);
    if (U.value === 'metric') return f;
    const num = (x) => (x === null || x === undefined || x === '' ? null : Number(x));
    const conv = (r) => {
        const v = num(r.value);
        if (v === null || !isFinite(v)) return r;
        if (r.unit === '°C') return Object.assign({}, r, { value: String(Math.round(U.temp(v))), unit: U.tempU });
        if (r.unit === 'bar') return Object.assign({}, r, { value: U.press(v).toFixed(U.pressD === 1 ? 1 : 2), unit: U.pressU });
        if (r.unit === 'km/h') return Object.assign({}, r, { value: String(Math.round(U.speed(v))), unit: U.speedU });
        return r;
    };
    const out = Object.assign({}, f, { readouts: (f.readouts || []).map(conv) });
    // the sign in the driver's unit, to the nearest 5 (a limit of 50 km/h reads 30 mph); 255 is no limit and stays
    if (f.limit && f.limit.limit !== 255) out.limit = Object.assign({}, f.limit, { limit: Math.round(U.speed(f.limit.limit) / 5) * 5 });
    if (typeof f.speed === 'number' && isFinite(f.speed) && !f.speedUnit) { out.speed = U.speed(f.speed); out.speedUnit = U.speedU; }
    return out;
}

const PAGES = [pageHud, pagePosition];
function draw(cv, f, st, t, act) {
    const u = UNITS.of((st.settings || {}).units);
    f = shown(f, u);
    if (st.tileFrame) st = Object.assign({}, st, { tileFrame: shown(st.tileFrame, u) });
    if (st.page === 'help') {
        UI.howToUse(cv, HELP_TOPICS, st.topic || 0, t, { title: TITLE, onSelect: act.topic, onBack: act.back, onSettings: act.settings });
    } else if (st.page === 'settings' && st.report && st.report.active()) {
        UI.reportPage(cv, st.report, t, { title: TITLE, onHelp: () => { st.report.close(); act.help(); } });
    } else if (st.page === 'settings') {
        UI.settingsPage(cv, APP_ROWS, st.settings, act.set, { title: TITLE, appLabel: 'HUD RU', onBack: act.back, onHelp: act.help,
            onReport: st.report ? () => st.report.open() : null, onLog: st.report ? () => st.report.openLog() : null });
    } else {
        head(cv, st, act);
        PAGES[st.tab || 0](cv, f, st, act);
    }
    UI.overlay(cv, t);
}

module.exports = { draw, shown, glassLine, TABS, TOPICS, APP_ROWS, INFO, DEFAULTS, LAYOUTS, TITLE, placeOf };
