// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * coding.js - Lights reads the lighting units' coding, reads only (owner, 2026-12-01 16:32: "alat koji sve cita", and
 * "bekapovi moraju da postoje za sve izmene koje se rade").
 *
 * Why: the Outside page's settings (rear fogs, indicator taps, lights fully off, rear lights with the DRL, DRL
 * brightness) live in the coding of the body controller and the headlight units, at places that differ by unit and
 * by coding version. Before Lights may show "the car now", let alone change one, it needs this car's coding read once.
 *
 * What it reads, with UDS 22 (ReadDataByIdentifier) only, never anything that writes:
 *   - SVK (F101): the unit's software, the coding version (CAFD) included, so the records can be matched later
 *   - the coding records 3000 to 3FFF: every identifier that answers (most of the range answers "out of range")
 * from the body controller (40), the left and right headlight units (43, 44) and the engine unit (12).
 *
 * Every read is kept: saveDump() writes it to the app's data folder as coding/<date time>.json and never overwrites
 * or deletes one. That file is the backup every later change must start from (a write, when it comes, reads the coding
 * again first, keeps that copy too, and offers an undo to it).
 *
 * To get it out of the car without a cable: codesOf() turns a read into QR codes (the text compressed, cut into
 * pieces, "P96COD <i>/<n> <crc>" on each), the phone photographs them, tools/coding_decode.py joins them again.
 *
 * Node 8: no optional chaining, no object spread.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// the engine unit too (owner 2026-12-10): start-stop and its memory live in its coding (BimmerCode's two options); its
// place is found by a read before and after the owner changes it in a coding app (diffDumps), never guessed
const UNITS = [[0x40, 'Body controller'], [0x43, 'Left headlight'], [0x44, 'Right headlight'], [0x12, 'Engine unit']];
const FIRST = 0x3000, LAST = 0x3FFF, SVK = 0xF101;
const FAILED = { failed: true };
const hex = (n, w) => ('0000' + n.toString(16).toUpperCase()).slice(-(w || 2));
const hexBytes = (a) => Array.prototype.map.call(a, (b) => hex(b)).join('');

/*
 * What was found once is kept (owner, 2026-12-09 00:03): the map, coding-map.json in the app's folder. For each unit the
 * identifiers that answered, how far the search came (next) and whether it reached the end (done). The next read asks the
 * identifiers known, and searches on only where it stopped. A unit with other software or coding (another SVK) is searched anew.
 * A read that went on after the car was switched off says nothing about what did not answer (owner, 2026-12-09 00:50: 1903
 * silent and both headlights, shown as Done): silence never counts as searched.
 */
const MAP = 'coding-map.json', MAP_V = 2;
const MANY = 8;                 // identifiers in one request, where the unit answers with those it has
const GAP = 2048, EMPTY = 1024; // a search ends this long after the last record, or with nothing at all in the first ones
const YIELD_MS = 10000;          // an ask waits for the cabin's colour writes at most this long
const SILENT = 12;              // so many without any answer in a row: is the unit still there?

function loadMap(dir) {
    let m = null;
    try { m = JSON.parse(fs.readFileSync(path.join(dir, MAP), 'utf8')); } catch (e) { /* none yet */ }
    if (m && m.units && typeof m.units === 'object') {
        // a map from before v 2 may call a unit searched that had fallen asleep: what it found stays, the search is done again
        if (m.v !== MAP_V) { Object.keys(m.units).forEach((k) => { m.units[k].done = false; m.units[k].next = FIRST; }); m.v = MAP_V; }
        return m;
    }
    // no map yet, but a read that came to its end: what it found is the map
    m = { v: MAP_V, units: {} };
    const last = listDumps(dir).filter((d) => d.found > 0)[0];
    try {
        const j = last && JSON.parse(fs.readFileSync(last.file, 'utf8'));
        if (j && j.complete) Object.keys(j.units).forEach((k) => {
            const u = j.units[k], dids = Object.keys(u.records || {}).map((x) => parseInt(x, 16));
            if (u.svk && dids.length) m.units[k] = { svk: u.svk, session: u.session || 'default', dids: dids, next: u.silent >= SILENT ? FIRST : LAST + 1, done: !(u.silent >= SILENT) };
        });
    } catch (e) { /* searched anew */ }
    return m;
}
function saveMap(dir, map) {
    const f = path.join(dir, MAP);
    try { fs.writeFileSync(f + '.tmp', JSON.stringify(map)); fs.renameSync(f + '.tmp', f); return true; } catch (e) { return false; }
}

/**
 * A reader over diag.physical(). o: { map (loadMap), keep(map) (called as the search goes on), away() (true: the car is locked
 * and left, or the words for another reason; the read stops), yieldTo() (true: Lights is writing colours, the next ask waits), full (true: everything from the beginning) }. read.run() goes through every unit; read.stop()
 * ends it at the next request. read.state: { running, unit, done, total, found, errors, note, dump, full }.
 */
function reader(diag, log, o) {
    o = o || {};
    const SPAN = LAST - FIRST + 1, map = o.map || { v: MAP_V, units: {} }, keep = o.keep || (() => {});
    const st = { running: false, unit: null, done: 0, total: 1, found: 0, errors: 0, note: null, dump: null, units: [], full: !!o.full, plan: [], did: null, phase: null, t0: null, d0: 0 };
    let stop = false, why = null;
    // everything from the beginning, to the very end of the range; what is known stays, so stopping it loses nothing
    if (o.full) Object.keys(map.units).forEach((k) => { const m = map.units[k]; m.next = FIRST; m.done = false; m.full = true; if (!m.dids.length) m.session = 'default'; });
    const halted = () => { const w = !stop && o.away && o.away(); if (w) { stop = true; why = typeof w === 'string' ? w : 'Stopped: the car was locked and left. Read now goes on from here'; } return stop; };
    const bytes = (dids) => dids.reduce((a, d) => a.concat([d >> 8, d & 255]), []);
    // only this read's answer (another app may read the same unit): one of its identifiers echoed, or a refusal of 22
    const echo = (dids) => (u) => (u[0] === 0x62 && dids.indexOf((u[1] << 8) | u[2]) >= 0) || (u[0] === 0x7F && u[1] === 0x22);
    let lastErr = null;
    // one ask never waits more than ASK_MS, whatever the transport does (the read stood at 68 % for good after the app
    // was left and opened again, owner 2026-12-04 03:21); a transport that throws is waited for and asked again
    const ASK_MS = 5000;
    const within = (p, ms) => new Promise((res, rej) => { const tm = setTimeout(() => rej(new Error('no answer in ' + ms / 1000 + ' s')), ms); p.then((v) => { clearTimeout(tm); res(v); }, (e) => { clearTimeout(tm); rej(e); }); });
    async function ask(addr, dids) {
        for (let tries = 0; ; tries++) {
            const r = await ask1(addr, dids);
            if (r !== FAILED || tries >= 4 || halted()) return r === FAILED ? null : r;
            st.note = 'Waiting for the car to answer again';
            await new Promise((res) => setTimeout(res, o.waitMs || 2000));
            st.note = null;
        }
    }
    /** -> { data } (one asked: its bytes), { some: true } (several asked: the unit has at least one), { nrc }, null or FAILED */
    async function ask1(addr, dids) {
        // the cabin's colours go first (owner 2026-12-11 23:05: the drive mode colours did not change while a read ran):
        // both use the one link to the body controller, and a colour waited behind every ask of the read. While Lights
        // writes, the read waits, at most YIELD_MS an ask, so a show that never stops cannot hold the read for good
        if (o.yieldTo) for (const end = Date.now() + YIELD_MS; o.yieldTo() && Date.now() < end && !stop;) await new Promise((res) => setTimeout(res, 50));
        st.at = Date.now();
        try {
            const r = await within(diag.physical(addr, 0x22, bytes(dids), 600, echo(dids)), ASK_MS);
            if (r && r[0] === 0x62) return dids.length > 1 ? { some: true } : { data: hexBytes(r.slice(3)) };
            if (r && r[0] === 0x7F) return { nrc: r[2] };
            return null;
        } catch (e) { st.errors++; lastErr = String((e && e.message) || e).slice(0, 60); return FAILED; }
    }
    // the extended diagnostic session (10 03): some units give their coding records only there. It reads nothing and
    // changes nothing in the coding; the unit falls back to its default session by itself a few seconds after
    async function extended(addr) {
        try { const r = await diag.physical(addr, 0x10, [0x03], 1500, (u) => u[0] === 0x50 || (u[0] === 0x7F && u[1] === 0x10)); return !!(r && r[0] === 0x50); }
        catch (e) { return false; }
    }
    const tester = (addr) => diag.physical(addr, 0x3E, [0x80], 500).catch(() => null);   // keeps the session open, no answer wanted
    const svkOf = async (addr) => { const r = await ask1(addr, [SVK]); return r === FAILED ? null : r; };
    /**
     * Does the unit answer several identifiers at once with those it has? Only then does a refusal of MANY mean that none of
     * them is there. Found out with one it surely has beside one it surely refuses.
     */
    async function takesMany(addr, refused) {
        for (const d of [0xF186, 0xF150, SVK]) {
            const one = await ask(addr, [d]);
            if (!one || !one.data) continue;
            const two = await ask(addr, [d, refused]);
            return !!(two && two.some);
        }
        return false;
    }
    /*
     * A unit that stops answering. With the ignition off that is the car asleep; with the car saying its ignition is on
     * (o.carOn) it is not (owner 2026-12-09 21:38: the engine ran through a car wash, the screen said the car was off): the
     * read stops with what went wrong, st.retry set, and the app starts it again by itself a little later.
     */
    const asleep = (name) => {
        stop = true;
        if (why) return;
        if (o.carOn && o.carOn()) { st.retry = true; why = name + ' did not answer' + (lastErr ? ' (' + lastErr + ')' : '') + ', with the ignition on. Read again by itself in a moment'; }
        else why = name + ' stopped answering. Switch the ignition on, Read now goes on from here';
    };
    async function readUnit(u) {
        const k = hex(u[0]), unit = { name: u[1], svk: null, records: {}, silent: 0, refused: {}, session: 'default' };
        // what the page shows of this unit (owner 2026-12-11 23:12: what is read now, what is left, how long it takes)
        const p = st.plan.filter((x) => x.k === k)[0] || { k: k, name: u[1] };
        p.state = 'asking'; p.base = st.done; p.total = share(k); p.found = 0; st.did = null; st.phase = 'svk';
        let s = await svkOf(u[0]);
        if (!s && !halted()) s = await svkOf(u[0]);   // once more: a unit may wake slowly
        // the body controller, which every car has: the one link may be busy a few seconds, so asked a few more times
        for (let i = 0; i < 3 && !s && u[0] === UNITS[0][0] && !halted(); i++) { await new Promise((res) => setTimeout(res, o.waitMs || 2000)); s = await svkOf(u[0]); }
        // a unit that does not answer its SVK is not in this car (or asleep): its range is not asked
        if (!s) {
            // ... unless the whole car is: every car has a body controller, and it answered when the read began
            const car = u[0] !== UNITS[0][0] && !halted() ? await svkOf(UNITS[0][0]) : null;
            if (!halted() && !car) asleep('The car');
            if (stop) { unit.unread = true; unit.why = st.retry ? 'no answer' + (lastErr ? ' (' + lastErr + ')' : '') : 'the car was off'; }
        }
        if (!s) { unit.missing = true; unit.error = lastErr; st.done += share(k); p.state = unit.unread ? 'stopped' : 'missing'; return unit; }
        if (s.data) unit.svk = s.data;
        const was = map.units[k], plan = share(k), end = st.done + plan;
        const m = was && was.svk === unit.svk ? was : (map.units[k] = { svk: unit.svk, session: 'default', dids: [], next: FIRST, done: false, full: !!o.full });
        if (m !== was) { st.total += SPAN - plan; p.total = SPAN; }
        const note = (a, did) => {
            if (a && a.data) {
                if (!unit.records[hex(did, 4)]) { st.found++; p.found++; }
                unit.records[hex(did, 4)] = a.data;
                if (m.dids.indexOf(did) < 0) { m.dids.push(did); m.dids.sort((x, y) => x - y); }
                return true;
            }
            if (a && a.nrc != null) unit.refused[hex(a.nrc)] = (unit.refused[hex(a.nrc)] || 0) + 1; else unit.silent++;
            return false;
        };
        let asked = 0;
        const beat = async () => { if (unit.session === 'extended' && (++asked & 15) === 0) await tester(u[0]); };
        unit.session = m.session;
        p.state = 'known'; st.phase = 'known';
        if (m.session === 'extended') await extended(u[0]);
        // what is known already, read again: its value may have changed
        let off = 0;
        for (const did of m.dids.slice()) {
            if (halted()) break;
            st.did = did;
            const a = await ask(u[0], [did]);
            off = a === null ? off + 1 : 0;
            if (off >= 3 && !(await svkOf(u[0]))) { asleep(u[1]); break; }
            note(a, did); st.done++; await beat();
        }
        let many = null, quiet = 0, from = 0, saved = Date.now();
        async function search() {
            p.state = 'search'; st.phase = 'search';
            while (m.next <= LAST && !halted()) {
                st.did = m.next;
                const last = m.dids.length ? m.dids[m.dids.length - 1] : -1;
                if (!m.full && (last >= 0 ? m.next - last > GAP : m.next - FIRST >= EMPTY)) { unit.endedAt = hex(m.next - 1, 4); break; }
                const dids = [];
                for (let d = m.next; d <= LAST && dids.length < (many ? MANY : 1); d++) dids.push(d);
                let a = await ask(u[0], dids);
                await beat();
                if (a === null) {
                    // the ignition off, the unit asleep: its silence says nothing about its records
                    if (!quiet++) from = m.next;
                    if ((dids.length > 1 || quiet >= SILENT) && !(await svkOf(u[0]))) {
                        asleep(u[1]);
                        break;
                    }
                } else quiet = 0;
                if (dids.length > 1 && !(a && a.nrc === 0x31)) {
                    // some of them are there (or the unit said something else): one by one
                    for (const d of dids) {
                        if (halted()) break;                  // asked again next time, from the first of them
                        a = await ask(u[0], [d]); await beat();
                        note(a, d);
                        m.next = d + 1; st.done++;
                    }
                } else {
                    if (dids.length > 1) unit.refused['31'] = (unit.refused['31'] || 0) + dids.length;
                    else note(a, dids[0]);
                    m.next = dids[dids.length - 1] + 1; st.done += dids.length;
                    if (many === null && a && a.nrc === 0x31) many = await takesMany(u[0], dids[0]);
                }
                if (Date.now() - saved > 10000) { saved = Date.now(); keep(map); }
            }
            // (what was silent just before the stop is asked again)
            if (stop) { if (quiet) m.next = from; } else m.done = true;
        }
        if (!m.done && !stop) {
            await search();
            // nothing given in the default session: once more in the extended one (2026-12-04, the owner's G20 read 0)
            if (!stop && !m.dids.length && m.session === 'default' && await extended(u[0])) {
                m.session = unit.session = 'extended'; m.next = FIRST; m.done = false; unit.refused = {}; unit.silent = 0; unit.endedAt = undefined;
                many = null; quiet = 0; st.done -= Math.min(st.done, SPAN); p.base = Math.min(p.base, st.done);
                await search();
            }
        }
        keep(map);
        if (!stop) st.done = m === was ? end : end + SPAN - plan;
        p.state = stop ? 'stopped' : 'done'; st.did = null;
        return unit;
    }
    /** How many identifiers a unit still has to be asked for. */
    const share = (k) => { const m = map.units[k]; return !m ? SPAN : m.dids.length + (m.done ? 0 : LAST + 1 - m.next) || 1; };
    async function run() {
        if (st.running) return st.dump;
        st.running = true; stop = false; why = null; st.retry = false; st.done = 0; st.found = 0; st.errors = 0; st.note = null; st.units = [];
        st.total = UNITS.reduce((a, u) => a + share(hex(u[0])), 0);
        st.plan = UNITS.map((u) => ({ k: hex(u[0]), name: u[1], state: 'next', base: 0, total: share(hex(u[0])), found: 0 }));
        st.t0 = (o.now || Date.now)(); st.d0 = 0; st.did = null; st.phase = null;
        const dump = { kind: 'p96-coding-read', version: 1, at: new Date().toISOString(), units: {} };
        try {
            // one unit after another: three at once filled the car's diagnostics and the app's screen went black during a
            // read (owner 2026-12-04 03:51)
            for (const u of UNITS) {
                if (halted()) break;
                st.unit = u[1];
                const unit = await readUnit(u);
                dump.units[hex(u[0])] = unit; st.units.push(unit);
            }
            dump.complete = !stop;
            st.dump = dump;
            st.note = stop ? why || 'Stopped: Read now goes on from here' : null;
            if (log) log.info('coding read: ' + st.found + ' records' + (stop ? ' (' + st.note + ')' : ''));
        } finally { st.running = false; st.unit = null; st.did = null; }
        return dump;
    }
    return { state: st, run: run, stop: () => { stop = true; } };
}

/** One line a unit for the screen: how it answered ("Body controller: 412 records (extended)", "...: no answer (why)",
 * "...: 0 records, refused 31 x 4096"), so a read that found nothing says why. */
function unitLines(dump) {
    return Object.keys((dump && dump.units) || {}).map((k) => {
        const u = dump.units[k], n = Object.keys(u.records || {}).length;
        if (u.unread) return u.name + ': not read yet, ' + (u.why || 'the car was off');
        if (u.missing) return u.name + ': no answer' + (u.error ? ' (' + u.error + ')' : '');
        const ref = Object.keys(u.refused || {}).sort((a, b) => u.refused[b] - u.refused[a]).slice(0, 2).map((c) => c + ' x ' + u.refused[c]).join(', ');
        return u.name + ': ' + n + ' records' + (u.session === 'extended' ? ' (extended session)' : '') + (ref ? ', refused ' + ref : '') + (u.silent ? ', ' + u.silent + ' silent' : '');
    });
}

/** The read as a file in <dir>/coding/, named by its time; never overwrites one. Returns the path, or null. */
function saveDump(dir, dump) {
    try {
        const d = path.join(dir, 'coding');
        if (!fs.existsSync(d)) fs.mkdirSync(d);
        let name = dump.at.replace(/[:.]/g, '-') + '.json', n = 1;
        while (fs.existsSync(path.join(d, name))) name = dump.at.replace(/[:.]/g, '-') + '-' + (++n) + '.json';
        fs.writeFileSync(path.join(d, name), JSON.stringify(dump));
        return path.join(d, name);
    } catch (e) { return null; }
}

/** Every read kept, newest first: [{ file, at, found }]. */
function listDumps(dir) {
    try {
        const d = path.join(dir, 'coding');
        return fs.readdirSync(d).filter((f) => /\.json$/.test(f)).sort().reverse().map((f) => {
            let at = f, found = null;
            try { const j = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')); at = j.at; found = Object.keys(j.units).reduce((a, k) => a + Object.keys(j.units[k].records || {}).length, 0); } catch (e) { /* listed by its name */ }
            return { file: path.join(d, f), at: at, found: found };
        });
    } catch (e) { return []; }
}

/**
 * What changed between two reads: [{ unit, name, did, bytes: [{ at, from, to }] }] for each record both have and that
 * differs (at: the byte's place, from 0). A record only one of them has is not a change. To find where a setting lives:
 * read, change it with a coding app, read again.
 */
function diffDumps(before, after) {
    const out = [];
    if (!before || !after) return out;
    Object.keys(after.units || {}).forEach((k) => {
        const a = (before.units || {})[k], b = after.units[k];
        if (!a || !b || (a.svk && b.svk && a.svk !== b.svk)) return;
        Object.keys(b.records || {}).sort().forEach((did) => {
            const x = (a.records || {})[did], y = b.records[did];
            if (x == null || x === y) return;
            const bytes = [];
            for (let i = 0; i * 2 < Math.max(x.length, y.length); i++) {
                const f = x.substr(i * 2, 2), t = y.substr(i * 2, 2);
                if (f !== t) bytes.push({ at: i, from: f || '--', to: t || '--' });
            }
            out.push({ unit: k, name: b.name, did: did, bytes: bytes });
        });
    });
    return out;
}
/** A change in one line: "Engine unit 3010, byte 4: 01 to 00" (more bytes: "bytes 4, 5"). */
function changeLine(c) {
    const b = c.bytes.slice(0, 3);
    return c.name + ' ' + c.did + (b.length === 1 ? ', byte ' + b[0].at + ': ' + b[0].from + ' to ' + b[0].to
        : ', bytes ' + b.map((x) => x.at + ' (' + x.from + ' to ' + x.to + ')').join(', ') + (c.bytes.length > 3 ? ' and ' + (c.bytes.length - 3) + ' more' : ''));
}
/** A read kept in the app, by its file. */
function loadDump(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; } }

/** The read as text lines: "<unit> SVK <hex>", "<unit> <did> <hex>". */
function textOf(dump) {
    const lines = ['P96 coding read ' + dump.at + (dump.complete ? '' : ' (stopped)')];
    Object.keys(dump.units).forEach((k) => {
        const u = dump.units[k];
        if (u.missing) { lines.push(k + ' missing'); return; }
        lines.push(k + ' SVK ' + (u.svk || '-'));
        Object.keys(u.records).forEach((did) => lines.push(k + ' ' + did + ' ' + u.records[did]));
    });
    return lines.join('\n') + '\n';
}

/** CRC-32 of a buffer, as 8 hex digits (each code says what the whole is, so the decoder knows it has all of it). */
function crc32(buf) {
    let c, crc = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i++) {
        c = (crc ^ buf[i]) & 0xFF;
        for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xEDB88320 : c >>> 1;
        crc = (crc >>> 8) ^ c;
    }
    return ((crc ^ 0xFFFFFFFF) >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

/**
 * The read as QR code payloads: the text deflated, cut into pieces of `room` bytes, each "P96COD <i>/<n> <crc>\n" and
 * then its bytes in base 64 (a phone's camera app hands text over cleanly, raw bytes not always). -> [string]
 */
function codesOf(dump, room) {
    const z = zlib.deflateRawSync(Buffer.from(textOf(dump), 'utf8'), { level: 9 });
    const sum = crc32(z), b64 = z.toString('base64'), per = Math.max(64, (room || 1200) - 40);
    const n = Math.max(1, Math.ceil(b64.length / per)), out = [];
    for (let i = 0; i < n; i++) out.push('P96COD ' + (i + 1) + '/' + n + ' ' + sum + '\n' + b64.slice(i * per, (i + 1) * per));
    return out;
}

/*
 * What the page says while a read runs (owner 2026-12-11 23:12, 15 min at 12 %: "sta tacno skenira i sta jos ima da
 * skenira, i koliko traje"). progress(st, now) -> { now, part, all, left, units: [{ name, says, on }] }:
 *   now    the unit and what it asks ("Body controller: searching at 3A2F, the range 3000 to 3FFF")
 *   part   how far that unit is, 0 to 1; all: the whole read, 0 to 1
 *   left   milliseconds left at the pace so far (null until the pace is known: 20 s and 20 asks); an upper bound, as
 *          a search ends early once nothing more is found (GAP)
 *   units  one line a unit: Done, 141 found / Searching, 12 % / Next / Not in this car / Stopped
 */
const PACE_MS = 20000, PACE_N = 20;
function progress(st, now) {
    if (!st) return null;
    const t = now == null ? Date.now() : now, all = st.total ? Math.max(0, Math.min(1, st.done / st.total)) : 0;
    const plan = st.plan || [], cur = plan.filter((p) => p.state === 'asking' || p.state === 'known' || p.state === 'search')[0];
    const partOf = (p) => (p.total ? Math.max(0, Math.min(1, (st.done - p.base) / p.total)) : 0);
    const did = st.did == null ? null : hex(st.did, 4);
    let now1 = cur ? cur.name + ': ' : (st.unit ? st.unit + ': ' : '');
    if (!cur) now1 += 'starting';
    else if (cur.state === 'asking') now1 += 'asking which software it has';
    else if (cur.state === 'known') now1 += 'reading again the records found before' + (did ? ', now ' + did : '');
    else now1 += 'searching' + (did ? ' at ' + did : '') + ', the range ' + hex(FIRST, 4) + ' to ' + hex(LAST, 4);
    const ran = st.t0 != null ? t - st.t0 : 0, asked = st.done - (st.d0 || 0);
    const left = ran >= PACE_MS && asked >= PACE_N ? Math.round((st.total - st.done) * ran / asked) : null;
    const says = (p) => {
        if (p.state === 'done') return 'Done, ' + p.found + ' found';
        if (p.state === 'missing') return 'Not in this car';
        if (p.state === 'stopped') return 'Stopped, goes on next time';
        if (p.state === 'next') return 'Next';
        return (p.state === 'search' ? 'Searching, ' : p.state === 'known' ? 'Reading, ' : 'Asking, ') + Math.round(partOf(p) * 100) + ' %, ' + p.found + ' found';
    };
    return { now: now1, part: cur ? partOf(cur) : all, all: all, left: left, units: plan.map((p) => ({ name: p.name, says: says(p), on: p === cur })) };
}
/** A time left in words: "about 1 h 50 min", "about 12 min", "less than a minute"; null: "working out how long". */
function leftWords(ms) {
    if (ms == null) return null;
    const min = Math.ceil(ms / 60000);
    if (min <= 1) return 'less than a minute';
    if (min < 60) return 'about ' + min + ' min';
    const h = Math.floor(min / 60), r = min - h * 60;
    return 'about ' + h + ' h' + (r ? ' ' + r + ' min' : '');
}

module.exports = { progress, leftWords, loadMap, saveMap, MAP, unitLines, UNITS, FIRST, LAST, SVK, reader, saveDump, listDumps, textOf, codesOf, crc32, diffDumps, changeLine, loadDump };
