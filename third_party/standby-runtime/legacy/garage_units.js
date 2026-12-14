// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * units.js - one Units setting for every Paget96 Garage app (T52): Metric, Metric with psi, or Imperial. Values stay
 * metric inside every app; only the screen converts, through of().
 *
 *   const U = require('./garage_units');
 *   const u = U.of(settings.get('units'));   // { imperial, psi, speed(kmh), speedU, dist(km), distU, press(bar),
 *                                            //   pressU, pressD, temp(c), tempU, dtemp(c), torque(nm), torqueU }
 *   U.ROW                                    // the settings row (an app that shows units lists it)
 *
 * Shared: a change in one app reaches the others. The app the user changed it in writes a small note
 * { units, t } twice: into its own data folder (kept over a restart) and into /tmp (one tmpfs for every app, so a
 * running app sees it at once even when the head unit runs each app as its own user and their folders are closed to
 * each other). Every app looks at every note on start and every 30 s and takes the newest one that is newer than its
 * own (sync()). Each app writes only its own files, so no app ever has to write over another app's file.
 */

const KEY = 'units';
const DEFAULT = 'metric';
const OPTIONS = [['metric', 'Метрические'], ['metric_psi', 'Метрические, psi'], ['imperial', 'Английские']];
const ROW = { key: KEY, label: 'Единицы измерения', hint: 'Скорость, расстояние, давление и температура; общая настройка Garage.', type: 'choice', default: DEFAULT, options: OPTIONS };
const NOTE = 'p96-units.json';
const TMP = '/tmp';
const SYNC_MS = 30000;

const isNum = (x) => typeof x === 'number' && isFinite(x);
/** A known value, else the default (an old or broken saved value reads as Metric). */
function norm(v) { return OPTIONS.some((o) => o[0] === v) ? v : DEFAULT; }

/** Converters for the screen. v: the setting's value. Every converter gives null for a missing value. */
function of(v) {
    v = norm(v);
    const imp = v === 'imperial', psi = imp || v === 'metric_psi';
    return {
        value: v, imperial: imp, psi: psi,
        speed: (k) => (isNum(k) ? (imp ? k / 1.609344 : k) : null), speedU: imp ? 'миль/ч' : 'км/ч',
        dist: (km) => (isNum(km) ? (imp ? km / 1.609344 : km) : null), distU: imp ? 'миль' : 'км',
        press: (b) => (isNum(b) ? (psi ? b * 14.5038 : b) : null), pressU: psi ? 'psi' : 'бар', pressD: psi ? 1 : 2,
        temp: (c) => (isNum(c) ? (imp ? c * 9 / 5 + 32 : c) : null), tempU: imp ? '°F' : '°C',
        // a difference of temperatures (no +32)
        dtemp: (c) => (isNum(c) ? (imp ? c * 9 / 5 : c) : null),
        torque: (nm) => (isNum(nm) ? (imp ? nm * 0.737562 : nm) : null), torqueU: imp ? 'lb-ft' : 'Н·м',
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
        const put = (file) => { try { const x = file + '.tmp'; fs.writeFileSync(x, body, { mode: 0o644 }); fs.renameSync(x, file); try { fs.chmodSync(file, 0o644); } catch (e) { /* ok */ } } catch (e) { /* read-only: the other place still holds it */ } };
        if (dataDir) put(path.join(dataDir, NOTE));
        if (id && /^[a-z0-9_]+$/.test(id)) put(path.join(tmp || TMP, PRE + '-' + id + '.json'));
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

module.exports = { KEY, DEFAULT, OPTIONS, ROW, NOTE, of, norm, notes, newest, writeNote, readNote, sync, shared };
