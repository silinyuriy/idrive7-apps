'use strict';
// X400 Navigation HUD: data adapter for the existing Maps app, not a second app.
// Reuse the repository's tested Redline navigation decoder rather than infer
// guidance from the map's video pixels. No car I/O or HUD rendering here.
const { Tracker, STALE_MS, metres } = require('../apps/redline/nav');
const FIELDS = ['maneuver','distance','street','next','lanes','eta','remainingTime','remainingDistance'];
const blank = () => Object.fromEntries(FIELDS.map(k => [k, null]));
function direction(m) {
    if (!m || m.unreliable || m.kind === 'follow' || m.dir === 'NONE') return null;
    const out = {};
    for (const k of ['kind','dir','geom','exit','exitAngle','side','flag','stop']) {
        if (m[k] !== undefined && m[k] !== null) out[k] = m[k];
    }
    return out;
}
function cleanRoad(s) {
    return typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100) || null : null;
}
// Diagnostics: expose only the presence of candidate time/distance fields,
// never log street names, coordinates or raw route contents. Presence alone
// does NOT establish units, semantics, or a usable ETA.
function observedFields(reply) {
    const keys = new Set();
    function visit(v, depth) {
        if (!v || typeof v !== 'object' || depth > 10) return;
        if (Array.isArray(v)) { v.slice(0, 12).forEach(x => visit(x, depth+1)); return; }
        Object.keys(v).forEach(k => {
            if (/^(distanceToDestination|timeToDestination|remainingTime|travelTime|arrivalTime|estimatedArrivalTime|remainingDistance)$/i.test(k)) keys.add(k);
            visit(v[k], depth+1);
        });
    }
    visit(reply,0);
    return Array.from(keys).sort();
}
function NavigationData() {
    const T = Tracker();
    let active = false, other = false, metadata = null, provider = null;
    let resetAt = -Infinity, lastReply = -Infinity, seen = [];
    function reset(now) {
        resetAt = now;
        lastReply = -Infinity;
        seen = [];
    }
    function field(src, name, value, now) {
        const before = [active,other,metadata,provider].join('|');
        if (src === 'carplay') {
            if (name === 'projectedGuidanceActive') active = value === true;
            if (name === 'projectedGuidanceMetadataAvailable') metadata = value === true;
            if (name === 'available' && value === false) { active=false; metadata=null; }
        }
        if (src === 'androidauto') {
            if (name === 'projectedGuidanceActive') other = value === true;
            if (name === 'available' && value === false) other=false;
        }
        if (src === 'guidance' && name === 'guidingProvider') provider=value;
        if (src === 'guidance' && name === 'available' && value === false) provider=null;
        if (before !== [active,other,metadata,provider].join('|')) reset(now);
        T.field(src,name,value,now);
    }
    const projected = () => active && !other && metadata !== false && (provider === 'CAR_PLAY' || provider === 1);
    function events(reply, now, askedAt) {
        if (!projected() || !Number.isFinite(askedAt) || askedAt <= resetAt || askedAt > now) return false;
        const r = T.events(reply,now,askedAt);
        if (!r.ok) return false;
        lastReply = now;
        seen=observedFields(reply);
        return true;
    }
    function view(now, settings, stockWarning) {
        const out=blank();
        if (stockWarning !== false || !projected() || now-lastReply > STALE_MS || now < lastReply) return out;
        const v=T.view('route',now), m=v.show;
        // Never substitute BMW's own route or a stale phone manoeuvre.
        if (!m || m.src !== 'events' || m.unreliable || v.giveWay || v.mismatch) return out;
        out.maneuver=direction(m);
        const dist=metres(m);
        if (Number.isFinite(dist) && dist>=0 && /^\d[\d .,]*$/.test(String(m.dist))) out.distance={value:m.dist,unit:m.unit};
        out.street=cleanRoad(m.road);
        out.next=direction(m.then);
        out.lanes=m.lanes || null;
        // ETA and total-route metrics remain null until real Yandex samples
        // establish the source and units. Do not equate event distance-to-
        // destination with the current car-to-destination distance.
        const cfg=settings || {};
        for (const k of FIELDS) if (cfg[k] !== true) out[k]=null;
        return out;
    }
    return {field,events,view,observedFields:()=>seen.slice()};
}
module.exports={NavigationData,observedFields,FIELDS};
