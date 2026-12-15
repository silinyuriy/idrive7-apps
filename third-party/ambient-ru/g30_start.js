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
    const faults = ls.filter(l => l.fault);
    if (faults.length) {
        const first = faults[0].nad, off = 3 + (first - 1) * 10;
        const code = Array.prototype.slice.call(raw, off + 6, off + 10).find(n => n);
        const problem = new Error('Модуль ' + first + ' — код ' + ('0' + code.toString(16)).slice(-2).toUpperCase() +
            '. Флаги у ' + faults.length + ' из 19.');
        // Paired 07 appeared on different subsets in two real captures.
        // Retry the read once before staging. Never accept a remaining flag.
        problem.repeat = faults.every(l => {
            const i = 3 + (l.nad - 1) * 10;
            return raw[i+6] === 7 && raw[i+7] === 0 && raw[i+8] === 7 && raw[i+9] === 0;
        });
        throw problem;
    }
    if (ls.some(l => raw[3 + (l.nad - 1) * 10 + 5] !== 0)) fail('Дождитесь выключения белой подсветки.');
    return ls;
}

const usable = l => l.rgb.some(c => c > 0) && l.rgb.every(c => c !== 255);
function lit(ls, level) {
    if (!ls.every(l => l.bright === level && usable(l))) fail('Проверьте яркость всех 19 зон.');
    // A vanished accent must not be hidden by a correct brightness.
    const background = new Set(ls.filter(l => !G.accents.includes(l.nad)).map(l => l.rgb.join()));
    if (ls.some(l => G.accents.includes(l.nad) && background.has(l.rgb.join())))
        fail('Два цвета не различаются.');
}

function saved(out, yes) {
    out.startVerified = yes;
    if (out.saveStart) out.saveStart(yes ? PROOF : null);
}
function cancel(out) {
    out._startId++;
    out._startTest = false;
    out._startPending = false;
}
function request(out) {
    if (out._starting || out._startTest) {
        cancel(out);
        status(out, 'Общий старт отменён.');
    } else if (out.startVerified) {
        saved(out, false);
        cancel(out);
        status(out, 'Общий старт выключен.');
    } else if (!plan(out)) status(out, 'Сначала выберите схему G30 без эффектов и отдельных зон.');
    else {
        const denied = out.startGate ? out.startGate() : 'Нет данных автомобиля.';
        if (denied) { status(out, denied); return; }
        out._startTest = true;
        out._startRequested = out.now();
        status(out, 'Проверка начнётся после применения схемы.');
        out._kick();
    }
}

// Called only by Lights._run. An explicit test compares *reported* RGB at
// the same brightness, so a module's own colour correction is accounted for.
// The parked test uses the current scheme, not arbitrary calibration flashes.
async function attempt(out, hold) {
    if (!out._startTest && !out._startPending) return false;
    const test = out._startTest, p = plan(out);
    if (!p || !out.startGate || out._cmds.length || out._release.length) {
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
    if (!test && (!out.startVerified || !changed)) return false;
    const denied = out.startGate();
    if (denied) { status(out, denied); return false; }
    const token = out._startId, scene = out.scene, start = out.now();
    let touched = false, trayOnly = false, darkAt = null, revealed = false;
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
            fail('Время ожидания BDC истекло.');
    };
    out._starting = true;
    try {
        await exclusive(out.diag, async physical => {
            const exchange = async (sid, data) => {
                valid(); // inside the transport turn, including after a long queue
                const write = sid === 0x2e, timeout = write ? 1250 : 5100;
                const r = await physical(Lin.BDC, sid, data, timeout,
                    u => ok(u, sid, data) || (u[0] === 0x7f && u[1] === sid),
                    { urgent: true, maxRetries: 0, pendingTimeoutMs: timeout, callTimeoutMs: timeout, hardTimeoutMs: timeout });
                valid();
                if (!ok(r, sid, data)) fail(r && r[0] === 0x7f && r[2] != null ?
                    'Отказ BDC, код ' + r[2].toString(16).toUpperCase() + '.' : 'Нет подтверждения от BDC.');
                if (write) { out.writes++; out._times.push(out.now()); }
                return r;
            };
            const read = async () => inventory(await exchange(0x22, READ));
            const put = async data => {
                valid();
                touched = true;
                trayOnly = data[2] === TRAY && darkAt === null;
                await exchange(0x2e, data);
            };
            // FF is deliberately confined to the two brightness-only steps.
            // Every RGB value elsewhere still goes through Lin's FE ceiling.
            const brightness = nad => WRITE.concat([nad, 1, p.level, 255, 255, 255, nad || test ? STAGE_S : hold]);
            status(out, 'Проверка блока и 19 модулей…');
            const id = await exchange(0x22, ID);
            if (id.length < 6 || id[3] !== 15 || id[4] !== 38 || id[5] !== 128) fail('Для этого блока общий старт недоступен.');
            let reference;
            try { reference = await read(); }
            catch (e) {
                if (!e.repeat) throw e;
                status(out, 'Повторная проверка модулей с кодом 07…');
                await out.sleep(650);
                reference = await read();
            }
            if (test) {
                lit(reference, p.level);
                // Establish reference A, observe a distinct B, then stage A
                // unlit. Only an exact A at the original brightness passes.
                status(out, 'Проверка сохранения цвета на консоли…');
                const a = reference[TRAY - 1];
                await put(Lin.writeFrame(0, TRAY, p.accent, p.level, STAGE_S));
                const b = (await read())[TRAY - 1];
                if (b.bright !== p.level || !usable(b) || exact(b.rgb, a.rgb)) fail('Модуль консоли не различил цвета.');
                await put(Lin.writeFrame(0, TRAY, p.base, 0, STAGE_S));
                if ((await read())[TRAY - 1].bright !== 0) fail('Модуль консоли остался включён.');
                await put(brightness(TRAY));
                const after = (await read())[TRAY - 1];
                if (after.bright !== p.level || !exact(a.rgb, after.rgb)) fail('Модуль консоли не сохранил цвет.');
            }
            status(out, 'Подготовка цветов при нулевой яркости…');
            darkAt = out.now();
            await put(Lin.writeFrame(0, 0, p.base, 0, STAGE_S));
            for (const nad of G.accents) await put(Lin.writeFrame(0, nad, p.accent, 0, STAGE_S));
            const dark = await read();
            if (dark.some(l => l.bright !== 0)) fail('Не все модули подтвердили нулевую яркость.');
            // Some modules report zero output while dark. If colour is
            // available then reject a collapsed palette before turning on.
            if (!dark.every(l => l.rgb.every(c => c === 0))) lit(dark, 0);
            // The one and only visible group command. Only the initial
            // test uses a short hold here. Never shorten a verified scene.
            await put(brightness(0));
            revealed = true;
            const result = await read();
            lit(result, p.level);
            if (test && result.some((l, i) => !exact(l.rgb, reference[i].rgb)))
                fail('После включения изменились цвета. Общий старт выключен.');
            valid();
        });
        valid();
        if (test) saved(out, true);
        // Refresh the short calibration hold individually, once. For a
        // verified start, schedule ordinary renewals from the send time.
        out._last.clear();
        p.all.forEach((l, i) => out._last.set(l, Object.assign({}, p.wants[i], { at: test ? -Infinity : darkAt, hold })));
        out._checks = 0; out._checkAt = 0; out._sentNow.clear();
        out._fails = 0; out.error = null; out._frame = null;
        status(out, test ? 'Общий старт включён. Цвета совпали во всех 19 зонах.' : 'Общий старт. Яркость подтвердили 19 из 19.');
    } catch (e) {
        const interrupted = token !== out._startId || out.held || out._stopped;
        if (!interrupted && revealed && out.startVerified) saved(out, false);
        const msg = e && e.message;
        status(out, (msg && /^[А-ЯЁ]/.test(msg) ? msg : 'Ошибка связи с BDC.') +
            (interrupted ? '' : ' Без общего старта.'));
        // Do not resurrect an old selection. The regular loop reconciles
        // only the *current* scene or hands back to BMW. A hold/stop means
        // no writes at all; the short override then expires in the module.
        if (touched) {
            if (trayOnly) out._last.delete(p.all[TRAY - 1]);
            else out._last.clear();
            out._frame = null;
            if (!out.scene && !out._release.length && !out._stopped) out._release.push({bus: 0});
        }
    } finally { out._starting = false; }
    return true;
}
module.exports = { PROOF, attempt, cancel, request, plan, inventory, same };
