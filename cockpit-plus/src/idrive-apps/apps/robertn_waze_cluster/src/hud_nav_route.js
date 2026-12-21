'use strict';

/* Read-only CarPlay next maneuver for the Maps HUD; Node 8.
 * The decoder is an unchanged copy of apps/redline/nav.js. The recorded
 * source is Apple Maps on G21, not a Yandex/G30 compatibility claim.
 * See tests/README.md for the method schema, fixture and license provenance.
 */
const EventEmitter = require('events');
const nav = require('./redline_nav.js');
const distanceOf = require('./hud_eta_route.js').distanceOf;

const STALE_MS = nav.STALE_MS;
const QUERY_MS = 1000;
const SERVICE = { iface: 'de.bmw.infotainment.navigation.guiding.GuidanceEventList', instance: 'Main_Instance', method: 'queryContent' };
const DISTANCE_UNITS = { km: 'KM', m: 'METER', mi: 'MILE_US', yd: 'YARD', ft: 'FEET' };
const TURN_LABELS = {
    STRAIGHT_ON: 'Прямо', LEFT: 'Налево', SLIGHT_LEFT: 'Левее', HARD_LEFT: 'Резко налево',
    RIGHT: 'Направо', SLIGHT_RIGHT: 'Правее', HARD_RIGHT: 'Резко направо',
    UTURN_LEFT: 'Разворот налево', UTURN_RIGHT: 'Разворот направо'
};
const BRANCH_LABELS = {
    BRANCH_LEFT: 'Налево', BRANCH_RIGHT: 'Направо', HIGHWAY_IN_LEFT: 'На трассу налево', HIGHWAY_IN_RIGHT: 'На трассу направо',
    HIGHWAY_IN_STRAIGHT: 'На трассу прямо', HIGHWAY_OUT_LEFT: 'Съезд налево', HIGHWAY_OUT_RIGHT: 'Съезд направо',
    HIGHWAY_OUT_STRAIGHT: 'Съезд прямо', FORK_LEFT: 'На развилке левее', FORK_RIGHT: 'На развилке правее',
    TRIPLE_FORK_LEFT: 'На развилке левее', TRIPLE_FORK_RIGHT: 'На развилке правее', TRIPLE_FORK_STRAIGHT: 'На развилке прямо',
    OVERPASS: 'По эстакаде', UNDERPASS: 'Под эстакадой'
};
function object(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function own(obj, key) { return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : null; }
function finite(v) { return typeof v === 'number' && isFinite(v); }

// Literally the read request used in apps/redline/navlog.js: one view from the
// current car position, six events, at the same 1 Hz rate as that application.
function eventQuery() {
    return { viewConfigs: [{
        viewport: { startPoint: { anchorPoint: { standardReferencePoint: 'CCP' }, offsets: [] }, maxElementCount: 6, endPoints: [],
            includedTypes: ['INCLUDE_ACTIVE_MANEUVERS', 'INCLUDE_LANE_GUIDINGS', 'INCLUDE_ALONG_MAIN_ROAD', 'INCLUDE_DESTINATIONS'] },
        options: [], minimumUpdateIntervalMs: 1000, segmentItemRasterLength: 100
    }] };
}

// Keep the first non-passive event. A malformed/unknown first maneuver must
// not be replaced with a known turn AFTER it, whose distance means something
// else. This only inspects the union; all direction enums remain in Redline.
function firstBody(reply) {
    const view = reply.viewContent[0], events = view.eventsInView;
    for (let i = 0; i < events.length; i++) {
        const e = object(events[i]) && object(events[i].maneuver) ? events[i].maneuver : events[i];
        if (!object(e)) return null;
        const keys = Object.keys(e).filter((k) => object(e[k]));
        if (keys.length !== 1) return null;
        if (own(nav.SKIP, keys[0])) continue;
        return { kind: keys[0], body: e[keys[0]] };
    }
    return null;
}

function decodeNext(reply) {
    try {
        const decoded = nav.decodeEvents(reply);
        if (!decoded.ok || !decoded.events.length) return null;
        const source = firstBody(reply);
        if (!source) return null;
        const m = nav.decodeEvent({ [source.kind]: source.body });
        if (!m || m.unreliable || m.kind === 'follow') return null;
        const body = source.body;
        let label = null, dir = m.dir, side = m.side, exit = m.exit, angle = m.exitAngle;
        if (m.kind === 'turn') label = own(TURN_LABELS, dir);
        else if (m.kind === 'branch') label = own(BRANCH_LABELS, dir);
        else if (m.kind === 'keep') label = dir === 'LEFT' ? 'Держитесь левее' : dir === 'RIGHT' ? 'Держитесь правее' : null;
        else if (m.kind === 'lanechange') label = dir === 'LEFT' ? 'Перестройтесь влево' : dir === 'RIGHT' ? 'Перестройтесь вправо' : null;
        else if (m.kind === 'roundabout') {
            // Redline has a left-traffic default. Do not copy that default to
            // a Russian car when the service did not report its traffic side.
            side = body.driveDirection === 'LEFT' || body.driveDirection === 1 ? 'left' :
                body.driveDirection === 'RIGHT' || body.driveDirection === 2 ? 'right' : null;
            if (!finite(body.exitNumber) || Math.floor(body.exitNumber) !== body.exitNumber) exit = null;
            if (!finite(body.exitAngle)) angle = null;
            label = exit ? 'Круг: съезд ' + exit : 'Круговое движение';
        } else if (m.kind === 'destination') {
            const p = body.position;
            if (['LEFT', 'CENTER', 'RIGHT', 'NOT_DIGITIZED'].indexOf(p) < 0 && [1, 2, 3, 4].indexOf(p) < 0) dir = null;
            label = body.isCheckeredFlag === true ? 'Цель маршрута' : body.isCheckeredFlag === false ? 'Промежуточный пункт' : 'Пункт маршрута';
        } else if (m.kind === 'transport') {
            // Its decoder's FERRY fallback is not evidence that a ferry exists.
            if (body.type === 'FERRY' || body.type === 0) label = 'На паром';
            else if (body.type === 'CAR_TRAIN' || body.type === 1) label = 'На автопоезд';
        }
        if (!label) return null;
        const fd = body.formattedDistance;
        const badText = object(fd) && typeof fd.distance === 'string' && /[\u0000-\u001f\u007f]/.test(fd.distance);
        const d = badText ? null : distanceOf({ distance: m.dist, unit: own(DISTANCE_UNITS, m.unit) });
        return { kind: m.kind, dir: dir, geom: m.geom, exit: exit, exitAngle: angle, side: side,
            distance: d ? d.text : null, label: label };
    } catch (e) { return null; }
}

class NavigationTracker {
    constructor() {
        this.probing = false; this.lastTurn = null; this.blockedTurn = null;
        this.active = false; this.warming = false; this.routeEpoch = null;
        this.sequence = 0; this.clear();
    }
    gate(state) {
        const probing = object(state) && state.warming === true && state.probe === true && finite(state.epoch);
        const active = probing || (object(state) && state.active === true && finite(state.epoch));
        const epoch = object(state) && finite(state.epoch) ? state.epoch : null;
        const warming = !active && epoch !== null && state.warming === true;
        if (active === this.active && warming === this.warming && epoch === this.routeEpoch) {
            this.probing = probing;
            return false;
        }
        if (this.lastTurn) this.blockedTurn = this.lastTurn;
        this.lastTurn = null;
        this.probing = probing;
        this.active = active; this.warming = warming; this.routeEpoch = epoch; this.sequence++;
        this.clear();
        return true;
    }
    clear() { this.current = null; this.at = null; }
    receive(reply, now, askedSequence) {
        if (!this.active || askedSequence !== this.sequence) return false;
        const turn = decodeNext(reply), key = turn && JSON.stringify(turn);
        if (this.probing && key === this.blockedTurn) { this.clear(); return false; }
        if (turn) { this.lastTurn = key; this.blockedTurn = null; }
        this.current = turn; this.at = this.current ? now : null;
        return true;
    }
    snapshot(now) {
        if (!this.active || !this.current || this.at === null) return null;
        const age = now - this.at;
        return finite(age) && age >= 0 && age < STALE_MS ? Object.assign({}, this.current) : null;
    }
}

function nativeProxy(proxy) {
    // The named-parameter native contract is used by kit/runtime/signals.js.
    // _someIpProxy is the SDK wrapper's native proxy. Do not guess whether a
    // generated typed queryContent method wants an object or positional args.
    if (proxy && typeof proxy.callMethod === 'function') return proxy;
    if (proxy && proxy._someIpProxy && typeof proxy._someIpProxy.callMethod === 'function') return proxy._someIpProxy;
    return null;
}

class HudNavRoute extends EventEmitter {
    constructor(someipBuilders, logger, options) {
        super();
        const o = options || {};
        this.builders = someipBuilders; this.log = logger || {}; this.route = o.route;
        // Same monotonic clock as Redline: setting the car/system date must
        // not extend a turn's lifetime or make an expired turn reappear.
        this.now = o.now || nav.mono; this.later = o.setTimeout || setTimeout; this.cancel = o.clearTimeout || clearTimeout;
        this.tracker = new NavigationTracker(); this.running = false; this.generation = 0;
        this.proxy = null; this.raw = null; this.busy = false; this.due = 0; this.failures = 0; this.warned = false;
        this.timer = null; this.published = 'null'; this.queue = Promise.resolve();
        this.setupFailures = 0;
        this.onNavigation = (state) => this._gate(state);
    }
    _within(promise, ms) {
        return new Promise((resolve, reject) => {
            const timer = this.later(() => reject(new Error('maneuver read timeout')), ms);
            Promise.resolve(promise).then((v) => { this.cancel(timer); resolve(v); }, (e) => { this.cancel(timer); reject(e); });
        });
    }
    _native(fn, ms) {
        const call = () => this._within(Promise.resolve().then(fn), ms || 3000);
        // Share the existing ETA native queue: optional service setup and a
        // query must not enter the SDK binding at the same time.
        if (this.route && typeof this.route._native === 'function') return this.route._native(call);
        const run = () => new Promise((resolve, reject) => setImmediate(() => call().then(resolve, reject)));
        const p = this.queue.then(run, run); this.queue = p.catch(() => {}); return p;
    }
    _valid(gen) { return this.running && this.generation === gen; }
    _publish() {
        const value = this.snapshot(), key = JSON.stringify(value);
        if (key !== this.published) { this.published = key; this.emit('change', value); }
    }
    _gate(state) {
        if (!this.running || !this.tracker.gate(state)) return;
        this.due = 0; this._publish(); this._drive();
    }
    _close(p) {
        if (!p || typeof p.shutdown !== 'function') return Promise.resolve();
        return this._native(() => p.shutdown()).catch(() => {});
    }
    _drop() {
        const p = this.proxy; this.generation++; this.proxy = null; this.raw = null; this.busy = false;
        return this._close(p);
    }
    _warn() {
        if (!this.warned && this.log.warn) this.log.warn('HUD: CarPlay maneuver read unavailable');
        this.warned = true;
    }
    _setup() {
        if (!this.running || this.busy || this.proxy) return Promise.resolve();
        const gen = this.generation; this.busy = true;
        let incompatible = false;
        return this._native(() => {
            if (!this._valid(gen)) return null;
            return Promise.resolve(this.builders.buildTypedProxy(SERVICE.iface, SERVICE.instance)).then((p) => {
                if (!this._valid(gen)) { this._close(p); return null; }
                return p;
            });
        }).then((p) => {
            if (!p || !this._valid(gen)) return null;
            this.proxy = p;
            if (typeof p.init !== 'function') throw new Error('no maneuver proxy init');
            return this._native(() => this._valid(gen) ? p.init() : undefined).then(() => p);
        }).then((p) => {
            if (!p || !this._valid(gen)) return;
            if (typeof p.waitUntilAvailable !== 'function') throw new Error('no maneuver availability');
            return this._native(() => this._valid(gen) ? p.waitUntilAvailable(3000) : undefined).then(() => {
                if (!this._valid(gen)) return;
                this.raw = nativeProxy(p);
                if (!this.raw) { incompatible = true; throw new Error('native read method unavailable'); }
                this.busy = false; this.setupFailures = this.failures = 0; this.warned = false;
                return this._read();
            });
        }).catch(() => {
            if (!this._valid(gen)) return;
            this.tracker.clear(); this._publish(); this._warn();
            // The first service registration can race CarPlay launch.
            // Retain long backoff on a permanently incompatible wrapper.
            const wait = incompatible ? 30000 :
                [1000, 2000, 4000, 8000, 15000][this.setupFailures++] || 30000;
            this.due = this.now() + wait;
            return this._drop();
        });
    }
    _read() {
        if (!this.running || !this.tracker.active || this.busy || !this.raw) return Promise.resolve();
        const gen = this.generation, sequence = this.tracker.sequence, raw = this.raw;
        this.busy = true; this.due = this.now() + QUERY_MS;
        return this._native(() => {
            if (!this._valid(gen) || !this.tracker.active || sequence !== this.tracker.sequence) return null;
            this.due = this.now() + QUERY_MS;
            return raw.callMethod(SERVICE.method, eventQuery(), 900);
        }, 900).then((reply) => {
            if (!this._valid(gen)) return;
            const accepted = this.tracker.receive(reply, this.now(), sequence);
            if (accepted && this.tracker.probing && this.tracker.current &&
                this.route && typeof this.route.confirmTurn === 'function')
                this.route.confirmTurn(this.tracker.routeEpoch);
            this.failures = 0; this.warned = false; this.busy = false;
            if (sequence !== this.tracker.sequence) this.due = 0;
            this._publish();
        }, () => {
            if (!this._valid(gen)) return;
            this.busy = false;
            if (sequence !== this.tracker.sequence) { this.due = 0; return; }
            // Retry one failed read on the next tick. Do not refresh
            // the sample's timestamp. A real empty maneuver, termination,
            // epoch change or expiry clears it independently of this path.
            this.failures++;
            if (this.failures > 1 || !this.tracker.snapshot(this.now()) ||
                this.now() - this.tracker.at >= QUERY_MS + 500) this.tracker.clear();
            this._publish(); this._warn();
            if (this.failures >= 5) { this.due = this.now() + 30000; return this._drop(); }
            this.due = this.now() + (this.failures > 1 ? 2000 : 200);
        });
    }
    _drive() {
        if (!this.running || this.busy || this.now() < this.due) return Promise.resolve();
        // Plain warmup only connects. The explicit probe also requires
        // a fresh active CarPlay signal and an unambiguous provider.
        if (!this.proxy && (this.tracker.active || this.tracker.warming)) return this._setup();
        return this._read();
    }
    _tick() {
        if (!this.running) return;
        this._publish(); this._drive();
        this.timer = this.later(() => this._tick(), 250);
    }
    start() {
        if (this.running) return this.ready || Promise.resolve();
        this.running = true; this.generation++; this.due = 0;
        if (this.route && typeof this.route.on === 'function') this.route.on('navigation', this.onNavigation);
        this.tracker.gate(this.route && typeof this.route.navigationState === 'function' ? this.route.navigationState() : null);
        this._publish(); this.ready = this._drive(); this.timer = this.later(() => this._tick(), 250);
        return this.ready;
    }
    stop() {
        this.running = false;
        if (this.route && typeof this.route.removeListener === 'function') this.route.removeListener('navigation', this.onNavigation);
        if (this.timer !== null) { this.cancel(this.timer); this.timer = null; }
        this.tracker.gate(null); this.tracker.clear(); this._publish();
        return this._drop();
    }
    snapshot(now) { return this.running ? this.tracker.snapshot(now === undefined ? this.now() : now) : null; }
}

module.exports = { HudNavRoute, NavigationTracker, decodeNext, eventQuery, nativeProxy, SERVICE, STALE_MS, QUERY_MS };
