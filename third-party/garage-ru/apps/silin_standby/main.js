// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Standby: the car's wiring. The car's broadcast signals go into live values, the pages (pages.js) draw them.
 * Standby writes nothing to the car, ever.
 *
 * Signals (all read only, each optional: a card shows once its value has come):
 *   EnvironmentalInformation.ExteriorTemperature         outside
 *   CDS.statusBattery2                                   12 V charge in % (the car's own figure)
 *   KombiIF.statusRangeTankStatus                        range, fuel in the tank, the odometer (trips.js)
 *   KombiIF.statusBordcomputerAverage                    the trip computer's average consumption (trip 1)
 *   KombiIF.statusShowTimeDate                           the cluster's clock, for the car's time zone (lib/cartime.js)
 *   Vehicle2.statusCarSpeed2                             speed, for this drive, today and the night clock
 *   Vehicle.statusDayNightChangeOver                     the car's day / night, for the night colour
 *   DoorsWindowsRoofMirrors.CentralLockingSystemAndPanelStatus   doors (windows and lock when present)
 *   Climate.statusSeatHeatingDR / PS, SteeringWheelClimate.heatingState, ClimateMaster, Climate2   comfort states
 *   VehicleCondition.VehicleCondition                    locked and left: no request at all, so the car can sleep; the ignition
 *                                                        off after a drive: the parking note's card (parked.js, kept here only)
 * From the Electric app (lib/engine.js electricShare, a file it writes): a hybrid's or an electric car's charge, electric
 * range and charging. A petrol or diesel car has no such file: nothing changes for it.
 * One diagnostic read: the 12 V voltage has no broadcast signal (F8), so it is read (22 5853, or F442 where a car
 * has no 5853, lib/volts.js) through the kit's ReadOnlyDiag (which refuses anything that is not a read), every 10 s and only while the Clock or Glance page is
 * on the screen.
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const { ReadOnlyDiag } = require('./kit/readonly-diag');
const Sleep = require('./kit/sleep');
const UI = require('./garage_ui');
const E = require('./garage_engine');
const Report = require('./garage_report');
const Volts = require('./garage_volts');
const M = require('./model');
const P = require('./pages');
const Trips = require('./trips');
const PK = require('./parked');
const WH = require('./wheelheat');
const { WheelHeat } = WH;

const HIST_MS = 10000, HIST_N = 60;          // 10 minutes of outside and battery, one sample each 10 s
const VOLT_MS = 10000;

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
        const cfg = ctx.spec.config || {}, S = cfg.scaling || {};
        const sc = (k, raw) => {
            const c = S[k];
            if (!c || typeof raw !== 'number' || raw === c.invalid || (c.max != null && raw >= c.max)) return null;
            return raw * c.factor + (c.offset || 0);
        };
        const val = (k) => {
            const v = settings.get(k);
            return v !== undefined && v !== null ? v : P.DEFAULTS[k];
        };
        const now = () => Date.now();
        UI.T.source(() => val('timeZone'));   // times shown in the car's zone (Display card, Time zone)

        /* ---------- saved: what this car reports, today's drives ---------- */
        const FILE = path.join(ctx.dataDir, 'standby.json');
        let saved = {};
        try { saved = JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch (e) { /* first start */ }
        const seen = new M.Seen(saved.seen);
        const drives = new M.Drives(saved.drives);
        // the parking note (parked.js): kept here only, never written to the log
        const parked = new PK.Parked(saved.parked);
        let demoPark = null;
        // the trip book in its own file: written when a drive ends or the tank changes, not every minute
        const BOOK = path.join(ctx.dataDir, 'trips.json');
        let savedBook = null;
        try { savedBook = JSON.parse(fs.readFileSync(BOOK, 'utf8')); } catch (e) { /* first start */ }
        const book = new Trips.Book(savedBook, UI.T.carTime);
        const booking = () => val('trips') !== false;
        // a drive the head unit did not see to its end (it lost power): it is in today's list, not yet in the book
        if (booking()) drives.list.forEach((d) => book.add(d));
        function saveBook() {
            if (!book.dirty) return;
            book.dirty = false;
            try { fs.writeFileSync(BOOK + '.tmp', JSON.stringify(book)); fs.renameSync(BOOK + '.tmp', BOOK); } catch (e) { log.warn('trips: ' + e); }
        }
        let dirty = false;
        function save() {
            saveBook();
            if (!dirty && !seen.dirty && !parked.dirty) return;
            dirty = false; seen.dirty = false; parked.dirty = false;
            try { fs.writeFileSync(FILE + '.tmp', JSON.stringify({ seen: seen.list(), drives: drives.toJSON(), parked: parked.toJSON() })); fs.renameSync(FILE + '.tmp', FILE); }
            catch (e) { log.warn('save: ' + e); }
        }

        /* ---------- live values ---------- */
        const live = { outside: null, volts: null, charge: null, range: null, fuelL: null, fuelAvg: null, speed: null, carNight: null,
            odo: null, doors: null, windows: null, locked: null, seats: {}, wheel: null, climate: null, ac: null, blower: null, left: false, cond: null, electric: null };
        const hist = { outside: [], volts: [], seq: 0 };
        let lastCar = 0;
        const put = (k, v) => { live[k] = v; if (v !== null && v !== undefined) { seen.mark(k); lastCar = now(); } };
        const onOff = (x) => (x === true || x === 1 || /(_EIN|_ON|^EIN|^ON)$/.test(String(x)) ? true : x === false || x === 0 || /(_AUS|_OFF|^AUS|^OFF)$/.test(String(x)) ? false : null);
        const entries = (v, key, out) => {
            out = out || [];
            if (v && typeof v === 'object') { if (key in v) out.push(v); else Object.keys(v).forEach((k) => entries(v[k], key, out)); }
            return out;
        };
        const anyOn = (v, key) => {
            const xs = entries(v, key).map((e) => onOff(e[key])).filter((x) => x !== null);
            return xs.length ? xs.some((x) => x) : null;
        };
        const CONS_L100 = { 1: true, VERBRAUCH_IN_L_S_100KM: true };

        const watches = [
            ['de.bmw.infrastructure.EnvironmentalInformation', { ExteriorTemperature: (v) => put('outside', sc('ambient', v && v.temperatureExterior)) }],
            ['de.bmw.infotainment.vehicle.CDS', { statusBattery2: (v) => {
                const c = v && v.conditionBatteryChargingCondition;
                if (typeof c === 'number' && c >= 0 && c <= 100) put('charge', c);
            } }],
            ['de.bmw.infotainment.KombiIF', {
                statusRangeTankStatus: (v) => {
                    if (!v) return;
                    const km = E.rangeKm(v.range);
                    if (km) put('range', km);
                    if (typeof v.fluidLevelFuelTank === 'number' && v.fluidLevelFuelTank > 0 && v.fluidLevelFuelTank < 255) put('fuelL', v.fluidLevelFuelTank);
                    const odo = Trips.odoOf(v.mileageKilometre);
                    if (odo !== null) live.odo = odo;
                },
                statusBordcomputerAverage: (v) => {
                    // only in l/100 km: the page writes that unit
                    if (!v || !CONS_L100[v.statusUnitOfMeasurementConsumptionBC]) return;
                    live.fuelAvg = E.fuelAvgL100(v.consumptionAverage1BC1);   // 2093 and up: no value (F358)
                },
                statusShowTimeDate: (v) => UI.T.cluster(v),   // the cluster's clock: Time zone Auto (lib/cartime.js)
            }],
            ['de.bmw.infotainment.vehicle.Vehicle2', { statusCarSpeed2: (v) => {
                const k = v && v.speedVehicleCentreOfGravity;
                put('speed', typeof k !== 'number' || k * 0.015625 > 400 ? null : k * 0.015625);
            } }],
            ['de.bmw.infotainment.vehicle.Vehicle', { statusDayNightChangeOver: (v) => { const n = M.nightOf(v); if (n !== null) live.carNight = n; } }],
            ['de.bmw.body.DoorsWindowsRoofMirrors', { CentralLockingSystemAndPanelStatus: (v) => {
                const d = M.doorsOf(v), w = M.windowsOf(v), l = M.lockOf(v);
                if (d) put('doors', d);
                const hd = M.hoodOf(v), tk = M.trunkOf(v), rf = M.roofOf(v);
                if (hd !== null) put('hood', hd);
                if (rf !== null) put('roof', rf);
                if (tk !== null) put('trunk', tk);
                if (w) live.windows = w;
                if (l !== null) live.locked = l;
            } }],
            ['de.bmw.infotainment.climate.Climate', {
                statusSeatHeatingDR: (v) => { const l = M.seatLevel(M.one(v, 'statusSeatHeaterDR')); if (l !== null) { live.seats.DR = l; put('seats', live.seats); } },
                statusSeatHeatingPS: (v) => { const l = M.seatLevel(M.one(v, 'statusSeatHeaterPS')); if (l !== null) { live.seats.PS = l; put('seats', live.seats); } },
            }],
            ['de.bmw.body.steeringwheelcomfort.SteeringWheelClimate', { heatingState: (v) => {
                const h = M.one(v, 'heating'); if (typeof h === 'boolean') put('wheel', h);
                // a level, where the car sends one with the state (unsure which cars do): shown under the wheel
                const l = M.one(v, 'level'); if (typeof l === 'number' && l >= 0 && l < 15) put('wheelLevel', l);
            } }],
            ['de.bmw.infotainment.climate.climatemaster.ClimateMaster', {
                statusClimateSystemOn: (v) => { const on = anyOn(v, 'airConditioningOn'); if (on !== null) put('climate', on); },
                statusAirCondAC: (v) => { const on = anyOn(v, 'acButton'); if (on !== null) live.ac = on; },
            }],
            ['de.bmw.infotainment.climate.Climate2', { statusAirConditionDRStatus: (v) => {
                const b = M.one(v, 'statusBlowerSettingDR');
                if (typeof b === 'number' && b < 255) live.blower = b;
            } }],
            ['de.bmw.infrastructure.VehicleCondition', {
                // 1 to 3: parked, nobody in the car; a car may send only one of the two fields (kit/sleep.js)
                // and 5 or 12 (ignition off, drive ended) after a drive: the parking note's card (parked.js)
                VehicleCondition: (v) => { const n = Sleep.stateOf(v); if (n !== null) { live.left = n <= 3; live.cond = n; } },
                vehicleConditionNoCrc: (v) => { const n = Sleep.stateOf(v); if (n !== null) { live.left = n <= 3; live.cond = n; } },
            }],
        ];
        const POLL = { Climate: 15000, SteeringWheelClimate: 15000, ClimateMaster: 10000, Climate2: 10000, KombiIF: 15000 };
        // steering wheel heating from a favourite button (T329, wheelheat.js): its fields ride on the same two watches
        const wheel = new WheelHeat({ signals: ctx.signals, log, now });
        const wh = wheel.handlers();
        watches.forEach((w) => {
            const add = w[0] === WH.CLIMATE ? wh.climate : w[0] === WH.BODY ? wh.body : null;
            if (!add) return;
            Object.keys(add).forEach((f) => { const own = w[1][f]; w[1][f] = own ? (v) => { own(v); add[f](v); } : add[f]; });
        });
        const subs = [], t0 = now();
        watches.forEach((w) => {
            const short = w[0].split('.').pop();
            ctx.signals.watch(w[0], '1', w[1], log, POLL[short] ? { pollMs: POLL[short] } : undefined)
                .then((s) => { subs.push(s); if (w[0] === WH.CLIMATE) wheel.attach('climate', s); else if (w[0] === WH.BODY) wheel.attach('body', s); log.info('signal ' + short + (s.error ? ' error: ' + s.error : ' subscribed')); })
                .catch((e) => log.warn('signal ' + short + ': ' + (e && e.message || e)));
        });
        const carPresent = () => lastCar > 0 || subs.some((s) => s.available);
        // Demo data is On or Off, Off by default; it never turns on by itself (owner, 2026-11-26 20:20, D26)
        const usingDemo = () => UI.demoOn(val('demo'));

        /* ---------- the screen state ---------- */
        const st = { page: 'main', tab: 0, topic: 0, settings: {}, status: 'WAIT', statusColor: 'dim', demo: false, now: 0, menuA: 1, nightP: 0 };
        st.report = Report.forApp(ctx);  // Settings, Send a report (lib/report.js)
        let lastTap = now(), shown = false;
        const touch = () => { lastTap = now(); };

        /* ---------- the 12 V voltage: one read, only while Clock or Glance is shown ---------- */
        const source = new Volts.Volts();
        let link = null, linkFailed = false, voltAt = 0, reading = false;
        const wantVolts = () => shown && st.page === 'main' && (st.tab === 0 || st.tab === 1) && !live.left && !usingDemo() && !linkFailed;
        async function readVolts() {
            if (reading || !wantVolts() || now() - voltAt < VOLT_MS) return;
            reading = true; voltAt = now();
            try {
                if (!link) {
                    link = new ReadOnlyDiag(ctx.signals, log);
                    try { await link.init(); } catch (e) { linkFailed = true; log.warn('engine unit link: ' + e); return; }
                }
                const v = await source.read((unit, did) => link.read(unit, did));
                if (M.isNum(v)) put('volts', v);
            } catch (e) { log.warn('12 V read: ' + e); }
            finally { reading = false; }
        }

        /* ---------- the clock: drives, histories, saving ---------- */
        let demoDrives = null, histAt = 0, shareAt = 0;
        const demoCar = () => E.demoCar(val('demoCar'));
        // a roll in the car park was taken off the list again: no trip either
        function ended(d) {
            if (drives.list.indexOf(d) < 0) return;
            if (booking()) { book.add(d); saveBook(); }
            parked.park(d);        // the drive was kept: the parking note's card comes (if it has not yet)
        }
        setInterval(safe('clock', () => {
            const t = now();
            if (!usingDemo()) {
                const was = drives.cur;
                drives.feed(t, live.speed, live.outside, live.fuelAvg);
                const c = drives.cur;
                if (booking()) book.level(live.fuelL, t, c ? c.km : 0);
                if (c && c !== was) { book.mark(c); c.odo0 = live.odo; }
                if (c) c.odo1 = live.odo;
                if (was && !c) ended(was);
                parked.feed(t, drives.cur, live.cond);
                if (parked.dirty) save();    // the card came or went: kept at once, the head unit may switch off soon
            }
            if (t - histAt >= HIST_MS) {
                histAt = t;
                const d = usingDemo() ? M.Demo.values(t, demoCar()) : live;
                ['outside', 'volts'].forEach((k) => { hist[k].push(M.isNum(d[k]) ? d[k] : null); if (hist[k].length > HIST_N) hist[k].shift(); });
                hist.seq++;
            }
            readVolts();
            // the Electric app's charge, range and charging (a plug-in hybrid or an electric car); never there on a petrol car
            if (t - shareAt >= 10000) { shareAt = t; live.electric = E.electricShare(fs, t); if (live.electric) { seen.mark('electric'); lastCar = t; } }
        }), 250);
        setInterval(safe('save', () => { if (drives.cur || drives.list.length) dirty = true; save(); }), 60000);

        /* ---------- the parking note: the car's, or the demo's (in memory only) ---------- */
        function park() {
            if (!usingDemo()) return parked;
            if (!demoPark) demoPark = new PK.Parked({ start: 1, at: now() - 25 * 60000, km: 14.2, text: '' });
            return demoPark;
        }
        const parkShown = () => (val('parkNote') !== false ? park().shown() : null);

        /* ---------- the values the pages draw ---------- */
        function values(t) {
            if (usingDemo()) {
                const d = M.Demo.values(t, demoCar());
                if (!demoDrives) demoDrives = M.Demo.drives(t);
                d.outsideHist = hist.outside.length > 1 ? hist.outside : [d.outside + 1.5, d.outside];
                d.voltsHist = hist.volts.length > 1 ? hist.volts : [d.volts, d.volts];
                d.book = M.Demo.book(t, demoCar()); d.drives = demoDrives; d.histSeq = hist.seq;
                d.parked = parkShown();
                d.has = (k) => d[k] !== undefined && d[k] !== null;
                return d;
            }
            const v = Object.assign({}, live);
            v.outsideHist = hist.outside; v.voltsHist = hist.volts; v.histSeq = hist.seq; v.drives = drives; v.book = book;
            v.parked = parkShown();
            v.has = (k) => seen.has(k) && live[k] !== null && live[k] !== undefined;
            return v;
        }

        const go = (i) => { st.page = 'main'; st.tab = (i + P.TABS.length) % P.TABS.length; touch(); };
        const act = {
            tab: (i) => go(i),
            help: () => { st.page = 'help'; touch(); },
            settings: () => { st.page = 'settings'; touch(); },
            back: () => { st.page = 'main'; touch(); },
            topic: (i) => { st.topic = i; },
            set: (k, v) => settings.set(k, v, 'user'),
            wake: () => touch(),
            // the DEMO pill (or badge, with the menu hidden): tapped or pressed, the demo goes off at once
            demoOff: () => { settings.set('demo', 'off', 'user'); touch(); },
            // the parking note's keyboard (pages.js noteDialog): the text lives in st.noteEdit until Save
            noteOpen: () => { const p = parkShown(); if (p) { st.noteEdit = { text: p.text }; touch(); } },
            noteKey: (k) => {
                if (!st.noteEdit) return;
                if (k === 'layout') st.noteEdit.latin = !st.noteEdit.latin;
                else st.noteEdit.text = PK.press(st.noteEdit.text, k);
                touch();
            },
            noteSave: () => { if (st.noteEdit) { park().write(st.noteEdit.text); st.noteEdit = null; save(); touch(); } },
            noteCancel: () => { st.noteEdit = null; touch(); },
            noteRemove: () => { park().remove(); st.noteEdit = null; save(); touch(); },
        };
        ui.onClick('BTN_PAGE', () => go(st.tab + 1));
        ui.onClick('BTN_PREV', () => go(st.tab - 1));
        ui.onClick('BTN_SETTINGS', () => { st.page = st.page === 'settings' ? 'main' : 'settings'; touch(); });
        ctx.onTab((i) => {
            const pick = UI.menuPick(P.TABS, i);
            if (pick === 'more') touch(); else if (pick === 'help' || pick === 'settings') { st.page = pick; touch(); } else if (pick >= 0) go(pick);
        });
        /** Standby opened (a favourite button, or the tile): what "When Standby opens" says to the wheel heating. */
        function openAction() {
            const act = val('openWheel');
            if (act !== 'toggle' && act !== 'on') return;
            if (usingDemo()) return;
            // right after a start the car may not have said yet whether it has the heating: wait for it a little
            const t1 = now();
            const go = () => {
                if (!wheel.has()) { if (now() - t1 < 5000) setTimeout(go, 300); return; }
                wheel.press(act).then((r) => { st.wheelMsg = { text: r.text, ok: r.ok, t: now() }; touch(); });
            };
            go();
        }
        ui.onVisible((name, on) => { if (name === 'MAIN') { shown = on; if (on) { touch(); openAction(); } else save(); } });
        if (ui.isVisible('MAIN')) { shown = true; touch(); openAction(); }

        const keys = Object.keys(P.DEFAULTS);
        let last = 0;
        async function render() {
            const t = now(), fps = UI.frameFps(val('fps'), t);
            if (t >= last && t - last < 1000 / fps - 4) return;      // (t before last: the clock was set back)
            last = t;
            keys.forEach((k) => { st.settings[k] = val(k); });
            const d = usingDemo();
            const on = d || carPresent();
            st.demo = d; st.status = on ? 'LIVE' : 'WAIT'; st.statusColor = on ? 'ok' : 'dim'; st.now = t;
            st.hasWheel = !d && wheel.has();
            if (st.wheelMsg && t - st.wheelMsg.t > 4500) st.wheelMsg = null;
            st.menuA = M.menuAlpha(lastTap, t, st.settings.menuDelay);
            st.nightP = UI.anim('sbnight', M.isNight(String(st.settings.night), d ? null : live.carNight, UI.T.carTime(t)) ? 1 : 0, 1500);
            // draw only what changed (D36): the page's state; values that move show within REST_MS, then keep drawing
            // the seconds and the blinking colon: a frame on every new second, not up to REST_MS late
            const tick = st.page === 'main' && st.tab === 0 && st.settings.secs !== 'none' ? Math.floor(t / 1000) : 0;
            const msgA = st.wheelMsg ? UI.anim('sbwheelmsg', t - st.wheelMsg.t < 4000 ? 1 : 0, 250) : 0;
            // the open keyboard's text and the parking note: a key press or a new card shows at once
            const sig = UI.frameSig([st.page, st.tab, st.topic, st.settings, st.status, st.demo, tick, st.hasWheel, st.wheelMsg && st.wheelMsg.text, Math.round(msgA * 20),
                st.noteEdit, parkShown()]);
            if (!UI.frameDue(sig, t)) return;
            const v = values(t);
            const cv = UI.zoom(ctx.canvas(UI.RW, UI.RH));
            // where the kit runs the screen, it draws the tabs and routes their taps to ctx.onTab (F10)
            if (cv.chrome) cv.chrome.tabs = UI.menu(P.TABS, st.tab, st.page);
            P.draw(cv, v, st, (t - t0) / 1000, act);
            if (st.wheelMsg && msgA > 0.01) P.wheelNote(cv, st.wheelMsg, msgA);
            UI.frameDrawn(cv, sig, t);
            await ui.image('MAIN_GFX', cv);
        }
        ctx.loop('MAIN', 60, render);   // the most; render() paces itself (UI.frameFps)
        // a drive under way when Standby stops ends here; ended() also brings the parking note's card for it
        process.on('exit', () => { const c = drives.cur; drives.finish(); if (c) ended(c); dirty = true; save(); });
        log.info('Standby started' + (seen.list().length ? ', this car reports: ' + seen.list().join(' ') : ''));
    },
});
