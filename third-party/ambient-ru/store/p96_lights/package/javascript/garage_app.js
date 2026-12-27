// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Lights: the car's wiring. The ambient light (lights.js, over the body controller's LIN buses), the light sequences
 * and the high beam flashes (lamps.js and strobe.js, the body controller's own light functions) come from
 * idrive7-apps' Ambient config (MIT; the sequences from Paget96's Exterior Lights, PR #254).
 *
 * The gate (allowed): nothing is sent until Settings, Light control is Armed. Sequences and flashes also need the
 * car to stand still (kit parked.js: the speed, a car that never sent one does not count as standing). The car
 * locked and left: nothing at all. Before anything is armed no request goes to the car, not even a read.
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */
const path = require('path');
const Sleep = require('./kit/sleep');
const mgu = require('./kit/mgu');
const UI = require('./garage_ui');
const Report = require('./garage_report');
const P = require('./pages');
const { replyTo } = require('./kit/diag');
const PR = require('./presets');
const PF = require('./profiles');
// (named CARV: start() has its own CV, the coding read, which hid this one from the flow show)
const CARV = require('./carview');
const CH = require('./charge');
const { Search } = require('./search');
const CO = require('./comfort');
const DR = require('./door');
const STILL = require('./still');
const { turns, allInTurn } = require('./turns');
// every link to the car in this app in one turn, the library's paint read too (F192)
try { allInTurn(require('./kit/diag').Diag); } catch (e) { /* no kit here (previews): nothing is sent */ }
const AMB = (function () { try { return require('./garage_ambient'); } catch (e) { return require('../../lib/ambient'); } })();
const DM = (function () { try { return require('./garage_drivemode'); } catch (e) { return require('../../lib/drivemode'); } })();
const E = (function () { try { return require('./garage_engine'); } catch (e) { return require('../../lib/engine'); } })();
const { Silent } = require('./silent');
const SL = require('./slots');
const LK = require('./looks');
const G30 = require('./g30');
const Lin = require('./lin');
const { Parking, checkOpen } = require('./g30_park');


const app = {
    // MGU may autostart without creating any RHMI screens. In that case
    // the kit only invokes background(). Never duplicate the screen path
    // or start colours for a configuration / installation event.
    async background(bg) {
        if (!bg.app || bg.app.rhmiApplication || String(bg.app.startReason) !== 'AUTOSTART') return;
        const val = k => bg.settings.get(k), kept = val('ambientKept');
        if (val('demo') === 'on' || val('bmwOnly') === true || !kept || !kept.sent ||
            !kept.scene || !kept.scene.g30 || kept.scene.own || kept.scene.kind !== 'solid' ||
            !kept.scene.upper || !kept.scene.lower || Object.keys(kept.regions || {}).length) return;
        return app.start(bg, true);
    },
    async start(ctx, headless) {
        const { ui, settings, log } = ctx;
        // a timer that throws is logged, once per message, and keeps running: uncaught, the kit ends the app (F229)
        const warned = {};
        const safe = (name, fn) => () => {
            const bad = (e) => { const t = name + ': ' + (e && e.message ? e.message : e); if (warned[name] !== t) { warned[name] = t; log.warn(t); } };
            try { const r = fn(); if (r && typeof r.catch === 'function') r.catch(bad); } catch (e) { bad(e); }
        };
        let paused = false;
        const CV = { read: null, codes: null, page: 0, saved: null, list: [] };
        const val = (k) => { const v = settings.get(k); return v !== undefined && v !== null ? v : P.DEFAULTS[k]; };
        const now = () => Date.now();
        const t0 = now();
        const usingDemo = () => val('demo') === 'on';
        // no arming (owner 2026-12-02 01:52): everything goes to the car at once, only the demo stays on the drawing
        const armed = () => !paused && !usingDemo();

        /* ---------- the car: speed, locked and left ---------- */
        let left = !!headless, ignition = null, shown = false, vstate = null;      // ignition: null until the car says it
        let speedAt = null, speedWatch = null, speedAsked = -Infinity, doorsClosed = false, doorWatch = null, lights = null;
        const still = STILL.gate(now);       // the speed, with its age: an old 0 is no standing still (F342)
        // The lock edge can precede status 8/10. Use a recent, valid
        // Vehicle2 reading from a live provider only for that decision.
        const drivingAtLock = () => {
            const age = speedAt === null ? -1 : now() - speedAt;
            return age >= 0 && age <= 3000 && speedWatch && speedWatch.available === true &&
                still.moving() === true;
        };
        // Refresh on wake/selection even if the speed did not change.
        const requestSpeed = () => {
            const t = now();
            if ((left && !finishing()) || !armed() || !speedWatch || !speedWatch.available || !speedWatch.refresh ||
                (t >= speedAsked && t - speedAsked < 1000)) return;
            speedAsked = t;
            speedWatch.refresh();
        };
        const park = new Parking(now, Sleep.GRACE_MS);
        if (!headless) UI.attach(ctx, () => left || park.sealed);
        let restorePending = false, checkAfterStop = null, readingDoor = false;
        // Belongs to the live selection only. No timer owns a captured RGB
        // value or can outlive Stop, BMW mode, locking, or a new selection.
        let entryRetry = null;
        // An actual unlock while parked can advance dark preparation once.
        // Never treat a generic white reading as evidence of arrival.
        let quickUnlock = null, atRest = false, firstPanel = true;
        let doorsKnown = false, arrivalScene = null, speedSeen = false;
        function waitForEntry(scene, released) {
            if (left || park.sealed || scene !== V.scene || !savedG30()) return;
            const prior = entryRetry && entryRetry.scene === scene ? entryRetry : null;
            const attempt = prior ? prior.attempt + 1 : 0;
            const recovered = !!(released || (prior && prior.recovered));
            const wait = [250, 500, 1000, 2000, 4000, 6000][attempt] || 10000;
            const at = now();
            entryRetry = {scene, attempt, at, due: at + wait, recovered, confirm:true, probes:prior && prior.probes};
            restorePending = true;
        }
        // A saved look can precede the BDC provider. Back off outside the
        // shared diagnostic turn. Never hold a second copy of the colours.
        // Cap the pause, not the number of attempts. Only an interrupted
        // read-only start reaches this queue. The 250 ms restore loop owns
        // the one pending scene, including cancellation and all gate checks.
        const wakePauses = [500, 1500, 3000, 6000, 10000];
        const nextProbe = n => Math.min(n + 1, wakePauses.length - 1);
        function waitForStart(scene, reason) {
            if (left || park.sealed || scene !== V.scene || !savedG30() || V.run ||
                (lamps && lamps.running) || Object.keys(V.regionColours).length) return;
            const prior = entryRetry && entryRetry.scene === scene ? entryRetry : null;
            const probes = (prior && prior.probes) || 0;
            const at = now();
            entryRetry = Object.assign({scene, attempt:-1}, prior, {
                at, due:at + wakePauses[probes], probes:nextProbe(probes)
            });
            // Discard any previous sample after an interrupted inventory.
            if (reason === 'map') entryRetry.confirm = true;
            restorePending = true;
            lights.startNote = reason === 'map' ? 'Проверяем состояние подсветки ещё раз…' :
                'Ждём ответа автомобиля. Схема включится автоматически.';
            requestSpeed();
        }
        function resumeStart() {
            if (!entryRetry || entryRetry.scene !== V.scene || left || park.sealed || !savedG30()) return;
            entryRetry.due = now();
        }
        const interruptStart = () => {
            if (lights && (lights._starting || lights._startPending)) {
                const group = lights._groupChange;
                // A cancelled read-only check already has its own retry
                // owner. A normal entry retry cannot run during exit.
                const checking = checkAfterStop && group && !group.touched &&
                    checkAfterStop.scene === group.scene && group.scene === group.previous &&
                    group.scene === V.scene && activePair();
                if (!checking) restorePending = true;
                lights.cancelStart();
            }
        };
        // A provider with an installed proxy reconnects on its own. Retry
        // only failed setup, never duplicate a live subscription or invent
        // a vehicle, speed or door reading while the MGU is waking.
        async function watchStart(iface, handlers, opts) {
            let step = 0;
            for (;;) {
                // An AUTOSTART begins with left=true until the first vehicle
                // event. Only a known parking state may pause a missing watch.
                if (!park.sealed && (vstate === null || vstate > 3)) {
                    try {
                        const sub = await ctx.signals.watch(iface, '1', handlers, log, opts);
                        if (sub && (!sub.error || sub.proxy)) return sub;
                    } catch (e) { log.warn('lights: ' + iface + ' ' + e); }
                }
                await new Promise(resolve => setTimeout(resolve, wakePauses[step]));
                step = nextProbe(step);
            }
        }
        watchStart('de.bmw.infotainment.vehicle.Vehicle2', {
            statusCarSpeed2: (v) => {
                still.take(v);
                speedSeen = true;
                const speed = v && v.speedVehicleCentreOfGravity;
                speedAt = Number.isInteger(speed) && speed >= 0 && speed < 65535 ? now() : null;
                atRest = speed === 0;
                if (speedAt === null) interruptStart();
            },
        }, { pollMs: 2000 }).then(w => { speedWatch = w; });
        // Leave the non-cabin gates closed once the occupants leave.
        // Only a previously active static pair can finish its exit cycle.
        function presence() {
            const away = park.sealed || (vstate === null ? left : vstate <= 3);
            const changed = left !== away;
            left = away;
            if (left && !finishing()) {
                entryRetry = null;
                restorePending = false;
                park.exitAt = null;
                speedAt = null;
                speedSeen = atRest = false;
                checkAfterStop = null;
            }
            if (left && lights) syncPresence();
            else if (changed) setImmediate(() => syncPresence());
            return changed;
        }
        const vehicleState = v => {
            const n = Sleep.stateOf(v);
            if (n === null) return;
            const starting = (n === 8 || n === 10) && vstate !== 8 && vstate !== 10;
            if (n <= 3 && vstate > 3) quickUnlock = null;
            const ended = park.condition(n);
            const ignitionOn = ignition === false && n >= 7;
            ignition = n >= 7; vstate = n;
            const changed = presence();
            if (starting || (n === 7 && ignitionOn)) {
                checkAfterStop = null;
                resumeStart();
                // The BDC can restore factory colours just after the earlier
                // ignition read. Verify once after drive readiness.
                if (starting && !left && savedG30()) scheduleCheck(2200, true);
            }
            if (ended) {
                if ((!left || finishing()) && activePair()) {
                    // Run after the current batch of panel/lock events. Do
                    // not postpone the first check on duplicate stop states.
                    scheduleCheck(0);
                    setImmediate(safe('G30 drive end', recheckAfterStop));
                }
            } else if (!changed && ignitionOn) setImmediate(() => {
                if (left || !ignition || !savedG30()) return;
                wakeDue = wakeFails = 0;
                requestSpeed();
                if (!lights) { link(); return; }
                if (lights.scene === V.scene && !lights._starting && !lights._startPending &&
                    !restorePending && !lights.doorBusy && !lights.held && !Object.keys(V.regionColours).length)
                    applyAmbient();
            });
        };
        watchStart('de.bmw.infrastructure.VehicleCondition', {
            VehicleCondition: vehicleState, vehicleConditionNoCrc: vehicleState,
        });
        const moving = () => still.moving();
        // the car's own Ambient light menu: which colour slot it is on (read only, shown on the Ambient page)
        let carAmbient = null, iuk = null, bmw = settings.get('bmwOnly') === true;
        /*
         * BMW colours only (slots.js, T547): Lights writes no colour of its own and moves the car's own menu to another of
         * its numbered colours, the car's place before the first write kept to go back to. Only with the car standing by
         * (not the demo, not locked and left).
         */
        const slots = new SL.Slots({ log, before: settings.get('bmwSlotBefore'),
            may: () => { const no = allowed('ambient'); return no === 'simulated' ? 'only in the car, not in the demo' : no; },
            keep: (n) => { try { settings.set('bmwSlotBefore', n, 'app'); } catch (e) { /* not saved */ } },
            set: (s) => (iuk && iuk.proxy ? ctx.signals.set(iuk.proxy, 'ambientLightInteriorColour', s, 4000) : Promise.reject(new Error('the car\'s ambient light does not answer'))) });
        if (!headless) ctx.signals.watch('de.bmw.infotainment.misc.ComfortFunctionIuK', '1', {
            // the car sends an object ({ statusHueInteriorLight, ... }); its raw JSON once showed on the page (owner photo,
            // 2026-12-01 15:42). Shown: the hue as the car sends it, 4095 and up meaning none; never raw JSON
            // most cars send only a place in the car's own colour menu
            statusAmbientLightInteriorColour: (v) => {
                const h = AMB.statusOf(v).hue, m = /(\d+)$/.exec(String((v && v.statusMenuAmbientePanoramicRoofInteriorLighting) || ''));
                carAmbient = h != null ? 'hue ' + h : m && Number(m[1]) >= 1 && Number(m[1]) <= 12 ? 'colour ' + m[1] + ' of the car menu' : null;
                slots.heard(v);
            },
        }, log).then((r) => { iuk = r; }, () => {});

        /* ---------- the body controller, only once armed ---------- */
        let tellColour = () => {}, asked = false, diag = null, lamps = null, linking = null, search = null, comfort = false, linkWhy = null, finding = null;
        // which way to the lamps this car has; asked again at a Play when the first search (the head unit just on) found none
        const findLamps = () => {
            if (!finding) {
                finding = lamps.find().then(() => lamps.findFog()).catch((e) => log.warn('lamps: ' + e)).then(() => {
                    finding = null;
                    // the fog strobe shows in Flash only once the car is known to be a G05 or G06
                    if (V.group === 'Flash' && V.playAt == null) presets = listOf('Flash');
                });
            }
            return finding;
        };
        const allowed = (what) => {
            if (!armed()) return 'simulated';
            if (left) return 'the car is locked and left';
            if (what !== 'ambient' && moving() !== false) return moving() ? 'the car is moving' : still.why();
            // the front fogs one side at a time answered only with the ignition on and the engine off (state 7, PRUEFEN_ANALYSE_DIAGNOSE)
            if (what === 'fogs' && vstate !== 7) return vstate >= 8 ? 'the engine is running (it works only with the engine off)' : 'the ignition is off (switch it on without starting the engine)';
            return null;
        };
        // One path for static G30 pairs at every valid speed. Shows and
        // exterior lighting retain their separate stationary checks.
        const doorsReady = () => !!(doorsClosed && doorWatch && doorWatch.available && !openDoors.length);
        // Open-door entry belongs only to the initial restore of a saved
        // static pair. Never give a live change, a show or a test this gate.
        const arriving = () => !!(lights && !left && !park.sealed && [5,7,8,10].includes(vstate) &&
            V.scene === arrivalScene && G30.pairIndex(V.scene, V.regionColours) >= 0 &&
            (!lights.scene || (lights._groupChange && lights._groupChange.arrival)));
        const startGate = () => {
            if (!armed() || bmw || (left && !finishing()) || comfort || (lamps && lamps.running) || V.run ||
                !V.ours || !V.sceneSent || !V.scene.g30 || V.scene.kind !== 'solid' || V.scene.own ||
                Object.keys(V.regionColours).length) return 'Управление подсветкой недоступно.';
            if (!shown && vstate === null) return 'Ждём данных от автомобиля…';
            if (diag && !diag.available) return 'Ждём подключения к блоку подсветки…';
            const fresh = at => at !== null && now() >= at && now() - at <= 6500;
            const entry = arriving() && doorsKnown && doorWatch && doorWatch.available;
            // WOHNEN is occupied with ignition off. A live subscription
            // may not have supplied its first speed sample yet. Never
            // substitute zero or infer motion, or relax the white-light gate.
            // If ignition changes after the first dark command, finish
            // this same short transaction. No new start on ignition alone.
            const underway = lights && lights._groupChange && lights._groupChange.touched;
            const beforeSpeed = entry && (vstate === 5 || underway) && park.lock === false && !speedSeen &&
                speedWatch && speedWatch.available && quickUnlock && quickUnlock.scene === V.scene &&
                now() >= quickUnlock.at && now() - quickUnlock.at <= 20000;
            if ((!fresh(speedAt) && !beforeSpeed) || (speedWatch && speedWatch.available === false)) {
                requestSpeed();
                return 'Ждём данных о скорости…';
            }
            if (!doorsReady() && !entry) return doorsKnown ? 'Закройте двери для смены схемы.' :
                'Ждём данных о дверях…';
            return null;
        };
        const savedG30 = () => armed() && !bmw && !comfort && V.ours && V.sceneSent && V.scene.g30 && !V.scene.own;
        function activePair() {
            return lights && lights.scene === V.scene && savedG30() && V.scene.kind === 'solid' &&
                !V.run && !(lamps && lamps.running) && !Object.keys(V.regionColours).length &&
                !lights.blind && G30.matches(lights.lights);
        }
        function finishing() {
            return park.finishing() && lights && !wasLeft && doorWatch && doorWatch.available && diag && diag.available &&
                !diag.sleep.held() && activePair();
        }
        let wakeDue = 0, wakeFails = 0;
        // The general search waits 120 s after an empty result. For a saved
        // G30 use a bounded, read-only first-bus query and short backoff.
        const scan = async () => {
            if (!search || search.busy || left || !armed() || comfort) return;
            if (!savedG30()) return headless ? null : search.tick();
            if (G30.matches(lights.lights)) {
                // A full discovery can tie up the single transport for tens
                // of seconds. The grouped start reads the actual layout.
                if (restorePending || lights._starting || !lights.scene) return;
                if (search.due !== null) search.due = null;
                return;
            }
            const ready = () => savedG30() && !left && diag.available && !lights.held &&
                search.may() && !G30.matches(lights.lights);
            if (now() < wakeDue || !ready()) return;
            search.busy = true;
            try {
                if (await lights.wakeG30(ready)) {
                    wakeFails = wakeDue = 0;
                    search.due = null;
                    return;
                }
            } catch (e) { log.warn('lights: G30 wake read ' + e); }
            finally { search.busy = false; }
            const wait = [1000,2000,4000,8000][wakeFails++] || 15000;
            wakeDue = now() + wait;
            log.info('lights: G30 waiting for layout, retry in ' + wait + ' ms');
        };
        async function link() {
            if (lamps || linking || !armed()) return linking;
            linking = (async () => {
                try {
                    const { Diag } = require('./kit/diag');
                    const { Lights } = require('./lights');
                    const { Lamps } = require('./lamps');
                    const d = await new Diag(ctx.signals, log).init();
                    // init() never throws: without its link everything after it failed for good, and said nothing
                    if (!d.p || d.error) throw new Error(d.error || 'no diagnostic link');
                    // A request can still be waiting for a retry inside Diag
                    // when the car locks. Check again at the actual transport.
                    // Keep the original shared signals and sleep guard intact.
                    const signals = d.signals;
                    d.signals = Object.create(signals, { call: { value: (p, method, req, ms) => {
                        if (method === 'sendTasuRequest' && (left || park.sealed)) {
                            const data = req.udsData, bus = Lin.BUSES[0];
                            const field = id => data && data[0] === id[0] && data[1] === id[1];
                            const cabin = req.targetAddress === Lin.BDC &&
                                ((req.serviceID === 0x22 && (field(bus.read) || field([0xf1,0x50]))) ||
                                (req.serviceID === 0x19 && lights && lights._starting && data && data.length === 2 && field([0x02,0x0d])) ||
                                (req.serviceID === 0x2e && field(bus.write)));
                            if (!cabin || !finishing()) return Promise.resolve('CAR_PARKED');
                        }
                        return signals.call(p, method, req, ms);
                    } } });
                    diag = turns(d); linkWhy = null;
                    // The proxy can be constructed long before its provider
                    // accepts calls. Resume only the same unstarted choice.
                    let online = d.available;
                    d.on('available', ready => {
                        const connected = ready && !online;
                        online = ready;
                        if (diag !== d || !lights || lights.held || left || !savedG30()) return;
                        if (!ready) {
                            interruptStart();
                            return;
                        }
                        if (!connected) return;
                        resumeStart();
                        wakeDue = wakeFails = 0;
                        requestSpeed();
                        if (!G30.matches(lights.lights)) scan().catch(e => log.warn('lights: reconnect ' + e));
                        else if (!lights._starting && !lights._startPending && !lights.doorBusy &&
                            (restorePending || lights.scene === V.scene)) applyAmbient();
                    });
                    lights = new Lights({ diag, log, known: settings.get('lightsKnown'), startGate, doorsReady,
                        autoStart: true,
                        startProof: settings.get('g30Start'), saveStart: proof => settings.set('g30Start', proof, 'app') });
                    restoreDoorSignal();
                    lights.on('entryWait', waitForEntry);
                    lights.on('startWait', waitForStart);
                    lights.on('entryDone', () => {
                        // A complete panel may have changed during the short
                        // dark transaction. Apply only the latest warning.
                        if (openDoors.join() !== lights._openDoors.join()) syncDoorSignal();
                    });
                    lights.on('found', () => {
                        restoreDoorSignal();
                        if (openDoors.length) syncDoorSignal();
                        if ((!lights.scene || restorePending) && savedG30() && g30Ready()) applyAmbient();
                    });
                    lights.on('found', () => { if (!lights.blind && settings.get('frontHung') && asked) settings.set('frontHung', false, 'app'); asked = false; if (UI.look.ambient && !V.ours && !comfort) UI.look.ambient.read(lights.lights, now() - 30000); try { settings.set('lightsKnown', lights.lights, 'app'); } catch (e) { /* not saved */ } });
                    lamps = new Lamps({ diag, log, allowed: (w) => (V.run ? allowed(w === 'fogs' ? 'fogs' : 'lamps') : 'you stopped it'), hold: (on) => lights.hold('strobe', on), units: () => val('units') });
                    if (paused) lights.hold('panic', true);
                    if (comfort) lights.hold('comfort', true);
                    // looked for only with someone in the car; a car that never says so: only while the app is on screen
                    const guard = Sleep.of(ctx.signals, log);
                    search = new Search({ lights, log, hangs: settings.get('lightsHangs'), may: () => armed() && !left && !comfort && !lights.doorBusy && !(lamps && lamps.running) && !(CV.read && CV.read.state.running) && (shown || vstate !== null || guard.state !== null),
                        keep: (n) => { try { settings.set('lightsHangs', n, 'app'); } catch (e) { /* not saved */ } } });
                    // the colour chosen last is put on again (kept until The car's own colour or Stop all)
                    wasLeft = left;
                    lights.hold('left', left);
                    if (openDoors.length) syncDoorSignal();
                    if (V.ours) applyAmbient();
                    lamps.on('beat', (b) => { if (V.playAt != null && V.run) V.playAt = now() - ((b + V.run.from) % PF.BEATS) * V.run.ms; });
                    if (!savedG30() && !headless) findLamps();
                    else requestSpeed();
                    scan().catch(e => log.warn('lights: ' + e));
                } catch (e) { linkWhy = String((e && e.message) || e).slice(0, 80); log.warn('body controller: ' + e); diag = null; lights = null; lamps = null; search = null; }
                linking = null;
            })();
            return linking;
        }

        setInterval(safe('search', scan), 1000);
        // A failed proxy at boot needs to reconnect with the UI closed.
        // Back off after the initial attempts. No attempts while asleep.
        let reconnectAt = 0, failures = 0;
        setInterval(safe('link', async () => {
            if (lamps || linking || left || !savedG30() || now() < reconnectAt) return;
            await link();
            if (!lamps) reconnectAt = now() + ([2000,4000,8000][failures++] || 15000);
        }), 2000);
        setInterval(safe('foreground link', () => {
            if (!lamps && shown && armed() && !left && !savedG30()) return link();
        }), 10000);
        // another tool colouring the same lights (comfort.js): ours writes nothing meanwhile, and says so on the page
        const lookComfort = () => {
            const on = CO.colouring(require('fs'));
            if (on === comfort) return;
            comfort = on;
            log.info('lights: the Comfort tool ' + (on ? 'colours the cabin, Lights stands aside' : 'is off, Lights writes again'));
            if (!lights) return;
            // what our lights show is no longer what we wrote last: every one is written again
            if (!on) { lights._last.clear(); if (V.ours && V.scene.g30) { lights.scene = lights._frame = null; applyAmbient(); } else lights.redraw(); }
            lights.hold('comfort', on);
        };
        lookComfort();
        // locked and left: no colour is written; someone back in the car: the colours chosen go on again
        let wasLeft = left;
        function syncPresence() {
            const held = left && !finishing();
            if (held === wasLeft) return;
            wasLeft = held;
            if (held) {
                if (lights) lights.hold('left', true);
                return;
            }
            reconnectAt = failures = wakeDue = wakeFails = 0;
            if (savedG30()) requestSpeed();
            if (!lights) { if (savedG30()) link(); return; }
            lights._last.clear();
            if (V.ours && V.scene.g30) {
                arrivalScene = V.scene;
                lights.scene = lights._frame = null;
                applyAmbient();
            }
            else lights.redraw();
            lights.hold('left', false);
            if (savedG30()) scan().catch(e => log.warn('lights: ' + e));
        }
        setInterval(safe('left', syncPresence), 1000);
        setInterval(safe('comfort', lookComfort), 10000);
        // the colour Lights puts on the front of the cabin, for every Garage app (lib/ambient.js); the car's own: null
        tellColour = () => {
            const r = V.regionColours, front = r.dash || r.frontDoors, on = V.ours && lights && !left && !comfort && armed();
            // only what the car took: a colour chosen whose writes were refused is not what the dash shows (owner 2026-12-09 04:00)
            const c = !on || !lights.lit(now()) ? null : front ? front.rgb : V.sceneSent && !V.scene.own ? V.scene.upper.rgb : null;
            if (UI.look.ambient) UI.look.ambient.ours(c);
        };
        setInterval(safe('colour for the apps', () => tellColour()), 500);      // (ours() writes only a change, and again every 8 s)

        /*
         * The front light's own colour (owner 2026-12-09 04:23: "on mora uvek da cita"), for a car that names only a place in
         * its menu: one read of one bus when the drive mode or the place changed, the lights went back to the car, the app
         * came on screen, and every 30 s while Ambient shows. Never while a colour of ours is on (that one is known), and
         * never again in a car whose body controller did not answer (frontHung, until Look again finds the lights).
         */
        let frontDue = null, frontBusy = false, frontAt = 0, where = null;
        const frontSoon = (ms) => { frontDue = now() + ms; };
        setInterval(safe('front light', () => {
            const t = now(), A = UI.look.ambient;
            // (as lib/ambient.js heard it, so what is read is kept for the mode it belongs to; the car fades over a second)
            if (A && A.where() !== where) { where = A.where(); frontDue = t + 1500; }
            if (frontDue === null && shown && st.page === 'main' && st.tab === 0 && Math.abs(t - frontAt) > 30000) frontDue = t;
            if (frontDue === null || t < frontDue || frontBusy || !lights || !lights.lights.length || !A) return;
            if (V.ours || !A.wants() || settings.get('frontHung')) { frontDue = null; frontAt = t; return; }
            if (!armed() || left || ignition === false || comfort || lights.held || (search && (search.busy || search.due !== null)) || (CV.read && CV.read.state.running)) return;
            frontDue = null; frontBusy = true; frontAt = t;
            lights.readFront(AMB.FRONT).then((r) => {
                // (locked or switched off meanwhile: no answer says nothing about this car)
                if (r && r.hung) { if (!left && ignition !== false) { settings.set('frontHung', true, 'app'); log.warn('lights: the read of the front light got no answer, not read again'); } return; }
                if (r && r.lights && !V.ours) A.read(r.lights, t);
            }).catch((e) => log.warn('front light: ' + e)).then(() => { frontBusy = false; });
        }), 250);

        /* ---------- what is on screen ---------- */
        const st = { page: 'main', tab: 0, topic: 0, settings: {}, status: 'WAIT', statusColor: 'dim', demo: false, now: t0 };
        /*
         * Send a report carries how Lights reaches this car's lights (a 2023 XM on iDrive 8, 2026-12-11: one light, the
         * cabin stayed blue whatever was picked, a show lit nothing): the search's lines, whether the colours go blind
         * (writes taken, nothing read back), the drive mode as the car sends it and BMW colours' place. Nothing else.
         */
        if (!headless) st.report = Report.forApp(ctx, { details: () => {
            const L = [];
            const hx = (n) => (typeof n === 'number' ? n.toString(16).toUpperCase() : '-');
            L.push('Lights: ' + (lights ? lights.state + ', ' + lights.lights.length + (lights.blind ? ' (blind: writes taken, nothing read back)' : '') + ', body module at ' + hx(lights.bdc) + (lights.kind ? ' ' + lights.kind : '') : 'not linked yet' + (linkWhy ? ' (' + linkWhy + ')' : '')));
            if (lights && lights.error) L.push('Last error: ' + lights.error);
            L.push('Drive mode: ' + (driveMode.now() == null ? 'not sent' : String(driveMode.now())) + ', BMW colours ' + (bmw ? 'on' : 'off') + ', the car on colour ' + (slots.slot || '-'));
            if (lamps) L.push('Outside lamps: ' + (lamps.kind || '-') + (lamps.note ? ', ' + lamps.note : ''));
            if (lights) lights.trace.forEach((x) => L.push(x));
            return L;
        } });
        // the light shows: the ready made ones and the user's own (profiles.js), shown a group at a time
        const PFILE = path.join(ctx.dataDir, 'profiles.json'), store = PF.load(PFILE);
        const listOf = (g) => PF.inGroup(g, store).filter((p) => p.pattern !== 'fogSides' || (lamps && lamps.fogSides === true));
        let presets = listOf('Party');
        const V = { region: 'all', customOpen: false, custom: settings.get('customColour') || null, regionColours: {}, paused: null, outsideWant: settings.get('outsideWant') || {}, live: { on: true, rows: [], note: null }, preset: 0, scene: { kind: 'solid', upper: { rgb: P.COLOURS[4][1], bright: 70 }, lower: { rgb: P.COLOURS[4][1], bright: 70 }, speed: 2 },
            flash: { pattern: 'both', rate: 'normal' }, playAt: null };

        // the colours chosen stay on when the app is left and come back at the next start
        const kept = settings.get('ambientKept');
        if (kept && kept.scene && kept.scene.upper && kept.scene.lower && !bmw) { V.scene = kept.scene; V.regionColours = kept.regions || {}; V.ours = true; }
        const keepAmbient = () => {
            const on = !V.scene.own && V.sceneSent || Object.keys(V.regionColours).length;
            try { settings.set('ambientKept', on ? { scene: V.scene, sent: !!V.sceneSent, regions: V.regionColours } : null, 'app'); } catch (e) { /* not saved */ }
        };
        V.sceneSent = !!(kept && kept.sent);
        if (V.sceneSent) arrivalScene = V.scene;
        // A stored G30 look, or a new selection, can precede both door
        // notifications and speed. Leave the old look alone until ready.
        // Never time out into a visible sweep of the cabin. Only V.scene
        // is used on resumption, so a newer selection or Stop always wins.
        const applyAmbient = () => {
            if (entryRetry && entryRetry.scene !== V.scene) entryRetry = null;
            if (V.scene.g30 && V.sceneSent && !Object.keys(V.regionColours).length) {
                if (!g30Ready()) { restorePending = true; return; }
                const reason = startGate();
                if (reason) {
                    restorePending = true;
                    if (speedAt === null || now() - speedAt > 4000) requestSpeed();
                    lights.startNote = reason;
                    return;
                }
            }
            restorePending = false;
            if (V.sceneSent && !V.scene.own && (!V.scene.g30 || g30Ready())) {
                if (V.scene.g30) requestSpeed();
                const wake = quickUnlock;
                // Consume only on the first reply. Opening the door during
                // discovery or the first read must not waste the unlock.
                const early = wake && !entryRetry && wake.scene === V.scene && !lights.scene &&
                    G30.pairIndex(V.scene, V.regionColours) >= 0 ? () => {
                        if (quickUnlock !== wake || !speedSeen) return false;
                        quickUnlock = null;
                        const age = now() - wake.at;
                        return age >= 0 && age <= 20000 && !left && !park.sealed && park.lock === false &&
                            [5,7,8,10].includes(vstate) && atRest && V.scene === wake.scene && !startGate();
                    } : null;
                const arrival = arriving();
                if (!early && !arrival) quickUnlock = null;
                lights.show(V.scene, Object.keys(V.regionColours).length > 0, entryRetry && entryRetry.confirm,
                    entryRetry && entryRetry.recovered, early, null, arrival);
            }
            Object.keys(V.regionColours).forEach(overRegion);
        };
        // At half of a 60 s hold, leave a reserve for a busy controller
        // during drive end. Never lengthen the hold that survives a lock.
        function reserveDue(t) {
            return lights._memoryPending || (lights._groupSample && lights.lights.some(l => {
                const v = lights._last.get(l);
                return v && v.hold === 60 && t >= v.at + 30000 && t < v.at + 60000;
            }));
        }
        function scheduleCheck(delay, startup, reserve) {
            const t = now();
            const old = checkAfterStop;
            if (!startup && !delay && old && !old.reserve && old.scene === V.scene && !old.startup &&
                t >= old.at && t - old.at < 2500) {
                old.due = Math.min(old.due, t);
                return;
            }
            checkAfterStop = { scene: V.scene, at: t, due: t + delay, startup, reserve, renew: !startup && !delay && !reserve };
        }
        // Protect the drive-end transition with the existing serialized
        // writer. The same cancellation and sleep guards apply at every
        // send, including a lock received during a pending read.
        async function recheckAfterStop() {
            const job = checkAfterStop, t = now();
            if (!job || readingDoor) return;
            if (job.startup && (restorePending || (lights && (lights._starting || lights._startPending)))) return;
            const valid = () => job === checkAfterStop && job.scene === V.scene && activePair() &&
                (!left || finishing()) && !lights.held && !restorePending && diag.available &&
                !lights._startPending && !lights._starting;
            if (job.scene !== V.scene || !activePair() || (left && !finishing()) || t < job.at) {
                checkAfterStop = null;
                return;
            }
            if (t < job.due || !valid() || lights._doorReturns.size) return;
            if (job.reserve && !reserveDue(t)) {
                checkAfterStop = null;
                return;
            }
            const open = openDoors;
            if (open.length) {
                if (job.reserve || lights._memoryPending) return;
                if (!doorWatch || !doorWatch.available) return;
                readingDoor = true;
                try { await checkOpen(lights, () => valid() && open === openDoors && doorWatch.available); }
                finally { readingDoor = false; }
            } else {
                if (lights.writing || lights._release.length || lights._cmds.length || startGate()) return;
                lights.show(V.scene, false, false, false, null, !job.startup ? age => {
                    if (job !== checkAfterStop || job.scene !== V.scene || (!job.renew && age < 26000)) return false;
                    job.renew = false;
                    return true;
                } : null);
            }
            if (job !== checkAfterStop) return;
            const age = t - job.at;
            if (job.startup) checkAfterStop = null;
            else if (job.reserve) job.due = t + 3000;
            else job.due = t + (age < 3000 ? 750 : age < 10000 ? 1500 :
                age < 30000 || left ? 3000 : 12000);
        }
        setInterval(safe('restore G30', () => {
            if (entryRetry && (entryRetry.scene !== V.scene || !savedG30() ||
                (!restorePending && lights && !lights._starting && !lights._startPending))) entryRetry = null;
            if (restorePending && lights && V.ours && !left && !comfort && g30Ready()) {
                if (entryRetry && now() >= entryRetry.at && now() < entryRetry.due) return;
                if (lights.held || lights._release.length || lights._doorReturns.size || lights._starting ||
                    lights._startPending || (lights.writing && !(arriving() && openDoors.length))) return;
                applyAmbient();
            }
            else if (checkAfterStop) return recheckAfterStop();
            else if (!left && (vstate === 7 || vstate === 8 || vstate === 10) && activePair() &&
                !lights.held && !lights._starting && !lights._startPending && reserveDue(now()))
                scheduleCheck(0, false, true);
            // The driver can choose another pair with the engine off.
            // Observe that new look too, but never start a look from here.
            else if (!left && (vstate === 5 || vstate === 12) && activePair() && !lights.held &&
                !lights._starting && !lights._startPending) scheduleCheck(12000);
        }), 250);
        const overRegion = (key) => {
            const c = V.regionColours[key];
            lights.overlay('reg|' + key, c ? (l) => P.inRegion(l, key) : null, () => ({ rgb: c.rgb, bright: c.bright }), true);
        };
        // from ({ rgb, bright }, a change of drive mode with Fade into the new colour on): 1.5 s from it into the scene, then the scene
        const sendScene = (from) => {
            arrivalScene = null;
            quickUnlock = entryRetry = null;
            restorePending = false;
            if (bmw || (V.scene.g30 && !g30Ready() && !canQueueG30(V.scene, V.regionColours))) return;
            V.sceneSent = V.ours = !V.scene.own;
            keepAmbient();
            const requested = V.scene;
            if (requested.g30) reconnectAt = failures = wakeDue = wakeFails = 0;
            if (armed()) link().then(() => {
                if (!lights || allowed('ambient') || requested !== V.scene) return;
                // A fresh link already calls applyAmbient for this choice.
                if (requested.g30 && lights.scene === requested && (lights._startPending || lights._starting)) return;
                if (V.scene.own) lights.carColour();
                else if (V.scene.g30 && !from && !Object.keys(V.regionColours).length) applyAmbient();
                else lights.show(from ? Object.assign({}, V.scene, { kind: 'cross', from: from, then: V.scene }) : V.scene,
                    Object.keys(V.regionColours).length > 0);
            });
        };
        /*
         * A colour for each drive mode (owner 2026-12-09 03:16: red in Sport, blue in Comfort), off by default: a change of
         * mode puts that mode's colour on the whole cabin, through the same scene as a colour tapped. A region's own colour
         * goes then, and so does Rainbow: with either on, a change of mode was not seen (owner 2026-12-09 04:00). The gate
         * is the same: nothing once the car is locked and left.
         */
        V.modes = Object.assign({}, P.MODE_COLOURS, settings.get('modeColours') || {});
        const driveMode = new DM.DriveMode(), modeNow = () => DM.modeClass(driveMode.now());
        const keepModes = () => { try { settings.set('modeColours', V.modes, 'app'); } catch (e) { /* not saved */ } };
        let modeOn = null, modePend = null;
        /*
         * A new drive mode counts once it holds MODE_HOLD_MS, as in lib/ambient.js (owner 2026-12-10 01:34: in Comfort with no
         * change every app went red for about 7 s and back). A value of a moment (M Drive's engine setting or the usual mode
         * flicking while the car starts something) turned the cabin and every app to that mode's colour and back. The
         * first mode after the start, and a colour picked by hand (force), go at once.
         */
        const MODE_HOLD_MS = 3000;
        // what the last change of mode did, on the By drive mode card (owner 2026-12-11 23:05: the colours did not follow
        // the mode for a while after the start, and nothing on the screen said why)
        const said = (m, what) => { V.modeLast = { m: m, at: now(), what: what }; };
        const modeColour = (force, held) => {
            const m = modeNow();
            if (!force && !held && m && modeOn && m !== modeOn) {
                if (modePend && modePend.m === m) return;
                if (modePend) clearTimeout(modePend.t);
                log.info('lights: drive mode ' + m + ' seen, waiting ' + MODE_HOLD_MS / 1000 + ' s for it to hold');
                said(m, 'waiting ' + MODE_HOLD_MS / 1000 + ' s for it to hold');
                modePend = { m: m, t: setTimeout(() => { modePend = null; if (modeNow() === m) modeColour(false, true); }, MODE_HOLD_MS) };
                return;
            }
            if (modePend && m === modeOn) { clearTimeout(modePend.t); log.info('lights: drive mode ' + modePend.m + ' did not hold'); modePend = null; }
            const was = modeOn;
            if (m) modeOn = m;
            if (m && (m !== was || force)) {
                if (bmw) said(m, 'nothing sent: BMW colours only is on');
                else if (!V.modes.on) said(m, 'nothing sent: Change the colour with the drive mode is off');
            }
            if (bmw || !V.modes.on || !m || (m === was && !force)) return;
            const rgb = V.modes[m], up = V.scene.upper, regions = Object.keys(V.regionColours);
            V.ours = true;
            V.regionColours = {};
            // (Fade through its colours would hide the mode's colour, as Rainbow would: both become Solid in it)
            const runs = V.scene.kind === 'rainbow' || V.scene.kind === 'fade';
            if (!regions.length && !runs && !V.scene.g30 && V.sceneSent && !V.scene.own && up.rgb.join() === rgb.join()) { said(m, 'the cabin already has its colour'); return; }
            // Fade into the new colour (on by default): from the colour the cabin had, when it had one of ours and the
            // mode changed (not the first mode after the start)
            const from = V.modes.cross !== false && was && V.sceneSent && !V.scene.own && !regions.length ? { rgb: up.rgb.slice(), bright: up.bright } : null;
            V.scene = Object.assign({}, V.scene, { own: false, g30: false, kind: runs ? 'solid' : V.scene.kind, upper: { rgb: rgb, bright: up.bright }, lower: { rgb: rgb, bright: up.bright } });
            log.info('lights: ' + m + ', its colour ' + rgb.join(', ') + (from ? ', faded into over 1.5 s' : ''));
            said(m, 'its colour sent to the lights');
            sendScene(from);
            if (lights) regions.forEach((k) => lights.overlay('reg|' + k, null));
        };
        /*
         * Saved looks (looks.js): up to 8, each the whole cabin (scene, regions' own colours, drive mode colours). Putting
         * one on is the same writes as picking its colours by hand, through the same gate; nothing in BMW colours only.
         */
        V.looks = LK.clean(settings.get('looks'));
        V.looksSel = null;
        const keepLooks = () => { try { settings.set('looks', V.looks, 'app'); } catch (e) { /* not saved */ } };
        const g30Ready = () => !!(lights && !lights.blind && !bmw && !comfort && !allowed('ambient') && G30.matches(lights.lights));
        // A saved favourite may be tapped while the diagnostic proxy is
        // opening. Queue only complete G30 pairs, never a partial layout,
        // a blind write or a selection in demo/BMW/Comfort mode.
        const canQueueG30 = (scene, regions) => !bmw && !comfort && !allowed('ambient') &&
            scene.g30 && !scene.own && scene.kind === 'solid' && !Object.keys(regions).length &&
            (!lights || (!lights.blind && !lights.lights.length));
        // Offer built-in pairs offline only on a previously recognised G30.
        // As with saved looks, always validate the actual layout before use.
        const queueSchemes = () => !bmw && !comfort && !allowed('ambient') &&
            (!lights || (!lights.blind && !lights.lights.length)) &&
            (settings.get('g30DoorV4') === true || G30.matches(settings.get('lightsKnown')));
        const lookOn = (i, builtin) => {
            const lk = builtin || V.looks[i];
            if (!lk) return;
            if (bmw) { V.looksNote = 'BMW colours only is on: turn it off to put a look on'; return; }
            if (lk.scene.g30 && !g30Ready() && !canQueueG30(lk.scene, lk.regions)) {
                V.looksNote = !armed() ? 'В деморежиме доступен только просмотр.' :
                    comfort ? 'Подсветкой управляет Comfort.' : left ? 'Автомобиль закрыт.' :
                    'Схема недоступна. Проверьте подключение 19 модулей G30.';
                return;
            }
            V.looksNote = null;
            log.info(builtin ? 'lights: G30 scheme ' + (i + 1) : 'lights: saved look ' + (i + 1) + ' put on');
            // (the crossing is a choice of its own, not part of a look)
            if (!builtin) {
                V.modes = Object.assign({}, P.MODE_COLOURS, JSON.parse(JSON.stringify(lk.modes)), { cross: V.modes.cross !== false });
                keepModes();
            }
            const regions = Object.keys(lk.regions);
            // the car's own colour, no region of its own: as The car's own colour does (the drive mode colours as the look has them)
            if (lk.scene.own && !regions.length) { stopAll('saved look', true); return; }
            const was = Object.keys(V.regionColours);
            V.ours = true;
            V.regionColours = JSON.parse(JSON.stringify(lk.regions));
            V.scene = JSON.parse(JSON.stringify(lk.scene));
            if (lights) was.filter((k) => regions.indexOf(k) < 0).forEach((k) => lights.overlay('reg|' + k, null));
            sendScene();
            regions.forEach(sendRegion);
        };
        if (!headless) ctx.signals.watch('de.bmw.infotainment.drivingexcitement.FES', '1', { statusFESVehicleDynamicSwitchHMI: (v) => {
            const raw = (v && typeof v === 'object' ? v.actualValueModeDrivingExperience : v);
            if (raw === undefined || raw === null || raw === '' || raw === 'SIGNAL_UNBEFUELLT') return;
            if (String(raw) !== String(driveMode.raw)) log.info('lights: drive mode from the car: ' + raw + ' = ' + DM.modeClass(raw));
            driveMode.fromCar(raw, DM.modeClass(raw) !== null); modeColour();
        } }, log, { pollMs: 1000 }).catch(() => {});
        if (!headless) ctx.signals.watch('de.bmw.infotainment.misc.MDrive', '1', { controlDisplayMSystems: (v) => { if (driveMode.fromM(v)) modeColour(); } }, log, { pollMs: 1000 }).catch(() => {});
        const go = (i) => { st.page = 'main'; st.tab = (i + P.TABS.length) % P.TABS.length; };
        // a region's own colour: laid over the lights of that region (lights.js overlay), the rest keep the scene
        // a colour for the region picked (All: the whole cabin's scene)
        const setColour = (rgb) => {
            if (bmw) return;
            V.ours = true;
            // (by drive mode: a colour picked by hand is for now, the next change of mode puts that mode's on; owner 2026-12-09 04:23)
            // a region, one light, or Lines or Backlight: each region of the group
            if (V.region !== 'all') {
                members().forEach((k) => { const was = V.regionColours[k]; V.regionColours[k] = { rgb: rgb, bright: was ? was.bright : V.scene.upper.bright }; sendRegion(k); });
                return;
            }
            // Fade: the colour goes into the place picked of its colours
            if (V.scene.kind === 'fade' && Array.isArray(V.scene.colours)) {
                const cs = V.scene.colours.slice(), i = Math.max(0, Math.min(cs.length - 1, V.fadeSel || 0));
                cs[i] = rgb.slice();
                V.scene = Object.assign({}, V.scene, { own: false, colours: cs, upper: { rgb: cs[0], bright: V.scene.upper.bright }, lower: { rgb: cs[1], bright: V.scene.upper.bright } }); sendScene();
                return;
            }
            V.scene = Object.assign({}, V.scene, { own: false, g30: false, upper: { rgb: rgb, bright: V.scene.upper.bright }, lower: { rgb: rgb, bright: V.scene.upper.bright } }); sendScene();
        };
        // the regions the chip picked stands for (pages.js membersOf: Lines and Backlight are several)
        const members = () => P.membersOf(V.region, lights && lights.lights.length ? lights.lights : null);
        const sendRegion = (key) => {
            if (bmw) return;
            V.ours = true; keepAmbient();
            if (!armed()) return;
            link().then(() => { if (lights && !allowed('ambient')) overRegion(key); });
        };
        // a show stopped (Stop, the app left, the car moves): the lamps and the cabin go back to what they had
        const stopShow = (why) => {
            if (why && V.playAt != null) log.info('lights: show stopped, ' + why);
            V.playAt = null; V.paused = null; V.run = null;
            try { if (lamps) lamps.stop(); } catch (e) { /* stopping */ }
        };
        // Stop all: the sequence or the flashes stopped, every light given back to the car
        const stopAll = (why, keep) => {
            stopShow();
            try { if (lights) { lights.lights.forEach((l, i) => lights.overlay('charge|' + i, null)); Object.keys(V.regionColours).forEach((k) => lights.overlay('reg|' + k, null)); lights.carColour(); } } catch (e) { /* stopping */ }
            if (V.modes.on && !keep) { V.modes.on = false; keepModes(); }
            quickUnlock = entryRetry = null;
            restorePending = false;
            V.regionColours = {}; V.scene = Object.assign({}, V.scene, { own: true, g30: false }); V.ours = false; V.sceneSent = false; keepAmbient();
            if (why) log.info('lights: stopped, ' + why);
            frontSoon(2500);
        };
        /*
         * An open door: that door's line blinks red (owner, 2026-11-27 00:40: as the car's own warning does on cars that
         * have it; which lights: door.js), over whatever colour is on, until the door shuts. Setting Open door red; armed only.
         */
        let openDoors = [];
        // Door events never hand the footwells back to the white entry light.
        // On connection use the current door state, including changes while the link was opening.
        // In 0.6.167 both switch positions meant "warn". Migrate the
        // former car-timed setting only once, on a confirmed G30 layout.
        function restoreDoorSignal() {
            if (!armed() || !lights || !G30.matches(lights.lights) || settings.get('g30DoorV4')) return;
            try {
                if (val('doorRed') !== 'on' && (settings.get('g30DoorV3') || !settings.get('g30DoorV2')))
                    settings.set('doorRed', 'on', 'app');
                settings.set('g30DoorV4', true, 'app');
            } catch (e) { log.warn('lights: не удалось сохранить настройку сигнала двери'); }
        }
        const doorSignalOn = () => armed() && !bmw && val('doorRed') === 'on';
        function syncDoorSignal() {
            if (!lights) return;
            // The BDC can reset cabin colours on closing, even with the
            // signal off. Track all doors without releasing an active strip.
            const restore = V.ours && !bmw && !comfort && (!allowed('ambient') || finishing());
            lights.doors(openDoors, doorSignalOn(), val('doorTwo') === 'on', restore, doorsClosed);
        }
        settings.onChange((k) => {
            if (openDoors.length && (k === 'doorRed' || k === 'doorTwo' || k === 'demo')) {
                interruptStart();
                syncDoorSignal();
            }
        });
        watchStart('de.bmw.body.DoorsWindowsRoofMirrors', {
            CentralLockingSystemAndPanelStatus: (v) => {
                // A lock edge can arrive with no change to any door.
                const wasLocked = park.sealed || park.lock === true;
                // The MGU can start after unlocking. Also accept the first
                // unlocked panel on a screenless AUTOSTART while still waking.
                const boot = headless && firstPanel && (vstate === null || vstate === 5) &&
                    now() >= t0 && now() - t0 <= 10000;
                const waking = park.lock !== false && ((vstate !== null && vstate <= 3) || boot);
                park.panel(v, drivingAtLock());
                if (park.lock !== null) firstPanel = false;
                if (park.lock !== false) quickUnlock = null;
                else if ((wasLocked || waking) && (vstate === null || vstate <= 7))
                    quickUnlock = {at: now(), scene: V.scene};
                presence();
                if (v && Object.prototype.hasOwnProperty.call(v, 'statusCentralLockingSystem') &&
                    !Object.keys(DR.DOORS).some(k => k in v)) return;
                // A missing switch in a partial notification is not a close.
                const shut = k => v && (v[k] === 0 || /^(?:[A-Z0-9_]+_)?(?:GESCHLOSSEN|ZU)$/.test(String(v[k])));
                const opened = k => v && (v[k] === 1 || /^(?:[A-Z0-9_]+_)?OFFEN$/.test(String(v[k])));
                const keys = Object.keys(DR.DOORS);
                doorsClosed = keys.every(shut);
                doorsKnown = keys.every(k => shut(k) || opened(k));
                const now2 = keys.filter(k => !shut(k) && (openDoors.includes(k) || opened(k)));
                if (!doorsKnown) interruptStart();
                if (now2.join() === openDoors.join()) return;
                openDoors = now2;
                // Do not turn a close/open during the shared reveal into
                // a second blackout. Lock, stop, sleep or lost data still
                // interrupt immediately. Until the first write, re-plan.
                const group = lights && lights._groupChange;
                if (doorsKnown && group && group.arrival && group.touched && arriving()) return;
                interruptStart();
                if (doorsKnown && arriving()) resumeStart();
                if (checkAfterStop && openDoors.length) checkAfterStop.due = now() + 150;
                if (lights) syncDoorSignal();
                else if (openDoors.length && doorSignalOn()) link();
            },
        }).then(w => { doorWatch = w; });
        // This attribute is subscription-only ("s" in the installed
        // manifest). A closed door need not change every few seconds.
        // Discard the previous state when the provider goes away.
        setInterval(safe('G30 door state', () => {
            if (doorWatch && !doorWatch.available) {
                quickUnlock = null;
                park.disconnected();
                presence();
                doorsKnown = doorsClosed = false;
                interruptStart();
            }
        }), 500);

        // No UI, light shows or exterior controls in a screenless start.
        // Wait for explicit presence even if speed/door data arrived early.
        if (headless) {
            if (ctx.onPanic) ctx.onPanic(on => {
                paused = !!on;
                if (lights) {
                    if (on) lights.hold('panic', true);
                    else {
                        lights.scene = lights._frame = null;
                        lights._last.clear();
                        applyAmbient();
                        lights.hold('panic', false);
                    }
                }
                if (!paused && !left && !lights && savedG30()) link();
            });
            process.on('exit', () => { if (lights) lights.stop(); });
            if (savedG30() && !left) link();
            return;
        }

        /*
         * The charge light (charge.js, D43): while a hybrid or electric car charges (the Electric app's shared values),
         * the cabin fills to the charge level for a few seconds when charging starts and at each 10 % step, then every
         * light goes back to the car. Setting Charge light, off by default; the gate above (locked and left: nothing)
         * still applies, and a show playing is not interrupted.
         */
        const charge = new CH.ChargeLight();
        const chargeClear = () => { if (lights) lights.lights.forEach((l, i) => lights.overlay('charge|' + i, null)); };
        setInterval(safe('charge light', () => {
            const t = now();
            if (!charge.tick(E.electricShare(require('fs'), t), armed() && val('chargeLight') === 'on' && !bmw, t)) return;
            if (V.playAt != null) return;
            const soc = charge.soc, at0 = charge.at;
            link().then(() => {
                if (!lights || allowed('ambient')) return;
                lights.lights.forEach((l, i) => {
                    const u = CH.cabinU(CARV.lightU(l));
                    lights.overlay('charge|' + i, (x) => x === l, (ms) => CH.lightAt(u, ms, soc));
                });
                setTimeout(() => { if (charge.at === at0) chargeClear(); }, CH.SHOW_MS + 100);
            }).catch((e) => log.warn('charge light: ' + e));
        }), 5000);

        /* ---------- the lamps as the car drives them now: reads only, while Lamps now is on ---------- */
        // Over the one link everything here uses (turns.js). Every way it cannot read is written on the card instead of
        // "Reading..." (owner, 2026-12-01 15:17).
        let readBusy = false;
        async function reader() {
            await link();
            if (!diag) throw new Error(linkWhy || 'no diagnostic link');
            return diag;
        }
        async function readLive() {
            if (!V.live.on || st.tab !== 2 || !shown || readBusy) return;
            if (lamps && lamps.running) { V.live.note = 'A show is running: read again when it ends'; return; }
            if (CV.read && CV.read.state.running) { V.live.note = 'The coding is being read: the lamps after it'; return; }
            if (usingDemo()) { V.live.rows = []; V.live.note = 'Demo values are on: turn Demo off in Settings to read the car'; return; }
            readBusy = true;
            try {
                let d = null;
                try { d = await reader(); } catch (e) { V.live.rows = []; V.live.note = 'The car\'s diagnostics did not open: ' + String((e && e.message) || e).slice(0, 80); return; }
                const rows = [];
                let asked = 0, answered = 0;
                const rd = async (addr, did) => {
                    asked++;
                    // only this read's answer: every app hears every answer of the unit (our own colour writes too)
                    const ask = [did >> 8, did & 255];
                    try { const r = await d.physical(addr, 0x22, ask, 1500, replyTo(0x22, ask)); if (r && r[0] === 0x62) { answered++; return r; } return null; } catch (e) { return null; }
                };
                for (const side of [[0x43, 'Left'], [0x44, 'Right']]) {
                    const r = await rd(side[0], 0xD6DB);           // FLM02 (a G20's LED headlights): 15 channels of 5 bytes, PWM % first
                    if (!r) continue;
                    let lit = 0;
                    for (let ch = 0; ch < 15; ch++) { const pwm = r[3 + ch * 5]; if (pwm) { lit++; rows.push([side[1] + ' headlight, channel ' + (ch + 1), pwm + ' %', true]); } }
                    if (!lit) rows.push([side[1] + ' headlight', 'all off', false]);
                }
                const b = await rd(0x40, 0xE3B9);                   // the body controller's lamp outputs (BDC_G05)
                if (b) { let n = 0; for (let i = 4; i < b.length; i++) if (b[i]) n++; rows.push(['Body controller outputs on', String(n), false]); }
                V.live.rows = rows;
                V.live.note = rows.length ? null : answered ? 'The car answered with no lamp data' : 'No answer from the headlights or the body controller (' + asked + ' asked)';
            } finally { readBusy = false; }
        }
        setInterval(safe('lamps now', () => { readLive().catch(() => {}); }), 1500);
        // a read asked for while driving starts as soon as the car stands still (codingRead)
        setInterval(safe('coding read', () => {
            if (CV.waiting && !codingHold() && !(CV.retryAt > now()) && !(CV.read && CV.read.state.running)) { CV.retryAt = 0; codingRead(CV.full).catch((e) => { CV.note = String(e).slice(0, 90); }); }
        }), 1000);

        /* ---------- reading the coding (coding.js): reads only, every read kept as a backup ---------- */
        const CODING = require('./coding'), WAIT_STILL = 'Waiting for the car to stand still: the read goes on by itself', WAIT_ON = 'Waiting for the ignition: the read goes on by itself when it is on';
        // what the read waits for now: only a standing car with the ignition on answers for every unit (owner, 2026-12-09 00:50)
        const codingHold = () => (moving() ? WAIT_STILL : ignition === false || left ? WAIT_ON : false);
        CV.list = CODING.listDumps(ctx.dataDir);
        async function codingRead(full) {
            CV.full = !!full; CV.ask = false;
            if (usingDemo()) { CV.note = 'Demo values are on: turn Demo off in Settings to read the car'; return; }
            // pressed while driving (owner 2026-12-05 04:09: "kliknem na dugme, sada vozim auto i nista nije ucitalo"): the
            // read waits and starts by itself once the car stands still, instead of a note that is easy to miss
            if (codingHold()) { CV.waiting = true; CV.note = codingHold(); return; }
            CV.waiting = false; CV.note = null;
            let d;
            try { d = await reader(); } catch (e) { CV.note = 'The car\'s diagnostics did not open: ' + String((e && e.message) || e).slice(0, 80); return; }
            CV.note = null; CV.codes = null; CV.page = 0;
            // what was found before is asked again, the search goes on where it stopped (owner, 2026-12-09 00:03)
            CV.read = CODING.reader(d, log, { map: CODING.loadMap(ctx.dataDir), keep: (m) => CODING.saveMap(ctx.dataDir, m), away: codingHold, full: CV.full,
                carOn: () => ignition === true && !left, yieldTo: () => !!(lights && lights.writing) });
            const dump = await CV.read.run();
            // the car drove off, or was switched off: never read on the move, but nobody has to press it again at the next stop (owner, 2026-12-09 00:16)
            const why = CV.read.state.note;
            if (why === WAIT_STILL || why === WAIT_ON) { CV.waiting = true; CV.full = false; CV.read.state.note = null; CV.note = why; CV.dump = dump; return; }
            // the ignition on and a unit silent: kept, and asked again in 20 s, up to 5 times in a row; what was read is not lost
            if (CV.read.state.retry && (CV.tries = (CV.tries || 0) + 1) <= 5) { CV.retryAt = now() + 20000; CV.waiting = true; CV.full = false; }
            else if (!CV.read.state.retry) CV.tries = 0;
            // (a try that read nothing is no backup: only kept once something was read, or the tries are over)
            if (CV.waiting && !CV.read.state.found) { CV.dump = dump; return; }
            CV.saved = CODING.saveDump(ctx.dataDir, dump);
            if (!CV.saved) CV.note = 'Read, but the copy could not be saved in the app\'s folder';
            CV.list = CODING.listDumps(ctx.dataDir);
            CV.dump = dump;
            // what changed since the read before (owner 2026-12-10, start-stop: read, change it in a coding app, read again)
            CV.changes = CV.list.length > 1 ? CODING.diffDumps(CODING.loadDump(CV.list[1].file), dump) : null;
            if (CV.changes && CV.changes.length) log.info('coding read: changed since the read before: ' + CV.changes.map(CODING.changeLine).join('; '));
        }
        const act = {
            tab: (i) => go(i),
            help: () => { st.page = 'help'; },
            settings: () => { st.page = 'settings'; },
            back: () => { st.page = 'main'; },
            topic: (i) => { st.topic = i; },
            set: (k, v) => { settings.set(k, v, 'user'); if (k === 'demo' && v !== 'on') link(); if (k === 'demo' && v === 'on') stopAll('demo'); },
            stopAll: () => stopAll('Stop all'),
            lookAgain: () => { asked = true; if (search) search.again(); else link(); },
            region: (k) => { V.region = k; },
            outTab: (i) => { V.outTab = i; },
            outside: (k, v) => { V.outsideWant = Object.assign({}, V.outsideWant, { [k]: v }); settings.set('outsideWant', V.outsideWant, 'user'); },
            coding: () => { st.page = 'coding'; CV.list = CODING.listDumps(ctx.dataDir); },
            codingRead: () => { CV.tries = 0; CV.retryAt = 0; if (!CV.read || !CV.read.state.running) codingRead().catch((e) => { CV.note = String(e).slice(0, 90); }); },
            codingAsk: (on) => { CV.ask = !!on; },
            codingFull: () => { CV.tries = 0; CV.retryAt = 0; if (!CV.read || !CV.read.state.running) codingRead(true).catch((e) => { CV.note = String(e).slice(0, 90); }); },
            codingStop: () => { if (CV.waiting) { CV.waiting = false; CV.note = null; return; } if (CV.read) CV.read.stop(); },
            codingShow: () => {
                const dump = CV.dump || (CV.list[0] ? JSON.parse(require('fs').readFileSync(CV.list[0].file, 'utf8')) : null);
                if (!dump) return;
                CV.codes = CODING.codesOf(dump, P.QR_ROOM); CV.page = 0;
            },
            codingPage: (d) => { if (CV.codes) CV.page = Math.max(0, Math.min(CV.codes.length - 1, CV.page + d)); },
            codingClose: () => { if (CV.codes) CV.codes = null; else if (CV.ask) CV.ask = false; else { st.page = 'main'; } },
            // the lamps are read live whenever the Outside page is open, never a choice (owner 2026-12-01 22:16: "uvek pravo stanje")
            live: () => { V.live.on = true; readLive().catch(() => {}); },
            pause: () => {
                const p = presets[V.preset];
                V.paused = V.playAt != null ? Math.floor((now() - V.playAt) / PF.msOf(p, store)) % PF.BEATS : 0;
                V.playAt = null; V.run = null;
                if (lamps) lamps.stop();
            },
            demoOff: () => settings.set('demo', 'off', 'user'),
            modesOpen: (on) => { V.modesOpen = !!on; },
            // Saved looks (looks.js), in the Colour card's place: a tap puts a look on and picks its place
            schemesOpen: (on) => {
                V.schemesOpen = !!on;
                if (on) V.schemesMirror = G30.pairIndex(V.scene, V.regionColours) >= G30.pageSize;
            },
            schemesMirror: (on) => { if (V.schemesOpen) V.schemesMirror = !!on; },
            schemePick: (i) => {
                if (!V.schemesOpen || (!g30Ready() && !queueSchemes()) || (i >= G30.pageSize) !== V.schemesMirror) return;
                const scene = G30.make(i, V.scene.upper.bright);
                if (!scene) return;
                V.region = 'all'; V.looksSel = null;
                lookOn(i, { scene, regions: {} });
            },
            looksOpen: (on) => { V.looksOpen = !!on; V.looksNote = null; V.looksName = null; V.looksAsk = false; },
            looksPick: (i) => { V.looksSel = i; V.looksNote = null; lookOn(i); },
            // the cabin as it is now: over the place picked, else into the first empty one
            looksSave: () => {
                let i = V.looksSel;
                if (i == null) i = V.looks.indexOf(null);
                if (i == null || i < 0) { V.looksNote = 'All 8 places hold a look: pick one to save over'; return; }
                const was = V.looks[i], lk = LK.of(was ? was.name : 'Look ' + (i + 1), V.scene, V.regionColours, V.modes);
                if (!lk) return;
                V.looks[i] = lk; V.looksSel = i; keepLooks();
                V.looksNote = (was ? 'Схема обновлена — ' : 'Сохранено — ') + LK.displayName(lk, i);
            },
            looksRename: () => { const lk = V.looks[V.looksSel]; if (lk) V.looksName = { text: LK.displayName(lk, V.looksSel) }; },
            looksKey: (k) => { if (V.looksName) V.looksName = { text: LK.press(V.looksName.text, k) }; },
            looksNameSave: () => {
                const lk = V.looks[V.looksSel], name = V.looksName ? LK.nameOf(V.looksName.text) : '';
                if (lk && name) { lk.name = name; keepLooks(); }
                V.looksName = null;
            },
            looksNameCancel: () => { V.looksName = null; },
            looksDelete: () => { if (V.looks[V.looksSel]) V.looksAsk = true; },
            looksDeleteYes: () => { if (V.looks[V.looksSel]) { V.looks[V.looksSel] = null; keepLooks(); V.looksNote = null; } V.looksAsk = false; },
            looksDeleteNo: () => { V.looksAsk = false; },
            // BMW colours only (slots.js): every colour of ours given back first, then only the car's own menu is moved
            bmwOpen: (on) => { V.bmwOpen = !!on; V.bmwNote = null; },
            bmwOnly: (on) => {
                if (!!on === bmw) return;
                if (on) {
                    if (lights) openDoors.forEach((k) => lights.overlay('door|' + k, null));
                    chargeClear();
                    stopAll('BMW colours only');
                }
                bmw = !!on; V.bmwNote = null; V.bmwBinding = null;
                log.info('lights: BMW colours only ' + (bmw ? 'on, Lights writes no colour of its own' : 'off'));
                try { settings.set('bmwOnly', bmw, 'app'); } catch (e) { /* not saved */ }
            },
            bmwBind: () => {
                V.bmwNote = null;
                if (V.bmwBinding) { V.bmwBinding = null; return; }
                if (!bmw || allowed('ambient') || slots.busy || slots.error || !slots.slot || slots.slot <= 2) return;
                if (moving() !== false) { V.bmwNote = 'Уточнить цвет можно на стоянке.'; return; }
                V.bmwBinding = slots.slot;
            },
            bmwAssign: (position) => {
                const raw = V.bmwBinding;
                V.bmwBinding = null;
                if (!raw || !bmw || allowed('ambient') || slots.busy || slots.error || raw !== slots.slot || moving() !== false) {
                    V.bmwNote = 'Назначение не изменилось. Проверьте цвет на стоянке.';
                    return;
                }
                const order = G30.bindStock(settings.get('g30BmwOrder'), raw, position);
                if (!order) return;
                try { settings.set('g30BmwOrder', order, 'app'); V.bmwNote = null; }
                catch (e) { V.bmwNote = 'Не удалось сохранить назначение кнопки.'; }
            },
            bmwSlot: (n) => { if (!V.bmwBinding) { if (!bmw) act.bmwOnly(true); V.bmwNote = slots.pick(n); } },
            bmwBack: () => { if (!V.bmwBinding) V.bmwNote = slots.back(); },
            modes: (on) => { V.modes.on = !!on; keepModes(); if (on) modeColour(true); },
            modesCross: (on) => { V.modes.cross = !!on; keepModes(); },
            modeColour: (m, rgb) => { V.modes[m] = rgb; keepModes(); if (m === modeNow()) modeColour(true); },
            colour: (rgb) => setColour(rgb),
            // Custom: a palette instead of the tiles; the colour picked there is kept for next time
            customOpen: () => { V.customOpen = !V.customOpen; },
            customPick: (rgb) => { V.custom = rgb; try { settings.set('customColour', rgb, 'app'); } catch (e) { /* not saved */ } setColour(rgb); },
            // a region back to what All shows
            regionReset: (k) => { P.membersOf(k, lights && lights.lights.length ? lights.lights : null).forEach((m) => { delete V.regionColours[m]; sendRegion(m); }); },
            effect: (kind) => {
                // Fade starts from the colour on and one beside it in the list, the first place picked
                const more = {};
                if (kind === 'fade' && !(Array.isArray(V.scene.colours) && V.scene.colours.length >= 2)) more.colours = LK.fadeStart(V.scene.upper.rgb, P.COLOURS);
                if (kind === 'fade') V.fadeSel = 0;
                V.scene = Object.assign({}, V.scene, more, { kind: kind, own: false, g30: !!V.scene.g30 && kind === 'solid' }); sendScene();
            },
            // Fade's places: a tap picks one, a tap on the one picked takes it out (two stay), + adds one (five at most)
            fadeSlot: (i) => {
                const cs = (V.scene.colours || []).slice();
                if (i < cs.length) {
                    if (V.fadeSel === i && cs.length > 2) { cs.splice(i, 1); V.fadeSel = Math.min(i, cs.length - 1); }
                    else { V.fadeSel = i; return; }
                } else if (cs.length < 5) { cs.push(LK.fadeNext(cs, P.COLOURS)); V.fadeSel = cs.length - 1; }
                else return;
                const b = V.scene.upper.bright;
                V.scene = Object.assign({}, V.scene, { own: false, colours: cs, upper: { rgb: cs[0], bright: b }, lower: { rgb: cs[1], bright: b } }); sendScene();
            },
            speed: (n) => { if ([1, 2, 3].indexOf(n) >= 0) { V.scene = Object.assign({}, V.scene, { speed: n, own: false }); sendScene(); } },
            bright: (d) => {
                // a chosen region gets its own brightness (owner 2026-12-02 01:26): it keeps the colour it shows and
                // takes the step on its own; All sets every region
                if (V.region !== 'all') {
                    members().forEach((k) => {
                        const own = V.regionColours[k] || { rgb: V.scene.upper.rgb, bright: V.scene.upper.bright };
                        V.regionColours[k] = { rgb: own.rgb, bright: Math.max(10, Math.min(100, own.bright + d)) };
                        sendRegion(k);
                    });
                    return;
                }
                const b = Math.max(10, Math.min(100, V.scene.upper.bright + d));
                V.scene = Object.assign({}, V.scene, { own: false, upper: { rgb: V.scene.upper.rgb, bright: b }, lower: { rgb: V.scene.lower.rgb, bright: b } }); sendScene();
                Object.keys(V.regionColours).forEach((k) => { V.regionColours[k].bright = b; sendRegion(k); });
            },
            // (for now too: the drive mode colours stay on)
            carOwn: () => stopAll('the car\'s own colour', true),
            pick: (i) => { if (V.playAt == null) { V.preset = i; V.edit = false; V.paused = null; } },
            group: (g) => { if (V.playAt != null) return; V.group = g; presets = listOf(g); V.preset = 0; V.edit = false; V.paused = null; },
            // editing: a ready made show is copied into Yours first, then that copy is the one edited
            edit: () => {
                if (V.playAt != null) return;
                const p = presets[V.preset]; if (!p) return;
                if (p.ready) { PF.copy(p, store); V.group = 'Yours'; presets = listOf('Yours'); V.preset = store.mine.length - 1; PF.save(PFILE, store); }
                V.edit = !V.edit || p.ready;
            },
            done: () => { V.edit = false; PF.save(PFILE, store); },
            cell: (beat, fn) => { const p = presets[V.preset]; if (!p || p.ready) return; if (fn === 'amb') PF.ambNext(p, beat); else PF.toggle(p, beat, fn); PF.save(PFILE, store); },
            speed: (d) => { const p = presets[V.preset]; if (!p || V.playAt != null) return; PF.speedOf(p, store, d); PF.save(PFILE, store); },
            smooth: (on) => { const p = presets[V.preset]; if (!p || V.playAt != null) return; PF.setSmooth(p, store, on); PF.save(PFILE, store); },
            remove: () => {
                const p = presets[V.preset]; if (!p || p.ready || V.playAt != null) return;
                store.mine.splice(V.preset, 1); PF.save(PFILE, store);
                V.edit = false; V.preset = Math.max(0, V.preset - 1);
                if (!store.mine.length) { V.group = 'Party'; presets = listOf('Party'); V.preset = 0; }
            },
            play: () => {
                // Go on after a pause: the sequence turned so it starts at the beat it stopped on
                const p = presets[V.preset], from = V.paused || 0;
                if (!p || V.playAt != null) return;
                V.playAt = now() - from * PF.msOf(p, store); V.paused = null; V.note = null;
                // the stalk starts the Flash show played last (stalk.js)
                if (V.group === 'Flash') try { settings.set('stalkPreset', p.name, 'app'); } catch (e) { /* not kept */ }
                if (armed()) runShow(p, from);
            },
            stop: () => stopShow(),
        };
        /*
         * A show on the car. It is over when the car's run ends (lamps.js), not before: the page took "not running yet" for
         * "ended" while the run was still opening its session, so a show's cabin colour never came on and the cabin went dark
         * after it. The cabin's colour goes out with the beat's lamps, on the same link (lights.js step()).
         */
        async function runShow(p, from, byStalk) {
            const run = { from: from, ms: PF.msOf(p, store), stalk: !!byStalk };
            V.run = run;
            const mine = () => V.run === run, say = (t) => { if (mine()) V.note = t; };
            let cabin = null;
            try {
                await link();
                if (!lamps) { say('The car\'s diagnostics did not open' + (linkWhy ? ': ' + linkWhy : '')); return; }
                if (!lamps.kind) { say('Looking for the car\'s light functions...'); await findLamps(); }
                const why = allowed('lamps');
                if (!mine()) return;
                if (why) { say('Not started: ' + why); return; }
                V.note = null;
                if (p.pattern === 'fogSides') { await lamps.fogStrobe({ per: 3, rate: PF.rateOf(run.ms) }); return; }
                if (p.kind === 'flash') { await lamps.start({ lights: 'high', pattern: p.pattern, rate: PF.rateOf(run.ms) }); return; }
                const beats = p.beats.slice(from).concat(p.beats.slice(0, from));
                if (!comfort && !bmw && lights.lights.length && (p.kind === 'flow' || (p.amb && p.amb.some(Boolean)))) {
                    const rgb = V.scene.upper.rgb;
                    cabin = (b) => {
                        const k = (b + from) % PF.BEATS, c = PF.ambAt(p, k), w = PF.flowW(k);
                        return lights.step(p.kind === 'flow' ? (l) => ({ rgb: rgb, bright: Math.round(100 * CARV.flowAt(CARV.lightU(l), w)) })
                            : () => (c ? { rgb: c, bright: 100 } : { rgb: [0, 0, 0], bright: 0 }), 2);
                    };
                }
                await lamps.play(beats, { beatMs: run.ms, loops: 10, cabin: cabin });
            } catch (e) { log.warn('show: ' + e); say('The show stopped: ' + String((e && e.message) || e).slice(0, 80)); } finally {
                if (cabin) lights.stepsDone();
                if (mine()) { V.run = null; V.playAt = null; }
            }
        }
        // safeguards beside Stop all: leaving the app stops a show, and so does the car moving (lamps.js also stops a run
        // after 30 s by itself, and the car switches each flash off on its own). The ambient colour stays on.
        /*
         * The high beam flashes from the stalk (stalk.js; owner yes 2026-12-08, Q21 item 2): off until a number of pulls is set.
         * N quick pulls while parked start the Flash show last played (else the first); the stalk held 2 s stops it. Read
         * every 100 ms, only once the setting is on; the same gates as a show from the page (allowed: parked, not left).
         */
        const { Stalk } = require('./stalk');
        let stalk = null, stalkWatch = false;
        const stalkPulls = () => { const n = Number(settings.get('stalkFlash')); return n >= 2 && n <= 5 ? n : 0; };
        const flasherOn = (v) => { const x = v && v.statusMainBeam_headlightFlasher, y = x && typeof x === 'object' ? (x.name !== undefined ? x.name : x.value) : x; return y === 1 || y === 'EIN' || y === true; };
        function stalkSay(r) {
            if (r === 'stop') { if (V.run && V.run.stalk) { stopShow('the stalk was held'); stalk.running(false, now()); } return; }
            if (r !== 'start' || V.run || V.playAt != null || !armed()) return;
            const why = allowed('lamps');
            if (why) { log.info('lights: stalk pulls seen, not started: ' + why); return; }
            const flash = listOf('Flash'), name = settings.get('stalkPreset'), p = flash.filter((q) => q.name === name)[0] || flash[0];
            if (!p) return;
            log.info('lights: ' + stalk.pulls + ' pulls of the stalk: ' + p.name);
            V.playAt = now(); V.paused = null; stalk.running(true, now());
            runShow(p, 0, true).then(() => stalk.running(false, now()));
        }
        function stalkSetup() {
            const n = stalkPulls();
            if (!n) { stalk = null; return; }
            if (!stalk || stalk.pulls !== n) stalk = new Stalk({ pulls: n });
            if (stalkWatch) return;
            stalkWatch = true;
            ctx.signals.watch('de.bmw.infotainment.vehicle.Vehicle2', '1', {
                statusLightStatus: (v) => { if (stalk && stalkPulls()) stalkSay(stalk.feed(flasherOn(v), now())); },
            }, log, { pollMs: 100 }).catch((e) => { stalkWatch = false; log.warn('stalk: ' + e); });
        }
        stalkSetup();
        settings.onChange(() => stalkSetup());
        // a car that never says its state (F316): left after 15 minutes without driving or anyone using the app
        const silent = new Silent(now());
        const silentLeft = (l) => {
            if (park.sealed) l = true;
            if (l === left) return;
            left = l;
            log.info(l ? 'lights: the car says no vehicle state and was not driven or used for 15 minutes: counted as left' : 'lights: in use again');
        };
        setInterval(safe('silent car', () => {
            if (vstate !== null) return;
            const t = now();
            if (shown || moving() || V.run) silent.use(t);
            silentLeft(silent.left(t));
        }), 1000);
        ui.onVisible((name, on) => {
            if (name !== 'MAIN') return;
            shown = !!on;
            if (!shown) V.bmwBinding = null;
            if (on && vstate === null) { silent.use(now()); silentLeft(false); }
            if (on) {
                frontSoon(500);
                if (armed()) link();
                if (savedG30() && !left) requestSpeed();
            }
            if (!on) stopShow('the app left the screen');
        });
        // a show started standing still stops when the car moves, and when its speed stops coming (F342)
        setInterval(safe('show guard', () => { if (V.run && armed() && moving() !== false) stopShow(moving() ? 'the car moves' : still.why()); }), 500);
        ui.onClick('BTN_PAGE', () => go(st.tab + 1));
        ui.onClick('BTN_PREV', () => go(st.tab - 1));
        ui.onClick('BTN_SETTINGS', () => { st.page = st.page === 'settings' ? 'main' : 'settings'; });
        ctx.onTab((i) => {
            const pick = UI.menuPick(P.TABS, i);
            if (pick === 'help' || pick === 'settings') st.page = pick; else if (pick >= 0) go(pick);
        });
        /*
         * The app starts with the head unit (app.json autostart; owner 2026-12-09 21:14: the drive mode colours came on only
         * once Lights was opened, and every other app followed a colour the cabin did not have). Then the link to the body
         * controller opens at once only when there is something to put on: a colour kept or the drive mode colours. Else it
         * opens when the app is opened, a door opens with Open door red, or a charge shows, as before.
         */
        if (armed() && (V.ours || V.modes.on)) link();

        function values(t) {
            // V.scene is the desired look. Do not mark a queued or
            // rejected favourite as current just because it was saved.
            const group = V.ours && V.scene.g30 && !Object.keys(V.regionColours).length;
            const pending = group && (restorePending || !lights || lights.scene !== V.scene ||
                lights._starting || lights._startPending || lights.held || lights.error);
            const note = pending && (!armed() ? 'В деморежиме доступен только просмотр.' :
                left ? 'Автомобиль закрыт.' : comfort ? 'Подсветкой управляет Comfort.' :
                !lights ? 'Подключаемся к блоку подсветки…' :
                !g30Ready() ? 'Ищем 19 модулей подсветки G30…' :
                (restorePending || lights._starting || lights._startPending) && lights.startNote ? lights.startNote :
                lights.error && /TEMPORARILY_NOT_ACCEPTED|BUSY/i.test(lights.error) ? 'Канал BDC занят. Цвет не подтверждён.' :
                lights.error ? 'Нет подтверждения от блока подсветки.' :
                lights.startNote || 'Проверяем подсветку…');
            const p = presets[V.preset] || presets[0];
            const beatF = V.playAt != null || !armed() ? ((t - (V.playAt || t0)) / PF.msOf(p, store)) % PF.BEATS : 0, beat = Math.floor(beatF);
            return {
                armed: armed(), moving: usingDemo() ? false : moving(), presets: presets, preset: V.preset, beatF: beatF, smoothOf: (q) => PF.smoothOf(q, store), msOf: (q) => PF.msOf(q, store), group: V.group, edit: V.edit, mineCount: store.mine.length, playing: V.playAt != null, beat: beat, flash: V.flash,
                ambient: { state: lights ? lights.state : null, n: lights ? lights.lights.length : 0, blind: !!(lights && lights.blind), lights: lights ? lights.lights : [], scene: V.scene, ours: !!V.ours && armed(), error: V.ours && lights ? lights.error : null, hung: !V.ours && !!settings.get('frontHung'), looking: !!(search && search.busy), comfort: comfort && armed() },
                carAmbient: carAmbient, bmw: { on: bmw,
                    g30: settings.get('g30DoorV4') === true || G30.matches(settings.get('lightsKnown')),
                    order: settings.get('g30BmwOrder'), binding: V.bmwBinding, open: !!V.bmwOpen || bmw, slot: slots.slot, before: slots.before, busy: slots.busy, error: slots.error, note: V.bmwNote || null }, modes: V.modes, modesOpen: !!V.modesOpen, mode: modeNow(), modeLast: V.modeLast || null, modeLink: lights ? null : linkWhy,
                fadeSel: V.fadeSel || 0,
                start: V.schemesOpen ? { verified: !!(lights && lights.startVerified),
                    busy: !!(lights && (lights._starting || lights._startTest)), pending: !!pending, note: note || (lights && lights.startNote) } : null,
                schemesOpen: !!V.schemesOpen, schemesMirror: !!V.schemesMirror, schemesReady: !!V.schemesOpen && g30Ready(),
                schemesQueue: !!V.schemesOpen && queueSchemes(),
                looks: { open: !!V.looksOpen, list: V.looks, sel: V.looksSel, note: V.looksNote || note || null, name: V.looksName || null, ask: !!V.looksAsk,
                    on: V.looks.map((lk) => !pending && !!lk && LK.same(lk, V.scene, V.regionColours, V.modes)) }, modeRaw: driveMode.now(), region: V.region, regionColours: V.regionColours, paused: V.paused, outsideWant: V.outsideWant, outside: {}, live: V.live, outTab: V.outTab || 0,
                coding: { state: CV.read ? CV.read.state : null, changes: CV.changes || null, note: CV.note, waiting: !!CV.waiting, saved: CV.saved, list: CV.list, codes: CV.codes, page: CV.page, ask: !!CV.ask },
                lamps: { kind: lamps ? lamps.kind : null, running: (lamps && lamps.running) || (V.run ? 'sequence' : null), note: V.note || (lamps ? lamps.note : null), noteType: V.note ? 'warn' : lamps ? lamps.noteType : null },
            };
        }

        V.group = 'Party'; V.edit = false;

        if (ctx.onTouch) ctx.onTouch(() => { UI.frameWake(); return false; });

        const keys = Object.keys(P.DEFAULTS);
        let last = 0;
        async function render() {
            const t = now(), fps = UI.frameFps(val('fps'), t);
            if (t >= last && t - last < 1000 / fps - 4) return;      // (t before last: the clock was set back)
            last = t;
            keys.forEach((k) => { st.settings[k] = val(k); });
            st.demo = usingDemo(); st.now = t;
            st.status = armed() ? 'LIVE' : 'DEMO'; st.statusColor = armed() ? 'ok' : 'warm';
            // draw only what changed (D36): the page's state and the view (regions, the show playing)
            const sig = UI.frameSig([st.page, st.tab, st.topic, st.settings, st.status, st.demo, V, comfort, [bmw, slots.slot, slots.busy, slots.error, slots.before, carAmbient], lights && [lights.state, lights.lights.length, lights.error, lights.startNote, lights._starting,
                lights._startPending, lights.held, lights.scene === V.scene, restorePending], driveMode.now(), !!(search && search.busy), lamps && [lamps.running, lamps.note]], ['live']);
            if (!UI.frameDue(sig, t)) return;
            const cv = UI.zoom(ctx.canvas(UI.RW, UI.RH));
            if (cv.chrome) cv.chrome.tabs = UI.menu(P.TABS, st.tab, st.page);
            P.draw(cv, values(t), st, (t - t0) / 1000, act);
            UI.frameDrawn(cv, sig, t);
            await ui.image('MAIN_GFX', cv);
        }
        ctx.loop('MAIN', 60, render);   // the most; render() paces itself (UI.frameFps)
        process.on('exit', () => { try { if (lamps && lamps.running) lamps.stop(); if (lights) lights.stop(); } catch (e) { /* leaving */ } });
        log.info('Lights started' + (armed() ? '' : ', demo'));
    },
};
mgu.run(app);
