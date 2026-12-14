// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Datalog's reads from the engine unit (DME, address 0x12): intake air, charge air, manifold pressure, outside
 * pressure, the boost target, the engine torque, the accelerator pedal, the exhaust gas model and the electric wastegate
 * (position and actuator duty cycle), knock control, lambda and the fuel rail, with UDS ReadDataByIdentifier (22) only.
 *
 * Read only: every request goes through the kit's ReadOnlyDiag (kit/readonly-diag.js), which refuses anything but
 * 22 and the OBD reads before it reaches the car. And only while Datalog is on the screen: start() when its screen
 * shows, stop() when it goes (stop also drops what is still queued), so nothing goes on the bus while it is hidden.
 *
 * The identifiers go out in three requests in turn (GROUPS; the engine units of B38, B48 and B58 answer several in one
 * reply); one the reply leaves out is then asked on its own, with its OBD form as a second choice, every few
 * seconds. Identifiers and scalings: BMW's DME8FF_R description (as upstream Live Data lists them).
 *
 *   const dme = new DmeReader(link, { onValues(v), log, petrol() });   link: a ReadOnlyDiag (init() done by the caller)
 *   dme.start(); dme.stop();
 *   values: { intake °C, charge °C, manifold bar abs, kPa, boostTargetAbs bar abs, torque Nm, pedal %, egt °C,
 *             wastegate % open, wgDuty %, knock ° pulled back, lambda, rail bar,
 *             and on a petrol engine (opts.petrol()) coolantTarget °C, thermostat %, fan %, fanRpm }
 */
const M = require('./maths');
// the ethanol share (Fuel mix page, I49): asked only when the engine unit lists OBD PID 52
const FM = require('./fuelmix');
// the one rule for values that keep coming (lib/live.js, T51): which unit answers, which went quiet
const Live = (function () { try { return require('./garage_live'); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; return require('../../lib/live'); } })();

const ECU = 0x12, ECU2 = 0x13;
/** The identifiers in one request, with their length and scaling (value = raw * factor + offset). */
const DIDS = {
    '580F': { name: 'intake', bytes: 1, factor: 0.75, offset: -48 },                       // ITANS: intake air after the filter, °C
    '59D4': { name: 'charge', bytes: 2, factor: 0.0234375, offset: -273.15 },             // charge air before the throttle, °C
    '4A2D': { name: 'manifold', bytes: 2, factor: 0.078125 / 1000 },                       // intake manifold pressure, hPa -> bar abs
    '4201': { name: 'kPa', bytes: 2, factor: 0.0390625 / 10 },                             // IPUMG: outside pressure, hPa -> kPa
    // boost target, hPa -> bar abs; raw FFFF is the ceiling (2.56 bar abs), not a target: no value (F308)
    '4AB0': { name: 'boostTargetAbs', bytes: 2, factor: 0.0390625 / 1000, invalid: 0xFFFF },
    '5891': { name: 'torque', bytes: 2, signed: true, factor: 0.5 },                       // IMOKU: actual clutch torque, Nm
    '5814': { name: 'pedal', bytes: 2, signed: true, factor: 0.01220703 },                 // accelerator pedal, %
    '5896': { name: 'egt', bytes: 2, signed: true, factor: 0.1, offset: -273.14 },         // exhaust gas after the catalyst (the engine unit's model), °C
    '5927': { name: 'wastegate', bytes: 1, factor: 0.390625 },                             // I_EWG_POS: electric wastegate position, % (0 closed, 100 open)
    '4AAB': { name: 'wgDuty', bytes: 2, factor: 0.001525878906 },                          // LDS_TV_ENDSTUFE: duty cycle at the wastegate actuator, %
    // for the Bottleneck page (T36), the same reads and scales as Health's Engine page (apps/p96_health/model.js ENGINE_DIDS)
    '554C': { name: 'knock', bytes: 1, signed: true, factor: 0.375 },                      // knock control, ° ignition pulled back
    '5889': { name: 'lambda', bytes: 2, factor: 0.000244140625 },                          // lambda, bank 1
    '58EF': { name: 'rail', bytes: 2, factor: 0.005 },                                     // fuel rail pressure, bar
};
/**
 * The identifiers go out in three requests, in turn (the kit takes at most 8 in one, kit/readonly-diag.js MAX_DIDS):
 * the eight above, then the wastegate pair with the manifold pressure again, so the wastegate and the boost of one
 * moment arrive together, then knock, lambda and the fuel rail (the Bottleneck page). A later request stops once this
 * car shows it has none of its values.
 */
const GROUPS = [['580F', '59D4', '4A2D', '4201', '4AB0', '5891', '5814', '5896'], ['4A2D', '5927', '4AAB'], ['4A2D', '554C', '5889', '58EF']];

/** The second choice for a value the reply left out: the standard OBD PID (service 01). */
const OBD = {
    intake: { obd: '0F', bytes: 1, factor: 1, offset: -40, min: -40, max: 120 },
    manifold: { obd: '0B', bytes: 1, factor: 0.01, min: 0.1, max: 2.55 },                 // kPa -> bar abs
    kPa: { obd: '33', bytes: 1, factor: 1, min: 50, max: 115 },
    // fuel rail pressure, gauge: 10 kPa a step (SAE J1979 PID 23), for a unit without 58EF (T119, I106)
    rail: { obd: '23', bytes: 2, factor: 0.1, min: 1, max: 3000 },
};
/**
 * A petrol engine's cooling (T102): the coolant temperature the engine unit aims for, the map thermostat's heating and
 * the electric fan. Layouts as measured on an S58 with DME8FF_R (Prototype019/motordaten, not proven in every car). Asked
 * in a request of their own every COOL_MS (they change slowly, so the boost reads keep their pace), only when the engine
 * is known to burn petrol (a diesel's unit may give the same identifiers another meaning) and only while the unit
 * answers. One this car never gives in range SINGLE_TRIES times is not asked again.
 */
const COOL = {
    '4310': { name: 'coolantTarget', bytes: 2, signed: true, factor: 0.01 },               // coolant temperature target, °C
    '4A74': { name: 'thermostat', bytes: 2, signed: true, factor: 0.1 },                   // map thermostat heating, %
    '587F': { name: 'fan', bytes: 2, signed: true, factor: 0.0122 },                       // electric fan, % of full
    '594F': { name: 'fanRpm', bytes: 1, factor: 20 },                                      // electric fan speed, rpm
};
const COOL_MS = 2000;
/** What counts as a reading (outside it: no data, e.g. an unset sensor or FFFF with the engine off). */
const RANGE = { intake: [-40, 90], charge: [-40, 140], manifold: [0.1, 4.5], kPa: [50, 115], boostTargetAbs: [0.3, 4.5], egt: [-40, 1200], torque: [-300, 1500], pedal: [0, 100.5], wastegate: [0, 100], wgDuty: [0, 100],
    knock: [-30, 30], lambda: [0.5, 2.5], rail: [1, 3000], coolantTarget: [40, 130], thermostat: [0, 100], fan: [0, 100], fanRpm: [0, 5000] };
/** A value never seen is asked on its own this many times, then only the multi read keeps looking for it (a car without it). */
const SINGLE_TRIES = 3;
/** Shared requests refused in a row before a unit is read one identifier a request. */
const MULTI_FAILS = 3;
const ok = (name, v) => typeof v === 'number' && isFinite(v) && v >= RANGE[name][0] && v <= RANGE[name][1];

/**
 * The requests to one engine unit and what came back (T246, I181: the self-test in Send a report): sent, answered
 * with values, refused (a negative reply), of those busy (7F xx 21, asked again later) and none (no reply in time).
 * Only counts: no identifier, no value and nothing of the car's.
 */
function newStats() { return { sent: 0, answered: 0, refused: 0, busy: 0, none: 0, since: Date.now() }; }
function countReply(s, r) {
    s.sent++;
    if (!Array.isArray(r) || !r.length) s.none++;
    else if (r[0] === 0x7F) { s.refused++; if (r[2] === 0x21) s.busy++; }
    else s.answered++;
}

class DmeReader {
    constructor(link, opts) {
        this.link = link;
        this.o = opts || {};
        this.on = false;
        this.values = {};
        this.missing = {};           // name -> true while the multi read leaves it out
        this.tries = {};             // name -> single reads that found nothing, while it was never seen
        this.seen = {};              // name -> true once it gave a reading
        this.nextSingle = 0;
        this.gen = 0;
        this.multi = null; this.multiFails = 0; this.lastRaw = {};
        // every request and its answer (lib/live.js): a value is given up only while the unit answers others, so a
        // unit that sleeps when Datalog opens (ignition on, engine off) is asked again until it wakes, never given up
        this.units = this.o.units || new Live.Units();
        this.stats = newStats();     // the requests sent and what came back, for Send a report (selftest.js)
    }
    /** One request to the engine unit, its answer noted (null when none came). */
    async ask(fn) {
        let r = null;
        try { r = await fn(); } finally { this.units.asked(ECU, Date.now(), r); countReply(this.stats, r); }
        return r;
    }

    start() {
        if (this.on) return;
        this.on = true;
        const gen = ++this.gen;
        this.loop(gen);
    }

    stop() {
        if (!this.on) return;
        this.on = false;
        this.gen++;
        if (this.link && this.link.cancel) this.link.cancel();
    }

    async loop(gen) {
        const keys = Object.keys(DIDS);
        while (this.on && gen === this.gen) {
            // a unit that went quiet is asked again with one probe every few seconds, not with every round
            if (!this.units.due(ECU, Date.now())) { await new Promise((res) => setTimeout(res, 250)); continue; }
            let got = {}, asked = keys;
            if (this.multi !== false) {
                // the next request of the three; one whose own values this car never gave is left out
                let groups = GROUPS.filter((g) => g.some((k) => k !== '4A2D' && !this.givenUp(DIDS[k].name)));
                // nothing left to ask (every value given up): start over, so the reads never stop for good
                if (!groups.length) { this.tries = {}; groups = GROUPS; }
                asked = groups[this.round = ((this.round || 0) + 1) % groups.length];
                try {
                    const uds = await this.ask(() => this.link.readMany(ECU, asked.map((k) => parseInt(k, 16)), 1500));
                    if (!this.on || gen !== this.gen) return;
                    got = M.parseMulti(uds, DIDS);
                    // refused, or not one value in it twice in a row: this unit takes one identifier a request
                    // (MULTI_FAILS in a row: a single refusal may be another app's, every app sees every unit's replies, F111)
                    if (uds && Object.keys(got).length) { this.multi = true; this.multiFails = 0; }
                    else if (uds && this.multi !== true && ++this.multiFails >= MULTI_FAILS) {
                        this.multi = false;
                        if (this.o.log) this.o.log.info('dme: one identifier a request (' + uds.map((b) => ('0' + b.toString(16)).slice(-2)).join(' ') + ')');
                    }
                } catch (e) { if (this.o.log) this.o.log.warn('dme: ' + (e && e.message ? e.message : e)); }
            } else {
                // one by one: the manifold pressure every round (the boost), the others in turn
                const k = keys[this.turn = ((this.turn || 0) + 1) % keys.length];
                for (const one of k === '4A2D' ? [k] : ['4A2D', k]) {
                    const uds = await this.ask(() => this.link.read(ECU, parseInt(one, 16), 1500)).catch(() => null);
                    if (!this.on || gen !== this.gen) return;
                    Object.assign(got, M.parseMulti(uds, { [one]: DIDS[one] }));
                }
                // the others as last read, but only while the unit answers (else they would never turn old, lib/live.js)
                if (Object.keys(got).length) keys.forEach((x) => { if (!(x in got) && x !== k && x !== '4A2D' && x in this.lastRaw) got[x] = this.lastRaw[x]; });
            }
            Object.assign(this.lastRaw, got);
            const v = {};
            asked.forEach((k) => {
                const name = DIDS[k].name;
                if (ok(name, got[k])) { v[name] = got[k]; delete this.missing[name]; this.seen[name] = true; } else this.missing[name] = true;
            });
            // a value the reply left out: on its own (its DID, then its OBD PID) every 3 s
            // (one this car never gave, SINGLE_TRIES times in a row: not asked on its own any more, so it costs no time)
            // (and only while the unit answers: a quiet one would only make every single read wait for its timeout)
            const ask = Object.keys(this.missing).filter((name) => !this.givenUp(name));
            if (Date.now() >= this.nextSingle && ask.length && this.units.answering(ECU, Date.now())) {
                this.nextSingle = Date.now() + 3000;
                for (const name of ask) {
                    if (!this.on || gen !== this.gen) return;
                    const one = await this.single(name);
                    // a try counts only while the unit answers: a miss from a unit that said nothing proves nothing
                    if (ok(name, one)) { v[name] = one; this.seen[name] = true; } else if (!this.seen[name] && this.units.answering(ECU, Date.now())) this.tries[name] = (this.tries[name] || 0) + 1;
                }
            }
            // the ethanol share every 10 s, only from a unit that lists it (fuelmix.js); never guessed
            if (this.ethanol !== false && Date.now() >= (this.nextEth || 0) && this.link.physical && this.units.answering(ECU, Date.now())) {
                this.nextEth = Date.now() + 10000;
                const e = await this.readEthanol();
                if (!this.on || gen !== this.gen) return;
                if (e != null) v.ethanol = e;
            }
            // the cooling every 2 s, petrol engines only (COOL)
            if (this.cooling !== false && this.o.petrol && this.o.petrol() && Date.now() >= (this.nextCool || 0) && this.units.answering(ECU, Date.now())) {
                this.nextCool = Date.now() + COOL_MS;
                const c = await this.readCooling();
                if (!this.on || gen !== this.gen) return;
                Object.assign(v, c);
            }
            if (!this.on || gen !== this.gen) return;
            Object.assign(this.values, v);
            if (this.o.onValues) this.o.onValues(v);
            await new Promise((res) => setTimeout(res, this.o.gapMs == null ? 40 : this.o.gapMs));
        }
    }

    /**
     * The ethanol share, %: first OBD 01 40 (is PID 52 listed?), then 01 52. this.ethanol: null not known yet, true
     * listed, 'did' not listed, so the unit's own value 55 0D is asked (once a minute while it says 0, which is no
     * reading), false neither (refused, or no answer SINGLE_TRIES times while the unit answers other reads): never again.
     * Not counted in the unit's answers (lib/live.js): a unit may stay silent on an OBD read it does not support.
     */
    async readEthanol() {
        const byDid = async () => {
            const r = await this.link.read(ECU, 0x550D, 1500), e = FM.parseEthanolDid(r);
            if (e != null) { this.didTries = 0; this.ethSeen = true; return e; }
            if (r && r[0] === 0x62) this.nextEth = Date.now() + 60000;
            // a unit that gave the share before is not given up for missed answers on the road, only for a refusal
            else if ((!this.ethSeen || (r && r[0] === 0x7F)) && (this.didTries = (this.didTries || 0) + 1) >= SINGLE_TRIES) this.ethanol = false;
            return null;
        };
        const obd = (pid) => this.link.physical(ECU, 0x01, [pid], 1500, (u) => (u[0] === 0x41 && u[1] === pid) || (u[0] === 0x7F && u[1] === 0x01));
        try {
            if (this.ethanol === 'did') return await byDid();
            if (this.ethanol == null) {
                const r = await obd(0x40);
                const listed = FM.ethanolListed(r);
                if (listed === false || (r && r[0] === 0x7F)) { this.ethanol = 'did'; return await byDid(); }
                if (listed !== true) { if ((this.ethTries = (this.ethTries || 0) + 1) >= SINGLE_TRIES) this.ethanol = 'did'; return null; }
                this.ethanol = true;
                if (this.o.log) this.o.log.info('dme: the engine unit reports the ethanol share (PID 52)');
            }
            return FM.parseEthanol(await obd(0x52));
        } catch (e) { return null; }
    }

    /**
     * The cooling values (COOL) in one request; once the unit refused it MULTI_FAILS times in a row (one identifier it
     * lacks spoils the whole request), one identifier a request. Not counted in the unit's answers (lib/live.js), as the ethanol read: a unit
     * may stay silent on one it lacks. Returns { coolantTarget, thermostat, fan, fanRpm } with what came in range.
     */
    async readCooling() {
        if (!this.coolSeen) { this.coolSeen = {}; this.coolMiss = {}; this.coolGone = {}; }
        const keys = Object.keys(COOL).filter((k) => !this.coolGone[k]), got = {};
        if (!keys.length) { this.cooling = false; return {}; }
        try {
            if (this.coolMulti !== false) {
                const uds = await this.link.readMany(ECU, keys.map((k) => parseInt(k, 16)), 1500);
                Object.assign(got, M.parseMulti(uds, COOL));
                // MULTI_FAILS refusals in a row: one may be another app's reply (F111)
                if (uds && uds[0] === 0x7F) { if ((this.coolFails = (this.coolFails || 0) + 1) >= MULTI_FAILS) this.coolMulti = false; }
                else if (uds) this.coolFails = 0;
            }
            if (this.coolMulti === false) {
                for (const k of keys) {
                    if (!this.on) break;
                    Object.assign(got, M.parseMulti(await this.link.read(ECU, parseInt(k, 16), 1500), { [k]: COOL[k] }));
                }
            }
        } catch (e) { /* no answer: nothing this time */ }
        const v = {}, answering = this.units.answering(ECU, Date.now());
        keys.forEach((k) => {
            const name = COOL[k].name;
            if (ok(name, got[k])) { v[name] = got[k]; this.coolSeen[k] = true; this.coolMiss[k] = 0; }
            else if (!this.coolSeen[k] && answering && (this.coolMiss[k] = (this.coolMiss[k] || 0) + 1) >= SINGLE_TRIES) this.coolGone[k] = true;
        });
        if (Object.keys(COOL).every((k) => this.coolGone[k])) this.cooling = false;
        return v;
    }

    /** A value this car never gave, though it was asked on its own SINGLE_TRIES times. */
    givenUp(name) { return !this.seen[name] && (this.tries[name] || 0) >= SINGLE_TRIES; }

    /** One value on its own: its identifier, else its OBD PID. null when the car has neither. */
    async single(name) {
        const k = Object.keys(DIDS).filter((x) => DIDS[x].name === name)[0];
        try {
            const uds = await this.ask(() => this.link.read(ECU, parseInt(k, 16), 1500));
            const one = M.parseMulti(uds, { [k]: DIDS[k] })[k];
            if (ok(name, one)) return one;
            const o = OBD[name];
            if (!o || !this.link.physical) return null;
            const r = await this.ask(() => this.link.physical(ECU, 0x01, [parseInt(o.obd, 16)], 1500, (u) => (u[0] === 0x41 && u[1] === parseInt(o.obd, 16)) || (u[0] === 0x7F && u[1] === 0x01)));
            if (!r || r[0] !== 0x41 || r.length < 2 + o.bytes) return null;
            let raw = 0;
            for (let i = 0; i < o.bytes; i++) raw = raw * 256 + r[2 + i];
            const val = raw * o.factor + (o.offset || 0);
            return val >= o.min && val <= o.max ? val : null;
        } catch (e) { return null; }
    }
}

/**
 * A V8's second engine unit (0x13, bank 2, lib/engine.js): its manifold pressure and wastegate, as the first unit's
 * (DIDS). main.js turns them into bank 2's boost and wastegate. The same rules as DmeReader: read only (22), only while
 * Datalog is shown, and a quiet unit asked again with one probe every few seconds.
 *
 *   const b2 = new Bank2Reader(link, { onValues(v) });   v: { charge2 bar abs, wastegate2 % open }
 */
const BANK2 = { '4A2D': Object.assign({}, DIDS['4A2D'], { name: 'charge2', range: 'manifold' }),
    '5927': Object.assign({}, DIDS['5927'], { name: 'wastegate2', range: 'wastegate' }) };
class Bank2Reader {
    constructor(link, opts) {
        this.link = link;
        this.o = opts || {};
        this.on = false;
        this.gen = 0;
        this.values = {};
        this.multi = null; this.multiFails = 0;
        this.units = this.o.units || new Live.Units();
        this.stats = newStats();
    }
    start() { if (this.on) return; this.on = true; this.loop(++this.gen); }
    stop() { if (!this.on) return; this.on = false; this.gen++; if (this.link && this.link.cancel) this.link.cancel(); }
    async ask(fn) {
        let r = null;
        try { r = await fn(); } catch (e) { r = null; } finally { this.units.asked(ECU2, Date.now(), r); countReply(this.stats, r); }
        return r;
    }
    async loop(gen) {
        const keys = Object.keys(BANK2);
        while (this.on && gen === this.gen) {
            if (!this.units.due(ECU2, Date.now())) { await new Promise((res) => setTimeout(res, 250)); continue; }
            let got = {};
            if (this.multi !== false) {
                const uds = await this.ask(() => this.link.readMany(ECU2, keys.map((k) => parseInt(k, 16)), 1500));
                if (!this.on || gen !== this.gen) return;
                got = M.parseMulti(uds, BANK2);
                if (uds && Object.keys(got).length) { this.multi = true; this.multiFails = 0; }
                else if (uds && uds[0] === 0x7F && this.multi !== true && ++this.multiFails >= MULTI_FAILS) this.multi = false;   // one identifier a request (F111)
            } else {
                for (const k of keys) {
                    const uds = await this.ask(() => this.link.read(ECU2, parseInt(k, 16), 1500));
                    if (!this.on || gen !== this.gen) return;
                    Object.assign(got, M.parseMulti(uds, { [k]: BANK2[k] }));
                }
            }
            const v = {};
            keys.forEach((k) => { const d = BANK2[k]; if (ok(d.range, got[k])) v[d.name] = got[k]; });
            if (Object.keys(v).length) { Object.assign(this.values, v); if (this.o.onValues) this.o.onValues(v); }
            await new Promise((res) => setTimeout(res, this.o.gapMs == null ? 100 : this.o.gapMs));
        }
    }
}

module.exports = { DmeReader, Bank2Reader, DIDS, OBD, COOL, ECU, ECU2, GROUPS, SINGLE_TRIES, newStats, countReply };
