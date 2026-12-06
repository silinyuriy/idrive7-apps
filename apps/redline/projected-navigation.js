'use strict';
// Read-only CarPlay guidance. The caller supplies monotonic timestamps and the
// current stock-warning state. No subscriptions, rendering or polling here.
const {decodeEvents, decodeLanes, thenOf, staleThen, STALE_MS} = require('./nav');

const FIELDS = ['maneuver', 'distance', 'street', 'next', 'lanes', 'eta', 'remainingTime', 'remainingDistance'];
const METRICS = ['distanceToDestination', 'timeToDestination', 'remainingTime', 'travelTime',
    'arrivalTime', 'estimatedArrivalTime', 'remainingDistance'];
function blank() {
    return {maneuver:null, distance:null, street:null, next:null, lanes:null, eta:null, remainingTime:null,
        remainingDistance:null};
}

function observedFields(reply) {
    const found = new Set();
    let budget = 1024;
    function visit(node, depth) {
        if (!node || typeof node !== 'object' || depth > 10 || budget <= 0) return;
        budget--;
        for (const key of Object.keys(node).slice(0, 64)) {
            if (METRICS.indexOf(key) >= 0) found.add(key);
            visit(node[key], depth + 1);
        }
    }
    visit(reply, 0);
    return Array.from(found).sort();
}

function direction(m) {
    if (!m || m.unreliable || m.kind === 'follow' || m.dir === 'NONE') return null;
    if (m.kind === 'roundabout' ? !m.side || (m.exit === null && m.exitAngle === null) : !m.dir) return null;
    const out = {kind:m.kind};
    for (const k of ['dir', 'geom', 'exit', 'exitAngle', 'side', 'flag', 'stop']) {
        if (m[k] !== undefined && m[k] !== null) out[k] = m[k];
    }
    return out;
}

function NavigationData() {
    let provider = null, active = false, android = false, metadata = false;
    let resetAt = -Infinity, latest = -Infinity, lastQuery = -Infinity, lanesAt = -Infinity;
    let maneuver = null, next = null, lanes = null, seen = [], turnKey = null;
    function clearTurn() {
        maneuver = next = lanes = turnKey = null;
        seen = [];
    }
    function reset(now) {
        clearTurn();
        resetAt = now;
        lastQuery = lanesAt = -Infinity;
    }
    function ready() {
        return provider === 'CAR_PLAY' && active && !android && metadata;
    }
    function field(src, name, value, now) {
        if (!Number.isFinite(now) || now < latest) return;
        const oldProvider = provider, oldActive = active, oldAndroid = android;
        if (src === 'guidance' && name === 'guidingProvider') provider = value === 1 ? 'CAR_PLAY' : value;
        else if (src === 'guidance' && name === 'available' && value === false) provider = null;
        else if (src === 'carplay' && name === 'projectedGuidanceActive') active = value === true;
        else if (src === 'carplay' && name === 'available' && value === false) active = false;
        else if (src === 'androidauto' && name === 'projectedGuidanceActive') android = value === true;
        else if (src === 'androidauto' && name === 'available' && value === false) android = false;
        else if (src === 'carplay' && name === 'projectedGuidanceMetadataAvailable') {
            if (metadata !== (value === true)) reset(now);
            metadata = value === true;
        } else if (src === 'phone' && name === 'currentLaneGuiding' && ready() && now > resetAt) {
            lanes = decodeLanes(value);
            lanesAt = now;
            // decodeLanes accepts numeric strings. A missing, null or fractional
            // lane index does not establish a recommended lane.
            const row = value && Array.isArray(value.rows) && value.rows[0];
            if (lanes && !Number.isInteger(row.recommendedCarPositionLaneIndex)) lanes.rec = null;
        } else if (src === 'phone' && name === 'available' && value === false) {
            lanes = null;
        } else return;
        latest = now;
        if (provider !== oldProvider || active !== oldActive || android !== oldAndroid) {
            reset(now);
            metadata = false;
        }
    }
    function events(reply, now, askedAt) {
        if (!ready() || !Number.isFinite(now) || !Number.isFinite(askedAt) || now < latest ||
            askedAt <= resetAt || askedAt <= lastQuery || askedAt > now || now - askedAt > STALE_MS) return false;
        latest = now;
        lastQuery = askedAt;
        const result = decodeEvents(reply, true);
        if (!result.ok || !result.events.length || result.events[0].unreliable) {
            clearTurn();
            return result.ok;
        }
        maneuver = result.events[0];
        const key = JSON.stringify([result.uids[0], maneuver.kind, maneuver.dir, maneuver.geom, maneuver.road,
            maneuver.exit, maneuver.exitAngle, maneuver.side]);
        if (turnKey !== null && key !== turnKey) lanes = null;
        turnKey = key;
        next = staleThen(result.uids) ? null : thenOf(maneuver, result.events[1]);
        seen = observedFields(reply);
        return true;
    }
    function view(now, settings, stockWarning) {
        const out = blank();
        if (stockWarning !== false || !ready() || !Number.isFinite(now) || now < latest ||
            now - lastQuery > STALE_MS || !maneuver) return out;
        const cfg = settings || {};
        if (cfg.maneuver === true) out.maneuver = direction(maneuver);
        if (cfg.next === true) out.next = direction(next);
        if (cfg.distance === true && maneuver.unit &&
            /^(?:\d+(?:[.,]\d+)?|\d{1,3}(?:[ ,]\d{3})+)$/.test(maneuver.dist)) {
            out.distance = {value:maneuver.dist, unit:maneuver.unit};
        }
        if (cfg.street === true) out.street = maneuver.road.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 100) || null;
        if (cfg.lanes === true && now - lanesAt <= STALE_MS) out.lanes = lanes;
        return out;
    }
    return {field, events, view, observedFields:() => seen.slice()};
}
module.exports = {NavigationData, observedFields, FIELDS};
