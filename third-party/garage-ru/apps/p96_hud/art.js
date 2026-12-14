// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The HUD's own explanations (info popups and How to use): the real picture on the glass (preview.js) with the demo
 * drive in it, ten pictures a second. Each is draw(cv, x, y, w, h, t), t in seconds.
 */
function ui() { try { return require('./garage_ui'); } catch (e) { return require('../../lib/ui'); } }
const UI = ui(), C = UI.C;
const H = require('./hud-draw');
const PV = require('./preview');
const demo = require('./demo');
const ease = (u) => { u = Math.max(0, Math.min(1, u)); return u * u * (3 - 2 * u); };
const say = (cv, s, x, y, c) => cv.text(s, x, y, 17, c || C.soft, { font: 'bold', align: 'center', literal: true });
const frame = (t, layout) => Object.assign(demo.frameAt(Math.floor(t * 10) * 100), { layout: layout });
/** The glass in the box, 16 to 9, and where it is: { x, y, w, h }. */
function glass(x, y, w, h) { const gw = Math.min(w, (h - 60) * 1.5), gh = gw / 1.5; return { x: x + (w - gw) / 2, y: y + Math.max(0, (h - 50 - gh) / 2), w: gw, h: gh }; }
const PLACE = { cx: 0.5, cy: 0.56, s: 0.8 }, NONE = { cx: 0.5, cy: 0.56, s: 0 };

/** Our picture while driving; a call comes, it steps aside, and is back after it. */
function glassArt(cv, x, y, w, h, t) {
    const p = t % 9, call = p > 4.5 && p < 7.2, g = glass(x, y, w, h);
    PV.draw(cv, g.x, g.y, g.w, g.h, call ? { layout: 'minimal' } : frame(t, 'drive'), call ? NONE : PLACE);
    if (call) {
        const k = ease((p - 4.5) * 3) * ease((7.2 - p) * 3), bw = Math.min(230, g.w * 0.6), bx = g.x + (g.w - bw) / 2, by = g.y + g.h * 0.46;
        cv.roundRect(bx, by, bw, 58, 12, [8, 18, 32, Math.round(190 * k)]);
        cv.circle(bx + 32, by + 29, 14, UI.withAlpha(C.green, k));
        cv.text('Incoming call', bx + 58, by + 36, 18, UI.withAlpha('#ffffff', k), { font: 'bold', literal: true });
    }
    say(cv, call ? 'a call comes first: our picture steps aside' : p >= 7.2 ? 'and it is back' : 'only light on the glass', x + w / 2, y + h - 14, call ? C.amber : C.soft);
}
/** The five layouts one after the other. */
const WAYS = [['drive', 'Drive', 'the gear, your values, the revs'], ['track', 'Track', 'shift lights, the lap and its delta'], ['turn', 'Turn', 'the next turn while a route runs'], ['minimal', 'Minimal', 'the gear and the speed'], ['map', 'Map', 'the roads round you, the speed, the turn']];
function layoutArt(cv, x, y, w, h, t) {
    const k = Math.floor(t / 4) % WAYS.length, g = glass(x, y + 44, w, h - 44), cw = (w - 12 * (WAYS.length - 1)) / WAYS.length;
    WAYS.forEach((q, i) => {
        cv.roundRect(x + i * (cw + 12), y + 4, cw, 36, 9, UI.withAlpha(i === k ? C.accent : C.text, i === k ? 0.2 : 0.07));
        cv.text(q[1], x + i * (cw + 12) + cw / 2, y + 28, 16, i === k ? C.accent : C.soft, { font: 'bold', align: 'center', literal: true });
    });
    PV.draw(cv, g.x, g.y, g.w, g.h, frame(t, WAYS[k][0]), PLACE);
    say(cv, WAYS[k][2], x + w / 2, y + h - 14);
}
/** Moved and made smaller step by step, as the buttons do, until all of it is in view. */
const STEPS = [[0.6, 0.38, 0.8, 'too high and too far right'], [0.55, 0.38, 0.8, 'left'], [0.5, 0.38, 0.8, 'left'], [0.5, 0.47, 0.8, 'down'], [0.5, 0.56, 0.8, 'down'], [0.5, 0.56, 0.72, 'smaller'], [0.5, 0.56, 0.72, 'all of it in view'], [0.5, 0.56, 0.72, 'all of it in view'], [0.5, 0.56, 0.72, 'all of it in view']];
function positionArt(cv, x, y, w, h, t) {
    const i = Math.floor(t / 1.1) % STEPS.length, s = STEPS[i], g = glass(x, y, w, h), done = i >= 6;
    PV.draw(cv, g.x, g.y, g.w, g.h, frame(t, 'drive'), { cx: s[0], cy: s[1], s: s[2] });
    const fw = g.w * s[2], fh = fw * H.IH / H.IW;
    cv.strokeRoundRect(g.x + g.w * s[0] - fw / 2, g.y + g.h * s[1] - fh / 2, fw, fh, 8, 2, UI.withAlpha(done ? C.green : C.amber, 0.9));
    say(cv, s[3], x + w / 2, y + h - 14, done ? C.green : C.amber);
}

/** One layout on its own. */
const layoutOf = (k) => function (cv, x, y, w, h, t) {
    const g = glass(x, y, w, h);
    PV.draw(cv, g.x, g.y, g.w, g.h, frame(t, WAYS[k][0]), PLACE);
    say(cv, WAYS[k][2], x + w / 2, y + h - 14);
};
/** The speed limit sign (limit.js): a mapped limit, over it by the margin, and the country's usual one in grey. */
const SIGNS = [[{ limit: 50, inferred: false, over: false }, 'the limit of the road you are on', C.soft], [{ limit: 50, inferred: false, over: true }, 'over it by your margin: the number turns red', C.amber],
    [{ limit: 90, inferred: true, over: false }, "nothing mapped: the country's usual limit, grey ring", C.soft]];
function limitArt(cv, x, y, w, h, t) {
    const k = Math.floor(t / 3) % SIGNS.length, g = glass(x, y, w, h);
    PV.draw(cv, g.x, g.y, g.w, g.h, Object.assign(frame(t, 'drive'), { limit: SIGNS[k][0] }), PLACE);
    say(cv, SIGNS[k][1], x + w / 2, y + h - 14, SIGNS[k][2]);
}
/** Off, Test, On: what is on the glass with each. */
function showArt(cv, x, y, w, h, t) {
    const k = Math.floor(t / 3) % 3, g = glass(x, y + 44, w, h - 44), cw = (w - 24) / 3;
    ['Off', 'Test', 'On'].forEach((s, i) => {
        cv.roundRect(x + i * (cw + 12), y + 4, cw, 36, 9, UI.withAlpha(i === k ? C.accent : C.text, i === k ? 0.2 : 0.07));
        cv.text(s, x + i * (cw + 12) + cw / 2, y + 28, 17, i === k ? C.accent : C.soft, { font: 'bold', align: 'center', literal: true });
    });
    PV.draw(cv, g.x, g.y, g.w, g.h, k === 2 ? frame(t, 'drive') : { layout: 'minimal' }, k === 2 ? PLACE : NONE);
    if (k === 1) {
        const fw = g.w * PLACE.s, fh = fw * H.IH / H.IW, fx = g.x + g.w * PLACE.cx - fw / 2, fy = g.y + g.h * PLACE.cy - fh / 2;
        cv.strokeRoundRect(fx, fy, fw, fh, 8, 2.5, C.green);
        cv.line(fx + fw / 2 - 14, fy + fh / 2, fx + fw / 2 + 14, fy + fh / 2, 2.5, C.green); cv.line(fx + fw / 2, fy + fh / 2 - 14, fx + fw / 2, fy + fh / 2 + 14, 2.5, C.green);
    }
    say(cv, ['shown in the app only', 'a frame on the glass, to set the place', 'your picture on the glass'][k], x + w / 2, y + h - 14);
}
/** The start: the car's display comes, half a minute later the picture. */
function startArt(cv, x, y, w, h, t) {
    const p = t % 9, sec = Math.min(30, Math.max(0, (p - 1) * 6)), on = sec >= 30, g = glass(x, y, w, h - 24), bw = Math.min(w - 40, 340), bx = x + (w - bw) / 2, by = y + h - 50;
    PV.draw(cv, g.x, g.y, g.w, g.h, on ? frame(t, 'drive') : { layout: 'minimal' }, on ? PLACE : NONE);
    cv.roundRect(bx, by, bw, 8, 4, C.track);
    if (sec > 0.5) cv.roundRect(bx, by, Math.max(8, bw * sec / 30), 8, 4, on ? C.green : C.accent);
    say(cv, on ? 'the picture is there' : p < 1 ? 'the car starts' : 'waiting for the car\'s display: ' + Math.round(sec) + ' s', x + w / 2, y + h - 14, on ? C.green : C.soft);
}

/** Our picture on the instrument cluster (panel-draw.js), drawn small: the dials, then the six values between BMW's. */
function clusterArt(cv, x, y, w, h, t) {
    const tiles = t % 10 >= 5, k = Math.min((w - 20) / 1920, (h - 40) / 720), ox = x + (w - 1920 * k) / 2, oy = y + Math.max(0, (h - 34 - 720 * k) / 2);
    const X = (v) => ox + v * k, Y = (v) => oy + v * k, ICE = '#e8f1ff', DIMC = '#7f93ae', GL = '#6ccbff', EM = '#ff9a3c';
    cv.roundRect(ox, oy, 1920 * k, 720 * k, 14 * k, '#000000');
    const p = (t % 5) / 5, sp = tiles ? 64 : 60 + Math.round(40 * p), rpm = tiles ? 2200 : 2000 + 2600 * p;
    // the speedometer: its sweep of light to the speed
    cv.arc(X(400), Y(380), 286 * k, 296 * k, -135, 135, '#1c2838');
    cv.arc(X(400), Y(380), 286 * k, 300 * k, -135, -135 + 270 * sp / 260, GL);
    cv.text(String(sp), X(400), Y(420), Math.max(14, 150 * k), ICE, { font: 'num', align: 'center', literal: true });
    // the revs as lamps round BMW's gear, amber past the cold limit
    for (let i = 0; i < 35; i++) {
        const v = i / 35 * 7000, a = -135 + 270 * i / 35, on = v < rpm;
        cv.arc(X(1536), Y(358), 278 * k, 296 * k, a, a + 5.5, on ? (v >= 4200 && !tiles ? EM : ICE) : v >= 6500 ? '#a8322b' : v >= 4200 && !tiles ? '#4a3420' : '#2a3648');
    }
    cv.text('D', X(1536), Y(410), Math.max(14, 150 * k), ICE, { font: 'num', align: 'center', literal: true });
    if (tiles) {
        for (let i = 0; i < 6; i++) { const tx = X(704 + (i % 3) * 174), ty = Y(132 + Math.floor(i / 3) * 138); cv.roundRect(tx, ty, 164 * k, 128 * k, 10 * k, i === 2 ? '#3a2814' : '#0b1420'); cv.roundRect(tx + 12 * k, ty + 90 * k, 120 * k, 8 * k, 3 * k, i === 2 ? EM : GL); }
    } else {
        [['Oil', EM, 0.35], ['Coolant', GL, 0.7]].forEach((q, i) => { const ry = Y(250 + i * 104); cv.roundRect(X(742), ry, 436 * k, 8 * k, 3 * k, '#16202e'); cv.roundRect(X(742), ry, 436 * k * q[2], 8 * k, 3 * k, q[1]); });
    }
    say(cv, tiles ? 'six values between BMW\'s dials' : 'our dials: amber over the safe revs while cold', x + w / 2, y + h - 14, DIMC);
}

module.exports = { clusterArt, limitArt, glassArt, layoutArt, positionArt, showArt, startArt, driveArt: layoutOf(0), trackArt: layoutOf(1), turnArt: layoutOf(2), minimalArt: layoutOf(3), mapArt: layoutOf(4) };
