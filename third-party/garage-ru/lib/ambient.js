// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The colour of the car's front ambient light, for every Garage app (lib/ui.js attach). What the car says differs:
 *
 *   a hue             ComfortFunctionIuK's status carries one (0 to 4094 round the colour wheel): that is the colour
 *   only a place      most cars name a place in BMW's own colour menu (FARBAUSWAHL_3) and leave the hue empty (4095). Which
 *                     colour a place is depends on the car, and the drive mode may change it, so it is learned for that place
 *                     and that drive mode: from a tap on a colour in Settings, or from the front light itself, which Lights
 *                     reads when the drive mode or the place changes and when it gives the lights back to the car
 *   coloured by us    Lights drives the lights itself: it says so in its note
 *
 * Nothing is asked of the car here: the read of the light holds the diagnostic link for seconds and hangs some body
 * controllers, so only Lights does it, one at a time, and never again in a car where it hung (owner, 2026-12-09 04:23).
 * What one app learned, all know: a note in its data folder and in /tmp,
 * as for Units (lib/units.js).
 *
 *   const a = follow(ctx, { changed: (hue) => ... });
 *   a.hue() -> 0..4094, WHITE for a white light, or null (no light, not known yet)
 *   a.place() -> true when the car names only a place: a colour picked is then what the light has now, teach(rgb)
 *   a.wants() -> true when only a read of the light can tell its colour      a.where() -> the place and drive mode, as a word
 *   a.read(lights): what Lights read, [{ loc, rgb }]      a.ours(rgb | null): what Lights shows
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */
const COMFORT = 'de.bmw.infotainment.misc.ComfortFunctionIuK', FES = 'de.bmw.infotainment.drivingexcitement.FES';
// the dashboard's line, then the front doors' (the lights' places, as the body controller numbers them)
const FRONT = [0x15, 0x13, 0x17, 0x05, 0x0c];
const NOTE = 'ambient.json', TMP = '/tmp', PRE = 'p96-ambient';
const TICK_MS = 2000, OURS_MS = 30000, LOOK_MS = 250, AGAIN_MS = 8000, POLL_MS = 2000, MODE_HOLD_MS = 3000;
// a saved file is on the disk before it counts (kit/runtime/durable.js, F215)
const durable = (function () { try { return require('./kit/durable'); } catch (e) { return require('../kit/runtime/durable'); } })();
const DM = (function () { try { return require('./garage_drivemode'); } catch (e) { return require('./drivemode'); } })();
// a white light, in place of a hue (0..4094)
const WHITE = 5000;
const isNum = (v) => typeof v === 'number' && isFinite(v);
const okRgb = (c) => Array.isArray(c) && c.length === 3 && c.every((n) => isNum(n) && n >= 0 && n <= 255);

/** What a light's red, green and blue look like, 0..4094 round the wheel; WHITE for a white one, null for none. */
function hueOf(rgb) {
    if (!okRgb(rgb)) return null;
    const r = rgb[0], g = rgb[1], b = rgb[2], hi = Math.max(r, g, b), lo = Math.min(r, g, b), d = hi - lo;
    // BMW's white is driven with more green than red and blue (144, 224, 144)
    if (hi < 8) return null;
    if (d / hi < 0.45) return WHITE;
    let deg = (hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
    // BMW's orange is driven as 147, 26, 1: redder in numbers than to the eye
    if (deg >= 7 && deg <= 14) deg = 22;
    return Math.round(deg / 360 * 4095) % 4095;
}
/** The front light's colour among the lights Lights read ([{ loc, rgb }]), or null. */
function frontOf(lights) {
    const lit = (lights || []).filter((l) => l && !l.blind && okRgb(l.rgb) && Math.max(l.rgb[0], l.rgb[1], l.rgb[2]) >= 8 && l.rgb.some((n) => n !== 255));
    for (const p of FRONT) { const l = lit.filter((x) => x.loc === p)[0]; if (l) return l.rgb; }
    return null;
}
/** The status as the car sends it -> { hue (or null), place (a word that changes with what is chosen) }. */
function statusOf(v) {
    if (isNum(v)) return { hue: v >= 0 && v < 4095 ? v : null, place: '' };
    if (!v || typeof v !== 'object') return { hue: null, place: '' };
    // the light switched off: no place, the app's own colour
    const menu = v.statusMenuAmbientePanoramicRoofInteriorLighting, off = menu === 0 || menu === 'AMBIENTEBELEUCHTUNG_AUS';
    const keys = Object.keys(v).sort(), h = keys.filter((k) => /^statusHueInteriorLight/i.test(k) || k === 'colour').map((k) => v[k]).filter((n) => isNum(n) && n >= 0 && n < 4095)[0];
    return { hue: h === undefined ? null : h, place: off ? '' : keys.filter((k) => /menu|hue|colour/i.test(k) && !/bright/i.test(k)).map((k) => String(v[k])).join(',') };
}

function follow(ctx, o) {
    const fs = o.fs || require('fs'), path = require('path'), now = o.now || Date.now, tmp = o.tmp || TMP, log = ctx.log || { info() {}, warn() {} };
    const id = (ctx.spec || {}).id, dir = ctx.dataDir, S = { hue: null, place: null, mode: '', at: 0, shown: null };
    // known: '<place>|<drive mode>' -> { rgb, t, by: 1 when picked by hand }; ours: what Lights shows
    const mine = { known: {}, ours: null }, all = { known: {}, ours: null };
    const better = (x, was) => !was || (x.by || 0) > (was.by || 0) || ((x.by || 0) === (was.by || 0) && x.t > was.t);
    const read = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; } };
    const take = (j, into) => {
        if (!j || typeof j !== 'object') return;
        // (learned: what 'known' had until 2026-12-09 may be another app's colour, read while that one drove the lights)
        Object.keys(j.learned || {}).slice(0, 60).forEach((k) => { const x = j.learned[k]; if (x && okRgb(x.rgb) && isNum(x.t) && better(x, into.known[k])) into.known[k] = { rgb: x.rgb, t: x.t, by: x.by ? 1 : 0 }; });
        if (j.ours && okRgb(j.ours.rgb) && isNum(j.ours.t) && (!into.ours || j.ours.t > into.ours.t)) into.ours = { rgb: j.ours.rgb, t: j.ours.t };
    };
    const gather = (folders) => {
        try { fs.readdirSync(tmp).forEach((n) => { if (/^p96-ambient-[a-z0-9_]+\.json$/.test(n)) take(read(path.join(tmp, n)), all); }); } catch (e) { /* no /tmp here */ }
        if (!folders || !dir) return;
        take(read(path.join(dir, NOTE)), mine); take({ learned: mine.known }, all);
        const apps = path.dirname(path.dirname(dir));
        try { fs.readdirSync(apps).forEach((d) => take(read(path.join(apps, d, 'data', NOTE)), all)); } catch (e) { /* not ours to look into */ }
    };
    // (what Lights shows is only for now: it says so every few seconds, in /tmp alone)
    const save = (nowOnly) => {
        // the data folder's note on the disk (F215); the /tmp one is for now only and written every few seconds: no flush
        const put = (file, body, keep) => {
            try {
                if (keep) durable.writeWhole(file, body, { mode: 0o644, fs: fs });
                else {
                    // a mode given to writeFileSync is cut by the umask; the other apps read this under their own uid (F374)
                    fs.writeFileSync(file + '.tmp', body, { mode: 0o644 });
                    try { fs.chmodSync(file + '.tmp', 0o644); } catch (e) { /* the umask's mode stays */ }
                    fs.renameSync(file + '.tmp', file);
                }
            } catch (e) { /* the other place still has it */ }
        };
        if (dir && !nowOnly) put(path.join(dir, NOTE), JSON.stringify({ learned: mine.known }), true);
        if (/^[a-z0-9_]+$/.test(id || '')) put(path.join(tmp, PRE + '-' + id + '.json'), JSON.stringify({ learned: mine.known, ours: mine.ours }), false);
    };
    const key = () => S.place + '|' + S.mode;
    /** Two colours no one would call the same. */
    const far = (a, b) => { const p = hueOf(a), q = hueOf(b); if (p == null || q == null || p === WHITE || q === WHITE) return p !== q; const d = Math.abs(p - q); return Math.min(d, 4095 - d) > 340; };
    const oursNow = () => (all.ours && Math.abs(now() - all.ours.t) < OURS_MS ? all.ours.rgb : null);
    /*
     * What is known of this place: in this drive mode; else what the other modes have, when the mode is not known or two of
     * them agree. One other mode alone says nothing about this one (owner 2026-12-09 03:12: purple in Comfort, the apps
     * stayed in Sport's red).
     */
    const known = () => {
        const k = all.known[key()];
        if (k || S.place === null) return k;
        const l = Object.keys(all.known).filter((q) => q.indexOf(S.place + '|') === 0).map((q) => all.known[q]).sort((a, b) => b.t - a.t);
        return !S.mode || (l.length > 1 && l.every((x) => !far(x.rgb, l[0].rgb))) ? l[0] : undefined;
    };
    const colour = () => {
        const c = oursNow();
        if (c) return hueOf(c);
        if (S.hue != null) return S.hue;
        const k = known();
        return k ? hueOf(k.rgb) : null;
    };
    const tell = () => { const h = colour(); if (h !== S.shown) { S.shown = h; o.changed(h); } };
    const learn = (rgb, by) => {
        const x = { rgb: rgb.slice(), t: now(), by: by }, k = key();
        // (the light itself, read later and of another colour, wins over a tap from before)
        const was = all.known[k];
        if (by || better(x, was) || (was.by && far(rgb, was.rgb))) {
            if (!by && was && was.by) x.by = 1;
             mine.known[k] = all.known[k] = x; log.info('ambient: ' + k + ' is ' + rgb.join(', ') + (by ? ' (picked)' : '')); save(); tell(); }
    };
    let n = 0;
    const tick = () => { gather(n++ % 15 === 0); tell(); };
    // asked again every 2 s too (bus values only): a change the car did not announce left the old colour on
    const w = ctx.signals && typeof ctx.signals.watch === 'function' ? (i, h, l) => ctx.signals.watch(i, '1', h, l, { pollMs: POLL_MS }).catch(() => {}) : null;
    if (w) {
        w(COMFORT, { statusAmbientLightInteriorColour: (v) => {
            const x = statusOf(v);
            if (x.place === S.place && x.hue === S.hue) return;
            if (S.place === null) log.info('ambient: the car says ' + JSON.stringify(v).slice(0, 280));
            // (at: when it changed; the first word after the start is no change)
            if (S.place !== null) S.at = now();
            S.hue = x.hue; S.place = x.place; tell();
        } }, log);
        /*
         * Only a real drive mode, and only once it holds (owner 2026-12-09 19:54: with the engine switched off every app
         * changed colour whatever the ambient light was). Switching the car off and on sends other values in between,
         * none of them a mode; each was taken as a new mode, whose colour was not known or was another's, so the apps
         * went through colours. Now a value lib/drivemode.js does not know is no mode, and a mode counts after MODE_HOLD_MS.
         */
        let pend = null;
        const setMode = (m) => { pend = null; if (m === S.mode) return; log.info('ambient: drive mode ' + m); if (S.mode) S.at = now(); S.mode = m; tell(); };
        w(FES, { statusFESVehicleDynamicSwitchHMI: (v) => {
            const m = v && typeof v === 'object' ? v.actualValueModeDrivingExperience : v;
            if (m === undefined || m === null || m === '' || DM.modeClass(m) === null) return;
            const k = String(m);
            if (k === S.mode) { if (pend) { clearTimeout(pend.t); pend = null; } return; }
            if (!S.mode) return setMode(k);          // (the first word after the start: where it stands, at once)
            if (pend && pend.k === k) return;
            if (pend) clearTimeout(pend.t);
            const hold = o.holdMs == null ? MODE_HOLD_MS : o.holdMs;
            if (!(hold > 0)) return setMode(k);
            pend = { k: k, t: null };
            try { pend.t = setTimeout(() => setMode(k), hold); } catch (e) { setMode(k); }
        } });
    }
    gather(true); tell();
    // what Lights shows is taken at once (owner 2026-12-09 03:16: 6 to 15 s late): its note looked at four times a second
    let seen = 0;
    const look = () => {
        let m = 0;
        try { m = fs.statSync(path.join(tmp, PRE + '-p96_lights.json')).mtime.getTime(); } catch (e) { return; }
        if (m === seen) return;
        seen = m;
        // (given back to the car: said there too, not waited out)
        const j = read(path.join(tmp, PRE + '-p96_lights.json'));
        if (j && !j.ours) all.ours = null;
        take(j, all); tell();
    };
    try { setInterval(tick, TICK_MS); if (id !== 'p96_lights') setInterval(look, LOOK_MS); } catch (e) { /* no timers */ }
    return {
        hue: () => S.shown, known: () => !!known(), tick: tick, look: look,
        place: () => !!S.place && S.hue == null && !oursNow(),
        teach: (rgb) => { if (okRgb(rgb) && S.place) learn(rgb, 1); },
        // (no place said at all: learned for the drive mode alone; an empty one is the light switched off)
        where: key,
        wants: () => S.place !== '' && S.hue == null && !oursNow(),
        // (a read takes seconds: one that began before the light changed is not this place's colour)
        read: (lights, since) => { const c = frontOf(lights); if (c && S.place !== '' && S.hue == null && !oursNow() && !(S.at > since)) learn(c, 0); },
        ours: (rgb) => {
            const c = okRgb(rgb) ? { rgb: rgb.slice(), t: now() } : null;
            if (!c && !mine.ours) return;
            if (c && mine.ours && mine.ours.rgb.join() === c.rgb.join() && Math.abs(c.t - mine.ours.t) < AGAIN_MS) return;
            mine.ours = all.ours = c; save(true); tell();
        },
    };
}
module.exports = { follow, FRONT, WHITE, hueOf, frontOf, statusOf, NOTE };
