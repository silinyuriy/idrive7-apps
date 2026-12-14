// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * HUD: the app's wiring. The car's driving signals (kit car.js: revs, gear, temperatures) make the HUD frame; the
 * pages (pages.js) show it as the driver will see it and glass.js puts it on the head-up display through
 * cluster-render, which steps it aside for calls, messages and the steering wheel's lists. The next turn and the map
 * are the next parts (T42). Reads only, writes nothing to the car.
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */
const mgu = require('./kit/mgu');
const fs = require('fs');
const path = require('path');
const Car = require('./kit/car');
const { ReadOnlyDiag } = require('./kit/readonly-diag');
const E = require('./garage_engine');
const UI = require('./garage_ui');
const Report = require('./garage_report');
const P = require('./pages');
const D = require('./demo');
const H = require('./hud-draw');
const { Glass, roomOf } = require('./glass');
const { DriveGate } = require('./drive');
const { Call, IFACE: CALL_IFACE } = require('./call');
const Nav = require('./nav');
const Limiter = require('./limiter');
const Cold = require('./cold');
const { ShownSpeed } = require('./shownspeed');
const { CarSign } = require('./carsign');
const { Limit } = require('./limit');
const HudMap = require('./hudmap');
const { MapGet } = require('./mapget');
const { Panel } = require('./panel');
const { Guard } = require('./guard');
const UNITS = (function () { try { return require('./garage_units'); } catch (e) { return require('../../lib/units'); } })();
const Bus = (function () { try { return require('./garage_bus'); } catch (e) { return require('../../lib/bus'); } })();
const { DriveMode, modeClass } = (function () { try { return require('./garage_drivemode'); } catch (e) { return require('../../lib/drivemode'); } })();
const { GearOil } = (function () { try { return require('./garage_gearoil'); } catch (e) { return require('../../lib/gearoil'); } })();

mgu.run({
    async start(ctx) {
        const { ui, settings, log } = ctx;
        UI.attach(ctx);
        const val = (k) => { const v = settings.get(k); return v !== undefined && v !== null ? v : P.DEFAULTS[k]; };
        const now = () => Date.now(), t0 = now();
        const car = new Car(ctx, ['rpm', 'speed', 'temps', 'gear', 'clusterGear', 'accel', 'torque']);
        const usingDemo = () => UI.demoOn(val('demo'));
        // the timers below, guarded (F286): an error in one would end the app, and a crash wipes its data folder
        const guard = new Guard(log);
        // the speed as the dashboard shows it (setting Speed): a car without the signal keeps the true speed
        const dash = new ShownSpeed();
        // the car's own speed limit and cruise speed: logged only, until a drive shows what they mean (I405)
        const sign = new CarSign(log);
        ctx.signals.watch('de.bmw.infotainment.displaydataserver.DisplayDataServer', '1', {
            functionalLibraryData: (v) => { sign.feed('display', v); if (car.carPresent()) dash.feed(v, car.data().speed, now()); },
        }, log).catch((e) => log.warn('dashboard speed: ' + (e && e.message || e)));
        ctx.signals.watch('de.bmw.dass.TrafficSignRecognition', '1', {
            presentClassLimitSpeed: (v) => sign.feed('presentClassLimitSpeed', v),
            nextClassLimitSpeed: (v) => sign.feed('nextClassLimitSpeed', v),
            recognitionNoPassing: (v) => sign.feed('recognitionNoPassing', v),
        }, log).catch((e) => log.warn('sign recognition: ' + (e && e.message || e)));

        /* ---------- the speed limit sign (limit.js, T303): off until Speed limit is on; no cameras ---------- */
        // the navigation's own position: only kept while the setting is on, in memory, never logged or reported
        // the region's map, fetched once over the Store's uplink when the car is where no map in the car reaches (mapget.js)
        const mapget = new MapGet({ dataDir: ctx.dataDir, log });
        const limit = new Limit({ dirs: [path.join(__dirname, 'maps'), path.join(ctx.dataDir, 'maps')], log,
            onMissing: (lat, lon) => { mapget.need(lat, lon).then((f) => { if (f) limit.rescan(); }).catch((e) => guard.fail('speed limit map', e)); } });
        const mapLine = () => {
            const m = limit.map(), g = mapget.view();
            if (g.step === 'download') return [g.text + (g.pct !== null ? ', ' + g.pct + ' %' : ''), 'info'];
            if (m) return ['Speed limits: map of ' + (m.region || m.country) + ', ' + m.built + '. ' + m.attribution, 'info'];
            if (g.step === 'offline' || g.step === 'error') return [g.text, 'warn'];
            if (g.text) return [g.text, 'info'];
            return ['Speed limits: the map of your region is fetched once when you drive there with the internet on.', 'info'];
        };
        const limitOn = () => val('speedLimit') === true && val('hudOn') !== 'off' && !usingDemo();
        // the Map layout (hudmap.js, owner 2026-12-10) reads the same pack and the same position, only while it is chosen
        const mapOn = () => val('hudLayout') === 'map' && val('hudOn') !== 'off' && !usingDemo();
        const heading = new HudMap.Heading();
        let mapShown = { t: 0, v: null };
        ctx.signals.watch('de.bmw.infotainment.navigation.positioning.Positioning', 'Main_Instance', {
            currentLocation: (v) => {
                if (!(limitOn() || mapOn()) || !v || v.coordinatesValid === false) return;
                const kmh = car.carPresent() ? car.data().speed : null;
                // a position that jumps is left out of the sign and the map alike (I380)
                if (!limit.fix(v.latitude, v.longitude, v.heading, kmh)) return;
                if (mapOn()) heading.feed({ lat: v.latitude, lon: v.longitude, heading: v.heading }, kmh);
            },
        }, log).then((s) => log.info('signal Positioning ' + (s.error ? 'error: ' + s.error : 'subscribed')));
        let limitWas = false;
        setInterval(guard.wrap('speed limit', () => {
            const on = limitOn() || mapOn();
            if (!on) { if (limitWas) { limit.reset(); mapShown = { t: 0, v: null }; } limitWas = false; return; }
            limitWas = true;
            if (car.carPresent()) limit.step(car.data().speed);
        }), 500);

        /* ---------- the engine, found once (read only), for the rev scale: never a setting (owner 2026-12-02) ---------- */
        const engineStore = E.fileStore(fs, path.join(ctx.dataDir, 'engine.json'));
        let detector = null, finding = false, shown = false;
        // the real rev limit learned from driving (Redline's limiter.js) wins over the engine's figure
        const lim = new Limiter({ dataDir: ctx.dataDir, log });
        const rev = () => {
            const r = E.revScale(detector ? detector.profile() : E.profile(engineStore.get())), l = lim.value();
            return l ? { redline: l, max: Math.ceil((l + 1000) / 1000) * 1000, shift: l - 300 } : r;
        };
        // as Redline feeds it: plateaus from 1000 under the engine's red line to 1500 over it, only with the oil warm
        car.onSample((d, tMs) => {
            if (usingDemo()) return;
            const pr = E.revScale(detector ? detector.profile() : E.profile(engineStore.get())).redline;
            try { lim.feed(tMs, { rpm: d.rpm, gear: d.gear, speed: d.speed, warm: typeof d.oil === 'number' && d.oil >= 70 }, pr - 1000, pr + 1500); } catch (e) { /* learning only */ }
        });
        /* ---------- the next turn: BMW's guidance service, for BMW navigation, CarPlay and Android Auto (Redline's nav.js) ---------- */
        // the car's clock, for the arrival time on the turn card: only once it is known (the cluster's own clock, a zone
        // the driver picked, or the kit's zone from the cluster), never the Central Europe guess
        UI.T.source(() => settings.get('timeZone'));
        UI.T.watchCluster(ctx.signals, log);
        const carClockS = () => {
            if (UI.T.zone() === 'auto' && UI.T.clusterOffset() === null && !/^CAR/.test(String(process.env.TZ || ''))) return null;
            const d = UI.T.carNow();
            return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
        };
        const nav = new Nav.Nav(ctx, log, { wanted: () => val('navTurn') !== false && val('hudOn') !== 'off', mode: 'route', clock: carClockS });
        try { nav.start(); } catch (e) { log.warn('nav: ' + e); }
        async function findEngine() {
            if (finding || !shown || usingDemo() || !car.carPresent() || (detector && detector.known())) return;
            finding = true;
            try {
                if (!detector) { const link = new ReadOnlyDiag(ctx.signals, log); await link.init(); detector = new E.Detector(link, engineStore, log); }
                await detector.run();
            } catch (e) { log.warn('engine: ' + (e && e.message ? e.message : e)); }
            finally { finding = false; }
        }
        setInterval(guard.wrap('engine', findEngine), 5000);
        ui.onVisible((name, on) => { if (name === 'MAIN') shown = on; });
        if (ui.isVisible('MAIN')) shown = true;

        /** The Map layout's roads, made at most 4 times a second (the position comes about once a second). */
        function mapNow(t) {
            if (t - mapShown.t < 250) return mapShown.v;
            const m = limit.mapNow(), h = heading.h;
            let v;
            if (!m) v = { roads: [], why: limit.pos ? 'No map of this region in the car yet' : 'Waiting for the position' };
            else if (h === null) v = { roads: [], why: 'Drive a few metres to know the way' };
            else v = HudMap.view(m.pack, m.pos, h, m.way);
            mapShown = { t: t, v: v };
            return v;
        }
        /** The frame the HUD shows now, with the yellow shift band where the setting and a warm engine give one (I451). */
        function frame(t) {
            const f = frameOf(t);
            f.band = H.bandOf(f, val('shiftBand'));
            return f;
        }
        /** The car's values, or the demo drive. */
        function frameOf(t) {
            const r = rev();
            const demo = D.frameAt(t - t0, usingDemo() ? E.revScale(E.demoCar(val('demoCar'))) : r);
            // no car and no demo: one still example (the page rests, D36); the demo drives it
            if (!usingDemo() && !car.carPresent()) return Object.assign(D.frameAt(3600, r), { example: true });
            if (usingDemo()) return demo;
            const d = car.data();
            // cold oil: the red zone and the cues start at the warm-up model's safe limit (D34, same as Datalog's Warm-up)
            const p = detector ? detector.profile() : E.profile(engineStore.get());
            const g = Cold.guard(r, { oil: d.oil, coolant: d.coolant }, p && p.engine === false ? 'electric' : p && p.diesel ? 'diesel' : 'petrol');
            const redline = g.redline, shift = g.shift;
            const n = (x) => (typeof x === 'number' && isFinite(x) ? x : null);
            const kmh = n(val('speedAs') === 'dash' ? dash.of(d.speed, t) : d.speed);
            const temp = (label, x) => ({ label: label, value: n(x) == null ? null : String(Math.round(x)), unit: '°C', tone: n(x) != null && x < 60 ? 'cold' : null });
            return {
                gear: d.stage && d.stage !== 'D' ? d.stage : d.gear > 0 ? d.gear : d.gear === -1 ? 'R' : d.gear === 0 ? 'N' : null,
                gearGuessed: !!d.gearGuessed,
                rpm: n(d.rpm), speed: kmh, shift: shift, redline: redline, max: r.max, cold: g.cold, peak: null, blink: Math.floor((t - t0) / 100) % 2 === 0,
                cue: { from: shift - 1500, at: shift, shift: n(d.rpm) != null && d.rpm >= shift, limiter: n(d.rpm) != null && d.rpm >= redline },
                readouts: [temp('Oil', d.oil), temp('Water', d.coolant), { label: 'Speed', value: kmh == null ? null : String(Math.round(kmh)), unit: 'km/h' }],
                lap: { name: 'Lap', time: null, delta: null }, turn: nav.view() || { dir: null, dist: null, road: null },
                // the sign against the true speed: the margin is the driver's, the dashboard's lead is not added to it
                limit: limitOn() ? limit.view(n(d.speed), Number(val('limitOver')) || 10) : null,
                map: mapOn() ? mapNow(t) : null,
            };
        }

        /* ---------- the glass: 30 times a second whether the app's screen shows or not ---------- */
        const glass = new Glass(log);
        // the car's own state (F193): no picture goes up while it starts or ends, and it comes down at switch-off, so the
        // renderer never counts a display drop against the HUD; a car that never says its state is not held back
        const gate = new DriveGate();
        ctx.signals.watch('de.bmw.infrastructure.VehicleCondition', '1', {
            VehicleCondition: (v) => gate.feed(v), vehicleConditionNoCrc: (v) => gate.feed(v),
        }, log).catch((e) => log.warn('vehicle state: ' + (e && e.message || e)));
        // a call ringing (F201): BMW's call card on the HUD can outlast the renderer's wait for pop-ups
        const call = new Call(log);
        ctx.signals.watch(CALL_IFACE, '1', { aggregatedCallState: (v) => call.feed(v) }, log)
            .catch((e) => log.warn('call state: ' + (e && e.message || e)));
        setInterval(guard.wrap('glass', () => {
            const t = now(), live = car.carPresent() && !usingDemo();
            // stopped after repeated errors (F286): off until the driver turns Show on the HUD off and on
            if (val('hudOn') === 'off') guard.reset();
            if (guard.tripped()) { if (glass.mode !== 'off') glass.show('off'); return; }
            const wanted = val('hudOn') === 'test' ? 'test' : val('hudOn') === 'on' && (live || usingDemo()) ? 'on' : 'off';
            const mode = gate.step(wanted !== 'off') ? wanted : 'off';
            // nothing on the HUD: no frame made at all (D36)
            if (mode === 'off') { if (glass.mode !== 'off') glass.show('off'); return; }
            if (mode === 'on' && call.away()) { glass.show('away'); return; }
            // while a route runs and its turn can be read, the Turn layout (setting: the next turn while a route runs)
            const nv = val('navTurn') !== false && live ? nav.view() : null;
            // the glass shows the shared Units choice (T52) like the screen
            // the Map only while a route runs where the driver wants it so (I458): Minimal otherwise
            const layout = HudMap.glassLayout(val('hudLayout'), { turn: !!nv, route: !live || nav.active(), mapWhen: val('mapWhen') });
            const f = Object.assign(P.shown(frame(t), val('units')), { layout: layout });
            glass.show(mode, { size: val('hudSize'), x: val('hudX'), y: val('hudY'), keep: val('navTurn') !== false }, f);
        }, true), 33);

        // the demo ends by itself when the car drives (F209): the windscreen then shows the car's own values again
        const moving = D.moveWatch();
        setInterval(guard.wrap('demo', () => {
            if (!usingDemo() || !car.carPresent()) { moving.step(null, now()); return; }
            if (moving.step(car.data().speed, now())) { log.info('demo: off, the car drives'); settings.set('demo', 'off', 'user'); }
        }), 500);
        // the Test pattern too (I370): its frames cover the whole HUD, so once the car drives the HUD goes to On, the
        // driver's own picture in the place just set; same rule as the demo, over 5 km/h for 2 s
        const testMoving = D.moveWatch();
        setInterval(guard.wrap('test', () => {
            if (val('hudOn') !== 'test' || !car.carPresent()) { testMoving.step(null, now()); return; }
            if (testMoving.step(car.data().speed, now())) { log.info('hud: Test ended, the car drives'); settings.set('hudOn', 'on', 'user'); }
        }), 500);

        /* ---------- our picture on the instrument cluster (panel.js, I96 and I276, D71): off until the driver turns it on ---------- */
        // the drive mode (theme only in Sport), the outside temperature and the tyres, listened to only
        const driveMode = new DriveMode(), outer = { outside: null, gearbox: null, tyres: { p: null, target: null, t: null } };
        // the gearbox oil for the cluster's tiles: the car's broadcast only (lib/gearoil.js); a car that never fills it
        // shows no gearbox tile (the gearbox unit is not asked from here: the cluster is a glance, not Datalog)
        const gearOil = new GearOil();
        ctx.signals.watch('de.bmw.infrastructure.analytics.BasicDataSet', '1', {
            basicDataSet: (v) => { gearOil.broadcast(v && v.valueTemperatureTransmissionOil, (car.data() || {}).oil); outer.gearbox = gearOil.sure(Date.now()); },
        }, log).catch((e) => log.warn('gearbox oil: ' + (e && e.message || e)));
        ctx.signals.watch('de.bmw.infotainment.drivingexcitement.FES', '1', {
            statusFESVehicleDynamicSwitchHMI: (x) => { const raw = x && x.actualValueModeDrivingExperience; if (raw !== undefined && raw !== null && raw !== '') driveMode.fromCar(raw, modeClass(raw) !== null); },
        }, log).catch((e) => log.warn('drive mode: ' + (e && e.message || e)));
        ctx.signals.watch('de.bmw.infrastructure.EnvironmentalInformation', '1', {
            ExteriorTemperature: (v) => { const raw = v && v.temperatureExterior; if (typeof raw === 'number' && raw !== 255) outer.outside = raw * 0.5 - 40; },
        }, log).catch((e) => log.warn('outside temperature: ' + (e && e.message || e)));
        ctx.signals.watch('de.bmw.infotainment.vehicle.TPMS', '1', {
            statusTyrePressure: (v) => { outer.tyres.p = { FL: Bus.tyreBar(v.actualValuePressureTyreFLH), FR: Bus.tyreBar(v.actualValuePressureTyreFRH), RL: Bus.tyreBar(v.actualValuePressureTyreRLH), RR: Bus.tyreBar(v.actualValuePressureTyreRRH) }; },
            statusTyreTemperature: (v) => { outer.tyres.t = { FL: Bus.tyreTemp(v.actualValueTemperatureTyreFLH), FR: Bus.tyreTemp(v.actualValueTemperatureTyreFRH), RL: Bus.tyreTemp(v.actualValueTemperatureTyreRLH), RR: Bus.tyreTemp(v.actualValueTemperatureTyreRRH) }; },
            statusTargetTyrePressure: (v) => { outer.tyres.target = { FL: Bus.tyreBar(v.targetPressureTyreFLH), FR: Bus.tyreBar(v.targetPressureTyreFRH), RL: Bus.tyreBar(v.targetPressureTyreRLH), RR: Bus.tyreBar(v.targetPressureTyreRRH) }; },
        }, log, { pollMs: 10000 }).catch((e) => log.warn('tyres: ' + (e && e.message || e)));
        const panel = new Panel(log);
        /** What the cluster shows now (panel-draw.js), from the car's values only: an unknown value is left out. */
        function panelFrame(t) {
            const f = frame(t), d = car.data() || {}, n = (x) => (typeof x === 'number' && isFinite(x) ? x : null), U = UNITS.of(val('units'));
            const mode = driveMode.now(), cls = modeClass(mode), tyresIn = (q) => ({ FL: U.press(q.FL), FR: U.press(q.FR), RL: U.press(q.RL), RR: U.press(q.RR) });
            const tiles = [
                { label: 'Oil', value: U.temp(n(d.oil)), unit: U.tempU, kind: 'arc', k: n(d.oil) === null ? null : (d.oil - 20) / 110, warn: n(d.oil) !== null && d.oil >= 130 },
                { label: 'Coolant', value: U.temp(n(d.coolant)), unit: U.tempU, kind: 'arc', k: n(d.coolant) === null ? null : (d.coolant - 20) / 100, warn: n(d.coolant) !== null && d.coolant >= 115 },
                { label: 'Gearbox', value: U.temp(n(outer.gearbox)), unit: U.tempU, kind: 'arc', k: n(outer.gearbox) === null ? null : (outer.gearbox - 20) / 110, warn: n(outer.gearbox) !== null && outer.gearbox >= 125 },
                { label: 'Torque', value: U.torque(n(d.torque)), unit: U.torqueU, kind: 'bar', k: n(d.torque) === null ? null : d.torque / 600 },
                { label: 'Side g', value: n(d.gLat) === null ? null : Math.abs(d.gLat), decimals: 2, unit: 'g', kind: 'bar', k: n(d.gLat) === null ? null : Math.abs(d.gLat) / 1.2 },
                { label: 'Accel g', value: n(d.gLong), decimals: 2, unit: 'g', kind: 'bar', k: n(d.gLong) === null ? null : Math.abs(d.gLong) / 1.2 },
                { label: 'Outside', value: U.temp(outer.outside), unit: U.tempU, kind: 'num' },
            ];
            return {
                look: val('clusterLook') === 'tiles' ? 'tiles' : 'theme',
                speed: n(f.speed) === null ? null : U.speed(f.speed), speedUnit: U.speedU, limit: f.limit && n(f.limit.limit) !== null && f.limit.limit !== 255 ? { value: Math.round(U.speed(f.limit.limit) / 5) * 5 } : null,
                rpm: f.rpm, max: f.max, redline: f.cold ? f.cold.redline : f.redline, cold: f.cold ? { rpm: f.cold.rpm } : null,
                oil: U.temp(n(d.oil)), coolant: U.temp(n(d.coolant)), outside: U.temp(outer.outside), tempUnit: U.tempU,
                mode: cls === 'sport' ? 'Sport' : cls === 'eco' ? 'Eco Pro' : cls === 'comfort' ? 'Comfort' : null,
                tiles: tiles, tyres: outer.tyres.p ? { p: tyresIn(outer.tyres.p), target: outer.tyres.target ? tyresIn(outer.tyres.target) : null, unit: U.pressU, lowBy: U.press(0.2),
                    // the tyres' temperatures in turn with the pressures, 4 s each, where the car sends them
                    temps: outer.tyres.t && Math.floor(t / 4000) % 2 === 1 ? { FL: U.temp(outer.tyres.t.FL), FR: U.temp(outer.tyres.t.FR), RL: U.temp(outer.tyres.t.RL), RR: U.temp(outer.tyres.t.RR), unit: U.tempU } : null } : null,
            };
        }
        const panelOn = () => {
            const look = val('clusterLook');
            if (look !== 'theme' && look !== 'tiles') return false;
            if (!car.carPresent() || usingDemo()) return false;
            // the theme only in Sport unless the driver wants it always (Comfort and Eco Pro give BMW's back)
            return val('clusterWhen') === 'always' || modeClass(driveMode.now()) === 'sport';
        };
        setInterval(guard.wrap('cluster', () => {
            const on = !guard.tripped() && panelOn();
            panel.show(on, on ? panelFrame(now()) : null);
        }, true), 1000 / 15);

        const st = { page: 'main', tab: 0, topic: 0, settings: {}, status: 'WAIT', statusColor: 'dim', demo: false };
        st.report = Report.forApp(ctx);
        const go = (i) => { st.page = 'main'; st.tab = (i + P.TABS.length) % P.TABS.length; };
        const LIM = { hudSize: [60, 140], hudX: [-200, 200], hudY: [-160, 160] };
        const act = {
            tab: (i) => go(i), help: () => { st.page = 'help'; }, settings: () => { st.page = 'settings'; }, back: () => { st.page = 'main'; },
            topic: (i) => { st.topic = i; }, set: (k, v) => settings.set(k, v, 'user'),
            nudge: (k, d) => {
                // no further than this car's HUD goes: a press always moves the picture
                const q = k === 'hudSize' ? 0 : roomOf({ size: val('hudSize') }, glass.scene)[k === 'hudX' ? 'x' : 'y'], l = k === 'hudSize' ? LIM[k] : [Math.max(LIM[k][0], -q), Math.min(LIM[k][1], q)];
                const v = Math.max(l[0], Math.min(l[1], Number(val(k)) || 0)) + d;
                settings.set(k, Math.max(l[0], Math.min(l[1], v)), 'user');
            },
            recentre: () => { settings.set('hudX', 0, 'user'); settings.set('hudY', 0, 'user'); settings.set('hudSize', 100, 'user'); },
            demoOff: () => settings.set('demo', 'off', 'user'),
        };
        ui.onClick('BTN_PAGE', () => go(st.tab + 1));
        ui.onClick('BTN_PREV', () => go(st.tab - 1));
        ui.onClick('BTN_SETTINGS', () => { st.page = st.page === 'settings' ? 'main' : 'settings'; });
        ctx.onTab((i) => {
            const pick = UI.menuPick(P.TABS, i);
            if (pick === 'help' || pick === 'settings') st.page = pick; else if (pick >= 0) go(pick);
        });

        const keys = Object.keys(P.DEFAULTS);
        let last = 0;
        async function render() {
            const t = now(), fps = UI.frameFps(val('fps'), t);
            if (t >= last && t - last < 1000 / fps - 4) return;      // (t before last: the clock was set back)
            last = t;
            keys.forEach((k) => { st.settings[k] = val(k); });
            const d = usingDemo(), on = d || car.carPresent();
            st.demo = d; st.status = on ? 'LIVE' : 'WAIT'; st.statusColor = on ? 'ok' : 'dim'; st.glass = guard.tripped() ? 'held: errors' : gate.holds() ? 'held: ' + gate.holds() : glass.mode === 'away' ? 'held: call' : glass.says(); st.panel = panel.says(); st.navMute = !d && val('hudOn') !== 'off' && val('navTurn') !== false && nav.mute(); st.scene = glass.scene; st.mapLine = val('speedLimit') === true || val('hudLayout') === 'map' ? mapLine() : null;
            if (!st.tileFrame) st.tileFrame = D.frameAt(3600);
            // draw only what changed (D36): the page's state; the moving preview keeps drawing while it moves
            // rpm and speed in the signature: a new value draws on the next frame, not after the 200 ms rest (owner 2026-12-05)
            const cd = car.data() || {};
            const sig = UI.frameSig([st.page, st.tab, st.topic, st.settings, st.status, st.demo, st.glass, st.panel, st.navMute, st.scene, st.mapLine, cd.rpm, cd.speed, cd.gear]);
            if (!UI.frameDue(sig, t)) return;
            const cv = UI.zoom(ctx.canvas(UI.RW, UI.RH));
            if (cv.chrome) cv.chrome.tabs = UI.menu(P.TABS, st.tab, st.page);
            P.draw(cv, frame(t), st, (t - t0) / 1000, act);
            UI.frameDrawn(cv, sig, t);
            await ui.image('MAIN_GFX', cv);
        }
        ctx.loop('MAIN', 60, render);   // the most; render() paces itself (UI.frameFps)
        log.info('HUD started');
    },
});
