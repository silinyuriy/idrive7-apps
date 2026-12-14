// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * units.js - one Units setting for every Paget96 Garage app (T52): Metric, Metric with psi, Mph with °C (the
 * UK: miles, psi and lb-ft, but °C and litres), or Imperial. Values stay
 * metric inside every app; only the screen converts, through of().
 *
 *   const U = require('./garage_units');
 *   const u = U.of(settings.get('units'));   // { imperial, miles, psi, speed(kmh), speedU, dist(km), distU, press(bar),
 *                                            //   pressU, pressD, temp(c), tempU, dtemp(c), torque(nm), torqueU }
 *   U.ROW                                    // the settings row (an app that shows units lists it)
 *
 * Shared: a change in one app reaches the others. The app the user changed it in writes a small note
 * { units, t } twice: into its own data folder (kept over a restart) and into /tmp (one tmpfs for every app, so a
 * running app sees it at once even when the head unit runs each app as its own user and their folders are closed to
 * each other). Every app looks at every note on start and every 30 s and takes the newest one that is newer than its
 * own (sync()). Each app writes only its own files, so no app ever has to write over another app's file.
 */

// a saved file is on the disk before it counts (kit/runtime/durable.js, F215)
const durable = (function () { try { return require('./kit/durable'); } catch (e) { return require('../kit/runtime/durable'); } })();
const KEY = 'units';
const DEFAULT = 'metric';
const OPTIONS = [['metric', 'Metric'], ['metric_psi', 'Metric, psi'], ['uk', 'Mph, °C'], ['imperial', 'Imperial']];
const ROW = { key: KEY, label: 'Units', hint: 'Speed, distance, pressure and temperature, the same in every Garage app', type: 'choice', default: DEFAULT, options: OPTIONS };
const NOTE = 'p96-units.json';
const TMP = '/tmp';
const SYNC_MS = 30000;

const isNum = (x) => typeof x === 'number' && isFinite(x);
/** A known value, else the default (an old or broken saved value reads as Metric). */
function norm(v) { return OPTIONS.some((o) => o[0] === v) ? v : DEFAULT; }

/** Converters for the screen. v: the setting's value. Every converter gives null for a missing value. */
function of(v) {
    v = norm(v);
    // imperial: everything; miles: speed and distance (the UK too)
    const imp = v === 'imperial', mi = imp || v === 'uk', psi = mi || v === 'metric_psi';
    return {
        value: v, imperial: imp, miles: mi, psi: psi,
        speed: (k) => (isNum(k) ? (mi ? k / 1.609344 : k) : null), speedU: mi ? 'mph' : 'km/h',
        dist: (km) => (isNum(km) ? (mi ? km / 1.609344 : km) : null), distU: mi ? 'mi' : 'km',
        press: (b) => (isNum(b) ? (psi ? b * 14.5038 : b) : null), pressU: psi ? 'psi' : 'bar', pressD: psi ? 1 : 2,
        temp: (c) => (isNum(c) ? (imp ? c * 9 / 5 + 32 : c) : null), tempU: imp ? '°F' : '°C',
        // a difference of temperatures (no +32)
        dtemp: (c) => (isNum(c) ? (imp ? c * 9 / 5 : c) : null),
        torque: (nm) => (isNum(nm) ? (mi ? nm * 0.737562 : nm) : null), torqueU: mi ? 'lb-ft' : 'Nm',
        // Imperial: US gallons; the UK keeps litres (its fuel is sold by the litre)
        vol: (l) => (isNum(l) ? (imp ? l / GALLON : l) : null), volU: imp ? 'gal' : 'l',
    };
}

const GALLON = 3.785411784;
/*
 * A setting row in the driver's units (T524, F367: a limit set in bar while the app shows psi). row.measure names what
 * the row holds, always stored metric: 'press' (bar), 'vol' (litres) or 'perVol' (a price per litre). Each gives the
 * factor from the stored value to the shown one, or nothing in the metric units.
 */
const MEASURES = {
    press: (u) => (u.psi ? { k: 14.5038, unit: 'psi' } : null),
    vol: (u) => (u.imperial ? { k: 1 / GALLON, unit: 'gal' } : null),
    perVol: (u) => (u.imperial ? { k: GALLON, unit: '/gal' } : null),
};
/** n with 3 significant digits and a space between thousands ('2 900', '43 500'), as the metric option names are. */
function roundName(n) {
    if (!isNum(n)) return '--';
    const a = Math.abs(n), p = a >= 1000 ? Math.pow(10, Math.floor(Math.log10(a)) - 2) : a >= 10 ? 1 : 0.1;
    const r = Math.round(n / p) * p, s = p < 1 ? r.toFixed(1) : String(Math.round(r));
    return s.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}
/** The step of the shown unit: the stored step times k, to one figure of 1, 2 or 5. */
function niceStep(x) {
    const e = Math.pow(10, Math.floor(Math.log10(x))), f = x / e;
    return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * e;
}
/**
 * The row as the driver's units show it, or null when they show it as stored (metric, or no row.measure).
 * Returns { row, show(v), store(shown) }: a choice keeps its stored values and gets option names in the shown unit
 * ('auto' and other words keep theirs); a number row gets its unit, step, decimals and range in the shown unit
 * (row.shown: { step, decimals } overrides them), and 0 or a word passes as it is (Auto).
 */
function rowIn(row, value) {
    const f = row && MEASURES[row.measure], m = f ? f(of(value)) : null;
    if (!m) return null;
    const out = Object.assign({}, row, { unit: m.unit });
    if (row.type === 'choice' || row.options) {
        out.options = (row.options || []).map((o) => (isNum(o[0]) ? [o[0], roundName(o[0] * m.k) + ' ' + m.unit] : o));
        return { row: out, show: (v) => v, store: (v) => v };
    }
    const own = row.shown || {};
    out.step = own.step || niceStep((row.step || 1) * m.k);
    out.decimals = own.decimals != null ? own.decimals : row.steps ? row.decimals : Math.max(0, -Math.floor(Math.log10(out.step) + 1e-9));
    if (isNum(row.min)) out.min = row.min * m.k;
    if (isNum(row.max)) out.max = row.max * m.k;
    // a list of steps keeps its stops, each in the shown unit, so a stored value comes back to the same stop
    if (row.steps) out.steps = row.steps.map((s) => s * m.k);
    if (isNum(row.default)) out.default = row.default * m.k;
    // shown on the step grid, so + and - move from the number on the screen (21.8 psi shows as 22, + gives 23)
    const grid = (x) => (row.steps ? x : Math.round(x / out.step) * out.step);
    return {
        row: out,
        show: (v) => (isNum(v) && v !== 0 ? grid(v * m.k) : v),
        store: (s) => (isNum(s) && s !== 0 ? Math.round(s / m.k * 1e6) / 1e6 : s),
    };
}

/**
 * The note sync for one shared choice. spec: { key, def, options (values), note (file in the data folder), tmp (prefix
 * of the /tmp files) }. Units is one; lib/ui.js shares the Screen layout through the same notes (shared()).
 */
function shared(spec) {
    const KEY = spec.key, DEFAULT = spec.def, NOTE = spec.note, PRE = spec.tmp;
    const ok = (v) => spec.options.indexOf(v) >= 0;
    const norm = (v) => (ok(v) ? v : DEFAULT);
    const tmpRe = new RegExp('^' + PRE.replace(/[-]/g, '\\-') + '-[a-z0-9_]+\\.json$');
    // (each note: { <key>: value, t, app }; inside, a note is { units: value, t } for every shared choice)

    /** A note's content, or null. */
    function readNote(fs, file) {
        try {
            const j = JSON.parse(fs.readFileSync(file, 'utf8'));
            return j && isNum(j.t) && ok(j[KEY]) ? { units: j[KEY], t: j.t } : null;
        } catch (e) { return null; }
    }

    /** Every note this app can read: the /tmp ones and those in the Garage apps' data folders beside this one. */
    function notes(fs, path, dataDir, tmp) {
        const out = [], t = tmp || TMP;
        try { fs.readdirSync(t).forEach((n) => { if (tmpRe.test(n)) { const x = readNote(fs, path.join(t, n)); if (x) out.push(x); } }); } catch (e) { /* no /tmp here */ }
        if (dataDir) {
            const own = path.join(dataDir, NOTE);
            const x = readNote(fs, own);
            if (x) out.push(x);
            // <apps>/<app>/data: the parent of this app's folder holds the others
            const parent = path.dirname(path.dirname(dataDir));
            try {
                fs.readdirSync(parent).forEach((d) => {
                    const f = path.join(parent, d, 'data', NOTE);
                    if (f !== own) { const y = readNote(fs, f); if (y) out.push(y); }
                });
            } catch (e) { /* a folder we cannot look into: the /tmp notes still reach us */ }
        }
        return out;
    }

    /** The newest note, or null. */
    function newest(list) {
        let best = null;
        (list || []).forEach((n) => { if (n && (!best || n.t > best.t)) best = n; });
        return best;
    }

    /** Writes this app's two notes (its data folder and /tmp). id: the app's id (p96_health). */
    function writeNote(fs, path, dataDir, id, units, t, tmp) {
        const body = JSON.stringify({ [KEY]: norm(units), t: t, app: id });
        // the data folder's note on the disk (F215); the /tmp one lives until the head unit restarts: no flush
        const put = (file, keep) => {
            try {
                if (keep) durable.writeWhole(file, body, { mode: 0o644, fs: fs });
                else { const x = file + '.tmp'; fs.writeFileSync(x, body, { mode: 0o644 }); fs.renameSync(x, file); }
                try { fs.chmodSync(file, 0o644); } catch (e) { /* ok */ }
            } catch (e) { /* read-only: the other place still holds it */ }
        };
        if (dataDir) put(path.join(dataDir, NOTE), true);
        if (id && /^[a-z0-9_]+$/.test(id)) put(path.join(tmp || TMP, PRE + '-' + id + '.json'), false);
    }

    /**
     * Keeps this app's Units in step with the other Garage apps. settings: the kit's (get, set, onChange); id: the app's
     * id; dataDir: its data folder. o: { fs, path, tmp, now } for tests. Returns { check() } (check: look at the notes
     * now; done on start and every 30 s by itself unless o.noTimer).
     */
    function sync(settings, id, dataDir, o) {
        o = o || {};
        const fs = o.fs || require('fs'), path = o.path || require('path'), now = o.now || Date.now;
        if (!settings || !settings.get || !settings.set) return { check: () => null };
        let mine = readNote(fs, dataDir ? path.join(dataDir, NOTE) : '') || null, taking = false;
        // a choice made before the setting was shared (Imperial in Datalog or Health) counts, but as the oldest note
        // there can be: any choice made after it in any app wins
        if (!mine && norm(settings.get(KEY)) !== DEFAULT) { mine = { units: norm(settings.get(KEY)), t: 1 }; writeNote(fs, path, dataDir, id, mine.units, 1, o.tmp); }
        if (settings.onChange) {
            settings.onChange((k, v) => {
                if (k !== KEY || taking) return;
                mine = { units: norm(v), t: now() };
                writeNote(fs, path, dataDir, id, mine.units, mine.t, o.tmp);
            });
        }
        const check = () => {
            const n = newest(notes(fs, path, dataDir, o.tmp));
            if (!n || (mine && n.t <= mine.t)) return null;
            mine = n;
            if (norm(settings.get(KEY)) !== n.units) {
                taking = true;
                try { settings.set(KEY, n.units, 'app'); } catch (e) { /* older kit */ }
                taking = false;
            }
            // the choice is kept here too, so it outlives the /tmp note (a restart) and reaches apps that start later
            writeNote(fs, path, dataDir, id, n.units, n.t, o.tmp);
            return n.units;
        };
        check();
        if (!o.noTimer) { try { const h = setInterval(check, SYNC_MS); if (h && h.unref) h.unref(); } catch (e) { /* no timers */ } }
        return { check: check };
    }
    return { norm, notes, newest, writeNote, readNote, sync };
}
const UNITS = shared({ key: KEY, def: DEFAULT, options: OPTIONS.map((o) => o[0]), note: NOTE, tmp: 'p96-units' });
const { notes, newest, writeNote, readNote, sync } = UNITS;

module.exports = { KEY, DEFAULT, OPTIONS, ROW, NOTE, of, norm, notes, newest, writeNote, readNote, sync, shared, rowIn, roundName, MEASURES };
