// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * engine.js - what engine this car has, for every Paget96 Garage app (owner rule, 2026-11-26 19:03: every app
 * works on every BMW engine and model where the MGU Store runs, nothing taken from one car).
 *
 * A profile says what the car's engine is and therefore what the pages may show:
 *   { id, label, name, fuel: 'petrol' | 'diesel' | 'electric', hybrid, engine (has a combustion engine),
 *     cylinders (0 = not known yet, never assumed), banks (1 or 2), units (engine units: 1, or 2 on a V8),
 *     perBank, turbos (0 = not known), ewg (electric wastegate: true / false / null = not known), vnt (diesel
 *     variable vanes), filter: 'opf' | 'dpf' | null, scr (AdBlue), glow (glow plugs), flaps (0 = none or not known),
 *     flapCmd ('60FD' or '611E'), ignition and knock (petrol only), rail: [lo, hi] bar }
 *
 * On a real car the facts come from the car (detect()): the master engine unit's SGBD index (22 F1 50: a V8 with a
 * second engine unit at 0x13, the list upstream's kit/twin_dme.js keeps), its list of misfire monitors (22 F6 A0: the
 * cylinder count, as upstream Live Data reads it) and the OBD fuel type (01 51: petrol, diesel, electric, hybrid).
 * What a car never answered stays "not known" and the pages that need it stay hidden or generic, never a guess.
 * A head unit's facts are kept in the app's data folder (one file per app, engine.json), so a start already knows.
 *
 * The demo cars (DEMO_CARS) are the layouts every page is drawn and tested in: B48, B58, S58, S63 (V8, two engine
 * units), B57 (diesel), a plug-in hybrid (B48 with an electric motor) and an electric car. Their figures are the
 * makers' published ones where a source is named in reports/garage/2026-11-26-compatibility.md (Company), else marked.
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */

/** The V8s' master SGBD indexes with a second engine unit at 0x13 (upstream kit/twin_dme.js, 2026-11). */
// a saved file is on the disk before it counts (kit/runtime/durable.js, F215)
const durable = (function () { try { return require('./kit/durable'); } catch (e) { return require('../kit/runtime/durable'); } })();
const TWIN_INDEXES = ['0F1A10', '0F1A20', '0F242C', '0F242E', '0F2460', '0F26B8', '0F26BC', '0F2E00'];
/*
 * A V8's rev limit (F210, T172; upstream kit/twin_dme.js): an N63 6500, an M car's S63 or S68 7200. The S63TU (0F1A10) and
 * the N63TU (0F1A20) have indexes of their own; the G-series ones share theirs (DME8FF_R: N63TU2/3 and S63TU4; DME98_R: the
 * S68 of the M5 / XM and of the M60i / 760i), so there the maker code of the engine unit's VIN says it: WBS is BMW M GmbH.
 * Only those three letters are kept; 5YM (built in Spartanburg, M and not) says nothing.
 */
const V8_RPM = { n63: 6500, m: 7200 };
const M_INDEX = { '0F1A10': true, '0F1A20': false };
const M_MAKER = ['WBS'], UNSURE_MAKER = ['5YM'];
/** An M car's V8 (true), another V8 (false), or null when not known; f: the engine facts. */
function mEngine(f) {
    if (!f || f.units !== 2) return null;
    const idx = String(f.index || '').toUpperCase();
    if (M_INDEX.hasOwnProperty(idx)) return M_INDEX[idx];
    if (typeof f.maker !== 'string' || !f.maker || UNSURE_MAKER.indexOf(f.maker) >= 0) return null;
    return M_MAKER.indexOf(f.maker) >= 0;
}
/** OBD PID 51 fuel types (SAE J1979, as upstream Live Data std.js lists them). */
const OBD_FUEL = { 1: 'petrol', 2: 'petrol', 3: 'petrol', 4: 'diesel', 5: 'petrol', 6: 'petrol', 8: 'electric', 17: 'petrol', 19: 'diesel' };
const OBD_HYBRID = { 17: true, 19: true, 18: true, 20: true };
/** Fuel rail pressure, bar, normal working range shown on scales (petrol direct injection / common rail diesel). */
const RAIL = { petrol: [40, 350], diesel: [250, 2700] };

/** The demo cars, in the order Settings offers them. */
const DEMO_CARS = [
    { id: 'b48', label: 'B48', name: 'B48: 2.0 l four, one twin scroll turbo', fuel: 'petrol', cylinders: 4, banks: 1, units: 1, turbos: 1, ewg: true, filter: 'opf', flaps: 1, flapCmd: '60FD', boost: 1.42, power: 190, torque: 400, redline: 6500 },
    { id: 'b58', label: 'B58', name: 'B58: 3.0 l six, one twin scroll turbo', fuel: 'petrol', cylinders: 6, banks: 1, units: 1, turbos: 1, ewg: true, filter: 'opf', flaps: 1, flapCmd: '60FD', boost: 1.3, power: 285, torque: 500, redline: 7000 },
    { id: 's58', label: 'S58', name: 'S58: 3.0 l six, two turbos', fuel: 'petrol', cylinders: 6, banks: 1, units: 1, turbos: 2, ewg: true, filter: 'opf', flaps: 2, flapCmd: '60FD', boost: 1.7, power: 375, torque: 650, redline: 7200 },
    { id: 's63', label: 'S63 V8', name: 'S63: 4.4 l V8, two turbos, two engine units', fuel: 'petrol', cylinders: 8, banks: 2, units: 2, turbos: 2, ewg: true, filter: 'opf', flaps: 2, flapCmd: '611E', boost: 1.8, power: 460, torque: 750, redline: 7200 },
    { id: 'b57', label: 'B57 diesel', name: 'B57: 3.0 l six diesel, DPF and AdBlue', fuel: 'diesel', cylinders: 6, banks: 1, units: 1, turbos: 1, ewg: false, vnt: true, filter: 'dpf', scr: true, glow: true, flaps: 0, boost: 1.9, power: 210, torque: 650, redline: 4800 },
    { id: 'phev', label: 'PHEV', name: 'Plug-in hybrid: B48 four with an electric motor', fuel: 'petrol', hybrid: true, cylinders: 4, banks: 1, units: 1, turbos: 1, ewg: true, filter: 'opf', flaps: 0, boost: 1.2, power: 135, torque: 300, redline: 6500, hv: 12 },
    { id: 'ev', label: 'EV', name: 'Electric: no engine', fuel: 'electric', engine: false, cylinders: 0, banks: 0, units: 0, turbos: 0, ewg: false, filter: null, flaps: 0, power: 250, torque: 430, hv: 81 },
];
const DEMO_ROW = { key: 'demoCar', label: 'Demo car', hint: 'Which car the demo data shows', type: 'choice', default: 'b48',
    options: DEMO_CARS.map((c) => [c.id, c.label]) };

/** A full profile from some facts: everything derivable filled in, the rest "not known". */
function profile(f) {
    f = f || {};
    const p = {};
    Object.keys(f).forEach((k) => { p[k] = f[k]; });
    p.fuel = f.fuel || null;
    p.engine = f.engine === false || p.fuel === 'electric' ? false : true;
    p.hybrid = !!f.hybrid;
    p.units = f.units || (p.engine ? 1 : 0);
    p.banks = f.banks || (p.units === 2 ? 2 : p.engine ? 1 : 0);
    p.cylinders = f.cylinders || 0;
    p.perBank = p.cylinders && p.banks ? Math.ceil(p.cylinders / p.banks) : 0;
    p.turbos = f.turbos != null ? f.turbos : (p.units === 2 ? 2 : 0);
    p.ewg = f.ewg != null ? f.ewg : null;
    p.diesel = p.fuel === 'diesel';
    p.petrol = p.fuel === 'petrol';
    p.filter = f.filter !== undefined ? f.filter : (p.diesel ? 'dpf' : null);
    p.scr = f.scr != null ? !!f.scr : false;
    p.glow = f.glow != null ? !!f.glow : p.diesel;
    p.flaps = f.flaps || 0;
    p.flapCmd = f.flapCmd || (p.units === 2 ? '611E' : p.flaps ? '60FD' : null);
    // a diesel has no spark: no ignition angle, no knock control (a fuel type not known yet: shown only once seen)
    p.ignition = p.engine && !p.diesel;
    p.knock = p.engine && !p.diesel;
    p.rail = p.diesel ? RAIL.diesel : RAIL.petrol;
    p.label = f.label || (p.engine ? (p.cylinders ? p.cylinders + ' cylinders' : 'engine') : 'electric');
    if (!p.redline && p.units === 2) {
        const m = mEngine(p);
        if (m !== null) p.redline = m ? V8_RPM.m : V8_RPM.n63;
    }
    return p;
}

const DEMO_PROFILES = {};
DEMO_CARS.forEach((c) => { DEMO_PROFILES[c.id] = profile(c); });
/** A demo car's profile (an unknown id: the B48). */
function demoCar(id) { return DEMO_PROFILES[id] || DEMO_PROFILES.b48; }

/* ---------- reading the car ---------- */

const hex2 = (b) => (b < 16 ? '0' : '') + b.toString(16).toUpperCase();
/** 62 F1 50 i1 i2 i3 -> '0F242C', else null. */
function parseIndex(r) {
    if (!r || r[0] !== 0x62 || r[1] !== 0xF1 || r[2] !== 0x50 || r.length < 6) return null;
    return hex2(r[3]) + hex2(r[4]) + hex2(r[5]);
}
/** 62 F1 90 and 17 characters -> the VIN's maker code ('WBS'), else null. The rest of the VIN is not kept. */
function parseMaker(r) {
    if (!r || r[0] !== 0x62 || r[1] !== 0xF1 || r[2] !== 0x90 || r.length < 3 + 17) return null;
    const w = String.fromCharCode(r[3], r[4], r[5]);
    return /^[0-9A-HJ-NPR-Z]{3}$/.test(w) ? w : null;
}
const isTwinIndex = (idx) => !!idx && TWIN_INDEXES.indexOf(String(idx).toUpperCase()) >= 0;
/**
 * 62 F6 A0 b1 b2 b3 b4: the engine unit's misfire monitors as a bit map of OBD monitor ids A1 .. C0 (b1's top bit
 * A1); A2 .. are cylinders 1 .. (upstream Live Data main.js cylCheck()). The count, or 0.
 */
function parseCylinders(r) {
    // 62 F6 A0 (UDS 22 F6A0) or 46 A0 (OBD service 06 MID A0, the standard way some engine units answer instead, F108)
    const o = r && r[0] === 0x62 && r[1] === 0xF6 && r[2] === 0xA0 ? 3 : r && r[0] === 0x46 && r[1] === 0xA0 ? 2 : -1;
    if (o < 0 || r.length < o + 4) return 0;
    const has = (mid) => (r[o + ((mid - 0xA1) >> 3)] & (0x80 >> ((mid - 0xA1) & 7))) !== 0;
    let n = 0;
    while (n < 12 && has(0xA2 + n)) n++;
    return n;
}
/** 41 51 xx -> { fuel, hybrid } or null. */
function parseFuel(r) {
    if (!r || r[0] !== 0x41 || r[1] !== 0x51 || r.length < 3) return null;
    const fuel = OBD_FUEL[r[2]];
    return fuel ? { fuel: fuel, hybrid: !!OBD_HYBRID[r[2]], code: r[2] } : null;
}
/**
 * 41 85 A B C D E F ...: SAE J1979 PID 85, the NOx reagent (AdBlue) system; F = tank level, F * 100 / 255 %.
 * (unsure: not read on a BMW diesel yet.) The level, or null.
 */
function parseAdBlue(r) {
    if (!r || r[0] !== 0x41 || r[1] !== 0x85 || r.length < 8) return null;
    if (!(r[2] & 0x02) && r[2] !== 0) { /* support bit for the level not set: some units leave it clear, still read */ }
    const v = r[7] * 100 / 255;
    return v >= 0 && v <= 100 ? v : null;
}

/**
 * 41 7A / 41 7B A B C D E F G: SAE J1979 PIDs 7A and 7B, the particulate filter of bank 1 and 2 (T33, owner
 * 2026-11-26): A the support bits (bit 0 the pressure across it), B C that pressure as a signed number in 0.01 kPa.
 * In mbar (1 kPa = 10 mbar), or null. (unsure: not read on a BMW yet; a petrol OPF may not answer these.)
 */
function parseFilterDp(r, pid) {
    if (!r || r[0] !== 0x41 || r[1] !== pid || r.length < 5 || !(r[2] & 0x01)) return null;
    let raw = r[3] * 256 + r[4];
    if (raw >= 0x8000) raw -= 0x10000;
    const mbar = raw * 0.01 * 10;
    return mbar > -500 && mbar < 2000 ? mbar : null;
}
/** 41 3C..3F A B: SAE J1979 catalyst temperature (3C bank 1 sensor 1, 3D bank 2 sensor 1, 3E and 3F sensor 2),
 *  (256 A + B) / 10 - 40 in °C, or null. */
function parseCatTemp(r, pid) {
    if (!r || r[0] !== 0x41 || r[1] !== pid || r.length < 4) return null;
    const c = (r[2] * 256 + r[3]) / 10 - 40;
    return c > -40 && c < 1300 ? c : null;
}

/**
 * Finds the engine once (a link with physical(addr, sid, data, ms, accept), kit/readonly-diag.js) and keeps the
 * answers: store = { get(), set(facts) } (the app's data file). Never throws; a fact not answered stays not known
 * and is asked again at the next start.
 *   const d = new Detector(link, store, log); await d.run(); d.profile()
 */
class Detector {
    constructor(link, store, log) {
        this.link = link;
        this.store = store || { get: () => null, set: () => {} };
        this.log = log;
        this.facts = Object.assign({}, this.store.get() || {});
        this.running = false;
    }
    profile() { return profile(this.facts); }
    known() { return !!(this.facts.cylinders && this.facts.fuel); }
    _note(k, v) { if (v === null || v === undefined || this.facts[k] === v) return false; this.facts[k] = v; return true; }
    async run() {
        if (this.running || !this.link || !this.link.physical) return this.profile();
        this.running = true;
        let changed = false;
        const ask = (addr, sid, data, okFn) => this.link.physical(addr, sid, data, 1500, okFn).catch(() => null);
        try {
            if (!this.facts.fuel) {
                const r = await ask(0x12, 0x01, [0x51], (x) => (x[0] === 0x41 && x[1] === 0x51) || (x[0] === 0x7F && x[1] === 0x01));
                const f = parseFuel(r);
                if (f) { changed = this._note('fuel', f.fuel) || changed; changed = this._note('hybrid', f.hybrid) || changed; }
            }
            if (!this.facts.index) {
                const idx = parseIndex(await ask(0x12, 0x22, [0xF1, 0x50], (x) => (x[0] === 0x62 && x[1] === 0xF1 && x[2] === 0x50) || (x[0] === 0x7F && x[1] === 0x22)));
                if (idx) {
                    changed = this._note('index', idx) || changed;
                    const twin = isTwinIndex(idx);
                    changed = this._note('units', twin ? 2 : 1) || changed;
                    if (twin) { changed = this._note('banks', 2) || changed; changed = this._note('turbos', 2) || changed; }
                }
            }
            if (!this.facts.cylinders) {
                let n = parseCylinders(await ask(0x12, 0x22, [0xF6, 0xA0], (x) => (x[0] === 0x62 && x[1] === 0xF6 && x[2] === 0xA0) || (x[0] === 0x7F && x[1] === 0x22)));
                // an engine unit that does not answer 22 F6A0 (the owner's G20 330i, report 2026-12-05: "cylinders not
                // found") may answer the same monitor map as OBD service 06, MID A0
                if (!n) n = parseCylinders(await ask(0x12, 0x06, [0xA0], (x) => (x[0] === 0x46 && x[1] === 0xA0) || (x[0] === 0x7F && x[1] === 0x06)));
                if (n) changed = this._note('cylinders', n) || changed;
            }
            // a V8 whose index does not say N63 or M: the maker code of its VIN, only the three letters kept (F210)
            if (this.facts.units === 2 && !this.facts.maker && !M_INDEX.hasOwnProperty(String(this.facts.index || '').toUpperCase())) {
                const mk = parseMaker(await ask(0x12, 0x22, [0xF1, 0x90], (x) => (x[0] === 0x62 && x[1] === 0xF1 && x[2] === 0x90) || (x[0] === 0x7F && x[1] === 0x22)));
                if (mk) changed = this._note('maker', mk) || changed;
            }
        } finally { this.running = false; }
        if (changed) {
            try { this.store.set(this.facts); } catch (e) { if (this.log) this.log.warn('engine: ' + e.message); }
            if (this.log) this.log.info('engine: ' + JSON.stringify(this.facts));
        }
        return this.profile();
    }
    /** A value the app saw (the wastegate, the soot, a second flap): kept as a fact. */
    saw(k, v) { if (this._note(k, v)) { try { this.store.set(this.facts); } catch (e) { /* kept for this start */ } } }
}

/** A store in a JSON file (fs, path given by the app). */
function fileStore(fs, file) {
    return {
        get() { try { return JSON.parse(fs.readFileSync(file, 'utf8')).facts || null; } catch (e) { return null; } },
        set(f) { durable.writeWhole(file, JSON.stringify({ v: 1, facts: f }), { fs: fs }); },
    };
}

/* ---------- what follows from the profile ---------- */

/** The particulate filter's name: 'OPF' (petrol), 'DPF' (diesel), 'filter' when the fuel is not known. */
function filterName(p) { return p && p.filter === 'dpf' ? 'DPF' : p && p.filter === 'opf' ? 'OPF' : 'filter'; }
/** Its long name. */
function filterLong(p) { return p && p.filter === 'dpf' ? 'diesel particulate filter' : p && p.filter === 'opf' ? 'petrol particulate filter' : 'particulate filter'; }
/**
 * The filter's figures for the pages: soot that counts as full (g), the load mark where the car regenerates (%),
 * the regeneration temperatures. A petrol filter regenerates passively at speed; a diesel one is burnt actively by
 * extra injection (unsure: from published descriptions, BMW gives no figures; marked on the pages as estimates).
 */
function filterFigures(p) {
    if (p && p.filter === 'dpf') return { sootFull: 40, sootScale: 50, mark: 80, hot: 550, cool: 450, regenText: 'The engine unit burns the soot off with extra fuel at 550 to 650 °C, usually on a longer drive' };
    return { sootFull: 12, sootScale: 15, mark: 80, hot: 550, cool: 480, regenText: 'The soot burns off by itself when the filter is hot and air reaches it, at speed or when you lift off' };
}

/**
 * The rows of a per-cylinder view: cylinders 1..n, in banks (one bank: one row; a V8: bank 1 cylinders 1-4, bank 2
 * 5-8, as BMW numbers them). Never a fixed 4: n from the profile, 0 = nothing to show.
 */
function cylinderBanks(p) {
    const n = p ? p.cylinders || 0 : 0;
    if (!n) return [];
    const banks = p.banks === 2 ? 2 : 1, per = Math.ceil(n / banks), out = [];
    for (let b = 0; b < banks; b++) {
        const row = [];
        for (let c = b * per + 1; c <= Math.min(n, (b + 1) * per); c++) row.push(c);
        out.push({ bank: b + 1, cylinders: row });
    }
    return out;
}

/** The engine's own service items (Health's Service page): spark plugs on a petrol, glow plugs and AdBlue on a diesel. */
function engineParts(p) {
    if (p && p.engine === false) return [];
    const base = ['Oil filter', 'Engine oil'];
    if (p && p.diesel) return base.concat(['Glow plugs', 'Fuel filter', 'Air filter', 'AdBlue', 'Drive belt'].filter((x) => x !== 'AdBlue' || p.scr));
    if (p && p.petrol) return base.concat(['Spark plugs', 'Air filter', 'Ignition coils', 'Drive belt']);
    return base.concat(['Air filter', 'Drive belt']);
}

/** One line for the README and How to use: what the app does on this engine. */
function describe(p) {
    if (!p.engine) return 'electric: no engine pages';
    const bits = [p.cylinders ? p.cylinders + ' cylinders' : 'cylinders not known yet'];
    if (p.banks === 2) bits.push('two banks');
    if (p.turbos) bits.push(p.turbos === 2 ? 'two turbos' : 'one turbo');
    if (p.filter) bits.push(filterName(p));
    if (p.scr) bits.push('AdBlue');
    if (p.hybrid) bits.push('hybrid');
    return bits.join(', ');
}

/*
 * The car's own limits (owner, 2026-11-26 22:20, Company D27: every pressure, redline and target is the car's; read it
 * where the car tells it, else the user sets it). Auto takes the engine's figure (its fuel type and engine code, read
 * from the car: OBD PID 51 and the engine unit), a number set in Settings wins. Every app that draws one of these
 * offers the rows below in its Settings.
 */
const LIMIT_ROWS = {
    // measure: shown in the driver's Units (psi), stored in bar (lib/units.js rowIn, T524)
    railMax: { key: 'railMax', label: 'Fuel rail scale', hint: 'Top of the rail pressure gauge; Auto: the engine type', type: 'choice', default: 'auto', measure: 'press',
        options: [['auto', 'Auto'], [200, '200 bar'], [350, '350 bar'], [500, '500 bar'], [2000, '2 000 bar'], [2500, '2 500 bar'], [3000, '3 000 bar']] },
    redline: { key: 'redline', label: 'Redline', hint: 'Where the rev scales turn red; Auto: the engine', type: 'choice', default: 'auto',
        options: [['auto', 'Auto'], [4500, '4 500'], [5000, '5 000'], [5500, '5 500'], [6000, '6 000'], [6500, '6 500'], [7000, '7 000'], [7500, '7 500'], [8000, '8 000']] },
    // a stepper like Boost target beside it (owner, 2026-11-26 23:57: six buttons ran off the row); 0 is Auto
    boostMax: { key: 'boostMax', label: 'Boost scale', hint: 'Top of the boost gauge; Auto: the engine', type: 'number', default: 0,
        min: 0, max: 4, step: 0.25, decimals: 2, unit: 'bar', zero: 'Auto', measure: 'press', shown: { step: 1, decimals: 0 } },
};
/**
 * The rail's normal range for p. While the fuel type is not known yet a pressure above the petrol range can only be a
 * diesel's common rail, so the range is the diesel's then (F66: a diesel at 1500 bar showed on a 350 bar scale).
 */
function railRange(p, value) {
    p = p || {};
    if (!p.fuel && isFinite(value) && value > RAIL.petrol[1]) return RAIL.diesel;
    return p.rail || (p.diesel ? RAIL.diesel : RAIL.petrol);
}
/**
 * The limits for this engine profile; get(key) reads a setting ('auto', a missing or odd value: the engine's figure).
 * seen: what this car showed so far, { rail (bar), boost (bar), boostTarget (bar) }: an Auto scale grows to hold it
 * (F65: the boost scale topped at 2.0 bar on every real car, as only the demo cars carry a boost figure).
 */
function limits(p, get, seen) {
    p = p || {};
    seen = seen || {};
    const val = (k) => { const v = get ? get(k) : null; const n = Number(v); return v === 'auto' || v == null || v === '' || !isFinite(n) || n <= 0 ? null : n; };
    const rail = val('railMax') || railRange(p, seen.rail)[1];
    const redline = val('redline') || p.redline || (p.diesel ? 5000 : 7000);
    const top = Math.max(p.boost || 1.5, isFinite(seen.boostTarget) ? seen.boostTarget : 0, isFinite(seen.boost) ? seen.boost - 0.2 : 0);
    const boostMax = val('boostMax') || Math.max(1, Math.ceil((top + 0.35) * 2) / 2);
    return { rail: rail, redline: redline, boostMax: boostMax };
}
/*
 * Temperatures every app judges the same way (F67: the gearbox oil was too hot at 115, 125 or 125 °C depending on the
 * app). warm: amber from here, limit: red from here, in °C.
 */
const TEMPS = {
    gearbox: { warm: 110, limit: 125 },
    oil: { warm: 125, limit: 135 },
    coolant: { warm: 110, limit: 118 },
};
/**
 * An engine temperature from the car's statusEngineTemperature byte (raw minus 48, in °C), or null when it is no
 * value (F307): not only raw 255, every reading outside -40 to 160 °C (oil 170) is taken as none, so a raw 254
 * never shows 206 °C or raises a hot warning. which: 'oil' or 'coolant'.
 */
const ENGINE_TEMP_RANGE = { oil: [-40, 170], coolant: [-40, 160] };
function engineTemp(raw, which) {
    if (typeof raw !== 'number' || !isFinite(raw)) return null;
    const c = raw - 48, r = ENGINE_TEMP_RANGE[which] || ENGINE_TEMP_RANGE.coolant;
    return c >= r[0] && c <= r[1] ? c : null;
}
/** The 12 V battery's levels (Health and Standby alike, F69): ok from the warning level (12.4 V), warm to 12.0 V, bad below. */
const BATTERY = { full: 12.6, warn: 12.4, flat: 12.0 };
function batteryLevel(v, warn) {
    if (typeof v !== 'number' || !isFinite(v)) return null;
    const w = Number(warn) > 0 ? Number(warn) : BATTERY.warn;
    return v >= w ? 'ok' : v >= BATTERY.flat ? 'warm' : 'bad';
}

/**
 * The rev scale for a profile, as the car's own rev counter has it: where red starts (the engine's redline: a four
 * 6500, a six 7000, an M six 7200, a V8 as profile() found it (an N63 6500, an M car's 7200; 7200 while not known),
 * a diesel 4800; not known yet: the B48's), the scale's end
 * 1000 or more above it, rounded up to a thousand, and the shift point a little under the red (owner 2026-12-02 01:54:
 * detected, never a setting, the B48's when nothing is known).
 */
function revScale(p) {
    p = p || {};
    const red = p.redline || (p.diesel ? 4800 : p.units === 2 || p.cylinders >= 8 ? 7200 : p.cylinders === 6 ? 7000 : 6500);
    return { redline: red, max: Math.ceil((red + 1000) / 1000) * 1000, shift: red - 300 };
}


/*
 * The Electric app's values for the other apps (T47): Electric writes { t, kind ('phev' | 'bev'), soc, range (km),
 * charging, kw, eta (min to target), target } here every 10 s while it knows the high-voltage battery's charge. A car
 * without one (a petrol or diesel car) never gets the file, so nothing changes for it.
 */
const ELECTRIC_SHARE = '/tmp/p96-electric.json';
const ELECTRIC_FRESH_MS = 120000;
/** The Electric app's values when fresh (written within 2 minutes), else null. fs: require('fs'). */
function electricShare(fs, now, file) {
    try {
        const j = JSON.parse(fs.readFileSync(file || ELECTRIC_SHARE, 'utf8'));
        const t = typeof now === 'number' ? now : Date.now();
        return j && typeof j.t === 'number' && t - j.t < ELECTRIC_FRESH_MS && t >= j.t - 60000 && typeof j.soc === 'number' ? j : null;
    } catch (e) { return null; }
}
/** The cluster's range (KombiIF statusRangeTankStatus, 12 bits) in km, or null: 4093 to 4095 all say there is none (F128). */
function rangeKm(v) { return typeof v === 'number' && v >= 0 && v < 4093 ? v : null; }
/**
 * The cluster's average consumption (KombiIF statusBordcomputerAverage consumptionAverage1BC1, 0.1 l/100 km) in
 * l/100 km, or null: older cars send 2093 and up when there is no value, so anything from 200 l/100 km on is none (F358).
 */
const FUEL_AVG_NONE = 2000;
function fuelAvgL100(v) { return typeof v === 'number' && v >= 0 && v < FUEL_AVG_NONE ? v * 0.1 : null; }
/**
 * Where a range warning starts, km (F69, proposed (claude), D40): a car with a tank (petrol, diesel, a plug-in hybrid's
 * fuel range) warns under 60 km as before; an electric car under 50 km (a charger is further than a fuel station).
 */
function rangeWarnKm(drive) { return drive === 'bev' || drive === 'electric' ? 50 : 60; }

/*
 * One drive across engine stops (T47): a plug-in hybrid's engine stops and starts many times in one drive, and
 * start-stop stops it at every light. A drive is over only when the engine is off and the car has stood still for
 * DRIVE_GAP_MS (as the Electric app's drives); with no fresh speed reading, when the engine has been off that long.
 * The apps keep their drive open across the stops; feed speed(), stopped() and started(), ask ended().
 */
const DRIVE_GAP_MS = 3 * 60000;
class DriveJoin {
    constructor(gap) {
        this.gap = gap > 0 ? gap : DRIVE_GAP_MS;
        this.stopAt = null; this.stillFrom = null; this.broke = false; this.speedT = 0; this.kmh = null;
    }
    /** A speed reading, km/h. */
    speed(t, kmh) {
        if (typeof kmh !== 'number' || !isFinite(kmh)) return;
        this.speedT = t; this.kmh = kmh;
        if (this.stopAt == null) return;
        if (kmh < 1) { if (this.stillFrom == null) this.stillFrom = t; return; }
        if (this.stillFrom != null && t - this.stillFrom >= this.gap) this.broke = true;
        this.stillFrom = null;
    }
    /** The engine stopped at t. */
    stopped(t) {
        this.stopAt = t; this.broke = false;
        this.stillFrom = this.speedT && t - this.speedT < 5000 && this.kmh < 1 ? t : null;
    }
    /** The engine has stopped and the drive is over by t. */
    ended(t) {
        if (this.stopAt == null) return false;
        if (this.broke || (this.stillFrom != null && t - this.stillFrom >= this.gap)) return true;
        return !(this.speedT && t - this.speedT < 5000) && t - Math.max(this.stopAt, this.speedT) >= this.gap;
    }
    /** The engine started at t: true when it goes on with the drive of its last stop, false for a new drive. */
    started(t) {
        const goOn = this.stopAt != null && !this.ended(t);
        this.stopAt = null; this.stillFrom = null; this.broke = false;
        return goOn;
    }
}

module.exports = { V8_RPM, mEngine, parseMaker, ELECTRIC_SHARE, ELECTRIC_FRESH_MS, electricShare, rangeWarnKm, rangeKm, fuelAvgL100, DRIVE_GAP_MS, DriveJoin,revScale, LIMIT_ROWS, limits, railRange, TEMPS, ENGINE_TEMP_RANGE, engineTemp, BATTERY, batteryLevel, TWIN_INDEXES, DEMO_CARS, DEMO_ROW, RAIL, profile, demoCar, parseIndex, isTwinIndex, parseCylinders, parseFuel,
    parseAdBlue, parseFilterDp, parseCatTemp, Detector, fileStore, filterName, filterLong, filterFigures, cylinderBanks, engineParts, describe };
