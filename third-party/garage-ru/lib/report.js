// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * report.js - "Send a report" in every Paget96 Garage app (owner, 2026-11-26 19:41 and 19:43, variant A).
 *
 * The car needs no internet and no account: the app shows a QR code with a GitHub "new issue" link whose title and
 * body are already filled in, and the user's phone opens it and sends it from his own GitHub account. Before
 * anything, a screen shows exactly what the link will carry, line by line (lib/ui.js reportPage).
 *
 * What goes in (and nothing else):
 *   the app: name, version, id
 *   iDrive: from the screen the renderer reports (1920 x 720 is iDrive 7, 2880 x 960 is iDrive 8), else "not known"
 *   the head unit's firmware: /etc/os-release-id-dlt (e.g. "BMW MGU P18_23w44.2-1-3 mgu-high"), else os-release
 *   the engine as the app found it on this car (engine.json in the app's data folder, lib/engine.js), never a guess
 *   the settings that differ from their defaults (the rest are default)
 *   the last warnings and errors of the app's log, short (times, levels, the first line of each), a VIN masked
 *   the VIN only when the user ticks it (and only an app that read it from the car can offer it)
 *   the app's own report, when it has one (extra.details: Health its faults, battery, service and tyres), in the
 *   same lines it shows on its own pages, each cleaned and cut like the rest: one format for every app
 * Never: a location, the phone, contacts, names, the full log.
 *
 * The link has to stay small enough for a phone camera to read the code from the car's screen: version 15 at most
 * (77 modules). The log lines are dropped first, oldest first, until it fits; the car facts never are, and the body
 * says when the log was shortened.
 *
 *   const R = require('./garage_report');               // lib/report.js in the repo
 *   const rep = R.forApp(ctx, { vin: () => vin });     // in start(); then rep.open() from the Settings page
 *   rep.facts, rep.built ({ title, lines, url, qr }), rep.step ('explain' | 'qr'), rep.vin (ticked)
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */
function lib(name) {
    try { return require('./garage_' + name); }       // inside a built app
    catch (e) { return require('./' + name); }         // in the repo (tests, tools)
}
const QR = lib('qr');

const NEW_ISSUE = 'https://github.com/Paget96/Paget96-Garage/issues/new';
const MAX_VERSION = 15;          // 77 modules: what a phone camera reads reliably from the car's screen
const LOG_LINES = 6;             // the newest warnings and errors offered at most
const LINE_MAX = 90;             // characters a body line keeps (the screen shows each on one line)
const DETAIL_LINES = 14;         // the app's own report lines offered at most
const VIN_RE = /\b[A-HJ-NPR-Z0-9]{17}\b/g;

/* ---------- what the app knows ---------- */

/** iDrive generation from the screen size the renderer reports, or null. */
function idriveOf(screen) {
    if (!screen || !screen.w) return null;
    if (screen.w === 1920 && screen.h === 720) return 'iDrive 7';
    if (screen.w === 2880 && screen.h === 960) return 'iDrive 8';
    return 'screen ' + screen.w + ' x ' + screen.h;
}

/** The head unit's firmware line, from the files it keeps (read only), or null. */
function firmwareOf(fs, etc) {
    etc = etc || '/etc';
    try {
        const t = String(fs.readFileSync(etc + '/os-release-id-dlt', 'utf8')).split('\n')[0].trim();
        if (t) return t;
    } catch (e) { /* not there */ }
    try {
        const m = /^PRETTY_NAME=["']?([^"'\n]*)/m.exec(String(fs.readFileSync(etc + '/os-release', 'utf8')));
        if (m && m[1].trim()) return m[1].trim();
    } catch (e) { /* not there */ }
    return null;
}

/** The engine in words from facts lib/engine.js found on this car, or null when nothing was found. */
function engineOf(E, facts) {
    if (!facts || !Object.keys(facts).length) return null;
    const p = E.profile(facts), bits = [];
    if (p.fuel) bits.push(p.hybrid ? p.fuel + ' hybrid' : p.fuel);
    if (!p.engine) return bits.concat(['no engine']).join(', ');
    bits.push(p.cylinders ? p.cylinders + ' cylinders' : 'cylinders not found');
    if (p.units === 2) bits.push('two engine units');
    if (facts.index) bits.push('engine unit index ' + facts.index);
    if (p.turbos) bits.push(p.turbos === 2 ? 'two turbos' : 'one turbo');
    if (p.filter) bits.push(E.filterName(p));
    return bits.join(', ');
}

/** Settings that differ from their defaults: [[key, value]] in the order of the app's list. */
function changedSettings(schema, get) {
    const out = [];
    (schema || []).forEach((s) => {
        if (!s || !s.key || s.key.charAt(0) === '_') return;
        const v = get(s.key);
        if (v === undefined || v === null || String(v) === String(s.default)) return;
        out.push([s.key, v]);
    });
    return out;
}

/** Text without control characters, a VIN masked, cut to n characters. */
function clean(s, n) {
    let t = String(s == null ? '' : s).replace(/[\x00-\x1f\x7f]/g, ' ').replace(VIN_RE, '<VIN>').replace(/\s+/g, ' ').trim();
    if (n && t.length > n) t = t.slice(0, n - 3).replace(/\s+\S*$/, '') + '...';
    return t;
}

/**
 * A stack line's place as "file.js:line" ("    at f (/data/apps/x/main.js:120:7)" -> "main.js:120"), or null for
 * any other line and for Node's own frames (node:..., internal/..., a name without a folder such as events.js).
 */
function frameOf(ln) {
    const m = /^\s+at (?:.*?\()?([^()\s]+?):(\d+):\d+\)?\s*$/.exec(String(ln));
    if (!m || /^(node:|internal[\/\\])/.test(m[1]) || !/[\/\\]/.test(m[1])) return null;
    return m[1].replace(/^.*[\/\\]/, '') + ':' + m[2];
}

/**
 * The app log's warnings and errors: { warn, error, lines: ['hh:mm ERROR text (at main.js:120, model.js:40)', ...]
 * (newest last, at most max) }. Lines are "<ISO time> <LEVEL> <text>" (kit/mgu.js fileLog); of a stack's further
 * lines (no time) only the first two places in the app's files are kept, on the error's line.
 */
function logSummary(text, max) {
    const out = { warn: 0, error: 0, lines: [] };
    let err = null;      // the error line a stack's first frames are added to: { i, line, at: [] }
    String(text || '').split('\n').forEach((ln) => {
        const m = /^(\d{4}-\d\d-\d\dT(\d\d:\d\d):\d\d(?:\.\d+)?Z?) (\w+) (.*)$/.exec(ln);
        if (!m) {
            // where it failed (F348): the first two frames of the app's own code, as "main.js:120"
            const at = err && err.at.length < 2 ? frameOf(ln) : null;
            if (at) { err.at.push(at); out.lines[err.i] = err.line + ' (at ' + err.at.join(', ') + ')'; }
            return;
        }
        err = null;
        if (!/^(WARN|ERROR|FATAL|SDK_WARN|SDK_ERROR)$/.test(m[3])) return;
        const bad = m[3] !== 'WARN' && m[3] !== 'SDK_WARN';
        if (bad) out.error++; else out.warn++;
        const line = m[2] + ' ' + (bad ? 'ERROR' : 'WARN') + ' ' + clean(m[4], 56);
        out.lines.push(line);
        if (bad) err = { i: out.lines.length - 1, line: line, at: [] };
    });
    out.lines = out.lines.slice(-(max || LOG_LINES));
    return out;
}

/* ---------- the issue ---------- */

/**
 * The facts a report carries. o = { spec (app.json), get(key) (a setting), screen, firmware, engine (words or null),
 * logText, vin }.
 */
function collect(o) {
    const spec = o.spec || {};
    return {
        app: (spec.title || spec.name || spec.id || 'app') + ' ' + (spec.version || '?') + ' (' + (spec.id || '?') + ')',
        name: spec.title || spec.name || spec.id || 'app',
        version: spec.version || '?',
        idrive: idriveOf(o.screen),
        firmware: o.firmware || null,
        engine: o.engine || null,
        changed: changedSettings(spec.settings, o.get || (() => undefined)),
        log: logSummary(o.logText, LOG_LINES),
        vin: o.vin && /^[A-HJ-NPR-Z0-9]{17}$/.test(o.vin) ? o.vin : null,
        display: o.display ? clean(o.display, 300) : null,
        page: o.page ? clean(o.page, 220) : null,
        details: detailsOf(o.details),
    };
}

/** The app's own report lines (an array or a text), cleaned, empty ones dropped, at most DETAIL_LINES. */
function detailsOf(d) {
    if (!d) return [];
    const list = Array.isArray(d) ? d : String(d).split('\n');
    return list.map((x) => clean(x, LINE_MAX)).filter((x) => x).slice(0, DETAIL_LINES);
}

/** The firmware's short name: the train in the line (e.g. P18_23w44.2-1-3), else the line. */
function firmwareShort(fw) {
    const m = /\b[A-Z]\d\d_\d\dw\d\d[\w.\-]*/.exec(String(fw || ''));
    return m ? m[0] : clean(fw || '', 40);
}

/**
 * The body's lines for these facts: logN log lines (the newest), the VIN only when vin is true. Short on purpose:
 * every byte makes the code bigger, and a colon or a comma takes three in a link.
 */
function bodyLines(f, opts) {
    opts = opts || {};
    const L = [];
    L.push('What happened:');
    L.push('');
    L.push('');
    L.push('App: ' + f.name + ' ' + f.version);
    L.push((f.idrive || 'iDrive not known') + ', firmware ' + (f.firmware ? firmwareShort(f.firmware) : 'not known'));
    L.push('Engine: ' + (f.engine || 'not found yet'));
    if (f.display) L.push('Display: ' + f.display);
    if (f.page) L.push('Whole page: ' + f.page);
    if (opts.vin && f.vin) L.push('VIN: ' + f.vin);
    const set = f.changed.map((c) => c[0] + '=' + c[1]).join(', ');
    L.push('Settings: ' + (set ? clean(set, LINE_MAX - 10) : 'all default'));
    const det = f.details || [], dn = opts.detailN == null ? det.length : Math.min(opts.detailN, det.length);
    if (det.length) {
        L.push(f.name + ' report' + (dn < det.length ? ' (' + (det.length - dn) + ' lines left out to fit)' : '') + ':');
        det.slice(0, dn).forEach((x) => L.push('  ' + x));
    }
    const lg = f.log, n = opts.logN == null ? lg.lines.length : Math.min(opts.logN, lg.lines.length);
    if (!lg.warn && !lg.error) L.push('Log: no warnings or errors');
    else {
        L.push('Log: ' + lg.error + (lg.error === 1 ? ' error, ' : ' errors, ') + lg.warn + (lg.warn === 1 ? ' warning' : ' warnings') +
            (n < lg.lines.length ? (n ? ' (the newest ' + n + ', shortened to fit)' : ' (lines left out to fit)') : ''));
        lg.lines.slice(lg.lines.length - n).forEach((x) => L.push(x));
    }
    return L;
}

/** URL encoding for a query value: spaces as "+", the rest percent encoded (UTF-8). */
function enc(s) { return encodeURIComponent(s).replace(/%20/g, '+'); }
function urlFor(title, lines) {
    return NEW_ISSUE + '?title=' + enc(title) + '&body=' + enc(lines.join('\n'));
}
function titleOf(f) { return 'Report from ' + f.name + ' ' + f.version; }

/**
 * The report as the code will carry it: { title, lines, url, qr, ecl, logN, trimmed }, version 15 at most. Level M when
 * it all fits, else level L; log lines go first (the oldest first), the car facts never.
 */
function build(f, opts) {
    opts = opts || {};
    const title = titleOf(f), all = f.log.lines.length, dAll = (f.details || []).length;
    // level M when everything fits it (it reads through glare better), else level L with the newest log lines it holds,
    // then the app's own report from its end (its first lines say the most), the car facts never
    const tries = [['M', all, dAll]];
    for (let n = all; n >= 0; n--) tries.push(['L', n, dAll]);
    for (let d = dAll - 1; d >= 0; d--) tries.push(['L', 0, d]);
    for (let i = 0; i < tries.length; i++) {
        const ecl = tries[i][0], n = tries[i][1], d = tries[i][2];
        const lines = bodyLines(f, { vin: opts.vin, logN: n, detailN: d }), url = urlFor(title, lines);
        if (Buffer.byteLength(url, 'utf8') <= QR.capacity(MAX_VERSION, ecl)) {
            return { title: title, lines: lines, url: url, ecl: ecl, logN: n, detailN: d, trimmed: n < all || d < dAll, qr: QR.encode(url, { ecl: ecl, maxVersion: MAX_VERSION }) };
        }
    }
    // the facts alone do not fit at version 15 (cannot happen with the lines cut as they are): the smallest code there is
    const lines = bodyLines(f, { vin: opts.vin, logN: 0, detailN: 0 }), url = urlFor(title, lines);
    return { title: title, lines: lines, url: url, ecl: 'L', logN: 0, detailN: 0, trimmed: all > 0 || dAll > 0, qr: QR.encode(url, { ecl: 'L' }) };
}

/* ---------- the log page ---------- */

const LOG_VIEW = 200;            // the newest entries the Log page keeps
/**
 * The app log for the Log page (owner, 2026-11-27 01:34): every entry, newest first, [{ ms, level, text }] with level
 * 'info' | 'warn' | 'error'. Lines are "<ISO time> <LEVEL> <text>"; a stack's further lines (no time) are dropped,
 * a VIN masked, each text cut to 160 characters.
 */
function logEntries(text, max) {
    const out = [];
    String(text || '').split('\n').forEach((ln) => {
        const m = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z?) (\S+) (.*)$/.exec(ln);
        if (!m) return;
        const ms = Date.parse(m[1]);
        if (!(ms > 0)) return;
        const lv = /ERROR|FATAL/.test(m[2]) ? 'error' : /WARN/.test(m[2]) ? 'warn' : 'info';
        out.push({ ms: ms, level: lv, text: clean(m[3], 160) });
    });
    return out.slice(-(max || LOG_VIEW)).reverse();
}

/* ---------- the flow an app keeps ---------- */

/**
 * The state of the report screens. gather() returns the facts' sources (collect()'s argument) at the moment the
 * user opens it. Steps: 'explain' (what goes in, Make QR code or Cancel) and 'qr' (the code and how to send it).
 * active() is false once the page was not drawn for a while (the user left Settings), so it opens fresh next time.
 */
class Flow {
    constructor(gather, logFiles) {
        this.gather = gather;
        this.logFiles = logFiles || null;      // () -> [older file, newer file] of the app log
        this.log = null;                       // the Log page: { entries, only ('all' | 'problems'), page }
        this.isOpen = false;
        this.step = 'explain';
        this.vin = false;
        this.seen = 0;
        this.facts = null;
        this.built = null;
    }
    open() {
        this.facts = collect(this.gather());
        this.vin = false;
        this.step = 'explain';
        this.built = build(this.facts, { vin: false });
        this.isOpen = true;
        this.seen = Date.now();
    }
    active() { return this.isOpen && Date.now() - this.seen < 1500; }
    drawn() { this.seen = Date.now(); }
    toggleVin() { this.vin = !this.vin && !!(this.facts && this.facts.vin); this.built = build(this.facts, { vin: this.vin }); }
    makeQr() { this.step = 'qr'; }
    back() { if (this.step === 'qr') this.step = 'explain'; else this.close(); }
    /** The Log page: the app log read now, newest first. */
    openLog() {
        const fs = require('fs');
        let text = '';
        (this.logFiles ? this.logFiles() : []).forEach((f) => { try { text += fs.readFileSync(f, 'utf8'); } catch (e) { /* none yet */ } });
        this.log = { entries: logEntries(text), only: this.log ? this.log.only : 'all', page: 0 };
        this.step = 'log'; this.isOpen = true; this.seen = Date.now();
    }
    /** Empties the app log (both files); the page shows it empty. */
    clearLog() {
        const fs = require('fs');
        (this.logFiles ? this.logFiles() : []).forEach((f) => { try { fs.writeFileSync(f, ''); } catch (e) { /* not there */ } });
        if (this.log) { this.log.entries = []; this.log.page = 0; }
    }
    close() { this.isOpen = false; this.step = 'explain'; }
}

/**
 * A Flow for an app: reads what it needs from ctx (spec, settings, the data folder, the log, the renderer's screen).
 * extra = { vin() (the VIN the app read from the car, or null), engineFacts() (else engine.json in the data folder),
 *   details() (the app's own report: lines or a text, or null) }.
 */
function forApp(ctx, extra) {
    extra = extra || {};
    const fs = require('fs'), path = require('path');
    const E = lib('engine');
    const logFiles = () => { const f = path.join(ctx.dataDir || '.', ((ctx.spec || {}).id || 'app') + '.log'); return [f + '.1', f]; };
    return new Flow(() => {
        const spec = ctx.spec || {};
        let logText = '';
        const file = path.join(ctx.dataDir || '.', (spec.id || 'app') + '.log');
        [file + '.1', file].forEach((f) => { try { logText += fs.readFileSync(f, 'utf8'); } catch (e) { /* none yet */ } });
        let facts = null;
        try { facts = extra.engineFacts ? extra.engineFacts() : null; } catch (e) { facts = null; }
        if (!facts) { try { facts = JSON.parse(fs.readFileSync(path.join(ctx.dataDir || '.', 'engine.json'), 'utf8')).facts || null; } catch (e) { facts = null; } }
        const d = ctx.display, screen = d && d.gpu && d.gpu.ready ? d.gpu.screen : null;
        let vin = null;
        try { vin = extra.vin ? extra.vin() : null; } catch (e) { vin = null; }
        // how the page is drawn (the renderer's mode, its box, the placement, the HMI's back column ours or not): what a
        // report needs for a layout or a black screen on the car (2026-12-04)
        let display = null;
        try {
            const g = d && d.gpu, pl = d && d.place;
            const bx = g && (g.mode === 'full' ? g.fullBox : g.embedBox);
            if (g) display = (g.p96 ? 'p96-renderd ' : '') + (g.mode || '?') + (bx ? ' ' + bx.w + 'x' + bx.h + '@' + bx.x + ',' + bx.y : '') +
                (pl ? ', scale ' + pl.scale + ' ox ' + pl.ox + (pl.fullEmbed ? ' whole' : pl.embed ? ' embed' : '') : '') +
                (pl && pl.full ? ', back column ' + (pl.fullEmbed ? 'ours' : 'HMI') : '') + (g.lastError ? ', renderer refused: ' + g.lastError : '') + (g.stats ? ', ' + g.stats.fps + ' fps ' + (g.stats.avgUs / 1000).toFixed(1) + ' ms' + (g.stats.zeroCopy === false ? ' readback' : g.stats.zeroCopy ? ' zero-copy' : '') : '');
        } catch (e) { display = null; }
        let page = null;
        // p96-renderd's whole-screen page: why it is not offered (its template made at install, put in at boot,
        // renderer/systemd/p96-renderd-hmi.sh), read from the files that script leaves (2026-12-04: the car stayed on layer)
        try {
            const ex = (p) => { try { fs.statSync(p); return true; } catch (e) { return false; } };
            const H = '/var/opt/p96-renderd/hmi', F = 'LT_State_A4A_StockExchange.pbw';
            if (ex('/var/opt/p96-renderd')) {
                let strikes = '';
                try { strikes = fs.readFileSync(H + '/strikes', 'utf8').trim(); } catch (e) { strikes = '-'; }
                page = 'made ' + (ex(H + '/' + F) ? 'yes' : 'no') + ', strikes ' + strikes +
                    ', in ' + (ex('/run/mgu-render/hmi-widget/' + F) ? 'yes' : 'no') + ', marker ' + (ex('/run/p96-renderd-hmi/hmi-template') ? 'yes' : 'no') +
                    ', store widgets ' + (ex('/run/mgu-render/hmi-widget') ? 'yes' : 'no');
                // the boot script's own last word (time, why it stopped); none means the unit did not run since install
                let boot = '';
                try { boot = fs.readFileSync(H + '/boot', 'utf8').trim().replace(/^\d+ /, ''); } catch (e) { boot = 'never ran'; }
                page += ', boot: ' + boot;
            }
        } catch (e) { /* none */ }
        // the app's memory, and the head unit's free memory: a black screen from too little memory shows here
        try {
            const os = require('os');
            // available, not free: Linux counts its file cache as used, so free said 55 MB on a head unit with 1.8 GB
            // available (owner 2026-12-04 04:32, the car's own System Manager)
            let avail = null;
            try { const m = /MemAvailable:\s+(\d+)/.exec(fs.readFileSync('/proc/meminfo', 'utf8')); if (m) avail = Number(m[1]) * 1024; } catch (e) { avail = null; }
            const load = os.loadavg ? os.loadavg()[0] : null;
            display = (display ? display + ', ' : '') + 'app ' + Math.round(process.memoryUsage().rss / 1048576) + ' MB, available ' +
                Math.round((avail != null ? avail : os.freemem()) / 1048576) + ' of ' + Math.round(os.totalmem() / 1048576) + ' MB' +
                (load != null ? ', load ' + load.toFixed(1) + ' on ' + os.cpus().length + ' cores' : '') + topCpu(fs);
        } catch (e) { /* none */ }
        let details = null;
        try { details = extra.details ? extra.details() : null; } catch (e) { details = null; }
        return { spec: spec, get: (k) => ctx.settings.get(k), screen: screen, firmware: firmwareOf(fs), engine: engineOf(E, facts), logText: logText, vin: vin, display: display, page: page, details: details };
    }, logFiles);
}

/**
 * The busiest processes on the head unit, by their average CPU since they started (F106: load 15.7 on 4 cores, and
 * no way to tell which app). ", top: datalog 38%, renderd 22%, hud 9%" or "" where /proc cannot be read.
 */
function topCpu(fs) {
    try {
        const hz = 100, up = Number(fs.readFileSync('/proc/uptime', 'utf8').split(' ')[0]);
        const rows = [];
        fs.readdirSync('/proc').forEach((d) => {
            if (!/^\d+$/.test(d)) return;
            try {
                const st = fs.readFileSync('/proc/' + d + '/stat', 'utf8'), r = st.slice(st.lastIndexOf(')') + 2).split(' ');
                const cpu = (Number(r[11]) + Number(r[12])) / hz, age = up - Number(r[19]) / hz;
                if (!(age > 30) || !(cpu > 0)) return;
                let name = st.slice(st.indexOf('(') + 1, st.lastIndexOf(')'));
                const cmd = fs.readFileSync('/proc/' + d + '/cmdline', 'utf8').split('\0').join(' ');
                const m = /p96_[a-z]+|p96-renderd|mgu-renderd|idrive7-renderd|store/.exec(cmd);
                if (m) name = m[0].replace('p96_', '');
                rows.push({ name: name, pct: Math.round(cpu / age * 100) });
            } catch (e) { /* gone, or not ours to read */ }
        });
        rows.sort((a, b) => b.pct - a.pct);
        const top = rows.filter((r) => r.pct >= 2).slice(0, 5);
        return top.length ? ', top: ' + top.map((r) => r.name + ' ' + r.pct + '%').join(' ') : '';
    } catch (e) { return ''; }
}

module.exports = { frameOf, logEntries, NEW_ISSUE, MAX_VERSION, idriveOf, firmwareOf, firmwareShort, engineOf, changedSettings, logSummary, clean, collect, detailsOf, bodyLines, urlFor, build, Flow, forApp };
