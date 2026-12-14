// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The car's time of day, for every time a Garage app shows (owner's car, 2026-11-26 20:12: the clock under the
 * app name showed 19:12 while the car showed 20:12).
 *
 * Why: the head unit keeps its system time in UTC (upstream's Redline log view notes the same on every car seen),
 * so new Date() reads UTC there, not the time the driver sees. The time the car shows is the instrument cluster's
 * (KombiIF.statusShowTimeDate, instance 1: the MGU Store reads its offset from it since mgu-store PR 210), so Auto
 * takes the offset from there once the cluster sends it (watchCluster below; each app lists the field in app.json
 * "signals"). Until it comes, or on a car that never sends it, the zone setting on the Display card ("Часовой пояс")
 * is the fallback: Auto uses the head unit's own zone when it keeps one that is not UTC, and Central Europe (CET,
 * CEST in summer) while it keeps UTC, so Serbia is right with no change. A zone the driver picked by name always
 * wins over the cluster. Summer time is worked out here (Node 8 on the head unit has no reliable Intl time zones):
 * the EU and UK rule (last Sunday of March to last Sunday of October, at 01:00 UTC) and the US rule (second Sunday
 * of March to first Sunday of November, at 02:00 local).
 *
 * Stored timestamps stay UTC epoch ms. Only what is shown goes through here:
 *     const T = require('./garage_time');      // in an app (tools/build.py puts it there; lib/ui.js re-exports it)
 *     T.source(() => settings.get('timeZone'));  // once, at start
 *     T.watchCluster(ctx.signals, log);          // once, at start: Auto follows the car's own clock
 *     const d = T.carTime(ms);                   // a Date whose getHours(), getDate(), getDay() ... are the car's
 *     T.carNow();                                // the same for now
 *     T.fromCar(d.getTime());                    // back to UTC epoch ms (for "today at 20:00" built on a carTime)
 *
 * Node 8: no optional chaining, no object spread, no Intl.
 */

const MIN = 60000, HOUR = 3600000;

/** Zones: [id, label, standard offset in minutes east of UTC, summer time rule ('eu', 'us' or none)]. */
const ZONES = [
    ['auto', 'Авто', null, null],
    ['cet', 'Центральная Европа', 60, 'eu'],
    ['wet', 'Великобритания, Ирландия, Португалия', 0, 'eu'],
    ['eet', 'Восточная Европа', 120, 'eu'],
    ['msk', 'Москва, Турция', 180, null],
    ['gulf', 'Персидский залив, UTC+4', 240, null],
    ['india', 'Индия, UTC+5:30', 330, null],
    ['china', 'Китай, UTC+8', 480, null],
    ['japan', 'Япония, Корея', 540, null],
    ['useast', 'США, восток', -300, 'us'],
    ['uscentral', 'США, центр', -360, 'us'],
    ['usmountain', 'США, горный пояс', -420, 'us'],
    ['arizona', 'Аризона', -420, null],
    ['uspacific', 'США, Тихоокеанский пояс', -480, 'us'],
    ['system', 'Головное устройство', null, null],
];
// plain offsets, whole hours from UTC-12 to UTC+14, no summer time
for (let h = -12; h <= 14; h++) {
    const id = h === 0 ? 'utc' : 'utc' + (h > 0 ? '+' : '') + h;
    ZONES.push([id, h === 0 ? 'UTC' : 'UTC' + (h > 0 ? '+' : '') + h, h * 60, null]);
}
const BY_ID = {};
ZONES.forEach((z) => { BY_ID[z[0]] = z; });
const DEFAULT = 'auto';
const FALLBACK = 'cet';     // what Auto uses while the head unit keeps UTC (Serbia and most of the EU)

/** The setting row for the Display card (lib/ui.js DISPLAY_SETTINGS), drawn as a stepper through the list. */
const ROW = { key: 'timeZone', label: 'Часовой пояс', type: 'choice', list: true, default: DEFAULT,
    options: ZONES.map((z) => [z[0], z[1]]),
    hint: 'Авто: часы автомобиля, до получения данных — Центральная Европа.' };

/** Epoch ms of the n-th (1-based; -1 the last) Sunday of a month (0-based) at hh:00 UTC. */
function nthSunday(year, month, n, hh) {
    if (n < 0) {
        const last = new Date(Date.UTC(year, month + 1, 0));
        return Date.UTC(year, month, last.getUTCDate() - last.getUTCDay(), hh);
    }
    const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
    return Date.UTC(year, month, 1 + (7 - first) % 7 + 7 * (n - 1), hh);
}

/** Whether summer time is on at utcMs under a rule, for a zone of standard offset stdMin. */
function isSummer(rule, stdMin, utcMs) {
    const y = new Date(utcMs).getUTCFullYear();
    if (rule === 'eu') return utcMs >= nthSunday(y, 2, -1, 1) && utcMs < nthSunday(y, 9, -1, 1);
    if (rule === 'us') {
        // 02:00 local standard time in March, 02:00 local summer time (01:00 standard) in November
        const start = nthSunday(y, 2, 2, 0) + 2 * HOUR - stdMin * MIN;
        const end = nthSunday(y, 10, 1, 0) + HOUR - stdMin * MIN;
        return utcMs >= start && utcMs < end;
    }
    return false;
}

/** The head unit's own offset at utcMs, minutes east of UTC (0 on the cars seen so far). */
function systemOffset(utcMs) { return -new Date(utcMs).getTimezoneOffset(); }

/** Whether the process zone is the one the kit set from the cluster (kit/runtime/carclock.js: TZ "CAR-1" and so on). */
function kitZone() { const tz = process.env.TZ; return typeof tz === 'string' && tz.indexOf('CAR') === 0; }

/* ---------- the cluster's clock ---------- */

const QUARTER = 15 * MIN, DAY = 24 * HOUR;
const CLUSTER_UNFILLED = 15;
// { offset: minutes east of UTC, at: the UTC ms it was read at }, or null while the cluster shows no time
let clusterClock = null;

/**
 * Takes one KombiIF.statusShowTimeDate value (the time the cluster shows) at nowMs (UTC). The cluster shows the time
 * while statusDisplayClockTimeDate is odd and --:-- while it is even (no offset then); 15 means unfilled and changes
 * nothing, as the Store reads it. The offset is rounded to quarter hours, so a reading a few seconds old still gives
 * the zone (India +5:30, Nepal +5:45). With a valid date the sign comes from the date; without one the time of day
 * alone is read as UTC-10 to UTC+14 (a car west of UTC-10 is not known to exist, New Zealand summer is +13).
 * Returns whether the offset changed. Never throws: a car that sends something else leaves the setting in charge.
 */
function cluster(show, nowMs) {
    const now = nowMs == null ? Date.now() : +nowMs;
    const status = show && show.statusDisplayClockTimeDate;
    if (typeof status !== 'number' || status === CLUSTER_UNFILLED) return false;
    let offset = null;
    const h = show.displayHour, m = show.displayMinute;
    if (status % 2 === 1 && typeof h === 'number' && typeof m === 'number' && h >= 0 && h < 24 && m >= 0 && m < 60) {
        const sec = typeof show.displaySecond === 'number' && show.displaySecond < 60 ? show.displaySecond : 0;
        const y = show.displayDateYear, mo = show.displayDateMonth, d = show.displayDateDay;
        const dated = y >= 2000 && y < 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31;
        let diff;
        if (dated) diff = Date.UTC(y, mo - 1, d, h, m, sec) - now;
        else {
            diff = ((((h * 60 + m) * 60 + sec) * 1000 - now) % DAY + DAY) % DAY;
            if (diff > 14 * HOUR) diff -= DAY;
        }
        const min = Math.round(diff / QUARTER) * 15;
        offset = min >= -12 * 60 && min <= 14 * 60 ? min : null;
    }
    const before = clusterClock ? clusterClock.offset : null;
    clusterClock = offset === null ? null : { offset, at: now };
    return offset !== before;
}

/** The cluster's offset in minutes east of UTC, or null while none is known. */
function clusterOffset() { return clusterClock ? clusterClock.offset : null; }

/**
 * Subscribes to the cluster's clock (KombiIF.statusShowTimeDate, instance 1) through the kit's signals.watch. The
 * app must list "statusShowTimeDate" under de.bmw.infotainment.KombiIF in app.json "signals". Missing interface,
 * no someip (host preview) or a car that never answers: the promise still resolves and Auto keeps the setting.
 * onChange (optional) is called when the offset changes, for a redraw.
 */
function watchCluster(signals, log, onChange) {
    const warn = (m) => { try { if (log && log.warn) log.warn(m); } catch (e) { /* no log */ } };
    if (!signals || typeof signals.watch !== 'function') return Promise.resolve(null);
    const take = (v) => {
        let changed = false;
        try { changed = cluster(v, Date.now()); } catch (e) { warn('cluster clock: ' + e); }
        if (changed && onChange) { try { onChange(clusterOffset()); } catch (e) { warn('cluster clock: ' + e); } }
    };
    let p;
    try { p = Promise.resolve(signals.watch('de.bmw.infotainment.KombiIF', '1', { statusShowTimeDate: take }, log)); }
    catch (e) { p = Promise.reject(e); }
    return p.then((s) => {
        if (s && s.error) warn('cluster clock: ' + s.error);
        return s || null;
    }, (e) => { warn('cluster clock: ' + (e && e.message || e)); return null; });
}

/**
 * The car's offset from UTC at utcMs, in minutes east, for a zone id. sysOff (optional, for tests) stands in for the
 * head unit's own offset.
 *
 * Auto with the cluster's clock known: the cluster's offset. When the setting's own answer (the head unit's zone,
 * else Central Europe) gave that same offset at the moment the cluster was read, the setting's rule is kept instead,
 * so a time from before a summer time change still shows as it did then; the cluster only tells the offset of now.
 */
function offsetMinutes(id, utcMs, sysOff) {
    const sysAt = (t) => (sysOff == null ? systemOffset(t) : sysOff);
    let z = BY_ID[id] || BY_ID[DEFAULT];
    if (z[0] === 'system') return sysAt(utcMs);
    const rule = (zz, t) => zz[2] + (isSummer(zz[3], zz[2], t) ? 60 : 0);
    if (z[0] === 'auto') {
        // the head unit keeps a zone of its own: trust it; else Central Europe. The kit's own zone (kit/runtime/carclock.js,
        // TZ "CAR..."): one fixed offset from the cluster with no summer time rule, so it counts as no zone of its own here
        const own = sysOff != null || !kitZone();
        const fallback = (t) => { const s = own ? sysAt(t) : 0; return s !== 0 ? s : rule(BY_ID[FALLBACK], t); };
        if (clusterClock && fallback(clusterClock.at) !== clusterClock.offset) return clusterClock.offset;
        return fallback(utcMs);
    }
    return rule(z, utcMs);
}

let getZone = () => DEFAULT;
/** Where the zone id comes from: a function, called each time (e.g. () => settings.get('timeZone')), or an id. */
function source(f) { getZone = typeof f === 'function' ? f : () => f; }
function zone() { let z; try { z = getZone(); } catch (e) { z = null; } return BY_ID[z] ? z : DEFAULT; }

/**
 * A Date whose local getters (getHours, getMinutes, getDate, getDay, getMonth, getFullYear) give the car's wall
 * clock at utcMs. Only for showing: its getTime() is not the real moment (fromCar() turns it back).
 */
function carTime(utcMs, id) {
    const ms = utcMs == null ? Date.now() : +utcMs;
    const shift = (offsetMinutes(id || zone(), ms) - systemOffset(ms)) * MIN;
    return new Date(ms + shift);
}
function carNow(id) { return carTime(Date.now(), id); }

/** The real UTC epoch ms of a carTime()-style value (e.g. new Date(d.getFullYear(), d.getMonth(), d.getDate(), 20, 0)). */
function fromCar(shiftedMs, id) {
    const z = id || zone();
    let ms = +shiftedMs;
    for (let i = 0; i < 3; i++) ms = +shiftedMs - (offsetMinutes(z, ms) - systemOffset(ms)) * MIN;
    return ms;
}

/** "20:12" (24 h) at utcMs in the car's time. */
function hhmm(utcMs, id) {
    const d = carTime(utcMs, id), two = (n) => (n < 10 ? '0' : '') + n;
    return two(d.getHours()) + ':' + two(d.getMinutes());
}

module.exports = { ZONES, ROW, DEFAULT, FALLBACK, nthSunday, isSummer, offsetMinutes, systemOffset, source, zone,
    carTime, carNow, fromCar, hhmm, cluster, clusterOffset, watchCluster };
