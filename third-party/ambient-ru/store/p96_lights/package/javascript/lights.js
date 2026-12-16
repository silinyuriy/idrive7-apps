// From idrive7-apps, apps/ambient_config/lights.js (MIT: Copyright (c) 2026 cauliflowermossgrape and contributors; lamps.js and
// presets.js came from Paget96's Exterior Lights, PR #254). See NOTICE. Lights RU adds a guarded single-bus G30 start.
'use strict';
/**
 * lights.js - the ambient light modules driven with any colour, through the head unit's diagnostic link to the body
 * controller (lin.js has the bytes, scenes.js what each light shows).
 *
 * find() reads both LIN buses once (the BDC answers after a few seconds) and says 'found' with the lights; the lights
 * found at an earlier start (o.known) are used until then, so a colour goes out at once. show(scene) puts a scene on,
 * frame by frame (_next). Through the head unit's gateway one write takes ~200 ms and only one is taken at a time, so
 * the number of writes is what counts: NAD 0 reaches every light of a bus at once (car-tested, G20 BDC_G05), so a bus
 * gets one write for the colour most of its lights want, then single writes only for the lights that differ - a
 * whole-car colour is 2 writes instead of 19. The 6E answer does not prove a light took it: a still colour's writes
 * are sent once more AGAIN_MS after the last of them (no read-back: two reads would hold the gateway for seconds). A
 * still colour holds 60 s and is written again every 40 s, a moving one holds 5 s. carColour() gives every light back
 * to the car (NAD 0 off, sent once more).
 * flash(rgb, ms) lays a colour over everything for a moment; overlay(key, test, at) lays one over the lights test(light)
 * picks until overlay(key, null) - at(ms, on) with on flipping each frame, so a blink is as fast as the writes go (the turn signal's glow, an open door; the rest keep the scene, or the car's own
 * colour); dim(f) scales the brightness (night). Writes that fail
 * in a row (the car switched off, the BDC asleep) pause the writing for 10 s. hold(key, true) stops the writing while
 * something else talks to the body controller (the strobe: the gateway takes one request at a time, and ours in
 * between got its requests refused); it resolves once no write of ours is under way. hold(key, false) goes on.
 *
 * Blind (#197: G21 / G22 whose body module answers the light read "busy" for a whole drive, or goes silent after
 * it, while BMW's menu still works): the read is a job of its own in the body module and hangs there, the write is
 * another. When the reads fail that way (busy or silent, never a reply without lights), one give-back write per bus
 * (NAD 0, harmless: the car's own colour) shows whether the writes are taken; if so the lights are one light per bus
 * (NAD 0, blind: true) and any colour goes on all of them at once. o.writeFirst (reads failed on earlier tries):
 * that write test comes first and the reads are left out, so a fresh body module isn't hung by them; blind lights
 * are not read again. find({ force: true }) ("Look again") reads anyway.
 *
 *   const l = new Lights({ diag, log }); await l.find();
 *   l.lights -> [{ bus, nad, name, part, x, y, ... }]   l.state -> 'finding' | 'none' | 'car' | 'ours'
 *   l.at(light) -> what the light shows now ({ rgb, bright })     l.rate -> writes a second
 */
const EventEmitter = require('events');
const { BDC, BUSES, BDC_G11, parseStatus, writeFrame, releaseFrame } = require('./lin');
const S = require('./scenes');
const Start = require('./g30_start');
const G30 = require('./g30');
const DR = require('./door');
const { exclusive } = require('./turns');

const HOLD_S = 60, RENEW_MS = 40000, MOVE_HOLD_S = 5, MOVE_RENEW_MS = 3000;
const PAUSE_MS = 10000, FAILS = 4, RELEASE_TRIES = 3;
// the head unit's link turned the writes away as busy (another app's request on it): asked again after 1 s, not 10 s,
// and again and again until the colour is in, whenever in the drive (owner 2026-12-12: "postoji sansa da nece raditi")
const BUSY_PAUSE_MS = 1000;
const linkBusy = (e) => /TEMPORARILY_NOT_ACCEPTED|BUSY/i.test(String(e || ''));
const ALL = 0;                 // NAD 0: every light of the bus
const AGAIN_MS = 700;          // a still colour's (or a give-back's) writes once more, this long after the last of them
// Do not finish the only repeat during the entry fade on a fast bus.
// This is a timing margin, not a measured duration of the BMW fade.
const DOOR_FADE_MS = 2200;
const DOOR_HALF_MS = 500;     // legacy on/off signal on other layouts
const HOLD_WAIT_MS = 3000;     // hold(): the longest it waits for a write (or read-back) of ours under way
const TRACE_N = 14;            // lines of the search kept for Send a report (trace)
const BUSY_TRIES = 6, BUSY_MS = 400;   // a read answered "busy": asked again up to 6 times, 0.4 s, 0.8 s, ... apart

const echo = (sid, did) => (u) => (u[0] === sid + 0x40 && u[1] === did[0] && u[2] === did[1]) || (u[0] === 0x7f && u[1] === sid);
const same = (a, b) => !!a && !!b && Math.abs(a.bright - b.bright) < 2 && a.rgb.every((x, i) => Math.abs(x - b.rgb[i]) < 3);

class Lights extends EventEmitter {
    constructor(o) {
        super();
        this.diag = o.diag; this.now = o.now || Date.now; this.checkMs = o.checkMs;
        /*
         * The search's own lines (units answering, each read and write test and how it ended), the last TRACE_N of them,
         * for Send a report: the report carries only warnings from the log, and on a car where Lights finds nothing that
         * works (a 2023 XM on iDrive 8, 2026-12-11: one light, the cabin stayed blue) these lines are what tells why.
         */
        this.trace = [];
        const base = o.log, keep = (m) => { const x = String(m).replace(/^lights: /, ''); if (this.trace[this.trace.length - 1] === x) return; this.trace.push(x); if (this.trace.length > TRACE_N) this.trace.shift(); };
        this.log = Object.assign(Object.create(base), { info: (m) => { keep(m); base.info(m); }, warn: (m) => { keep(m); base.warn(m); } });
        this.sleep = o.sleep || ((ms) => new Promise((res) => setTimeout(res, ms)));
        const ok = (l) => l && typeof l === 'object' && (l.bus === 0 || l.bus === 1) && typeof l.nad === 'number' && typeof l.name === 'string';
        this.lights = Array.isArray(o.known) && o.known.every(ok) ? o.known.map((l) => Object.assign({}, l)) : [];
        this.state = this.lights.length ? 'car' : 'finding';
        this.error = null;
        this.scene = null; this.t0 = 0;
        this._flash = null;
        this._dim = 1;
        this._last = new Map();        // light -> { rgb, bright, at }
        this._release = [];            // [{ bus } (every light of it) | { light }] to give back to the car
        this._sentNow = new Set();     // the lights written since the scene came on (sent once more)
        this._gave = [];               // the buses last given back (given back once more)
        this._checkAt = 0; this._checks = 0; this._checkOff = false;
        this._running = false; this._timer = null; this._stopped = false;
        this._fails = 0; this._pauseTill = 0; this._frame = null; this._frames = [];
        this.writes = 0; this._times = [];
        this._holds = new Set(); this._idle = [];
        this._cmds = [];               // one-off writes (command()), sent between the lights' writes
        this._own = new Map();         // carOwn(): key -> test(light), the lights the car drives itself meanwhile
        this.bdc = BDC;                // where the body module's light functions answer (0x40; another address: _findBdc)
        this.startGate = o.startGate; this.saveStart = o.saveStart;
        this.doorsReady = o.doorsReady || (() => !this._openDoors.length);
        this._upperStart = false;
        this.startCalibration = Start.calibration(o.startProof);
        this.autoStart = o.autoStart === true;
        this.startVerified = o.startProof === Start.PROOF || !!this.startCalibration;
        this._startId = 0; this._starting = this._startTest = this._startPending = false;
        this.startNote = null;
        this._openDoors = [];
        this._pulses = new Map();       // strip -> last requested phase and earliest next edge
        this._doorReturns = new Map();  // light -> { key, line, due }, never an old RGB snapshot
        this.writeFirst = !!o.writeFirst;
        this.blind = this.lights.length > 0 && this.lights.every((l) => l.blind);
        this.readFail = false;         // the last find(): reads busy or silent (the kind blind mode is for)
    }

    get rate() { const t = this.now(); this._times = this._times.filter((x) => t - x < 3000); return this._times.length / 3; }
    /** Whole frames a second (every light on the same moment of a moving scene). */
    get fps() { const t = this.now(); this._frames = this._frames.filter((x) => t - x < 5000); return this._frames.length / 5; }

    /**
     * The body module's light functions at another address (once a start, when 0x40 doesn't answer): every unit's
     * index (22 F150 to all), then the light read (bus 1) at the gateway (0x10) and at any other address that names
     * itself a body module. -> true when one answered with lights (this.bdc is then that address).
     */
    async _findBdc() {
        let units = new Map();
        try { units = await this.diag.functional(0x22, [0xf1, 0x50], { idleMs: 3000, maxMs: 15000 }); } catch (e) { this.log.info('lights: units scan: ' + (e && e.message || e)); }
        const idx = (u) => (u && u[0] === 0x62 ? u.slice(3, 6).map((x) => (x < 16 ? '0' : '') + x.toString(16).toUpperCase()).join('') : null);
        const list = Array.from(units.keys()).sort((a, b) => a - b).map((a) => a.toString(16).toUpperCase() + (idx(units.get(a)) ? ':' + idx(units.get(a)) : ''));
        // (in lines of 12: a log line is cut at 300 characters)
        if (!list.length) this.log.info('lights: units answering: none');
        for (let i = 0; i < list.length; i += 12) this.log.info('lights: units answering' + (i ? ' (more)' : '') + ': ' + list.slice(i, i + 12).join(' '));
        const BODY = ['0F2680', '0F2050', '0F19C0'];        // BDC_G05, BDC_G11, BDC
        const tries = [0x10].concat(Array.from(units.keys()).filter((a) => a !== BDC && a !== 0x10 && BODY.indexOf(idx(units.get(a))) >= 0));
        for (const at of tries) {
            const did = BUSES[0].read;
            let r = null, err = null;
            try { r = await this.diag.physical(at, 0x22, did, 15000, echo(0x22, did), { pendingTimeoutMs: 15000 }); } catch (e) { err = String(e && e.message || e); }
            const got = r ? parseStatus(0, r) : null;
            this.log.info('lights: the light read at ' + at.toString(16).toUpperCase() + ': ' + (got ? got.length + ' lights'
                : r ? 'no lights (' + r.map((x) => x.toString(16)).join(' ') + ')' : 'no answer' + (err ? ' (' + err + ')' : '')));
            if (got && got.length) { this.bdc = at; this.log.info('lights: the body module\'s lights answer at ' + at.toString(16).toUpperCase() + ': using it'); return true; }
        }
        return false;
    }

    /**
     * One give-back write per bus (NAD 0: the car's own colour) -> true when one is taken: the lights are then one
     * per bus that took it (blind), any colour on all of them at once.
     */
    async _tryBlind(why) {
        let took = [];
        // at the body module (0x40), then at the BDC's gateway address (0x10: the unit Live Data and Fault Scanner reach)
        for (const at of [this.bdc].concat(this.bdc !== 0x10 ? [0x10] : [])) {
            for (let bus = 0; bus < BUSES.length; bus++) {
                const f = releaseFrame(bus, ALL);
                let r = null;
                try { r = await this.diag.physical(at, 0x2e, f, 1500, echo(0x2e, f), { retryBaseMs: 20, maxRetries: 10, urgent: true }); } catch (e) { r = null; }
                this.log.info('lights: write test at ' + at.toString(16).toUpperCase() + ' bus ' + (bus + 1) + ' (' + why + '): ' + (r ? r.map((x) => x.toString(16)).join(' ') : 'no answer'));
                if (r && r[0] === 0x6e) took.push(bus);
            }
            if (took.length) { this.bdc = at; break; }
        }
        if (!took.length) return false;
        this.lights = took.map((bus) => ({ bus, nad: ALL, loc: 0, name: 'All lights, bus ' + (bus + 1), part: 'upper', x: 0.5, y: 0.35 + 0.3 * bus,
            x2: null, y2: null, rgb: [0, 0, 0], bright: 0, fault: false, blind: true }));
        this.blind = true; this.error = null;
        this.state = this.scene ? 'ours' : 'car';
        this.log.info('lights: the body module takes writes but not the light reads: one colour on all lights (bus ' + took.map((b) => b + 1).join(', ') + ')');
        this.emit('found', this.lights.map((l) => Object.assign({}, l)));
        this.emit('change');
        this._kick();
        return true;
    }

    /** The body module's index (22 F150), once, when it first answers with lights: which names its location codes have. */
    async _kind() {
        let r = null;
        try { r = await this.diag.physical(this.bdc, 0x22, [0xf1, 0x50], 5000, echo(0x22, [0xf1, 0x50])); } catch (e) { r = null; }
        this.kind = r && r[0] === 0x62 && r.length >= 6 ? r.slice(3, 6).map((x) => (x < 16 ? '0' : '') + x.toString(16).toUpperCase()).join('') : null;
        this.log.info('lights: body module ' + (this.kind ? this.kind + (this.kind === BDC_G11 ? ' (BDC_G11: its light names)' : '') : 'index not read'));
    }

    // A saved G30 scheme has exactly one supported layout. On wake read
    // just that map. No search on a second bus, write probe or blind mode.
    // The full ID, lamp status and safety checks still run before staging.
    async wakeG30(allowed) {
        const did = BUSES[0].read;
        const frame = await exclusive(this.diag, physical => {
            if (!allowed() || this._stopped || this.held || this.bdc !== BDC) return null;
            return physical(BDC, 0x22, did, 4000, echo(0x22, did),
                {maxRetries:0, pendingTimeoutMs:4000, callTimeoutMs:4000, hardTimeoutMs:4000});
        });
        if (!frame || (frame.length !== 263 && frame.length !== 264) ||
            !allowed() || this._stopped || this.held) return false;
        const found = parseStatus(0, frame);
        if (!G30.matches(found)) return false;
        this.lights = found;
        this.blind = this.readFail = false;
        this.error = null;
        this.state = this.scene ? 'ours' : 'car';
        this._frame = null;
        this.emit('found', found.map(l => Object.assign({}, l)));
        this.emit('change');
        return true;
    }

    /** Reads which lights the car has (the ones known so far stay while it reads, and when nothing answers). */
    async find(opts) {
        const force = !!(opts && opts.force);
        if (this.blind && !force) {
            this.log.info('lights: one colour on all lights (the light reads hang on this car), not read again; "Look again" reads');
            this._kick();
            return this.lights;
        }
        if (this.writeFirst && !force && !this.lights.length) {
            if (await this._tryBlind('the light reads failed before')) return this.lights;
            // no write taken either: the body module is asleep or hung, and a read now would only keep it so
            this.readFail = true;
            if (this.state !== 'none') { this.state = 'none'; this.emit('change'); }
            this.log.warn('lights: none found (writes not taken, reads left out)');
            return this.lights;
        }
        const had = this.lights;
        if (!had.length) { this.state = 'finding'; this.emit('change'); }
        const found = [], silent = [];
        let hung = 0;                  // buses whose read was busy or got no answer (what blind mode is for)
        for (let bus = 0; bus < BUSES.length; bus++) {
            const did = BUSES[bus].read;
            let reply = null;
            // "busy, ask again" (7F 22 21: a G21's body module while it drives the lights itself): asked again, a
            // little later each time, rather than taken as a no
            let pending = 0;
            const t0 = this.now();
            for (let tries = 0; ; tries++) {
                reply = null;
                try { reply = await this.diag.physical(this.bdc, 0x22, did, 15000, echo(0x22, did), { pendingTimeoutMs: 15000, onPending: () => { pending++; } }); } catch (e) { this.error = String(e && e.message || e); }
                if (!(reply && reply[0] === 0x7f && reply[2] === 0x21) || tries >= BUSY_TRIES) break;
                await this.sleep(BUSY_MS * (tries + 1));
            }
            if (reply && reply[0] === 0x62 && this.kind === undefined) await this._kind();
            const got = reply ? parseStatus(bus, reply, this.kind) : null;
            if (got) { found.push.apply(found, got); continue; }
            silent.push(bus);
            if (!reply || (reply[0] === 0x7f && (reply[2] === 0x21 || reply[2] === 0x78))) hung++;
            if (reply) this.log.info('lights: bus ' + (bus + 1) + ' refused (' + reply.map((x) => x.toString(16)).join(' ') + ')');
            else {
                // silent, or "still working" (7F 22 78) until the wait ran out: which one says what the body module does
                const how = pending ? pending + ' x "still working" (78), then nothing' : 'nothing at all';
                this.log.info('lights: bus ' + (bus + 1) + ' no answer after ' + Math.round((this.now() - t0) / 1000) + ' s: ' + how + (this.error ? ' (' + this.error + ')' : ''));
            }
        }
        // every bus silent: is the body module there at all? One read every module answers (its session, 22 F186),
        // once a start, says whether the light reads alone go unanswered or nothing reaches it (#197)
        if (!found.length && silent.length === BUSES.length && !this._probed) {
            this._probed = true;
            let r = null, err = null;
            try { r = await this.diag.physical(BDC, 0x22, [0xf1, 0x86], 5000, echo(0x22, [0xf1, 0x86])); } catch (e) { err = String(e && e.message || e); }
            this.log.info('lights: the body module itself: ' + (r ? 'answers (' + r.map((x) => x.toString(16)).join(' ') + ')'
                : 'no answer either' + (err ? ' (' + err + ')' : '')));
            // nothing at 0x40 at all: where does this car's body module answer? (#197: a G05 whose BDC shows only its
            // gateway, 0x10, and the head unit refuses 0x40.) Read-only; the lights move there only if one answers.
            if (!r && await this._findBdc()) return this.find(opts);
        }
        this.readFail = !found.length && hung === BUSES.length;
        if (this.readFail && !had.length && await this._tryBlind('the light reads failed')) return this.lights;
        if (!found.length && had.length) {
            this.log.warn('lights: no answer' + (this.error ? ': ' + this.error : '') + ', the ' + had.length + ' known kept');
            return had;
        }
        // a bus that didn't answer this time (refused, busy, the gateway taken) keeps the lights known on it (#169: a
        // refused bus 1 lost the passenger side's lights until the next start)
        const kept = had.filter((l) => silent.indexOf(l.bus) >= 0 && !found.some((f) => f.bus === l.bus && f.nad === l.nad));
        if (kept.length) {
            this.log.info('lights: bus ' + silent.map((b) => b + 1).join(', ') + ' kept its ' + kept.length + ' known');
            found.push.apply(found, kept.map((l) => Object.assign({}, l)));
        }
        // a light known already stays the same object (what it shows is kept by it)
        this.lights = found.map((f) => { const k = had.find((l) => l.bus === f.bus && l.nad === f.nad); return k ? Object.assign(k, f) : f; });
        if (found.length) this.blind = false;
        if (this.scene && this.scene.g30) this._frame = null;
        this.state = found.length ? (this.scene ? 'ours' : 'car') : 'none';
        if (found.length) {
            this.error = null;
            // (in groups of 8: a log line is cut at 300 characters)
            for (let i = 0; i < found.length; i += 8) {
                this.log.info('lights: ' + (i ? '(more) ' : found.length + ' found: ') + found.slice(i, i + 8).map((l) => l.name + (l.part === 'lower' ? ' (lower)' : '')).join(', '));
            }
            this.emit('found', found.map((l) => Object.assign({}, l)));
        } else this.log.warn('lights: none found' + (this.error ? ': ' + this.error : ''));
        this.emit('change');
        this._kick();
        return this.lights;
    }

    /** Garage: whether the car took a colour of ours on the front lights (else on any) and still holds it. */
    lit(t) {
        const front = this.lights.filter((l) => /^Dash|front door line/.test(l.name)), of = front.length ? front : this.lights;
        return of.some((l) => { const h = this._last.get(l); return !!h && (h.at === -Infinity || t - h.at < h.hold * 1000); });      // (-Infinity: due to be sent once more)
    }

    /**
     * Garage: the colours as the car has them now, read from the one bus the front light is on (places: the front ones, the
     * wanted first). -> { lights } | { hung: true } (no answer at all) | null (busy, refused, no such light).
     */
    async readFront(places) {
        if (this.blind || this._stopped) return null;
        const f = places.map((p) => this.lights.find((l) => l.loc === p)).filter(Boolean)[0];
        if (!f) return null;
        const did = BUSES[f.bus].read;
        for (let tries = 0; tries < 3; tries++) {
            let r = null;
            try { r = await this.diag.physical(this.bdc, 0x22, did, 15000, echo(0x22, did), { pendingTimeoutMs: 15000 }); } catch (e) { r = null; }
            if (!r || (r[0] === 0x7f && r[2] === 0x78)) return { hung: true };
            const got = parseStatus(f.bus, r, this.kind);
            if (got) return { lights: got };
            if (r[2] !== 0x21) return null;
            await this.sleep(BUSY_MS * (tries + 1));
        }
        return null;
    }

    _doorPulse(light, now) {
        const p = this._pulses.get(light);
        if (p && now < p.next) return p;
        if (G30.matches(this.lights)) return G30.pulse(p, now, this._openDoors.length);
        return { level: p && p.level ? 0 : 1, next: now + DOOR_HALF_MS, pause: DOOR_HALF_MS / 2 };
    }

    /** What a light shows now. */
    at(light, scene, t) {
        const now = this.now();
        if (this.carOwns(light)) return null;
        if (this._flash && now < this._flash.until) return { rgb: this._flash.rgb, bright: 100 };
        // A saved region selected while the door is open must not hide
        // the warning. Closing restores the latest selection for that zone.
        const overlays = this._overs && Array.from(this._overs.values()).reverse();
        const ov = overlays && (overlays.find(o => o.door && o.test(light)) || overlays.find(o => o.test(light)));
        // (an overlay, a turn signal's glow or an open door, still shows while the lights are off by day)
        if (ov) {
            const pulse = ov.door && this._doorPulse(light, now);
            const level = pulse ? pulse.level : 1;
            const v = ov.at(now - ov.t0, ov.door ? level > 0 : !!this._phase);
            const bright = Math.round(v.bright * level * (this._dim || 1));
            if (pulse && pulse.red != null) return { rgb: [pulse.red, 0, 0], bright: Math.max(1, bright) };
            return { rgb: v.rgb, bright };
        }
        const sc = scene || this.scene;
        if (!sc || (sc.g30 && !G30.matches(this.lights))) return null;
        const v = S.lightAt(sc, light, t == null ? now - this.t0 : t);
        return { rgb: v.rgb, bright: Math.round(v.bright * this._dim) };
    }

    checkStart() { Start.request(this); }
    cancelStart() { Start.cancel(this); }

    _cancelReturn() {
        // If a selection or temporary hold interrupts the repair, force
        // comparison again when it resumes, even for an unchanged colour.
        for (const l of this._doorReturns.keys()) {
            const had = this._last.get(l);
            if (had) had.at = -Infinity;
        }
        this._doorReturns.clear();
    }

    show(scene, hasRegions) {
        const start = scene.g30 && !this._doorReturns.size && !this._openDoors.length && !this._starting;
        this._cancelReturn();
        Start.cancel(this);
        // Never let the frame scheduler paint an uncommitted pair. Keep
        // the prior steady scene until staging actually changes the bus.
        if (this.autoStart && scene.g30 && !hasRegions && scene.kind === 'solid' && !scene.own) {
            this._groupChange = {scene, previous: this.scene && this.scene.kind === 'solid' ? this.scene : null,
                t0: this.t0, touched: false};
        }
        // A measured profile is valid at its tested level only. On cold
        // restore at another level use the ordinary upper-line start.
        // Never paint over a live lower colour, a repair or a door warning.
        const profile = this.startCalibration;
        const cold = !this.autoStart && start && profile && !this.scene && !this._last.size && scene.upper &&
            scene.upper.bright !== profile.level;
        this.startNote = cold ? 'Общий старт проверен при яркости ' + profile.level + ' %.' : null;
        this._startPending = !!(this._groupChange || (!this.autoStart && this.startVerified && scene.g30 && !cold));
        this._upperStart = !!(!this.autoStart && start && (!this.startVerified || cold) && this.doorsReady());
        const once = S.lasts(scene);
        this.scene = scene; this.t0 = this.now(); this._frame = null;
        clearTimeout(this._onceTimer);
        // a once-only scene (welcome, pulse) runs, then its "then" (null: the car's colour), else its still colour
        if (once) {
            this._onceTimer = setTimeout(() => {
                if (this.scene !== scene) return;
                if (scene.then === null) this.carColour();
                else this.show(scene.then || Object.assign({}, scene, { kind: 'solid' }));
            }, once);
        }
        this._release = this._ownRelease();
        this._sentNow.clear();
        this._checks = S.moves(scene) ? 0 : 1; this._checkAt = 0; this._checkOff = false;
        if (this.lights.length) this.state = 'ours';
        this.emit('change');
        this._kick();
    }

    carColour() {
        // Stop all may arrive while the first dark write is in flight.
        // The group is not in the committed cache until after verification.
        const staged = this._groupChange && this._groupChange.touched;
        this._doorReturns.clear();
        Start.cancel(this);
        this.startNote = null;
        clearTimeout(this._onceTimer);
        this.scene = null;
        this._frame = null;
        this._giveBack();
        if (staged && !this._release.length) this._release.push({bus:0, again:true});
        if (this.lights.length) this.state = 'car';
        this.emit('change');
        this._kick();
    }

    flash(rgb, ms) {
        this._cancelReturn();
        Start.cancel(this);
        this._flash = { rgb, until: this.now() + (ms || 600) };
        this._frame = null;
        this._kick();
        setTimeout(() => {
            // with no colour of ours on, the lights go back to the car's
            if (!this.scene) this._giveBack();
            this._kick();
        }, (ms || 600) + 20);
    }

    /**
     * A colour over the lights test(light) picks: at(ms since it began) -> { rgb, bright }; test null: taken off.
     * still (Garage): the colour does not move (a region's own), so it is held and renewed as a still scene is. Taken as
     * moving it was written every 3 s, the most wanted colour to every light first: the regions flashed each other's colour.
     */
    overlay(key, test, at, still, defer) {
        if (!this._overs) this._overs = new Map();
        if (!test) {
            const gone = this._overs.get(key);
            if (!this._overs.delete(key)) return;
            Start.cancel(this);
            // with no colour of ours on, those lights go back to the car's
            if (!this.scene && !this._overs.size && !gone.door) this._giveBack();
            else if (!this.scene) this._letGo((l) => gone.test(l));
        } else {
            Start.cancel(this);
            this._overs.delete(key);
            this._overs.set(key, { test, at, t0: this.now(), still: !!still, door: String(key).startsWith('door|') });
            if (still) { this._checks = 1; this._checkAt = 0; this._checkOff = false; }
        }
        this._frame = null;
        if (!defer) this._kick();
    }

    // Apply the whole four-door notification before kicking the writer. A
    // door can close while another is still flashing or a request is pending.
    doors(open, signal, two, restore = true, allShut = !open.length) {
        this._upperStart = false;
        const closed = this._openDoors.filter(k => !open.includes(k));
        this._openDoors = open.slice();
        // Reopened before the first write left the queue. Give the
        // warning the channel and wait for the next closing edge.
        if (open.length && !closed.length && this._doorReturns.size &&
            !Array.from(this._doorReturns.values()).some(p => p.sent != null))
            this._doorReturns.clear();
        for (const [light, r] of this._doorReturns) {
            if (open.includes(r.key) || !restore) this._doorReturns.delete(light);
        }
        // A disabled warning leaves the active scene on the door. An open
        // door must still interrupt staging even when there is no red pulse.
        if (open.length && !signal) Start.cancel(this);
        const strip = l => open.some(k => l.name.startsWith(DR.DOORS[k] + ' ') &&
            DR.lightsOf(this.lights, k, two).includes(l));
        for (const l of this._pulses.keys()) if (!signal || !strip(l)) this._pulses.delete(l);
        // Install new warnings before removing old ones so that simultaneous
        // changes never pass through an empty set of overlays.
        if (signal) open.forEach(k => this.overlay('door|' + k,
            l => DR.lightsOf(this.lights, k, two).includes(l), DR.blink, false, true));
        for (const k of Object.keys(DR.DOORS)) {
            if (!signal || !open.includes(k)) this.overlay('door|' + k, null, null, false, true);
        }
        if (closed.length && restore && !this._stopped && !this.blind) {
            // Closing a door on the G30 can reset *both* colours throughout
            // the cabin. The last ACK is then no longer evidence of a match.
            // Keep the cache entries for a possible handover to BMW.
            const cabin = G30.matches(this.lights), now = this.now();
            const strip = closed.reduce((a,k) => a.concat(DR.lightsOf(this.lights, k, true)), []);
            if (cabin) {
                Start.cancel(this);
                this._doorReturns.clear();
            }
            for (const l of this.lights) {
                const key = Object.keys(DR.DOORS).find(k => l.name.startsWith(DR.DOORS[k] + ' '));
                if (!l.nad || open.includes(key) || !this.at(l) || (!cabin && !closed.includes(key))) continue;
                this._doorReturns.set(l, { key, cabin, group: cabin && allShut && !open.length,
                    line: strip.includes(l), near: closed.includes(key), closed: now, due: 0 });
            }
            // This full refresh already includes a second pass. Do not
            // schedule a third pass if a normal scene refresh was pending.
            if (cabin && this._doorReturns.size === 19 && !this._checkOff && !this._moving(50)) {
                this._checks = this._checkAt = 0;
                this._sentNow.clear();
            }
        }
        this._frame = null;
        this._kick();
    }

    // Only a confirmed, fully closed G30 can address
    // the whole bus. Never darken the cabin, touch a BMW-owned zone or
    // paint over an open door. Only a single-colour favourite can repeat
    // as a group without undoing the other lights' colours.
    _doorGroup(items) {
        if (items.length !== 19 || this._doorReturns.size !== 19 || this._openDoors.length ||
            !this.scene || this.scene.kind !== 'solid' || this.scene.own || this.bdc !== BDC ||
            this._own.size || (this._overs && this._overs.size) || this._moving(50) ||
            !G30.matches(this.lights)) return null;
        const repeat = !!this._doorReturns.get(items[0].lights[0]).due;
        const now = this.now();
        for (const r of this._doorReturns.values()) {
            if (!r.group || r.retried || !!r.due !== repeat || now < r.due) return null;
        }
        const want = items.find(it => it.nad === G30.accents[0]).want;
        const all = items.map(it => it.lights[0]);
        const need = all.filter((l, i) => Start.same(items[i].want, want));
        // NAD 0 also reaches the twelve background lights. Never
        // expose them to the accent, even for the first door frame.
        if (!want.bright || need.length !== all.length) return null;
        return { first: true, lights: all, need, want, nad: ALL, repeat, restore: this._doorReturns.get(all[0]) };
    }

    _doorAck(w) {
        const now = this.now(), r = w.restore;
        if (r !== this._doorReturns.get(w.lights[0])) return; // replaced in flight
        if ((w.first || r.line) && !r.due) {
            const target = w.first ? 'цвет салона' : 'цвет двери, модуль ' + w.nad;
            this.log.info('lights: ' + target + ', отправка через ' + (r.sent - r.closed) +
                ' мс, ответ через ' + (now - r.closed) + ' мс');
        }
        for (const l of w.need) {
            const pending = this._doorReturns.get(l);
            if (!pending) continue;
            if (pending.due || w.hold !== HOLD_S) this._doorReturns.delete(l);
            else pending.due = now + AGAIN_MS;
        }
        // The OEM fade may finish *after* the first acknowledgments. Wait
        // for the whole first pass, then repeat once with live zone values.
        if (r.cabin && this._doorReturns.size) {
            const pending = Array.from(this._doorReturns.values());
            if (pending.every(p => p.due) && w.hold === HOLD_S && !w.repeat) {
                const due = Math.max(now + AGAIN_MS, r.closed + DOOR_FADE_MS);
                for (const p of pending) p.due = due;
            }
        }
    }

    // Discovery reads can take several seconds. Never start one across an
    // active door transition, but allow discovery with an empty inventory.
    get doorBusy() {
        return !!(this.lights.length && !this.blind &&
            (this._doorReturns.size || (this._openDoors.length && this.scene)));
    }

    /** Garage: the lights of ours that test picks and nothing of ours colours any more, given back one by one. */
    _letGo(test) {
        this.lights.forEach((l) => {
            if (this._last.has(l) && test(l) && !this.at(l) && !this._release.some((r) => r.light === l)) this._release.push({ light: l });
        });
    }
    /** Garage: whether what is on moves (an effect, a flash, a blinking door), a still overlay does not. */
    _moving(flashPad, ignoreDoors) {
        if (S.moves(this.scene) || (this._flash && this.now() < this._flash.until + (flashPad || 0))) return true;
        return !!this._overs && Array.from(this._overs.values()).some((o) => !o.still && !(ignoreDoors && o.door));
    }

    /**
     * Garage: the cabin's colour in a show, one step, while hold() keeps the other writes back (the show's lamps and the
     * cabin share one link). at(light) -> { rgb, bright }. One colour for all: one write a bus, only when it changed. A
     * colour a light (a wave): the `most` lights that changed most, so the lamps of the beat still come.
     */
    async step(at, most) {
        const jobs = [];
        for (let bus = 0; bus < BUSES.length; bus++) {
            const all = this.lights.filter((l) => l.bus === bus);      // the footwells too: with a door open the show has them
            if (!all.length) continue;
            const want = all.map((l) => at(l));
            if (want.every((w) => same(w, want[0]))) {
                if (all.some((l) => !same(want[0], this._last.get(l)))) jobs.push({ lights: all, nad: ALL, want: want[0], d: 1e6 });
            } else all.forEach((l, i) => {
                const had = this._last.get(l), w = want[i];
                if (had ? !same(w, had) : w.bright > 0) jobs.push({ lights: [l], nad: l.nad, want: w, d: Math.abs(w.bright - (had ? had.bright : 0)) });
            });
        }
        jobs.sort((a, b) => b.d - a.d);
        let left = most || 2;
        for (const j of jobs) {
            if (this._stopped || left-- <= 0) return;
            const f = writeFrame(j.lights[0].bus, j.nad, j.want.rgb, j.want.bright, MOVE_HOLD_S);
            let r = null;
            try { r = await this.diag.physical(this.bdc, 0x2e, f, 1500, echo(0x2e, f), { retryBaseMs: 20, maxRetries: 10, urgent: true }); } catch (e) { r = null; }
            if (r && r[0] === 0x6e) j.lights.forEach((l) => this._last.set(l, { rgb: j.want.rgb, bright: j.want.bright, at: this.now(), hold: MOVE_HOLD_S }));
        }
    }
    /** Garage: the show is over: every light back to the colour it had, ours or the car's. */
    stepsDone() {
        if (!this.scene && !(this._overs && this._overs.size)) this._giveBack();
        else this._letGo(() => true);
        this._frame = null;
        this._kick();
    }

    /**
     * carOwn(key, test): the lights test(light) picks are the car's meanwhile (the body module's own open-door warning
     * runs on them): no colour of ours, and given back now, so the car's shows at once. test null: ours again.
     */
    carOwn(key, test) {
        Start.cancel(this);
        if (!test) { if (!this._own.delete(key)) return; }
        else this._own.set(key, test);
        this._release = this._release.filter((r) => !r.light).concat(this._ownRelease());
        this._frame = null;
        this._kick();
    }
    carOwns(light) { for (const t of this._own.values()) if (t(light)) return true; return false; }
    // a give-back for each car-owned light that still has a colour of ours
    _ownRelease() { return this._own.size ? this.lights.filter((l) => this._last.has(l) && this.carOwns(l)).map((l) => ({ light: l, owner: true })) : []; }

    dim(f) { if (f !== this._dim) { Start.cancel(this); this._dim = f; this._frame = null; this._kick(); } }
    /** The lights' colours worked out again (a light changed zone: setting decorWith). */
    redraw() { this._frame = null; this._kick(); }
    /**
     * A one-off write to the body module (2E <data>), sent in turn with the lights' writes (the gateway takes one at a
     * time) -> its reply, or null (no answer, or the lights not writing: none found, held, stopped).
     */
    command(data) {
        if (this._stopped || this._holds.size || !this.lights.length) return Promise.resolve(null);
        return new Promise((res) => { this._cmds.push({ data, res }); this._kick(); });
    }

    stop() { this._doorReturns.clear(); Start.cancel(this); this._stopped = true; clearTimeout(this._timer); clearTimeout(this._onceTimer); this._cmds.splice(0).forEach((c) => c.res(null)); }

    /** Every bus with a light of ours on it given back (one write each), then once more. */
    _giveBack() {
        const buses = [];
        this.lights.forEach((l) => { if (this._last.has(l) && buses.indexOf(l.bus) < 0) buses.push(l.bus); });
        this._release = buses.map((bus) => ({ bus }));
        this._gave = [];
        this._checks = buses.length ? 1 : 0; this._checkAt = 0; this._checkOff = true;
    }

    /**
     * The next write: something to give back, else the next of the frame. Every scene goes frame by frame: every light
     * the colour of the same moment (the frame's), front to back; then the next frame from the time it is then. Lights
     * that show that colour already (and are not due for their renewal) are skipped.
     */
    _next() {
        if (this._release.length) {
            const r = this._release.shift();
            return r.light ? { r, lights: [r.light], frame: releaseFrame(r.light.bus, r.light.nad), off: true }
                : { r, lights: this.lights.filter((l) => l.bus === r.bus), frame: releaseFrame(r.bus, ALL), off: true };
        }
        if (this._groupChange) return null;
        const now = this.now(), flashing = !!(this._flash && now < this._flash.until + 50), over = !!(this._overs && this._overs.size);
        if (!this.scene && !flashing && !over) { this._doorReturns.clear(); return null; }
        if (this.scene && this.scene.g30 && !over && !flashing && !G30.matches(this.lights)) {
            this._doorReturns.clear();
            this._frame = null;
            return null;
        }
        // A blinking strip needs a short hold. Applying that timer to all
        // 19 static lights can keep the bus busy longer than the renewal.
        const backgroundMoves = this._moving(50, true);
        // While one G30 door is pulsing, use the low-slope ends of its
        // wave for renewing *unchanged* 60 s colours. Start up to 8 s
        // early. At the usual 40 s deadline every lamp is due as before.
        const signal = !backgroundMoves && !this._doorReturns.size && this._pulses.size === 1 &&
            this.scene && this.scene.g30 && G30.matches(this.lights) && this._pulses.values().next().value;
        const plateau = signal && signal.plateau;
        for (let tries = 0; tries < 2; tries++) {
            if (!this._frame || !this._frame.todo.length) {
                if (this._frame && this._frame.wrote) this._frames.push(now);
                this._phase = !this._phase;             // (overlays that blink: on one frame, off the next)
                this._frame = { t: now - this.t0, todo: this._plan(now - this.t0), wrote: false };
            }
            while (this._frame.todo.length) {
                const it = this._frame.todo.shift();
                const moving = backgroundMoves || it.blink;
                const renew = moving ? MOVE_RENEW_MS : plateau ? RENEW_MS - 8000 : RENEW_MS;
                const hold = moving ? MOVE_HOLD_S : HOLD_S;
                // renewed in time for its hold, which may be a shorter one than now's (#197: a blink's writes hold 5 s,
                // and the still colour after it was renewed only after 40 s: the car's own colour in between)
                const due = it.need.some((l) => {
                    const had = this._last.get(l);
                    // The stationary reference compares exact transmitted RGB
                    // and brightness. An animation's tolerance could stall it.
                    return !(this._startTest ? Start.same(it.want, had) : same(it.want, had)) || now - had.at > Math.min(renew, had.hold * 1000 - 2000);
                });
                if (it.blink) {
                    const light = it.lights[0], pulse = this._pulses.get(light);
                    if (pulse && now < pulse.next) continue;
                    // Another strip may have occupied the gateway since planning.
                    it.want = this.at(light);
                    if (!it.want) continue;
                } else if (!due && !it.restore) continue;
                this._frame.wrote = true;
                return Object.assign(it, { hold, frame: writeFrame(it.lights[0].bus, it.nad, it.want.rgb, it.want.bright, hold) });
            }
        }
        return null;
    }

    _canStartUpper() {
        // Check again when the gateway is available. The calibrated path
        // still needs fresh stationary data even if it falls back.
        return this.doorsReady() && (!this.startVerified || (this.startGate && !this.startGate()));
    }

    /**
     * One frame's writes: for each bus the colour most of its lights want, as one write to all of them (NAD 0), then
     * a write for each light that wants another. [{ lights (written), need (the lights it is for), want, nad }]
     */
    _plan(t) {
        const items = [], moving = this._moving(50);
        const warnings = this._overs ? Array.from(this._overs.values()).filter(o => o.door) : [];
        for (const [l, r] of this._doorReturns) {
            if (!this.lights.includes(l) || (r.key && !l.name.startsWith(DR.DOORS[r.key] + ' ')) || !this.at(l))
                this._doorReturns.delete(l);
        }
        const individual = warnings.length || this._doorReturns.size;
        // Consume once. A failed or interrupted transmission must not be
        // repeated by the next frame, even when the colour cache is empty.
        const initial = this._upperStart && t >= 0 && t <= 3000 && !individual &&
            this._canStartUpper() && Start.plan(this);
        this._upperStart = false;
        for (let bus = 0; bus < BUSES.length; bus++) {
            // (no scene: only the lights an overlay or a flash colours; the others keep the car's own colour)
            const all = this.lights.filter((l) => l.bus === bus).sort((a, b) => a.y - b.y);
            const at = all.map((l) => this.at(l, null, t)), on = all.filter((l, i) => at[i]), wants = at.filter((w) => w);
            if (!on.length) continue;
            const key = (w) => w.rgb.join() + '/' + w.bright, count = {};
            wants.forEach((w) => { count[key(w)] = (count[key(w)] || 0) + 1; });
            const g30 = G30.matches(this.lights);
            // Unverified G30, both colours new: a single bus write puts
            // all seven lines on their final colour, then the background
            // gets its own colour. NAD 0 affects the entire bus, so this
            // is never a way to restore a door or renew a live colour.
            const upper = !!initial && on.length === 19 && on.every((l, i) => {
                const had = this._last.get(l);
                return !had || !same(wants[i], {rgb:had.rgb, bright:wants[i].bright});
            });
            const top = upper ? key(initial.wants[G30.accents[0] - 1])
                : Object.keys(count).sort((a, b) => count[b] - count[a])[0];
            let most = on.length === all.length && count[top] > 1 ? wants.find(w => key(w) === top) : null;
            if (most && !moving && count[top] < on.length && on.every((l, i) => key(wants[i]) !== top || same(wants[i], this._last.get(l)))) most = null;
            if (individual || (g30 && !upper && count[top] !== on.length)) most = null;
            if (most) items.push({ upper, first: g30, lights: on, need: on.filter((l, i) => key(wants[i]) === top), want: most, nad: ALL });
            on.forEach((l, i) => { if (!most || key(wants[i]) !== top) items.push({ direct: g30, lights: [l], need: [l], want: wants[i], nad: l.nad }); });
            if (g30 && !individual && !most) items.sort((a,b) => Number(G30.accents.includes(b.nad)) - Number(G30.accents.includes(a.nad)));
            if (g30 && !individual && this.scene && this.scene.g30 && !moving && !this._own.size &&
                !(this._overs && this._overs.size)) G30.orderTrim(items);
        }
        if (!individual) return items;
        const group = this._doorGroup(items);
        if (group) return [group];
        const now = this.now(), lines = [], signals = [], trim = [], accents = [], cabin = [], rest = [];
        const firstPass = Array.from(this._doorReturns.values()).some(p => !p.due);
        for (const it of items) {
            const l = it.lights[0], pending = this._doorReturns.get(l);
            it.blink = warnings.some(o => o.test(l));
            if (it.blink) signals.push(it);
            else if (pending && now >= pending.due && (!pending.due || !firstPass)) {
                it.restore = pending;
                it.repeat = !!pending.due;
                if (pending.line) lines.push(it);
                else if (pending.cabin && G30.accents.includes(l.nad)) accents.push(it);
                else if (pending.near) trim.push(it);
                else cabin.push(it);
            } else rest.push(it);
        }
        // Keep another open door blinking between small batches.
        const other = trim.concat(accents, cabin);
        if (signals.length && other.length > 2) return lines.concat(signals, other.slice(0, 2));
        return lines.concat(signals, other, rest);
    }

    /** A still colour's writes once more (a light that missed one takes it now), or the give-back once more. */
    _again() {
        // A second pass over an already acknowledged still colour used
        // to double the interval between red samples for several seconds.
        // The close edge reasserts the entire scene twice. Keep real hold
        // deadlines and all outstanding colour changes in the normal queue.
        const signalling = this._pulses.size && this._openDoors.length && this._overs && this.scene && this.scene.g30 &&
            !this._moving(50, true) && G30.matches(this.lights) && !this._own.size &&
            Array.from(this._overs.values()).every(o => o.door);
        if (this._checkOff) { this._gave.forEach((bus) => this._release.push({ bus, again: true })); this._gave = []; }
        // (written again as a renewal is, colour unchanged: no NAD 0 over lights of another colour, #264)
        else if (!signalling) this._sentNow.forEach((l) => { const had = this._last.get(l); if (had) this._last.set(l, Object.assign({}, had, { at: -Infinity })); });
        this._sentNow.clear();
        this._frame = null;
    }

    /**
     * hold(key, true): no more writes or read-backs until every key has let go; resolves once the one under way (if
     * any) is done, or after HOLD_WAIT_MS. hold(key, false): the writing goes on (a moving scene's colours are
     * renewed, as their hold ran out meanwhile).
     */
    hold(key, on) {
        if (!on) {
            if (this._holds.delete(key) && !this._holds.size) { this.log.info('lights: writing again (' + key + ' done)'); this._kick(); }
            return Promise.resolve();
        }
        if (!this._holds.size) this.log.info('lights: holding the writes (' + key + ')');
        Start.cancel(this);
        this._cancelReturn();
        this._frame = null;
        this._holds.add(key);
        clearTimeout(this._timer); this._timer = null;
        if (!this._running) return Promise.resolve();
        return new Promise((res) => {
            const t = setTimeout(res, HOLD_WAIT_MS);
            this._idle.push(() => { clearTimeout(t); res(); });
        });
    }

    get held() { return this._holds.size > 0; }

    /** True while colours are being written (the coding read waits for them: one link to the body controller). */
    get writing() { return this._running; }

    _kick() {
        if (this._running || this._stopped || this._holds.size || !this.lights.length) return;
        clearTimeout(this._timer); this._timer = null;
        this._run().catch((e) => this.log.warn('lights: ' + e));
    }

    async _run() {
        this._running = true;
        try {
            for (;;) {
                if (this._stopped || this._holds.size) return;
                const wait = this._pauseTill - this.now();
                if (wait > 0) { this._timer = setTimeout(() => this._kick(), wait); return; }
                if (this._cmds.length) {
                    const c = this._cmds.shift();
                    let r = null;
                    try { r = await this.diag.physical(this.bdc, 0x2e, c.data, 1500, echo(0x2e, c.data), { retryBaseMs: 20, maxRetries: 10, urgent: true }); } catch (e) { r = null; }
                    c.res(r);
                    continue;
                }
                if (this._checkAt && this.now() >= this._checkAt && !this._release.length) { this._checkAt = 0; this._again(); continue; }
                if ((this._startPending || this._startTest) && !this._doorReturns.size) {
                    if (await Start.attempt(this, HOLD_S)) continue;
                    // A second selection can arrive at the await even when
                    // attempt returned false for the first one.
                    if (this._startPending && !this._release.length) continue;
                    if (this._stopped || this.held) return;
                }
                const w = this._next();
                if (!w) {
                    // all written: a still colour (or giving back) sent once more a little later
                    if (this._checks > 0 && !this._checkAt) { this._checks--; this._checkAt = this.now() + (this.checkMs || AGAIN_MS); }
                    // nothing due: a moving scene looks again soon, a still one when its next renewal is due
                    // (Garage: an overlay too. With no scene the writing ended after its first frame: an open door glowed once, a
                    // region's own colour ran out after 5 s)
                    const moving = this._moving(0), over = !!(this._overs && this._overs.size);
                    let next = moving ? 40 : this._checkAt ? Math.max(20, this._checkAt - this.now()) : 1000;
                    if (this._pulses.size && !this._moving(0, true)) {
                        next = this._checkAt ? Math.max(20, this._checkAt - this.now()) : 1000;
                        for (const [light,p] of this._pulses) {
                            if (!this.lights.includes(light) || this.carOwns(light)) this._pulses.delete(light);
                            else next = Math.min(next, Math.max(10, p.next - this.now()));
                        }
                    }
                    for (const r of this._doorReturns.values()) next = Math.min(next, Math.max(20, r.due - this.now()));
                    if (this.scene || moving || over || this._checkAt) this._timer = setTimeout(() => this._kick(), next);
                    return;
                }
                let reply = null;
                // one write at a time (the gateway takes no second); a busy gateway is asked again soon, not after 1 s
                try {
                    const send = physical => physical(this.bdc, 0x2e, w.frame, 1500, echo(0x2e, w.frame),
                        { retryBaseMs: 20, maxRetries: w.upper ? 0 : w.blink || w.restore ? 1 : 10, urgent: true });
                    if (w.blink || w.restore || w.direct || w.first || (w.off && w.r.light)) {
                        // A request waiting behind another client can be stale
                        // before it reaches the transport (close/reopen, stop).
                        const frame = this._frame;
                        let stale = false;
                        reply = await exclusive(this.diag, physical => {
                            const obsolete = w.off ? (w.r.owner ? !this.carOwns(w.r.light) : !!this.at(w.r.light))
                                : this._frame !== frame;
                            if (this._stopped || this.held || obsolete) {
                                stale = true; return;
                            }
                            if (w.upper && (!this._canStartUpper() || this._startTest ||
                                this.now() - this.t0 > 3000 || !Start.plan(this))) {
                                this._frame = null;
                                stale = true; return;
                            }
                            if (w.restore) w.restore.sent = this.now();
                            if (w.blink) {
                                // Anchor to the actual transport turn, never to the render
                                // loop. A long reply must not cause catch-up flashes.
                                const now = this.now(), light = w.lights[0];
                                w.previous = this._pulses.get(light);
                                w.pulse = this._doorPulse(light, now);
                                // The diagnostic queue may have delayed this write.
                                // Sample again at the actual turn, before advancing.
                                w.want = this.at(light);
                                w.frame = writeFrame(light.bus, w.nad, w.want.rgb, w.want.bright, w.hold);
                                this._pulses.set(light, w.pulse);
                            }
                            return send(physical);
                        });
                        if (stale) continue;
                    } else reply = await send(this.diag.physical.bind(this.diag));
                } catch (e) { this.error = String(e && e.message || e); }
                if (w.pulse) {
                    const now = this.now();
                    const p = w.pulse;
                    p.next = Math.max(p.next, now + p.pause);
                    // Do not skip a level on a missing or rejected reply.
                    // Keep the new rate limit, even for a rejected first peak.
                    if (p.phase != null && !(reply && reply[0] === 0x6e && echo(0x2e, w.frame)(reply))) {
                        p.phase = w.previous ? w.previous.phase : null;
                        p.level = w.previous ? w.previous.level : 1;
                        p.red = w.previous ? w.previous.red : 254;
                        p.plateau = w.previous ? w.previous.plateau : false;
                        p.next = Math.max(p.next, p.sent + 150, now + 20);
                    } else if (p.phase != null) {
                        G30.ackPulse(p, now, this._openDoors.length);
                    }
                    // Three or four serial replies can take longer than a
                    // half-cycle. Leave a gap after the last strip even
                    // when the first one would already be due again.
                    if (this._pulses.size > 1 && this._frame && !this._frame.todo.some(t => t.blink)) {
                        for (const p of this._pulses.values()) p.next = Math.max(p.next, now + 40);
                    }
                }
                // Between background writes, give due warnings priority.
                if (this._pulses.size && !w.blink && !w.off) this._frame = null;
                // Even a lost acknowledgment may have lit a previously
                // uncached zone while the driver selected BMW control.
                // No active look: a close in flight returns just the
                // warning strip to BMW, never the whole interior.
                if (w.blink && !this._stopped && !this._own.size && !this.at(w.lights[0]) &&
                    !this._release.some(r => !r.light || r.light === w.lights[0]))
                    this._release.push({light:w.lights[0]});
                if ((w.first || w.direct) && !w.blink && !this.scene && !(this._overs && this._overs.size) &&
                    !this._stopped && !this._release.length) {
                    this._release.push({ bus: 0 });
                    this._checks = 1; this._checkAt = 0; this._checkOff = true;
                }
                if (reply && reply[0] === 0x6e && (!(w.first || w.direct || w.restore || w.blink || (w.off && w.r.owner)) || echo(0x2e, w.frame)(reply))) {
                    if (w.restore) this._doorAck(w);
                    this._fails = 0; this.writes++; this._times.push(this.now());
                    // (a bus given back: once more later; one not taken is not)
                    if (w.off && w.r.bus !== undefined && !w.r.again && this._gave.indexOf(w.r.bus) < 0) this._gave.push(w.r.bus);
                    w.lights.forEach((l) => {
                        if (w.off) { this._last.delete(l); return; }
                        this._last.set(l, { rgb: w.want.rgb, bright: w.want.bright, at: this.now(), hold: w.hold });
                        this._sentNow.add(l);
                    });
                    if ((w.first || w.direct) && this._own.size && w.lights.some(l => this.carOwns(l)))
                        this._release = this._release.filter(r => !r.owner).concat(this._ownRelease());
                    if (this.error) { this.error = null; this.emit('change'); }
                } else {
                    if (w.upper) {
                        // A missing echo may mean that *all* colours changed.
                        // Address every zone again, even if it matched before.
                        this._last.clear();
                        if (!this._stopped && this._own.size)
                            for (const l of w.lights) if (this.carOwns(l) && !this._release.some(r=>!r.light || r.light===l))
                                this._release.push({light:l,owner:true});
                    }
                    if (w.first || w.restore) this._frame = null;
                    if (w.restore && this._doorReturns.get(w.lights[0]) === w.restore) {
                        // A rejected or ambiguous group gets no second
                        // broadcast. Restore *all* addresses individually.
                        if (w.first) w.restore.group = false;
                        // One addressed retry. A persistent refusal must not
                        // starve other doors or a subsequent discovery.
                        else if (w.restore.retried) {
                            this._doorReturns.delete(w.lights[0]);
                            this._last.delete(w.lights[0]);
                        } else w.restore.retried = true;
                    }
                    // a give-back not taken: tried RELEASE_TRIES times, then left (the light's colour runs out by itself
                    // within its hold), so a body module that has gone to sleep is not asked again and again
                    if (w.off && (!w.r.owner || this.carOwns(w.r.light)) && (w.r.tries || 0) + 1 < RELEASE_TRIES) this._release.push(Object.assign({}, w.r, { tries: (w.r.tries || 0) + 1 }));
                    this.error = reply ? 'the body module refused (' + (reply[2] || 0).toString(16) + ')' : this.error || 'no answer from the body module';
                    if (++this._fails >= FAILS) {
                        this.log.warn('lights: ' + this.error + ', pausing');
                        this._fails = 0; this._pauseTill = this.now() + (!reply && linkBusy(this.error) ? BUSY_PAUSE_MS : PAUSE_MS);
                        this._last.clear();
                        this.emit('change');
                    }
                }
            }
        } finally {
            this._running = false;
            const idle = this._idle; this._idle = [];
            idle.forEach((f) => f());
        }
    }
}

module.exports = { Lights, HOLD_S, RENEW_MS, MOVE_HOLD_S };
