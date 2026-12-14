// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Datalog model: the values now (from the car or the demo), their recent history, the run logs and what the
 * screen shows. main.js feeds it from the car; the PC preview (tools/datalog_preview.js) runs it on demo data.
 *
 *   const m = new Model({ settings, dataDir, log, demo: () => bool });
 *   m.live                      the car's values, main.js writes them (see FIELDS)
 *   m.carSample(tMs, d)         a speed / rpm sample from the car (times the run)
 *   m.tick(tMs)                 every 50 ms: demo step, standstill clock, history
 *   m.v                         the values shown now (demo or live)
 *   m.log()                     the run log shown (the demo's is in memory only, never saved)
 *   m.limits()                  the Bottleneck shown (what holds the car back under hard load; the demo's in memory only)
 *   m.clipRec                   the last minute, kept in memory while Clip recording is on and saved on a hard event (T58)
 *   m.clips()                   the saved clips shown (the demo's in memory only)
 *   m.lights                    the start lights of the Runs page (startlights.js)
 *   m.laps(), m.lapNow()        the lap timer shown (laps.js; the demo's in memory only) and its clock now
 *   m.lapSpeed(kmh), m.lapPosition(lat, lon)   the car's speed and position for it: the position is kept nowhere else
 *   m.slide()                   the slip angle and the slides shown (slide.js; the demo's in memory only)
 *   m.v.slip, m.v.wheels, m.v.power   degrees sideways (+ nose left), km/h per wheel, kW at the engine (null: unknown)
 *   m.ui                        page, view ('main' | 'help' | 'settings'), help topic, Log and Compare choices
 */
const fs = require('fs');
const path = require('path');
const M = require('./maths');
const { RunLog } = require('./runs');
const { Demo, seedRuns } = require('./demo');
const { PullLog } = require('./dyno');
const { Bottleneck } = require('./bottleneck');
const { StartLights } = require('./startlights');
const { Slide, Quiet } = require('./slide');
const { Laps } = require('./laps');
const { LapDemo } = require('./lapdemo');
function need(local, repo) {
    try { return require(local); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; return require(repo); }
}
const E = need('./garage_engine', '../../lib/engine');
const U = need('./garage_units', '../../lib/units');
const W = need('./garage_warmup', '../../lib/warmup');
const Clip = need('./garage_clip', '../../lib/clip');

/** The values the pages use. Temperatures °C, pressures bar absolute (kPa for the air), speed km/h, wastegate % open. */
const FIELDS = ['speed', 'rpm', 'torque', 'gear', 'oil', 'coolant', 'gearbox', 'outside', 'intake', 'charge', 'manifold',
    'ambient', 'kPa', 'boost', 'boostTarget', 'egt', 'pedal', 'wastegate', 'wgDuty', 'boost2', 'wastegate2', 'knock', 'lambda', 'rail', 'steer', 'gLong', 'gLat', 'yaw', 'ethanol',
    'coolantTarget', 'thermostat', 'fan', 'fanRpm'];
/** A petrol engine's cooling from the engine unit (T102, dme.js COOL). */
const COOLING = ['coolantTarget', 'thermostat', 'fan', 'fanRpm'];
const HIST = ['kPa', 'intake', 'outside', 'charge', 'boost', 'manifold', 'ambient', 'oil', 'coolant', 'gearbox', 'speed', 'wastegate', 'boost2', 'wastegate2'];
/**
 * What a demo car reports (lib/engine.js DEMO_CARS): an electric car no engine values at all (no boost, no engine
 * temperatures, no torque from an engine unit, so no Dyno); a diesel no wastegate (its turbo has variable vanes);
 * only a V8 with two engine units bank 2's boost and wastegate.
 */
function demoHas(p, k) {
    // the demo never shows an ethanol share: it shows the calculator, as a car without the sensor (I49)
    if (k === 'ethanol') return false;
    if (!p) return true;
    if (p.engine === false) return ['speed', 'gear', 'outside', 'tyres', 'tyreTemp', 'coolant', 'position'].indexOf(k) >= 0;
    if (COOLING.indexOf(k) >= 0) return !!p.petrol;
    if (k === 'wastegate' || k === 'wgDuty') return p.ewg !== false;
    if (k === 'boost2' || k === 'wastegate2') return p.units === 2 && (k === 'boost2' || p.ewg !== false);
    return true;
}
const N1 = 60, N10 = 120;            // 60 s at 1 a second, 10 min at one every 5 s
/** A boost or boost target reading worth keeping (bar): a stray value never stretches the scale for good. */
function barOk(x) { return typeof x === 'number' && isFinite(x) && x > 0.2 && x < 4; }

class Model {
    constructor(o) {
        this.o = o || {};
        this.settings = this.o.settings;
        this.live = { tyres: { p: {}, t: {}, target: {} } };
        // steering and sideways g that stopped coming: gone once quiet through a turn (F302)
        this.quiet = { steer: new Quiet(), gLat: new Quiet() };
        this.v = { tyres: { p: {}, t: {}, target: {} } };
        this.real = new RunLog({
            file: this.o.dataDir ? path.join(this.o.dataDir, 'datalog_runs.json') : null,
            length: () => this.setting('runLength'), rollout: () => this.setting('rollout') === true, window: () => this.ownWindow(), air: () => this.v, log: this.o.log, onLaunch: (t) => (this.isDemo() ? null : this.lights.launch(t)),
        });
        this.lights = new StartLights();
        this.realDyno = new PullLog({ file: this.o.dataDir ? path.join(this.o.dataDir, 'datalog_dyno.json') : null, air: () => this.v, log: this.o.log, hybrid: () => !!this.car().hybrid });
        this.demoDyno = null;
        // the last minute (T58, I48): nothing is kept while Clip recording is Off (the default)
        const clipOn = (demo) => () => this.setting('clipRec') === 'on' && this.isDemo() === demo;
        this.clipStore = new Clip.Store({ file: this.o.dataDir ? path.join(this.o.dataDir, 'datalog_clips.json') : null, log: this.o.log });
        this._clipRec = () => new Clip.Recorder({ store: this.clipStore, on: clipOn(false) });
        this.clipRec = this._clipRec();
        this.demoClipRec = new Clip.Recorder({ store: new Clip.Store({}), on: clipOn(true) });
        this.demoLog = null;
        this.demoLimits = null;
        // the hard stretches the Bottleneck page judges, kept over drives (T36)
        this.limitsFile = this.o.dataDir ? path.join(this.o.dataDir, 'datalog_limits.json') : null;
        let kept = [];
        if (this.limitsFile) { try { kept = JSON.parse(fs.readFileSync(this.limitsFile, 'utf8')).pulls || []; } catch (e) { /* none yet */ } }
        this.realLimits = new Bottleneck({ pulls: kept });
        this.limitsN = kept.length; this.limitsT = 0;
        this.demo = null;
        this.wasDemo = null;
        this.h1 = {}; this.h10 = {}; this.seq1 = 0; this.seq10 = 0; this.t1 = 0; this.t10 = 0;
        HIST.forEach((k) => { this.h1[k] = []; this.h10[k] = []; });
        this.cold = null;            // tyre pressures when this session started
        this.warmTrack = W.tracker(); this.tW = 0;   // how fast oil, coolant and gearbox warm (the Warm-up page's minutes)
        // what this car reports (owner rule, 2026-11-26 18:21: show only what the car supports), remembered in the data folder
        this.carFile = this.o.dataDir ? path.join(this.o.dataDir, 'datalog_car.json') : null;
        this.seen = {};
        let kept0 = {};
        if (this.carFile) { try { kept0 = JSON.parse(fs.readFileSync(this.carFile, 'utf8')) || {}; } catch (e) { /* a new car */ } }
        (kept0.seen || []).forEach((k) => { this.seen[k] = true; });
        // the highest boost target and boost this car showed, kept between drives (T32), so an Auto boost scale does not
        // start at the engine's figure again at every start; the demo keeps its own, in memory only
        const sc = kept0.scales || {};
        this.peak = { real: { target: barOk(sc.boostTarget) ? sc.boostTarget : 0, boost: barOk(sc.boost) ? sc.boost : 0 }, demo: { target: 0, boost: 0 } };
        this.peakSaved = { target: this.peak.real.target, boost: this.peak.real.boost };
        // how far the car is sideways (T75): what it learned of the signals is kept with the car, the slides in a file
        this.slidesFile = this.o.dataDir ? path.join(this.o.dataDir, 'datalog_slides.json') : null;
        let slides = [];
        if (this.slidesFile) { try { slides = JSON.parse(fs.readFileSync(this.slidesFile, 'utf8')).slides || []; } catch (e) { /* none yet */ } }
        this.tapesFile = this.o.dataDir ? path.join(this.o.dataDir, 'datalog_slide_tapes.json') : null;
        let tapes = [];
        if (this.tapesFile) { try { tapes = JSON.parse(fs.readFileSync(this.tapesFile, 'utf8')).tapes || []; } catch (e) { /* none yet */ } }
        this.realSlide = new Slide({ saved: kept0.slide, tapes: tapes, list: slides.filter((s) => s && typeof s.at === 'number' && typeof s.peak === 'number') });
        this.slideKept = JSON.stringify(this.realSlide.learned()); this.slideLast = this.realSlide.list[this.realSlide.list.length - 1];
        this.demoSlide = null;
        // the lap timer (T96): its own clock, which never jumps when the head unit sets its time
        this.mono = this.o.mono || Date.now;
        this.realLaps = new Laps({ file: this.o.dataDir ? path.join(this.o.dataDir, 'datalog_laps.json') : null, log: this.o.log });
        this.demoLaps = null; this.lapDemo = null;
        // the roads under the track (lapmap.js): a map pack in Datalog's maps/ or the HUD's (its speed limit pack)
        const LM = require('./lapmap'), dd = this.o.dataDir;
        this.lapMap = new LM.LapMap({ log: this.o.log, dirs: [path.join(__dirname, 'maps'), dd ? path.join(dd, 'maps') : null,
            path.join(__dirname, '..', 'p96_hud', 'maps'), path.join(__dirname, '..', 'p96_hud', 'data', 'maps')].filter(Boolean) });
        this.gTrail = [];
        this.ui = { page: 'Now', view: 'main', topic: 0, logSession: 0, logOff: 0, logRun: null, cmpA: null, cmpB: null };
    }

    /**
     * Does this car report value k (a FIELDS name, or 'tyres', 'tyreTemp')? Seen once, it stays (the file keeps it); the
     * demo shows everything. The pages show a card, a chart line, a tab or a setting only when it does.
     */
    has(k) {
        if (k === 'slip') return ['yaw', 'gLat', 'steer', 'speed'].every((q) => this.has(q));
        if (k === 'power') return this.has('torque') && this.has('rpm');
        return this._has(k);
    }
    _has(k) { return this.isDemo() ? demoHas(this.car(), k) : !!this.seen[k]; }
    /** The engine the pages draw: the demo car of Settings, else what the car answered (lib/engine.js, engine.json). */
    car() {
        if (this.isDemo()) return E.demoCar(this.setting('demoCar'));
        const now = Date.now();
        if (!this._car || now - this._carAt > 5000) { this._car = E.profile(this.o.facts ? this.o.facts() : {}); this._carAt = now; }
        return this._car;
    }
    _see(v) {
        let added = false;
        const mark = (k) => { if (!this.seen[k]) { this.seen[k] = true; added = true; } };
        FIELDS.forEach((k) => { if (typeof v[k] === 'number' && isFinite(v[k])) mark(k); });
        const ty = v.tyres || {};
        if (ty.p && M.WHEELS.some((w) => typeof ty.p[w] === 'number')) mark('tyres');
        if (ty.t && M.WHEELS.some((w) => typeof ty.t[w] === 'number')) mark('tyreTemp');
        if (v.wheels) mark('wheels');
        if (added) this._saveCar();
    }
    _saveCar() {
        if (!this.carFile) return;
        const r = this.peak.real;
        this.peakSaved = { target: r.target, boost: r.boost };
        try { fs.writeFileSync(this.carFile, JSON.stringify({ v: 1, seen: Object.keys(this.seen), scales: { boostTarget: r.target, boost: r.boost }, slide: this.realSlide ? this.realSlide.learned() : undefined })); } catch (e) { if (this.o.log) this.o.log.warn('car: ' + e.message); }
    }
    /** The highest boost target and boost so far: the car's (kept in datalog_car.json) or the demo's. */
    _peak() {
        const demo = this.isDemo(), pk = demo ? this.peak.demo : this.peak.real, v = this.v || {};
        if (barOk(v.boostTarget)) pk.target = Math.max(pk.target, v.boostTarget);
        if (barOk(v.boost)) pk.boost = Math.max(pk.boost, v.boost);
        // written only when a peak grew by 0.05 bar or more: a few writes over the car's life, never one per frame
        if (!demo && (pk.target >= this.peakSaved.target + 0.05 || pk.boost >= this.peakSaved.boost + 0.05)) this._saveCar();
        return pk;
    }

    setting(k) {
        const v = this.settings && this.settings.get(k);
        return v === undefined || v === null ? DEFAULTS[k] : v;
    }
    /** The driver's own speed window [from, to] km/h from Settings (I101), or null while it is Off. */
    ownWindow() { return M.ownWindow(this.setting('winFrom'), this.setting('winTo')); }
    /**
     * The boost target the pages mark (F65): the setting when it is set (above 0), else the highest target the car's
     * engine unit asked for so far (DID 4AB0, kept between drives), else the engine's own figure (a demo car's, 1.45 bar for a B48).
     */
    boostTarget() {
        const set = Number(this.setting('boostTarget'));
        const pk = this._peak();
        if (set > 0) return set;
        if (pk.target) return Math.round(pk.target * 100) / 100;
        const c = this.isDemo() ? E.demoCar(this.setting('demoCar')) : this.car && this.car();
        return c && c.boost && c.id !== 'b48' ? Math.round((c.boost - 0.05) * 20) / 20 : 1.45;
    }
    /** The boost ring's top: the Boost scale setting, else the engine's, grown to hold the target and the boost seen. */
    boostTop() {
        const target = this.boostTarget();
        return E.limits(this.car(), (k) => this.setting(k), { boostTarget: target, boost: this._peak().boost || undefined }).boostMax;
    }
    /** The power dial's top in kW: what this engine makes, grown to hold what it has shown, else 200. */
    powerTop() {
        const c = this.car() || {}, p = num(this.v.power) || 0;
        this.powerSeen = Math.max(this.powerSeen || 0, p);
        return Math.max(c.power || 200, this.powerSeen) * 1.05;
    }
    /** Demo data on (the setting, D26): never by itself. */
    isDemo() { return !!(this.o.demo && this.o.demo()); }
    /** The car answers (or the demo runs): LIVE in the header, else WAIT. */
    isLive() { return this.isDemo() || !!(this.o.live && this.o.live()); }
    log() { return this.isDemo() && this.demoLog ? this.demoLog : this.real; }
    /** The clip recorder shown: the demo's (in memory only) or the car's. */
    clipRecorder() { return this.isDemo() ? this.demoClipRec : this.clipRec; }
    clips() { return this.clipRecorder().store.clips; }

    _demoOn(t) {
        const car = E.demoCar(this.setting('demoCar'));
        if (this.demo && this.demo.car !== car) { this.demo = null; this.peak.demo = { target: 0, boost: 0 }; HIST.forEach((k) => { this.h1[k].length = 0; this.h10[k].length = 0; }); }
        if (!this.demo) {
            this.demo = new Demo(7, t, null, car);
            this.demoLog = new RunLog({ file: null, length: () => this.setting('runLength'), rollout: () => this.setting('rollout') === true, window: () => this.ownWindow(), air: () => this.v, onLaunch: (x) => this.lights.launch(x) });
            this.demoSlide = new Slide({ saved: { yaw: 1, lat: 1, wheel: 0.0625 } });
            this.demoDyno = new PullLog({ file: null, air: () => this.v });
            this.demoLimits = new Bottleneck({ petrol: !car.diesel });
            seedRuns(this.demoLog, this.setting('runLength'), t, this.demoDyno, car, this.demoLimits);
            this.demo.last = null;
            this.demo.skids = true;          // the Drift page's demo story, not in the seeded runs
        }
        if (!this.demoLaps) { this.demoLaps = new Laps({}); this.lapDemo = new LapDemo(this.demoLaps, t); }
        this.demo.runLen = this.setting('runLength');
    }

    laps() { return this.isDemo() && this.demoLaps ? this.demoLaps : this.realLaps; }
    lapNow() { return this.isDemo() && this.demoLaps ? this.lastT : this.mono(); }
    lapSpeed(kmh) { this.realLaps.speed(this.mono(), kmh); }
    lapPosition(lat, lon) {
        if (!this.seen.position) { this.seen.position = true; this._saveCar(); }
        this.realLaps.position(this.mono(), lat, lon);
    }
    slide() { return this.isDemo() && this.demoSlide ? this.demoSlide : this.realSlide; }
    dyno() { return this.isDemo() && this.demoDyno ? this.demoDyno : this.realDyno; }
    limits() {
        if (this.isDemo() && this.demoLimits) return this.demoLimits;
        this.realLimits.petrol = !this.car().diesel;
        return this.realLimits;
    }
    /** Once a second: the values now into the Bottleneck; a new hard stretch is saved. */
    _limitsFeed(t) {
        if (t - this.limitsT < 1000) return;
        this.limitsT = t;
        const bn = this.limits();
        bn.feed(Object.assign({ t: t }, this.v));
        if (bn === this.realLimits && bn.pulls.length !== this.limitsN) {
            this.limitsN = bn.pulls.length;
            if (this.limitsFile) { try { fs.writeFileSync(this.limitsFile, JSON.stringify({ v: 1, pulls: bn.saved() })); } catch (e) { if (this.o.log) this.o.log.warn('limits: ' + e.message); } }
        }
    }
    /**
     * The pull the Dyno page shows: the widest (most rpm) of this session's pulls, the newest of equals; else the
     * last one ever.
     */
    shownPull() {
        const ps = this.dyno().pulls, now = this.lastT || Date.now();
        let best = null;
        ps.forEach((p) => { if (now - p.at < 2 * 3600 * 1000 && (!best || p.to - p.from >= best.to - best.from - 100)) best = p; });
        return best || this.dyno().last;
    }

    /** A speed / rpm sample from the car: times the run and the dyno pulls (ignored while the demo runs). */
    carSample(t, d) {
        if (this.isDemo()) return;
        this._clock();
        this.real.sample(t, d);
        this.realDyno.feed(t, d);
    }

    /** The head unit's clock was set (o.clockSet): what was being timed is thrown away, the histories go on from now. */
    _clock() {
        if (!this.o.clockSet || !this.o.clockSet()) return;
        if (this.o.log) this.o.log.info('the clock was set' + (this.real.state === 'run' ? ': the run going on is thrown away' : ''));
        this.real.reset();
        this.realSlide.cut();
        this.lights.cancel();
        this.clipRec = this._clipRec();
        this.warmTrack.reset();
        this.t1 = this.t10 = this.tW = 0;
    }

    tick(t) {
        t = t == null ? Date.now() : t;
        this._clock();
        this.lastT = t;
        const demo = this.isDemo();
        if (demo !== this.wasDemo) {
            this.wasDemo = demo; this.cold = null;
            HIST.forEach((k) => { this.h1[k].length = 0; this.h10[k].length = 0; });
            this.warmTrack.reset();
        }
        if (demo) {
            this._demoOn(t);
            this.lapDemo.tick(t);
            this.demo.lights = this.lights.phase === 'go' ? 'go' : this.lights.busy ? 'wait' : null;
            this.v = this.demo.sample(t);
            this._derive(t);
            this.demoLog.sample(t, this.v);
            this.demoLog.idle(t);
            this.demoDyno.feed(t, this.v);
            this.demoClipRec.feed(t, this.v);
        } else {
            const L = this.live, v = { demo: false, tyres: L.tyres };
            FIELDS.forEach((k) => { v[k] = L[k]; });
            v.gearGuessed = !!L.gearGuessed;
            if (v.manifold != null && v.ambient != null) v.boost = M.boost(v.manifold, v.ambient);
            // the car's own boost on the bus (FES displayBoostPressure, as upstream Redline reads it) when the engine
            // unit's reads have none: pushed by the car, no read needed (F109)
            else if (typeof L.busBoost === 'number' && Date.now() - (L.busBoostT || 0) < 2000) v.boost = L.busBoost;
            if (!(Date.now() - (L.yawT || 0) < 1000)) v.yaw = undefined;
            const now = Date.now();
            ['steer', 'gLat'].forEach((k) => {
                const q = this.quiet[k];
                q.seen(L[k + 'T']); q.yaw(v.yaw);
                if (q.gone(now)) v[k] = undefined;
            });
            v.wheelsRaw = Date.now() - (L.wheelsT || 0) < 1500 ? L.wheelsRaw : null;
            // the car's own torque split to the rear in % (xdview.js rearShare), stale after 10 s
            v.rearShare = typeof L.rearShare === 'number' && Date.now() - (L.rearShareT || 0) < 10000 ? L.rearShare : null;
            this.v = v;
            this._derive(t);
            this._see(v);
            this.real.idle(t);
            this.clipRec.feed(t, v);
        }
        this.lights.tick(t, this.log().state === 'ready', this.v.pedal);
        this._limitsFeed(t);
        // tyre pressures when the session started: the first full set
        const p = this.v.tyres && this.v.tyres.p;
        if (!this.cold && p && M.WHEELS.every((k) => typeof p[k] === 'number')) this.cold = Object.assign({}, p);
        // the warm-up pace: once a second
        if (t - this.tW >= 1000) { this.tW = t; this.warmTrack.feed(t, this.v); }
        // history: one a second for 60 s, one every 5 s for 10 min
        if (t - this.t1 >= 1000) {
            this.t1 = t; this.seq1++;
            HIST.forEach((k) => { const a = this.h1[k]; a.push(num(this.v[k])); if (a.length > N1) a.shift(); });
        }
        if (t - this.t10 >= 5000) {
            this.t10 = t; this.seq10++;
            HIST.forEach((k) => { const a = this.h10[k]; a.push(num(this.v[k])); if (a.length > N10) a.shift(); });
        }
    }

    /** What is worked out from the values now: power, the slip angle with its slides, the wheels, the g dot's trail. */
    _derive(t) {
        const v = this.v, s = this.slide();
        v.power = num(v.torque) !== null && num(v.rpm) !== null ? Math.max(0, v.torque * v.rpm / 9549.3) : null;
        const bw = this.isDemo() ? 'bankDemo' : 'bankReal';
        if (!this[bw]) this[bw] = new M.BankWatch();
        v.banksApart = num(v.boost2) === null ? null : this[bw].feed(t, v.boost, v.boost2);
        // when the car's turn rate came: a hole in it makes a slide doubtful (T416); the demo has none
        const yawAt = s === this.realSlide && this.live && typeof this.live.yawT === 'number' ? this.live.yawT : undefined;
        s.feed(t, { speed: v.speed, yaw: v.yaw, gLat: v.gLat, steer: v.steer, wheels: v.wheelsRaw, yawAt: yawAt });
        v.slip = s.now ? s.now.angle : null;
        v.wheels = s.wheels(v.wheelsRaw);
        if (num(v.gLong) !== null || num(v.gLat) !== null) this.gTrail.push([num(v.gLat) || 0, num(v.gLong) || 0]);
        while (this.gTrail.length > 30) this.gTrail.shift();
        if (s !== this.realSlide) return;
        const last = s.list[s.list.length - 1], now = JSON.stringify(s.learned());
        if (last !== this.slideLast) {
            this.slideLast = last;
            if (this.slidesFile) { try { fs.writeFileSync(this.slidesFile, JSON.stringify({ v: 1, slides: s.list })); } catch (e) { if (this.o.log) this.o.log.warn('slides: ' + e.message); } }
            if (this.tapesFile) { try { fs.writeFileSync(this.tapesFile, JSON.stringify({ v: 1, tapes: s.tapes })); } catch (e) { if (this.o.log) this.o.log.warn('slide tapes: ' + e.message); } }
        }
        // the directions settle once; the wheels' scale and the steering ratio are written again only when one moved by 1 % or more
        const was = JSON.parse(this.slideKept), is = s.learned();
        const moved = (a, b) => !a !== !b || (!!a && Math.abs(b / a - 1) > 0.01);
        if (now !== this.slideKept && (was.yaw !== is.yaw || was.lat !== is.lat || was.form !== is.form || moved(was.wheel, is.wheel) || moved(was.ratio, is.ratio))) { this.slideKept = now; this._saveCar(); }
    }

    /**
     * The Warm-up page's state, from the one warm-up model (lib/warmup.js, D34): the safe rev limit now, what holds it,
     * each part's warmth, and eta: minutes until each part is warm (0 warm, null not warming yet). The redline is the
     * engine's (lib/engine.js revScale), never a number of Datalog's own. shift: { rpm, cold, word }, the shift point.
     */
    warmup() {
        const p = this.car() || {}, v = this.v || {}, rs = E.revScale(p);
        const st = W.state({ oil: v.oil, coolant: v.coolant, gearbox: v.gearbox, redline: rs.redline, fuel: p.diesel ? 'diesel' : 'petrol' });
        st.max = rs.max;
        // the shift point now and why, in a word: the same rule the HUD's shift cue uses (lib/warmup.js shift, I54)
        st.shift = W.shift(rs, st);
        // the pace is fed once a second: a part read cold now is never called warm from the last reading
        const eta = this.warmTrack.eta() || {};
        Object.keys(st.parts).forEach((k) => { if (eta[k] === 0 && !st.parts[k].warm) eta[k] = null; });
        st.eta = eta;
        return st;
    }

    /** The runs of the session going on now (less than 2 h since the last run), newest last. */
    sessionRuns() {
        const runs = this.log().runs, s = M.sessions(runs)[0];
        if (!s) return [];
        const now = this.lastT || Date.now();
        return now - s.end < 2 * 3600 * 1000 ? s.runs : [];
    }

    /** Find a run by its time. */
    runAt(at) { return this.log().runs.filter((r) => r.at === at)[0] || null; }

    /** Runs A and B of the Compare page: the chosen ones, else the best (corrected) and the last. */
    comparePair() {
        const runs = this.log().runs, len = this.setting('runLength');
        let a = this.ui.cmpA != null ? this.runAt(this.ui.cmpA) : null, b = this.ui.cmpB != null ? this.runAt(this.ui.cmpB) : null;
        const same = runs.filter((r) => r.length === len), pool = same.length ? same : runs;
        if (!a) a = M.bestRun(pool, a || b ? (a || b).length : len, true, this.setting('slopeLimit')) || pool[0] || null;
        if (!b) { b = pool[pool.length - 1] || null; if (b === a && pool.length > 1) b = pool[pool.length - 2]; }
        return [a, b];
    }
}
const num = (x) => (typeof x === 'number' && isFinite(x) ? x : null);

/** Boost target steps: Auto (0), then 0.30 to 3.00 bar by 0.05. */
const TARGET_STEPS = [0];
for (let i = 6; i <= 60; i++) TARGET_STEPS.push(i / 20);
/** The own speed window's steps, km/h: from 0 to 390, to Off (0) or 10 to 400, by 10. */
const WIN_FROM = [], WIN_TO = [];
for (let i = 0; i <= 40; i++) { if (i < 40) WIN_FROM.push(i * 10); WIN_TO.push(i * 10); }
/** The app's own settings (after the Display block), in the shape of app.json "settings". */
const APP_ROWS = [
    { key: 'runLength', label: 'Run length', hint: 'The distance a run is timed over', type: 'choice', default: 402, options: [[201, '201 m'], [402, '402 m'], [804, '1/2 mile'], [1000, '1000 m']] },
    // the driver's own speed window (I101), timed in every run beside 0 - 100 and 60 - 100; To Off: none
    { key: 'winFrom', label: 'Own window from', hint: 'Your own speed window in every run starts here', type: 'number', default: 80, steps: WIN_FROM, decimals: 0, unit: 'km/h' },
    { key: 'winTo', label: 'Own window to', hint: 'Off: no own window. Above From: timed in every run', type: 'number', default: 0, steps: WIN_TO, decimals: 0, unit: 'km/h', zero: 'Off' },
    { key: 'slopeLimit', label: 'Downhill runs', hint: 'On a road that falls more than this, a run is not a best time', type: 'choice', default: 2, options: [[0, 'Count all'], [1, 'Over 1 %'], [2, 'Over 2 %']] },
    { key: 'rollout', label: 'Rollout', hint: 'The time starts after the first 30 cm, as on a US drag strip', type: 'bool', default: false },
    E.LIMIT_ROWS.boostMax,
    // Auto (0): the car's own target, read from the engine unit (F65); a number set here wins. measure: stored in bar,
    // shown and stepped in psi for the driver's Units (lib/units.js rowIn, T574)
    { key: 'boostTarget', label: 'Boost target', hint: 'The mark on the boost ring; Auto: the car\'s own target', type: 'number', default: 0, steps: TARGET_STEPS, decimals: 2, unit: 'bar', zero: 'Auto',
        measure: 'press', shown: { decimals: 1 } },
    { key: 'tyreTarget', label: 'Tyre target (hot)', hint: 'The Tyres page compares with it', type: 'number', default: 2.4, min: 1.5, max: 3.5, step: 0.05, decimals: 2, unit: 'bar', measure: 'press' },
    // the Fuel mix page's E85 blend calculator fills up to it (I49), stored in litres, shown in gallons for Imperial (T574)
    { key: 'tankSize', label: 'Fuel tank', hint: 'The Fuel mix calculator fills up to it', type: 'number', default: 60, min: 30, max: 120, step: 1, decimals: 0, unit: 'l',
        measure: 'vol', shown: { step: 1, decimals: 0 } },
    // the ethanol share from an MHD map (T326, mhd.js): Off by default; Off sends nothing. On: a temporary identifier in the
    // engine unit's RAM, defined while Datalog is shown and cleared when it is hidden
    { key: 'mhdEthanol', group: 'Fuel mix', label: 'Ethanol from an MHD map', type: 'bool', default: false,
        hint: 'Off: nothing is sent. On: a temporary read block in the engine unit, cleared when you leave' },
    // the last minute saved on a hard brake or a large g (T58, I48): Off by default, nothing kept while Off
    // the warning chime (lib/sound.js, I98): off until the driver turns it on (D69)
    { key: 'warmChime', label: 'Chime over the safe revs', hint: 'While the oils warm, a chime from the speakers once the revs pass the safe limit. The volume knob sets it while it plays', type: 'choice', default: 'off', options: [['off', 'Off'], ['on', 'On']] },
    { key: 'lapMap', label: 'Map under the track', hint: 'The roads round a learned track, from the OpenStreetMap pack the HUD keeps for its speed limit', type: 'choice', default: 'off', options: [['off', 'Off'], ['on', 'On']] },
    // the Cockpit's G tile: speeding up on top (the car's own way) or braking on top, where the weight goes (T554, I462)
    { key: 'gTop', label: 'G meter', hint: 'Which way the dot moves up on the Cockpit\'s G tile', type: 'choice', default: 'accel', options: [['accel', 'Speeding up on top'], ['brake', 'Braking on top']] },
    { key: 'clipRec', label: 'Clip recording', hint: 'The last minute, saved on a hard brake or a large g', type: 'choice', default: 'off', options: [['off', 'Off'], ['on', 'On']] },
    // the one Units choice of every Garage app (lib/units.js, T52)
    U.ROW,
    // DSC on, DTC and DSC off as buttons on the Drift page (T138, stability.js): Off by default, turning it on asks first
    { key: 'dscButtons', group: 'Drift', label: 'DSC and DTC on the Drift page', type: 'bool', default: false,
        hint: 'Buttons for DSC on, DTC and DSC off. Off: nothing is sent' },
    // xDrive off by holding Cancel 4 s (I50, T60, xdrive.js): Off by default, turning it on asks first (pages.js). Off:
    // nothing is read or sent. While on, the hint is the status line (pages.js).
    { key: 'xdriveHold', group: 'xDrive', label: 'xDrive off by Cancel hold', type: 'bool', default: false,
        hint: 'Off: nothing is read or sent. On DSC_G30N (0F2850) and DSC_G20 (0F2510), stationary in P' },
];
const DEFAULTS = {};
APP_ROWS.forEach((r) => { DEFAULTS[r.key] = r.default; });
Object.assign(DEFAULTS, { renderer: 'auto', fps: 60, layout: 'full', followAmbient: true, demo: 'off', demoCar: 'b48' });

module.exports = { Model, APP_ROWS, DEFAULTS, FIELDS, HIST, demoHas };
