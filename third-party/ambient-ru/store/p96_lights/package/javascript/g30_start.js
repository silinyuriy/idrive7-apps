// SPDX-License-Identifier: GPL-3.0-only
'use strict';
// Static Lights RU scenes on the single LIN1 layout in g30.js. One physical
// request in flight. A 6E alone proves neither RGB retention nor light output.
const G = require('./g30');
const Lin = require('./lin');
const DR = require('./door');
const { exclusive } = require('./turns');
const ID = [0xf1, 0x50], READ = Lin.BUSES[0].read, WRITE = Lin.BUSES[0].write;
const PROOF = '0F2680-LIN1-19-v1';
const STAGE_S = 14, MAX_DARK_MS = 9500, WRITE_MS = 1500, TRAY = 14;
const exact = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const fail = msg => { throw new Error(msg); };
// ReadDTCInformation echoes the subfunction, then the supported status
// bits, NOT our mask. Reads and writes by DID still require both bytes.
const DTC = [0x02, 0x0d]; // failed, pending or confirmed, physical BDC only
const ok = (u, sid, data) => u && u[0] === sid + 0x40 && u[1] === data[0] &&
    (sid === 0x19 || u[2] === data[1]);
const bytes = rgb => Array.isArray(rgb) && rgb.length === 3 &&
    rgb.every(c => Number.isInteger(c) && c >= 0 && c <= 255);
const clamp = rgb => rgb.map(c => Math.min(254, c));
const same = (v, w) => v && w && v.bright === w.bright && exact(clamp(v.rgb), clamp(w.rgb));
const status = (out, message) => {
    out.startNote = message;
    out.log.info('lights: G30 ' + message);
};

const flagCount = n => ' Статус 07 у ' + n + (n === 1 ? ' зоны.' : ' зон.');

function waitForWhite(out, scene, released) {
    status(out, 'Ждём выключения белого света. Схема включится автоматически.');
    out.emit('entryWait', scene, released);
}

// Only the actual 19 lights can participate. A user overlay, BMW-owned
// region, flash or dimmer change must never leak into a frozen plan.
function plan(out) {
    const s = out.scene;
    const entry = !!(out.autoStart && out._groupChange && out._groupChange.arrival &&
        !out._groupChange.previous && !out._startTest && G.pairIndex(s) >= 0);
    // Only the built-in red door strip may temporarily cover a saved
    // pair. Freeze its colour, never an arbitrary overlay or its phase.
    const warnings = new Set();
    if (out._overs) for (const [key, o] of out._overs) {
        if (!entry || !o.door || o.at !== DR.blink || !out._openDoors.some(k => key === 'door|' + k)) return null;
        const strips = out.lights.filter(o.test);
        if (!strips.length || strips.some(l => !G.accents.includes(l.nad))) return null;
        strips.forEach(l => warnings.add(l.nad));
    }
    if (!s || s.own || s.kind !== 'solid' || !s.g30 || out._own.size ||
        out._moving(50, entry) || out.blind ||
        out.bdc !== Lin.BDC || !G.matches(out.lights) || !s.upper || !s.lower ||
        !bytes(s.upper.rgb) || !bytes(s.lower.rgb) || exact(clamp(s.upper.rgb), clamp(s.lower.rgb))) return null;
    const all = out.lights.slice().sort((a, b) => a.nad - b.nad);
    const wants = all.map(l => out.at(l, null, null, entry));
    const level = wants[0] && wants[0].bright;
    if (!Number.isInteger(level) || level < 10 || level > 100 ||
        !wants.every((w, i) => w && w.bright === level &&
            exact(w.rgb, G.accents.includes(i + 1) ? s.upper.rgb : s.lower.rgb))) return null;
    return { all, wants, level, entry, warnings, accent: s.upper.rgb.slice(), base: s.lower.rgb.slice() };
}

// During wake a valid positive response may contain just a header,
// empty slots or a subset of the expected positions. Never use those
// partial data to write. A different layout or any fault is not empty.
function waking(data, r, all) {
    if (data === ID) return r.length < 6;
    if (data !== READ || r.length > 264) return false;
    const ls = Lin.parseStatus(0,r);
    return ls && ls.length < all.length && ls.every(l => !l.fault && all[l.nad - 1] &&
        l.loc === all[l.nad - 1].loc && !r[3 + (l.nad - 1) * 10 + 5]);
}

// Read the actual DID, never the discovery cache (which can retain a silent
// bus). The 07/00/07/00 records in the owner's captures are not all-clear.
function inventory(raw) {
    if (!raw || (raw.length !== 263 && raw.length !== 264) ||
        !Array.prototype.every.call(raw, x => Number.isInteger(x) && x >= 0 && x <= 255))
        fail('Неполный ответ блока подсветки.');
    const ls = Lin.parseStatus(0, raw);
    if (!G.matches(ls)) fail('Проверьте подключение 19 модулей G30.');
    const white = ls.filter(l => raw[3 + (l.nad - 1) * 10 + 5] !== 0);
    const faults = ls.filter(l => l.fault);
    if (faults.length) {
        const hex = n => ('0' + n.toString(16)).slice(-2).toUpperCase();
        const pair = [7,0,7,0];
        const codes = faults.map(l => {
            const i = 9 + (l.nad - 1) * 10;
            return {nad:l.nad, flags:Array.prototype.slice.call(raw,i,i+4)};
        });
        // A single short/open/temperature indication must not be hidden
        // behind a common paired status on the first module.
        const other = codes.find(c => !exact(c.flags,pair));
        const {nad,flags} = other || codes[0];
        const mixed = codes.some(c => !exact(c.flags,flags));
        const foot = nad === 19 && codes.length === 1;
        const code = flags.map(hex).join('/');
        const problem = new Error(foot ? 'Ноги пассажира №19. Флаги ' + code + '.' :
            'Зона ' + nad + ', код ' + code + '. ' + (mixed ? 'Разные флаги у ' : 'Флаги у ') + codes.length + ' из 19.');
        problem.flags = flags;
        problem.nad = nad;
        problem.level = raw[7 + (nad - 1) * 10];
        problem.details = codes.map(c => c.nad + '=' + c.flags.map(hex).join('/')).join(' ');
        // Only take more readings for an isolated passenger footwell flag.
        problem.foot07 = !white.length && foot && flags[1] === 0 && flags[3] === 0 &&
            flags.every(x => x === 0 || x === 7);
        // White plus the recurring pattern must never be treated as
        // a white-free map or as permission to displace welcome lights.
        if (white.length && !other && ls.every(l => l.bright <= 100) &&
            white.every(l => (l.nad === 13 || l.nad === 19) && raw[8 + (l.nad - 1) * 10] <= 100)) {
            problem.white = true;
            problem.message = 'Белый свет в зоне ' + white[0].nad + '.' + flagCount(codes.length);
        }
        if (!white.length && !other) {
            problem.paired = codes.map(c => c.nad);
            // An isolated indication needs additional independent evidence.
            // Neither the number nor the address establishes readiness.
            if (ls.every(l => l.bright <= 100)) {
                if (codes.length === 1) problem.single = ls;
                else problem.darkCandidate = ls;
            }
        }
        throw problem;
    }
    if (white.length) {
        const e = new Error('Дождитесь выключения белой подсветки.');
        e.white = true;
        e.entry = white.every(l => l.loc === 1 || l.loc === 3);
        // Only the two confirmed front footwell positions, no flags, no
        // reserved levels. This is NOT a clean inventory or proof of colour.
        if (e.entry && white.every(l => (l.nad === 13 || l.nad === 19) &&
            raw[8 + (l.nad - 1) * 10] <= 100) && ls.every(l => l.bright <= 100))
            e.footlights = ls;
        throw e;
    }
    return ls;
}

// BDC_G05, FS_LESEN and the interior light / LIN fault table (README).
// Reject partial records, missing pending/confirmed coverage and replies
// inconsistent with the requested mask. Never erase or reset the memory.
function checkMemory(u) {
    const invalid = 'Не удалось проверить ошибки блока BDC.';
    if (u.length < 3 || (u.length - 3) % 4 || (u[2] & 0x0c) !== 0x0c ||
        !Array.prototype.every.call(u, v => Number.isInteger(v) && v >= 0 && v <= 255)) fail(invalid);
    for (let i = 3; i < u.length; i += 4) {
        const code = (u[i] << 16) | (u[i+1] << 8) | u[i+2];
        if (!code || code === 0xffffff || !(u[i+3] & u[2] & DTC[1]) || (u[i+3] & ~u[2])) fail(invalid);
        if (code === 0x8040af || (code >= 0x8042c0 && code <= 0x8042f3) ||
            (code >= 0x8044bc && code <= 0x8044d7) || (code >= 0x8044e1 && code <= 0x8044fc) ||
            (code >= 0xd90c00 && code <= 0xd90c30) || (code >= 0xd90d37 && code <= 0xd90d39) ||
            (code >= 0xd90d63 && code <= 0xd90d68) || (code >= 0xd90d6a && code <= 0xd90d6f))
            fail('Проверьте свет салона и шину LIN. Код BDC ' + code.toString(16).toUpperCase() + '.');
    }
}

// Extra reads must not turn a change of fault into a new grace period.
// While staging, only the lone passenger footwell indication may settle.
function canSettle(e, pending, entry) {
    if (e.foot07 && (!pending || pending.foot07)) return !pending || exact(e.flags, pending.flags);
    if (!entry) return false;
    if (e.entry) return !pending || pending.entry;
    if (!e.paired) return false;
    if (!pending) return true;
    const old = pending.paired;
    return old && e.paired.length < old.length && e.paired.every(n => old.includes(n));
}

// A returned saturated channel is not the FF "keep" instruction of
// the write protocol. Accept it only where this scheme requests saturation.
// Compare the two hues, not raw PWM bytes (each LED can correct its RGB).
const scale = rgb => rgb.map(c => c / Math.max(1, ...rgb));
// Restore the 0.6.172 two-colour check. LIN returns corrected RGB per LED.
// A third, unrequested emerald reference could reject valid petrol.
function warningRed(rgb) {
    return rgb[0] > 0 && Math.max(rgb[1], rgb[2]) <= rgb[0] / 10;
}
function hue(l, p) {
    if (p.warnings && p.warnings.has(l.nad)) return warningRed(l.rgb);
    const upper = G.accents.includes(l.nad);
    const target = upper ? p.accent : p.base, other = upper ? p.base : p.accent;
    return closer(l.rgb, target, other);
}
function colourError(l) {
    return 'Не совпал цвет (' + l.rgb.join(',') + ').';
}
function closer(rgb, target, other) {
    const sample = scale(rgb);
    const distance = rgb => scale(rgb).reduce((sum,c,i) => sum + (c - sample[i]) ** 2, 0);
    return rgb.some(c => c > 0) && rgb.every((c,i) => c !== 255 || target[i] >= 254) &&
        distance(target) < distance(other);
}
// The two saved LIN maps show up to three counts of RGB variation at
// identical reported brightness. Bound that allowance further on dim
// samples. Both readings must independently match the intended palette.
// Never apply this to commands, brightness, or an unscaled reference.
function sameSample(l, a, p, scaled) {
    if (exact(l.rgb,a.rgb)) return true;
    if (!scaled || !hue(l,p) || !hue(a,p)) return false;
    return closeRgb(l,a);
}
// A single module must already be responding at a stable, positive
// level before we even consult fault memory. Never infer this from a
// previous drive, a cached scene or an unlit module.
function sameLit(a,b) {
    if (!a.bright || a.bright !== b.bright || !a.rgb.some(Boolean) || !b.rgb.some(Boolean)) return false;
    return closeRgb(a,b);
}
function closeRgb(a,b) {
    const limit = Math.min(3, Math.floor(Math.min(Math.max(...a.rgb),Math.max(...b.rgb)) / 10));
    return a.rgb.every((v,i) => Math.abs(v - b.rgb[i]) <= limit);
}
// Only for rechecking an already verified output. Small proportional
// changes to LED gain should not look like a colour selection. Never
// accept black, a channel swap or the wrong side of the two-colour test.
function sameOutput(a,b) {
    if (closeRgb(a,b)) return true;
    const m = Math.max(...a.rgb), n = Math.max(...b.rgb);
    if (Math.min(m,n) < 32 || Math.min(m,n) < 0.8 * Math.max(m,n)) return false;
    return a.rgb.every((v,i) => Math.abs(v/m - b.rgb[i]/n) <= 0.02);
}
// Only identical, paired 07/00/07/00 reports can reach this
// check. Both full maps have already passed the zero and hue checks.
function confirmDark(ls, first, reference, entry, p, mayReread) {
    let repeated = false;
    for (let i = 0; i < ls.length; i++) {
        const l = ls[i];
        const lit = reference[i].bright > 0 && reference[i].bright <= 100;
        // An old RGB can also pass the two-colour test. Discard
        // it once, only for an exact match to the lit reference.
        if (!sameSample(l,first[i],p,true)) {
            if (!mayReread || !lit || !exact(first[i].rgb,reference[i].rgb))
                fail('Зона ' + l.nad + '. Цвет меняется.');
            repeated = true;
        }
        if (!l.fault) continue;
        const known = entry && entry.paired.includes(l.nad);
        const rgb = l.rgb.some(Boolean);
        // Existing pairs need a transition from lit to dark or a
        // positive colour reading. For a new pair require both.
        const ready = known && !entry.single ? lit || rgb : lit && rgb;
        if (!ready)
            fail('Зона ' + l.nad + '. Блок не подтвердил подготовку цвета.');
    }
    return !repeated;
}
// A disagreement at one address must not make all other dimmed zones
// fail against the slider level. Keep the actual offending NAD and phase.
function discrepancy(ls, p, levels, reference) {
    for (const l of ls) {
        const i = l.nad - 1, expected = levels ? levels[i] : p.level;
        const tag = 'Зона ' + l.nad + '. ';
        if (l.bright !== expected) return tag + 'Яркость ' + l.bright + ' вместо ' + expected + '.';
        if (!hue(l,p)) return tag + colourError(l);
        if (reference && !sameSample(l, reference[i], p, levels)) return tag + 'Изменился цвет.';
    }
    return null;
}
function unstable(ls, previous, p) {
    for (const l of ls) {
        const a = previous[l.nad - 1], tag = 'Зона ' + l.nad + '. ';
        if (!l.bright || l.bright > p.level) return tag + 'Яркость ' + l.bright + ' вне диапазона.';
        if (l.bright !== a.bright) return tag + 'Яркость меняется с ' + a.bright + ' до ' + l.bright + '.';
        if (!hue(l,p)) return tag + colourError(l);
        if (!sameSample(l,a,p,true)) return tag + 'Цвет меняется.';
    }
    return null;
}

// Some cars report a lower, zone-specific level for a common setting.
// Never infer a curve. A scaled profile requires two stable samples
// and a final 19-zone comparison at the same setting.
function calibration(x) {
    return x && x.model === PROOF && Number.isInteger(x.level) && x.level >= 10 && x.level <= 100 &&
        Array.isArray(x.levels) && x.levels.length === 19 &&
        x.levels.every(n => Number.isInteger(n) && n > 0 && n <= x.level) ? x : null;
}
function saved(out, yes, profile) {
    const sample = yes ? calibration(profile) : null;
    out.startCalibration = sample;
    out.startVerified = yes;
    // A storage error after a successful readback must not re-light
    // the car one zone at a time. Next boot can measure from scratch.
    if (out.saveStart) {
        try { out.saveStart(yes ? sample || PROOF : null); }
        catch (e) { out.log.warn('lights: не удалось сохранить результат проверки G30'); }
    }
}
// A rejected selection must not become the next regular frame, even on
// a late refresh. Once staging began the previous LEDs are no longer known.
function discard(out) {
    const group = out._groupChange;
    if (!group) return;
    out._groupChange = null;
    if (out.scene !== group.scene) return;
    out.scene = group.touched ? null : group.previous;
    out.t0 = group.t0;
    out._frame = null;
    out._checks = out._checkAt = 0;
    out._sentNow.clear();
    if (group.touched) {
        out._last.clear();
        out._groupSample = null;
    }
    if (out.lights.length) out.state = out.scene ? 'ours' : 'car';
}
function cancel(out) {
    discard(out);
    out._upperStart = false;
    out._startId++;
    out._startTest = false;
    out._startPending = false;
}
function request(out) {
    if (out._starting || out._startTest) {
        cancel(out);
        status(out, 'Общий старт отменён.');
    } else if (out.startVerified && !out.autoStart) {
        saved(out, false);
        cancel(out);
        status(out, 'Общий старт выключен.');
    } else if (!plan(out)) status(out, 'Сначала выберите схему G30 без эффектов и отдельных зон.');
    else {
        const denied = out.startGate ? out.startGate() : 'Нет данных автомобиля.';
        if (denied) { status(out, denied); return; }
        out._upperStart = false;
        out._startTest = true;
        out._startRequested = out.now();
        status(out, 'Проверка начнётся после применения схемы.');
        out._kick();
    }
}

// Called only by Lights._run. An explicit test compares *reported* RGB at
// the same brightness, so a module's own colour correction is accounted for.
// Only the parked, explicitly requested test uses a contrasting tray colour.
async function attempt(out, hold) {
    if (!out._startTest && !out._startPending) return false;
    const test = out._startTest, p = plan(out), group = out._groupChange;
    if (!p || !out.startGate || out._cmds.length || out._release.length) {
        cancel(out);
        if (group) status(out, 'Общий старт недоступен. Проверьте подключение 19 зон.');
        if (test) status(out, 'Проверка отменена. Выберите схему G30.');
        return false;
    }
    const current = p.all.map(l => out._last.get(l));
    const complete = current.every((v, i) => same(v, p.wants[i]) && out.now() - v.at < v.hold * 1000);
    // Only the legacy manual test needs a live reference. A normal
    // repeat of a confirmed automatic scene is checked without a blackout.
    if (test) {
        const elapsed = out.now() - out._startRequested;
        const reason = out.startGate();
        if (reason || elapsed < 0 || elapsed > 15000) {
            cancel(out);
            status(out, reason || 'Не удалось подготовить схему за 15 секунд.');
            return false;
        }
        if (!complete) return false;
    }
    const changed = current.some((v, i) => !v || !exact(clamp(v.rgb), clamp(p.wants[i].rgb)));
    out._startTest = out._startPending = false;
    // Eligibility is evaluated on every selection, independently of a
    // stored measurement. A missing measurement is never itself a proof.
    const now = out.now();
    const expired = current.every(v => !v || (v.at !== -Infinity && now - v.at >= v.hold * 1000));
    const differentLevel = out.startCalibration && out.startCalibration.level !== p.level;
    // BMW can reclaim the LEDs on ignition without stopping the app.
    // Our last accepted writes are not evidence of the current output.
    const last = out._groupSample;
    const heldSample = last && last.level === p.level && exact(last.base,p.base) &&
        exact(last.accent,p.accent) ? last.zones : null;
    const autoCheck = !!(group && group.previous === out.scene && heldSample && !test && out.autoStart);
    const recheck = !test && out.autoStart && (complete || autoCheck);
    if (!test && !group && !(out.autoStart ? changed || expired || recheck : out.startVerified && changed)) return false;
    if (!test && !out.autoStart && differentLevel) {
        status(out, 'Общий старт проверен при яркости ' + out.startCalibration.level + ' %.');
        return false;
    }
    const denied = out.startGate();
    if (denied) {
        discard(out);
        status(out, denied);
        if (group && !test) out.emit('startWait', group.scene, 'gate');
        return false;
    }
    const learn = !test && out.autoStart && (!out.startVerified || differentLevel);
    const token = out._startId, scene = out.scene, start = out.now();
    let intact = false, verified = null, zeroOnly = null, pairedLive = null;
    let maintaining = false, checkingLive = false, touched = false, trayOnly = true, darkAt = null, revealed = false;
    let profile = test || learn ? null : out.startCalibration, phase = 'Блок';
    // A queued read can lose its entire slot to another client. Return it
    // to the normal scheduler only before any write or live safety check.
    const expiredCheck = () => {
        const error = new Error(phase + '. Истекло время проверки.');
        if (group && out.autoStart && !test && !touched && !checkingLive && phase === 'Блок')
            error.wait = 'probe';
        throw error;
    };
    const valid = () => {
        if (out._stopped || out.held || out._startId !== token || out.scene !== scene ||
            out._release.length || out._cmds.length || out._moving(50, p.entry) || out._own.size ||
            (!p.entry && out._overs && out._overs.size) || out.lights.length !== 19 || out.bdc !== Lin.BDC ||
            out.blind || !G.matches(out.lights) || p.all.some((l, i) => !out.lights.includes(l) ||
                l.nad !== i + 1 || !same(out.at(l, null, null, p.entry), p.wants[i]))) fail('Общий старт прерван.');
        const reason = out.startGate();
        if (reason) throw Object.assign(new Error(reason), {wait:'gate'});
        const t = out.now();
        if (t < start || t - start > 45000 || (darkAt !== null && !revealed && t - darkAt > MAX_DARK_MS))
            expiredCheck();
    };
    out._starting = true;
    try {
        await exclusive(out.diag, async physical => {
            // Yield to a newly opened door or cancellation during settling,
            // without sending a poll or allowing an unrelated write through.
            const pause = async ms => {
                for (let left = ms; left > 0; left -= 75) {
                    await out.sleep(Math.min(left,75));
                    valid();
                }
            };
            let checkedMissing = false;
            const staged = new Map();
            const exchange = async (sid, data, settling) => {
                const write = sid === 0x2e;
                // A cached layout still needs a fresh inventory. The first
                // successful read can be empty before all modules wake up.
                // Never replay an ambiguous write or stretch a dark interval.
                const probe = !write && !touched && !settling;
                const wakingUp = probe && out.autoStart && !test;
                // Let a waiting door signal use the link between busy probes.
                const waits = p.warnings.size && wakingUp ? [] : wakingUp ? [500,1000,2000] : [500];
                for (let pass = 0; ; pass++) {
                    valid();
                    // Preserve a full write window for the shared reveal.
                    // Deduct only time actually spent on previous reads.
                    const until = darkAt !== null && !revealed ? darkAt + MAX_DARK_MS : Infinity;
                    const budget = Math.min(start + 45000, until - (write ? 0 : WRITE_MS)) - out.now();
                    if (budget < 100) expiredCheck();
                    const quickCheck = sid === 0x19 || (settling && touched);
                    const timeout = Math.min(budget, write ? WRITE_MS : quickCheck ? 1800 :
                        wakingUp ? 3500 : probe ? 12000 : 6000);
                    let r, refused = false, pending = false, threw = false;
                    try {
                        r = await physical(Lin.BDC, sid, data, timeout,
                            u => ok(u, sid, data) || (u[0] === 0x7f && u[1] === sid),
                            { urgent:true, maxRetries:0, pendingTimeoutMs:timeout, callTimeoutMs:timeout,
                                hardTimeoutMs:timeout, onPending:() => { pending = true; } });
                    } catch (e) {
                        threw = true;
                        refused = /^transport refused: (?:APP_REQUEST_TEMPORARILY_NOT_ACCEPTED|BUSY)$/.test(e && e.message);
                        out.log.warn('lights: G30 ' + phase + ' ' + String(e && e.message || e).slice(0,100));
                        r = null;
                    }
                    valid();
                    const positive = ok(r, sid, data);
                    const preflight = !touched && sid === 0x22 && group && out.autoStart && !test;
                    const incomplete = positive && (wakingUp || preflight) && waking(data, r, p.all);
                    const nrc = r && r[0] === 0x7f && r[1] === sid && r[2];
                    // Only a transport refusal *before acceptance* is safe to
                    // retry. A missing echo, a pending reply and an ECU error
                    // never cause a second submission. Recheck ownership in pause.
                    const staging = write && group && out.autoStart && !test && darkAt !== null &&
                        !revealed && data[3] === 1 && data[4] === 0;
                    if (staging && refused && !pending && pass < 2 && budget > 2 * WRITE_MS + 500) {
                        status(out, 'Канал занят. Ждём освобождения…');
                        await pause(120 * (pass + 1));
                        continue;
                    }
                    if (probe && pass < waits.length && (!r || incomplete || nrc === 0x21 || nrc === 0x78) &&
                        out.now() - start + waits[pass] < 30000) {
                        status(out, phase + '. Повторное чтение…');
                        await pause(waits[pass]);
                        continue;
                    }
                    // A temporarily unavailable fault memory is not proof of
                    // a LIN fault. Only a read-only maintenance pass may wait.
                    if (sid === 0x19 && checkingLive && !touched && (!r || nrc === 0x21 || nrc === 0x78))
                        throw Object.assign(new Error(phase + '. Нет ответа BDC.'), {memoryBusy:true});
                    // Only read-only wake probes may restart outside the bus
                    // turn. Never enqueue on a write or a failed DTC check.
                    if (preflight && (!r || incomplete || nrc === 0x21 || nrc === 0x78))
                        throw Object.assign(new Error(phase + '. Блок BDC не готов.'), {wait:'probe'});
                    if (positive) {
                        if (write) { out.writes++; out._times.push(out.now()); }
                        return r;
                    }
                    // The BDC can apply an addressed dark colour and lose
                    // its echo. Prove the complete intermediate state twice.
                    // Never infer success from darkness, a cached colour, a
                    // broadcast or a later zone. Do not extend either deadline.
                    if (staging && data[2] && !r && !threw && !pending && !checkedMissing &&
                        !zeroOnly && !early && staged.has(0) && !staged.has(data[2]) &&
                        G.accents.includes(data[2]) && !exact(data.slice(5,8),staged.get(0)) &&
                        Math.min(until, start + 45000) - out.now() >= 4500) {
                        checkedMissing = true;
                        status(out, 'Зона ' + data[2] + '. Сверяем цвета всех 19 зон…');
                        const expected = l => l.nad === data[2] ? data.slice(5,8) :
                            staged.get(l.nad) || staged.get(0);
                        for (let sample = 0; sample < 2; sample++) {
                            await pause(100);
                            const zones = inventory(await exchange(0x22, READ, true));
                            const wrong = zones.find(l => l.bright !== 0 || !l.rgb.some(Boolean) ||
                                !exact(l.rgb,expected(l)));
                            if (wrong) fail('Подготовка. Не подтверждена зона ' + wrong.nad + '.');
                        }
                        out.log.info('lights: G30 зона ' + data[2] + ' подтверждена двумя чтениями без повтора записи.');
                        out.writes++; out._times.push(out.now());
                        return;
                    }
                    const label = write ? (data[2] ? 'Запись в зону ' + data[2] : 'Общая запись') : phase;
                    fail(label + (nrc ? '. Отказ BDC ' + nrc.toString(16).toUpperCase() + '.' :
                        r ? '. Неверный ответ BDC.' : '. Нет ответа BDC.'));
                }
            };
            const memory = async () => {
                const prior = phase;
                phase = 'Проверка ошибок BDC';
                status(out, 'Проверяем ошибки блока BDC…');
                checkMemory(await exchange(0x19, DTC, true));
                out._memoryPending = false;
                phase = prior;
            };
            // Require two complete clean maps after a transient indication.
            // Persistent paired reports take a separate verification path.
            // No read or retry resets the overall deadline.
            let extra = 0, early = false;
            const read = async mode => {
                let pending = null, clean = false, anchor = null;
                for (;;) {
                    let allowEarly = false;
                    try {
                        const raw = await exchange(0x22, READ, mode === 'confirm' || !!pending);
                        if (mode === 'entry' && !pending && !touched && !recheck && !test && out.autoStart &&
                            group && !group.previous && !group.afterWhite && !group.recovered &&
                            typeof group.quickEntry === 'function') allowEarly = group.quickEntry();
                        const ls = inventory(raw);
                        // Once cleared, any new flag must stand on its own.
                        if (revealed) pairedLive = null;
                        if (!pending || clean) return ls;
                        clean = true;
                    } catch (e) {
                        if (e.flags) {
                            out.log.info('lights: G30 ' + phase + ' NAD ' + e.nad + ', ' +
                                e.level + ' %, ' + (out.now() - start) + ' ms, ' + e.details);
                            e.message = phase + '. ' + e.message;
                        }
                        // A verified set can only shrink. Never let a
                        // new or returning address join the live set.
                        if (revealed && pairedLive && (e.darkCandidate || e.single)) {
                            if (e.paired.every(n => pairedLive.includes(n))) {
                                pairedLive = e.paired;
                                return e.darkCandidate || e.single;
                            }
                            fail('После старта изменился список зон со статусом 07.');
                        }
                        // A single paired report can outlast the first wake
                        // read. Allow it to clear, or require THREE consecutive
                        // lit samples at this address plus a clean BDC check
                        // before the first dark command. Never count a gap.
                        const solo = group && !test && out.autoStart && !touched && e.single;
                        const repeat = solo && mode === 'entry' && pending && pending.single &&
                            e.nad === pending.nad && !clean;
                        if (repeat && sameLit(e.single[e.nad-1], pending.single[e.nad-1])) {
                            if (anchor && sameLit(e.single[e.nad-1], anchor[e.nad-1])) {
                                zeroOnly = e;
                                zeroOnly.first = anchor;
                                return e.single;
                            }
                            anchor = pending.single;
                        } else anchor = null;
                        if (solo && (mode === 'confirm' || (clean && pending.single && pending.nad === e.nad)))
                            e.wait = 'map';
                        // Compare addresses within this attempt, never to a
                        // fixed list from an earlier vehicle capture. Both
                        // samples must pass the full four-byte check.
                        if (mode === 'entry' && out.autoStart && !test && !touched && !clean &&
                            e.darkCandidate && pending && pending.darkCandidate && exact(e.paired, pending.paired)) {
                            zeroOnly = e;
                            zeroOnly.first = pending.darkCandidate;
                            return e.darkCandidate;
                        }
                        // An RGB override can displace courtesy white. On a
                        // fresh unlock start the SAME zero-level group plan,
                        // never a guessed command for the separate white LED.
                        if (allowEarly && e.footlights) {
                            early = true;
                            return e.footlights;
                        }
                        // A deferred retry waits outside the shared transport.
                        if (group && (group.afterWhite || p.warnings.size) && !touched && e.white) {
                            // A short final look after an acknowledged handback
                            // can catch the end of the fade without a new ID
                            // request. Still require the second full map below.
                            if (mode !== 'entry' || !group.recovered || !e.footlights || extra) throw e;
                            extra++;
                            await pause(150);
                            return read('confirm');
                        }
                        if (mode === 'confirm' || (solo && clean) ||
                            (!repeat && !canSettle(e, pending, mode === 'entry' && !touched))) throw e;
                        pending = e;
                        clean = false;
                    }
                    // Bound the extra reads across the entire attempt. Once
                    // staging has begun there is room for a single recovery.
                    const limit = touched ? 2 : 4;
                    if (extra + (clean ? 1 : 2) > limit) {
                        if (!touched && pending.single) pending.wait = 'map';
                        throw pending;
                    }
                    const wait = clean ? 350 : touched ? 300 : [650,1250,1800][extra];
                    if (darkAt !== null && !revealed &&
                        out.now() - darkAt + wait + (clean ? 2100 : 4250) > MAX_DARK_MS) throw pending;
                    extra++;
                    status(out, clean ? 'Подтверждаем состояние всех зон…' :
                        pending.entry ? 'Ждём выключения белого света у ног…' :
                        pending.foot07 ? '№19. Повторно проверяем подсветку ног пассажира…' :
                        'Повторная проверка модулей с кодом 07…');
                    await pause(wait);
                }
            };
            const put = async data => {
                valid();
                touched = true;
                if (group) group.touched = true;
                trayOnly = trayOnly && data[2] === TRAY && darkAt === null;
                await exchange(0x2e, data);
                if (darkAt !== null && !revealed && data[3] === 1 && !data[4])
                    staged.set(data[2], data.slice(5,8));
            };
            // FF is deliberately confined to the two brightness-only steps.
            // Every RGB value elsewhere still goes through Lin's FE ceiling.
            const brightness = nad => WRITE.concat([nad, 1, p.level, 255, 255, 255, nad || test ? STAGE_S : hold]);
            status(out, 'Проверка блока и 19 модулей…');
            const id = await exchange(0x22, ID);
            if (id.length < 6 || id[3] !== 15 || id[4] !== 38 || id[5] !== 128) fail('Для этого блока общий старт недоступен.');
            phase = 'Карта зон';
            let reference = await read('entry');
            if (group && group.afterWhite && !zeroOnly) {
                // Get two white-free inventories in this attempt. The paired
                // path already checked two matching white-free maps and
                // still requires two dark readings before revealing.
                await pause(350);
                reference = await read('confirm');
            }
            const solitary = !!(zeroOnly && zeroOnly.single);
            const issueAt = ls => discrepancy(ls,p,profile && profile.levels,heldSample);
            // The process may restart with a live override and no local
            // cache. Require two actual maps at the exact requested RGB
            // (including the FE ceiling), the known levels and clean DTCs.
            const retained = ls => ls.every((l,i) => l.bright === (profile ? profile.levels[i] : p.level) &&
                exact(clamp(l.rgb),clamp(p.wants[i].rgb)));
            if (p.entry && !early && !learn && !group.recovered && retained(reference)) {
                if (!zeroOnly) await pause(350);
                const other = zeroOnly ? zeroOnly.first : await read('confirm');
                if (!retained(other))
                    throw Object.assign(new Error('Уточняем сохранённые цвета.'), {wait:'map'});
                checkingLive = true;
                try { await memory(); }
                catch (e) {
                    if (e.memoryBusy) e.wait = 'probe';
                    throw e;
                } finally { checkingLive = false; }
                const at = out.now();
                await exchange(0x2e, brightness(0));
                out._groupSample = {base:p.base,accent:p.accent,level:p.level,zones:reference,
                    paired:zeroOnly && zeroOnly.paired};
                p.all.forEach((l,i) => out._last.set(l, Object.assign({}, p.wants[i], {at, hold})));
                intact = true;
                return;
            }
            // Compare the actual 19 readings with the last verified scene,
            // not the cached command timestamps or the old 07 address list.
            // A warning strip rejoins the accent after close. Its last red
            // measurement cannot serve as the reference for that colour.
            const expected = (l,i) => {
                if (!l.bright || l.bright > 100 || !hue(l,p)) return false;
                if (!last.warnings || !last.warnings.has(l.nad)) return sameOutput(l,heldSample[i]);
                // A red warning may be closer to amber than blue. Do not
                // learn it as the new reference for the closed door.
                return warningRed(l.rgb) === warningRed(p.accent);
            };
            const sameColours = ls => autoCheck && ls.every(expected);
            let prior = zeroOnly && zeroOnly.first;
            if (autoCheck && !prior && (!complete || issueAt(reference) || (last.warnings && last.warnings.size))) {
                prior = reference;
                await pause(350);
                try { reference = await read('confirm'); }
                catch (e) {
                    // New flags between samples require a fresh inventory,
                    // never a repair based on the earlier clean reading.
                    if (e.darkCandidate) e.wait = 'map';
                    throw e;
                }
            }
            const stable = prior && sameColours(prior) && sameColours(reference) &&
                reference.every((l,i) => sameOutput(l,prior[i]));
            const matches = !issueAt(reference) && (!prior || !issueAt(prior)) &&
                (!autoCheck || !last.warnings || !last.warnings.size || stable);
            maintaining = !!(autoCheck && (matches || stable));
            // A missing DTC reply must be resolved even if 07 vanishes or
            // the next request is for a different colour.
            const checkFirst = solitary || out._memoryPending;
            if (checkFirst) {
                // With no earlier override there's nothing to release if
                // the car has an active DTC. Keep that cold path read-only.
                checkingLive = !!(group && group.previous);
                await memory();
                checkingLive = false;
            }
            if (recheck) {
                // A flag by itself is never permission to send a command.
                // Require a clean fault memory on an intact paired map,
                // or before renewing a stale cache from fresh measurements.
                const pairedMatch = !zeroOnly || (heldSample && last.paired && exact(zeroOnly.paired,last.paired));
                if (maintaining || (complete && matches && pairedMatch)) {
                    const adjust = stable && reference.some((l,i) => Math.abs(l.bright-heldSample[i].bright) > 1);
                    if (!checkFirst && (zeroOnly || !complete || adjust)) {
                        checkingLive = true;
                        await memory();
                        checkingLive = false;
                    }
                    intact = true;
                    if (!autoCheck) return;
                    if (last.warnings && last.warnings.size && stable) {
                        for (const n of last.warnings) heldSample[n-1] = reference[n-1];
                        last.warnings.clear();
                    }
                    const at = out.now();
                    const oldest = complete ? Math.max(...current.map(v => at - v.at)) : Infinity;
                    const renew = group.renewOnStop && group.renewOnStop(oldest) && oldest >= 5000;
                    // If only brightness changed, keep all RGB bytes. Do
                    // not cycle a lit cabin to zero to correct the level.
                    if (!adjust) last.levelSent = null;
                    const recent = last.levelSent != null && at >= last.levelSent && at - last.levelSent < 26000;
                    if (complete && !renew && (!adjust || recent)) return;
                    if (adjust) last.levelSent = at;
                    await exchange(0x2e, brightness(0));
                    p.all.forEach((l,i) => out._last.set(l, Object.assign({}, p.wants[i], {at, hold})));
                    return;
                }
                if (!zeroOnly && !prior && issueAt(reference)) {
                    await pause(350);
                    reference = await read('confirm');
                    if (!issueAt(reference)) { intact = true; return; }
                }
                if (autoCheck && prior && (sameColours(reference) || sameColours(prior))) {
                    // A single inconsistent reading cannot justify a blackout.
                    throw Object.assign(new Error('Проверяем изменение подсветки.'), {wait:'map'});
                }
                // On an already verified scene a door strip can outlive
                // its warning (e.g. the BDC was busy during both returns).
                // Never re-stage the cabin for that isolated discrepancy.
                if (autoCheck && prior) {
                    const strips = new Set();
                    for (const key of Object.keys(DR.DOORS))
                        for (const l of DR.lightsOf(p.all,key,true)) strips.add(l.nad);
                    const missing = ls => ls.filter((l,i) => !expected(l,i)).map(l => l.nad);
                    const lag = missing(reference);
                    const settling = () => Object.assign(new Error('Уточняем состояние зон.'), {wait:'map'});
                    if (!lag.length || !exact(lag,missing(prior))) throw settling();
                    if (lag.every(n => strips.has(n))) {
                        if (reference.some(l => l.bright > 100)) throw settling();
                        maintaining = true;
                        if (!checkFirst) {
                            checkingLive = true;
                            await memory();
                            checkingLive = false;
                        }
                        // A late return, reopening, cancellation or parked
                        // lock must win over this repair. Recheck all 19.
                        // Only the same repeated 07/00/07/00 reports that
                        // passed entry and DTC checks can persist. A clean
                        // sample retires them. Never accept new addresses.
                        let paired = zeroOnly && zeroOnly.paired;
                        const doorMap = async () => {
                            try {
                                const ls = await read('confirm');
                                paired = null;
                                return ls;
                            } catch (e) {
                                if (paired && e.darkCandidate && exact(paired,e.paired))
                                    return e.darkCandidate;
                                if (paired && paired.length === 1 && e.single && exact(paired,e.paired) &&
                                    sameLit(e.single[e.nad-1],reference[e.nad-1])) return e.single;
                                throw e;
                            }
                        };
                        await pause(450);
                        const fresh = await doorMap();
                        if (!exact(lag,missing(fresh)) ||
                            !fresh.every((l,i) => l.bright === reference[i].bright && sameOutput(l,reference[i])))
                            throw settling();
                        for (const n of lag) {
                            const at = out.now(), want = p.wants[n-1];
                            await exchange(0x2e, Lin.writeFrame(0,n,want.rgb,p.level,hold));
                            out._last.set(p.all[n-1], Object.assign({},want,{at,hold}));
                            out._frame = null;
                        }
                        await pause(350);
                        const restored = await doorMap();
                        if (!sameColours(restored) || lag.some(n => restored[n-1].bright > p.level))
                            fail('Цвет двери после возврата не подтверждён.');
                        for (const n of lag) {
                            heldSample[n-1] = restored[n-1];
                            if (last.warnings) last.warnings.delete(n);
                        }
                        last.paired = paired;
                        intact = true;
                        return;
                    }
                }
                out.log.info('lights: G30 повторная подготовка. ' + (issueAt(reference) || 'Смена схемы.'));
                if (group) group.previous = null;
                out._last.clear();
            }
            if (test) {
                // A stale acknowledgment or factory fade can leave one or
                // more LEDs behind. Directly restore only those LEDs once,
                // using their final colour, and take a fresh measurement.
                const lag = reference.filter(l => !l.bright || l.bright > p.level || !hue(l,p));
                if (lag.length || reference.some(l => l.bright !== p.level)) {
                    // The G30 scales each light differently (e.g. 21 for
                    // a request of 70). Do not re-write 14 correct lamps
                    // before measuring a second time.
                    status(out, lag.length ? 'Проверяем цвет и яркость ещё раз. Зон — ' + lag.length + '.' :
                        'Сверяем яркость всех 19 зон…');
                    phase = 'Повторный замер';
                    for (const l of lag) await put(Lin.writeFrame(0,l.nad,p.wants[l.nad-1].rgb,p.level,hold));
                    await pause(500);
                    let previous = reference;
                    reference = await read();
                    // A first reading can still reflect entry lighting. If
                    // a level is scaled, require two matching brightness maps
                    // and consistent colours. Allow one extra read after the direct refresh.
                    // Never guess a fixed factor such as 21/70 for the car.
                    if (reference.some(l => l.bright !== p.level)) {
                        const issue = unstable(reference, previous, p);
                        if (issue) {
                            out.log.info('lights: G30 до старта. ' + issue);
                            status(out, 'Ждём стабильной яркости всех 19 зон…');
                            previous = reference;
                            await pause(650);
                            reference = await read();
                            const retry = unstable(reference, previous, p);
                            if (retry) fail('До старта. ' + retry);
                        }
                        profile = {model:PROOF,level:p.level,levels:reference.map(l=>l.bright)};
                        out.log.info('lights: G30 при ' + p.level + ' получено ' + profile.levels.join(','));
                    }
                }
                const direct = discrepancy(reference,p,profile && profile.levels);
                if (direct) fail('До старта. ' + direct);
                // Scaling the same hue (e.g. blue FE -> 7F) can produce
                // identical normalised RGB. Use a contrasting primary on
                // the tray alone, then check against the initial sample,
                // including the LED correction.
                phase = 'Консоль';
                status(out, 'Проверка сохранения цвета на консоли…');
                const a = reference[TRAY - 1];
                const probeRgb = a.rgb[1] > a.rgb[2] ? [0,0,254] : [0,254,0];
                const changedHue = b => !exact(b.rgb,a.rgb) && closer(b.rgb,probeRgb,a.rgb) &&
                    Math.max(...b.rgb) === b.rgb[probeRgb.indexOf(254)];
                await put(Lin.writeFrame(0, TRAY, probeRgb, p.level, STAGE_S));
                let b = (await read())[TRAY - 1];
                if (b.bright !== a.bright || !changedHue(b)) {
                    // A read immediately after 6E can still be the prior
                    // frame. One more fresh read. Never retry the write.
                    status(out, 'Консоль №14. Повторный замер…');
                    await pause(450);
                    b = (await read())[TRAY - 1];
                }
                out.log.info('lights: G30 №14 ' + [a.bright,...a.rgb].join() + ' -> ' +
                    probeRgb.join() + ' => ' + [b.bright,...b.rgb].join());
                if (b.bright !== a.bright) fail('Консоль №14. Яркость ' + b.bright + ' вместо ' + a.bright + '.');
                if (exact(b.rgb, a.rgb)) fail('Консоль №14. RGB не изменился (' + b.rgb.join() + ').');
                if (!changedHue(b)) fail('Консоль №14. Другой цвет (' + b.rgb.join() + ').');
                await put(Lin.writeFrame(0, TRAY, p.base, 0, STAGE_S));
                let off = (await read())[TRAY - 1];
                if (off.bright === b.bright && exact(off.rgb,b.rgb)) {
                    await pause(450);
                    off = (await read())[TRAY - 1];
                }
                if (off.bright !== 0) fail('Модуль консоли остался включён.');
                await put(brightness(TRAY));
                let after = (await read())[TRAY - 1];
                if (!after.bright) {
                    await pause(450);
                    after = (await read())[TRAY - 1];
                }
                if (after.bright !== a.bright || !sameSample(after,a,p,profile)) fail('Модуль консоли не сохранил цвет.');
            }
            // Leave room for the whole dark stage and a live verification.
            if (!touched && group && !test && out.autoStart && out.now() - start > 45000 - MAX_DARK_MS - 6000)
                throw Object.assign(new Error('Повторим проверку блока до включения.'), {wait:'probe'});
            phase = 'Подготовка зон';
            status(out, 'Подготовка цветов при нулевой яркости…');
            darkAt = out.now();
            await put(Lin.writeFrame(0, 0, p.base, 0, STAGE_S));
            for (const nad of G.accents) {
                const rgb = p.warnings.has(nad) ? DR.blink(0,true).rgb : p.accent;
                await put(Lin.writeFrame(0, nad, rgb, 0, STAGE_S));
            }
            // The broadcast already staged every lower strip. Repeating
            // it per flagged address burns the common dark window on G30.
            if (zeroOnly) await pause(200);
            const black = l => l.rgb.every(c => c === 0);
            const partial = ls => ls.some(black) && !ls.every(black);
            const checkDark = ls => {
                const glowing = ls.find(l => l.bright !== 0);
                if (glowing) fail('Зона ' + glowing.nad + '. Яркость ' + glowing.bright + ' вместо 0.');
                // Some modules report actual output (black) when off.
                // A reported non-black hue must independently match.
                const wrong = ls.find(l => !black(l) && !hue(l,p));
                if (wrong) fail('Подготовка. Зона ' + wrong.nad + '. ' + colourError(wrong));
            };
            // Keep the 4-byte status separate from the RGB and level
            // evidence. A paired report is NEVER a clean inventory.
            const darkRead = async mode => {
                try { return {zones:await read(mode), ids:[]}; }
                catch (e) {
                    if (!out.autoStart || test) throw e;
                    if (solitary && e.single && zeroOnly.nad === e.nad)
                        return {zones:e.single, ids:e.paired};
                    if (!e.darkCandidate) throw e;
                    return {zones:e.darkCandidate, ids:e.paired};
                }
            };
            let sample;
            try { sample = await darkRead(zeroOnly || early ? 'confirm' : null); }
            catch (e) {
                // A lone residual during a multi-zone start did not have
                // the independent pre-check. It must clear before reveal.
                const last = zeroOnly && !solitary && e.single && zeroOnly.paired.includes(e.nad);
                if (!last && !(early && e.footlights)) throw e;
                await pause(last ? 300 : 150);
                sample = last ? {zones:await read('confirm'), ids:[]} : await darkRead('confirm');
            }
            // The first reply can still show the preceding frame on
            // some addresses. With flags, only retry an exact old value
            // from a lit reference. Never count that read as confirmation.
            const staleDark = sample.zones.some(l => l.bright || !black(l) && !hue(l,p));
            const confirmTwice = early || !!zeroOnly || sample.ids.length > 0;
            const cached = staleDark && sample.zones.every((l,i) => {
                if (!l.bright && (black(l) || hue(l,p))) return true;
                const prev = reference[i];
                if (!confirmTwice && !l.bright) return true;
                return prev.bright > 0 && prev.bright <= 100 && (!l.bright || l.bright === prev.bright) &&
                    exact(l.rgb,prev.rgb);
            });
            if (cached && out.now() - darkAt + 4000 < MAX_DARK_MS) {
                status(out, 'Сверяем готовность всех 19 зон…');
                await pause(early ? 150 : 350);
                sample = await darkRead('confirm');
            }
            checkDark(sample.zones);
            if (confirmTwice || sample.ids.length || (out.autoStart && !test && partial(sample.zones))) {
                // A zero-output transition can change the set of paired
                // indications. Compare consecutive samples at the SAME
                // output level. Take at most one extra reading to settle.
                for (let pass = 0; ; pass++) {
                    const previous = sample;
                    await pause(previous.ids.length ? 300 : early ? 100 : 350);
                    sample = await darkRead('confirm');
                    checkDark(sample.zones);
                    if (exact(sample.ids,previous.ids)) {
                        if (sample.ids.length) {
                            if (!confirmDark(sample.zones, previous.zones, reference, zeroOnly, p, !pass)) continue;
                            pairedLive = sample.ids;
                        }
                        if (solitary || pairedLive) await memory();
                        break;
                    }
                    // If the first clean reply was stale, the only set
                    // allowed to reappear is the one confirmed at entry.
                    const prior = previous.ids.length ? previous.ids : zeroOnly && zeroOnly.paired;
                    if (pass || !prior || !sample.ids.every(n => prior.includes(n)))
                        fail('При подготовке изменился список зон со статусом 07.');
                }
            }
            const dark = sample.zones;
            if ((!out.autoStart || test) && partial(dark))
                fail('Подготовка. Не все модули сообщили цвет.');
            // The one and only visible group command. Only the initial
            // test uses a short hold here. Never shorten a verified scene.
            await put(brightness(0));
            revealed = true;
            phase = 'После старта';
            const check = ls => discrepancy(ls,p,profile && profile.levels,test && reference);
            const pairedStage = solitary || !!pairedLive;
            const first = await read();
            verified = first;
            let mismatch = check(first);
            // A cached hue from the previous scene can survive for one read.
            // Re-read once without another write or learning from a stale frame.
            const previousFrame = first.every((l,i) => !l.bright && exact(l.rgb, dark[i].rgb)) ||
                (out.autoStart && !test && first.some(l => !hue(l,p)) && first.every(l => l.bright > 0 && l.bright <= p.level));
            if (mismatch && (previousFrame || first.every((l,i) => l.bright <= p.level && hue(l,p) &&
                (!test || sameSample(l,reference[i],p,profile))))) {
                // A read just after the single reveal can contain an old
                // brightness value. Re-read once, without re-sending it.
                out.log.info('lights: G30 после старта. ' + mismatch);
                await pause(450);
                const second = await read();
                verified = second;
                mismatch = check(second);
                // First automatic start or a new slider level. Learn only
                // from two live frames after the reveal. Never use an old
                // dark frame as a sample or replace a disagreeing profile.
                if (mismatch && learn && second.every(l => l.bright > 0 && l.bright <= p.level && hue(l,p))) {
                    if (previousFrame) await pause(450);
                    const sample = previousFrame ? await read() : second;
                    const issue = unstable(sample, previousFrame ? second : first, p);
                    if (issue) fail('После старта. ' + issue);
                    profile = {model:PROOF,level:p.level,levels:sample.map(l=>l.bright)};
                    verified = sample;
                    mismatch = check(sample);
                }
            }
            if (mismatch) fail('После старта. ' + mismatch);
            if (pairedStage) {
                // Check under actual load as well. A new DTC, changed map
                // or unstable level releases the whole group, no renewal.
                await pause(350);
                const live = await read('confirm');
                const issue = check(live) || unstable(live,verified,p);
                if (issue) fail('После старта. ' + issue);
                verified = live;
                await memory();
            }
            valid();
        });
        valid();
        out._groupChange = null;
        if (intact) {
            // A matching read alone never extends the physical hold.
            out._checkAt = out._checks = 0;
            out._fails = 0; out.error = null;
            status(out, 'Схема уже включена. Проверены все 19 зон.');
            return true;
        }
        out._groupSample = {base:p.base,accent:p.accent,level:p.level,zones:verified,paired:pairedLive,warnings:p.warnings};
        if (test || learn) saved(out, true, profile);
        // Refresh the short calibration hold individually, once. For a
        // verified start, schedule ordinary renewals from the send time.
        out._last.clear();
        p.all.forEach((l, i) => {
            const warn = p.warnings.has(l.nad);
            const want = warn ? {rgb:DR.blink(0,true).rgb, bright:p.level} : p.wants[i];
            out._last.set(l, Object.assign({}, want, { at: test ? -Infinity : darkAt, hold }));
            if (warn) out._beats.delete(l);
        });
        out._checks = 0; out._checkAt = 0; out._sentNow.clear();
        out._fails = 0; out.error = null; out._frame = null;
        status(out, test ? 'Проверка пройдена. Цвета совпали во всех 19 зонах.' :
            'Общий старт. Цвета и яркость проверены во всех 19 зонах.' +
            (pairedLive ? flagCount(pairedLive.length) : ''));
    } catch (e) {
        const interrupted = token !== out._startId || out.held || out._stopped;
        if (!interrupted && revealed && out.startVerified) saved(out, false);
        const msg = e && e.message;
        if (group) {
            // A newer choice, door, lock or Stop owns the bus once cancelled.
            // Never report an older failure over its status or replay its RGB.
            if (out._groupChange !== group) return true;
            if (!interrupted && e.memoryBusy && (maintaining ||
                (out._memoryPending && autoCheck))) {
                // Keep only the unexpired lease. The same scheduler retries
                // outside this bus turn. No writes or optimistic renewal.
                out._memoryPending = true;
                discard(out);
                status(out, 'Ждём ответа блока BDC. Повторим проверку автоматически.');
                return true;
            }
            // Do not renew a previous scene after a failed live DTC
            // check just because this selection needed no new writes.
            if (checkingLive && !interrupted) {
                group.touched = true;
                out._memoryPending = false;
                if (out.startVerified) saved(out, false);
            }
            discard(out);
            if (!interrupted && !touched && e.white && out.listenerCount('entryWait')) {
                // Never replay an uncertain write. Give the app a chance to
                // resume this exact choice once the welcome light goes out.
                waitForWhite(out, scene, false);
                return true;
            }
            status(out, (msg && /^[А-ЯЁ]/.test(msg) ? msg : phase + '. Ошибка связи с BDC.') +
                (revealed ? ' Общий старт не подтверждён.' : ' Общий старт отменён.'));
            if (!interrupted && !touched && !checkingLive && !test && e.wait)
                out.emit('startWait', scene, e.wait);
            // Relinquish a partially staged override as a single unit if the
            // car still permits it. Otherwise its bounded hold expires.
            if ((touched || checkingLive) && !interrupted && !out._release.length && !out._cmds.length &&
                (!out._openDoors.length || p.entry) && !out._own.size && !out.startGate()) {
                const release = {bus:0, again:true};
                // The colour writes were acknowledged, but the welcome
                // channel came on before the shared reveal. Allow just one
                // fresh preparation after a verified release, never a loop.
                if (e.white && !revealed && !group.recovered && out.listenerCount('entryWait')) {
                    release.entry = scene;
                    release.token = token;
                }
                out._release.push(release);
            }
            return true;
        }
        status(out, (msg && /^[А-ЯЁ]/.test(msg) ? msg : phase + '. Ошибка связи с BDC.') +
            (interrupted ? '' : ' Без общего старта.'));
        // Do not resurrect an old selection. The regular loop reconciles
        // only the *current* scene or hands back to BMW. A hold/stop means
        // no writes at all; the short override then expires in the module.
        if (touched || (recheck && !interrupted)) {
            if (touched && trayOnly) out._last.delete(p.all[TRAY - 1]);
            else out._last.clear();
            out._frame = null;
            if (!out.scene && !out._release.length && !out._stopped) out._release.push({bus: 0});
        }
    } finally {
        out._starting = false;
        if (p.entry) out.emit('entryDone');
    }
    return true;
}
module.exports = { PROOF, calibration, attempt, cancel, request, plan, inventory, same, waitForWhite };
