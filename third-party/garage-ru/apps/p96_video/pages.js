// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Video's pages: pure drawing from the state, no car wiring, so the same code draws the head unit's screen and the
 * pictures on a PC.
 *
 *   draw(cv, S, V, t, act)
 *     S:   { links (model.Links), status, statusColor, demo, now, settings, park: 'parked' | 'driving' | 'unknown',
 *            phone: { address, on, why }, added: { ok, why, name, at } | null,
 *            player: { ready, why, id, active, state, at, dur, live, says }, report,
 *            yt: { ready, busy, why, query, searched, list } (the YouTube page: what the last search found) }
 *     V:   { page: 'main' | 'help' | 'settings' | 'video' | 'type', tab, filter, more, sel, topic, ask,
 *            typed: { text, caps, sym, why, mode } (the address typed on the screen; mode 'search': YouTube's words) }
 *     act: { tab(i), help(), settings(), back(), topic(i), set(k, v), demoOff(), filter(name), more(d), open(id), close(),
 *            fav(id), remove(id), play(id), skip(s), step(id, d), type(), typeKey(k), typeCaps(), typeSym(), typeSave(), typeCancel(),
 *            search(), saveFound(id) }
 *     t:   seconds, for the illustrations
 *
 * The picture shows only while parked; while driving the sound goes on and the page says the picture comes back when
 * the car stands. There is no switch for the picture while driving.
 */
const UI = (function () { try { return require('./garage_ui'); } catch (e) { return require('../../lib/ui'); } })();
const UNITS = (function () { try { return require('./garage_units'); } catch (e) { return require('../../lib/units'); } })();
const QR = (function () { try { return require('./garage_qr'); } catch (e) { return require('../../lib/qr'); } })();
const M = require('./model');
const C = UI.C, T = UI.CONTENT_TOP, L = UI.MARGIN, R = UI.W - UI.MARGIN;
const TITLE = 'VIDEO RU';
const TABS = ['My links', 'Add a link', 'YouTube'];
const lit = { literal: true }, right = { align: 'right', literal: true }, mid = { align: 'center', literal: true };
const PER_PAGE = 8;

/* ---------- the pictures in place of a video's own (the player draws the real one) ---------- */

const SKY = [['#2b1d4f', '#f08a4b', '#1c1330', '#2c1b45'], ['#0d3b66', '#8fd3f4', '#0b2b3d', '#14506b'], ['#06121f', '#1f4e79', '#040b12', '#0c2438'],
    ['#5b2333', '#f7c59f', '#2a1018', '#4a1a28'], ['#12372a', '#b5d99c', '#0a2018', '#1b4d38']];
const hash = (s) => { let h = 7; String(s).split('').forEach((c) => { h = (h * 31 + c.charCodeAt(0)) % 9973; }); return h; };
/** Sky, sun and two hills: few shapes, so a page of tiles stays cheap. */
function scene(cv, x, y, w, h, n) {
    const s = SKY[n % SKY.length], st = 12;
    x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
    for (let i = 0; i < st; i++) { const a = Math.round(h * i / st); cv.fillRect(x, y + a, w, Math.ceil(h / st) + 1, UI.mix(s[0], s[1], i / st)); }
    const sx = x + w * (n % 2 ? 0.78 : 0.2), sy = y + h * 0.5;
    cv.circle(sx, sy, h * 0.14, UI.withAlpha('#ffe9c4', 0.2));
    cv.circle(sx, sy, h * 0.08, UI.withAlpha('#ffe9c4', 0.95));
    cv.fillRect(x, y + Math.round(h * 0.62), w, h - Math.round(h * 0.62), s[3]);
    cv.fillRect(x, y + Math.round(h * 0.8), w, h - Math.round(h * 0.8), s[2]);
}
function playMark(cv, x, y, r) {
    cv.circle(x, y, r, UI.withAlpha('#000000', 0.45));
    cv.fill([[x - r * 0.3, y - r * 0.45], [x - r * 0.3, y + r * 0.45], [x + r * 0.5, y]], '#ffffff');
}
/** A five pointed star, for a favourite. */
function star(cv, x, y, r, c) {
    // five convex kites round the centre: a fill of the concave outline is not drawn the same by every renderer
    const pt = (i, q) => { const a = -Math.PI / 2 + i * Math.PI / 5; return [x + Math.cos(a) * q, y + Math.sin(a) * q]; };
    for (let k = 0; k < 5; k++) cv.fill([[x, y], pt(k * 2 - 1, r * 0.45), pt(k * 2, r), pt(k * 2 + 1, r * 0.45)], c);
}
function badge(cv, x, y, s, red) {
    const w = cv.textWidth(s, 15, lit) + 18;
    cv.roundRect(x - w, y, w, 24, 6, red ? '#b3261e' : UI.withAlpha('#000000', 0.7));
    cv.text(s, x - w / 2, y + 18, 15, '#ffffff', mid);
}

/* ---------- My links ---------- */

function tile(cv, x, y, w, h, l, act) {
    const ph = h - 72;
    UI.card(cv, x, y, w, h, '');
    scene(cv, x + 10, y + 10, w - 20, ph - 10, hash(l.id + l.url));
    playMark(cv, x + w / 2, y + 5 + ph / 2, 22);
    if (l.live) badge(cv, x + w - 18, y + ph - 32, 'LIVE', true);
    else if (l.dur) badge(cv, x + w - 18, y + ph - 32, M.fmtTime(l.dur));
    if (!l.live && l.dur && l.pos) {
        cv.roundRect(x + 10, y + ph - 4, w - 20, 4, 2, UI.withAlpha('#ffffff', 0.3));
        cv.roundRect(x + 10, y + ph - 4, Math.max(4, (w - 20) * M.clamp(l.pos / l.dur, 0, 1)), 4, 2, C.accent);
    }
    if (l.fav) star(cv, x + 32, y + 32, 11, C.amber);
    UI.fitText(cv, l.name, x + 18, y + ph + 26, 20, C.text, { literal: true, verbatim: true }, w - 36);
    cv.text(l.label, x + 18, y + ph + 52, 16, C.dim, lit);
    if (cv.target) cv.target(x, y, w, h, () => act.open(l.id), 'vlink|' + l.id);
}
function pageLinks(cv, S, V, act) {
    const fs = S.links.filters(), f = fs.indexOf(V.filter) >= 0 ? V.filter : 'All', list = S.links.shown(f);
    if (fs.length > 1) UI.textTabs(cv, L, T, Math.min(760, fs.length * 150), fs, fs.indexOf(f), (i) => act.filter(fs[i]), 'vf');
    const n = f === M.USB_FILTER ? list.length : S.links.list.length;
    const count = f === M.USB_FILTER ? (n === 1 ? '1 video on the USB stick' : n + ' videos on the USB stick') : (n === 1 ? '1 link, kept in the car' : n + ' links, kept in the car');
    cv.text(count, R, T + 28, 18, C.dim, right);
    if (!list.length) {
        const h = UI.hh() - 58;
        UI.card(cv, L, T + 58, R - L, h, 'No links yet');
        cv.text('Open Add a link and scan its code with your phone.', L + (R - L) / 2, T + 58 + h / 2, 22, C.text, mid);
        cv.text('Video files, live streams, whole lists and YouTube. They stay in the car.', L + (R - L) / 2, T + 58 + h / 2 + 34, 18, C.dim, mid);
        UI.button(cv, L + (R - L) / 2 - 80, T + 58 + h / 2 + 70, 'Add a link', () => act.tab(1), { filled: true, key: 'vadd' });
        return;
    }
    const pages = Math.ceil(list.length / PER_PAGE), p = M.clamp(V.more || 0, 0, pages - 1), shown = list.slice(p * PER_PAGE, p * PER_PAGE + PER_PAGE);
    const cols = 4, g = 14, top = T + 58, h = (UI.hh() - 58 - 14) / 2, w = (R - L - g * (cols - 1)) / cols;
    shown.forEach((l, i) => tile(cv, L + (i % cols) * (w + g), top + Math.floor(i / cols) * (h + g), w, h, l, act));
    if (pages > 1) {
        const by = T + 6;
        if (p > 0) UI.button(cv, R - 420, by, 'Back', () => act.more(-1), { key: 'vprev' });
        cv.text((p + 1) + ' of ' + pages, R - 300, by + 30, 17, C.dim, lit);
        if (p < pages - 1) UI.button(cv, R - 220, by, 'More', () => act.more(1), { key: 'vnext' });
    }
}

/* ---------- Add a link ---------- */

function pageAdd(cv, S, V, act, t) {
    const h = UI.hh(), lw = UI.pw(430), x = L + lw + 14, w = R - x;
    UI.card(cv, L, T, lw, h, 'Scan with your phone', { info: INFO.phone });
    const a = S.phone && S.phone.address;
    if (a) {
        const q = QR.encode(a, { ecl: 'M' }), px = Math.max(2, Math.floor((h - 120) / (q.size + 8))), qw = (q.size + 8) * px;
        cv.roundRect(L + (lw - qw) / 2, T + 54, qw, qw, 12, '#ffffff');
        QR.draw(cv, q, L + (lw - qw) / 2 + 4 * px, T + 54 + 4 * px, px);
        cv.text('phone and car on the same Wi-Fi', L + lw / 2, T + h - 20, 17, C.dim, mid);
    } else {
        UI.fitText(cv, (S.phone && S.phone.why) || 'The car has no local network now.', L + 22, T + 110, 20, C.text, lit, lw - 44);
        UI.fitText(cv, 'Connect the car to Wi-Fi or a phone\'s hotspot, then open this page again.', L + 22, T + 180, 17, C.dim, lit, lw - 44);
        UI.fitText(cv, 'Or type the link on this screen: Type the link.', L + 22, T + 214, 17, C.dim, lit, lw - 44);
    }
    UI.card(cv, x, T, w, h, 'What plays', { info: INFO.kinds });
    const rows = [['YouTube', 'a video, a playlist or a channel'], ['Video files', 'MP4, MKV, WebM, from a link or a USB stick'], ['Live streams', 'm3u8'],
        ['Whole lists', 'm3u, each entry its own video']];
    const RS = 40;
    rows.forEach((r, i) => {
        cv.circle(x + 32, T + 82 + i * RS, 6, C.green);
        cv.text(r[0], x + 50, T + 89 + i * RS, 20, C.text, lit);
        cv.text(r[1], x + 230, T + 89 + i * RS, 17, C.dim, lit);
    });
    cv.circle(x + 32, T + 82 + 4 * RS, 6, C.red);
    UI.fitText(cv, 'Netflix, HBO, Disney+, Prime and other protected services do not play.', x + 50, T + 89 + 4 * RS, 17, C.dim, lit, w - 74);
    // without a phone: the address typed on the screen
    UI.button(cv, x + 22, T + 89 + 4 * RS + 18, 'Type the link', act.type, { key: 'vtype' });
    const ad = S.added;
    if (ad && S.now - ad.at < 20000) {
        const col = ad.ok ? C.green : C.amber;
        cv.roundRect(x + 22, T + h - 74, w - 44, 52, 10, UI.withAlpha(col, 0.18));
        UI.fitText(cv, ad.ok ? 'Saved: ' + ad.name : ad.why, x + 40, T + h - 41, 18, C.text, lit, w - 80);
    }
}

/* ---------- YouTube: a search without signing in ---------- */

function note(cv, x, y, w, h, title, a, b) {
    UI.card(cv, x, y, w, h, title);
    UI.fitText(cv, a, x + w / 2, y + h / 2, 22, C.text, mid, w - 60);
    if (b) UI.fitText(cv, b, x + w / 2, y + h / 2 + 34, 18, C.dim, mid, w - 60);
}
function pageYouTube(cv, S, V, act) {
    const y = S.yt || {}, on = !!y.ready, w = R - L, sw = 170, fw = w - sw - 14 - 210, words = y.query || '';
    cv.roundRect(L, T, fw, 46, 12, UI.withAlpha(C.text, 0.08));
    UI.fitText(cv, words || 'Search YouTube', L + 20, T + 31, 22, words ? C.text : C.dim, { literal: true, verbatim: !!words }, fw - 40);
    if (on && cv.target) cv.target(L, T, fw, 46, act.search, 'vysfield', 12);
    UI.button(cv, L + fw + 14, T, 'Search', act.search, { filled: true, key: 'vysearch', disabled: !on || !!y.busy });
    cv.text('without signing in', R, T + 30, 17, C.dim, right);
    const top = T + 58, h = UI.hh() - 58;
    if (!on) {
        note(cv, L, top, w, h, 'YouTube', 'YouTube search comes with a later version of Video.', 'YouTube links can be kept already: add one in Add a link.');
        return;
    }
    if (y.busy) { note(cv, L, top, w, h, 'YouTube', 'Looking on YouTube...', null); return; }
    if (y.why) { note(cv, L, top, w, h, 'YouTube', y.why, null); return; }
    const list = y.list || [];
    if (!list.length) {
        note(cv, L, top, w, h, 'YouTube', y.searched ? 'Nothing found for "' + words + '".' : 'Tap Search and type what to look for.',
            'Nothing is signed in, and a video is kept in My links only when you save it.');
        return;
    }
    const cols = 4, g = 14, th = (h - 14) / 2, tw = (w - g * (cols - 1)) / cols;
    list.slice(0, PER_PAGE).forEach((l, i) => tile(cv, L + (i % cols) * (tw + g), top + Math.floor(i / cols) * (th + g), tw, th, l, act));
}

/* ---------- Type a link: the keyboard on the car's screen, for the touch screen and the iDrive controller ---------- */

// the head unit gives an app no keyboard of its own; these rows hold what an address needs
const KEYS = { letters: ['1234567890', 'qwertyuiop', 'asdfghjkl-', 'zxcvbnm_'], symbols: ['1234567890', '-_.:/?=&%#', '~+@!,;*$\'', '()[]|^'] };
const PIECES = ['https://', 'www.', '.com', '.', '/', ':', '?', '=', '&'];
const KH = 50, KG = 8;
/** The end of a long address, where the typing is: '...' and as much of the end as fits. */
function tailFit(cv, s, size, w) {
    if (cv.textWidth(s, size, lit) <= w) return s;
    let lo = 0, hi = s.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cv.textWidth('...' + s.slice(m), size, lit) <= w) hi = m; else lo = m + 1; }
    return '...' + s.slice(lo);
}
function key(cv, x, y, w, label, run, k, on) {
    cv.roundRect(x, y, w, KH, 10, on ? C.accent : UI.withAlpha(C.text, 0.12));
    cv.text(label, x + w / 2, y + 33, label.length > 2 ? 18 : 22, on ? '#ffffff' : C.text, mid);
    if (cv.target) cv.target(x, y, w, KH, run, k, 10);
}
/** The verdict under the field: what the typed address is, or why it is not kept. */
function typedSays(text, why, mode) {
    if (why) return [why, C.amber];
    if (mode === 'search') return ['Words to look for on YouTube. Nothing is signed in.', C.dim];
    if (!text) return ['For example example.com/video.mp4 or youtu.be/... Upper case with ABC.', C.dim];
    const k = M.kindOf(text), no = M.refusal(k);
    if (k.kind === 'bad') return ['Not a whole address yet.', C.dim];
    if (no) return [no, C.red];
    return ['Kept as: ' + k.label, C.green];
}
function pageType(cv, S, V, act) {
    const e = V.typed || { text: '' }, w = R - L, bw = 330, fw = w - bw - 14;
    cv.roundRect(L, T, fw, 56, 12, UI.withAlpha(C.text, 0.08));
    cv.strokeRoundRect(L, T, fw, 56, 12, 1.5, C.accent);
    const shown = tailFit(cv, e.text, 24, fw - 44), tw = e.text ? cv.textWidth(shown, 24, { literal: true, verbatim: true }) : 0;
    if (e.text) cv.text(shown, L + 20, T + 37, 24, C.text, { literal: true, verbatim: true });
    cv.fillRect(L + 22 + tw, T + 13, 2, 30, C.accent);
    let bx = L + fw + 14;
    bx += UI.button(cv, bx, T + 2, 'Cancel', act.typeCancel, { key: 'vtcancel' }) + 12;
    const search = e.mode === 'search';
    UI.button(cv, bx, T + 2, search ? 'Search' : 'Save', act.typeSave, { filled: true, key: 'vtsave', disabled: !e.text });
    const say = typedSays(e.text, e.why, e.mode);
    UI.fitText(cv, say[0], L + 4, T + 88, 18, say[1], lit, w - 8);
    const rows = KEYS[e.sym ? 'symbols' : 'letters'], kw = Math.min(120, Math.floor((w - 11 * KG) / 12)), top = T + 104;
    rows.forEach((row, r) => {
        const y = top + r * (KH + KG), cells = row.split(''), last = r === rows.length - 1, n = cells.length + (last ? 2 : 0);
        let x = L + (w - (n * (kw + KG) - KG + (last ? kw : 0))) / 2;
        if (last) { key(cv, x, y, kw * 1.5, e.sym ? 'abc' : '#+=', act.typeSym, 'vtsym'); x += kw * 1.5 + KG; }
        cells.forEach((ch) => {
            const c = e.caps && !e.sym ? ch.toUpperCase() : ch;
            key(cv, x, y, kw, c, () => act.typeKey(c), 'vtk|' + ch);
            x += kw + KG;
        });
        if (last) key(cv, x, y, kw * 1.5, 'delete', () => act.typeKey('del'), 'vtdel');
    });
    // the pieces every address has, and upper case for the letters (YouTube's names mix both)
    const y = top + rows.length * (KH + KG), pw = Math.floor((w - (PIECES.length + 1) * KG) / (PIECES.length + 2));
    let x = L;
    key(cv, x, y, pw * 2, 'ABC', act.typeCaps, 'vtcaps', !!e.caps && !e.sym); x += pw * 2 + KG;
    // a search has words: one wide space key in place of the pieces of an address
    if (search) { key(cv, x, y, R - x, 'space', () => act.typeKey(' '), 'vtp|space'); return; }
    PIECES.forEach((p) => { key(cv, x, y, pw, p, () => act.typeKey(p), 'vtp|' + p); x += pw + KG; });
}

/* ---------- one link: play it, the picture only while parked ---------- */

const SKIP = 10;
/** Is the player busy with this link (playing, paused, waiting), so its place and time are the player's. */
const playing = (S, l) => !!(S.player && S.player.id === l.id && S.player.active);
function controls(cv, x, y, w, l, S, col) {
    const on = playing(S, l), live = on ? S.player.live : l.live, dur = live ? 0 : (on ? S.player.dur : l.dur) || 0;
    const pos = Math.min(on ? S.player.at : (l.pos || 0), dur || Infinity), f = dur ? pos / dur : 0;
    cv.roundRect(x, y, w, 6, 3, UI.withAlpha(col || C.text, 0.25));
    if (dur) { cv.roundRect(x, y, Math.max(6, w * f), 6, 3, C.accent); cv.circle(x + w * f, y + 3, 10, C.accent); }
    cv.text(live ? 'LIVE' : M.fmtTime(pos), x, y + 38, 18, live ? C.red : (col || C.text), lit);
    if (dur) cv.text(M.fmtTime(dur), x + w, y + 38, 18, col || C.dim, right);
}
/**
 * Previous, back 10 s, play or pause, on 10 s, next: one row centred on cx, as on the page pictures. Without the player
 * the row is there at 40 % and nothing in it can be pressed; a live stream has no -10 and +10.
 */
function transport(cv, cx, cy, S, l, act, col) {
    col = col || C.text;
    const ready = !!(S.player && S.player.ready), on = playing(S, l), live = on ? S.player.live : l.live;
    const paused = !on || S.player.state !== 'playing', g = 116;
    const at = (k, x, run, ok) => { if (ok && cv.target) cv.target(x - 40, cy - 32, 80, 64, run, k, 12); };
    if (!ready && cv.alpha) cv.alpha(0.4);
    let x = cx - 2 * g;
    cv.fillRect(x - 17, cy - 17, 5, 34, col); cv.fill([[x + 15, cy - 17], [x + 15, cy + 17], [x - 10, cy]], col);
    at('vprevl', x, () => act.step(l.id, -1), ready);
    x = cx - g;
    cv.text('-' + SKIP, x, cy + 8, 22, live ? UI.withAlpha(col, 0.35) : col, mid);
    at('vbk10', x, () => act.skip(-SKIP), ready && !live);
    cv.circle(cx, cy, 32, UI.withAlpha(col, 0.16));
    if (paused) cv.fill([[cx - 11, cy - 18], [cx - 11, cy + 18], [cx + 19, cy]], col);
    else { cv.roundRect(cx - 15, cy - 17, 10, 34, 3, col); cv.roundRect(cx + 5, cy - 17, 10, 34, 3, col); }
    at('vpp', cx, () => act.play(l.id), ready);
    x = cx + g;
    cv.text('+' + SKIP, x, cy + 8, 22, live ? UI.withAlpha(col, 0.35) : col, mid);
    at('vfw10', x, () => act.skip(SKIP), ready && !live);
    x = cx + 2 * g;
    cv.fill([[x - 15, cy - 17], [x - 15, cy + 17], [x + 10, cy]], col); cv.fillRect(x + 12, cy - 17, 5, 34, col);
    at('vnextl', x, () => act.step(l.id, 1), ready);
    if (!ready && cv.alpha) cv.alpha(1);
}
/** What the page says under the name: the player's own state first, then the park check, then where it continues. */
function says(S, l) {
    if (!S.player.ready) return S.player.why;
    if (playing(S, l) && S.player.says) return S.player.says;
    if (S.park === 'driving') return 'The picture comes back when you park.';
    if (S.park === 'unknown') return 'The car sends no speed now: sound only, to be safe.';
    if (!playing(S, l) && S.settings.resume !== false && S.links.resumeAt(l.id)) return 'Continues at ' + M.fmtTime(l.pos) + '.';
    return '';
}
/**
 * Parked and playing: the picture fills the app's whole area (page picture 4). The player's program draws the video
 * itself; the page keeps the name, the back arrow and the controls over it, on a shade at the top and the bottom.
 */
function pageFull(cv, S, V, act) {
    // the height the screen shows (taller on the car than the 520 px drawing)
    const l = S.links.get(V.sel), W = UI.W, H = Math.round(UI.H + (Number(cv.extra) || 0)), white = '#ffffff';
    cv.fillRect(0, 0, W, H, '#000000');
    // the demo has no player: its own picture stands in for the video
    if (S.demo) scene(cv, 0, 0, W, H, hash(l.id + l.url));
    for (let i = 0; i < 6; i++) cv.fillRect(0, i * 14, W, 14, UI.withAlpha('#000000', 0.5 - i * 0.08));
    for (let i = 0; i < 8; i++) cv.fillRect(0, H - (i + 1) * 20, W, 20, UI.withAlpha('#000000', 0.62 - i * 0.07));
    const cy = 44;
    cv.line(L + 20, cy - 14, L + 8, cy, 3, white); cv.line(L + 8, cy, L + 20, cy + 14, 3, white);
    if (cv.target) cv.target(L - 12, cy - 30, 64, 60, () => act.close(), 'vfback', 12);
    UI.fitText(cv, l.name, L + 44, cy + 9, 26, white, { literal: true, verbatim: true }, W / 2);
    const s = says(S, l);
    if (s) UI.fitText(cv, s, R, cy + 8, 18, white, right, W / 2 - 80);
    controls(cv, L + 60, H - 116, R - L - 120, l, S, white);
    transport(cv, W / 2, H - 42, S, l, act, white);
}
function pageVideo(cv, S, V, act, t) {
    const l = S.links.get(V.sel);
    if (!l) return;
    const h = UI.hh(), w = R - L, parked = S.park === 'parked';
    UI.card(cv, L, T, w, h, parked ? l.name : 'Sound only while driving', { info: INFO.park });
    // fits the smallest page (about 305 high) and anchors the controls to the bottom on a taller one
    const pw = 260, ph = Math.round(pw * 9 / 16);
    scene(cv, L + 24, T + 48, pw, ph, hash(l.id + l.url));
    if (!parked) cv.fillRect(L + 24, T + 48, pw, ph, UI.withAlpha('#000000', 0.35));
    const tx = L + 24 + pw + 30, tw = R - 24 - tx;
    UI.fitText(cv, l.name, tx, T + 80, 30, C.text, { literal: true, verbatim: true }, tw);
    cv.text(l.label, tx, T + 106, 18, C.dim, lit);
    const say = says(S, l);
    if (say) UI.fitText(cv, say, tx, T + 136, 19, C.text, lit, tw);
    const by = T + 150;
    let bx = tx;
    // a video on the stick is the stick's: no star and nothing removed from it; one YouTube found is saved or not
    if (l.yt) {
        const kept = !!(S.links.kept && S.links.kept(l.url));
        bx += UI.button(cv, bx, by, kept ? 'In my links' : 'Save to my links', () => act.saveFound(l.id), { key: 'vsave', disabled: kept }) + 12;
    } else if (!l.usb) {
        bx += UI.button(cv, bx, by, l.fav ? 'Unfavourite' : 'Favourite', () => act.fav(l.id), { key: 'vfav' }) + 12;
        bx += UI.button(cv, bx, by, V.ask === l.id ? 'Tap again to remove' : 'Remove', () => act.remove(l.id), { key: 'vdel' }) + 12;
    }
    UI.button(cv, bx, by, l.yt ? 'Back to YouTube' : 'Back to my links', () => act.close(), { key: 'vback' });
    controls(cv, L + 24, Math.max(T + 215, T + h - 110), w - 48, l, S);
    transport(cv, L + w / 2, T + h - 34, S, l, act);
}

/* ---------- illustrations for How to use and the (i) popups ---------- */

function phoneArt(cv, x, y, w, h, t) {
    const cx = x + w / 2, k = (t % 4) / 4;
    cv.roundRect(cx - 170, y + 40, 120, 200, 18, '#1d2633');
    cv.roundRect(cx - 160, y + 56, 100, 160, 8, '#2c3a52');
    cv.roundRect(cx - 150, y + 120, 80, 16, 4, UI.withAlpha('#ffffff', 0.7));
    cv.roundRect(cx + 40, y + 70, 140, 140, 8, '#ffffff');
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) if ((i * 7 + j * 3) % 4 < 2) cv.fillRect(cx + 52 + i * 20, y + 82 + j * 20, 16, 16, '#000000');
    const dx = cx - 40 + k * 70;
    cv.line(cx - 40, y + 140, dx, y + 140, 4, C.accent);
    cv.text('the link goes from your phone to the car', cx, y + h - 26, 15, C.dim, mid);
}
function parkArt(cv, x, y, w, h, t) {
    const moving = Math.floor(t / 3) % 2 === 1, cx = x + w / 2;
    scene(cv, cx - 200, y + 30, 240, 135, 1);
    if (moving) { cv.fillRect(cx - 200, y + 30, 240, 135, UI.withAlpha('#000000', 0.75)); cv.text('sound only', cx - 80, y + 104, 20, '#ffffff', mid); }
    cv.text(moving ? '50 km/h' : 'standing', cx + 130, y + 100, 28, moving ? C.amber : C.green, Object.assign({ font: 'bold' }, mid));
    cv.text('the picture only while the car stands', cx, y + h - 26, 15, C.dim, mid);
}
function kindsArt(cv, x, y, w, h, t) {
    const k = Math.floor(t / 1.5) % 5, items = [['MP4', C.green], ['m3u8', C.green], ['m3u', C.green], ['YouTube', C.green], ['Netflix', C.red]];
    items.forEach((q, i) => {
        const bx = x + 30 + i * ((w - 60) / 5), on = i === k;
        cv.roundRect(bx, y + h / 2 - 40, (w - 60) / 5 - 12, 80, 12, UI.withAlpha(q[1], on ? 0.5 : 0.18));
        cv.text(q[0], bx + ((w - 60) / 5 - 12) / 2, y + h / 2 + 8, 18, C.text, mid);
    });
    cv.text('protected services never play', x + w / 2, y + h - 26, 15, C.dim, mid);
}
function resumeArt(cv, x, y, w, h, t) {
    const f = 0.2 + 0.6 * ((t % 5) / 5), bx = x + 40, bw = w - 80, by = y + h / 2;
    cv.roundRect(bx, by, bw, 8, 4, UI.withAlpha(C.text, 0.25));
    cv.roundRect(bx, by, bw * f, 8, 4, C.accent);
    cv.circle(bx + bw * f, by + 4, 12, C.accent);
    cv.text('continues where you stopped', x + w / 2, y + h - 26, 15, C.dim, mid);
}

const INFO = {
    phone: { label: 'Scan with your phone', title: 'Adding a link with your phone', draw: phoneArt,
        text: 'While this page is open, the car shows a small page on its local network. Scan the code, paste the link, give it a name if you like, and it is saved in the car.\n\n' +
            'The phone and the car must be on the same network: the car on your Wi-Fi, or your phone\'s hotspot. The code is new every time and the page closes when you leave this one.' },
    kinds: { label: 'What plays', title: 'Which links play', draw: kindsArt,
        text: 'Video files (MP4, MKV, WebM) from a link or a USB stick, live streams (m3u8), whole lists (m3u) and YouTube videos, playlists and channels.\n\n' +
            'Netflix, HBO, Disney+, Prime and other protected services do not play: their video is encrypted and needs a licensed player. A link does not change that.' },
    park: { label: 'Sound only while driving', title: 'The picture only while parked', draw: parkArt,
        text: 'The picture shows only while the car stands, by its own speed, for a few seconds. As soon as it moves, the picture goes and the sound goes on. There is no switch for the picture while driving.\n\n' +
            'When the car sends no speed, the app stays on the safe side: sound only.' },
};

/* ---------- How to use and Settings ---------- */

const TOPICS = [
    { title: 'Your links', draw: resumeArt,
        text: 'Video keeps your links in the car: a video file, a live stream, a whole list or YouTube. Each one has its name, its folder and a star for your favourites, and it continues where you stopped.\n\n' +
            'My links shows them as tiles; the filters on top show Live streams, your folders and Favourites once there are some.\n\n' +
            'With a USB stick in, the filter USB stick shows the video files on it (MP4, MKV, WebM, MOV, TS, AVI). They stay on the stick and also continue where you stopped.' },
    { title: 'Adding a link', draw: phoneArt, text: INFO.phone.text + '\n\nWithout a phone: Type the link opens a keyboard on the screen, for a finger or the iDrive controller. ' +
        'The line under the address says what it is before you save it.' },
    { title: 'What plays', draw: kindsArt, text: INFO.kinds.text + '\n\nYouTube can stop working for a while when YouTube changes something, until the app is updated.' },
    { title: 'YouTube', draw: kindsArt,
        text: 'The YouTube page searches YouTube without signing in: tap Search, type what to look for, and the videos found show as tiles. Tap one to play it, ' +
            'and Save to my links keeps it with your links. A search is not kept.\n\n' +
            'YouTube links play the same way; a playlist or a channel starts with its first video. Videos that need a sign in do not play. ' +
            'When YouTube changes something, it can stop working for a while, until Video is updated. Until the YouTube part is in Video, the page says so.' },
    { title: 'Only while parked', draw: parkArt, text: INFO.park.text },
    { title: 'Internet', draw: phoneArt,
        text: 'Links play over the car\'s internet: its own, your Wi-Fi or a phone\'s hotspot. Without it nothing from a link can play; videos on a USB stick need no internet.\n\n' +
            'The app sends nothing about you anywhere: the links stay in the car.' },
    // the shared topic without its Demo car line: the demo links are the same for every car
    Object.assign({}, UI.DEMO_TOPIC, { text: UI.DEMO_TOPIC.text.replace(/ Demo car, in Settings[^.]*\./, '') }),
];
const HELP_TOPICS = TOPICS.concat([UI.REPORT_TOPIC, UI.DATA_TOPIC]);

const APP_ROWS = [
    { key: 'resume', label: 'Continue where I stopped', hint: 'A video starts where you stopped it last time', type: 'bool', default: true },
    UNITS.ROW,
];

/* ---------- the frame ---------- */

/** The whole page for the picture: parked, and this link playing or paused (never while driving or without a speed). */
function full(S, V) { const l = S.links.get(V.sel); return !!l && S.park === 'parked' && playing(S, l); }
function tabsWidth(cv) { return TABS.reduce((s, x) => s + Math.ceil(cv.textWidth(x, 20, { font: 'bold' })) + 64, 0) - 8 + 20; }
function draw(cv, S, V, t, act) {
    if (V.page === 'help') {
        UI.howToUse(cv, HELP_TOPICS, V.topic || 0, t, { title: TITLE, onSelect: act.topic, onBack: act.back, onSettings: act.settings });
    } else if (V.page === 'settings' && S.report && S.report.active()) {
        UI.reportPage(cv, S.report, t, { title: TITLE, onHelp: () => { S.report.close(); act.help(); } });
    } else if (V.page === 'settings') {
        UI.settingsPage(cv, APP_ROWS, S.settings, act.set, { title: TITLE, appLabel: 'Video RU', onBack: act.back, onHelp: act.help,
            onReport: S.report ? () => S.report.open() : null, onLog: S.report ? () => S.report.openLog() : null });
    } else if (V.page === 'video' && full(S, V)) {
        pageFull(cv, S, V, act);
    } else {
        UI.background(cv);
        UI.tabs(cv, TABS, V.tab || 0, { w: tabsWidth(cv), onSelect: act.tab });
        UI.title(cv, TITLE, null, null, { clock: false });
        if (UI.clock && !(UI.standard && UI.standard(cv))) UI.clock(cv, UI.MARGIN, UI.CLOCK_CY, S.now);
        UI.header(cv, { status: S.status, statusColor: S.statusColor, demo: !!S.demo, onDemo: act.demoOff, onHelp: act.help, onSettings: act.settings });
        if (V.page === 'video') pageVideo(cv, S, V, act, t);
        else if (V.page === 'type') pageType(cv, S, V, act);
        else if ((V.tab || 0) === 1) pageAdd(cv, S, V, act, t);
        else if (V.tab === 2) pageYouTube(cv, S, V, act);
        else pageLinks(cv, S, V, act);
    }
    UI.overlay(cv, t);
}

const DEFAULTS = {};
UI.DISPLAY_SETTINGS.concat(APP_ROWS).forEach((r) => { DEFAULTS[r.key] = r.default; });

module.exports = { draw, full, TABS, TOPICS, APP_ROWS, INFO, DEFAULTS, TITLE, PER_PAGE, KEYS, PIECES, typedSays };
