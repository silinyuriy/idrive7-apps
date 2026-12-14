// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Health (Paget96 Garage, id p96_health): one look at the whole car. Faults by unit with their history, the 12 V
 * battery, the service items, tyres, fluids, a score from 0 to 100 and a report to share.
 *
 * Where the values come from:
 *   broadcast (always, also in the background, nothing is sent to the car):
 *     CDS statusEngineSpeed2, statusEngineTemperature, statusBattery2 (12 V charge %); Vehicle2 statusCarSpeed2 (the
 *     km Health counts itself, also read every second); TPMS statusTyrePressure (read every 10 s, as BMW's own x_call does)
 *   broadcast, only while the screen is shown (watching the cluster unasked disturbed other apps upstream):
 *     KombiInterface_2 cbsDataServiceList (service items), ccList / newCCMessage (Check Control names);
 *     CheckControlMaster basicList (the messages on now)
 *   diagnostic requests, only while the screen is shown (diaglink.js checks every one):
 *     19 02 / 19 17 to all units (fault and info memory), 0A to the engine (permanent emission faults), 19 03 / 04 /
 *     06 for an opened fault; 01 01 / 01 41 (OBD readiness, only while the Faults page is shown); 22 5853 or F442 (12 V voltage, lib/volts.js: the engine unit, else the gearbox or the high voltage battery's unit), 22 5811 (oil level), 22 4404 (oil km), 22 4163 (spark plug
 *     km) from the engine unit; 22 1001 / 1002 from the cluster before a service reset
 * The 12 V resting voltage has no broadcast signal: Health reads it the first time the screen is shown after the car
 * slept (setting Nightly battery check), never in the background.
 *
 * Writes (D19, D20), each only on a tap and its confirmation, with the engine off, never by itself:
 *   Clear faults    the units the user ticked (the engine unit never ticked for him, I22), the report saved first,
 *                   then 14 FF FF FF to each, a new scan shows what came back
 *   Reset (Service) one of the car's own service items, when the cluster allows it, then the item read again
 *
 * Reminders (I11): the app has no way to put up a notification (FINDINGS), so a service that comes near shows on
 * the home-screen widget and once in a dialog the next time Health is opened.
 */
const fs = require('fs');
const Bus = (function () { try { return require('./garage_bus'); } catch (e) { return require('../../lib/bus'); } })();   // what the car pushes by itself
const path = require('path');
const mgu = require('./kit/mgu');
const Sleep = require('./kit/sleep');
const { ScaledCanvas } = require('./kit/canvas');
const UI = require('./garage_ui');
const Report = require('./garage_report');
const M = require('./model');
const T = require('./texts');
const Uplink = (function () { try { return require('./garage_uplink'); } catch (e) { return require('../../lib/uplink'); } })();   // the internet through the MGU Store's uplink
const Online = require('./online');      // the words for fault codes from our pages, on a tap (D68)
const VIEW = require('./view');
const DEMO = require('./demo');
const E = require('./garage_engine');
const Live = require('./garage_live');     // units that went quiet, asked again (T51)
const Reads = (function () { try { return require('./garage_reads'); } catch (e) { return require('../../lib/reads'); } })();   // several values in one request (F110)
const GearOil = (function () { try { return require('./garage_gearoil'); } catch (e) { return require('../../lib/gearoil'); } })().GearOil;   // the gearbox oil's two sources (F137)
const Volts = (function () { try { return require('./garage_volts'); } catch (e) { return require('../../lib/volts'); } })();   // the 12 V voltage's source, per car (F136)
const DC = require('./drivecheck');
const ML = require('./misfires');
const EV = require('./events');
const MON = require('./monitors');
const Variant = require('./variant');   // the cluster and head unit variant, from two files (I146)
const Storage = require('./storage');   // the wear of the head unit's eMMC, from two kernel files (I459)
const NetIp = require('./netip');   // the head unit's own IPv4 addresses, for SSH users, on the Share page only (T551)
const ClusterGear = require('./kit/cluster-gear');
const PL = require('./plausible');          // each unit: answers in time, values that make sense (T55)
const BC = require('./buscheck');           // what the car sends by itself, against itself (T124)
const UN = require('./garage_units');
const { HealthLink, ENGINE } = require('./diaglink');
const BODY = 0x40;                     // the body unit (BDC), the second VIN (I271)
const CHG = require('./charging');         // how the 12 V battery is charged (owner 2026-12-10)
const DM = (function () { try { return require('./garage_drivemode'); } catch (e) { return require('../../lib/drivemode'); } })();   // Comfort, Sport, Eco Pro

const PT = 'de.bmw.powertrain.Powertrain', VI = 'de.bmw.infrastructure.VehicleInformation';
const GEARS = { G1: 1, G2: 2, G3: 3, G4: 4, G5: 5, G6: 6, G7: 7, G8: 8, G9: 9, G10: 10, R: -1, N_OR_P: 0 };
const gearOf = (x) => (typeof x === 'number' ? (x >= 3 && x <= 12 ? x - 2 : x === 1 ? -1 : x === 2 ? 0 : undefined) : GEARS[x]);
const CDS = 'de.bmw.infotainment.vehicle.CDS', VEH = 'de.bmw.infotainment.vehicle.Vehicle2', TPMS = 'de.bmw.infotainment.vehicle.TPMS';
const FES = 'de.bmw.infotainment.drivingexcitement.FES', MDRIVE = 'de.bmw.infotainment.misc.MDrive';
const KOMBI = 'de.bmw.infotainment.KombiInterface_2', CCM = 'de.bmw.infotainment.checkcontrol.CheckControlMaster';
const HOUR = 3600000, DAY = M.DAY;
const REST_AFTER = 3 * HOUR;          // parked this long: the voltage is a resting voltage
const ENGINE_STOPPED_RPM = 400;       // a hybrid's stopped engine leaves its run-down value (kit/car.js)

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

        /* ---------- what Health keeps (data/health.json) ---------- */
        const FILE = path.join(ctx.dataDir, 'health.json');
        T.setOnline(Online.load(ctx.dataDir));      // the words fetched earlier stay when the car is offline
        let P = {};
        try { P = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { /* first start */ }
        P = Object.assign({ log: {}, nights: [], starts: [], socHist: [], cold: {}, km: 0, done: {}, parts: [], partsOff: [], scores: [],
            changes: [], seen: {}, reminded: {}, dcLearned: {}, dcDrives: [], obd: null, readyLast: null, lastDriveEnd: null, warm: null, rest: null, restAt: null, startMin: null, caps: {}, carKey: 'car' }, P);
        /** What this car supports, remembered per car (by its VIN, read from the engine unit when the screen first shows). */
        const caps = () => (P.caps[P.carKey] = P.caps[P.carKey] || {});
        const found = (k, yes) => { if (M.found(caps(), k, yes)) { save(); changed(); } };
        const charging = new CHG.Charging(P.charging);
        /*
         * The car slept: Health was last running more than REST_AFTER ago and the engine has not run since it started.
         * The engine's stop is not always seen (the head unit may go down with it), so this counts as parked too; the
         * resting voltage used to wait for a stop Health never saw and stayed -- (owner 2026-12-10).
         */
        // Also a head unit that was suspended without Health being started again: a tick that comes hours late.
        let slept = !!(P.seenAt && t0 - P.seenAt > REST_AFTER), ranSinceStart = false, tickAt = t0, ticks = 0;
        const parkedNow = () => !!((P.lastDriveEnd && Date.now() - P.lastDriveEnd > REST_AFTER) || (slept && !ranSinceStart));
        // a tick a minute; a save every 5, so seenAt says when the car was last awake
        setInterval(safe('minute tick', () => {
            const now = Date.now();
            if (now - tickAt > REST_AFTER) { slept = true; ranSinceStart = false; }
            tickAt = now;
            if (++ticks % 5 === 0) save();
        }), 60000);
        /*
         * F111: "this car has none" was noted from a read that got no answer or a stray refusal (every app sees every
         * unit's replies), and a value noted so is never asked again, so whole pages and values stayed away on cars that
         * have them. Now only a unit's own refusal, confirmed (lib/reads.js), notes it; what the old rule noted is forgotten
         * once, so it is asked again.
         */
        if (P.capsV !== 2) {
            Object.keys(P.caps || {}).forEach((car) => { const c = P.caps[car] || {}; Object.keys(c).forEach((k) => { if (c[k] === false) delete c[k]; }); });
            if (P.dcCaps) Object.keys(P.dcCaps).forEach((k) => { if (P.dcCaps[k] === false) delete P.dcCaps[k]; });
            P.capsV = 2;
        }
        delete P.vinRead;       // the VIN is now read once per start (I271), not once ever
        /** A unit's own "no such value" (not busy, not "not now"): the only answer that says "not on this car". */
        const refusal = Reads.none;
        let saveTimer = null;
        const save = () => {
            if (saveTimer) return;
            saveTimer = setTimeout(() => {
                saveTimer = null;
                P.charging = charging.toJSON(); P.seenAt = Date.now();
                try { fs.writeFileSync(FILE + '.tmp', JSON.stringify(P)); fs.renameSync(FILE + '.tmp', FILE); } catch (e) { log.warn('save: ' + e); }
            }, 2000);
        };
        const change = (kind, text) => {
            P.changes.unshift({ t: Date.now(), kind: kind, text: text });
            P.changes = P.changes.slice(0, 30);
            save();
        };

        /* ---------- live values ---------- */
        const bus = Bus.start(ctx, log, ['boost', 'gLong']);   // gLong: the forward g, for the Drive check (T124)
        const live = { rpm: null, rpmAt: 0, speed: null, speedAt: 0, oil: null, coolant: null, soc: null, pressures: {}, pAt: 0, tyreTemps: {}, tAt: 0,
            cbs: null, cc: null, ccNames: new Map(), ccOn: new Map(), units: null, oilCl: null, oilKm: null, plugKm: null, volts: null };
        const gearOil = new GearOil();
        let shown = false, reading = false, version = 0;
        const changed = () => { version++; if (loop) loop.kick(); };
        /*
         * The engine is off: the car says ignition on without the engine (VehicleCondition 5 or 7), or the last engine speed
         * was 0. The car sends no new engine speed while the engine stands, so "within 5 s" said "running or not known" to an
         * engine that was off (owner 2026-12-09 04:33: "motor ugasen, i dalje pokazuje da ugasim motor").
         */
        let carState = null;
        const engineStopped = () => !(live.speed > 0.5) && (carState != null && carState <= 7 ? !(live.rpm > 0 && Date.now() - live.rpmAt < 3000) : live.rpm === 0);
        const stateNow = (v) => { const n = Sleep.stateOf(v); if (n !== null) carState = n; };
        ctx.signals.watch('de.bmw.infrastructure.VehicleCondition', '1', { VehicleCondition: stateNow, vehicleConditionNoCrc: stateNow }, log, { pollMs: 2000 }).catch(() => {});

        const link = new HealthLink(ctx.signals, log, { engineStopped: engineStopped });
        let linkReady = null;
        const getLink = () => linkReady || (linkReady = link.init().catch((e) => { log.warn('diagnostic link: ' + e); return link; }));
        const unitWatch = new Live.Units();            // which unit answers (lib/live.js, T51)
        const plaus = new PL.Plausible();              // each unit's timing and odd values (T55)
        const busc = new BC.BusCheck(P.busLearned);    // the car's own broadcasts against each other, no requests (T124)
        bus.onChange((id, v) => { if (id === 'gLong') busc.feed('gLong', v, Date.now()); });
        const reader = new Reads.Reader({
            // a read while the screen is not shown is not sent (undefined): it never counts as a unit that does not answer
            read: (addr, did) => (link.shown ? link.read(addr, did) : Promise.resolve(undefined)),
            readMany: (addr, dids) => (link.shown ? link.readMany(addr, dids) : Promise.resolve(undefined)),
            wake: (addr) => link.wake(addr),
        }, { units: unitWatch, onAsked: (addr, t, ms, r) => plaus.asked(addr, t, ms, r) });

        UI.T.source(() => settings.get('timeZone'));   // times shown in the car's zone (Display card, Time zone)
        UI.T.watchCluster(ctx.signals, log);           // Auto: the offset of the cluster's own clock, once it sends it
        // Demo data is On or Off, Off by default; it never turns on by itself (owner, 2026-11-26 20:20, D26)
        const useDemo = () => UI.demoOn(settings.get('demo'));

        /* ---------- broadcast signals, always ---------- */
        let lastSpeedT = 0;
        // one drive across a hybrid's engine stops and start-stop (T47): the Drive check and the warm-up go on with
        // the same drive; it ends once the engine is off and the car has stood still (E.DriveJoin)
        const join = new E.DriveJoin();
        const driveMode = new DM.DriveMode();
        const bg = [
            [FES, { statusFESVehicleDynamicSwitchHMI: (x) => { const raw = x && x.actualValueModeDrivingExperience; if (raw !== undefined && raw !== null && raw !== '' && raw !== 'SIGNAL_UNBEFUELLT') driveMode.fromCar(raw, DM.modeClass(raw) !== null); } }],
            [MDRIVE, { controlDisplayMSystems: (x) => { driveMode.fromM(x); } }],
            // the gear, for the misfire log: the gearbox's own, else (a manual) the one the cluster shows
            [VI, { statusGearboxDrive: (x) => { const g = gearOf(x && x.statusActualGearDrive); if (g !== undefined) { live.gear = g; live.ownGear = true; busc.feed('gear', g, Date.now()); } } }],
            [PT, { dataDisplayGearboxSecure: (x) => { if (live.ownGear) return; const g = ClusterGear.read(x); live.gear = g ? g.gear : null; busc.feed('gear', live.gear, Date.now()); } }],
            [CDS, {
                statusEngineSpeed2: (v) => {
                    const r = v && v.actualValueRPMEngineCrankshaft;
                    if (typeof r !== 'number' || r === 65535) return;
                    const rpm = r * 0.25 < ENGINE_STOPPED_RPM ? 0 : r * 0.25, was = live.rpm;
                    live.rpm = rpm; live.rpmAt = Date.now(); busc.feed('rpm', rpm, live.rpmAt);
                    if (rpm > 0) { P.lastDriveEnd = null; ranSinceStart = true; }
                    if (rpm === 0 && was > 0) { P.lastDriveEnd = Date.now(); join.stopped(P.lastDriveEnd); keepDrive(P.lastDriveEnd); save(); }
                    if (rpm > 0 && was === 0) {
                        const goOn = join.started(Date.now());
                        if (!goOn) newDrive();
                        engineStarted(goOn);
                    }
                },
                statusEngineTemperature: (v) => {
                    const o = v && v.temperatureEngineOilDrive, c = v && v.temperatureEngineDrive;
                    const oc = E.engineTemp(o, 'oil'), cc = E.engineTemp(c, 'coolant');   // F307: out of range is no value
                    if (oc !== null) { live.oil = oc; busc.feed('oil', oc, Date.now()); if (!caps().oilTemp) found('oilTemp', true); }
                    if (cc !== null) { live.coolant = cc; busc.feed('coolant', cc, Date.now()); if (!caps().coolantTemp) found('coolantTemp', true); }
                },
                statusBattery2: (v) => {
                    const c = v && v.conditionBatteryChargingCondition;
                    if (typeof c !== 'number' || c < 0 || c > 100) return;
                    live.soc = c;
                    if (!caps().soc) found('soc', true);
                    const now = Date.now(), last = P.socHist[P.socHist.length - 1];
                    if (!last || now - last[0] > HOUR) { P.socHist.push([now, c]); P.socHist = P.socHist.slice(-12); save(); }
                },
            }],
            [VEH, {
                statusCarSpeed2: (v) => {
                    const s = v && v.speedVehicleCentreOfGravity;
                    if (typeof s !== 'number' || s === 65535) return;
                    const kmh = s * 0.015625, now = Date.now();
                    if (lastSpeedT && now - lastSpeedT < 5000 && kmh > 0.5) { P.km += kmh * (now - lastSpeedT) / HOUR; if (Math.random() < 0.02) save(); }
                    lastSpeedT = now; live.speed = kmh; live.speedAt = now; join.speed(now, kmh); busc.feed('speed', kmh, now);
                    if (!caps().speed) found('speed', true);
                },
            }],
            [TPMS, {
                // in the car's own units (lib/bus.js, the same for Datalog)
                statusTyrePressure: (v) => {
                    const bar = Bus.tyreBar;
                    const p = { FL: bar(v && v.actualValuePressureTyreFLH), FR: bar(v && v.actualValuePressureTyreFRH),
                        RL: bar(v && v.actualValuePressureTyreRLH), RR: bar(v && v.actualValuePressureTyreRRH) };
                    if (M.WHEELS.every((w) => p[w] == null)) return;
                    live.pressures = p; live.pAt = Date.now();
                    if (!caps().tpms) found('tpms', true);
                    coldReading(p);
                },
                // each tyre's temperature from the same sensors (owner, 2026-12-01 15:35: "zasto u health nema
                // temperature guma?"): in the car's own temperature unit
                statusTyreTemperature: (v) => {
                    const deg = Bus.tyreTemp;
                    const t = { FL: deg(v && v.actualValueTemperatureTyreFLH), FR: deg(v && v.actualValueTemperatureTyreFRH),
                        RL: deg(v && v.actualValueTemperatureTyreRLH), RR: deg(v && v.actualValueTemperatureTyreRRH) };
                    if (M.WHEELS.every((w) => t[w] == null)) return;
                    live.tyreTemps = t; live.tAt = Date.now();
                },
            }],
            // the Drive check's outside air and gearbox oil (as Datalog reads them)
            ['de.bmw.infrastructure.EnvironmentalInformation', {
                ExteriorTemperature: (v) => { const raw = v && v.temperatureExterior; if (typeof raw === 'number' && raw !== 255) { live.outside = raw * 0.5 - 40; busc.feed('outside', live.outside, Date.now()); } },
            }],
            ['de.bmw.infrastructure.analytics.BasicDataSet', {
                basicDataSet: (v) => {
                    gearOil.broadcast(v && v.valueTemperatureTransmissionOil, live.oil);
                    live.gearbox = gearOil.sure(Date.now());                         // a car that never fills it: asked in sampleDrive
                },
            }],
        ];
        // re-read as often: the car sends its speed only when it changes, so at a steady speed the km went uncounted (F315)
        const POLL = {}; POLL[TPMS] = 10000; POLL[CDS] = 2000; POLL[VEH] = 1000;
        Promise.all(bg.map((b) => ctx.signals.watch(b[0], '1', b[1], log, POLL[b[0]] ? { pollMs: POLL[b[0]] } : undefined)))
            .then((all) => log.info('signals: ' + all.map((s) => s.iface.split('.').pop() + (s.error ? ' (' + s.error + ')' : '')).join(', ')))
            .catch((e) => log.warn('signals: ' + e));

        /** One cold tyre reading a day: parked for hours, or the coolant still cold, standing still. */
        function coldReading(p) {
            const now = Date.now(), parked = parkedNow();
            const cold = parked || (live.coolant != null && live.coolant < 35);
            if (!cold || live.speed > 0.5) return;
            const day = Math.floor(now / DAY);
            M.WHEELS.forEach((w) => {
                if (p[w] == null) return;
                const a = P.cold[w] = P.cold[w] || [];
                if (a.length && Math.floor(a[a.length - 1][0] / DAY) === day) return;
                a.push([now, Math.round(p[w] * 1000) / 1000]);
                P.cold[w] = a.slice(-28);
            });
            save();
        }

        /** The warm-up of this drive (oil, coolant every 30 s for 10 min) and the start dip, when the screen shows. */
        let warmTimer = null;
        function engineStarted(goOn) {
            if (startProbe) startProbe.started = Date.now();
            if (goOn) return;          // the same drive: its warm-up stays
            const w = P.warm = { when: 'today', at: Date.now(), oil: [], coolant: [], minutes: 10 };
            clearInterval(warmTimer);
            const take = () => {
                if (live.oil != null) w.oil.push(live.oil);
                if (live.coolant != null) w.coolant.push(live.coolant);
                if (w.oil.length > 20 || Date.now() - w.at > 10.5 * 60000) { clearInterval(warmTimer); warmTimer = null; save(); }
            };
            take();
            warmTimer = setInterval(safe('warm-up', take), 30000);
        }

        /* ---------- while the screen is shown ---------- */
        let fg = null, ccMaster = false, ccMenu = null, ccTimer = null;
        const ccSince = new Map();
        /** The cluster's own message list, while the head unit's Check Control service has said nothing. */
        function fromMenu() {
            if (ccTimer) { clearTimeout(ccTimer); ccTimer = null; }
            if (ccMaster || !ccMenu || !fg) return;
            const on = M.ccStayed(ccMenu, ccSince, Date.now());
            live.ccOn = new Map(on.map((k) => [k, { ccmId: k }]));
            // the first message still too new to tell a hint from a warning: not heard yet, rather than clear
            if (on.length || !ccMenu.length || live.cc !== null) live.cc = on.length;
            found('cc', true); changed();
            if (on.length < ccMenu.length) ccTimer = setTimeout(fromMenu, 5000);
        }
        function watchShown(on) {
            if (on && !fg) {
                const walk = (o, fn) => {
                    if (!o || typeof o !== 'object') return;
                    if (Array.isArray(o)) { o.forEach((x) => walk(x, fn)); return; }
                    fn(o);
                    Object.keys(o).forEach((k) => { if (o[k] && typeof o[k] === 'object') walk(o[k], fn); });
                };
                const names = (v) => walk(v, (o) => {
                    const id = o.cCIdentifer !== undefined ? o.cCIdentifer : o.cCIdentifier, nm = o.cCShortName || o.cCName;
                    if (id !== undefined && nm) { live.ccNames.set(id, String(nm)); found('cc', true); changed(); }
                });
                const find = (v, key) => {
                    if (!v || typeof v !== 'object') return null;
                    if (key in v) return v;
                    for (const k of Object.keys(v)) { const r = find(v[k], key); if (r) return r; }
                    return null;
                };
                const txt = (x) => String(x == null ? '' : x).replace(/[\x00-\x1f\x7f]/g, '').trim();
                fg = Promise.all([
                    ctx.signals.watch(KOMBI, '1', {
                        ccList: names, newCCMessage: names,
                        cbsDataServiceList: (v) => {
                            const arr = Array.isArray(v) ? v : (v && (v.cbsDataServiceList || v.value)) || [];
                            const list = arr.map((e) => {
                                const s = find(e, 'cBSIdentifier') || {};
                                return { id: s.cBSIdentifier, name: txt(s.cBSServcieName || s.cBSServiceName), way: txt(s.cBSServiceWay), date: txt(s.cBSServiceDate), colour: s.cBSColor };
                            }).filter((e) => e.id !== undefined);
                            serviceSeen(list);
                            if (list.length) found('cbs', true);
                            live.cbs = list; changed();
                        },
                    }, log, { pollMs: 60000 }),
                    ctx.signals.watch(CCM, '1', {
                        basicList: (v) => {
                            if (!ccMaster) { ccMaster = true; live.ccOn.clear(); }
                            walk(v, (o) => {
                                if (o.ccmId === undefined) return;
                                if (o.activeState === 'AKTIV' || o.activeState === 0) live.ccOn.set(o.ccmId, o); else live.ccOn.delete(o.ccmId);
                            });
                            // the list answered (empty or not): this car has Check Control
                            live.cc = live.ccOn.size; found('cc', true); changed();
                        },
                    }, log),
                    ctx.signals.watch('de.bmw.infotainment.KombiIF', '1', {
                        statusMenuCCMessage: (v) => { ccMenu = M.ccListed(v); fromMenu(); },
                    }, log),
                ]);
            } else if (!on && fg) {
                const f = fg; fg = null;
                f.then((l) => Promise.all(l.map((w) => w && w.shutdown && w.shutdown()))).catch(() => {});
            }
        }
        /** A service item whose distance or date jumped up: it was done (by us or a workshop). */
        function serviceSeen(list) {
            const before = P.cbsLast || {}, now = {};
            M.cbsItems(list, Date.now()).forEach((it) => {
                now[it.id] = it.frac;
                if (before[it.id] != null && it.frac != null && it.frac - before[it.id] > 0.3) change('ok', it.name + ' service done');
            });
            P.cbsLast = now; save();
        }

        /* ---------- scans and reads (only while shown) ---------- */
        async function scan() {
            if (reading || useDemo()) return;
            reading = true; faultMsg = 'Reading the fault memories...'; faultMsgColor = 'info'; changed();
            try {
                await getLink();
                const units = new Map();
                const take = (res, mem) => res.replies.forEach((uds, addr) => {
                    const p = M.parseDtcReply(uds, res.params, mem);
                    const u = units.get(addr) || { addr: addr, dtcs: [] };
                    p.dtcs.forEach((d) => u.dtcs.push(d));
                    units.set(addr, u);
                });
                const fm = await link.readMemory('fault', 0x0D);
                take(fm, 'fault');
                if (units.size > 0) found('faults', true);      // no reply at all proves nothing (F111)
                // the info memory and permanent faults only where the car answered them before, or has not been asked yet
                if (shown && caps().info !== false) {
                    try {
                        const im = await link.readMemory('info', 0x0C);
                        let ok = false;
                        im.replies.forEach((u) => { if (u && u[0] === 0x59) ok = true; });
                        take(im, 'info');
                        if (ok) found('info', true);
                        else if (im.replies.size > 0 && Array.from(im.replies.values()).every(refusal)) found('info', false);
                    } catch (e) { log.warn('info memory: ' + e); }
                }
                if (shown && caps().perm !== false) {
                    try {
                        const pr = await link.readPermanent(), perm = M.parsePermanent(pr);
                        if (perm.ok) found('perm', true); else if (refusal(pr)) found('perm', false);
                        if (perm.ok) { const u = units.get(ENGINE) || { addr: ENGINE, dtcs: [] }; perm.dtcs.forEach((d) => u.dtcs.push(d)); units.set(ENGINE, u); }
                    } catch (e) { log.warn('permanent faults: ' + e); }
                }
                live.units = Array.from(units.values());
                const hadScan = !!P.log.lastAt;
                const added = M.addScan(P.log, { at: Date.now(), km: null, units: live.units });
                added.forEach((e) => {
                    const s = P.seen[e.code] = P.seen[e.code] || { count: 0 };
                    if (e.kind === 'first' || e.kind === 'again') { s.count++; s.last = e.t; }
                    const what = T.faultShort(e.code, false, e.addr);
                    if (e.kind === 'first') change('warm', what + ' fault stored');
                    if (e.kind === 'gone') change('ok', what + ' fault gone by itself');
                    if (e.kind === 'cleared') change('info', what + ' fault cleared');
                });
                const since = live.units.length ? M.scanSummary(added, hadScan) : '';
                faultMsg = live.units.length ? since : 'No unit answered: ignition on?';
                faultMsgColor = live.units.length ? (since ? 'info' : null) : 'warm';
                save();
            } catch (e) {
                faultMsg = 'Scan failed: ' + (e.message || e); faultMsgColor = 'bad';
                log.warn('scan: ' + e);
            }
            reading = false; changed();
        }
        const u16 = (r) => (r && r[0] === 0x62 && r.length >= 5 ? (r[3] << 8) | r[4] : null);
        const u32 = (r, at) => (r && r[0] === 0x62 && r.length >= 3 + at + 4 ? ((r[3 + at] << 24) | (r[4 + at] << 16) | (r[5 + at] << 8) | r[6 + at]) >>> 0 : null);
        /** Where this car's 12 V voltage comes from, found once and kept per car. */
        let voltsOf = null, voltsCar = null, vinDone = false, vinTries = 0;
        const volts = () => {
            if (!voltsOf || voltsCar !== P.carKey) { voltsCar = P.carKey; voltsOf = new Volts.Volts({ saved: caps().voltSource, confirm: 1 }); }
            return voltsOf;
        };
        /** The engine unit's values: 12 V voltage (a resting one after the car slept), oil level, oil and spark plug km. */
        async function readEngine() {
            if (useDemo() || !shown) return;
            await getLink();
            try {
                /*
                 * The VIN from the engine and the body unit, once per start (I271, F256): a head unit moved to another car
                 * reads the new one; a start where neither answered asks again, up to three times. When the two differ
                 * (a unit from another car) Health keeps the car it had, takes neither, and the change list says so once.
                 */
                if (!vinDone && vinTries < 3) {
                    vinTries++;
                    const read = (unit) => link.read(unit, 0xF190).then(M.vinOf, () => null);
                    const pick = M.vinPick(await read(ENGINE), await read(BODY));
                    if (pick.mismatch) {
                        vinDone = true;
                        if (!P.vinMismatch) { P.vinMismatch = true; change('warm', 'The engine unit and the body unit report different VINs: one of them may come from another car'); }
                    } else if (pick.vin) {
                        vinDone = true; P.vinMismatch = false;
                        if (pick.vin !== P.carKey) {
                            // a new car (or the first time the VIN is read): keep what was found so far for it
                            if (P.carKey === 'car' && P.caps.car) { P.caps[pick.vin] = Object.assign(P.caps[pick.vin] || {}, P.caps.car); delete P.caps.car; }
                            P.carKey = pick.vin;
                        }
                        save();
                    }
                }
                // oil level, oil and plug km in one round (lib/reads.js); not asked once the car did not answer
                const want = [['oilLevel', 0x5811], ['oilKm', 0x4404], ['plugKm', 0x4163]].filter((q) => caps()[q[0]] !== false);
                const got = await reader.read(ENGINE, want.map((q) => q[1]));
                // the 12 V voltage, from whichever unit of this car has it (lib/volts.js)
                const v = await volts().read((unit, did) => reader.read(unit, [did]).then((o) => (link.shown ? o[did] : undefined)));
                // "not on this car" only from the unit's confirmed refusal, never from a missed read (F111)
                if (v != null) found('volts', true); else if (volts().none) found('volts', false);
                const parked = parkedNow();
                if (v != null) {
                    live.voltsAt = Date.now(); live.voltsOff = engineStopped();
                    if (caps().voltSource !== volts().source.id) { caps().voltSource = volts().source.id; save(); }
                    live.volts = v;
                    if (engineStopped() && parked && settings.get('nightly') !== 'off') restReading(live.volts);
                }
                const ask = (k, did) => (caps()[k] === false ? null : got[did] || null);
                const oil = ask('oilLevel', 0x5811);
                if (oil && oil[0] === 0x62 && oil.length >= 4 && oil[3] !== 255) found('oilLevel', true); else if (reader.none(ENGINE, 0x5811)) found('oilLevel', false);
                if (oil && oil[0] === 0x62 && oil.length >= 4 && oil[3] !== 255) live.oilCl = oil[3];
                const okr = ask('oilKm', 0x4404), ok = u16(okr);
                if (ok != null) found('oilKm', true); else if (reader.none(ENGINE, 0x4404)) found('oilKm', false);
                if (ok != null) live.oilKm = ok * 10;
                const pk = u32(ask('plugKm', 0x4163), 6);
                if (pk != null && pk < 1000000) found('plugKm', true); else if (reader.none(ENGINE, 0x4163)) found('plugKm', false);
                if (pk != null && pk < 1000000) live.plugKm = pk;
                // which service items the cluster knows how to reset (22 10 02, a read): only those get a Reset
                if (caps().cbs && !caps().cbsIds) {
                    const r = await link.cbsResettable();
                    if (r && r[0] === 0x62) { const ids = []; for (let i = 3; i + 3 <= r.length; i += 3) ids.push(r[i]); caps().cbsIds = ids; save(); }
                }
            } catch (e) { log.warn('engine values: ' + e); }
            changed();
        }
        /** OBD readiness (I22), read only through ReadOnlyDiag, only while the Faults page is shown: PID 01 and, when the
         * car answers it, PID 41. What changed since the last read goes to History. */
        async function readReadiness() {
            if (useDemo() || !shown || V.page !== 1 || readingReady || caps().readiness === false) return;
            readingReady = true;
            try {
                await getLink();
                const raw01 = await link.readReadiness(0x01), r01 = M.parseReadiness(raw01, 0x01);
                if (r01.ok) found('readiness', true); else if (refusal(raw01)) found('readiness', false);
                if (!r01.ok) return;
                let r41 = null;
                if (caps().readinessDrive !== false) {
                    const raw41 = await link.readReadiness(0x41);
                    r41 = M.parseReadiness(raw41, 0x41, r01.engine);
                    if (r41.ok) found('readinessDrive', true); else if (refusal(raw41)) found('readinessDrive', false);
                }
                P.obd = { r01: r01, r41: r41 && r41.ok ? r41 : null, at: Date.now() };
                const now = M.readiness(r01, r41);
                M.readinessChanges(P.readyLast, now).forEach((c) => change(c.kind, c.text));
                P.readyLast = { mil: now.mil, rows: now.rows.map((r) => ({ key: r.key, complete: r.complete })), ready: now.ready, total: now.total };
                save();
            } catch (e) { log.warn('readiness: ' + e); } finally { readingReady = false; changed(); }
        }
        let readingReady = false, readyTimer = null;

        /* ---------- the engine (lib/engine.js) and the Engine page's per-cylinder values ---------- */
        const engineStore = E.fileStore(fs, path.join(ctx.dataDir, 'engine.json'));
        let detector = null;
        const eng = { cyl: { misfire: {}, rough: {}, ignition: {} } };
        const demoCar = () => E.demoCar(settings.get('demoCar'));
        const engineNow = () => (useDemo() ? demoCar() : E.profile(detector ? detector.facts : engineStore.get() || {}));
        let readingEngine = false, engineValTimer = null, railMisses = 0, railSeen = false;
        /*
         * Which unit answers (lib/live.js, T51): a value is taken as "this car has none" only from a unit that answers
         * (a refusal is an answer), never from one that is asleep or went quiet (before, an engine unit asleep when
         * Health opened took the Engine page away for good on that car). A quiet unit is named on the Engine page and
         * asked again with one read every few seconds, not with every value.
         *
         * Every engine read goes through one batched reader (lib/reads.js, F110, made with the link above): it learns
         * each value's reply length and then asks up to eight of one unit in one request, so a page of 30 values takes
         * a handful of requests, not 30. Each request still counts for the quiet-unit rule (unitWatch) and the unit's
         * timing (T55, plaus).
         */
        /** One round of these reads ([{ addr, did }]) at once: { addr: { did: reply or null } }. */
        async function readAll(list) {
            const by = {};
            list.forEach((r) => { (by[r.addr] = by[r.addr] || []).push(r.did); });
            const addrs = Object.keys(by).map(Number), out = {};
            const got = await Promise.all(addrs.map((a) => reader.read(a, by[a])));
            addrs.forEach((a, i) => { out[a] = got[i]; });
            return out;
        }
        const replyOf = (got, addr, did) => (got[addr] && got[addr][did]) || null;
        /** Temperatures and pressures in the sentences as the shared Units setting shows them. */
        const unitFmt = () => {
            const u = UN.of(settings.get('units'));
            return { temp: (c) => Math.round(u.temp(c)) + ' ' + u.tempU, press: (b) => u.press(b).toFixed(u.pressD) + ' ' + u.pressU,
                pressN: (b, d) => u.press(b).toFixed(d) + ' ' + u.pressU };
        };
        /*
         * An engine unit that refuses BMW's misfire counters (caps misfire false) is asked for the standard monitors
         * (monitors.js): the misfires of this drive. The way that worked is kept for this car (caps misfireWay).
         */
        let mon = null, monCar = null;
        async function readMonitors(p) {
            const c = caps(), el = link.engineLink && link.engineLink();
            if (c.misfire !== false || p.diesel || p.engine === false || !el || quietNow(0x12)) return null;
            if (!mon || monCar !== P.carKey) {
                monCar = P.carKey;
                mon = new MON.MisfireMonitors({ way: c.misfireWay, onWay: (w) => { caps().misfireWay = w; save(); log.info('misfires: from the standard monitors, ' + w); },
                    ask: (addr, sid, data, ok) => el.physical(addr, sid, data, 1500, ok).catch(() => null) });
            }
            const got = await mon.read(p.cylinders, p.units, Date.now());
            if (got) got.forEach((v, i) => { if (v !== null) eng.cyl.misfire[i + 1] = v; });
            return got;
        }
        const quietNow = (addr) => unitWatch.quiet(addr, Date.now());
        /** Reads the Engine page's values (cylinders sized by this engine, model.js cylinderReads) while it is shown. */
        async function readEngineValues() {
            if (useDemo() || !shown || (V.page !== 8 && !probing) || readingEngine) return;
            readingEngine = true;
            try {
                await getLink();
                const el = link.engineLink && link.engineLink();
                if (el && !detector) detector = new E.Detector(el, engineStore, log);
                if (detector && !detector.known()) await detector.run();
                const p = engineNow(), c = caps();
                // the whole page in one round (lib/reads.js): a quiet unit is asked with one probe, not one per value
                const cyl = M.cylinderReads(p).filter((r) => c[r.kind] !== false);
                const keys = Object.keys(M.ENGINE_DIDS).filter((k) => c[M.ENGINE_DIDS[k].cap || k] !== false && !(k === 'knock' && !p.knock));
                const got = await readAll(cyl.concat(keys.map((k) => ({ addr: 0x12, did: M.ENGINE_DIDS[k].did }))));
                if (!shown || (V.page !== 8 && !probing)) return;
                for (const r of cyl) {
                    const v = M.decodeNum(M.CYL_FMT[r.kind], r.did, replyOf(got, r.addr, r.did));
                    if (v != null) { eng.cyl[r.kind][r.cyl] = v; if (!c[r.kind]) found(r.kind, true); }
                    else if (r.cyl === 1 && r.addr === 0x12 && c[r.kind] !== true && reader.none(0x12, r.did)) found(r.kind, false);
                }
                for (const k of keys) {
                    const d = M.ENGINE_DIDS[k], cap = d.cap || k;
                    let v = M.decodeNum(d, d.did, replyOf(got, 0x12, d.did)), no = reader.none(0x12, d.did);
                    if (v == null && k === 'rail' && el) {
                        // the standard OBD form (01 23: rail pressure, kPa x 10), as diesels report it
                        // (three times without an answer: not asked again until the next start, unless it answered before:
                        // a unit quiet for a moment on the road is asked again)
                        const r = railMisses >= 3 && !railSeen ? null : await el.physical(0x12, 0x01, [0x23], 1500, (x) => (x[0] === 0x41 && x[1] === 0x23) || (x[0] === 0x7F && x[1] === 0x01)).catch(() => null);
                        if (r && r[0] === 0x41 && r.length >= 4) { v = ((r[2] << 8) | r[3]) * 10 / 100; railSeen = true; }
                        railMisses = r ? 0 : railMisses + 1;
                        no = no && Reads.none(r);          // neither form
                    }
                    if (v != null) { eng[k] = v; if (!c[cap]) found(cap, true); } else if (c[cap] !== true && k !== 'vanosEx' && no) found(cap, false);
                }
                await readMonitors(p);
            } catch (e) { log.warn('engine page: ' + e); } finally { readingEngine = false; changed(); }
        }
        /* ---------- the Drive check (T35): while the car drives and Health is open ---------- */
        /*
         * Every 3 s with the engine running: a sample of everything the checks compare, read only: the broadcast values
         * (revs, temperatures, speed, outside, gearbox, tyres) and the engine unit's (per cylinder, knock, camshafts,
         * mixture, fuel pressure, load, the air and boost with its target). What the engine unit does not answer is
         * not asked again on this car (caps). At the engine's stop the drive's findings and what it learned are kept.
         */
        const misfires = new ML.MisfireLog(P.misfires);
        // what happened to the engine, one after the other, with the seconds before it (events.js; owner 2026-12-11)
        const evlog = new EV.EventLog(P.events);
        let dc = new DC.DriveCheck({ cylinders: 0, learned: P.dcLearned }), dcStart = null, readingDrive = false;
        const DRIVE_DIDS = M.DRIVE_DIDS;       // with the targets of the camshafts, mixture and fuel pressure (F199)
        async function sampleDrive() {
            if (useDemo() || !shown || readingDrive || readingEngine || !(live.rpm > 400)) return;
            readingDrive = true;
            const x = { t: Date.now(), rpm: live.rpm, coolant: live.coolant, oil: live.oil, speed: live.speed, outside: live.outside, gearbox: live.gearbox, volts: live.volts, gear: live.gear };
            try {
                await getLink();
                await gearOil.poll((unit, did) => reader.read(unit, [did]).then((o) => (link.shown ? o[did] : undefined)), Date.now());
                live.gearbox = x.gearbox = gearOil.sure(Date.now());
                const p = engineNow(), c = caps(), dcap = P.dcCaps = P.dcCaps || {};
                if (p.cylinders && !dc.cylinders) dc.cylinders = p.cylinders;
                const per = { misfire: [], rough: [], ignition: [] };
                // the whole sample in one round (lib/reads.js): a few shared requests instead of one per value
                const cyl = M.cylinderReads(p).filter((r) => c[r.kind] !== false);
                const keys = Object.keys(M.ENGINE_DIDS).filter((k) => c[M.ENGINE_DIDS[k].cap || k] !== false && !(k === 'knock' && !p.knock));
                const dkeys = Object.keys(DRIVE_DIDS).filter((k) => dcap[k] !== false && !(DRIVE_DIDS[k].needs && c[DRIVE_DIDS[k].needs] === false));
                const got = await readAll(cyl.concat(keys.map((k) => ({ addr: 0x12, did: M.ENGINE_DIDS[k].did })),
                    dkeys.map((k) => ({ addr: 0x12, did: DRIVE_DIDS[k].did }))));
                if (!shown) return;
                for (const r of cyl) {
                    const v = M.decodeNum(M.CYL_FMT[r.kind], r.did, replyOf(got, r.addr, r.did));
                    if (v != null) { per[r.kind][r.cyl - 1] = v; eng.cyl[r.kind][r.cyl] = v; }
                }
                const mons = await readMonitors(p);
                if (mons) per.misfire = mons;
                x.misfire = per.misfire; x.rough = per.rough; x.ignition = per.ignition;
                for (const k of keys) {
                    const d = M.ENGINE_DIDS[k];
                    const v = M.decodeNum(d, d.did, replyOf(got, 0x12, d.did));
                    if (v != null) { x[k] = v; eng[k] = v; }
                }
                for (const k of dkeys) {
                    const v = M.decodeNum(DRIVE_DIDS[k], DRIVE_DIDS[k].did, replyOf(got, 0x12, DRIVE_DIDS[k].did));
                    // "this car has none" only from the engine unit's own confirmed refusal (F111), never a missed read
                    if (v != null) { x[k] = v; dcap[k] = true; } else if (dcap[k] !== true && reader.none(0x12, DRIVE_DIDS[k].did)) dcap[k] = false;
                }
                if (x.manifold != null && x.ambient != null) x.boost = x.manifold - x.ambient;
                else if (bus.get('boost') != null) x.boost = bus.get('boost');     // what the car pushes by itself (lib/bus.js)
                if (x.boostTargetAbs != null && x.ambient != null && x.boostTargetAbs > x.ambient) x.boostTarget = x.boostTargetAbs - x.ambient;
                const pr = live.pressures || {};
                if (Date.now() - live.pAt < 60000) x.tyres = M.WHEELS.map((w) => pr[w]);
                if (dcStart == null) dcStart = x.t;
                dc.units = UN.of(settings.get('units'));      // its words in the driver's Units (T524)
                dc.feed(x);
                x.drive = dcStart;
                if (misfires.feed(x)) { P.misfires = misfires.save(); save(); }
                evlog.diesel = !!p.diesel;
                if (evlog.feed(x)) { P.events = evlog.save(); save(); }
                plaus.feed(x, p, unitFmt());
            } catch (e) { log.warn('drive check: ' + e); } finally { readingDrive = false; changed(); }
        }
        /**
         * The engine stopped (at): the drive's findings into the list (newest first, ten kept), what was learned kept.
         * While the same drive goes on (a hybrid, start-stop, T47) its entry is updated, each finding told once.
         */
        let dcSaid = {};
        function keepDrive(at) {
            P.busLearned = busc.learned();
            if (dc.n < 20) return;
            const f = dc.findings();
            const entry = { start: dcStart, at: at, minutes: Math.round((at - (dcStart || at)) / 60000), readings: dc.n,
                findings: f.map((q) => ({ check: q.check, words: q.words, evidence: q.evidence }))
                    .concat(busc.found(unitFmt()).map((q) => ({ check: 'bus|' + q.key, words: q.words, evidence: '' }))) };
            if (P.dcDrives[0] && dcStart != null && P.dcDrives[0].start === dcStart) P.dcDrives[0] = entry;
            else P.dcDrives.unshift(entry);
            P.dcDrives = P.dcDrives.slice(0, 10);
            P.dcLearned = dc.learned();
            entry.findings.forEach((q) => { if (!dcSaid[q.words]) { dcSaid[q.words] = true; change('warm', q.words); } });
            log.info('drive check: ' + dc.n + ' readings, ' + f.length + ' findings');
        }
        /** A new drive: a fresh Drive check from what was learned. */
        function newDrive() { dc = new DC.DriveCheck({ cylinders: 0, learned: P.dcLearned }); dcStart = null; dcSaid = {}; plaus.clear(); busc.clear(); }
        setInterval(safe('drive check', sampleDrive), 3000);

        /** Once a start, after the first engine read: which Engine page values this car answers (the page shows only then). */
        let engineProbed = false, probing = false;
        async function probeEngine() {
            if (engineProbed || useDemo() || !shown) return;
            engineProbed = true;
            // readEngineValues reads only while the Engine page is shown, or once for the caps: the page itself is never
            // switched for it (it showed Engine for a moment and went back, owner 2026-12-09 04:38)
            probing = true;
            try { await readEngineValues(); } finally { probing = false; }
        }
        /** Every second while the Engine page is shown (a few shared requests, lib/reads.js); stops when it is left. Also once at start, for the page to appear. */
        function watchEngine() {
            const on = shown && V.page === 8;
            if (on && !engineValTimer) { readEngineValues(); engineValTimer = setInterval(safe('engine values', readEngineValues), 1000); }
            if (!on && engineValTimer) { clearInterval(engineValTimer); engineValTimer = null; }
        }
        /** Reads the readiness now and every 15 s while the Faults page is shown; stops when it is left. */
        function watchReadiness() {
            const on = shown && V.page === 1;
            if (on && !readyTimer) { readReadiness(); readyTimer = setInterval(safe('readiness', readReadiness), 15000); }
            if (!on && readyTimer) { clearInterval(readyTimer); readyTimer = null; }
        }

        /* ---------- Charging (owner 2026-12-10): every 2 s while its page is shown ---------- */
        let chargeTimer = null, chargeBusy = false;
        function watchCharging() {
            const on = shown && V.page === M.CHARGING_PAGE;
            if (on && !chargeTimer) { readCharging(); chargeTimer = setInterval(safe('charging', readCharging), 2000); }
            if (!on && chargeTimer) { clearInterval(chargeTimer); chargeTimer = null; }
        }
        async function readCharging() {
            if (useDemo() || !shown || chargeBusy || reading) return;
            chargeBusy = true;
            try {
                await getLink();
                const c = caps(), keys = Object.keys(CHG.DIDS).filter((k) => c['chg_' + k] !== false);
                const got = keys.length ? await reader.read(ENGINE, keys.map((k) => CHG.DIDS[k].did)) : {};
                const v = await volts().read((unit, did) => reader.read(unit, [did]).then((o) => (link.shown ? o[did] : undefined)));
                if (!shown) return;
                if (v != null) { live.volts = v; live.voltsAt = Date.now(); live.voltsOff = engineStopped(); }
                const val = {};
                keys.forEach((k) => {
                    const d = CHG.DIDS[k], x = M.decodeNum(d, d.did, got[d.did]);
                    if (x != null) { val[k] = x; if (!c['chg_' + k]) found('chg_' + k, true); } else if (c['chg_' + k] !== true && reader.none(ENGINE, d.did)) found('chg_' + k, false);
                });
                charging.sample({ t: Date.now(), volts: v, current: val.current, alt: val.alt, temp: val.temp, rpm: engineStopped() ? 0 : live.rpm, speed: live.speed, mode: DM.modeClass(driveMode.now()) });
            } catch (e) { log.warn('charging: ' + e); } finally { chargeBusy = false; changed(); }
        }
        function chargingState(now) {
            const n = charging.now, fresh = n && now - n.t < 15000;
            return { now: fresh ? n : null, table: charging.table(), tips: charging.tips(), sign: charging.sign, mode: DM.modeClass(driveMode.now()),
                caps: { current: caps().chg_current === true, alt: caps().chg_alt === true, temp: caps().chg_temp === true }, soc: live.soc };
        }

        /** One resting voltage a night (the first after the car slept), into the 14 night chart. */
        function restReading(v) {
            const now = Date.now(), day = Math.floor(now / DAY), last = P.nights[P.nights.length - 1];
            P.rest = v; P.restAt = now;
            if (!last || Math.floor(last[0] / DAY) !== day) {
                P.nights.push([now, Math.round(v * 1000) / 1000]);
                P.nights = P.nights.slice(-14);
                const warn = settings.get('batteryWarn') || 12.4;
                if (v < warn) change('warm', '12 V battery rested at ' + v.toFixed(2) + ' V');
            }
            save();
        }
        /** The start dip: while the screen shows with the engine off, the voltage is read twice a second; the lowest in the
         * 4 s after the engine starts is the dip. */
        let startProbe = null;
        function probeStart(on) {
            if (on && !startProbe) {
                startProbe = { min: null, started: null, timer: null };
                const sp = startProbe;
                sp.timer = setInterval(safe('start dip', async () => {
                    if (!shown || useDemo() || reading) return;
                    const now = Date.now();
                    if (!engineStopped() && !(sp.started && now - sp.started < 4000)) return;
                    const src = volts().source;
                    if (!src) return;
                    const v = Volts.decode(src, await link.read(src.unit, src.did).catch(() => null));
                    if (v == null) return;
                    if (sp.started && now - sp.started < 4000) sp.min = sp.min == null ? v : Math.min(sp.min, v);
                    else if (sp.started && sp.min != null) {
                        P.startMin = sp.min; P.starts.push([now, sp.min]); P.starts = P.starts.slice(-14);
                        sp.started = null; sp.min = null; save(); changed();
                    }
                }), 500);
            } else if (!on && startProbe) { clearInterval(startProbe.timer); startProbe = null; }
        }

        /* ---------- the state the pages draw ---------- */
        let faultMsg = '', faultMsgColor = null, serviceMsg = '', serviceMsgColor = null, savedText = '';
        let demo = null, demoAt = 0;
        // the cluster and head unit variant do not change while the app runs: two small file reads, once (I146, T206)
        let variant = null;
        const variantNow = () => variant || (variant = Variant.read());
        // the eMMC wear moves by a tenth of its life in years: read once per start too (I459, T551)
        let storage = null;
        const storageNow = () => storage || (storage = Storage.read());
        // the unit's addresses change when it joins a hotspot: asked again at most every 30 s, never for the report (Q62)
        let ip = null, ipAt = 0;
        const ipNow = (now) => {
            if (!ip || now - ipAt > 30000) { ip = NetIp.list(); ipAt = now; }
            return ip;
        };
        const values = () => {
            const o = {};
            VIEW.APP_ROWS.concat(UI.DISPLAY_SETTINGS, [E.DEMO_ROW]).forEach((r) => { o[r.key] = settings.get(r.key); });
            M.OURS.forEach((r) => { o[r.setting] = settings.get(r.setting); });
            return o;
        };
        function build() {
            const now = Date.now(), vals = values(), d = useDemo();
            let S;
            if (d) {
                if (!demo || now - demoAt > 60000 || demo.carId !== settings.get('demoCar')) { demo = DEMO.state(now, demoCar()); demo.carId = settings.get('demoCar'); demoAt = now; }
                S = Object.assign({}, demo, { demo: true, live: false, eng: DEMO.engineValues(now, demoCar()), dc: DEMO.driveCheck(now, demoCar(), UN.of(settings.get('units'))), misfires: DEMO.misfires(now, demoCar()), events: DEMO.events(now, demoCar()) });
                S.used = demo.used;
            } else {
                const coolantLow = live.cc == null ? null : M.ccSays(Array.from(live.ccOn.keys()), live.ccNames, /coolant|kuehlm|kühlm/i);
                const washerLow = live.cc == null ? null : M.ccSays(Array.from(live.ccOn.keys()), live.ccNames, /washer|wasch/i);
                const done = P.done || {};
                const kmSince = (k) => (done[k] && done[k].km != null ? P.km - done[k].km : null);
                S = {
                    caps: caps(),
                    at: now, km: null, demo: false, live: live.rpm != null || link.available, units: live.units, log: P.log, cc: live.cc,
                    seen: seenFor(now), snapshots: {},
                    battery: { rest: P.rest, restAt: P.restAt, startMin: P.startMin, soc: live.soc, nights: P.nights, starts: P.starts, socHist: P.socHist.map((p) => p[1]),
                        // the last voltage read with the engine off, when there is no resting one yet
                        offNow: live.volts != null && live.voltsOff && now - live.voltsAt < 10 * 60000 ? live.volts : null },
                    charging: chargingState(now),
                    cbs: live.cbs || [],
                    used: { oil: live.oilKm, plugs: live.plugKm, air: kmSince('air'), gearbox: kmSince('gearbox'),
                        coolant: done.coolant && done.coolant.t ? (now - done.coolant.t) / (365.25 * DAY) : null },
                    parts: P.parts, partsOff: P.partsOff, variant: variantNow(), storage: storageNow(), ip: ipNow(now),
                    pressures: live.pressures, tyreTemps: Date.now() - live.tAt < 5 * 60000 ? live.tyreTemps : {}, cold: P.cold, coldNow: parkedNow(),
                    fluids: { oilCl: live.oilCl, oilTemp: live.oil, coolantTemp: live.coolant, coolantLow: coolantLow, washerLow: washerLow },
                    warm: P.warm ? { oil: P.warm.oil, coolant: P.warm.coolant, minutes: Math.max(1, P.warm.oil.length / 2), when: M.ago(P.warm.at, now) } : null,
                    scores: P.scores, changes: P.changes, obd: P.obd, eng: eng, misfires: misfires.list, events: evlog.list,
                    // the engine unit stopped answering (lib/live.js): the Engine page names it and says it is asked again
                    engineQuiet: unitWatch.quiet(ENGINE, now) ? Live.unitName(ENGINE) : null,
                    dc: { checks: dc.checks(), findings: dc.findings(), drives: P.dcDrives, readings: dc.n, minutes: dcStart ? Math.round((now - dcStart) / 60000) : 0, driving: live.rpm > 400,
                        // what the car's own signals disagree on first: the per-unit lines that are fine come after
                        units: busc.lines(now, unitFmt()).concat(plaus.lines(now, { quiet: quietNow, name: Live.unitName })) },
                };
            }
            S.engine = engineNow();
            M.derive(S, vals, (c) => T.faultShort(c, S.demo));
            S.reading = reading;
            if (d) S.checkedText = 'checked 2 min ago';
            else S.checkedText = lastScanAt ? 'checked ' + (now - lastScanAt < 60000 ? 'just now' : Math.round((now - lastScanAt) / 60000) + ' min ago') : reading ? 'checking...' : 'not checked yet';
            S.faultMsg = faultMsg; S.faultMsgColor = faultMsgColor; S.serviceMsg = serviceMsg; S.serviceMsgColor = serviceMsgColor;
            S.savedText = savedText;
            S.downBecause = d ? 'the rear left tyre and the stored charge air fault.' : '';
            if (!d && S.score.value != null && S.units) dailyScore(S.score.value);
            return S;
        }
        let lastScanAt = null;
        const seenFor = (now) => {
            const o = {};
            Object.keys(P.seen).forEach((c) => { const s = P.seen[c]; o[c] = { count: s.count, lastDays: s.last ? Math.floor((now - s.last) / DAY) : null, km: null }; });
            return o;
        };
        function dailyScore(v) {
            const day = Math.floor(Date.now() / DAY), last = P.scores[P.scores.length - 1];
            if (last && Math.floor(last[0] / DAY) === day) { last[1] = v; return; }
            P.scores.push([Date.now(), v]); P.scores = P.scores.slice(-120); save();
        }

        /* ---------- where the user is, and what the taps do ---------- */
        const V = { page: 0, mode: 'main', mem: 'fault', unit: null, first: 0, detail: null, histSel: 0, dialog: null, helpSel: 0, values: {} };
        // Settings, Send a report (lib/report.js): the VIN only when Health read it from the car and the user ticks it
        // and the page's own report (faults, battery, service, tyres) in the issue, the same lines Share shows (I46)
        V.report = Report.forApp(ctx, { vin: () => (/^[A-HJ-NPR-Z0-9]{17}$/.test(P.carKey || '') ? P.carKey : null),
            details: () => (!S ? null : S.demo ? ['Demo data on: no values from the car'] : String(S.report || '').split('\n').slice(1)) });
        let S = null;
        const openDialog = (d) => { V.dialog = { d: d, open: true }; changed(); };
        const closeDialog = () => { if (V.dialog) V.dialog.open = false; changed(); };
        const okDialog = (label, title, text, color) => openDialog({ label: label, labelColor: color || 'dim', title: title, text: text, h: text && text.length > 260 ? 420 : 330,
            buttons: [{ label: 'OK', kind: 'primary', run: closeDialog }] });

        /** Writes the report (and the scan) to data/reports/: kept before a clear, so the mechanic can still see it. */
        function saveReport() {
            const dir = path.join(ctx.dataDir, 'reports');
            try { fs.mkdirSync(dir); } catch (e) { if (e.code !== 'EEXIST') throw e; }
            const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
            fs.writeFileSync(path.join(dir, 'health-' + stamp + '.txt'), S.report + '\n');
            fs.writeFileSync(path.join(dir, 'scan-' + stamp + '.json'), JSON.stringify(S.units || []));
            const files = fs.readdirSync(dir).sort();
            while (files.length > 20) { try { fs.unlinkSync(path.join(dir, files.shift())); } catch (e) { break; } }
            savedText = 'Report saved ' + M.dateText(Date.now()) + ', ' + UI.T.hhmm(Date.now()) + '. It is on the Share page too.';
            return true;
        }

        const A = {
            tab: (i) => { V.page = i; V.detail = null; watchReadiness(); watchEngine(); watchCharging(); changed(); },
            cyl: (k) => { V.cyl = k; changed(); },
            misfires: (off) => { V.mfOff = off; changed(); },
            evSel: (i) => { V.evSel = i; changed(); },
            events: (off) => { V.evOff = off; V.evSel = off; changed(); },
            mem: (m) => { V.mem = m; V.first = 0; V.detail = null; changed(); },
            unit: (a) => { V.unit = V.unit === a ? null : a; V.first = 0; V.detail = null; if (V.mem === 'history') V.mem = 'fault'; changed(); },
            scroll: (d) => { V.first = Math.max(0, V.first + d); changed(); },
            histSel: (i) => { V.histSel = i; changed(); },
            detail: (d) => {
                V.detail = d; V.context = null; changed();
                if (useDemo() || d.mem === 'perm') return;
                V.context = { reading: true };
                getLink().then(() => link.readContext(d.addr, d.code)).then((c) => {
                    if (V.detail === d) { V.context = M.contextRows(c); changed(); }
                }).catch((e) => { log.warn('fault details: ' + e); if (V.detail === d) { V.context = { rows: [], failed: true }; changed(); } });
            },
            back: () => {
                if (V.mode !== 'main') V.mode = 'main'; else V.detail = null;
                changed();
            },
            help: () => { V.mode = V.mode === 'help' ? 'main' : 'help'; changed(); },
            settings: () => { V.mode = V.mode === 'settings' ? 'main' : 'settings'; changed(); },
            helpTopic: (i) => { V.helpSel = i; changed(); },
            setting: (k, v) => { settings.set(k, v, 'user'); changed(); },
            // the DEMO pill in the header: tapped (or pressed with the knob), the demo goes off at once
            demoOff: () => { settings.set('demo', 'off', 'user'); changed(); },
            save: () => {
                try { saveReport(); faultMsg = savedText; faultMsgColor = 'ok'; } catch (e) { faultMsg = 'Report not saved: ' + e.message; faultMsgColor = 'bad'; }
                changed();
            },
            describe: () => {
                const units = [];
                (S.units || []).forEach((u) => { if (u.dtcs.some((d) => !T.known(d.code, u.addr)) && units.indexOf(u.addr) < 0) units.push(u.addr); });
                if (!units.length) return okDialog('Describe faults', 'Every fault has its words', 'Nothing to look up.', 'ok');
                openDialog({ label: 'Describe faults', labelColor: 'info', h: 420, title: 'Look the faults up on the internet?',
                    text: 'Health downloads the words for the faults of ' + units.length + (units.length === 1 ? ' unit' : ' units') + ' from the Paget96 Garage pages (' + Online.HOST + ').\n\n'
                        + 'It needs the internet: your phone on USB with USB tethering (Android) or Personal Hotspot (iPhone) on is the easiest. '
                        + 'Nothing about your car is sent, not even the codes. The words are kept, so they stay when the car is offline.',
                    buttons: [{ label: 'Cancel', run: closeDialog }, { label: 'Download', kind: 'primary', run: () => describeNow(units) }] });
            },
            askClear: () => {
                // on the Info memory tab its notes, else the faults (owner 2026-12-09 05:25: the info memory as the faults)
                const mem = V.mem === 'info' ? 'info' : 'fault';
                const units = (S.units || []).filter((u) => u.dtcs.some((d) => d.mem === mem));
                if (!units.length) return okDialog(mem === 'info' ? 'Clear info memory' : 'Clear fault memory', 'Nothing to clear', mem === 'info' ? 'No unit keeps a note in its info memory.' : 'No unit holds a fault in its fault memory.', 'ok');
                // every unit with a fault is ticked, except the engine unit: it needs its own tick (I22)
                let ticked = M.clearDefaults(units, mem);
                const h = {
                    tick: (a) => { ticked = ticked.indexOf(a) >= 0 ? ticked.filter((x) => x !== a) : ticked.concat([a]); show(); },
                    all: () => { ticked = M.clearDefaults(units, mem); show(); },
                    cancel: closeDialog,
                    run: () => (mem === 'info' ? doClearInfo : doClear)(units.filter((u) => ticked.indexOf(u.addr) >= 0)),
                };
                const show = () => {
                    const d = VIEW.clearDialog(units, ticked, h, mem);
                    if (V.dialog && V.dialog.open && V.dialog.d.ticked) { V.dialog.d = d; changed(); } else openDialog(d);
                };
                show();
            },
            askReset: (it) => askReset(it),
            askDone: (o) => askDone(o),
            togglePart: (p) => {
                const on = P.parts.indexOf(p) >= 0;
                P.parts = P.parts.filter((x) => x !== p); P.partsOff = P.partsOff.filter((x) => x !== p);
                if (on) P.partsOff.unshift(p); else P.parts.push(p);
                P.partsOff = P.partsOff.slice(0, 3);
                if (demo) { demo.parts = P.parts.slice(); demo.partsOff = P.partsOff.slice(); }
                save(); changed();
            },
            addPart: () => {
                const dlg = { label: 'Add a part', title: 'Pick what you plan to change', w: 1080, h: 460, pick: [] };
                dlg.body = VIEW.addPartBody(S, { dialog: dlg }, A);
                dlg.buttons = [{ label: 'Cancel', run: closeDialog }, { label: 'Add', kind: 'primary', run: () => {
                    dlg.pick.forEach((p) => { if (P.parts.indexOf(p) < 0) P.parts.push(p); P.partsOff = P.partsOff.filter((x) => x !== p); });
                    if (demo) demo.parts = P.parts.slice();
                    save(); closeDialog();
                } }];
                openDialog(dlg);
            },
            pick: (p) => {
                const dlg = V.dialog && V.dialog.d;
                if (!dlg || !dlg.pick) return;
                const i = dlg.pick.indexOf(p);
                if (i >= 0) dlg.pick.splice(i, 1); else dlg.pick.push(p);
                dlg.buttons[1].label = dlg.pick.length ? 'Add ' + dlg.pick.length : 'Add';
                changed();
            },
        };

        /** D19: the report saved, a grant (engine off, confirmed), 14 FF FF FF, a new scan, what came back. */
        async function doClear(units) {
            const engine = units.some((u) => M.isEngine(u.addr));
            const names = units.map((u) => M.unitName(u.addr));
            const what = 'Fault memory cleared: ' + names.slice(0, 2).join(', ') + (names.length > 2 ? ' and ' + (names.length - 2) + ' more' : '') + (engine ? ', readiness reset' : '');
            if (useDemo()) {
                openDialog({ label: 'Clear fault memory', labelColor: 'info', title: 'Clearing...', text: 'Demo data: nothing is sent to the car.', h: 300, buttons: [] });
                await new Promise((r) => setTimeout(r, 900));
                const picked = units.map((u) => u.addr);
                demo.units.forEach((u) => { if (picked.indexOf(u.addr) >= 0) u.dtcs = u.dtcs.filter((d) => d.mem !== 'fault' || u.addr === 0x12); });
                if (engine) demo.obd = DEMO.obdAfterClear();
                demo.changes.unshift({ t: Date.now(), kind: 'info', text: what });
                return openDialog({ label: 'Cleared (demo)', labelColor: 'warm', h: engine ? 420 : 330, title: 'Cleared ' + units.length + (units.length === 1 ? ' unit' : ' units'),
                    text: VIEW.clearedText(engine ? [0x12] : [], [], engine),
                    buttons: engine ? [{ label: 'OK', run: closeDialog }, { label: 'See readiness', kind: 'primary', run: () => { closeDialog(); A.tab(1); A.mem('ready'); } }]
                        : [{ label: 'OK', kind: 'primary', run: closeDialog }] });
            }
            if (!engineStopped()) return okDialog('Not cleared', 'Switch the engine off first', 'Clearing works only with the engine off and the ignition on, and never while driving.', 'warm');
            try { saveReport(); } catch (e) { return okDialog('Not cleared', 'The report could not be saved', String(e.message || e) + '\n\nNothing was cleared.', 'bad'); }
            let res;
            try {
                await getLink();
                const grant = link.grant('clear', { confirmed: true, reportSaved: true });
                openDialog({ label: 'Clear fault memory', labelColor: 'bad', title: 'Clearing...', text: 'Asking every unit to clear its fault memory. Keep the engine off.', h: 300, buttons: [] });
                res = await link.clearFaults(grant, units.map((u) => u.addr));
            } catch (e) { log.warn('clear: ' + e); return okDialog('Not cleared', 'Nothing was cleared', String(e.message || e), 'bad'); }
            M.markCleared(P.log, Date.now());
            log.info('clear: ' + res.cleared.length + ' cleared, ' + res.failed.length + ' not');
            const engineCleared = res.cleared.some(M.isEngine);
            if (res.cleared.length) change('info', what.replace(', readiness reset', '') + (engineCleared ? ', readiness reset' : ''));
            await new Promise((r) => setTimeout(r, 1500));
            await scan();
            if (engineCleared) await readReadiness();
            const back = (live.units || []).filter((u) => res.cleared.indexOf(u.addr) >= 0 && u.dtcs.some((d) => d.mem === 'fault')).map((u) => u.addr);
            const text = VIEW.clearedText(back, res.failed, engineCleared);
            openDialog({ label: 'Fault memory cleared', labelColor: back.length || res.failed.length || engineCleared ? 'warm' : 'ok', h: engineCleared ? 420 : 330,
                title: 'Cleared ' + res.cleared.length + ' of ' + units.length + (units.length === 1 ? ' unit' : ' units'), text: text,
                buttons: engineCleared && M.has(caps(), 'readiness') ? [{ label: 'OK', run: closeDialog }, { label: 'See readiness', kind: 'primary', run: () => { closeDialog(); A.tab(1); A.mem('ready'); } }]
                    : [{ label: 'OK', kind: 'primary', run: closeDialog }] });
        }

        /** No internet: what the uplink says is missing; Install Internet uplink when it is not on the car (lib/uplink.js). */
        function offlineDialog() {
            const w = Uplink.why();
            log.info('describe: offline, ' + w.title);
            if (!w.install) return okDialog('Describe faults', w.title, w.text, 'warm');
            openDialog({ label: 'Describe faults', labelColor: 'warm', h: 420, title: w.title, text: w.text,
                buttons: [{ label: 'Cancel', run: closeDialog }, { label: 'Install Internet uplink', kind: 'primary', run: async () => {
                    openDialog({ label: 'Internet uplink', labelColor: 'info', title: 'Asking the MGU Store...', text: 'It downloads and installs Internet uplink.', h: 300, buttons: [] });
                    // the waiting dialog always ends, also when asking the Store throws (F249)
                    const r = await Uplink.install({ app: 'p96_health' }).catch((e) => ({ ok: false, text: 'The MGU Store could not be asked: ' + String((e && e.message) || e).slice(0, 160) + '.' }));
                    log.info('uplink install: ' + (r.ok ? 'asked' : r.text));
                    okDialog('Internet uplink', r.ok ? 'Installing' : 'Not installed', r.text, r.ok ? 'ok' : 'warm');
                } }] });
        }

        /** Fetches the words of the units' faults (online.js) and shows what came. */
        async function describeNow(units) {
            openDialog({ label: 'Describe faults', labelColor: 'info', title: 'Downloading...', text: 'Asking the Paget96 Garage pages for the words.', h: 300, buttons: [] });
            let r;
            try { r = await Online.fetchTexts(ctx.dataDir, units); } catch (e) { r = { got: 0, missing: [], error: String((e && e.message) || e), texts: null }; }
            if (r.texts) T.setOnline(r.texts);
            log.info('describe: ' + r.got + ' units read, ' + r.missing.length + ' not there' + (r.error ? ', ' + r.error : ''));
            changed();
            if (r.error === 'offline') return offlineDialog();
            if (r.error && !r.got) return okDialog('Describe faults', 'Nothing came', 'The download failed: ' + r.error + '. Check the connection and try again.', 'warm');
            const left = [];
            (S.units || []).forEach((u) => u.dtcs.forEach((d) => { if (!T.known(d.code, u.addr)) left.push(d.code); }));
            okDialog('Describe faults', left.length ? 'Words for some of them' : 'Every fault has its words',
                left.length ? 'Not in our list yet: ' + left.slice(0, 8).join(', ') + (left.length > 8 ? ' and ' + (left.length - 8) + ' more' : '') + '. They are added as they turn up; try again later.' : 'The words are kept for when the car is offline.', left.length ? 'warm' : 'ok');
        }

        /** The info memory of the ticked units (31 01 0F 06): the report saved, a grant (engine off, confirmed), a new scan. */
        async function doClearInfo(units) {
            const names = units.map((u) => M.unitName(u.addr));
            const what = 'Info memory cleared: ' + names.slice(0, 2).join(', ') + (names.length > 2 ? ' and ' + (names.length - 2) + ' more' : '');
            if (useDemo()) {
                openDialog({ label: 'Clear info memory', labelColor: 'info', title: 'Clearing...', text: 'Demo data: nothing is sent to the car.', h: 300, buttons: [] });
                await new Promise((r) => setTimeout(r, 900));
                const picked = units.map((u) => u.addr);
                demo.units.forEach((u) => { if (picked.indexOf(u.addr) >= 0) u.dtcs = u.dtcs.filter((d) => d.mem !== 'info'); });
                demo.changes.unshift({ t: Date.now(), kind: 'info', text: what });
                return openDialog({ label: 'Cleared (demo)', labelColor: 'ok', h: 330, title: 'Cleared ' + units.length + (units.length === 1 ? ' unit' : ' units'),
                    text: 'Nothing came back.', buttons: [{ label: 'OK', kind: 'primary', run: closeDialog }] });
            }
            if (!engineStopped()) return okDialog('Not cleared', 'Switch the engine off first', 'Clearing works only with the engine off and the ignition on, and never while driving.', 'warm');
            try { saveReport(); } catch (e) { return okDialog('Not cleared', 'The report could not be saved', String(e.message || e) + '\n\nNothing was cleared.', 'bad'); }
            let res;
            try {
                await getLink();
                const grant = link.grant('clear', { confirmed: true, reportSaved: true });
                openDialog({ label: 'Clear info memory', labelColor: 'bad', title: 'Clearing...', text: 'Asking every ticked unit to clear its info memory. Keep the engine off.', h: 300, buttons: [] });
                res = await link.clearFaults(grant, units.map((u) => u.addr), 'info');
            } catch (e) { log.warn('clear info: ' + e); return okDialog('Not cleared', 'Nothing was cleared', String(e.message || e), 'bad'); }
            log.info('clear info: ' + res.cleared.length + ' cleared, ' + res.failed.map((f) => f.addr.toString(16) + ' ' + f.why).join(', '));
            if (res.cleared.length) change('info', what);
            await new Promise((r) => setTimeout(r, 1500));
            await scan();
            const back = (live.units || []).filter((u) => res.cleared.indexOf(u.addr) >= 0 && u.dtcs.some((d) => d.mem === 'info')).map((u) => u.addr);
            let text = back.length ? 'Notes again at once in: ' + back.map(M.unitName).join(', ') + '. A unit writes a note again while what it noted still holds.' : 'Nothing came back.';
            if (res.failed.length) text += '\n\nNot cleared: ' + res.failed.map((f) => M.unitName(f.addr) + ' (' + f.why + ')').join(', ') + '.';
            openDialog({ label: 'Info memory cleared', labelColor: back.length || res.failed.length ? 'warm' : 'ok', h: 330,
                title: 'Cleared ' + res.cleared.length + ' of ' + units.length + (units.length === 1 ? ' unit' : ' units'), text: text,
                buttons: [{ label: 'OK', kind: 'primary', run: closeDialog }] });
        }

        /** D20: is the item one Health resets, does the cluster allow it now, then the confirmation. */
        async function askReset(it) {
            if (!it.resettable) return okDialog('Service item', it.name, 'Health does not reset this item. A workshop resets it after the work.', 'dim');
            if (useDemo()) return confirmReset(it);
            if (!engineStopped()) return okDialog('Not now', 'Switch the engine off first', 'A service item is reset only with the engine off and the ignition on.', 'warm');
            try {
                await getLink();
                const ok = M.resettableNow(await link.cbsResettable());
                if (ok == null) return okDialog('Not now', 'The instrument cluster did not answer', 'Try again in a moment, with the ignition on.', 'warm');
                if (ok.indexOf(it.id) < 0) return okDialog('Not now', 'The car does not allow resetting ' + it.name.toLowerCase() + ' now', 'The instrument cluster decides which items may be reset. Some need a workshop or the part changed first.', 'warm');
            } catch (e) { return okDialog('Not now', 'Reset not available', String(e.message || e), 'warm'); }
            confirmReset(it);
        }
        function confirmReset(it) {
            openDialog({ label: 'Reset service item', labelColor: 'warm', h: 360, title: 'Reset ' + it.name.toLowerCase() + '?',
                text: 'Only after the work was done. The car then counts this item down again from today, as after a workshop service.\n\nNow: ' + (it.left || 'not known') + '.',
                note: 'Only with the engine off and the ignition on.',
                buttons: [{ label: 'Cancel', run: closeDialog }, { label: 'Yes, reset', kind: 'bad', run: () => doReset(it) }] });
        }
        async function doReset(it) {
            if (useDemo()) {
                const e = demo.cbs.filter((x) => x.id === it.id)[0];
                if (e) { if (e.way) e.way = M.fmtThousands(M.CBS[it.id].km || 30000) + ' km'; else e.date = (function () { const d = new Date(); d.setMonth(d.getMonth() + (M.CBS[it.id].months || 24)); return ('0' + (d.getMonth() + 1)).slice(-2) + '/' + d.getFullYear(); })(); }
                return okDialog('Reset (demo)', it.name + ' reset', 'Demo data: nothing was sent to the car.', 'ok');
            }
            try {
                await getLink();
                const grant = link.grant('cbs', { confirmed: true });
                openDialog({ label: 'Reset service item', labelColor: 'warm', title: 'Resetting...', text: 'Keep the engine off.', h: 300, buttons: [] });
                const before = await link.cbsRecord().catch(() => null);
                const ok = await link.cbsReset(grant, M.resetRequest(it.id));
                const after = await link.cbsRecord().catch(() => null);
                const a = after && after[it.id], b = before && before[it.id];
                if (!ok) return okDialog('Not reset', it.name + ' was not reset', 'The instrument cluster refused it. Nothing changed.', 'bad');
                change('ok', it.name + ' reset');
                okDialog('Reset', it.name + ' reset', (a ? 'The cluster now says ' + a.avail + ' %' + (b ? ' (service ' + b.count + ' -> ' + a.count + ')' : '') + '. ' : '') + 'The list updates within a minute.', 'ok');
            } catch (e) { log.warn('reset: ' + e); okDialog('Not reset', it.name + ' was not reset', String(e.message || e), 'bad'); }
        }

        /** Our intervals: mark one done today (the km Health counts start again), or change its interval. */
        function askDone(o) {
            const def = M.OURS.filter((x) => x.key === o.key)[0];
            const byEngine = o.key === 'oil' || o.key === 'plugs';
            const step = def.unit === 'km' ? 500 : 1, min = def.unit === 'km' ? 1000 : 1, max = def.unit === 'km' ? 200000 : 10;
            const u = def.unit === 'km' ? 'km' : 'y';
            const get = (k, d) => { const v = settings.get(k); return v == null ? d : v; };
            const bump = (k, d, dir, lo) => { settings.set(k, Math.max(lo, Math.min(max, get(k, d) + dir * step)), 'user'); changed(); };
            const dlg = { label: 'Service interval', title: o.name, h: 440,
                body: (cv, x, y, w, h) => {
                    UI.wrap(cv, byEngine ? 'The engine unit counts this one itself: it starts again when the car\'s ' + (o.key === 'oil' ? 'oil service' : 'spark plug item') + ' is reset.'
                        : 'Mark it done when the work was done: Health counts the km (or years) again from today.', 17, 560).forEach((ln, i) => cv.text(ln, x, y + 4 + i * 28, 17, UI.C.soft, { literal: true }));
                    // yours and the factory's, each changeable; past yours a reminder every 500 km until it is done
                    cv.text('Your interval', x, y + 120, 18, UI.C.text, { font: 'bold', literal: true });
                    UI.stepper(cv, x + 360, y + 114, get(def.setting, def.every), { decimals: 0, unit: u, key: 'iv|' + o.key,
                        onMinus: () => bump(def.setting, def.every, -1, min), onPlus: () => bump(def.setting, def.every, 1, min) });
                    cv.text('Factory interval', x, y + 190, 18, UI.C.text, { font: 'bold', literal: true });
                    UI.stepper(cv, x + 360, y + 184, get(def.facSetting, def.fac), { decimals: 0, unit: u, key: 'fv|' + o.key, text: get(def.facSetting, def.fac) ? undefined : 'None',
                        onMinus: () => bump(def.facSetting, def.fac, -1, 0), onPlus: () => bump(def.facSetting, def.fac, 1, 0) });
                    cv.text(def.unit === 'km' ? 'Past your interval: a reminder every ' + M.distText(M.REMIND_KM, settings.get('units')) + ' until it is done.' : 'Past your interval: a reminder every month until it is done.',
                        x, y + 250, 15, UI.C.dim, { literal: true });
                },
                buttons: byEngine ? [{ label: 'Close', kind: 'primary', run: closeDialog }] : [{ label: 'Close', run: closeDialog }, { label: 'Done today', kind: 'primary', run: () => {
                    P.done[o.key] = { km: P.km, t: Date.now() };
                    if (demo) demo.used[o.key] = 0;
                    change('ok', o.name + ' marked done');
                    closeDialog();
                } }] };
            openDialog(dlg);
        }

        /* ---------- reminders (I11): once a day per item, when Health is opened; and the widget ---------- */
        function reminders(S0) {
            const due = [];
            (S0.service || []).forEach((s) => { if (s.color !== 'ok') due.push(s.name + ': ' + s.left); });
            (S0.ours || []).forEach((o) => { if (o.remindText) due.push(o.name + ': ' + o.remindText); else if (o.frac != null && o.frac < 0.1) due.push(o.name + ' (your interval): ' + o.leftText); });
            if (S0.tyres && S0.tyres.leak) due.push(M.WHEEL_NAMES[S0.tyres.leak] + ' tyre: losing about ' + S0.tyres.perWeekText + ' a week more than the others');
            const bv = M.batteryVerdict(S0.battery && S0.battery.rest, S0.values.batteryWarn);
            if (bv.color === 'warm' || bv.color === 'bad') due.push('12 V battery: ' + bv.word.toLowerCase());
            return due;
        }
        function remindOnOpen() {
            if (useDemo()) return;
            const S0 = build(), day = Math.floor(Date.now() / DAY);
            // an interval past yours: once per 500 km step (its remindKey), whatever the day; the rest once a day
            const stepOf = {};
            (S0.ours || []).forEach((o) => { if (o.remindKey) stepOf[o.name] = o.remindKey; });
            const keyOf = (r) => { const n = r.split(':')[0]; return stepOf[n] ? 'step|' + stepOf[n] : n; };
            const fresh = reminders(S0).filter((r) => { const k = keyOf(r); return k.indexOf('step|') === 0 ? !P.reminded[k] : P.reminded[k] !== day; });
            if (!fresh.length || V.dialog) return;
            fresh.forEach((r) => { P.reminded[keyOf(r)] = keyOf(r).indexOf('step|') === 0 ? 1 : day; });
            save();
            okDialog('Reminder', fresh.length === 1 ? 'Coming up' : fresh.length + ' things coming up', fresh.slice(0, 4).join('\n\n'), 'warm');
        }
        const wcan = {};
        function renderWidget(inst) {
            const S0 = build(), sw = ctx.spec.startWidget || {}, size = sw.size || [384, 256];
            const due = reminders(S0);
            if (inst) {
                // while the demo is on the small widget says so in its title, the big one carries the amber DEMO (D26, F80)
                const cells = { Title: [inst.big ? '' : S0.demo ? 'Health (demo)' : 'Health', 'Text'],
                    TextRecordings: [inst.big ? '' : 'Score ' + (S0.score.value == null ? '--' : S0.score.value) + (S0.units ? '  .  ' + M.listOf(S0.units, 'fault').length + ' faults' : ''), 'Text'],
                    TextCam: [inst.big ? '' : due[0] || 'Nothing due', 'Text'], ProgressbarVisible: [!inst.big, 'Bool'],
                    Progress: [!inst.big && S0.score.value != null ? S0.score.value / 100 : 0, 'Float'] };
                Object.keys(cells).forEach((k) => ctx.widget.set(inst.spawnId, k, cells[k][0], cells[k][1]));
            }
            const key = size.join('x'), cv = (wcan[key] = wcan[key] || new ScaledCanvas(size[0], size[1], sw.scale || 1)).clear([0, 0, 0, 0]);
            const x0 = Math.round(size[0] * 0.14), y0 = Math.round(size[1] * 0.2), x1 = size[0] - x0;
            const c = { ok: UI.C.green, warm: UI.C.amber, bad: UI.C.red, dim: UI.C.dim }[S0.score.color];
            cv.text('HEALTH', x0, y0 + 14, 16, UI.C.orange, { font: 'bold', spacing: 1.5 });
            if (S0.demo) cv.text(UI.DEMO_MARK, x1, y0 + 14, 16, UI.C.amber, { font: 'bold', align: 'right', spacing: 1, literal: true });
            cv.text(S0.score.value == null ? '--' : String(S0.score.value), x0, y0 + 76, 56, UI.C.text, { font: 'num' });
            cv.text(S0.score.word, x0 + 92, y0 + 74, 18, c, { font: 'bold' });
            cv.roundRect(x0, y0 + 90, x1 - x0, 8, 4, UI.C.track);
            if (S0.score.value != null) cv.roundRect(x0, y0 + 90, Math.max(8, (x1 - x0) * S0.score.value / 100), 8, 4, c);
            (due.length ? due.slice(0, 2) : ['Nothing due']).forEach((d, i) => cv.text(d, x0, y0 + 126 + i * 24, 16, due.length ? UI.C.amber : UI.C.dim));
            return cv.canvas;
        }
        if (ctx.widget) ctx.widget.loop(1, renderWidget);
        // the reminders also while Health is open: a 500 km step passed on this drive shows without opening it again
        setInterval(safe('reminder', () => { if (shown) remindOnOpen(); }), 30000);

        /* ---------- drawing ---------- */
        let lastFrame = 0, drawnVersion = -1;
        async function render() {
            const now = Date.now(), fps = UI.frameFps(settings.get('fps'), now);
            if (now >= lastFrame && now - lastFrame < 1000 / fps - 2) return;      // (before: the clock was set back)
            lastFrame = now;
            // draw only what changed (D36): the page's state (V without its values) and the model's version
            const sig = UI.frameSig([V, version], ['values']);
            if (S && !UI.frameDue(sig, now)) return;
            S = build();
            V.values = S.values;
            const cv = UI.zoom(ctx.canvas(UI.RW, UI.RH));
            // only the pages this car has, as the page's own tab bar (a hidden page in the menu sent a tap back to Overview)
            const pages = M.pagesFor(S.caps, S);
            if (cv.chrome) cv.chrome.tabs = UI.menu(pages.map((i) => VIEW.TABS[i]), pages.indexOf(V.page), V.mode);
            if (V.dialog) {
                V.dialog.a = UI.anim('p96health|dialog', V.dialog.open ? 1 : 0, 200);
                if (!V.dialog.open && V.dialog.a <= 0) V.dialog = null;
            }
            VIEW.draw(cv, S, V, A, (now - t0) / 1000);
            drawnVersion = version;
            UI.frameDrawn(cv, sig, now);
            await ui.image('MAIN_GFX', cv);
        }
        if (ctx.onTab) ctx.onTab((i) => {
            const pages = M.pagesFor(S.caps, S), pick = UI.menuPick(pages, i);
            if (pick === 'more') changed(); else if (pick === 'help' || pick === 'settings') { V.mode = pick; changed(); } else if (pick >= 0 && pages[pick] != null) { V.mode = 'main'; A.tab(pages[pick]); }
        });
        ui.onClick('BTN_PAGE', () => { const pages = M.pagesFor(S.caps, S); A.tab(pages[UI.nextTab(Math.max(0, pages.indexOf(V.page)), pages.length, 1)]); });
        ui.onClick('BTN_SCAN', () => { scan(); });
        if (ctx.hideButton) { ctx.hideButton('BTN_PAGE'); ctx.hideButton('BTN_SCAN'); }
        var loop = ctx.loop('MAIN', 60, render);   // the most; render() paces itself (UI.frameFps)

        let engineTimer = null;
        function setShown(on) {
            if (on === shown) return;
            shown = on;
            link.setShown(on);
            watchShown(on);
            probeStart(on);
            watchReadiness();
            watchEngine();
            watchCharging();
            clearInterval(engineTimer); engineTimer = null;
            if (on) {
                getLink().then(() => {
                    if (!shown) return;
                    (parkedNow() && engineStopped() ? readEngine() : Promise.resolve()).then(() => scan()).then(() => { lastScanAt = live.units ? Date.now() : lastScanAt; changed(); return readEngine(); }).then(() => probeEngine()).then(() => { if (shown) remindOnOpen(); });
                    engineTimer = setInterval(safe('engine read', () => { if (shown && !reading) return readEngine(); }), 60000);
                });
            } else { V.dialog = null; save(); }
            changed();
        }
        ui.onVisible((name, on) => { if (name === 'MAIN') setShown(on); });
        if (ui.isVisible('MAIN')) setShown(true);
        settings.onChange(() => changed());
        log.info('Health started' + (P.nights.length ? ', ' + P.nights.length + ' nights kept' : ''));
    },
});
