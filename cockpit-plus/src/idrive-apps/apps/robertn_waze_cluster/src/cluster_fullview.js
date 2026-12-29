// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');
const { ClusterRender } = require('./cluster_render_client.js');
const SKIP_READ = Symbol('missed getter');
const { HudEtaRoute, RouteTracker, finalDestination, decodeDestination } = require('./hud_eta_route.js');
const { STALE_MS: TURN_MS } = require('./hud_nav_route.js');
const { PanelPriority, PanelTelemetry } = require('./panel_telemetry.js');
const { OverlayRenderer } = require('./panel_renderer.js');
const { validate, feather } = require('./panel_settings.js');
const { mono } = require('./redline_nav.js');

function destinationKey(value) {
    try {
        if (!decodeDestination(finalDestination(value))) return null;
        const key = JSON.stringify(value);
        return key && key.length <= 65536 ? key : null;
    } catch (_) { return null; }
}

// A typed SDK field may arrive directly or as a named output argument.
// Do not coerce strings, numbers or arbitrary objects to an active flag.
function fieldValue(name, value) {
    return value && typeof value === 'object' && !Array.isArray(value) &&
        Object.prototype.hasOwnProperty.call(value,name) ? value[name] : value;
}

// The Guidance service can have the final ETA before the projected
// waypoint list. Keep only the display fields, not the position or name.
// FinalDestinationInfo carries time/date directly on some software.
function guidanceDestination(raw) {
    const v = fieldValue('finalDestinationInfo', raw);
    if (!v || !Number.isInteger(v.travelTime) || v.travelTime <= 0 ||
        v.travelTime > 4*86400 || v.isCheckeredFlag === false) return null;
    const eta = v.estimatedArrivalTime || v, time = eta.time, date = eta.date, fd = v.formattedDistance;
    const valid = time && (time.invalid === false || time.invalid === 0);
    const unit = fd && fd.unit;
    return {travelTime:v.travelTime,
        formattedDistance:fd && {distance:fd.distance,unit:unit && typeof unit === 'object' ?
            {name:unit.name,value:unit.value} : unit},
        estimatedArrivalTime:valid ? {time:{hour:time.hour,minute:time.minute,seconds:time.seconds},
            date:date && {invalid:date.invalid}} : null};
}

// With no notification or turn, a frozen projected getter is not enough.
// Two fresh reads of a moving countdown to the same arrival can establish
// a live trip without asking the driver to choose the route a second time.
function liveCountdown(rec, value, epoch, now) {
    const prev = rec.progress, dest = finalDestination(value);
    const eta = decodeDestination(dest);
    rec.progress = null;
    if (!eta || !eta.arrival || !eta.distance || !eta.duration ||
        !Number.isInteger(dest.travelTime) || rec.probeEpoch !== epoch) return false;
    rec.progress = {epoch,gen:rec.generation,at:now,eta:eta.arrival,left:dest.travelTime};
    if (!prev || prev.gen !== rec.generation || prev.epoch !== epoch || prev.eta !== eta.arrival) return false;
    const elapsed = now - prev.at, delta = prev.left - dest.travelTime;
    return elapsed >= 500 && elapsed < 5000 && delta > 0 && delta <= Math.ceil(elapsed/1000) + 2;
}

// A getter can be sampled between updates. Recheck it on the existing
// 1 s timer, expiring the grace even if the second read never resolves.
const CONFIRM_MS = 2000;
const RECHECK_MS = 1050;
const WITHDRAW_MS = 1500;
const SPEED_FRESH_MS = 2300;
const STOPPED_GAP_MS = 12000;
function expired(at, now, stopped) {
    return at !== undefined && (now < at || now - at >= (stopped ? STOPPED_GAP_MS : CONFIRM_MS));
}

// Only fixed reason codes, never a reply, destination, UID or street.
function reportGap(owner, reason, now) {
    if (!owner.gapTimes) owner.gapTimes = Object.create(null);
    const last = owner.gapTimes[reason];
    if (last !== undefined && now >= last && now - last < 4000) return;
    owner.gapTimes[reason] = now;
    if (reason === 'recheck turn' || reason === 'verify empty notification' || reason === 'recheck waypoints')
        owner.emit('diagnostic','empty');
    if (owner.log.info) owner.log.info('Maps guidance: ' + reason);
}

function clearFinal(item, rec) {
    if (item.trip.current) item.blocked = rec.finalKey;
    item.missingAt = item.missingStop = undefined;
    item.trip.clear();
}

// One read-only navigation subscription. Either consumer may be turned off
// without interrupting the other or clearing its first CarPlay destination.
class SharedRoute extends HudEtaRoute {
    // At most one optional panel setup in the shared SDK queue. Never let
    // a batch of proxy inits/retries overtake the next maneuver query.
    _panelNative(fn) {
        const run = () => this._native(fn);
        const request = (this.panelQueue || Promise.resolve()).then(run,run);
        this.panelQueue = request.catch(() => {});
        return request;
    }
    start() { this.hud = true; return super.start(); }
    stop() { this.hud = false; if (!this.panel) return super.stop(); }
    _selected() {
        const state = this.navigationState(), age = this.now() - this.activeAt;
        return (state.active || state.probe) && age >= 0 && age < 10000;
    }
    // A fresh zero sample is evidence only for this uninterrupted stop.
    // Use the route clock throughout. No coordinates or speed history.
    observeSpeed(speed) {
        const now = this.now();
        if (speed !== 0 || !this.stationary || now < this.speedAt || now-this.speedAt >= SPEED_FRESH_MS) {
            this.stationary = null;
            this._finishWithdrawal(true);
        }
        if (speed !== 0) return;
        if (!this.stationary) this.stationary = {};
        this.speedAt = now;
    }
    stopToken() {
        const age = this.now() - this.speedAt;
        if (!this.stationary || age < 0 || age >= SPEED_FRESH_MS || !this._selected() ||
            this.tracker._guide() !== 'carplay') return null;
        return this.stationary;
    }
    sameStop(token, age) {
        return !!token && token === this.stopToken() &&
            (age === undefined || (age >= 0 && age < STOPPED_GAP_MS));
    }
    // A lone [] can be the gap between two pushes of the same destination.
    // Check once *after* the interval between pushes, not immediately against
    // the same empty cache. Never restart the deadline on a poll or another [].
    _checkWithdrawal(rec) {
        const pending = this.withdrawal = {rec, at:this.now(), stop:this.stopToken(),
            gen:rec.generation, epoch:this.tracker.epoch};
        pending.check = this.later(() => {
            if (this.withdrawal !== pending || rec.busy || rec.losses) return;
            if (!this._validWithdrawal()) return this._finishWithdrawal(true);
            this._read(rec);
        }, RECHECK_MS);
        const expire = () => {
            if (this.withdrawal !== pending) return;
            if (!this._validWithdrawal()) return this._finishWithdrawal(true);
            // A stop can age out between the 1 Hz polls. New speed samples
            // move the speed deadline only, never the cancellation deadline.
            const until = Math.min(pending.at + WITHDRAW_MS, this.speedAt + SPEED_FRESH_MS);
            pending.end = this.later(expire, Math.max(1,until-this.now()));
        };
        expire();
        reportGap(this,'verify empty notification',pending.at);
    }
    _validWithdrawal() {
        const p = this.withdrawal, age = this.now()-p.at;
        return this.panel && age >= 0 && age < WITHDRAW_MS &&
            this._valid(p.rec,p.gen) && p.epoch === this.tracker.epoch && this.sameStop(p.stop);
    }
    _finishWithdrawal(clear) {
        const p = this.withdrawal;
        if (!p) return;
        this.withdrawal = null;
        this.cancel(p.check);
        this.cancel(p.end);
        if (clear && this._valid(p.rec,p.gen) && this.tracker.epoch === p.epoch) {
            reportGap(this,'confirmed withdrawal',this.now());
            // A getter still in flight must not reinstate the cancelled trip.
            p.rec.revisions.waypoints = (p.rec.revisions.waypoints || 0) + 1;
            this._receive(p.rec,'waypoints',[],p.epoch,true,true);
        }
    }
    _publish(freshActive) {
        if (this.withdrawal && !this._validWithdrawal()) this._finishWithdrawal(true);
        super._publish(freshActive);
    }
    observeTurn(epoch, present, gap) {
        if (gap && epoch === this.tracker.epoch) reportGap(this, 'recheck turn', this.now());
        if (epoch !== this.tracker.epoch) return;
        // A missing event list is not evidence of a new trip. Keep the
        // original timestamp only while the same stopped turn is valid.
        if (gap && this._sameParkedTurn(epoch)) return;
        const trip = present && this.snapshot();
        this.recentTurn = present ? {epoch,at:this.now(),stop:this.stopToken(),
            distance:trip && trip.distance} : null;
    }
    _sameParkedTurn(epoch) {
        const last = this.recentTurn;
        if (!last || !last.distance || last.epoch !== epoch ||
            !this.sameStop(last.stop,this.now()-last.at)) return false;
        const trip = this.snapshot();
        return !!trip && trip.distance === last.distance;
    }
    snapshot(now) {
        if (this.withdrawal && !this._validWithdrawal()) return null;
        const primary = super.snapshot(now), t = this.tracker;
        if (primary || t.current || !this._selected()) return primary;
        const rec = this.records.find(r => r.service.source === 'guidance');
        const extra = rec && rec.finalTrip;
        if (!extra || extra.epoch !== t.epoch || extra.gen !== rec.generation || extra.closed) return null;
        extra.trip.clock = t.clock;
        extra.trip._checkArrival(this.now());
        return extra.trip.snapshot(now === undefined ? this.now() : now);
    }
    _readFinal(rec, now) {
        // This is an optional read on the existing Guidance proxy, only
        // once while idle for a baseline, then only for a missing ETA.
        const t = this.tracker, gen = rec.generation, epoch = t.epoch;
        const selected = this._selected();
        const seen = rec.finalSeen === gen;
        if (!selected && (this.hadRoute || seen)) return;
        if (rec.finalBusy || t.current || now < rec.finalDue) return;
        let field;
        try {
            field = rec.proxy.finalDestinationInfo;
            if (!field || typeof field.getValue !== 'function') return;
        } catch (_) {
            rec.finalDue = now + 8000;
            return;
        }
        if (!rec.finalTrip || rec.finalTrip.gen !== gen || rec.finalTrip.epoch !== epoch) {
            rec.finalTrip = {gen,epoch,trip:new RouteTracker({staleMs:t.staleMs}),
                blocked:rec.finalKey,started:now};
        }
        const item = rec.finalTrip;
        if (item.closed) return;
        rec.finalBusy = true;
        rec.finalDue = now + (item.trip.current || now-item.started >= 8000 ? 4000 : 1000);
        this._within(Promise.resolve().then(() => field.getValue()), 900).then(raw => {
            if (!this._valid(rec,gen) || item !== rec.finalTrip || item.closed || t.epoch !== epoch ||
                selected !== this._selected() || t.current || this.now() < now || this.now() - now >= 1000) return;
            const value = guidanceDestination(raw), key = value && JSON.stringify(value);
            // An unchanged idle value (or first read on an already active
            // phone) cannot prove that the destination belongs to this trip.
            if (!selected || !seen) item.blocked = key;
            rec.finalSeen = gen;
            if (key) rec.finalKey = key;
            if (!selected) return;
            const info = fieldValue('finalDestinationInfo', raw);
            if (info == null && item.trip.snapshot(this.now()) && (item.missingAt === undefined ||
                (this.sameStop(item.missingStop) && !expired(item.missingAt,this.now(),true)))) {
                if (item.missingAt === undefined) {
                    item.missingAt = now;
                    item.missingStop = this.stopToken();
                }
                reportGap(this, 'recheck final', now);
                rec.finalDue = now + 1000;
                return;
            }
            if (!key || key === item.blocked) {
                clearFinal(item, rec);
            } else {
                item.missingAt = item.missingStop = undefined;
                const f = item.trip;
                f.clock = t.clock;
                f.field('carplay','projectedGuidanceActive',t.flags.carplay.active,this.now());
                f.field('projected','waypoints',[value],this.now());
            }
            this._publish();
        }).catch(() => {
            // An absent attribute must not disconnect the provider.
            if (this._valid(rec,gen) && item === rec.finalTrip) rec.finalDue = now + 8000;
        }).then(() => { rec.finalBusy = false; });
    }
    _tick() {
        // The adapter's one existing timer owns ALL reads. On some first
        // connections NONE / false are the only subscription events. Look
        // for CarPlay even then. Never move a failed service's retry deadline.
        const now = this.now(), t = this.tracker;
        if (this.running) {
            const active = t.carPlayActive(), cp = t.flags.carplay.active;
            // A stale OTHER / Android Auto value used to disable the very
            // reads needed to discover the switch back to CarPlay. Refresh
            // conflicting state, but never use it to authorize a maneuver.
            for (const r of this.records) {
                const pending = r.emptyRead, item = r.finalTrip;
                if (pending && expired(pending.at, now, this.sameStop(pending.stop))) {
                    if (pending.gen === r.generation && pending.epoch === t.epoch)
                        this._receive(r, 'waypoints', [], pending.epoch);
                    r.emptyRead = null;
                }
                if (item && expired(item.missingAt, now, this.sameStop(item.missingStop))) clearFinal(item,r);
                if (!r.proxy || r.busy || r.losses) continue;
                const src = r.service.source;
                const cold = !this.hadRoute && now < r.coldUntil;
                let gap = 0;
                if (src === 'carplay' && !cp) gap = cold ? 1000 : 3000;
                if (src === 'androidauto' && cp && !active) gap = 2000;
                if (src === 'guidance') this._readFinal(r,now);
                if (src === 'guidance' && active && t.provider !== 'CAR_PLAY') gap = 2000;
                if (src === 'projected' && t._guide() && !t.current) gap = 3000;
                if (src === 'projected') {
                    // A first waypoint can precede BOTH the phone flag and
                    // the explicit provider. Only a read started after both
                    // have arrived can verify this particular notification.
                    const early = r.earlyTrip;
                    if (early && (early.gen !== r.generation || now < early.at ||
                        now-early.at >= 8000 || t._guide())) r.earlyTrip = null;
                    if (r.earlyTrip && this.navigationState().probe) {
                        r.tripHint = Object.assign({}, early, {epoch:t.epoch, at:now});
                        r.earlyTrip = null;
                    }
                    if (!t._guide() && this.navigationState().probe)
                        gap = now < this.startupUntil ? 1000 : 3000;
                    if (r.tripHint) gap = 1000;
                }
                if (gap && now >= r.readAt + gap) r.due = now;
            }
        }
        super._tick();
        // traceLoss only reports an already visible row disappearing. A
        // missing first row also needs a reason, without route contents.
        if (!this.running || !t.carPlayActive() || this.snapshot()) this.waitingSince = null;
        else {
            if (this.waitingSince == null) this.waitingSince = now;
            if (now - this.waitingSince >= 5000 && this.log.info) {
                this.waitingSince = Infinity;
                const reason = t.provider !== 'CAR_PLAY' ? 'provider' : !t._guide() ? 'metadata' : 'destination';
                this.log.info('Maps guidance: waiting for ' + reason);
            }
        }
    }
    _attribute(rec, name, field, gen, epoch, revision) {
        const result = super._attribute(rec, name, field, gen, epoch, revision);
        const src = rec.service.source;
        const hint = src === 'carplay' && name === 'projectedGuidanceMetadataAvailable';
        const core = src === 'projected' || src === 'guidance' || (src === 'carplay' && !hint);
        if (!hint && !core) return result;
        return result.then(value => {
            if (core && this._valid(rec,gen)) rec.retryingField = false;
            // A missing value from a subscribed getter isn't a stop event.
            // Verify once without publishing a heartbeat or extending a TTL.
            // Real false/NONE, provider switches and notifications go through.
            if (this.panel && (name === 'guidingProvider' ||
                (src === 'carplay' && name === 'projectedGuidanceActive')) &&
                this._valid(rec,gen) && this.tracker.epoch === epoch &&
                (rec.revisions[name] || 0) === revision) {
                const raw = fieldValue(name,value), last = rec.emptyIdentity;
                const missing = raw == null || (typeof raw === 'object' &&
                    !Array.isArray(raw) && Object.keys(raw).length === 0);
                if (missing && this._selected() && this.snapshot() &&
                    rec.subscriptions.some(sub => sub.field === field) &&
                    !(last && last.gen === gen && last.epoch === epoch && last.revision === revision)) {
                    rec.emptyIdentity = {gen,epoch,revision};
                    rec.due = this.now();
                    this.emit('diagnostic','empty');
                    return SKIP_READ;
                }
                rec.emptyIdentity = null;
            }
            return value;
        }, err => {
            if (!this._valid(rec,gen) || this.tracker.epoch !== epoch ||
                (rec.revisions[name] || 0) !== revision) return SKIP_READ;
            if (hint) return false;
            // One failed polling cycle, even after a quick getter retry,
            // must not tear down healthy subscriptions at a confirmed stop.
            // Do not fabricate a heartbeat or bypass waitUntilAvailable.
            if (rec.retryingField || !this.stopToken() || !this.snapshot() ||
                !rec.subscriptions.some(sub => sub.field === field)) throw err;
            this.emit('diagnostic','timeout');
            rec.retryingField = true;
            rec.due = this.now();
            reportGap(this, 'retry ' + src, rec.due);
            return SKIP_READ;
        });
    }
    _lost(rec) {
        if (this.panel && this.running && this.tracker.current &&
            ['carplay', 'guidance', 'projected'].includes(rec.service.source))
            this.emit('diagnostic','timeout');
        return super._lost(rec);
    }
    _read(rec) {
        if (this.running && rec.proxy && !rec.busy) {
            // Bind verification to a read started after the notification.
            // A slow getter from before route activation cannot confirm it.
            if (rec.service.source === 'projected') {
                rec.probeEpoch = this.navigationState().probe ? this.tracker.epoch : null;
                rec.checkTrip = rec.tripHint;
                rec.tripHint = null;
            }
            rec.readAt = this.now();
            if (rec.coldUntil === undefined) rec.coldUntil = rec.readAt + 8000;
        }
        return super._read(rec);
    }
    _receive(rec, name, value, epoch, notification, confirmed) {
        if (value === SKIP_READ) return;
        const t = this.tracker;
        const source = rec.service.source;
        value = fieldValue(name,value);
        const wp = this.records.find(r => r.service.source === 'projected');
        const g = this.records.find(r => r.service.source === 'guidance');
        if (source === 'projected') {
            if (this.withdrawal && !this._validWithdrawal()) this._finishWithdrawal(true);
            if (epoch !== undefined && epoch !== t.epoch) return;
            const empty = value == null || (Array.isArray(value) && !value.length);
            const emptyList = Array.isArray(value) && !value.length;
            if (this.withdrawal) {
                if (!notification && emptyList &&
                    rec.readAt - this.withdrawal.at < RECHECK_MS) return;
                const next = decodeDestination(finalDestination(value));
                const changed = next && t.current && next.distance !== t.current.distance;
                this._finishWithdrawal(!!changed);
                if (changed) epoch = t.epoch;
                // The second notification or a post-gap read is conclusive.
                if (empty) notification = true;
            } else if (!confirmed && notification && emptyList && !rec.emptyRead &&
                this.panel && t.current && this._sameParkedTurn(t.epoch)) {
                this._checkWithdrawal(rec);
                return;
            }
            if ((notification || !empty) && !decodeDestination(finalDestination(value)))
                this.stationary = null;
            // Do not turn a single empty poll into a new route epoch. A
            // live withdrawal, arrival or any real change always wins.
            const pending = rec.emptyRead;
            rec.emptyRead = null;
            const repeat = pending && pending.gen === rec.generation && pending.epoch === t.epoch;
            if (!notification && empty &&
                (!repeat || (this.sameStop(pending.stop) && !expired(pending.at,this.now(),true))) &&
                this._selected() && super.snapshot()) {
                // Never slide the deadline or refresh the destination timestamp.
                rec.emptyRead = repeat ? pending :
                    {gen:rec.generation,epoch:t.epoch,at:this.now(),stop:this.stopToken()};
                rec.due = this.now();
                reportGap(this, 'recheck waypoints', rec.due);
                return;
            }
        }
        if (source === 'projected' && notification)
            rec.earlyTrip = rec.tripHint = rec.checkTrip = rec.progress = rec.probeEpoch = null;
        const stop = source === 'carplay' && name === 'projectedGuidanceActive' && value !== true &&
            (notification || t.flags.carplay.active === true);
        const conflict = source === 'androidauto' && name === 'projectedGuidanceActive' && value === true;
        if (stop || conflict) {
            this.waitingSince = this.recentTurn = null;
            if (wp) wp.earlyTrip = wp.tripHint = wp.checkTrip = wp.progress = wp.probeEpoch = null;
            if (g) {
                g.finalTrip = g.finalSeen = null;
                g.finalDue = 0;
            }
        }
        if (source === 'projected' && !t._guide() &&
            !t.flags.androidauto.active && (epoch === undefined || epoch === t.epoch) &&
            (!t.provider || t.provider === 'NONE' || t.provider === 'CAR_PLAY')) {
            if (Array.isArray(value) && !value.length) rec.emptyAtBoot = true;
            const key = destinationKey(value);
            if (!key || key === t.blockedKey) rec.progress = null;
            if (key && key !== t.blockedKey) {
                // A new destination can race the active flag on ANY trip.
                // Keep the previous trip blocked. Never display this event.
                const now = this.now();
                if (notification && !t.flags.carplay.active && now >= this.firstHintUntil) this.firstHintUntil = now + 8000;
                if (!this.hadRoute && !t.flags.carplay.active && rec.emptyAtBoot && !rec.hinted && !t.blockedKey) {
                    rec.hinted = true;
                    this.firstHintUntil = now + 8000;
                }
                if (notification && rec.emptyAtBoot && !t.blockedKey && !this.navigationState().probe &&
                    (!this.hadRoute || (t.carPlayActive() && (!t.provider || t.provider === 'NONE')))) {
                    rec.earlyTrip = {key,gen:rec.generation,at:now};
                    this.firstHintUntil = now + 8000;
                }
                if (!t.flags.carplay.active && now < this.firstHintUntil) return;
                // The phone can announce a live trip before it has a first
                // maneuver or a metadata flag. A post-activation notification
                // and a matching new getter are independent of the event list.
                if (this.navigationState().probe) {
                    if (notification) {
                        rec.tripHint = { key, epoch:t.epoch, gen:rec.generation, at:now };
                        if (!rec.busy && !rec.losses) rec.due = now;
                        return;
                    }
                    const hint = rec.checkTrip;
                    rec.checkTrip = null;
                    const verified = hint && hint.gen === rec.generation && hint.epoch === epoch &&
                        hint.key === key && now >= hint.at && now - hint.at < 3000;
                    if (verified || liveCountdown(rec,value,epoch,now)) {
                        // Same phone/heartbeat guard as a live maneuver.
                        // Only the trip row is unlocked. No arrow is inferred.
                        this.confirmTurn(epoch);
                    }
                }
            }
        }
        // A live withdrawal also invalidates a read still in flight. An
        // initial empty list before any destination isn't a cancellation.
        if (g && source === 'projected' && this._selected() && !destinationKey(value) &&
            (notification || (t.current && (epoch === undefined || epoch === t.epoch)))) {
            if (t.current || (g.finalTrip && g.finalTrip.gen === g.generation &&
                g.finalTrip.epoch === t.epoch && (g.finalTrip.closed || g.finalTrip.trip.current))) {
                g.finalTrip = {closed:true,gen:g.generation,epoch:t.epoch};
                g.finalSeen = null;
            } else g.finalTrip = null;
        }
        const previous = t.provider, oldEpoch = t.epoch, hadTrip = !!t.current;
        // A late "metadata unavailable" can follow an already live
        // maneuver. Tearing down the epoch here would blacklist BOTH the
        // valid turn and its unchanged destination as a cancelled trip.
        const metadata = source === 'carplay' && name === 'projectedGuidanceMetadataAvailable';
        if (metadata && value === false && t.flags.carplay.metadata !== false &&
            this.recentTurn && this.recentTurn.epoch === oldEpoch && this._selected()) {
            const age = this.now() - this.recentTurn.at;
            if ((age >= 0 && age < TURN_MS) || this._sameParkedTurn(oldEpoch)) t.liveTurn = true;
        }
        super._receive(rec, name, value, epoch, notification);
        if (this.panel && hadTrip && oldEpoch !== t.epoch) {
            this.emit('diagnostic',source === 'projected' ? 'withdraw' :
                source === 'guidance' ? 'provider' : stop && value === false ? 'stop' : 'active');
            reportGap(this, 'reset ' + source + (notification ? ' event' : ' read'), this.now());
        }
        if (g && metadata && oldEpoch !== t.epoch && this._selected() && g.finalTrip && g.finalTrip.epoch === oldEpoch) {
            // Merely confirming metadata doesn't replace the phone trip.
            g.finalTrip.epoch = t.epoch;
            this._publish();
        }
        if (source === 'guidance' && t.provider !== 'CAR_PLAY' &&
            (previous === 'CAR_PLAY' || (t.provider && t.provider !== 'NONE'))) {
            if (wp) wp.earlyTrip = wp.tripHint = wp.checkTrip = wp.progress = wp.probeEpoch = null;
            rec.finalTrip = rec.finalSeen = null;
        }
    }
    resumePanel() {
        // Only wake connected, idle readers. Keep failed proxy backoff and
        // all provider, generation, cancellation and freshness checks.
        if (!this.panel || !this.running || this.snapshot()) return;
        const guide = this.tracker._guide();
        for (const r of this.records) {
            if (!r.proxy || r.busy || r.losses) continue;
            const source = r.service.source;
            if (guide ? source === 'projected' : source === 'guidance' || source === 'carplay')
                this._read(r);
        }
        // _tick owns the single polling timer. Resuming must never
        // create another polling loop, even if a door bounces.
    }
    usePanel(on) {
        this.panel = on;
        if (!on) this._finishWithdrawal(true);
        if (on) return super.start();
        if (!this.hud) return super.stop();
    }
}

// Bottom-align the 1632x540 window. Yandex can put the car beyond row
// 600 in the 720-line phone frame. Only the panel uses this crop.
// The service validates these bounds and requires both mask shaders.
const HOST = { target:'map', x:96, y:40, w:1728, h:600,
    src_x:0, src_y:120, src_w:1088, src_h:360, shown:true };
const TALL = { target:'map', x:724, y:112, w:472, h:496,
    src_x:316, src_y:0, src_w:456, src_h:480, shown:true };

// The producer status file and renderer are sampled independently.
const PANEL_VIDEO = /^layer \d+ video of waze-on-cluster\S* on panel, [^\n]*: shown(?:\s|$)/m;
const NAV_LAYERS = ['eta_pill','guidance_turn_card','map_turn_card','map_eta_pill'];
const PAUSE = { target:'map', x:724, y:112, w:472, h:496, shown:false, hide:true };

class FullViewClient extends ClusterRender {
    trace(code) {
        if (this.ready && this.mapsState) this._send({op:'maps_state',code});
    }
    callPriority(active) {
        const now = mono();
        if (!this.ready || !this.mapsState ||
            (this.phone === active && (!active || now - this.phoneAt < 1500))) return;
        this.phone = active;
        this.phoneAt = now;
        this.trace(active ? 'call' : 'end');
    }
    _event(ev) {
        if (ev.ev === 'hello') {
            this.mapsState = ev.maps_state === 1;
            this.phone = false;
            this.mask = ev.host_mask === 1;
            // Versions 1 through 3 require different destination or source bounds.
            this.g30 = ev.host_g30 === 4;
        }
        super._event(ev);
    }
    _hostMsg(msg, opts) {
        if (opts.hide) return super._hostMsg(msg, opts);
        return Object.assign(super._hostMsg(msg, opts), { mask_mode: opts === HOST ? 4 : 2, mask_feather: this.feather || 52 });
    }
}

function safePanel(dir) {
    const cfg = { panel_slot: 0x203, panel_scene_id: 0x010004f8 };
    for (const name of ['cluster-render.conf', 'cluster-render.local.conf']) {
        let text;
        try { text = fs.readFileSync(path.join(dir, name), 'utf8'); }
        catch (e) { if (e.code === 'ENOENT') continue; return false; }
        for (const line of text.split('\n')) {
            const m = line.split('#')[0].match(/^\s*(panel_slot|panel_scene_id)\s*=\s*(\S+)/);
            if (m) cfg[m[1]] = Number(m[2]);
        }
    }
    return cfg.panel_slot === 0x203 && cfg.panel_scene_id === 0x010004f8;
}

const STATES = {
    connecting: 'Подключение к приборной панели…',
    unavailable: 'Для расширенной карты нужна совместимая служба cluster-render.',
    conflict: 'Для расширенной карты отключите Cockpit+.',
    off: 'Включите показ карты на приборной панели.',
    waiting: 'Ожидание карты от телефона…',
    live: 'Карта на весь экран',
    center: 'Карта в центре с подсказками',
    native: 'Штатные приборы с подсказками на карте',
    call: 'Приборная панель временно показывает вызов',
    door: 'Дверь открыта. На приборах показано предупреждение BMW.',
    bmwView: 'В меню BMW выберите «Вид карты» для приборной панели.',
    vehicle: 'На приборах отображается состояние автомобиля.',
    starting: 'Ожидание запуска приборов…',
    failed: 'Не удалось сохранить режим карты.'
};

// Group and text movements were shared across the narrow and G30 views.
// Keep a separate horizontal adjustment for each coordinate system.
function horizontal(v) {
    return { clusterNudgeX:v && v.clusterNudgeX || 0,
        turnCardTextOffsetX:v && v.turnCardTextOffsetX || 0 };
}

class ClusterFullview extends EventEmitter {
    trace(code) { if (this.cr) this.cr.trace(code); }
    constructor(opts) {
        super();
        this.route = opts.route;
        this.log = opts.log || {};
        this.file = opts.file || path.join(process.cwd(), 'cluster-fullview.json');
        this.statusFile = opts.statusFile || '/run/waze-on-cluster/status.json';
        this.dir = opts.confDir || '/var/opt/cluster-render';
        this.socket = opts.socketPath;
        this.cluster = opts.cluster || (() => null);
        this.navigation = opts.navigation;
        this.factory = opts.factory || ((...args) => new PanelTelemetry(...args));
        this.zoomFile = opts.zoomFile || (fs.existsSync('/dev/shm') ?
            '/dev/shm/cockpit-native-zoom' : '/tmp/cockpit-native-zoom');
        let saved;
        try { saved = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (_) {}
        const prefs = Object.assign({}, saved && saved.values);
        // Only 1005 used the fullview key for a narrow, vertically extended view.
        if (saved && saved.layoutVersion === 2 && prefs.mapHostMode === 'fullview_dials')
            prefs.mapHostMode = 'tall_panel';
        this.otherX = horizontal(saved && saved.otherX);
        if (saved && !(saved.layoutVersion >= 4)) {
            // Migrate only the old G30 horizontal calibration. Keep the
            // narrow layout, vertical adjustments, sizes and HUD settings.
            Object.assign(prefs, {wideAlign:'right', wideTurnX:0, wideEtaX:0});
            if (prefs.mapHostMode === 'fullview_dials') {
                this.otherX = horizontal(prefs);
                Object.assign(prefs, horizontal(null));
            } else this.otherX = horizontal(null);
        }
        this.values = validate(prefs);
        this.onPanel = !!saved && saved.enabled === true;
        this.charging = false;
        this.explicitZoom = !!(saved && saved.explicitZoom);
        this.lastStatus = -Infinity;
        this.refresh = () => this._draw();
    }
    enabled() { return this.onPanel; }
    status() {
        if (this.state === 'live' && this.values.mapHostMode === 'tall_panel')
            return 'Высокая карта между шкалами';
        if (this.state === 'center' && this.values.mapHostMode === 'fullview_dials')
            return 'Защита шкал недоступна. Карта показана по центру.';
        return STATES[this.state] || '';
    }
    _state(state, cause) {
        if (state === this.state) return;
        this.state = state;
        this.emit('change', cause);
    }
    setEnabled(on) { this.configure({}, !!on); }
    configure(delta, enabled) {
        const wide = this.values.mapHostMode === 'fullview_dials';
        const switchX = delta.mapHostMode !== undefined && wide !== (delta.mapHostMode === 'fullview_dials');
        const otherX = switchX ? horizontal(this.values) : this.otherX;
        const next = validate(Object.assign({}, this.values, switchX ? this.otherX : {}, delta));
        const active = enabled !== undefined ? enabled : this.enabled();
        const zoom = this.explicitZoom || delta.nativeMapZoom !== undefined;
        try {
            fs.writeFileSync(this.file + '.tmp', JSON.stringify({ layoutVersion: 4, enabled: active, values: next, otherX, explicitZoom: zoom }), { mode: 0o600 });
            fs.renameSync(this.file + '.tmp', this.file);
        } catch (_) { this._state('failed'); return; }
        // A map layer and a panel layer use different coordinate systems.
        // Retire the old layers before the first draw on the new target.
        if (delta.mapHostMode !== undefined || active !== this.enabled()) this.rejected = false;
        if (this.cr && !this.paused && next.mapHostMode !== this.values.mapHostMode) this._release();
        const readersChanged = this.values.instruments !== next.instruments ||
            (this.values.mapHostMode === 'native') !== (next.mapHostMode === 'native');
        this.otherX = otherX;
        Object.assign(this.values, next);
        this.explicitZoom = zoom;
        this.onPanel = active;
        if (active && this.started) {
            if (!this.cr) this._connect();
            else {
                if (readersChanged) {
                    const old = this.telemetry;
                    this._sensors(this.cr, old.hub);
                    old.stop();
                } else if (this.telemetry.instruments) this.telemetry.hub.syncDemand(this.values);
                this._poll();
                this._draw();
            }
        } else this._close();
        this.emit('change');
    }
    _zoom() {
        // Only a user-selected zoom, never on a stock 1002 migration.
        if (this._wantsFull() || !this.explicitZoom) return;
        // The zoom file lives in volatile storage. Detect reset while the
        // app stays alive without continuously rewriting it.
        const want = String(this.values.nativeMapZoom);
        if (this.writtenZoom === want && mono() - this.lastZoomCheck < 1500) return;
        this.lastZoomCheck = mono();
        const tmp = this.zoomFile + '.maps-' + process.pid + '-' + Date.now();
        let own = false;
        try {
            let current;
            try {
                const state = fs.lstatSync(this.zoomFile);
                if (!state.isFile() || state.size > 16) throw Error('invalid zoom file');
                current = fs.readFileSync(this.zoomFile,'utf8').trim();
            } catch (e) { if (e.code !== 'ENOENT') throw e; }
            if (current === want) { this.writtenZoom = want; return; }
            fs.writeFileSync(tmp, want + '\n', { flag:'wx', mode:0o644 });
            own = true;
            fs.renameSync(tmp, this.zoomFile);
            this.writtenZoom = want;
        } catch (_) {
            if (own) { try { fs.unlinkSync(tmp); } catch (_) {} }
            this.writtenZoom = undefined;
            this._state('failed');
            return false;
        }
    }
    start() {
        if (this.started) return;
        this.started = true;
        if (this.onPanel) this._connect();
    }
    stop() { this.started = false; this._close(); }
    _route(on) {
        [this.route, this.navigation].forEach(feed => {
            if (!feed) return;
            if (on) feed.on('change', this.refresh);
            else feed.removeListener('change', this.refresh);
            Promise.resolve(feed.usePanel(on)).catch(e => {
                if (this.log.warn) this.log.warn('Panel guidance: ' + e.message);
            });
        });
    }
    _sensors(cr, prev) {
        const sensor = this.factory(this.route, this.navigation, this.values, this.log, value => {
            if (this.cr === cr && this.telemetry === sensor && value === null) this._draw();
        });
        if (prev) {
            sensor.hub.callState = prev.callState;
            sensor.hub.callStateChangedAt = prev.callStateChangedAt;
            sensor.hub.callSampleAt = prev.callSampleAt;
            sensor.hub.callEndedAt = prev.callEndedAt;
        }
        this.telemetry = sensor;
        if (!sensor.instruments) this._charging(null);
        sensor.start();
    }
    _connect() {
        const cr = this.cr = new FullViewClient('maps_fullview', this.socket);
        this._state('connecting');
        this._route(true);
        this.priority = new PanelPriority(this.route, () => {
            if (this.cr !== cr) return;
            this._draw();
            this._poll();
        });
        this.priority.start();
        this._sensors(cr);
        cr.on('ready', () => {
            if (this.cr !== cr) return;
            this.rejected = false;
            const targets = String(cr.targets).split(',');
            this.supported = cr.mask && cr.hostLayers && targets.includes('map:1088x480') &&
                targets.includes('panel:1920x720') && safePanel(this.dir);
            if (!this.supported) return this._state('unavailable');
            this.retryAt = 0;
            this._poll();
        });
        cr.on('disconnected', () => {
            if (this.cr !== cr) return;
            this._release();
            this.supported = false;
            this._state('connecting', 'disconnect');
        });
        cr.on('refused', (op, ref) => {
            if (this.cr !== cr || op === 'status' || !this.renderer && !this.anchor) return;
            const err = Error('renderer rejected ' + op);
            if (op === 'host' && !this.paused && this.anchor && this.values.mapHostMode === 'fullview_dials') {
                // Return the video producer to its own map slot on a mask refusal.
                this.rejected = true;
                this._release();
                this._warn(err);
                cr.status();
                return;
            }
            if (op === 'host' || ref === this.anchor) this._fail(err);
            else if (this.renderer && Object.keys(this.renderer.layers).some(k => this.renderer.layers[k].ref === ref))
                this._overlayError(err);
        });
        cr.on('layer', (ref, state) => {
            if (this.cr !== cr || !this.renderer) return;
            for (const name of NAV_LAYERS) {
                const l = this.renderer.layers[name];
                if (!l || l.ref !== ref) continue;
                // Record the compositor's report only. Never show a bitmap
                // here: a cancellation or a BMW warning can precede paint.
                if (state === 'shown') { l.wasShown = true; l.retries = 0; }
                l.lost = l.visible && (l.retries || 0) < 2 &&
                    (state === 'hidden' || (state === 'stalled' && l.wasShown && !this.restore));
                break;
            }
        });
        cr.on('hosting', (target, ev) => {
            if (this.cr !== cr || target !== 'map' || !this.anchor) return;
            // Hosting is a reservation, independent of shown/hidden.
            // A hide/show on a live reservation emits no second 'live'.
            this.hostLive = ev.state === 'live';
            this.live = !this.paused && this.hostLive;
            if (!this.live) { this.video = false; this._hide(); }
            cr.status();
        });
        cr.on('status', text => { if (this.cr === cr) this._update(text); });
        this.timer = setInterval(() => {
            this._poll();
            // The read-only indicator must work even before the phone connects.
            if (!this.video && this.telemetry && this.telemetry.instruments) {
                try { this._charging(this.telemetry.hub.snapshot(Date.now())); }
                catch (e) { this._warn(e); }
            }
        }, 500);
        this.paintTimer = setInterval(() => {
            if (this.navigation && this.navigation.readAlternate)
                Promise.resolve(this.navigation.readAlternate()).catch(e => this._warn(e));
            // While waiting for the first hosted frame shorten the interval
            // only while the host is ready. Do not query on each speed tick.
            if ((this.live && !this.video || this.incomplete) && mono() - this.lastStatus >= 150) this._poll();
            this._draw();
        }, 200);
        cr.connect();
    }
    _poll() {
        if (!this.cr || !this.cr.ready || !this.supported) return;
        if (!this.paused && mono() - this.lastStatus > 2400) {
            // Status is advisory. Only the producer controls video freshness.
            this.video = false;
            this._hide();
            this._state('connecting', 'timeout');
        }
        this.cr.status();
    }
    _warn(e) {
        if (this.log.warn && (!this.warnAt || mono() - this.warnAt > 10000)) {
            this.warnAt = mono();
            this.log.warn('Panel: ' + e.message);
        }
    }
    _fail(e) {
        this._warn(e);
        this._release();
        this.retryAt = mono() + 3000;
        this._state('unavailable');
    }
    _wantsFull() {
        return this.values.mapHostMode === 'tall_panel' ||
            (this.values.mapHostMode === 'fullview_dials' && !!(this.cr && this.cr.g30) && !this.rejected);
    }
    _call() {
        const hub = this.telemetry.hub, now = Date.now();
        const at = hub.callSampleAt || hub.callStateChangedAt;
        return (hub.callState > 0 && (!at || now - at <= 120000)) ||
            (hub.callEndedAt > 0 && now >= hub.callEndedAt && now - hub.callEndedAt < 2000);
    }
    _holdFull() {
        return this.values.mapHostMode === 'fullview_dials' && this._wantsFull();
    }
    _update(text) {
        const cr = this.cr;
        if (!cr || !this.supported || !cr.ready || mono() < this.retryAt) return;
        let feed = {};
        try { feed = JSON.parse(fs.readFileSync(this.statusFile, 'utf8')) || {}; } catch (_) {}
        const off = this.cluster() === false || feed.cluster === 0;
        const busy = /^layer \d+ \w+ of id7_cockpit_plus on panel, [^\n]*: shown(?:\s|$)/m.test(text);
        if (off || busy) {
            this._release();
            this.busy = busy || off;
            return this._state(off ? 'off' : 'conflict');
        }
        this.busy = false;
        if (this._yieldPanel()) return;
        // An empty renderer reply is not a request to release the host.
        // Never extend a previous good sample, or ignore explicit stop/loss.
        this.incomplete = !String(text || '').trim();
        if (this.incomplete && !['frozen', 'error', 'unsupported', 'idle'].includes(feed.state)) {
            if (mono() - this.lastStatus > 2400) { this.video = false; this._hide(); this._state('waiting', 'timeout'); }
            return;
        }
        this.lastStatus = mono();
        const zoomOK = this._zoom() !== false;
        const full = this._wantsFull();
        const px = feather(this.values);
        const view = this.values.mapHostMode === 'tall_panel' ? TALL : HOST;
        if (this.anchor && !full) this._release();
        if (feed.state === 'unsupported' || feed.state === 'error') {
            this._release();
            return this._state('waiting', feed.state);
        }
        // A reasonless idle file can lag a *shown* hosted video by a
        // poll. Keep drawing live telemetry on that same reservation,
        // never an old bitmap. Idle samples cannot extend this deadline.
        const between = feed.state === 'idle' && feed.cluster === 1 && feed.hosted === 1 &&
            feed.reason === '' && this._holdFull() && this.anchor && this.video && this.live &&
            PANEL_VIDEO.test(text) && mono() - this.shownAt < 1500;
        if (!between && ['frozen', 'idle', 'error'].includes(feed.state)) {
            this.video = false;
            this._hide();
            return this._state('waiting', feed.state);
        }
        if (full && !this.anchor) {
            this._hide();
            // The compositor needs an overlapping layer before the first
            // delayed phone frame. Never punch rectangular holes in the map.
            cr.feather = px;
            if (!this._anchor(cr) || !cr.host('panel', view)) {
                return this._fail(Error('map host unavailable'));
            }
        }
        if (full && this.anchor && px !== cr.feather) {
            cr.feather = px;
            if (!cr.host('panel', view)) return this._fail(Error('map mask unavailable'));
        }
        // Recover an unchanged reservation even when the previous event
        // was coalesced. Require this client's exact visible geometry and
        // a shown video. A hidden or waiting host never qualifies.
        if (full && this.anchor && !this.live) {
            const size = view.w+'x'+view.h+'+'+view.x+'+'+view.y;
            const crop = view.src_w+'x'+view.src_h+'+'+view.src_x+'+'+view.src_y;
            const own = 'maps_fullview hosts map from its layers on panel at '+size+' from '+crop+'; live';
            if (text.split('\n').includes(own)) this.hostLive = this.live = true;
        }
        this.video = full ? this.live && PANEL_VIDEO.test(text) :
            /^layer \d+ video of waze-on-cluster\S* on map, [^\n]*: shown(?:\s|$)/m.test(text);
        if (this.video && full && feed.state === 'showing') this.shownAt = mono();
        this._state(!zoomOK ? 'failed' : !this.video ? 'waiting' : full ? 'live' :
            this.values.mapHostMode === 'native' ? 'native' : 'center');
        this._draw();
    }
    _anchor(cr) {
        if (this.anchor) return true;
        this.anchor = cr.image({ target:'panel', klass:'overlay', x:958, y:120,
            w:4, h:4, z:1, contend:false, yield:true, visible:true });
        return this.anchor && cr.pixels(this.anchor, null, Buffer.alloc(64));
    }
    _yieldPanel() {
        const cr = this.cr, reason = (this.priority && this.priority.reason()) || (this._call() && 'call');
        if (!reason) {
            if (!this.paused) return false;
            // The producer can remain idle for as long as PAUSE is in
            // effect. Lift it in place. Unhosting first would bounce the
            // stream via the map target and retire the panel reservation.
            if (this._wantsFull() && this.anchor) {
                this.paused = false;
                this.live = !!this.hostLive;
                cr.feather = feather(this.values);
                const view = this.values.mapHostMode === 'tall_panel' ? TALL : HOST;
                if (!cr.host('panel', view)) {
                    this._fail(Error('map resume unavailable'));
                    return true;
                }
            } else this._release();
            this.restore = { start:null, step:0 };
            this._state('waiting');
            this._refreshGuidance();
            cr.status();
            return true;
        }
        if (!this.paused) {
            this.trace('popup');
            this.restore = null;
            this._hide();
            this.video = this.live = false;
            if (cr.hostHide) {
                this.paused = true;
                if (!this._anchor(cr) || !cr.host('panel', PAUSE)) {
                    this._fail(Error('map pause unavailable'));
                    return true;
                }
            } else if (this.anchor) this._release();
        }
        this._state(reason);
        return true;
    }
    _refreshGuidance() {
        for (const feed of [this.route, this.navigation]) {
            if (feed && feed.resumePanel)
                Promise.resolve().then(() => feed.resumePanel()).catch(e => this._warn(e));
        }
    }
    _charging(t) {
        const active = !!(t && t.charging && t.charging.active);
        if (this.charging === active) return;
        this.charging = active;
        this.emit('change');
    }
    _draw() {
        if (!this.cr || !this.cr.ready || !this.telemetry || !this.supported) return;
        this.cr.callPriority(this._call());
        if (this.busy || mono() < this.retryAt) return;
        if (this.cluster() === false) {
            if (this.anchor || this.renderer) this._release();
            return;
        }
        if (this._yieldPanel()) return;
        if (this.anchor && !this._wantsFull()) {
            this._release();
            return;
        }
        if (!this.video || this.anchor && !this.live || mono() - this.lastStatus > 2400) return this._hide();
        if (mono() < this.overlaysAfter) return;
        try {
            const now = Date.now(), m = this.telemetry.model(now);
            this._charging(m.telemetry);
            if (!this.renderer) {
                this.renderer = new OverlayRenderer({ log: this.log });
                this.renderer.cr = this.cr;
            }
            const mode = this.anchor ? 'fullview_dials' : this.values.mapHostMode === 'native' ? 'native' : 'center_panel';
            const s = Object.assign({}, this.values, { mapHostMode: mode, tallPanel: this.values.mapHostMode === 'tall_panel', displayTarget:'cluster', fallbackMapBar:false });
            this.renderer.hostingState = this.anchor ? 'live' : '';
            this.renderer.wazeShowing = true;
            // A first frame and a first turn can arrive in either order.
            // Repaint newly visible content only, never on a speed change.
            const nav = m.telemetry.hudNav;
            const visible = (nav.show ? 1 : 0) | (nav.eta ? 2 : 0);
            if (visible & ~this.navVisible) this.restore = { start:null, step:0 };
            this.navVisible = visible;
            // Some head units accept a bitmap during the transition
            // out of Check Control but do not display it until it changes.
            // Send two bounded full refreshes of the CURRENT navigation
            // model, even at rest. No retained trip or timer can outlive
            // an interruption. Only visible cards get uploaded.
            const restore = this.restore;
            if (restore) {
                const t = mono();
                if (restore.start === null) restore.start = t;
                if (t-restore.start >= (restore.step ? 1200 : 350)) {
                    for (const name of NAV_LAYERS) {
                        const l = this.renderer.layers[name];
                        if (l) l.prevBuf = null;
                    }
                    if (!restore.step && (!m.telemetry.hudNav.eta || !m.telemetry.hudNav.show))
                        this._refreshGuidance();
                    if (++restore.step >= 2) this.restore = null;
                }
            }
            // Invalidate only the missing bitmap. Recheck visibility after
            // rendering fresh telemetry, including the current user settings.
            for (const name of NAV_LAYERS) {
                const l = this.renderer.layers[name];
                if (l && l.lost) l.prevBuf = null;
            }
            this.renderer.render(m, s, now);
            for (const name of NAV_LAYERS) {
                const l = this.renderer.layers[name];
                if (!l || !l.lost) continue;
                l.lost = false;
                if (!l.visible) continue;
                l.retries = (l.retries || 0) + 1;
                this.cr.set(l.ref, {visible:true});
                reportGap(this, 'repaint ' + name, mono());
            }
        } catch (e) {
            // A broken optional canvas cannot move the map to a different
            // target and back. The next paint retries only the overlays.
            this._overlayError(e);
        }
    }
    _overlayError(e) {
        this._warn(e);
        this._hide();
        this.overlaysAfter = mono() + 500;
    }
    _hide() {
        this.shownAt = -Infinity;
        this.navVisible = 0;
        if (!this.renderer) return;
        const layers = this.renderer.layers;
        this.renderer = null;
        Object.keys(layers).forEach(name => this.cr.drop(layers[name].ref));
    }
    _release() {
        this.restore = null;
        this.paused = this.hostLive = false;
        this.video = this.live = false;
        if (this.anchor) {
            this.cr.unhost('map');
            this.cr.drop(this.anchor);
            this.anchor = 0;
        }
        this._hide();
    }
    _close() {
        if (!this.cr) return;
        clearInterval(this.timer);
        clearInterval(this.paintTimer);
        this._release();
        const old = this.cr;
        this.cr = null;
        this.supported = false;
        this.incomplete = false;
        this.overlaysAfter = this.retryAt = 0;
        this.lastStatus = -Infinity;
        this.priority.close();
        this.priority = null;
        this.telemetry.stop();
        this.telemetry = null;
        this._charging(null);
        old.close();
        this._route(false);
        this._state('');
    }
}

module.exports = { ClusterFullview, SharedRoute, safePanel };
