// SPDX-License-Identifier: GPL-3.0-only
'use strict';

const { HudNavRoute, NavigationTracker, decodeNext, STALE_MS } = require('./hud_nav_route.js');
const { distanceOf } = require('./hud_eta_route.js');
const { decodeDescription } = require('./panel_description.js');
const redline = require('./redline_nav.js');

// Keep HUD validation and shape unchanged. Never use a later turn when the
// nearest maneuver cannot be decoded. Some CarPlay versions fill a second
// TurnDirection field on the same intersection instead of direction.
function panelGuide(reply, primary) {
    try {
        if (!reply || !redline.decodeEvents(reply).ok) return null;
        for (const raw of reply.viewContent[0].eventsInView) {
            const ev = raw.maneuver || raw;
            const keys = Object.keys(ev).filter(k => ev[k] && typeof ev[k] === 'object');
            if (keys.length !== 1) return null;
            const key = keys[0];
            if (Object.prototype.hasOwnProperty.call(redline.SKIP, key)) continue;
            let turn = primary, body = ev[key];
            if (!turn && key === 'intersection' && body.turnDirection !== undefined &&
                (body.direction == null || body.direction === 0 || body.direction === 'NONE')) {
                body = Object.assign({}, body, { direction:body.turnDirection });
                turn = decodeNext({viewContent:[{eventsInView:[{intersection:body}]}]});
            }
            if (!turn) return null;
            const m = redline.decodeEvent({[key]:body});
            if (!m || m.kind !== turn.kind || m.unreliable) return null;
            const desc = decodeDescription(body, m.kind === 'branch' || /^EXIT_/.test(m.geom || ''));
            return Object.assign({}, m, turn, desc, {
                road: desc.road || turn.label, dist: turn.distance ? m.dist : '', unit: turn.distance ? m.unit : ''
            });
        }
    } catch (_) { /* malformed union */ }
    return null;
}

class PanelTracker extends NavigationTracker {
    clear() { super.clear(); this.guide = this.guideAt = null; }
    receive(reply, now, seq) {
        if (!super.receive(reply, now, seq)) return false;
        this.guide = panelGuide(reply, this.current);
        this.guideAt = this.guide ? now : null;
        return true;
    }
}

class SharedNavigation extends HudNavRoute {
    constructor(builders, log, opts) {
        super(builders, log, opts);
        this.tracker = new PanelTracker();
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
    resumePanel() {
        if (!this.panel || !this.running || !this.tracker.active || this.guidance()) return;
        this.nextExtra = 0;
        if (!this.failures && !this.busy && this.raw) return this._read();
    }
    _primary() {
        const t = this.tracker, age = this.now() - t.guideAt;
        return t.guide && t.guideAt !== null && age >= 0 && age < STALE_MS ? t.guide : null;
    }
    // Read optional attributes from the existing Guidance proxy. No second
    // subscription, no alternate that can confirm a probing route for the HUD.
    async readAlternate() {
        const t = this.tracker, now = this.now(), route = this.route;
        if (!this.panel || !this.running || !t.active || t.probing || this.fetching ||
            !route || !route.records || now < this.nextExtra) return;
        const prior = this._primary();
        if (prior && prior.road !== prior.label) { this.extra = null; return; }
        const rec = route.records.find(r => r.service.source === 'guidance');
        if (!rec || !rec.proxy) return;
        const p = rec.proxy, seq = t.sequence, gen = this.generation;
        this.nextExtra = now + 1000;
        this.fetching = true;
        const read = n => route._within(Promise.resolve().then(() => p[n].getValue())).catch(() => null);
        try {
            const pair = await Promise.all([prior ? null : read('conclusiveDart'), read('nextIntersection')]);
            if (!this.running || !this.panel || gen !== this.generation || seq !== t.sequence ||
                rec.proxy !== p || !t.active || t.probing || prior !== this._primary() ||
                this.now() - now >= STALE_MS) return;
            let guide = prior;
            if (!guide && pair[0] && pair[0].maneuver) {
                const reply = {viewContent:[{eventsInView:[pair[0].maneuver]}]};
                guide = panelGuide(reply, decodeNext(reply));
            }
            this.extra = null;
            if (!guide) return;
            // Do not guess an arrow from a street name. Do not mix the
            // distance to this turn with a label from another intersection.
            const ni = pair[1], d = ni && distanceOf(ni.distance);
            if (d && d.text === guide.distance && guide.road === guide.label && guide.kind === 'turn') {
                const desc = decodeDescription({description:ni.intersection}, false);
                if (desc.road) guide = Object.assign({}, guide, desc);
            }
            this.extra = { prior, seq, guide, at:now };
        } catch (_) { this.extra = null; }
        finally { this.fetching = false; }
    }
    guidance() {
        const t = this.tracker, item = this.extra;
        if (!this.running || !t.active || (t.probing && !this.snapshot())) return null;
        let guide = this._primary();
        if (!t.probing && item && item.seq === t.sequence && item.prior === guide &&
            this.now() >= item.at && this.now() - item.at < Math.min(STALE_MS, 1800)) guide = item.guide;
        return guide ? Object.assign({}, guide) : null;
    }
}
module.exports = { SharedNavigation, PanelTracker };
