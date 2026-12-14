// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Road Conditions: the car's wiring. What the car broadcasts goes once a second into the tracker (model.js), the pages
 * (pages.js) draw it. No request to any control unit, nothing written to the car, no drive data saved.
 *
 * Signals (all read only, each optional):
 *   EnvironmentalInformation.ExteriorTemperature            outside
 *   Vehicle2.statusCarSpeed2                                speed: the side wind estimate counts from 80 km/h
 *   SteeringAngle.ActualSteeringAngleDriver                 the steering corrections (lib/bus.js)
 *   CDS2.statusLateralAccelerationMassCenter                sideways: curves left out, and the estimate without steering
 *   Vehicle.statusDayNightChangeOver                        day or night
 *   KombiIF.statusShowTimeDate                              the cluster's clock, for the car's time zone (lib/cartime.js)
 *
 * The app starts with the car (app.json autostart), so the last 30 minutes are there when it is opened.
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */
const mgu = require('./kit/mgu');
const UI = require('./garage_ui');
const Bus = require('./garage_bus');
const Report = require('./garage_report');
const M = require('./model');
const P = require('./pages');

const SAMPLE_MS = 1000;
const SPEED_OLD = 5000;        // a speed not sent again for this long is not known, unless the car stood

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
        const val = (k) => {
            const v = settings.get(k);
            return v !== undefined && v !== null ? v : P.DEFAULTS[k];
        };
        const now = () => Date.now();
        UI.T.source(() => val('timeZone'));   // times shown in the car's zone (Display card, Time zone)

        /* ---------- live values ---------- */
        const live = { outside: null, speed: null, speedAt: 0, night: null };
        let heard = false;
        const bus = Bus.start(ctx, log, ['steer', 'gLat']);
        bus.onChange(() => { heard = true; });
        const speed = (t) => (live.speed !== null && (live.speed < 1 || t - live.speedAt <= SPEED_OLD) ? live.speed : null);

        const watches = [
            ['de.bmw.infrastructure.EnvironmentalInformation', { ExteriorTemperature: (v) => {
                const r = v && v.temperatureExterior;
                live.outside = typeof r === 'number' && r >= 0 && r < 255 ? r * 0.5 - 40 : null;
                if (live.outside !== null) heard = true;
            } }],
            ['de.bmw.infotainment.vehicle.Vehicle2', { statusCarSpeed2: (v) => {
                const k = v && v.speedVehicleCentreOfGravity;
                live.speed = typeof k !== 'number' || k * 0.015625 > 400 ? null : k * 0.015625;
                live.speedAt = now();
                if (live.speed !== null) heard = true;
            } }],
            ['de.bmw.infotainment.vehicle.Vehicle', { statusDayNightChangeOver: (v) => { const n = M.nightOf(v); if (n !== null) { live.night = n; heard = true; } } }],
            ['de.bmw.infotainment.KombiIF', { statusShowTimeDate: (v) => UI.T.cluster(v) }],
        ];
        watches.forEach((w) => {
            const short = w[0].split('.').pop();
            ctx.signals.watch(w[0], '1', w[1], log, short === 'KombiIF' ? { pollMs: 15000 } : undefined)
                .then((s) => log.info('signal ' + short + (s.error ? ' error: ' + s.error : ' subscribed')))
                .catch((e) => log.warn('signal ' + short + ': ' + (e && e.message || e)));
        });

        /* ---------- the last 30 minutes, in memory, also while the app is not shown ---------- */
        const tracker = new M.Tracker();
        setInterval(safe('sample', () => {
            const t = now();
            tracker.sample(t, { outside: live.outside, speed: speed(t), steer: bus.get('steer'), lat: bus.get('gLat') });
        }), SAMPLE_MS);

        // Demo data is On or Off, Off by default; it never turns on by itself (D26)
        const usingDemo = () => UI.demoOn(val('demo'));
        function values(t) {
            const v = usingDemo() ? M.Demo.values(t)
                : { outside: live.outside, speed: speed(t), night: live.night, temps: tracker.temps, points: tracker.points };
            v.has = (k) => v[k] !== undefined && v[k] !== null;
            return v;
        }

        /* ---------- the screen ---------- */
        const t0 = now();
        const st = { page: 'main', tab: 0, topic: 0, settings: {}, status: 'WAIT', statusColor: 'dim', demo: false, now: 0 };
        st.report = Report.forApp(ctx);  // Settings, Send a report (lib/report.js)
        const go = (i) => { st.page = 'main'; st.tab = (i + P.TABS.length) % P.TABS.length; };
        const act = {
            tab: (i) => go(i),
            help: () => { st.page = 'help'; },
            settings: () => { st.page = 'settings'; },
            back: () => { st.page = 'main'; },
            topic: (i) => { st.topic = i; },
            set: (k, v) => settings.set(k, v, 'user'),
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
            const d = usingDemo(), on = d || heard;
            st.demo = d; st.status = on ? 'LIVE' : 'WAIT'; st.statusColor = on ? 'ok' : 'dim'; st.now = t;
            // draw only what changed (D36)
            const sig = UI.frameSig([st.page, st.tab, st.topic, st.settings, st.status, st.demo]);
            if (!UI.frameDue(sig, t)) return;
            const cv = UI.zoom(ctx.canvas(UI.RW, UI.RH));
            // where the kit runs the screen, it draws the tabs and routes their taps to ctx.onTab (F10)
            if (cv.chrome) cv.chrome.tabs = UI.menu(P.TABS, st.tab, st.page);
            P.draw(cv, values(t), st, (t - t0) / 1000, act);
            UI.frameDrawn(cv, sig, t);
            await ui.image('MAIN_GFX', cv);
        }
        ctx.loop('MAIN', 60, render);   // the most; render() paces itself (UI.frameFps)
        log.info('Road Conditions started');
    },
});
