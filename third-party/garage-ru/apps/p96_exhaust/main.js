// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
// The gear decoding is adapted from the idrive7-apps kit (kit/runtime/car.js), MIT, Copyright (c) 2026
// cauliflowermossgrape; see NOTICE.
'use strict';
/**
 * Exhaust (Paget96 Garage, id p96_exhaust): the exhaust from the engine to the tail pipe. The flap with your own rules,
 * the particulate filter and its regenerations, the catalyst warm-up, how the sound is made and how to get a better one
 * without changing anything, and a setup page of what the exhaust has.
 *
 * Where the values come from:
 *   broadcast (always, nothing is sent to the car): CDS statusEngineSpeed2, statusEngineTemperature (coolant);
 *     Vehicle2 statusCarSpeed2 (the km Exhaust counts itself, also read every second); VehicleInformation statusGearboxDrive / DataPowerTrain2
 *     (gear); FES statusFESVehicleDynamicSwitchHMI and, on M cars, MDrive controlDisplayMSystems (drive mode,
 *     lib/drivemode.js); EnvironmentalInformation ExteriorTemperature
 *   the engine unit, 22 <DID> (several in one request, lib/reads.js) through the kit's read-only link, while the screen is shown (exlink.js):
 *     soot, ash, filter load and temperature, exhaust after the catalyst, exhaust camshaft, load (model.js CATALOG);
 *     with the screen closed only load and exhaust temperature, once a second, while a rule on them can decide a flap
 *
 * The one write (D21): the exhaust flap, 2F 60 FD on the engine unit (exlink.js check() lets nothing else through),
 * only when the flap control is armed in Settings (Simulated by default), on a button press, a change of what the
 * rules decide or the car coming up. Opening the app sends nothing by itself.
 */
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const UI = require('./garage_ui');
const Report = require('./garage_report');
const E = require('./garage_engine');
const M = require('./model');
const R = require('./rules');
const F = require('./flap');
const VIEW = require('./view');
const DEMO = require('./demo');
const { ExLink } = require('./exlink');
const ClusterGear = (function () { try { return require('./kit/cluster-gear'); } catch (e) { return require('../../kit/runtime/cluster-gear'); } })();
const Sleep = (function () { try { return require('./kit/sleep'); } catch (e) { return require('../../kit/runtime/sleep'); } })();
const Reads = (function () { try { return require('./garage_reads'); } catch (e) { return require('../../lib/reads'); } })();   // several values in one request (F110)
const { DriveMode } = (function () { try { return require('./garage_drivemode'); } catch (e) { return require('../../lib/drivemode'); } })();

const CDS = 'de.bmw.infotainment.vehicle.CDS', VEH = 'de.bmw.infotainment.vehicle.Vehicle2', VI = 'de.bmw.infrastructure.VehicleInformation';
const FES = 'de.bmw.infotainment.drivingexcitement.FES', ENV = 'de.bmw.infrastructure.EnvironmentalInformation';
const PT = 'de.bmw.powertrain.Powertrain', MDRIVE = 'de.bmw.infotainment.misc.MDrive';
const HOUR = 3600000, MIN = M.MIN, STALE = 5000;
const ENGINE_STOPPED_RPM = 400;     // a hybrid's stopped engine leaves its run-down value (kit/car.js)
// the gear: names or wire numbers (G1 = 3 .. G10 = 12, R = 1, N_OR_P = 2), and DataPowerTrain2's selection (_1 = 5 ..)
const GEARS = { G1: 1, G2: 2, G3: 3, G4: 4, G5: 5, G6: 6, G7: 7, G8: 8, G9: 9, G10: 10, R: -1, N_OR_P: 0 };
const gearOf = (x) => (typeof x === 'number' ? (x >= 3 && x <= 12 ? x - 2 : x === 1 ? -1 : x === 2 ? 0 : undefined) : GEARS[x]);
const selGear = (x) => { const n = typeof x === 'number' ? x : /^_\d$/.test(String(x)) ? 4 + Number(String(x).slice(1)) : undefined; return n >= 5 && n <= 13 ? n - 4 : n >= 1 && n <= 4 ? 0 : undefined; };
const ORD = ['', '1st', '2nd', '3rd'];

mgu.run({
    async start(ctx) {
        const { ui, settings, log } = ctx;
        // a timer that throws is logged, once per message, and keeps running: uncaught, the kit ends the app (F229)
        const warned = {};
        const safe = (name, fn) => () => {
            const bad = (e) => { const t = name + ': ' + (e && e.message ? e.message : e); if (warned[name] !== t) { warned[name] = t; log.warn(t); } };
            try { const r = fn(); if (r && typeof r.catch === 'function') r.catch(bad); } catch (e) { bad(e); }
        };
        UI.attach(ctx);         // the layout setting, and touch in the Standard layout
        const t0 = Date.now();
        // the car on Home turns with a finger, sideways only, 35 degrees either way (owner 2026-12-01 22:35, 23:13: 70 in all)
        const C3 = (() => { try { return require('./garage_car3d'); } catch (e) { try { return require('../../lib/car3d'); } catch (e2) { return null; } } })();
        // a finger turns it from about 18 degrees one way to 23 the other (owner 2026-12-11, his screenshots: "to da bude maksimum")
        const TURN = !C3 ? { view: () => ({ yaw: 2.5, pitch: 70 }), down() {}, move() {}, up() {} } : C3.Turner({ yaw: 2.5, pitch: 70 }, { minPitch: 70, maxPitch: 70, yawSpan: 21, rest: 6000 });
        let carDrag = false;
        if (ctx.onTouch) ctx.onTouch((phase, x, y) => {
            const t = Date.now(), b = VIEW.carBox.box;
            if (phase === 1) {
                if (!b || V.page !== M.HOME || V.mode !== 'main' || V.dialog || x < b.x || x >= b.x + b.w || y < b.y || y >= b.y + b.h) return false;
                TURN.down(x, y, t); carDrag = true; changed(); return true;
            }
            if (carDrag) { if (phase === 2) TURN.move(x, y, t); else { TURN.up(t); carDrag = false; } changed(); return true; }
            return false;
        });

        /* ---------- what Exhaust keeps (data/exhaust.json) ---------- */
        const FILE = path.join(ctx.dataDir, 'exhaust.json');
        let P = {};
        try { P = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { /* first start */ }
        P = Object.assign({ rules: R.defaults(), modes: {}, flapLog: [], regens: [], loads: [], loadsKm: [], drives: [], ash: [], km: 0,
            warm: null, warmWhen: null, warmOutside: null, lightOffs: [], starts: [], setup: Object.assign({}, M.SETUP_DEFAULT), caps: {}, carKey: 'car' }, P);
        P.setup = M.migrateSetup(P.setup);
        const caps = () => (P.caps[P.carKey] = P.caps[P.carKey] || {});
        let saveTimer = null;
        const save = () => {
            if (saveTimer) return;
            saveTimer = setTimeout(() => {
                saveTimer = null;
                try { fs.writeFileSync(FILE + '.tmp', JSON.stringify(P)); fs.renameSync(FILE + '.tmp', FILE); } catch (e) { log.warn('save: ' + e); }
            }, 2000);
        };
        let version = 0, loop = null;
        const changed = () => { version++; if (loop && loop.kick) loop.kick(); };
        const found = (k, yes) => { if (M.found(caps(), k, yes)) { save(); changed(); } };
        /*
         * F111: a value was noted as "not on this car" from one refusal, which may be another app's (every app sees every
         * unit's replies), and was never asked again. Now it takes the unit's refusals in a row (lib/reads.js, and
         * REFUSED_AFTER below for the OBD reads); what the old rule noted is forgotten once, so it is asked again.
         */
        if (P.capsV !== 2) {
            Object.keys(P.caps || {}).forEach((car) => { const c = P.caps[car] || {}; Object.keys(c).forEach((k) => { if (c[k] === false && k !== 'flap' && k !== 'flap2') delete c[k]; }); });
            P.capsV = 2;
        }
        const REFUSED_AFTER = 3, refusedRow = {};
        /** One more refusal of key in a row (true once it is REFUSED_AFTER), or an answer (clears the count). */
        const refusedNow = (key, refused) => { if (!refused) { delete refusedRow[key]; return false; } return (refusedRow[key] = (refusedRow[key] || 0) + 1) >= REFUSED_AFTER; };
        /* the engine (lib/engine.js): fuel, cylinders, one or two engine units, asked once and kept (engine.json) */
        const engineStore = E.fileStore(fs, path.join(ctx.dataDir, 'engine.json'));
        let detector = null;
        const engineFacts = () => (detector ? detector.facts : engineStore.get() || {});

        /* ---------- live values ---------- */
        const v = {}, at = {};
        const seenModes = new Set(), driveMode = new DriveMode();
        let ownGear = false;          // the gearbox itself sends the engaged gear
        const put = (k, x) => { if (x === null || x === undefined || (typeof x === 'number' && !isFinite(x))) return; v[k] = x; at[k] = Date.now(); };
        const fresh = (k, ms) => (at[k] && Date.now() - at[k] < (ms || STALE) ? v[k] : null);

        const link = new ExLink(ctx.signals, log);
        let linkReady = null;
        const getLink = () => linkReady || (linkReady = link.init().catch((e) => { log.warn('diagnostic link: ' + e); return link; }));
        getLink();
        /*
         * The engine unit's values go out several in one request (lib/reads.js, F110). A read while neither the screen
         * nor a flap rule wants values is not sent (undefined), so it never counts as a unit that stopped answering.
         */
        const reader = new Reads.Reader({
            read: (addr, did) => (link.reading ? link.value(did, addr) : Promise.resolve(undefined)),
            readMany: (addr, dids) => (link.reading ? link.values(dids, addr) : Promise.resolve(undefined)),
            wake: (addr) => link.wake(addr),
        });
        UI.T.source(() => settings.get('timeZone'));   // times shown in the car's zone (Display card, Time zone)
        UI.T.watchCluster(ctx.signals, log);           // Auto: the offset of the cluster's own clock, once it sends it
        let carSeen = false;
        // Demo data is On or Off, Off by default; it never turns on by itself (owner, 2026-11-26 20:20, D26)
        const useDemo = () => UI.demoOn(settings.get('demo'));

        /* ---------- drives, cold starts and the km (always, from the broadcasts) ---------- */
        // one drive across a hybrid's engine stops and start-stop (T47): the record is saved at every stop and
        // updated while the same drive goes on; its minutes are the engine's running time
        let drive = null, lastSpeedT = 0, warmRec = null;
        const join = new E.DriveJoin();
        function engineStarted() {
            const now = Date.now(), cl = fresh('coolant', 60000);
            if (join.started(now) && drive) drive.runFrom = now;
            else drive = { start: now, coolant: cl, runMs: 0, runFrom: now };
            if (cl != null && cl < M.COLD_COOLANT) {
                warmRec = { start: now, curve: [], outside: fresh('outside', 600000) };
                log.info('cold start, coolant ' + cl + ' °C');
            }
        }
        function engineStopped() {
            const now = Date.now();
            join.stopped(now);
            if (drive && drive.runFrom != null) {
                drive.runMs += now - drive.runFrom; drive.runFrom = null;
                if (M.keepDrive(P, drive)) save();
            }
            warmRec = null;
        }
        const bg = [
            [CDS, {
                statusEngineSpeed2: (x) => {
                    const r = x && x.actualValueRPMEngineCrankshaft;
                    if (typeof r !== 'number' || r === 65535) return;
                    const rpm = r * 0.25 < ENGINE_STOPPED_RPM ? 0 : r * 0.25, was = v.rpm;
                    put('rpm', rpm); carSeen = true;
                    if (!caps().rpm) found('rpm', true);
                    if (rpm > 0 && !(was > 0)) engineStarted();
                    if (rpm === 0 && was > 0) engineStopped();
                },
                statusEngineTemperature: (x) => {
                    const c = x && x.temperatureEngineDrive;
                    const cc = E.engineTemp(c, 'coolant');   // F307: out of range is no value
                    if (cc !== null) { put('coolant', cc); if (!caps().coolant) found('coolant', true); }
                },
            }],
            [VEH, {
                statusCarSpeed2: (x) => {
                    const s = x && x.speedVehicleCentreOfGravity;
                    if (typeof s !== 'number' || s === 65535) return;
                    const kmh = s * 0.015625, now = Date.now();
                    if (lastSpeedT && now - lastSpeedT < 5000 && kmh > 0.5) P.km += kmh * (now - lastSpeedT) / HOUR;
                    lastSpeedT = now; put('speed', kmh); join.speed(now, kmh);
                    if (!caps().speed) found('speed', true);
                },
            }],
            [VI, {
                statusGearboxDrive: (x) => { const g = gearOf(x && x.statusActualGearDrive); if (g !== undefined) { ownGear = true; put('gear', g); if (!caps().gear) found('gear', true); } },
                DataPowerTrain2: (x) => { const g = selGear(x && x.statusGearSelectionDrive); if (g !== undefined) { if (g > 0) ownGear = true; put('gear', g); if (!caps().gear) found('gear', true); } },
            }],
            // a manual's gear, from the cluster; a gearbox that sends its own wins
            [PT, {
                dataDisplayGearboxSecure: (x) => {
                    const g = ClusterGear.read(x);
                    if (ownGear) return;
                    if (g) { put('gear', g.gear); if (!caps().gear) found('gear', true); } else at.gear = 0;
                },
            }],
            [FES, {
                statusFESVehicleDynamicSwitchHMI: (x) => {
                    const raw = (x && typeof x === 'object' ? x.actualValueModeDrivingExperience : x);
                    if (raw === undefined || raw === null || raw === '' || raw === 'SIGNAL_UNBEFUELLT') return;
                    // every value is kept, a mode this app does not know too: an unknown one used to be dropped, so the
                    // mode stayed at the last known one (owner, 2026-12-01: Sport plus and Sport individual not seen)
                    if (!seenModes.has(String(raw))) { seenModes.add(String(raw)); log.info('drive mode from the car: ' + raw + ' = ' + R.modeWords(raw)); }
                    driveMode.fromCar(raw, R.modeClass(raw) !== null);
                    put('mode', driveMode.now());
                    if (R.modeClass(raw) === null) return;
                    if (!caps().mode) found('mode', true);
                    if (R.isPhevMode(raw)) hybridRules();
                },
            }],
            // an M car's own engine setting: the usual mode above can stay at Comfort there (F121)
            [MDRIVE, {
                controlDisplayMSystems: (x) => {
                    if (!driveMode.fromM(x)) return;
                    const raw = 'M Drive ' + JSON.stringify(x.controlDisplayEngineMode);
                    if (!seenModes.has(raw)) { seenModes.add(raw); log.info('engine setting from the car: ' + raw); }
                    put('mode', driveMode.now());
                    if (!caps().mode) found('mode', true);
                },
            }],
            [ENV, {
                ExteriorTemperature: (x) => {
                    const r = x && x.temperatureExterior;
                    if (typeof r !== 'number' || r === 255) return;
                    put('outside', r * 0.5 - 40);
                    if (!caps().outside) found('outside', true);
                },
            }],
        ];
        // the speed re-read every second: the car sends it only when it changes, so at a steady speed the km went uncounted (F315)
        Promise.all(bg.map((b) => ctx.signals.watch(b[0], '1', b[1], log, b[0] === VEH ? { pollMs: 1000 } : undefined)))
            .then((all) => log.info('signals: ' + all.map((s) => s.iface.split('.').pop() + (s.error ? ' (' + s.error + ')' : '')).join(', ')))
            .catch((e) => log.warn('signals: ' + e));

        /* ---------- the engine unit's values while the screen is shown (the rules' few in the background: bgTick) ---------- */
        let shown = false, reading = false;
        const pick = {};                 // value -> the catalog entry that answered
        let catNow = null;
        /**
         * The values this engine has: a diesel's unit has its own identifiers. The fuel may become known only after some
         * were asked (or in an older version were always asked) by the petrol list: what that found is forgotten once.
         */
        const catalog = () => {
            const cat = M.catalogFor(engineFacts().fuel);
            if (cat !== catNow) { if (catNow) Object.keys(pick).forEach((k) => { delete pick[k]; }); catNow = cat; }
            if (cat === M.CATALOG_DIESEL && caps().list !== 'diesel') {
                const c = caps();
                Object.keys(M.CATALOG).concat(Object.keys(cat)).forEach((k) => { delete c[k]; delete v[k]; delete at[k]; });
                c.list = 'diesel';
                save(); changed();
            }
            return cat;
        };
        /**
         * These values in one round: { key: value or null }. Each key's first catalog entry that answers is used from
         * then on; until then the next entry is asked in a second round when the first is refused. All keys of a round go
         * out together, several in one request once the reader knows their lengths.
         */
        async function readValues(keys) {
            const cat = catalog(), c = caps(), out = {};
            let todo = keys.filter((k) => cat[k] && !(c[k] === false && !pick[k])).map((k) => ({ k: k, tries: pick[k] ? [pick[k]] : cat[k], i: 0, refused: 0 }));
            while (todo.length) {
                const got = await reader.read(0x12, todo.map((q) => q.tries[q.i].did));
                const next = [];
                todo.forEach((q) => {
                    const e = q.tries[q.i], r = got[e.did];
                    out[q.k] = null;
                    if (!r) return;                                          // no answer (ignition off) or the screen left
                    const x = M.decode(e, r);
                    if (x !== null) { pick[q.k] = e; found(q.k, true); out[q.k] = x; return; }
                    if (Reads.none(r)) q.refused++;                          // busy or "not now" is no proof (F111)
                    if (++q.i < q.tries.length) next.push(q);
                    else if (q.refused === q.tries.length && !pick[q.k]) found(q.k, false);
                });
                todo = next;
            }
            return out;
        }
        const FAST = ['egt', 'pfTemp', 'soot', 'load', 'engLoad', 'regenState', 'noxIn', 'noxOut'], SLOW = ['ash', 'exVanos', 'catO2', 'sinceKm', 'gapKm', 'adblueKm', 'scrClean', 'dpDde'];
        let slowAt = 0;
        let engineNow = null;            // the engine of the last frame: the regeneration's temperatures follow its filter
        const regen = new M.Regen(P.regens, () => E.filterFigures(engineNow), P.sinceKm);
        async function readLoop() {
            if (reading) return;
            reading = true;
            await getLink();
            try {
                while (shown) {
                    if (useDemo() || !link.available) { await sleep(1000); continue; }
                    const keys = FAST.concat(Date.now() - slowAt > 30000 ? SLOW : []);
                    if (keys.length > FAST.length) slowAt = Date.now();
                    if (keys.length > FAST.length) await readEngine();      // first: the fuel says which list to ask
                    const got = await readValues(keys);
                    Object.keys(got).forEach((k) => { if (shown && got[k] !== null) put(k, got[k]); });
                    afterRead();
                    await sleep(700);
                }
            } catch (e) { log.warn('engine values: ' + e); }
            reading = false;
        }
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        /** The engine's facts once a start, and on a diesel the AdBlue tank (OBD 01 85), every 30 s with the slow values. */
        async function readEngine() {
            const el = link.engineLink && link.engineLink();
            if (!el) return;
            if (!detector) detector = new E.Detector(el, engineStore, log);
            if (!detector.known()) { await detector.run(); changed(); }
            if (detector.facts.fuel === 'diesel' && caps().adblue !== false) {
                const r = await el.physical(0x12, 0x01, [0x85], 1500, (x) => (x[0] === 0x41 && x[1] === 0x85) || (x[0] === 0x7F && x[1] === 0x01)).catch(() => null);
                const lv = E.parseAdBlue(r);
                if (lv != null) { refusedNow('adblue', false); put('adblue', lv); found('adblue', true); } else if (r && refusedNow('adblue', Reads.none(r))) found('adblue', false);
            }
            // the standard OBD values T33 adds: the pressure across the particulate filter per bank (01 7A, 7B) and the
            // catalysts' own temperatures (01 3C bank 1, 3D bank 2); each asked until the car says it has none
            const obd = async (key, pid, parse) => {
                if (caps()[key] === false) return;
                const r = await el.physical(0x12, 0x01, [pid], 1500, (x) => (x[0] === 0x41 && x[1] === pid) || (x[0] === 0x7F && x[1] === 0x01)).catch(() => null);
                const x = parse(r, pid);
                if (x != null) { refusedNow(key, false); put(key, x); found(key, true); } else if (r && refusedNow(key, Reads.none(r) || r[0] === 0x41)) found(key, false);
            };
            if (detector.facts.engine !== false) {
                await obd('dp1', 0x7A, E.parseFilterDp); await obd('dp2', 0x7B, E.parseFilterDp);
                await obd('catT1', 0x3C, E.parseCatTemp); await obd('catT2', 0x3D, E.parseCatTemp);
            }
        }
        let lastSootAt = 0, lastLoadAt = 0, lastLoadKm = -1e9, lastAshKm = -1e9;
        function afterRead() {
            const now = Date.now();
            regen.feed(now, { pfTemp: fresh('pfTemp'), soot: fresh('soot'), load: fresh('load'), km: Math.round(P.km), odo: P.km,
                state: fresh('regenState'), sinceKm: fresh('sinceKm', 5000) });
            if (regen.changed) { regen.changed = false; P.regens = regen.history; save(); }
            // the counter is kept, so one that finished with the app closed is noticed at the next start
            if (regen.since != null && (P.sinceKm == null || Math.abs(P.sinceKm - regen.since) >= 1)) { P.sinceKm = regen.since; save(); }
            const soot = fresh('soot');
            if (soot != null && now - lastSootAt > 10 * MIN) { lastSootAt = now; P.soots = (P.soots || []).concat([[now, Math.round(soot * 10) / 10]]).filter((p) => now - p[0] < 57 * M.DAY).slice(-1400); save(); }
            const load = fresh('load');
            if (load != null && now - lastLoadAt > 10 * MIN) { lastLoadAt = now; P.loads.push([now, Math.round(load * 10) / 10]); P.loads = P.loads.filter((p) => now - p[0] < 57 * M.DAY).slice(-1400); save(); }
            if (load != null && P.km - lastLoadKm > 10) { lastLoadKm = P.km; P.loadsKm.push([Math.round(P.km), Math.round(load * 10) / 10]); P.loadsKm = P.loadsKm.slice(-300); }
            const ash = fresh('ash', 60000);
            if (ash != null && P.km - lastAshKm > 200) {
                lastAshKm = P.km;
                const last = P.ash[P.ash.length - 1];
                if (!last || Math.abs(last[1] - ash) > 0.01 || P.km - last[0] > 2000) { P.ash.push([Math.round(P.km), Math.round(ash * 100) / 100]); P.ash = P.ash.slice(-200); save(); }
            }
            const cat = fresh('catO2', 60000);
            if (cat != null || fresh('egt') != null) P.setupFound = Object.assign(P.setupFound || {}, { cat: true });
            if (fresh('soot') != null) P.setupFound = Object.assign(P.setupFound || {}, { opf: true });
            // the cold start's warm-up curve, every 5 s for 5 minutes (needs the screen: the exhaust is read only then)
            if (warmRec) {
                const s = Math.round((now - warmRec.start) / 1000), egt = fresh('egt'), cl = fresh('coolant', 60000);
                const lastS = warmRec.curve.length ? warmRec.curve[warmRec.curve.length - 1][0] : -5;
                if (egt != null && s - lastS >= 5) warmRec.curve.push([s, Math.round(egt), cl == null ? null : Math.round(cl)]);
                if (s > 300) {
                    if (warmRec.curve.length > 10) {
                        P.warm = warmRec.curve; P.warmWhen = 'Last cold start, ' + M.clock(warmRec.start); P.warmOutside = warmRec.outside;
                        const lo = M.lightOff(warmRec.curve.map((p) => [p[0], p[1]]));
                        if (lo != null) { P.lightOffs.push(lo); P.lightOffs = P.lightOffs.slice(-10); }
                        save();
                    }
                    warmRec = null;
                }
            }
        }

        /* ---------- the flap ---------- */
        // no arming (owner 2026-12-02 01:52: the app works at once); the demo never reaches the car (its own control)
        const armed = () => true;
        // engine running or ignition on; a car that does not say its state goes by its engine speed, where it sends one
        const carState = Sleep.of(ctx.signals, log);
        const awake = () => fresh('rpm') > 0 || (carState.ignition() === null ? !at.rpm : carState.ignition());
        const control = new F.FlapControl({ link: link, armed: armed, awake: awake, hold: () => settings.get('hold') !== false && settings.get('hold') !== 'off',
            mhd: () => settings.get('mhdFlap') === 'on', log: log, onChange: changed });
        const demoControl = new F.FlapControl({ link: null, armed: () => false, log: { info() {}, warn() {} }, onChange: changed });
        let demoFlaps = 1;
        demoControl.setUnits([{ addr: 0x12, el: true }]);
        /** The demo car of Settings (lib/engine.js DEMO_CARS): its flaps on the demo flap control. */
        const demoCar = () => E.demoCar(settings.get('demoCar'));
        function demoUnits() {
            const n = demoCar().flaps;
            if (n === demoFlaps) return;
            demoFlaps = n;
            demoControl.setUnits(n === 2 ? [{ addr: 0x12, el: true }, { addr: 0x13, el: true }] : n ? [{ addr: 0x12, el: true }] : [], 1);
        }
        const rules = new R.Rules(P.rules);
        /** A plug-in hybrid, seen by its own driving modes: its Electric modes rule, once, switched off (T331). */
        function hybridRules() {
            if (P.hybridRule || useDemo()) return;
            if (!rules.list.some((r) => r.when && r.when.kind === 'mode' && r.when.value === 'eco')) rules.list.push(R.hybridRule(rules.nextId()));
            P.hybridRule = true; P.rules = rules.list;
            log.info('plug-in hybrid: the Electric modes rule added (off)');
            save(); changed();
        }
        const demoRules = new R.Rules(R.defaults());
        let probed = false, probeTimer = null;
        /** The engine unit was asleep at the probe: again every 10 s, only with the screen shown or the engine running. */
        const probeLater = () => {
            if (probeTimer) return;
            probeTimer = setTimeout(() => {
                probeTimer = null;
                if (probed) return;
                if (link.available && (shown || fresh('rpm') > 0)) { link.wake(0x12); probe(); } else probeLater();
            }, 10000);
        };
        async function probe() {
            if (probed) return;
            await getLink();
            if (!link.available) return;
            probed = true;
            try {
                const units = await link.probe();
                if (!units.length && !link.answered) { probed = false; probeLater(); return; }       // no answer is no proof (F111)
                found('flap', units.length > 0);
                found('flap2', units.length > 1);
                P.setupFound = Object.assign(P.setupFound || {}, { flaps: units.length });
                // what the engine unit reports fills in only what the driver has not set: a removed flap still answers
                if (units.length && !(P.setupUser || {}).flaps) P.setup.flaps = String(Math.min(2, units.length));
                control.setUnits(units, Number(settings.get('leftIs')) || 1);
                save(); changed();
            } catch (e) { probed = false; probeLater(); log.warn('flap probe: ' + e); }
        }
        link.onAvailable((on) => { if (on) { control.linkUp(); if (armed() || shown) probe(); } changed(); });
        const guard = {}, decided = {};
        const modeOf = (side) => P.modes[side] || P.modes.both || 'OEM';
        /** The rule values now: stale ones are none (an rpm older than 5 s holds no rule). */
        const ruleVals = () => {
            const d = UI.T.carNow();   // the car's time of day (the head unit keeps UTC)
            return { rpm: fresh('rpm'), speed: fresh('speed'), load: fresh('engLoad'), gear: fresh('gear', 10000), mode: fresh('mode', 3600000),
                coolant: fresh('coolant', 60000), minutes: d.getHours() * 60 + d.getMinutes(), egt: fresh('egt') };
        };
        function detailOf(r, vals) {
            if (!r) return 'no rule holds';
            const c = r.when, x = R.valueOf(c.kind, vals);
            if (c.kind === 'rpm') return R.thousands(x) + ' rpm' + (vals.gear > 0 ? ', ' + (ORD[vals.gear] || vals.gear + 'th') + ' gear' : '');
            if (c.kind === 'mode') return (R.modeWords(x) || '') + ' selected';
            if (c.kind === 'time') return 'at ' + R.hhmm(x);
            if (c.kind === 'gear') return (ORD[x] || x + 'th') + ' gear';
            const k = R.KINDS[c.kind];
            return k.label.toLowerCase().replace(' temp', '') + ' ' + R.amountText(c.kind, x);
        }
        /** A few times a second: what the rules and the buttons want, and the flap sent there when it changed. */
        function flapTick() {
            const d = useDemo(), ctl = d ? demoControl : control, rs = d ? demoRules : rules;
            const vals = d ? Object.assign({ minutes: 18 * 60 + 42 }, DEMO.values(Date.now())) : ruleVals();
            rs.tick(vals);
            const limit = Number(settings.get('closeLimit') == null ? 4000 : settings.get('closeLimit')) || 0;
            ctl.sides().forEach((side) => {
                const r = rs.pick(side);
                const dd = F.decide({ mode: d ? (demoModes[side] || demoModes.both || 'AUTO') : modeOf(side), rule: r, rpm: vals.rpm, limit: limit, armed: !d && armed(), paused: guard[side] });
                guard[side] = dd.paused;
                decided[side] = dd;
                const f = ctl.flaps[side];
                if (d || !caps().flap) return;
                if (dd.action === f.sent && !f.busy) return;
                if (f.busy && f.requested === dd.action) return;
                if (armed() && !link.available) return;           // the car asleep: goes when it comes up
                if (!awake()) return;                             // switched off: goes when it is on
                const prev = P.flapLog[0];
                ctl.set(side, dd.action);
                if (!prev || prev.action !== dd.action || prev.reason !== dd.reason) {
                    P.flapLog.unshift({ t: Date.now(), action: dd.action, rule: r && dd.action === r.action ? r.name : null, reason: dd.reason, detail: detailOf(r, vals), side: side });
                    P.flapLog = P.flapLog.slice(0, 400);
                    save();
                }
            });
        }
        setInterval(safe('flap', flapTick), 250);

        /**
         * With the screen closed, AUTO keeps working (D25): the values a switched-on rule needs from the engine unit (load,
         * exhaust temperature; F34) are read about once a second, only while a real flap is in AUTO and the engine runs
         * (the rpm broadcast): a parked car is never asked, so it can sleep (F82).
         */
        let bgBusy = false;
        async function bgTick() {
            if (shown || reading || bgBusy) return;
            const auto = !useDemo() && caps().flap && fresh('rpm') > 0 && control.sides().some((s) => modeOf(s) === 'AUTO');
            const keys = auto ? rules.diagKeys() : [];
            link.setBackground(keys.length > 0);
            if (!keys.length) return;
            bgBusy = true;
            try {
                await getLink();
                if (link.available && !shown) {
                    const got = await readValues(keys);
                    Object.keys(got).forEach((k) => { if (got[k] !== null) put(k, got[k]); });
                }
            } catch (e) { log.warn('background values: ' + e); }
            bgBusy = false;
        }
        setInterval(safe('background values', bgTick), 1000);

        /* ---------- the state the pages draw ---------- */
        const hist = { egt: [], load: [], rpm: [], seq: 0 };
        setInterval(safe('history', () => {
            if (useDemo()) return;
            [['egt', 'egt'], ['load', 'load'], ['rpm', 'rpm']].forEach((q) => { const a = hist[q[0]]; a.push(fresh(q[1], 10000)); if (a.length > 60) a.shift(); });
            hist.seq++;
        }), 1000);
        const values = () => {
            const o = {};
            VIEW.APP_ROWS.concat(UI.DISPLAY_SETTINGS, [E.DEMO_ROW]).forEach((r) => { const x = settings.get(r.key); if (x !== undefined) o[r.key] = r.key === 'closeLimit' || r.key === 'leftIs' || r.key === 'regenEnd' ? String(x) : x; });
            return o;
        };
        let demoS = null, demoAt = 0, demoSetup = null;
        const demoModes = {};
        const modes = () => (useDemo() ? demoModes : P.modes);
        function build() {
            const now = Date.now(), d = useDemo();
            let S;
            const ctl = d ? demoControl : control, rs = d ? demoRules : rules;
            if (d) {
                if (!demoS || now - demoAt > 1000 || demoS.carId !== settings.get('demoCar')) { demoS = DEMO.state(now, demoCar()); demoS.carId = settings.get('demoCar'); demoAt = now; }
                demoUnits();
                const car = demoCar();
                S = Object.assign({}, demoS, { v: DEMO.values(now, car), setup: demoSetup || DEMO.setupFor(car), caps: M.capsForCar(car), engine: car });
            } else {
                // a diesel's own pressure across the filter (44ED) where the standard OBD 01 7A gives none (model.js CATALOG_DIESEL)
                const c = caps(), dpObd = fresh('dp1', 120000), dpDde = fresh('dpDde', 120000), dpOwn = dpObd == null && c.dp1 !== true && c.dpDde === true;
                S = { demo: false, at: now, live: carSeen || link.available, caps: dpOwn ? Object.assign({}, c, { dp1: true }) : c, v: {
                    rpm: fresh('rpm'), speed: fresh('speed'), gear: fresh('gear', 10000), mode: fresh('mode', 3600000), coolant: fresh('coolant', 60000),
                    outside: fresh('outside', 600000), soot: fresh('soot', 10000), ash: fresh('ash', 120000), load: fresh('load', 10000), pfTemp: fresh('pfTemp', 10000),
                    egt: fresh('egt', 10000), exVanos: fresh('exVanos', 120000), engLoad: fresh('engLoad', 10000), adblue: fresh('adblue', 120000), dp1: dpOwn ? dpDde : dpObd, dp2: fresh('dp2', 120000), catT1: fresh('catT1', 120000), catT2: fresh('catT2', 120000),
                    regenState: fresh('regenState', 10000), sinceKm: fresh('sinceKm', 120000), gapKm: fresh('gapKm', 120000),
                    adblueKm: fresh('adblueKm', 120000), noxIn: fresh('noxIn', 10000), noxOut: fresh('noxOut', 10000), scrClean: fresh('scrClean', 120000) },
                    hist: hist, regens: P.regens, loads: P.loads, soots: P.soots || [], loadsKm: P.loadsKm, drives: P.drives, ash: P.ash, kmNow: Math.round(P.km),
                    warm: P.warm, warmWhen: P.warmWhen, warmOutside: P.warmOutside, lightOffs: P.lightOffs, starts: P.starts,
                    flapLog: P.flapLog, flapWeekLog: P.flapLog, setup: P.setup, setupFound: P.setupFound || {} };
            }
            if (!S.engine) S.engine = M.engineFor(engineFacts(), S.caps, S.setup);
            engineNow = S.engine;
            S.fig = E.filterFigures(S.engine);
            S.until = M.untilNext(S.v.load, S.loadsKm, S.fig.mark);
            S.mark = S.fig.mark;
            S.rules = rs.list; S.held = rs.held;
            S.active = {};
            const views = {};
            ctl.sides().forEach((s) => { views[s] = ctl.view(s); const dd = decided[s]; if (dd && dd.rule && dd.action === dd.rule.action) S.active[s] = dd.rule.id; });
            const sideMode = {};
            ctl.sides().forEach((s) => { sideMode[s] = d ? (demoModes[s] || demoModes.both || 'AUTO') : modeOf(s); });
            S.flap = { sides: ctl.sides(), views: views, decided: Object.assign({}, decided), mode: sideMode[ctl.sides()[0]], sideMode: sideMode, armed: !d && armed() };
            // a diesel's regeneration: progress and time left down to the soot it ends near (Settings, I131)
            const regenEnd = S.engine && S.engine.filter === 'dpf' ? Number(settings.get('regenEnd') || M.REGEN_TARGET) || M.REGEN_TARGET : null;
            if (!d) S.regen = regen.now(now, regenEnd);
            else if (V.regenDemo) S.regen = DEMO.regenNow(regenEnd);
            return S;
        }

        /* ---------- where the user is, and what the taps do ---------- */
        const V = { page: M.HOME, mode: 'main', side: 'both', ruleFirst: 0, dialog: null, helpSel: 0, edit: null, editPart: 'when', values: {} };
        V.report = Report.forApp(ctx);   // Settings, Send a report (lib/report.js)
        let S = null;
        const openDialog = (d) => { V.dialog = { d: d, open: true }; changed(); };
        const closeDialog = () => { if (V.dialog) V.dialog.open = false; V.edit = null; changed(); };
        const curRules = () => (useDemo() ? demoRules : rules);
        const saveRules = () => { if (!useDemo()) { P.rules = rules.list; save(); } changed(); };
        const editIndex = () => curRules().list.map((r) => r.id).indexOf(V.edit.id);
        const reopen = () => { if (V.edit) { V.dialog = { d: VIEW.ruleDialog(S || build(), V, A, editIndex()), open: true, a: V.dialog ? V.dialog.a : 0 }; changed(); } };
        const cond = () => V.edit[V.editPart === 'and' && V.edit.and ? 'and' : 'when'];

        const A = {
            tab: (i) => { V.page = i; changed(); },
            help: () => { V.mode = V.mode === 'help' ? 'main' : 'help'; changed(); },
            settings: () => { V.mode = V.mode === 'settings' ? 'main' : 'settings'; changed(); },
            back: () => { V.mode = 'main'; changed(); },
            // the DEMO pill in the header: tapped (or pressed with the knob), the demo goes off at once
            demoOff: () => { settings.set('demo', 'off', 'user'); changed(); },
            helpTopic: (i) => { V.helpSel = i; changed(); },
            setting: (k, x) => {
                if (k === 'arm' && x === 'on' && !armed()) return askArm();
                if (k === 'arm' && x === 'off' && armed()) return disarm();
                settings.set(k, x, 'user');
                if (k === 'leftIs') control.setUnits(control.units, Number(x) || 1);
                if (k === 'hold' || k === 'arm') control.settingsChanged();
                changed();
            },
            flapSide: (s) => { V.side = s; changed(); },
            flapMode: (m) => {
                const ctl = useDemo() ? demoControl : control;
                const sides = V.side && V.side !== 'both' && ctl.flaps[V.side] ? [V.side] : ctl.sides();
                const mo = modes();
                sides.forEach((s) => { mo[s] = m; });
                if (ctl.flaps.both) mo.both = m;
                save();
                // a press always sends what it asks (even when it is what was sent last)
                if (!useDemo()) {
                    flapTick();
                    sides.forEach((s) => { const dd = decided[s]; if (dd && (!armed() || link.available)) control.set(s, dd.action, true); });
                } else sides.forEach((s) => { flapTick(); const dd = decided[s]; if (dd) demoControl.set(s, dd.action, true); });
                changed();
            },
            ruleToggle: (id) => { const r = curRules().list.filter((x) => x.id === id)[0]; if (r) { r.on = !r.on; saveRules(); } },
            ruleScroll: (dir) => { V.ruleFirst = Math.max(0, (V.ruleFirst || 0) + dir); changed(); },
            ruleOpen: (id) => {
                const r = id == null ? null : curRules().list.filter((x) => x.id === id)[0];
                V.edit = R.draft(r);
                if (!r) { const k = M.kindsFor(useDemo() ? M.ALL_CAPS : caps()); if (k.indexOf(V.edit.when.kind) < 0) V.edit.when = R.condFor(k[0]); }
                V.editPart = 'when';
                V.dialog = null;
                reopen();
            },
            closeDialog: closeDialog,
            openDialog: openDialog,
            part: (p) => { V.editPart = p; reopen(); },
            kind: (k) => { const p = V.editPart === 'and' && V.edit.and ? 'and' : 'when'; V.edit[p] = R.condFor(k, V.edit[p]); reopen(); },
            op: (o) => { cond().op = o; reopen(); },
            modeValue: (m) => { cond().value = m; reopen(); },
            step: (dir, part) => { R.stepCond(cond(), dir, part); reopen(); },
            action: (a) => { V.edit.action = a; reopen(); },
            flapOf: (s) => { V.edit.flap = s; reopen(); },
            addAnd: () => { V.edit.and = R.condFor(V.edit.when.kind === 'mode' ? 'rpm' : 'mode'); V.editPart = 'and'; reopen(); },
            dropAnd: () => { delete V.edit.and; V.editPart = 'when'; reopen(); },
            ruleSave: () => {
                const rs = curRules(), d = V.edit;
                if (!d.flap || d.flap === 'both') delete d.flap;
                if (d.id == null) { d.id = rs.nextId(); d.name = R.autoName(d); rs.list.push(d); }
                else {
                    const i = editIndex();
                    const old = rs.list[i];
                    if (!old || JSON.stringify(old.when) !== JSON.stringify(d.when) || old.action !== d.action) d.name = old && /^(Quiet start|Full throttle|Night|Town speed)$/.test(old.name) && old.when.kind === d.when.kind ? old.name : R.autoName(d);
                    if (i >= 0) rs.list[i] = d;
                }
                rs.set(rs.list);
                saveRules(); closeDialog();
            },
            ruleDelete: () => { const rs = curRules(), i = editIndex(); if (i >= 0) { rs.list.splice(i, 1); rs.set(rs.list); } saveRules(); closeDialog(); },
            ruleUp: () => { const rs = curRules(), i = editIndex(); if (i > 0) { const x = rs.list[i]; rs.list[i] = rs.list[i - 1]; rs.list[i - 1] = x; rs.set(rs.list); } saveRules(); closeDialog(); },
            setup: (k, x) => {
                if (useDemo()) demoSetup = Object.assign({}, demoSetup || (demoS ? demoS.setup : M.SETUP_DEFAULT), { [k]: x });
                else { P.setup[k] = x; P.setupUser = Object.assign(P.setupUser || {}, { [k]: true }); save(); }
                changed();
            },
        };
        function askArm() {
            openDialog({ label: 'Flap control', labelColor: 'warm', h: 400, title: 'Arm the flap control?',
                text: 'From now on the app commands the real exhaust flap, the way a workshop tester does: BMW\'s own flap control on the engine unit, OPEN, CLOSE and hand back (CAR). The rules on the Flap page decide in AUTO.\n\nCAR always hands it back to the car. The engine unit takes back a command it is not sent again within about 20 s.',
                note: 'Try it standing first. Disarm it before a workshop visit or an emissions test.',
                buttons: [{ label: 'Cancel', run: closeDialog }, { label: 'Yes, arm it', kind: 'bad', run: () => { settings.set('arm', 'on', 'user'); control.settingsChanged(); closeDialog(); probe(); } }] });
        }
        /** Disarming hands every flap that the app holds back to the car first, then sends nothing any more. */
        async function disarm() {
            const held = control.sides().filter((s) => control.flaps[s].sent !== 'OEM');
            if (held.length && link.available) { try { await Promise.all(held.map((s) => control.set(s, 'OEM', true))); } catch (e) { log.warn('hand back: ' + e); } }
            settings.set('arm', 'off', 'user');
            control.settingsChanged();
            changed();
        }

        /* ---------- drawing ---------- */
        let lastFrame = 0;
        async function render() {
            const now = Date.now(), fps = UI.frameFps(settings.get('fps'), now);
            if (now >= lastFrame && now - lastFrame < 1000 / fps - 2) return;      // (before: the clock was set back)
            lastFrame = now;
            S = build();
            V.values = values();
            // draw only what changed (D36): the page's state (V without its values); moving values and animations keep drawing
            // the moving numbers in the signature, rounded: a new value draws on the next frame, not after the 200 ms rest
            const vv = V.values || {}, r1 = (x) => (typeof x === 'number' ? Math.round(x * 100) : null);
            const live = Object.keys(vv).sort().map((k) => r1(vv[k]));
            const sig = UI.frameSig([V, S.flap && S.flap.views, S.flap && S.flap.mode, S.active, S.held, live, V.carView], ['values']);
            if (!UI.frameDue(sig, now)) return;
            const cv = UI.zoom(ctx.canvas(UI.RW, UI.RH));
            const pages = M.pagesFor(S.caps, S.engine), names = M.tabsFor(S.engine);
            if (cv.chrome) cv.chrome.tabs = UI.groupMenu(M.groupsFor(S.caps, S.engine), V.page, V.mode);
            void pages; void names;
            if (V.dialog) {
                V.dialog.a = UI.anim('p96exhaust|dialog', V.dialog.open ? 1 : 0, 200);
                if (!V.dialog.open && V.dialog.a <= 0) V.dialog = null;
            }
            V.carView = TURN.view(now);
            VIEW.draw(cv, S, V, A, (now - t0) / 1000);
            UI.frameDrawn(cv, sig, now);
            await ui.image('MAIN_GFX', cv);
        }
        const pagesNow = () => M.pagesFor(S ? S.caps : caps(), S ? S.engine : null);
        const step = (dir) => { const p = pagesNow(), i = p.indexOf(V.page); V.page = p[UI.nextTab(Math.max(0, i), p.length, dir)]; V.mode = 'main'; changed(); };
        if (ctx.onTab) ctx.onTab((i) => {
            const pick = UI.menuPick(null, i);     // the group's page, or help, settings
            if (pick === 'more') changed();
            else if (pick === 'help' || pick === 'settings') { V.mode = pick; changed(); }
            else if (typeof pick === 'number' && pick >= 0) { V.mode = 'main'; A.tab(pick); }
        });
        ui.onClick('BTN_PAGE', () => step(1));
        ui.onClick('BTN_PREV', () => step(-1));
        ui.onClick('BTN_SETTINGS', () => A.settings());
        if (ctx.hideButton) { ctx.hideButton('BTN_PAGE'); ctx.hideButton('BTN_PREV'); }
        loop = ctx.loop('MAIN', 60, render);   // the most; render() paces itself (UI.frameFps)

        let hiddenAt = 0;
        function setShown(on) {
            if (on === shown) return;
            shown = on;
            link.setShown(on);
            if (on) {
                readLoop(); probe();
                // back after a minute or more: Home, the flap's buttons in reach (owner 2026-11-27 22:20, proposed (claude))
                if (hiddenAt && Date.now() - hiddenAt > 60000 && V.mode === 'main' && !V.dialog) V.page = M.HOME;
                openAction();
            } else { V.dialog = null; save(); hiddenAt = Date.now(); }
            changed();
        }
        /** The app opened: what the settings say a press on its favourite button does to the flap. */
        function openAction() {
            const act = settings.get('openAction') || 'none', S0 = S || build();
            if (act === 'none' || !M.has(S0.caps, 'flap')) return;
            const mo = modes(), ctl = useDemo() ? demoControl : control, cur = mo.both || mo[ctl.sides()[0]] || 'AUTO';
            const m = act === 'open' ? 'OPEN' : act === 'close' ? 'CLOSED' : cur === 'OPEN' ? 'AUTO' : 'OPEN';
            V.page = M.HOME; V.mode = 'main';
            log.info('opened: the flap set to ' + m + ' (' + act + ')');
            A.flapMode(m);
        }
        ui.onVisible((name, on) => { if (name === 'MAIN') setShown(on); });
        if (ui.isVisible && ui.isVisible('MAIN')) setShown(true);
        settings.onChange((k) => { if (k === 'arm' || k === 'hold') control.settingsChanged(); if (k === 'arm' && armed()) probe(); changed(); });
        if (armed()) probe();
        log.info('Exhaust started' + (armed() ? ', flap control armed' : ', flap control simulated'));
    },
});
