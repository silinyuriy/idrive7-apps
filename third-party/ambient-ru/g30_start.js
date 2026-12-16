// SPDX-License-Identifier: GPL-3.0-only
'use strict';
// Static Lights RU scenes on the single LIN1 layout in g30.js. One physical
// request in flight. A 6E alone proves neither RGB retention nor light output.
const G = require('./g30');
const Lin = require('./lin');
const { exclusive } = require('./turns');
const ID = [0xf1, 0x50], READ = Lin.BUSES[0].read, WRITE = Lin.BUSES[0].write;
const PROOF = '0F2680-LIN1-19-v1';
const STAGE_S = 14, MAX_DARK_MS = 9500, TRAY = 14;
const exact = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const fail = msg => { throw new Error(msg); };
const ok = (u, sid, did) => u && u[0] === sid + 0x40 && u[1] === did[0] && u[2] === did[1];
const bytes = rgb => Array.isArray(rgb) && rgb.length === 3 &&
    rgb.every(c => Number.isInteger(c) && c >= 0 && c <= 255);
const clamp = rgb => rgb.map(c => Math.min(254, c));
const same = (v, w) => v && w && v.bright === w.bright && exact(clamp(v.rgb), clamp(w.rgb));
const status = (out, message) => {
    out.startNote = message;
    out.log.info('lights: G30 ' + message);
};

// Only the actual 19 lights can participate. An app overlay, BMW-owned
// region, flash or dimmer change must never leak into a frozen plan.
function plan(out) {
    const s = out.scene;
    if (!s || s.own || s.kind !== 'solid' || !s.g30 || out._own.size ||
        (out._overs && out._overs.size) || out._moving(50) || out.blind ||
        out.bdc !== Lin.BDC || !G.matches(out.lights) || !s.upper || !s.lower ||
        !bytes(s.upper.rgb) || !bytes(s.lower.rgb) || exact(clamp(s.upper.rgb), clamp(s.lower.rgb))) return null;
    const all = out.lights.slice().sort((a, b) => a.nad - b.nad);
    const wants = all.map(l => out.at(l));
    const level = wants[0] && wants[0].bright;
    if (!Number.isInteger(level) || level < 10 || level > 100 ||
        !wants.every((w, i) => w && w.bright === level &&
            exact(w.rgb, G.accents.includes(i + 1) ? s.upper.rgb : s.lower.rgb))) return null;
    return { all, wants, level, accent: s.upper.rgb.slice(), base: s.lower.rgb.slice() };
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
        const first = faults[0].nad, off = 3 + (first - 1) * 10;
        const flags = Array.prototype.slice.call(raw, off + 6, off + 10);
        const hex = n => ('0' + n.toString(16)).slice(-2).toUpperCase();
        const foot = first === 19 && faults.length === 1;
        const problem = new Error(foot ? 'Ноги пассажира №19. Флаги ' + flags.map(hex).join('/') + '.' :
            'Модуль ' + first + ' — код ' + hex(flags.find(n => n)) + '. Флаги у ' + faults.length + ' из 19.');
        problem.flags = flags;
        problem.nad = first;
        problem.level = raw[off+4];
        // The dashboard used to show only the first nonzero byte. The
        // photo cannot distinguish a paired 07 from an isolated short/open
        // indication. Only take more *readings* in this narrow case.
        problem.foot07 = !white.length && foot && flags[1] === 0 && flags[3] === 0 &&
            flags.every(x => x === 0 || x === 7);
        // Paired 07 appeared on different subsets in two real captures.
        // Never accept a remaining flag, even if the set is shrinking.
        if (!white.length && faults.every(l => {
            const i = 3 + (l.nad - 1) * 10;
            return raw[i+6] === 7 && raw[i+7] === 0 && raw[i+8] === 7 && raw[i+9] === 0;
        })) problem.paired = faults.map(l => l.nad);
        throw problem;
    }
    if (white.length) {
        const e = new Error('Дождитесь выключения белой подсветки.');
        e.entry = white.every(l => l.loc === 1 || l.loc === 3);
        throw e;
    }
    return ls;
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
// The former emerald (#007A4D) also looks closer to petrol than to
// amber or red. Use the same normalised comparison for that third hue.
// A saved look that actually requests emerald still has its own target.
const previousEmerald = [0, 122, 77];
function oldGreen(l, p) {
    const target = G.accents.includes(l.nad) ? p.accent : p.base;
    return exact(target, G.petrol) && closer(l.rgb, previousEmerald, target);
}
function hue(l, p) {
    const upper = G.accents.includes(l.nad);
    const target = upper ? p.accent : p.base, other = upper ? p.base : p.accent;
    return closer(l.rgb, target, other) && !oldGreen(l, p);
}
function colourError(l, p) {
    return oldGreen(l, p) ? 'Петроль не подтверждён.' : 'Не совпал цвет (' + l.rgb.join(',') + ').';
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
    const limit = Math.min(3, Math.floor(Math.min(Math.max(...a.rgb),Math.max(...l.rgb)) / 10));
    return l.rgb.every((v,i) => Math.abs(v - a.rgb[i]) <= limit);
}
// A disagreement at one address must not make all other dimmed zones
// fail against the slider level. Keep the actual offending NAD and phase.
function discrepancy(ls, p, levels, reference) {
    for (const l of ls) {
        const i = l.nad - 1, expected = levels ? levels[i] : p.level;
        const tag = 'Зона ' + l.nad + '. ';
        if (l.bright !== expected) return tag + 'Яркость ' + l.bright + ' вместо ' + expected + '.';
        if (!hue(l,p)) return tag + colourError(l,p);
        if (reference && !sameSample(l, reference[i], p, levels)) return tag + 'Изменился цвет.';
    }
    return null;
}
function unstable(ls, previous, p) {
    for (const l of ls) {
        const a = previous[l.nad - 1], tag = 'Зона ' + l.nad + '. ';
        if (!l.bright || l.bright > p.level) return tag + 'Яркость ' + l.bright + ' вне диапазона.';
        if (l.bright !== a.bright) return tag + 'Яркость меняется с ' + a.bright + ' до ' + l.bright + '.';
        if (!hue(l,p)) return tag + colourError(l,p);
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
// Keep the last scene until a closed, stationary G30 has passed preflight.
// A pending read, including one delayed by other clients, must not fall
// through into _next() and paint a new pair one lit strip at a time.
function rollback(out) {
    const pending = out._group;
    if (!pending) return;
    out._group = null;
    out.scene = pending.previous;
    out._frame = null;
    out._checks = out._checkAt = 0;
    if (!out.scene) out.state = 'car';
}
function defer(out, why, permanent, noReply) {
    const pending = out._group;
    if (!pending) return false;
    // A provider can stay "available" throughout wake-up, including the
    // white welcome light. Retry only preflight reads, releasing the bus
    // between attempts. Bound the number of polls and the elapsed time.
    const wait = [600,1500,3000,3500,4000,5000,6500,8000,10000,12000,15000,15000][pending.retries++];
    const age = out.now() - pending.since;
    if (permanent || !wait || age < 0 || age + wait > 90000) {
        const choice = out.scene;
        cancel(out);
        // A long wait can outlive the 60 s hold of the OLD pair. Do not
        // let the normal renewal loop repaint that expired look by zone.
        if (out.scene && out.scene.g30 && !out.lit(out.now())) {
            out.scene = null;
            out.state = 'car';
            out._last.clear();
        }
        if (!permanent && noReply) out._waitingLink = choice;
        status(out, why + ' Схема не применена.');
    } else {
        out._startPending = true;
        pending.noReply = !!noReply;
        pending.retryAt = out.now() + wait;
        status(out, why + ' Повторим проверку.');
    }
    return true;
}
function cancel(out) {
    out._waitingLink = null;
    rollback(out);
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
    const test = out._startTest, p = plan(out);
    if (!p || !out.startGate || out._cmds.length || out._release.length) {
        if (!test && out._group && p && out.startGate && (out._cmds.length || out._release.length)) {
            // Complete the release before starting a new group.
            return false;
        }
        if (!test && defer(out, 'Проверьте 19 зон G30.', true)) return true;
        cancel(out);
        if (test) status(out, 'Проверка отменена. Выберите схему G30.');
        return false;
    }
    const current = p.all.map(l => out._last.get(l));
    const complete = current.every((v, i) => same(v, p.wants[i]) && out.now() - v.at < v.hold * 1000);
    // Finish the direct reference first. Never darken a live cabin to renew a
    // colour, to change only the brightness, or to run the ordinary repeat.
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
    // _last records our commands, not what the car is displaying. An
    // explicit repeat must work even before the previous hold expires.
    const recheck = !test && out.autoStart && out._group && complete;
    if (!test && !(out.autoStart ? changed || expired || recheck : out.startVerified && changed)) {
        out._group = null;
        return false;
    }
    if (!test && !out.autoStart && differentLevel) {
        status(out, 'Общий старт проверен при яркости ' + out.startCalibration.level + ' %.');
        return false;
    }
    const denied = out.startGate();
    if (denied) {
        if (!test && defer(out, denied)) return true;
        status(out, denied);
        return false;
    }
    const learn = !test && out.autoStart && (!out.startVerified || differentLevel);
    const token = out._startId, scene = out.scene, start = out.now();
    let intact = false, verified = null;
    let noReply = false, touched = false, trayOnly = true, darkAt = null, revealed = false;
    let profile = test || learn ? null : out.startCalibration, phase = 'Блок';
    const valid = () => {
        if (out._stopped || out.held || out._startId !== token || out.scene !== scene ||
            out._release.length || out._cmds.length || out._moving(50) || out._own.size ||
            (out._overs && out._overs.size) || out.lights.length !== 19 || out.bdc !== Lin.BDC ||
            out.blind || !G.matches(out.lights) || p.all.some((l, i) => !out.lights.includes(l) ||
                l.nad !== i + 1 || !same(out.at(l), p.wants[i]))) fail('Общий старт прерван.');
        const reason = out.startGate();
        if (reason) fail(reason);
        const t = out.now();
        if (t < start || t - start > 45000 || (darkAt !== null && !revealed && t - darkAt > MAX_DARK_MS))
            fail(phase + '. Истекло время проверки.');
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
            const exchange = async (sid, data, settling) => {
                const write = sid === 0x2e;
                // The gateway can keep a LIN inventory pending for several
                // seconds. One retry for a missing/busy preflight READ only.
                // Never replay an ambiguous write or stretch a dark interval.
                const probe = !write && !touched && !settling;
                for (let pass = 0; ; pass++) {
                    valid();
                    const budget = Math.min(start + 45000,
                        darkAt !== null && !revealed ? darkAt + MAX_DARK_MS : Infinity) - out.now();
                    if (budget < 100) fail(phase + '. Истекло время проверки.');
                    const timeout = Math.min(budget, write ? 1500 : settling && touched ? 1800 : probe ? 12000 : 6000);
                    let r, refused = false;
                    try {
                        r = await physical(Lin.BDC, sid, data, timeout,
                            u => ok(u, sid, data) || (u[0] === 0x7f && u[1] === sid),
                            { urgent:true, maxRetries:0, pendingTimeoutMs:timeout, callTimeoutMs:timeout, hardTimeoutMs:timeout });
                    } catch (e) {
                        out.log.warn('lights: G30 ' + phase + ' ' + String(e && e.message || e).slice(0,100));
                        // Explicit refusal by our local transport: it did
                        // not enqueue this command. Never repeat a lost ACK.
                        refused = write && out.autoStart && !test &&
                            /^transport refused: (APP_REQUEST_TEMPORARILY_NOT_ACCEPTED|BUSY)$/.test(String(e && e.message));
                        r = null;
                    }
                    valid();
                    if (refused && pass < 2 && budget > 1750) {
                        await pause(60 * (pass + 1));
                        continue;
                    }
                    if (ok(r, sid, data)) {
                        if (write) { out.writes++; out._times.push(out.now()); }
                        return r;
                    }
                    const nrc = r && r[0] === 0x7f && r[1] === sid && r[2];
                    if (probe && !pass && (!r || nrc === 0x21 || nrc === 0x78)) {
                        status(out, phase + '. Повторное чтение…');
                        await pause(500);
                        continue;
                    }
                    if (!write && out.autoStart && !test && touched && darkAt !== null && !revealed &&
                        !pass && !settling && (!r || nrc === 0x21 || nrc === 0x78) &&
                        out.now() - darkAt + 4000 < MAX_DARK_MS) {
                        await pause(150);
                        settling = true;
                        continue;
                    }
                    if (!write && !touched && !r) noReply = true;
                    if (!write && !touched && nrc && nrc !== 0x21 && nrc !== 0x78) {
                        const err = new Error(phase + '. Отказ BDC ' + nrc.toString(16).toUpperCase() + '.');
                        err.incompatible = true;
                        throw err;
                    }
                    const label = write ? (data[2] ? 'Запись №' + data[2] : 'Общая запись') : phase;
                    fail(label + (nrc ? '. Отказ BDC ' + nrc.toString(16).toUpperCase() + '.' :
                        r ? '. Неверный ответ BDC.' : '. Нет ответа BDC.'));
                }
            };
            // NAD 19 is the front passenger footwell on this exact layout.
            // A lone 07 can outlast the first 650 ms retry. Never mask it or
            // write a colour to clear it. Require TWO clean full inventories
            // in a row before proceeding. No reset of the overall deadline.
            let extra = 0;
            const read = async mode => {
                let pending = null, clean = false;
                for (;;) {
                    try {
                        const ls = inventory(await exchange(0x22, READ, mode === 'confirm' || !!pending));
                        if (!pending || clean) return ls;
                        clean = true;
                    } catch (e) {
                        if (e.flags) {
                            out.log.info('lights: G30 ' + phase + ' NAD ' + e.nad + ', ' +
                                e.flags.join('/') + ', ' + e.level + ' %');
                            e.message = phase + '. ' + e.message;
                        }
                        if (!touched && out._group && (e.entry || e.flags)) {
                            // Even across two attempts a single clear snapshot
                            // after a flag is insufficient. While the warning
                            // persists use spaced polls, not a burst of reads.
                            if (out._group.confirm && !pending) throw e;
                            out._group.confirm = true;
                        }
                        if (mode === 'confirm' || !canSettle(e, pending, mode === 'entry' && !touched)) throw e;
                        pending = e;
                        clean = false;
                    }
                    // Bound the extra reads across the entire attempt. Once
                    // staging has begun there is room for a single recovery.
                    const limit = touched ? 2 : 4;
                    if (extra + (clean ? 1 : 2) > limit) throw pending;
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
                // From the first possible write onward the previous display
                // is no longer guaranteed. Never retry an ambiguous write.
                out._group = null;
                touched = true;
                trayOnly = trayOnly && data[2] === TRAY && darkAt === null;
                await exchange(0x2e, data);
            };
            // FF is deliberately confined to the two brightness-only steps.
            // Every RGB value elsewhere still goes through Lin's FE ceiling.
            const brightness = nad => WRITE.concat([nad, 1, p.level, 255, 255, 255, nad || test ? STAGE_S : hold]);
            status(out, 'Проверка блока и 19 модулей…');
            const id = await exchange(0x22, ID);
            if (id.length < 6 || id[3] !== 15 || id[4] !== 38 || id[5] !== 128) {
                const e = new Error('Для этого блока общий старт недоступен.');
                e.incompatible = true;
                throw e;
            }
            phase = 'Карта зон';
            let reference = await read('entry');
            if (out._group && out._group.confirm && !extra) {
                await pause(350);
                reference = await read('confirm');
            }
            if (recheck) {
                const last = out._groupSample;
                const sample = last && last.level === p.level && exact(last.base,p.base) &&
                    exact(last.accent,p.accent) ? last.zones : null;
                const matches = ls => !discrepancy(ls,p,profile && profile.levels,sample);
                if (!matches(reference)) {
                    await pause(350);
                    reference = await read('confirm');
                }
                if (matches(reference)) { intact = true; return; }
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
            phase = 'Подготовка зон';
            status(out, 'Подготовка цветов при нулевой яркости…');
            darkAt = out.now();
            await put(Lin.writeFrame(0, 0, p.base, 0, STAGE_S));
            for (const nad of G.accents) await put(Lin.writeFrame(0, nad, p.accent, 0, STAGE_S));
            let dark = await read();
            // A delayed LIN snapshot may still contain the *exact* pre-stage
            // readings on a subset of addresses. Do not retry a write, accept
            // nonzero brightness or extend the dark deadline. One bounded
            // read can disambiguate a cached reply from a lamp still on.
            // The input can contain dark LEDs reporting zero RGB mixed
            // with fresh values. Also catch a single previous colour from
            // the preflight sample. Validate the entire next frame as usual.
            const off = l => !l.rgb.some(Boolean);
            const oldSample = (l,i) => !hue(l,p) && exact(l.rgb,reference[i].rgb);
            const staleDark = dark.some(l => l.bright) ? dark.every((l,i) => !l.bright ||
                (l.bright === reference[i].bright && exact(l.rgb,reference[i].rgb))) :
                !dark.every(off) && dark.some((l,i) => off(l) || oldGreen(l,p) || oldSample(l,i));
            if (staleDark && out.now() - darkAt + 4000 < MAX_DARK_MS) {
                status(out, 'Сверяем готовность всех 19 зон…');
                await pause(350);
                dark = await read('confirm');
            }
            const glowing = dark.find(l => l.bright !== 0);
            if (glowing) fail('Зона ' + glowing.nad + '. Яркость ' + glowing.bright + ' вместо 0.');
            // Some modules report zero output while dark. If colour is
            // available then reject a collapsed palette before turning on.
            if (!dark.every(l => l.rgb.every(c => c === 0))) {
                const mismatch = discrepancy(dark,p,dark.map(() => 0));
                if (mismatch) fail('Подготовка. ' + mismatch);
            }
            // The one and only visible group command. Only the initial
            // test uses a short hold here. Never shorten a verified scene.
            await put(brightness(0));
            revealed = true;
            phase = 'После старта';
            const check = ls => discrepancy(ls,p,profile && profile.levels,test && reference);
            const first = await read();
            verified = first;
            let mismatch = check(first);
            // One module may report its previous green for one sample.
            // Reuse the bounded re-read. Do not learn levels from that frame.
            const previousFrame = first.every((l,i) => !l.bright && exact(l.rgb, dark[i].rgb)) ||
                (first.some(l => oldGreen(l,p)) && first.every(l => l.bright <= p.level && (hue(l,p) || oldGreen(l,p))));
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
            valid();
        });
        valid();
        out._unconfirmed = null;
        if (intact) {
            // A read does not renew the physical hold. Keep original times.
            out._group = null;
            out._checkAt = out._checks = 0;
            out._fails = 0; out.error = null;
            status(out, 'Схема уже включена. Проверены все 19 зон.');
            return true;
        }
        out._groupSample = {base:p.base,accent:p.accent,level:p.level,zones:verified};
        if (test || learn) saved(out, true, profile);
        // Refresh the short calibration hold individually, once. For a
        // verified start, schedule ordinary renewals from the send time.
        out._last.clear();
        p.all.forEach((l, i) => out._last.set(l, Object.assign({}, p.wants[i], { at: test ? -Infinity : darkAt, hold })));
        out._checks = 0; out._checkAt = 0; out._sentNow.clear();
        out._fails = 0; out.error = null; out._frame = null;
        status(out, test ? 'Проверка пройдена. Цвета совпали во всех 19 зонах.' : 'Общий старт. Цвета и яркость проверены во всех 19 зонах.');
    } catch (e) {
        const interrupted = token !== out._startId || out.held || out._stopped;
        if (!interrupted && revealed && out.startVerified) saved(out, false);
        const msg = e && e.message;
        if (!test && !touched && !interrupted && defer(out,
            msg && /^[А-ЯЁ]/.test(msg) ? msg : 'Нет связи с блоком подсветки.',
            e && (e.incompatible || (e.flags && !e.paired && !e.foot07)), noReply)) return true;
        if (interrupted && out.scene !== scene && !touched) return true;
        status(out, (msg && /^[А-ЯЁ]/.test(msg) ? msg : phase + '. Ошибка связи с BDC.') +
            (interrupted ? '' : ' Без общего старта.'));
        // Do not resurrect an old selection. The regular loop reconciles
        // only the *current* scene or hands back to BMW. A hold/stop means
        // no writes at all; the short override then expires in the module.
        if (touched) {
            if (!interrupted && !test) out._unconfirmed = scene;
            if (trayOnly) out._last.delete(p.all[TRAY - 1]);
            else out._last.clear();
            out._frame = null;
            if (!out.scene && !out._release.length && !out._stopped) out._release.push({bus: 0});
        }
    } finally { out._starting = false; }
    return true;
}
module.exports = { PROOF, calibration, attempt, cancel, request, plan, inventory, same };
