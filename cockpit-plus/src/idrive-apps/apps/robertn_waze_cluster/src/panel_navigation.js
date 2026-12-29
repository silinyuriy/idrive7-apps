// SPDX-License-Identifier: GPL-3.0-only
'use strict';

const { HudNavRoute, NavigationTracker, decodeNext, STALE_MS } = require('./hud_nav_route.js');
const { distanceOf } = require('./hud_eta_route.js');
const { decodeDescription } = require('./panel_description.js');
const { HudEtaRuntime } = require('./hud_eta_runtime.js');
const redline = require('./redline_nav.js');

// A second CarPlay SDK spelling on the same nearest intersection.
// Validate the union, status, distance and reliability using the original
// decoder for BOTH displays, including the first metadata probe.
function normalizedTurn(reply) {
    try {
        if (!reply || !redline.decodeEvents(reply).ok) return reply;
        const events = reply.viewContent[0].eventsInView;
        for (const raw of events) {
            const ev = raw.maneuver || raw;
            const keys = Object.keys(ev).filter(k => ev[k] && typeof ev[k] === 'object');
            if (keys.length !== 1) break;
            if (Object.prototype.hasOwnProperty.call(redline.SKIP, keys[0])) continue;
            const body = ev.intersection;
            if (keys[0] !== 'intersection' || body.turnDirection === undefined ||
                !(body.direction == null || body.direction === 0 || body.direction === 'NONE')) break;
            const turn = Object.assign({}, body, {direction:body.turnDirection});
            return {viewContent:[{eventsInView:[{intersection:turn}]}]};
        }
    } catch (_) { /* invalid reply, keep ordinary decoder behaviour */ }
    return reply;
}

function panelGuide(reply, primary) {
    try {
        if (!reply || !redline.decodeEvents(reply).ok) return null;
        for (const raw of reply.viewContent[0].eventsInView) {
            const ev = raw.maneuver || raw;
            const keys = Object.keys(ev).filter(k => ev[k] && typeof ev[k] === 'object');
            if (keys.length !== 1) return null;
            const key = keys[0];
            if (Object.prototype.hasOwnProperty.call(redline.SKIP, key)) continue;
            const turn = primary, body = ev[key];
            if (!turn) return null;
            const m = redline.decodeEvent({[key]:body});
            if (!m || m.kind !== turn.kind || m.unreliable) return null;
            const desc = decodeDescription(body, m.kind === 'branch' || /^EXIT_/.test(m.geom || ''));
            return Object.assign({}, m, turn, desc, {
                eventId: (typeof body.uid === 'string' || Number.isSafeInteger(body.uid)) &&
                    /^[1-9]\d{0,18}$/.test(body.uid) ? String(body.uid) : null,
                road: desc.road || turn.label, dist: turn.distance ? m.dist : '', unit: turn.distance ? m.unit : ''
            });
        }
    } catch (_) { /* malformed union */ }
    return null;
}

// A view can be full of lanes or placeholders while the first
// maneuver lies outside the six-item window. Treat only known passive
// unions as empty. Never skip a malformed/unknown first maneuver.
function passiveOnly(reply) {
    const views = reply && reply.viewContent;
    if (views == null || (Array.isArray(views) && !views.length)) return true;
    if (!Array.isArray(views) || views.length !== 1) return false;
    const entries = views[0] && views[0].eventsInView;
    if (entries == null) return true;
    return Array.isArray(entries) && entries.every(raw => {
        const ev = raw && (raw.maneuver || raw);
        if (!ev || typeof ev !== 'object' || Array.isArray(ev)) return false;
        const keys = Object.keys(ev).filter(k => ev[k] && typeof ev[k] === 'object');
        return keys.length === 1 && Object.prototype.hasOwnProperty.call(redline.SKIP,keys[0]);
    });
}

// In motion or without speed, bridge only a distant instruction.
// The driver may already be entering a closer turn.
function distant(guide) {
    return guide && guide.distance && /^\d+(?:[.,]\d{1,2})?$/.test(guide.dist) &&
        redline.metres(guide) > 350;
}

// A cached dart must not renew an old arrow. Require the exact same
// intersection, forward progress and an independent matching distance.
function progress(prior, next, distance) {
    if (!distant(prior) || !distant(next) || prior.kind !== 'turn' || next.kind !== 'turn' ||
        !distance || distance.text !== next.distance || prior.dir !== next.dir ||
        prior.geom !== next.geom || !prior.eventId || next.eventId !== prior.eventId) return false;
    const delta = redline.metres(prior) - redline.metres(next);
    return delta > 0 && delta <= 300;
}

class PanelTracker extends NavigationTracker {
    constructor(route) {
        super();
        this.route = route;
    }
    clear() {
        super.clear();
        this.guide = this.guideAt = this.stop = this.trip = null;
        this.holding = false;
        this.emptyReplies = 0;
        this.blockAlternate = false;
    }
    _atRest(now) {
        // Only a *reported* turn during this same stop and destination.
        // This is display continuity, never new proof of an active route.
        if (!this.active || !this.stop || !this.guide || this.guide.kind !== 'turn' ||
            !(redline.metres(this.guide) > 0) || this.route.tracker.epoch !== this.routeEpoch ||
            !this.route.sameStop(this.stop,now-this.guideAt)) return false;
        const trip = this.route.snapshot();
        // Countdown and arrival can change while waiting at a light.
        // A different remaining distance may mean another destination.
        // The maneuver stream can lead the very first ETA. Do not wait
        // for it or synthesize a trip row, and never bridge a lost ETA.
        if (!this.trip) {
            if (trip) this.trip = trip;
            return true;
        }
        return !!trip && this.trip.distance === trip.distance;
    }
    snapshot(now) {
        if (!this.holding) {
            const live = super.snapshot(now);
            // The shared SDK queue can stall *before* the 900 ms call timer
            // starts. Bridge only an outstanding query of this exact stop.
            if (live || this.pendingSequence !== this.sequence || !this.trip ||
                !this.route.panel || !this._atRest(now)) return live;
            this.holding = true;
        }
        if (this._atRest(now)) return Object.assign({},this.current);
        // A lost sample, rolling away or expiration irrevocably ends the
        // bridge, even if the car stops again before the next poll.
        this.clear();
        return null;
    }
    holdStopped(now) {
        if (!this.snapshot(now) || !this._atRest(now)) return false;
        this.holding = true;
        this.emptyReplies++;
        return true;
    }
    receive(reply, now, seq) {
        if (!this.active || seq !== this.sequence) return false;
        const previous = this.emptyReplies;
        // A single missing transport result is different from an explicit
        // removal or failure. Don't refresh the distance or the deadline.
        if (reply == null && !previous && this.route && this.route.panel &&
            this.snapshot(now) && (this._atRest(now) ||
            (distant(this.guide) && this.route._selected() && this.route.snapshot()))) {
            this.emptyReplies = 1;
            this.route.emit('diagnostic','empty');
            return false;
        }
        reply = normalizedTurn(reply);
        const error = reply && reply.GuidanceEventListError;
        const unavailable = error !== undefined && error !== 'NO_ERROR' && error !== 0;
        const empty = passiveOnly(reply);
        const views = reply && reply.viewContent;
        const gap = !unavailable && empty && Array.isArray(views) &&
            (!views.length || (views[0] && Array.isArray(views[0].eventsInView)));
        // SDK can omit an empty view entirely. Accept only the exact
        // no-content shape, never an error, unknown union or bad array.
        const absent = !unavailable && reply && typeof reply === 'object' &&
            !Array.isArray(reply) && Object.keys(reply).every(k=>k==='GuidanceEventListError');
        // An invalid, unsupported or withdrawn maneuver must never
        // uncover an older startup dart, including one still in flight.
        this.blockAlternate = !(gap || absent);
        if ((gap || absent) && this.holdStopped(now)) return false;
        if (gap && distant(this.guide) && this.snapshot(now) && this.route &&
            this.route._selected && this.route._selected() && this.route.snapshot()) {
            this.emptyReplies = previous + 1;
            return false;
        }
        const accepted = super.receive(reply, now, seq);
        this.emptyReplies = empty || unavailable ? previous + 1 : 0;
        if (!accepted) return false;
        this.guide = panelGuide(reply, this.current);
        this.guideAt = this.guide ? now : null;
        this.holding = false;
        this.stop = this.guide && this.route && this.route.stopToken ? this.route.stopToken() : null;
        this.trip = this.stop ? this.route.snapshot() : null;
        return true;
    }
}

class SharedNavigation extends HudNavRoute {
    constructor(builders, log, opts) {
        super(builders, log, opts);
        this.tracker = new PanelTracker(this.route);
        this.nextExtra = 0;
    }
    start() { this.hud = true; return super.start(); }
    stop() { this.hud = false; if (!this.panel) return super.stop(); }
    usePanel(on) {
        this.panel = on;
        this.extra = null;
        this.nextExtra = 0;
        if (on) return super.start();
        if (!this.hud) return super.stop();
    }
    _native(fn, ms) {
        // Only the timed event query can represent a missing view.
        // Setup, availability and disconnects retain X400 failure handling.
        const start = this.now();
        const req = super._native(ms !== 900 ? fn : () => {
            if (this.route && this.route.panel && this.now() - start >= 500)
                this.route.emit('diagnostic','queue');
            return fn();
        }, ms);
        if (ms !== 900) return req;
        const t = this.tracker, seq = t.sequence, gen = this.generation;
        const current = () => this._valid(gen) && t.active && t.sequence === seq;
        return req.then(reply => {
            if (current()) this.missedReads = 0;
            return reply;
        }, err => {
            const now = this.now();
            if (!current()) throw err;
            if (this.route && this.route.panel) this.route.emit('diagnostic','timeout');
            if (this.missedReads >= 2 || !t.snapshot(now) || !t._atRest(now)) throw err;
            // Do not renew the turn or confirm a probing route. Let the
            // normal empty-view path recheck the stop at publication.
            this.missedReads++;
            return {viewContent:[]};
        });
    }
    _read() {
        if (this.busy || !this.raw || !this.running || !this.tracker.active) return Promise.resolve();
        const t = this.tracker, seq = t.sequence, gen = this.generation;
        // The base reader captures the transport before it queues the
        // request. Adapt only that call, retaining its deadlines, gate,
        // cadence and stale-reply checks. After an empty view try
        // the same CCP anchor without lanes. Keep the successful shape.
        const raw = this.raw;
        if (this.querySequence !== seq) {
            this.querySequence = seq;
            this.missedReads = 0;
            this.noLanes = false;
        }
        const narrow = this.noLanes;
        if (narrow) this.raw = {callMethod(method, params, timeout) {
            const viewport = params.viewConfigs[0].viewport;
            viewport.maxElementCount = 10;
            viewport.includedTypes = viewport.includedTypes.filter(k => k !== 'INCLUDE_LANE_GUIDINGS');
            return raw.callMethod(method,params,timeout);
        }};
        let request;
        if (this.panel && t.stop && t.snapshot(this.now())) t.pendingSequence = seq;
        try { request = super._read(); }
        finally { this.raw = raw; }
        return request.then(() => {
            if (t.pendingSequence === seq) t.pendingSequence = null;
            if (!this._valid(gen) || t.sequence !== seq || !t.active || this.busy) return;
            if (this.failures || t.emptyReplies) this.noLanes = !narrow;
            const gap = t.emptyReplies > 0 && !!this._primary();
            if (this.route && typeof this.route.observeTurn === 'function')
                this.route.observeTurn(t.routeEpoch, !this.failures && !t.emptyReplies && !!this.snapshot(), gap);
            if (gap && !this.failures) return this.readAlternate();
            if (this.failures || t.lastTurn || t.emptyReplies < 3 || this.recoveredSequence === seq) return;
            // A transport success need not include a usable event list.
            // Share the startup retry budget with transport recovery.
            this.recoveredSequence = seq;
            this.due = this.now() + 1000;
            if (this.log.info) this.log.info('Maps guidance: event list unavailable, reconnecting');
            return this._drop();
        });
    }
    _drop() {
        // The event list can accept a proxy before its method is ready.
        // Reconnect once per route after the first exhausted group of
        // queries. Keep normal backoff for incompatible or dead services.
        const t = this.tracker;
        if (this.running && t.active && this.raw && this.failures >= 5 &&
            t.lastTurn === null && this.recoveredSequence !== t.sequence) {
            this.recoveredSequence = t.sequence;
            this.due = this.now() + 1000;
        }
        return super._drop();
    }
    resumePanel() {
        if (!this.panel || !this.running || !this.tracker.active || this.guidance()) return;
        this.nextExtra = 0;
        if (!this.failures && !this.busy && this.raw) return this._read();
    }
    _primary() {
        const t = this.tracker;
        return t.guide && t.snapshot(this.now()) ? t.guide : null;
    }
    _parkedExtra(item, now) {
        if (!item || item.prior || !item.stop || item.seq !== this.tracker.sequence ||
            this.tracker.lastTurn || !this.route.sameStop(item.stop,now-item.at)) return false;
        const trip = this.route.snapshot();
        return !!trip && trip.distance === item.distance;
    }
    // Read optional attributes from the existing Guidance proxy. No second
    // subscription, no alternate that can confirm a probing route for the HUD.
    async readAlternate() {
        const t = this.tracker, now = this.now(), route = this.route;
        if (!this.running || !t.active || t.probing || this.fetching ||
            !route || !route.records || now < this.nextExtra) return;
        const prior = this._primary();
        // An optional dart is useful at startup. Once the live event has
        // expired or been withdrawn it must not reappear from a cache.
        if (!prior && (t.lastTurn || t.blockAlternate)) { this.extra = null; return; }
        const gap = prior && t.emptyReplies > 0;
        if (!gap && !this.panel) return;
        if (!gap && prior && prior.road !== prior.label) { this.extra = null; return; }
        const rec = route.records.find(r => r.service.source === 'guidance');
        if (!rec || !rec.proxy) return;
        const p = rec.proxy, seq = t.sequence, gen = this.generation;
        this.nextExtra = now + 1000;
        this.fetching = true;
        const read = n => route._within(Promise.resolve().then(() => p[n] && p[n].getValue()),900)
            .then(v => v && Object.prototype.hasOwnProperty.call(v,n) ? v[n] : v).catch(() => null);
        try {
            const pair = await Promise.all([prior && !gap ? null : read('conclusiveDart'), read('nextIntersection')]);
            if (!this.running || (!this.panel && !gap) || gen !== this.generation || seq !== t.sequence ||
                rec.proxy !== p || !t.active || t.probing || prior !== this._primary() ||
                (!prior && (t.lastTurn || t.blockAlternate)) ||
                this.now() < now || this.now() - now >= STALE_MS) return;
            const ni = pair[1], d = ni && distanceOf(ni.distance);
            let guide = prior;
            if (!prior || gap) {
                const maneuver = pair[0] && pair[0].maneuver;
                const reply = normalizedTurn({viewContent:[{eventsInView:[maneuver]}]});
                const next = panelGuide(reply, decodeNext(reply));
                if (gap) {
                    if (!progress(prior, next, d) || !route._selected() || !route.snapshot()) return;
                    // Only advance an existing confirmed turn. Preserve the
                    // event-list evidence and do not call confirmTurn().
                    t.current = Object.assign({}, t.current, {distance:next.distance});
                    t.lastTurn = JSON.stringify(t.current);
                    t.at = t.guideAt = now;
                    t.holding = false;
                    t.stop = null;
                    t.guide = Object.assign({}, prior, {distance:next.distance,dist:next.dist,unit:next.unit});
                    this.extra = null;
                    this._publish();
                    return;
                }
                // A dart can lead the first event list by several polls.
                // An absent sample must never refresh its original age.
                if (pair[0] == null && this._parkedExtra(this.extra,this.now()) &&
                    (!ni || (d && d.text === this.extra.guide.distance))) return;
                guide = next;
            }
            this.extra = null;
            if (!guide) return;
            // Do not guess an arrow from a street name. Do not mix the
            // distance to this turn with a label from another intersection.
            if (d && d.text === guide.distance && guide.road === guide.label && guide.kind === 'turn') {
                const desc = decodeDescription({description:ni.intersection}, false);
                if (desc.road) guide = Object.assign({}, guide, desc);
            }
            const stop = !prior && guide.kind === 'turn' && redline.metres(guide) > 0 &&
                route.stopToken && route.stopToken();
            const trip = stop && route.snapshot();
            this.extra = {prior,seq,guide,at:now,stop:trip && trip.distance && stop,
                distance:trip && trip.distance};
        } catch (_) { this.extra = null; }
        finally { this.fetching = false; }
    }
    guidance() {
        const t = this.tracker, item = this.extra;
        if (!this.running || !t.active || (t.probing && !this.snapshot())) return null;
        let guide = this._primary();
        if (!guide && (t.lastTurn || t.blockAlternate)) this.extra = null;
        else if (!t.probing && item && item.seq === t.sequence && item.prior === guide) {
            const now = this.now();
            if (item.stop ? this._parkedExtra(item,now) :
                now >= item.at && now-item.at < Math.min(STALE_MS,1800)) guide = item.guide;
            else this.extra = null;
        }
        return guide ? Object.assign({}, guide) : null;
    }
}
// Keep placement, map freshness, overlap checks and ownership in X400.
// Only retry visibility of current rows that have no renderer confirmation.
class SharedHud extends HudEtaRuntime {
    refresh() {
        super.refresh();
        if (this.status !== 'sending') {
            this.pendingRows = null;
            return;
        }
        // A late ETA and an early turn must each get their own budget.
        // Never resend hidden text or an acknowledged layer.
        const now = this.now();
        if (!this.pendingRows) this.pendingRows = new Map();
        this.refs.forEach((ref, i) => {
            const row = this.lastRows[i];
            if (!row || !row.visible || this.renderShown.has(ref) || this.renderBlocked.has(ref)) {
                this.pendingRows.delete(ref);
                return;
            }
            if (!this.pendingRows.has(ref)) this.pendingRows.set(ref, {start:now, count:0});
            const retry = this.pendingRows.get(ref);
            if (retry.count >= 2 || now - retry.start < (retry.count ? 1500 : 500)) return;
            ++retry.count;
            this.cr.set(ref, {visible:true});
        });
    }
}

module.exports = { SharedNavigation, PanelTracker, SharedHud };
