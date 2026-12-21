'use strict';

/* Read-only route data for the Maps HUD. Node 8 compatible.
 * DestinationInfo schema: arefahmad/idrive7-apps, commit 1f4936ac667b,
 * apps/aref_eta/eta/route.js. Independently implemented; see tests/README.md.
 * No navigation/traffic guesses or server-clock ETA. An arrival is shown only
 * after checking it against the car's own displayed clock and time remaining.
 */
const EventEmitter = require('events');

const STALE_MS = 90000;
const CLOCK_STALE_MS = 30000;
const STARTUP_MS = 8000;
// cluster-render drops an unused guide reservation after 12 s. Do not
// renew it from a timer, a cached provider or map updates.
const OBSOLETE = Symbol('obsolete read');
const ACTIVE_POLL_MS = 4000;
const ACTIVE_FRESH_MS = 10000;
const PROVIDER_LEAD_MS = 2000;
const NONE = 4294967295;
const MAX_TRAVEL_SEC = 7 * 86400;
const UNITS = {
    KM: 'км', MILE_UK: 'мили', MILE_US: 'мили', METER: 'м', YARD: 'ярд', FEET: 'фут',
    1: 'км', 2: 'мили', 3: 'мили', 4: 'м', 5: 'ярд', 6: 'фут'
};
const PROVIDERS = ['NONE', 'CAR_PLAY', 'ANDROID_AUTO', 'CAR_LIFE', 'OTHER'];
const SERVICES = [
    { source: 'carplay', iface: 'de.bmw.infotainment.a4a.carplay.CarPlayManager', instance: 'CarPlayManagerInst1', fields: ['projectedGuidanceActive', 'projectedGuidanceMetadataAvailable'] },
    { source: 'guidance', iface: 'de.bmw.infotainment.navigation.guiding.Guidance', instance: 'Main_Instance', fields: ['guidingProvider'] },
    { source: 'projected', iface: 'de.bmw.infotainment.navigation.projectedmodeguiding.ProjectedModeGuiding', instance: 'Main_Instance', fields: ['waypoints'] },
    { source: 'androidauto', iface: 'de.bmw.infotainment.sdi.aap.androidautoprojectedmanager.AndroidAutoProjectedManager', instance: 'AndroidAutoProjectedManagerInst1', fields: ['projectedGuidanceActive', 'projectedGuidanceMetadataAvailable'] },
    { source: 'clock', iface: 'de.bmw.infotainment.KombiIF', instance: '1', fields: ['statusShowTimeDate'] }
];

function object(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function number(v) {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (typeof v !== 'string' || !/^\d+(?:\.\d+)?$/.test(v.trim())) return null;
    const n = Number(v.trim());
    return isFinite(n) ? n : null;
}
function integer(v, min, max) {
    const n = number(v);
    return n !== null && n >= min && n <= max && Math.floor(n) === n ? n : null;
}
function enumValue(v) {
    if (!object(v)) return v;
    if (v.name !== undefined) return v.name;
    return v.value;
}
function provider(v) {
    const p = enumValue(v);
    if (typeof p === 'number' && Math.floor(p) === p) return PROVIDERS[p] || 'OTHER';
    return PROVIDERS.indexOf(p) >= 0 ? p : (p === null || p === undefined ? null : 'OTHER');
}
function pad(v) { return (v < 10 ? '0' : '') + v; }
function isInvalid(v) { return v === true || v === 1 || v === 'true'; }

function arrivalOf(value) {
    if (!object(value) || !object(value.time)) return null;
    const t = value.time, d = object(value.date) ? value.date : {};
    if (isInvalid(d.invalid) || isInvalid(t.invalid)) return null;
    const h = integer(t.hour === undefined ? t.hours : t.hour, 0, 23);
    const m = integer(t.minute === undefined ? t.minutes : t.minute, 0, 59);
    const s = t.seconds === undefined ? 0 : integer(t.seconds, 0, 59);
    return h === null || m === null || s === null ? null : pad(h) + ':' + pad(m);
}

/* Verified typed field names/status rule are the same as kit/runtime/carclock.js.
 * No UTC offset or process.env.TZ is inferred. A false clock status means the
 * cluster itself shows --:--; it cannot validate an arrival time.
 */
function clockSeconds(show) {
    if (!object(show)) return null;
    const status = integer(show.statusDisplayClockTimeDate, 0, 14);
    if (status === null || status % 2 !== 1) return null;
    const h = integer(show.displayHour, 0, 23), m = integer(show.displayMinute, 0, 59), s = integer(show.displaySecond, 0, 59);
    return h === null || m === null || s === null ? null : (h * 60 + m) * 60 + s;
}
function daySeconds(s) { return ((s % 86400) + 86400) % 86400; }
function timeText(seconds) { const mins = Math.floor(daySeconds(seconds) / 60); return pad(Math.floor(mins / 60)) + ':' + pad(mins % 60); }

/* FinalDestinationInfo may contain UTC while its includedTimeOffset.valid
 * remains false, even though its hour/minute are valid. Check a new payload
 * once against the car's displayed time plus its actual travelTime. A whole
 * quarter-hour difference can be a time zone; arbitrary differences are not
 * guessed. Keep duration/distance independently when arrival is unavailable.
 */
function arrivalCandidate(info, decoded, at) {
    if (!decoded || !decoded.arrival) return null;
    const travel = integer(info.travelTime, 1, MAX_TRAVEL_SEC - 1);
    if (travel === null) return null;
    const t = info.estimatedArrivalTime.time;
    const h = integer(t.hour === undefined ? t.hours : t.hour, 0, 23), m = integer(t.minute === undefined ? t.minutes : t.minute, 0, 59);
    const s = t.seconds === undefined ? 0 : integer(t.seconds, 0, 59);
    return { seconds: (h * 60 + m) * 60 + s, text: decoded.arrival, travel: travel, at: at };
}

/* FormattedDistance.rawDistance is deliberately ignored. In the recorded G21
 * manoeuvres it stays 1 while the display changes from 1 km to 900 m.
 * Preserve the navigator's displayed quantity; only localise its unit/decimal.
 */
function distanceOf(fd) {
    if (!object(fd)) return null;
    const rawUnit = enumValue(fd.unit);
    const unit = Object.prototype.hasOwnProperty.call(UNITS, rawUnit) ? UNITS[rawUnit] : null;
    if (!unit || (typeof fd.distance !== 'string' && typeof fd.distance !== 'number')) return null;
    let s = String(fd.distance).trim().replace(/[\u00a0\u202f]/g, ' ');
    if (!s || s.length > 24 || /[\u0000-\u001f\u007f]/.test(s)) return null;
    // Both decimal separators and grouped thousands occur in phone output.
    // Do not guess whether a comma with three digits is a decimal or thousands.
    if (!/^\d+(?:[.,]\d+)?$/.test(s) && !/^\d{1,3}(?:[ ,.]\d{3})+(?:[.,]\d{1,2})?$/.test(s)) return null;
    const digits = s.replace(/[ ,\.]/g, '');
    if (digits === String(NONE)) return null;
    const zero = /^0+(?:[.,]0+)?$/.test(s);
    if (/^\d+\.\d{1,2}$/.test(s)) s = s.replace('.', ',');
    return { text: s + ' ' + unit, zero: zero };
}

function durationOf(seconds) {
    if (seconds === null || seconds <= 0) return null;
    if (seconds < 60) return '< 1 мин';
    const mins = Math.ceil(seconds / 60);
    if (mins < 60) return mins + ' мин';
    const h = Math.floor(mins / 60), m = mins % 60;
    return h + ' ч' + (m ? ' ' + m + ' мин' : '');
}

function decodeDestination(info) {
    if (!object(info)) return null;
    const travel = integer(info.travelTime, 0, MAX_TRAVEL_SEC - 1);
    const d = distanceOf(info.formattedDistance);
    // Only an explicit zero duration AND explicit zero displayed distance
    // establishes arrival. Missing fields are not zero, nor is rawDistance.
    if (travel === 0 && d && d.zero) return null;
    const out = {
        arrival: arrivalOf(info.estimatedArrivalTime),
        duration: durationOf(travel),
        distance: d ? d.text : null
    };
    return out.arrival || out.duration || out.distance ? out : null;
}

function finalDestination(list) {
    if (!Array.isArray(list) || !list.length) return null;
    for (let i = list.length - 1; i >= 0; i--) {
        if (object(list[i]) && list[i].isCheckeredFlag === true) return list[i];
    }
    return list[list.length - 1];
}

function snapshotKey(value) {
    try {
        const key = JSON.stringify(value);
        return typeof key === 'string' && key.length <= 65536 ? key : null;
    } catch (e) { return null; }
}

/* Pure state: no timers or SDK. An epoch changes whenever a reply from before a
 * reset must no longer be trusted. Values requested in an earlier epoch are
 * ignored; unchanged callbacks cannot resurrect a cleared route or extend TTL.
 */
class RouteTracker {
    constructor(options) {
        const o = options || {};
        this.staleMs = o.staleMs || STALE_MS;
        this.epoch = 0;
        this.clear();
    }

    clear() {
        this.flags = {
            carplay: { active: null, metadata: null, available: null },
            androidauto: { active: null, metadata: null, available: null }
        };
        this.projectedAvailable = null;
        this.provider = null;
        this.current = null;
        this.lastKey = null;
        this.blockedKey = null;
        this.at = null;
        this.clock = null;
        this.blockedClockSeconds = null;
        this.pendingArrival = null;
        this.liveTurn = false;
        this.epoch++;
    }

    _guide() {
        if (this.projectedAvailable === false) return null;
        const allowed = (name) => {
            const f = this.flags[name];
            const confirmedTurn = name === 'carplay' && this.provider === 'CAR_PLAY' &&
                this.carPlayActive() && this.liveTurn;
            return f.available !== false && f.active === true && (f.metadata !== false || confirmedTurn);
        };
        if (this.provider === 'CAR_PLAY') return allowed('carplay') ? 'carplay' : null;
        if (this.provider === 'ANDROID_AUTO') return allowed('androidauto') ? 'androidauto' : null;
        if (this.provider && this.provider !== 'NONE') return null;
        const cp = allowed('carplay'), aa = allowed('androidauto');
        return cp === aa ? null : cp ? 'carplay' : 'androidauto';
    }

    carPlayActive() {
        const cp = this.flags.carplay;
        return cp.available !== false && cp.active === true && this.flags.androidauto.active !== true;
    }

    _reset() {
        if (this.lastKey !== null) this.blockedKey = this.lastKey;
        this.current = null;
        this.at = null;
        this.lastKey = null;
        this.pendingArrival = null;
        this.liveTurn = false;
        this.epoch++;
    }

    _checkArrival(now) {
        const c = this.clock, a = this.pendingArrival;
        if (!c || !a || !this.current) return;
        const age = now - c.at;
        if (!isFinite(age) || age < 0 || age > CLOCK_STALE_MS) return;
        // A first clock sample can follow the route payload: use the car's
        // clock at that payload's receipt, never today's time on every tick.
        const expected = daySeconds(c.seconds + (a.at - c.at) / 1000 + a.travel);
        const gap = daySeconds(a.seconds - expected + 43200) - 43200;
        const diff = Math.abs(gap), quarters = Math.round(diff / 900);
        if (diff <= 120) this.current.arrival = a.text;
        else if (quarters >= 1 && Math.abs(diff - quarters * 900) <= 120) this.current.arrival = timeText(expected);
        this.pendingArrival = null; // mismatch is also a completed one-time check
    }

    _clearClock() {
        if (this.clock) this.blockedClockSeconds = this.clock.seconds;
        this.clock = null;
    }

    available(source, on) {
        const before = this._guide();
        if (source === 'clock') {
            if (on === false) this._clearClock();
        } else if (source === 'projected') {
            const was = this.projectedAvailable;
            this.projectedAvailable = on === true;
            if (on === false && was !== false) this._reset();
        } else if (this.flags[source]) {
            const f = this.flags[source];
            f.available = on === true;
            if (on === false) { f.active = null; f.metadata = null; }
        } else if (source === 'guidance' && on === false) {
            // A missing optional provider service does not invalidate good
            // phone data, but its last provider must not remain authoritative.
            if (this.provider !== null) { this.provider = null; this._reset(); }
        }
        if (before !== this._guide()) this._reset();
    }

    field(source, name, value, now, askedEpoch) {
        if (askedEpoch !== undefined && askedEpoch !== this.epoch) return false;
        if (source === 'clock' && name === 'statusShowTimeDate') {
            const seconds = clockSeconds(value);
            if (seconds === null) this._clearClock();
            // Repeated getter replies containing a frozen clock are not a
            // new time sample and cannot postpone its freshness limit, nor
            // resurrect a clock cleared after a service loss/invalid status.
            else if ((!this.clock && seconds !== this.blockedClockSeconds) || (this.clock && this.clock.seconds !== seconds)) {
                this.clock = { seconds: seconds, at: now };
                this.blockedClockSeconds = null;
            }
            this._checkArrival(now);
            return true;
        }
        if (source === 'projected' && name === 'waypoints') {
            const key = snapshotKey(value);
            const final = finalDestination(value), decoded = decodeDestination(final);
            if (key === null || !decoded) {
                if (this.current !== null || this.lastKey !== null) this._reset();
                return true;
            }
            if (!this._guide()) {
                // A new CarPlay route may report its first waypoints while
                // metadata is still false and Android Auto is idle. Preserve
                // the previous route's blocked key. Require a fresh read once
                // metadata arrives, never display the early value directly.
                if ((!this.provider || this.provider === 'NONE' || this.provider === 'CAR_PLAY') &&
                    this.carPlayActive() && this.flags.carplay.metadata === false) return false;
                // Remember an inactive service's cache so a later true flag
                // does not turn its identical last route into fresh data.
                if (this.flags.carplay.active === false || this.flags.androidauto.active === false || this.blockedKey !== null) this.blockedKey = key;
                return false;
            }
            if (key === this.blockedKey || key === this.lastKey) return false;
            this.blockedKey = null;
            this.lastKey = key;
            this.current = decoded;
            this.at = now;
            this.pendingArrival = arrivalCandidate(final, decoded, now);
            this.current.arrival = null;
            this._checkArrival(now);
            return true;
        }
        const before = this._guide(), oldProvider = this.provider;
        if (source === 'guidance' && name === 'guidingProvider') this.provider = provider(value);
        else if (this.flags[source]) {
            if (name === 'projectedGuidanceActive') this.flags[source].active = value === true;
            else if (name === 'projectedGuidanceMetadataAvailable') {
                this.flags[source].metadata = value === true ? true : value === false ? false : null;
                if (source === 'carplay' && value === true) this.liveTurn = false;
            }
        }
        const after = this._guide();
        // The provider often arrives after the active flag and waypoints.
        // Confirming the same single phone does not start a second route.
        const confirmed = (!oldProvider || oldProvider === 'NONE') && before && before === after &&
            ((after === 'carplay' && this.provider === 'CAR_PLAY') ||
             (after === 'androidauto' && this.provider === 'ANDROID_AUTO'));
        if (before !== after || (oldProvider !== this.provider && !confirmed)) this._reset();
        return true;
    }

    snapshot(now) {
        if (!this._guide() || this.current === null || this.at === null) return null;
        const age = now - this.at;
        if (!isFinite(age) || age < 0 || age >= this.staleMs) return null;
        return this.current.arrival || this.current.duration || this.current.distance ? Object.assign({}, this.current) : null;
    }

    // Maneuvers use a separate service and need not have an ETA/waypoint. They
    // require an explicit CarPlay provider; the ETA fallback for an unknown
    // provider must never expose BMW/Android Auto turns as CarPlay guidance.
    navigationState() {
        const selected = this.provider === 'CAR_PLAY' && this.carPlayActive();
        const waiting = this.flags.carplay.metadata === false;
        return { active: selected && !waiting, warming: selected && waiting, epoch: this.epoch };
    }
}

/* SDK adapter follows the typed-proxy API already used by profile_sync.js.
 * Fields are subscribed and read, never written. Getter errors clear the route
 * and rebuild that service; explicit stop signals arrive without waiting for
 * the poll. Timers / clock are injectable for off-car tests.
 */
class HudEtaRoute extends EventEmitter {
    constructor(someipBuilders, logger, options) {
        super();
        const o = options || {};
        this.builders = someipBuilders;
        this.log = logger || {};
        this.now = o.now || Date.now;
        this.later = o.setTimeout || setTimeout;
        this.cancel = o.clearTimeout || clearTimeout;
        this.pollMs = o.pollMs || 15000;
        this.readMs = o.readMs || 3000;
        this.retryMs = o.retryMs || 15000;
        this.tracker = new RouteTracker(o);
        this.running = false;
        this.generation = 0;
        this.records = [];
        this.timer = null;
        this.published = 'null';
        this.navigationPublished = null;
        this.preparePublished = false;
        this.activeAt = -Infinity;
        this.leadUntil = 0;
        this.startupUntil = 0;
        this.firstHintUntil = 0;
        this.nativeQueue = Promise.resolve();
    }

    _within(promise, deadline) {
        return new Promise((resolve, reject) => {
            const timer = this.later(() => reject(new Error('navigation read timeout')), deadline ? Math.min(this.readMs, deadline) : this.readMs);
            Promise.resolve(promise).then((v) => { this.cancel(timer); resolve(v); }, (e) => { this.cancel(timer); reject(e); });
        });
    }

    _native(fn) {
        // Fresh native tick, one build/init at a time (as in the shared kit).
        const call = () => new Promise((resolve, reject) => {
            setImmediate(() => { try { Promise.resolve(fn()).then(resolve, reject); } catch (e) { reject(e); } });
        });
        // The timeout starts when the queued native call actually begins;
        // one unavailable optional service must not time out all later ones.
        const run = () => this._within(call());
        const p = this.nativeQueue.then(run, run);
        this.nativeQueue = p.catch(() => {});
        return p;
    }

    _valid(rec, gen) { return this.running && rec.generation === gen; }

    _publish(freshActive) {
        const now = this.now(), t = this.tracker, age = now - this.activeAt;
        const confirmed = t.carPlayActive() && age >= 0 && age < ACTIVE_FRESH_MS;
        if (t.liveTurn && !confirmed) t._reset();
        const leading = t.provider === 'CAR_PLAY' && now < this.leadUntil && now >= this.leadUntil - PROVIDER_LEAD_MS;
        const prepare = this.running && t.flags.carplay.available === true &&
            (!t.provider || t.provider === 'NONE' || t.provider === 'CAR_PLAY') &&
            t.flags.androidauto.active !== true && (confirmed || leading);
        if (prepare !== this.preparePublished) {
            this.preparePublished = prepare;
            this.startupUntil = prepare ? this.now() + STARTUP_MS : 0;
            this.emit('prepare', prepare);
        } else if (prepare && confirmed && freshActive) {
            this.emit('prepare', true);
        }
        const navigation = this.navigationState(), navigationKey = JSON.stringify(navigation);
        if (navigationKey !== this.navigationPublished) {
            this.navigationPublished = navigationKey;
            this.emit('navigation', navigation);
        }
        const value = this.snapshot(), key = JSON.stringify(value);
        if (key === this.published) return;
        this.published = key;
        this.emit('change', value);
    }

    _receive(rec, name, value, askedEpoch, notification) {
        const t = this.tracker, before = t.epoch, previous = t.provider;
        const source = rec.service.source, now = this.now();
        // A live first destination can precede both flags. Do not blacklist
        // it as an idle getter result. The event itself is never displayed.
        // Re-read the flags, then the destination in the new route epoch.
        if (!this.hadRoute && !t._guide() && !t.current && !t.flags.androidauto.active &&
            (!t.provider || t.provider === 'NONE' || t.provider === 'CAR_PLAY') &&
            ((source === 'projected' && snapshotKey(value) !== t.blockedKey && decodeDestination(finalDestination(value))) ||
             (source === 'carplay' && name === 'projectedGuidanceMetadataAvailable' && value === true))) {
            if (notification) this.firstHintUntil = now + STARTUP_MS;
            if (source === 'projected' && now < this.firstHintUntil) return;
        }
        t.field(source, name, value, now, askedEpoch);
        const flag = source === 'carplay' && name === 'projectedGuidanceActive';
        if (flag) {
            this.activeAt = value === true ? now : -Infinity;
            this.leadUntil = 0;
            // A route can start with no notification on the first connection.
            if (value === true || t.provider === 'CAR_PLAY') rec.due = Math.min(rec.due, now + ACTIVE_POLL_MS);
        } else if (source === 'guidance' && previous !== t.provider) {
            // A live provider transition can precede the phone flag. It may
            // prepare only the empty guide slot, never start ETA or a turn.
            this.leadUntil = notification && t.provider === 'CAR_PLAY' &&
                t.flags.carplay.available && !t.flags.androidauto.active ? now + PROVIDER_LEAD_MS : 0;
            if (t.provider === 'CAR_PLAY') {
                const cp = this.records.find(r => r.service.source === 'carplay');
                if (cp && cp.proxy) cp.due = Math.min(cp.due, now + ACTIVE_POLL_MS);
            }
            if (previous === 'CAR_PLAY' && t.provider !== 'CAR_PLAY') this.activeAt = -Infinity;
        } else if (source === 'androidauto' && t.flags.androidauto.active) {
            this.leadUntil = 0;
            this.activeAt = -Infinity;
        }
        if ((flag && value === true) || t.flags.androidauto.active) this.hadRoute = true;
        if ((flag && value === true) || (flag && notification) || t.flags.androidauto.active ||
            (t.provider && t.provider !== 'CAR_PLAY' && t.provider !== 'NONE')) this.firstHintUntil = 0;
        this._publish(flag && value === true);
        if (before !== t.epoch && source !== 'projected') this._requestDestination();
    }

    _requestDestination() {
        const projected = this.records.find(r => r.service.source === 'projected');
        if (!this.tracker._guide() || !projected || !projected.proxy) return;
        this.startupUntil = this.now() + STARTUP_MS;
        const gen = projected.generation;
        Promise.resolve().then(() => {
            if (!this._valid(projected, gen) || this.tracker.current || !this.tracker._guide()) return;
            if (projected.busy) projected.again = true;
            else if (projected.proxy) return this._read(projected);
        });
    }

    // Some first routes supply live maneuvers but never raise the optional
    // metadata flag. A validated, fresh turn can unlock a *new* waypoint
    // read, never the old cache. Leave route/provider cancellation in charge.
    confirmTurn(epoch) {
        const t = this.tracker;
        if (epoch !== t.epoch || t.liveTurn || t.projectedAvailable === false || !this.navigationState().probe) return;
        t.liveTurn = true;
        this._requestDestination();
    }

    _dispose(rec) {
        const p = rec.proxy, subs = rec.subscriptions || [];
        rec.generation++;
        rec.proxy = null;
        rec.subscriptions = [];
        rec.busy = false;
        const jobs = subs.map((sub) => this._within(Promise.resolve().then(() => {
            if (sub.id !== undefined && sub.id !== null && sub.field && typeof sub.field.unsubscribe === 'function') return sub.field.unsubscribe(sub.id);
        })).catch(() => {}));
        return Promise.all(jobs).then(() => {
            if (p && typeof p.shutdown === 'function') return this._within(Promise.resolve().then(() => p.shutdown())).catch(() => {});
        });
    }

    _lost(rec) {
        if (rec.service.source === 'carplay') this.activeAt = -Infinity;
        if (rec.service.source === 'carplay' || rec.service.source === 'guidance') this.leadUntil = 0;
        this.tracker.available(rec.service.source, false);
        this._publish();
        if (!rec.warned && this.log.warn) this.log.warn('HUD ETA: navigation service unavailable: ' + rec.service.source);
        rec.warned = true;
        // The three route providers can register at different times on
        // first connection. Bound quick retries even if no provider arrives.
        const core = ['carplay', 'guidance', 'projected'].includes(rec.service.source);
        const delay = core && [1000, 2000, 4000, 8000][rec.losses++];
        rec.due = this.now() + Math.min(delay || this.retryMs, this.retryMs);
        return this._dispose(rec);
    }

    _setup(rec) {
        if (!this.running || rec.busy || rec.proxy) return Promise.resolve();
        rec.busy = true;
        const gen = rec.generation;
        let built = null;
        return this._native(() => {
            if (!this._valid(rec, gen)) return null;
            return Promise.resolve(this.builders.buildTypedProxy(rec.service.iface, rec.service.instance)).then((p) => {
                // A timed-out builder may still finish after this service was
                // disposed. Release that late proxy without ever subscribing.
                if (!this._valid(rec, gen) && p && typeof p.shutdown === 'function') {
                    return Promise.resolve(p.shutdown()).catch(() => {}).then(() => null);
                }
                return p;
            });
        })
            .then((p) => {
                built = p;
                if (!this._valid(rec, gen)) return null;
                rec.proxy = p;
                if (!p || typeof p.init !== 'function') throw new Error('no typed navigation proxy');
                return this._native(() => this._valid(rec, gen) ? p.init() : undefined).then(() => p);
            })
            .then((p) => {
                if (!p || !this._valid(rec, gen)) return null;
                if (typeof p.waitUntilAvailable !== 'function') throw new Error('no navigation availability');
                return this._within(p.waitUntilAvailable(this.readMs)).then(() => p);
            })
            .then((p) => {
                if (!p || !this._valid(rec, gen)) return;
                const required = rec.service.fields[0];
                if (!p[required] || (typeof p[required].getValue !== 'function' && typeof p[required].subscribe !== 'function')) throw new Error('no navigation field');
                this.tracker.available(rec.service.source, true);
                return rec.service.fields.reduce((chain, name) => chain.then(() => {
                    if (!this._valid(rec, gen)) return;
                    const f = p[name];
                    if (!f || typeof f.subscribe !== 'function') return;
                    return this._within(Promise.resolve().then(() => f.subscribe((value) => {
                        if (this._valid(rec, gen)) {
                            rec.revisions[name] = (rec.revisions[name] || 0) + 1;
                            this._receive(rec, name, value, undefined, true);
                        }
                    })).then((id) => {
                        if (this._valid(rec, gen)) rec.subscriptions.push({ field: f, id: id });
                        else if (id !== undefined && typeof f.unsubscribe === 'function') return Promise.resolve(f.unsubscribe(id)).catch(() => {});
                    })).catch(() => {}); // getValue remains a valid read-only fallback
                }), Promise.resolve());
            })
            .then(() => {
                if (!this._valid(rec, gen)) {
                    if (built && built !== rec.proxy && typeof built.shutdown === 'function') return Promise.resolve(built.shutdown()).catch(() => {});
                    return;
                }
                rec.busy = false;
                rec.warned = false;
                return this._read(rec);
            }, () => {
                if (this._valid(rec, gen)) return this._lost(rec);
            });
    }

    // A one-off failed getter can coincide with a live subscription. Allow
    // one immediate bounded re-read while the same route is still confirmed.
    // No synthetic refresh of the route, no retry on service loss, an empty
    // value, a changed provider/epoch or a long timeout. Never retry a write.
    _attribute(rec, name, field, gen, epoch, revision) {
        const started = this.now();
        const get = () => Promise.resolve().then(() => field.getValue());
        return this._within(get()).catch(err => {
            if (!this._valid(rec, gen) || epoch !== this.tracker.epoch ||
                (rec.revisions[name] || 0) !== revision) return OBSOLETE;
            const elapsed = this.now() - started;
            if (elapsed < 0 || elapsed > 200 || !this.snapshot() ||
                !rec.subscriptions.some(sub => sub.field === field)) throw err;
            const current = () => this._valid(rec, gen) && epoch === this.tracker.epoch &&
                (rec.revisions[name] || 0) === revision;
            return this._within(get(), 250).then(value => current() ? value : OBSOLETE, failure => {
                if (current()) throw failure;
                return OBSOLETE;
            });
        });
    }

    _read(rec) {
        if (!this.running || rec.busy || !rec.proxy) return Promise.resolve();
        rec.busy = true;
        rec.again = false;
        const gen = rec.generation, p = rec.proxy;
        rec.due = this.now() + this.pollMs;
        return this._within(Promise.resolve().then(() => p.waitUntilAvailable(this.readMs)))
            .then(() => {
                if (!this._valid(rec, gen)) return;
                this.tracker.available(rec.service.source, true);
                return Promise.all(rec.service.fields.map((name) => {
                    const f = p[name];
                    if (!f || typeof f.getValue !== 'function') return Promise.resolve();
                    const epoch = this.tracker.epoch, revision = rec.revisions[name] || 0;
                    const turnAtRequest = this.tracker.liveTurn;
                    return this._attribute(rec, name, f, gen, epoch, revision).then((value) => {
                        if (value === OBSOLETE) return;
                        // A pending read from before the first turn cannot
                        // replace the new request queued by confirmTurn().
                        if (rec.service.source === 'projected' && !turnAtRequest && this.tracker.liveTurn) return;
                        if (this._valid(rec, gen) && (rec.revisions[name] || 0) === revision) this._receive(rec, name, value, rec.service.source === 'projected' ? epoch : undefined);
                    });
                }));
            })
            .then(() => {
                if (!this._valid(rec, gen)) return;
                rec.losses = 0;
                rec.busy = false;
                this._publish();
                if (rec.again && this.tracker._guide() && !this.tracker.current) return this._read(rec);
            }, () => {
                if (this._valid(rec, gen)) return this._lost(rec);
            });
    }

    _tick() {
        if (!this.running) return;
        this._publish();
        const now = this.now();
        const startup = this.preparePublished && now < this.startupUntil;
        const hint = now < this.firstHintUntil && now >= this.firstHintUntil - STARTUP_MS;
        this.records.forEach((rec) => {
            // A notification can be missing at startup. Retry only the
            // missing fields, once per tick, never bypass reconnect backoff.
            const source = rec.service.source;
            const pending = rec.proxy && ((hint && (source === 'carplay' || source === 'guidance')) || (startup && (
                (source === 'carplay' && (this.leadUntil > now || this.tracker.flags.carplay.metadata !== true)) ||
                (source === 'guidance' && this.tracker.provider !== 'CAR_PLAY') ||
                (source === 'projected' && this.tracker._guide() && !this.tracker.current))));
            if (!rec.busy && (now >= rec.due || pending)) {
                if (rec.proxy) this._read(rec);
                else this._setup(rec);
            }
        });
        this.timer = this.later(() => this._tick(), 1000);
    }

    start() {
        if (this.running) return this.ready || Promise.resolve();
        this.running = true;
        this.generation++;
        this.hadRoute = false;
        this.tracker.clear();
        this.records = SERVICES.map((service) => ({ service: service, proxy: null, subscriptions: [], revisions: {}, generation: this.generation, due: 0, losses: 0, busy: false, warned: false, again: false }));
        this.ready = Promise.all(this.records.map((rec) => this._setup(rec))).then(() => { this._publish(); });
        this.timer = this.later(() => this._tick(), 1000);
        return this.ready;
    }

    stop() {
        this.running = false;
        this.generation++;
        if (this.timer !== null) { this.cancel(this.timer); this.timer = null; }
        this.tracker.clear();
        this.activeAt = -Infinity;
        this.leadUntil = this.firstHintUntil = 0;
        this._publish();
        const records = this.records;
        this.records = [];
        return Promise.all(records.map((rec) => this._dispose(rec))).then(() => {});
    }

    snapshot(now) { return this.running ? this.tracker.snapshot(now === undefined ? this.now() : now) : null; }
    navigationState() {
        const state = this.tracker.navigationState();
        if (!this.running) { state.active = false; state.warming = false; }
        const age = this.now() - this.activeAt;
        if (state.warming && age >= 0 && age < ACTIVE_FRESH_MS) state.probe = true;
        return state;
    }
}

module.exports = { HudEtaRoute, RouteTracker, decodeDestination, finalDestination, distanceOf, clockSeconds, SERVICES, STALE_MS, CLOCK_STALE_MS };
