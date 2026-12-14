// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
// The reading plan (which values, how often, the stretch learning between two charge readings) follows eDrive's
// main.js and live.js (idrive7-apps, Copyright (c) 2026 cauliflowermossgrape, MIT License; see NOTICE).
'use strict';
/**
 * Electric: the car's wiring. Broadcast signals and read-only UDS replies go into live values, model.js learns
 * from them, pages.js draws them. Electric only reads, but for the driving mode of a plug-in hybrid, and that only when
 * the driver turned it on in Settings (modes.js: Battery Control at every start, Sport at a low charge).
 *
 * Signals (each optional): speed (Vehicle2), engine speed (CDS: a hybrid's engine on or off), outside
 * (EnvironmentalInformation), climate on / A/C / blower (ClimateMaster, Climate2), seat and wheel heating (Climate,
 * SteeringWheelClimate), the battery's temperature (Efficiencytainment2), the driving mode (FES, MDrive), the trip
 * computer's average and the cluster's clock, for the car's time zone (KombiIF), the car locked and left (VehicleCondition).
 * Reads (kit/readonly-diag.js, which refuses anything that is not a read; identifiers in app.json config):
 *   the charge every 15 s (5 s while a page is shown), the pack's voltage and current every second while shown
 *   (every 5 s while driving, for this drive's energy), cells, temperatures and limits every 5 s while the Battery
 *   page is shown, the usable energy once a minute (an EV), the health once a week; on a car without a high-voltage
 *   battery the 48 V battery and converter. Nothing while the car is locked and left, or parked for 3 minutes with
 *   the app unused for 10, so the car can sleep.
 * For other apps: /tmp/p96-electric.json (lib/engine.js ELECTRIC_SHARE) with the charge, the range and charging.
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const mgu = require('./kit/mgu');
const { ReadOnlyDiag } = require('./kit/readonly-diag');
const Sleep = require('./kit/sleep');
const UI = require('./garage_ui');
const E = require('./garage_engine');
const Report = require('./garage_report');
const { DriveMode } = require('./garage_drivemode');
const M = require('./model');
const Modes = require('./modes');
const P = require('./pages');

const KW_HIST = 120;
const SOH_EVERY = 7 * 86400000;

mgu.run({
    async start(ctx) {
        const { ui, settings, log } = ctx;
        // a timer that throws is logged, once per message, and keeps running: uncaught, the kit ends the app (F229)
        const warned = {};
        const safe = (name, fn) => () => {
            const bad = (e) => { const t = name + ': ' + (e && e.message ? e.message : e); if (warned[name] !== t) { warned[name] = t; log.warn(t); } };
            try { const r = fn(); if (r && typeof r.catch === 'function') r.catch(bad); } catch (e) { bad(e); }
        };
        UI.attach(ctx);
        const cfg = ctx.spec.config || {}, SC = cfg.scaling || {};
        const sc = (k, raw) => { const c = SC[k]; if (!c || typeof raw !== 'number' || raw === c.invalid) return null; return raw * c.factor + (c.offset || 0); };
        const val = (k) => { const v = settings.get(k); return v !== undefined && v !== null ? v : P.DEFAULTS[k]; };
        const now = () => Date.now();
        UI.T.source(() => val('timeZone'));
        const usingDemo = () => UI.demoOn(val('demo'));

        /* ---------- saved: what this car answered and learned ---------- */
        const FILE = path.join(ctx.dataDir, 'electric.json');
        let saved = {};
        try { saved = JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch (e) { /* first start */ }
        const st = { range: saved.range || {}, charges: saved.charges || {}, drives: saved.drives || {}, starts: saved.starts || [],
            tank: saved.tank || {}, soh: saved.soh, sohT: saved.sohT || 0, sohHist: saved.sohHist || [], cap: saved.cap, pick: saved.pick || {} };
        const detect = new M.Detect({ get: () => saved.facts || null, set: () => { dirty = true; } });
        const model = new M.RangeModel(st.range), charges = new M.Charges(st.charges), drives = new M.Drives(st.drives), tank = new M.Tank(st.tank);
        let dirty = false, savedAt = 0;
        function save() {
            if (!dirty) return;
            dirty = false; savedAt = now();
            try {
                fs.writeFileSync(FILE + '.tmp', JSON.stringify({ v: 1, facts: detect.facts, range: st.range, charges: st.charges, drives: st.drives, tank: st.tank, starts: st.starts,
                    soh: st.soh, sohT: st.sohT, sohHist: st.sohHist, cap: st.cap, pick: st.pick }));
                fs.renameSync(FILE + '.tmp', FILE);
            } catch (e) { log.warn('save: ' + e); }
        }
        const kind = () => M.kindOf(val('drive'), detect.facts, null);

        /* ---------- the driving mode switched for the driver (modes.js), off until turned on in Settings ---------- */
        const FES = 'de.bmw.infotainment.drivingexcitement.FES';
        const modes = new Modes.ModeSwitch({ log: log, justBooted: () => os.uptime() < 300, write: (v) => {
            const s = subs.filter((q) => q.iface === FES && q.proxy)[0];
            return s ? ctx.signals.set(s.proxy, 'fesVehicleDynamicSwitchHMI', v, 4000) : Promise.reject(new Error('the car\'s mode switch is not there'));
        } });
        const carState = (v) => { const n = Sleep.stateOf(v); if (n !== null) { live.left = n <= 3; modes.car(n, now()); } };

        /* ---------- live values from the signals ---------- */
        const live = { soc: null, socT: 0, outside: null, speed: null, speedT: 0, rpm: null, rpmT: 0, climate: null, ac: null, blower: null,
            seats: {}, wheel: null, batt: null, mode: null, fuelAvg: null, left: false, kw: null, kwT: 0, packV: null, amps: null,
            cells: null, cellsAsked: false, coolant: null, limits: null, usable: null, stored: null, b48: null, dc: null, v12: null, lastMove: 0, pace: null };
        const driveMode = new DriveMode();       // the mode shown (lib/drivemode.js)
        const kwHist = [];
        let kwSeq = 0, lastCar = 0;
        const entries = (v, key, out) => {
            out = out || [];
            if (v && typeof v === 'object') { if (key in v) out.push(v); else Object.keys(v).forEach((k) => entries(v[k], key, out)); }
            return out;
        };
        const one = (v, key) => { const e = entries(v, key)[0]; return e ? e[key] : undefined; };
        const onOff = (x) => (x === true || x === 1 || /(_EIN|_ON|^EIN|^ON)$/.test(String(x)) ? true : x === false || x === 0 || /(_AUS|_OFF|^AUS|^OFF)$/.test(String(x)) ? false : null);
        const anyOn = (v, key) => { const xs = entries(v, key).map((e) => onOff(e[key])).filter((x) => x !== null); return xs.length ? xs.some((x) => x) : null; };
        // the stretch since the last charge reading: km, and whether the engine ran or the climate changed (what it may teach)
        const seg = { km: 0, engine: false, engineAll: false, climate: null, mixed: false, comfort: 0 };
        const climateNow = () => (live.ac ? 'ac' : live.climate);
        const climateSet = () => { const c = climateNow(); if (c !== null && seg.climate !== null && c !== seg.climate) seg.mixed = true; };
        let lastSpeedT = 0;
        const watches = [
            ['de.bmw.infrastructure.EnvironmentalInformation', { ExteriorTemperature: (v) => { const a = sc('ambient', v && v.temperatureExterior); if (a !== null) live.outside = a; } }],
            ['de.bmw.infotainment.vehicle.Vehicle2', { statusCarSpeed2: (v) => {
                const k = v && v.speedVehicleCentreOfGravity, t = now();
                live.speed = typeof k !== 'number' || k * 0.015625 > 400 ? null : k * 0.015625;
                if (!M.isNum(live.speed)) return;
                lastCar = t; live.speedT = t;
                const engineOn = M.isNum(live.rpm) && live.rpm > 400 && t - live.rpmT < 5000;
                if (lastSpeedT) {
                    const dt = M.clamp(t - lastSpeedT, 0, 2000);
                    seg.km += live.speed * dt / 3600000;
                    if (live.speed > 3 && !engineOn) live.pace = live.pace === null ? live.speed : live.pace + (live.speed - live.pace) * (dt / 1000) / (dt / 1000 + 300);
                }
                if (live.speed > 3) live.lastMove = t;
                lastSpeedT = t;
                drives.feed(t, { speed: live.speed, rpm: kind() === 'bev' ? null : live.rpm, kw: M.isNum(live.kw) && t - live.kwT < 10000 ? live.kw : null, bev: kind() === 'bev',
                    oil: live.oil, coolant: live.coolant12, fuelL: live.fuelL });
            } }],
            ['de.bmw.infotainment.vehicle.CDS', { statusEngineTemperature: (v) => {
                const o = v && v.temperatureEngineOilDrive, c = v && v.temperatureEngineDrive;
                const oc = E.engineTemp(o, 'oil'), cc = E.engineTemp(c, 'coolant');   // F307: out of range is no value
                if (oc !== null) live.oil = oc;
                if (cc !== null) live.coolant12 = cc;
            }, statusEngineSpeed2: (v) => {
                if (kind() === 'bev') { live.rpm = null; return; }
                const r = sc('rpm', v && v.actualValueRPMEngineCrankshaft);
                if (r === null || r < 0 || r > 12000) return;
                const was = live.rpm;
                live.rpm = r; live.rpmT = now();
                if (r > 400) seg.engine = true; else if (r < 300) seg.engineAll = false;
                // an engine start while driving at a low charge: where this car stops driving on electricity
                if (M.isNum(was) && was < 300 && r > 600 && M.isNum(live.speed) && live.speed > 3 && M.isNum(live.soc) && now() - live.socT < 60000) {
                    const s = M.engineStart(st.starts, live.soc);
                    if (s !== st.starts) { st.starts = s; dirty = true; }
                }
            } }],
            ['de.bmw.infotainment.climate.climatemaster.ClimateMaster', {
                statusClimateSystemOn: (v) => { const on = anyOn(v, 'airConditioningOn'); if (on !== null) { live.climate = on; climateSet(); } },
                statusAirCondAC: (v) => { const on = anyOn(v, 'acButton'); if (on !== null) { live.ac = on; climateSet(); } },
            }],
            ['de.bmw.infotainment.climate.Climate2', { statusAirConditionDRStatus: (v) => { const b = one(v, 'statusBlowerSettingDR'); if (typeof b === 'number' && b < 255) live.blower = b; } }],
            ['de.bmw.infotainment.climate.Climate', {
                statusSeatHeatingDR: (v) => { const l = one(v, 'statusSeatHeaterDR'); if (typeof l === 'number' && l >= 0 && l < 15) live.seats.DR = Math.min(3, l); },
                statusSeatHeatingPS: (v) => { const l = one(v, 'statusSeatHeaterPS'); if (typeof l === 'number' && l >= 0 && l < 15) live.seats.PS = Math.min(3, l); },
            }],
            ['de.bmw.body.steeringwheelcomfort.SteeringWheelClimate', { heatingState: (v) => { const h = one(v, 'heating'); if (typeof h === 'boolean') live.wheel = h; } }],
            ['de.bmw.infotainment.drivingexcitement.Efficiencytainment2', { statusBatteryTemperature: (v) => {
                const e = entries(v, 'actualValueTemperatureHighVoltageStorage')[0];
                if (e) live.batt = { avg: sc('batteryTemp', e.actualValueTemperatureHighVoltageStorage), min: sc('batteryTemp', e.actualValueTemperatureHighVoltageStorageMinimum),
                    max: sc('batteryTemp', e.actualValueTemperatureHighVoltageStorageMaximum) };
            } }],
            [FES, { statusFESVehicleDynamicSwitchHMI: (v) => {
                const raw = (v && typeof v === 'object' ? v.actualValueModeDrivingExperience : v);
                modes.mode(raw, now());      // the switch goes by the car's own mode only, never by M Drive's setting
                if (M.driveModeOf(raw)) { driveMode.fromCar(raw, true); live.mode = M.driveModeOf(driveMode.now()); }
            } }],
            // an M car's own engine setting: the usual mode above can stay at Comfort there (F121)
            ['de.bmw.infotainment.misc.MDrive', { controlDisplayMSystems: (v) => { if (driveMode.fromM(v)) live.mode = M.driveModeOf(driveMode.now()); } }],
            ['de.bmw.infotainment.KombiIF', { statusRangeTankStatus: (v) => {
                if (!v || typeof v.fluidLevelFuelTank !== 'number' || !(v.fluidLevelFuelTank > 0 && v.fluidLevelFuelTank < 255) || kind() === 'bev') return;
                live.fuelL = v.fluidLevelFuelTank;
                if (tank.reading(live.fuelL, now(), UI.T.carTime)) dirty = true;
            }, statusBordcomputerAverage: (v) => {
                if (!v || !{ 1: true, VERBRAUCH_IN_L_S_100KM: true }[v.statusUnitOfMeasurementConsumptionBC]) return;
                live.fuelAvg = E.fuelAvgL100(v.consumptionAverage1BC1);   // 2093 and up: no value (F358)
            }, statusShowTimeDate: (v) => UI.T.cluster(v) }],   // the cluster's clock: Time zone Auto (lib/cartime.js)
            ['de.bmw.infrastructure.VehicleCondition', {
                // 1 to 3: parked, nobody in the car; a car may send only one of the two fields (kit/sleep.js)
                VehicleCondition: carState, vehicleConditionNoCrc: carState,
            }],
        ];
        // Vehicle2: the car sends its speed only when it changes, so at a steady speed the km went uncounted (F315)
        const POLL = { Vehicle2: 1000, Climate: 15000, SteeringWheelClimate: 15000, ClimateMaster: 10000, Climate2: 10000, KombiIF: 15000, Efficiencytainment2: 30000 };
        const subs = [];
        watches.forEach((w) => {
            const short = w[0].split('.').pop();
            ctx.signals.watch(w[0], '1', w[1], log, POLL[short] ? { pollMs: POLL[short] } : undefined)
                .then((s) => { subs.push(s); log.info('signal ' + short + (s.error ? ' error: ' + s.error : ' subscribed')); })
                .catch((e) => log.warn('signal ' + short + ': ' + (e && e.message || e)));
        });

        /* ---------- the screen state ---------- */
        const V = { page: 'main', tab: 0, topic: 0 };
        let shown = false, lastUser = now();
        const touch = () => { lastUser = now(); };
        const tabName = () => { const t = P.tabsFor({ kind: kind(), settings: { readings: val('readings') } }); return t[Math.min(V.tab, t.length - 1)]; };

        /* ---------- reading the car ---------- */
        let link = null, linkFailed = false, busy = false;
        const raws = {};
        const back = new M.Backoff();
        const due = {};
        const every = (k, ms) => { const t = now(); if (due[k] && t - due[k] < ms) return false; due[k] = t; return true; };
        async function getLink() {
            if (link || linkFailed) return link;
            const l = new ReadOnlyDiag(ctx.signals, log);
            try { await l.init(); link = l; } catch (e) { linkFailed = true; log.warn('diagnostic link: ' + e); }
            return link;
        }
        /** One candidate: the reply (or null), noted for the Readings page. */
        async function ask(name, c) {
            const ecu = c.ecu == null ? cfg.ecu : c.ecu, did = parseInt(c.did, 16), id = ('0' + ecu.toString(16)).slice(-2).toUpperCase() + ' ' + c.did;
            const accept = (u) => (u[0] === 0x62 && ((u[1] << 8) | u[2]) === did) || (u[0] === 0x7F && u[1] === 0x22);
            let r = null;
            try { r = await link.physical(ecu, 0x22, [did >> 8, did & 0xFF], c.timeoutMs || 1500, accept); } catch (e) { r = null; }
            raws[name] = { name: name, id: id, ok: !!(r && r[0] === 0x62), bytes: r ? r.map((b) => ('0' + b.toString(16)).slice(-2).toUpperCase()).join(' ') : '',
                why: !r ? 'no reply' : r[0] === 0x7F ? 'refused (NRC ' + ('0' + r[2].toString(16)).slice(-2).toUpperCase() + ')' : '' };
            return r;
        }
        /** A value's candidates, the one that answered last first: { value (fields or a number or an array), outcome }. */
        async function read(name, list, shape) {
            list = list || [];
            const start = st.pick[name] || 0;
            let outcome = 'none';
            for (let k = 0; k < list.length; k++) {
                if (live.left) break;           // locked and left during a round: the rest of it is not asked
                const i = (start + k) % list.length, c = list[i];
                if (!back.due(name + i, now())) continue;
                const r = await ask(name, c), o = M.outcomeOf(r);
                if (o !== 'none') outcome = outcome === 'value' ? outcome : o;
                let v = null;
                if (r && r[0] === 0x62) {
                    if (c.array) v = M.decodeArray(r, c);
                    else if (c.fields) v = M.decodeFields(r, c);
                    else { const x = M.decodeFields(r, { did: c.did, fields: { v: c } }); v = x ? x.v : null; }
                }
                back.note(name + i, v !== null, now());
                if (v !== null) { if (st.pick[name] !== i) { st.pick[name] = i; dirty = true; } return { value: v, outcome: 'value' }; }
                if (shape === 'first' && o === 'value') return { value: null, outcome: o };
            }
            return { value: null, outcome: outcome };
        }
        const kppNow = () => M.kwhPerPct(kind(), kind() === 'bev' ? val('newKwhEv') : val('newKwh'), M.sohOf(kind(), st.soh, live.usable, val('newKwhEv')), live.usable);
        const comfortNow = () => M.comfortKw(live.seats, live.wheel);
        function onSoc(soc, t) {
            const prev = charges.st.lastSoc, h = (t - (charges.st.lastSocT || t)) / 3600000, bev = kind() === 'bev';
            const awake = bev ? t - live.speedT < 5000 : t - live.rpmT < 5000;
            const held = !bev && M.isNum(prev) && Math.min(prev, soc) <= M.HOLD_TOP + 1;
            const climate = seg.mixed ? 'mixed' : seg.climate;
            if (!held && M.isNum(prev) && h > 0 && h < 120 / 3600 && awake && !charges.st.session) {
                model.scale = bev ? M.clamp(0.12 / Math.max(0.01, kppNow()), 0.05, 1) : 1;
                if (!seg.engine) model.learn(prev - soc, h, seg.km, live.outside, kppNow(), climate, (seg.comfort + comfortNow()) / 2);
                else if (!bev && seg.engineAll) model.learnEngine(prev - soc, h, seg.km);
                dirty = true;
            }
            const engine = M.isNum(live.rpm) && live.rpm > 400 && t - live.rpmT < 5000;
            seg.km = 0; seg.engine = engine; seg.engineAll = engine; seg.climate = climateNow(); seg.mixed = false; seg.comfort = comfortNow();
            if (charges.reading(soc, t, { moving: M.isNum(live.speed) && live.speed > 3, engine: engine, kwhPerPct: kppNow(), kw: M.isNum(live.kw) && t - live.kwT < 10000 ? live.kw : null,
                battT: live.batt ? live.batt.avg : null })) dirty = true;
            live.soc = soc; live.socT = t; modes.charge(soc, t);
            if (dirty && t - savedAt > 120000) save();
        }
        async function poll() {
            if (busy || usingDemo() || linkFailed) return;
            const t = now(), allowed = M.readsAllowed({ left: live.left, now: t, lastMove: live.lastMove, lastUser: shown ? t : lastUser });
            if (!allowed) return;
            busy = true;
            try {
                if (!(await getLink())) return;
                const k = kind(), name = shown ? tabName() : null;
                if (k === 'unknown' || M.hasHv(k)) {
                    if (every('soc', shown ? 5000 : 15000)) {
                        const r = await read('soc', cfg.soc, 'first');
                        detect.hv(r.outcome, false);
                        if (M.isNum(r.value)) onSoc(r.value, now());
                    }
                    if (M.hasHv(kind())) {
                        if ((kind() === 'bev' || detect.facts.hybrid) && every('energy', 60000)) {
                            const r = await read('energy', cfg.energy);
                            if (r.value) { live.usable = r.value.cap; live.stored = r.value.stored; detect.energy(r.value.cap); if (M.isNum(r.value.cap)) st.cap = r.value.cap; }
                        }
                        const wantPower = shown && (name === 'Energy' || name === 'Range') ? 1000 : M.isNum(live.speed) && live.speed > 3 ? 5000 : 15000;
                        if (every('power', wantPower)) {
                            const vr = await read('hvV', cfg.hvV), ir = await read('hvI', cfg.hvI);
                            const v = vr.value && vr.value.v, a = ir.value && ir.value.a;
                            if (M.isNum(v)) live.packV = v;
                            const kw = M.clampKw(M.powerKw(v, a, cfg.powerSign), live.limits);  // F90: never past the pack's limits
                            if (M.isNum(kw)) { live.kw = kw; live.kwT = now(); if (charges.power(live.kwT, kw, live.batt ? live.batt.avg : null)) dirty = true; }
                        }
                        if (shown && name === 'Battery' && every('slow', 5000)) {
                            const cv = await read('cellV', cfg.cellV);
                            live.cellsAsked = true;
                            if (Array.isArray(cv.value)) live.cells = cv.value;
                            const ct = await read('cellT', cfg.cellT); if (ct.value) live.batt = { avg: ct.value.avg, min: ct.value.min, max: ct.value.max };
                            const co = await read('coolant', cfg.coolant); if (co.value) live.coolant = co.value.t;
                            const li = await read('limits', cfg.limits);
                            if (li.value && M.isNum(live.packV)) live.limits = { chargeKw: li.value.chargeA * live.packV / 1000, dischargeKw: li.value.dischargeA * live.packV / 1000 };
                        }
                        if (kind() === 'phev' && now() - st.sohT > SOH_EVERY && every('soh', 3600000)) {
                            const r = await read('soh', cfg.soh);
                            if (M.isNum(r.value)) { st.soh = r.value; st.sohT = now(); st.sohHist = M.sohMonth(st.sohHist, now(), r.value, UI.T.carTime); dirty = true; }
                        }
                        if (kind() === 'bev' && M.isNum(live.usable) && every('sohev', SOH_EVERY)) {
                            const s = M.sohOf('bev', null, live.usable, val('newKwhEv'));
                            if (M.isNum(s)) { st.sohHist = M.sohMonth(st.sohHist, now(), s, UI.T.carTime); dirty = true; }
                        }
                    }
                }
                if ((kind() === 'mhev' || (detect.facts.noHybrid && !detect.facts.no48)) && every('b48', shown ? 5000 : 30000)) {
                    const r = await read('b48', cfg.b48, 'first');
                    detect.b48(r.outcome, false);
                    if (r.value) live.b48 = r.value;
                    if (kind() === 'mhev') { const d = await read('dc48', cfg.dc48); if (d.value) { live.dc = d.value; live.v12 = d.value.v12; } }
                }
            } catch (e) { log.warn('read: ' + e); }
            finally { busy = false; }
        }

        /* ---------- this drive's energy, the power trace, the shared file ---------- */
        const energy = new M.DriveEnergy();
        let histAt = 0, shareAt = 0;
        const SHARE = E.ELECTRIC_SHARE;
        const state = () => buildState(now());
        setInterval(safe('drive energy', () => {
            const t = now();
            if (!usingDemo()) {
                const kwOk = M.isNum(live.kw) && t - live.kwT < 10000;
                if (kind() === 'phev') modes.tick(t, { start: val('bcStart') === true, low: val('lowMode'), at: val('lowAt') });
                energy.feed(t, kwOk ? live.kw : null, M.isNum(live.speed) && live.speed > 3, live.climate === false ? 0 : null);
            }
            if (t - histAt >= 1000) {
                histAt = t;
                const d = usingDemo() ? M.Demo.values(t, P.DEMO_KIND[val('demoCar')] || 'phev').kw : (M.isNum(live.kw) && t - live.kwT < 10000 ? live.kw : null);
                kwHist.push(d); if (kwHist.length > KW_HIST) kwHist.shift(); kwSeq++;
            }
            if (t - shareAt >= 10000 && !usingDemo() && M.hasHv(kind()) && M.isNum(live.soc)) {
                shareAt = t;
                const S = state();
                try {
                    fs.writeFileSync(SHARE + '.tmp', JSON.stringify({ t: t, kind: S.kind, soc: live.soc, range: S.est ? S.est.mid : null, charging: !!S.charging,
                        kw: live.kw, eta: S.charging ? M.chargeEta(live.soc, Number(val('target')) || 80, -live.kw, S.kpp) : null, target: Number(val('target')) || 80 }));
                    fs.renameSync(SHARE + '.tmp', SHARE);
                } catch (e) { /* another app reads it when it can */ }
            }
            return poll();
        }), 250);
        setInterval(safe('save', () => { if (drives.cur) dirty = true; save(); }), 60000);

        /* ---------- the state the pages draw ---------- */
        function buildState(t) {
            const st2 = {};
            Object.keys(P.DEFAULTS).forEach((k) => { st2[k] = val(k); });
            if (usingDemo()) {
                const S = P.sample(t, P.DEMO_KIND[val('demoCar')] || 'phev', true, st2);
                S.kwHist = kwHist.slice(); S.kwSeq = kwSeq;
                return S;
            }
            const k = kind(), v = Object.assign({}, live), bev = k === 'bev', newKwh = bev ? val('newKwhEv') : val('newKwh');
            if (!(t - live.kwT < 10000)) v.kw = null;
            v.climate = live.ac ? 'ac' : live.climate;
            v.modeBy = modes.did;
            const soh = M.sohOf(k, st.soh, live.usable, val('newKwhEv')), kpp = M.kwhPerPct(k, newKwh, soh, live.usable);
            const reserve = M.reserveOf(k, val('reserve'), val('evReserve'), st.starts);
            const pace = live.lastMove && t - live.lastMove < 15 * 60000 ? live.pace : null;
            const est = M.hasHv(k) ? M.estimate(model, { kind: k, soc: live.soc, tC: live.outside, climate: v.climate, pace: pace, comfortKw: comfortNow(),
                reserve: reserve, kwhPerPct: kpp, range20: val('range20'), usable: live.usable }) : null;
            const moving = M.isNum(live.speed) && live.speed > 3;
            const S = {
                kind: k, demo: false, status: lastCar || subs.some((s) => s.available) ? 'LIVE' : 'WAIT', now: t, settings: st2, v: v, est: est, kpp: kpp, newKwh: newKwh,
                soh: soh, reserve: reserve, charge: charges.shown(t, kpp), charging: M.flowOf(v.kw, moving) === 'charge', log: charges.log,
                totals: M.logTotals(charges.log, t, val('price'), UI.T.carTime), drives: drives, energy: { used: energy.used, regen: energy.regen, net: energy.net,
                    climate: energy.climate, peak: energy.peak, peakRegen: energy.peakRegen }, kwHist: kwHist.slice(), kwSeq: kwSeq, bands: model.bands(), sohHist: st.sohHist,
                tank: kind() === 'phev' ? { days: tank.days(t), note: tank.note(t), month: monthFuel(t) } : {},
                raws: Object.keys(raws).map((n) => raws[n]), report: null,
            };
            S.has = (key) => (key === 'soc' ? M.isNum(v.soc) : key === 'kw' ? M.isNum(v.kw) : key === 'batt' ? !!(v.batt && M.isNum(v.batt.avg)) : key === 'limits' ? !!v.limits
                : key === 'mode' ? !!v.mode : key === 'cellsAsked' ? live.cellsAsked : v[key] != null);
            return S;
        }

        function monthFuel(t) { const d = UI.T.carTime(t); return tank.st.months[d.getFullYear() + '-' + (d.getMonth() + 1)] || 0; }
        const report = Report.forApp(ctx);
        const tabsNow = () => P.tabsFor({ kind: usingDemo() ? P.DEMO_KIND[val('demoCar')] || 'phev' : kind(), settings: { readings: val('readings') } });
        const go = (i) => { const n = tabsNow().length; V.page = 'main'; V.tab = (i + n) % n; touch(); };
        const act = {
            tab: (i) => go(i),
            help: () => { V.page = 'help'; touch(); },
            settings: () => { V.page = 'settings'; touch(); },
            back: () => { V.page = 'main'; touch(); },
            topic: (i) => { V.topic = i; touch(); },
            set: (k, x) => { settings.set(k, x, 'user'); touch(); },
            demoOff: () => { settings.set('demo', 'off', 'user'); touch(); },
        };
        ui.onClick('BTN_PAGE', () => go(V.tab + 1));
        ui.onClick('BTN_PREV', () => go(V.tab - 1));
        ui.onClick('BTN_SETTINGS', () => { V.page = V.page === 'settings' ? 'main' : 'settings'; touch(); });
        ctx.onTab((i) => {
            const pick = UI.menuPick(tabsNow(), i);
            if (pick === 'help' || pick === 'settings') { V.page = pick; touch(); } else if (pick >= 0) go(pick);
        });
        ui.onVisible((name, on) => { if (name === 'MAIN') { shown = on; if (on) touch(); else save(); } });
        if (ui.isVisible('MAIN')) { shown = true; touch(); }

        let last = 0;
        const t0 = now();
        async function render() {
            const t = now(), fps = UI.frameFps(val('fps'), t);
            if (!shown || (t >= last && t - last < 1000 / fps - 4)) return;      // (t before last: the clock was set back)
            last = t;
            const S = buildState(t);
            S.report = report;
            // draw only what changed (D36): the page and the values it shows, rounded as drawn
            const sig = UI.frameSig([V.page, V.tab, V.topic, S.kind, S.demo, S.status, S.settings, M.isNum(S.v.soc) ? Math.round(S.v.soc * 10) : null,
                M.isNum(S.v.kw) ? Math.round(S.v.kw * 10) : null, S.est ? Math.round(S.est.mid || 0) : null, S.log.length, kwSeq, S.charging]);
            if (!UI.frameDue(sig, t)) return;
            const cv = UI.zoom(ctx.canvas(UI.RW, UI.RH));
            if (cv.chrome) cv.chrome.tabs = UI.menu(tabsNow(), V.tab, V.page);
            P.draw(cv, S, V, (t - t0) / 1000, act);
            UI.frameDrawn(cv, sig, t);
            await ui.image('MAIN_GFX', cv);
        }
        ctx.loop('MAIN', 60, render);
        process.on('exit', () => { drives.finish(); dirty = true; save(); });
        log.info('Electric started, system: ' + kind());
    },
});
