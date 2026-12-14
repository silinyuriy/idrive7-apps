// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The HUD's cold engine guard (T42, D34): while the oil is cold, the red zone, the shift cue and the limiter flash
 * start at the safe rev limit of the one warm-up model (lib/warmup.js), not at the engine's redline. Datalog's
 * Warm-up page asks the same model, so both always show the same number. Warm, the rev scale is left as it is.
 *
 *   guard(rev, { oil, coolant, gearbox }, fuel)
 *     rev: { redline, shift, max } (engine.js revScale or the learned limit); fuel: 'petrol' | 'diesel' | 'electric'
 *     -> { redline, shift, max, cold: null | { rpm, by, word, redline } }   (cold.redline: the engine's own, for the mark;
 *        shift and word from W.shift, the one rule Datalog's Warm-up page shows too, I54)
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */
const W = (function () {
    try { return require('./garage_warmup'); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; return require('../../lib/warmup'); }
})();

const SHIFT_GAP = W.SHIFT_GAP;   // the shift cue this far under the safe limit (lib/warmup.js shift)

function guard(rev, temps, fuel) {
    const t = temps || {};
    // an electric car has no engine oil to warm: its scale is left as it is
    if (fuel === 'electric') return { redline: rev.redline, shift: rev.shift, max: rev.max, cold: null };
    const st = W.state({ oil: t.oil, coolant: t.coolant, gearbox: t.gearbox, redline: rev.redline, fuel: fuel === 'diesel' ? 'diesel' : 'petrol' });
    if (!st.cold) return { redline: rev.redline, shift: rev.shift, max: rev.max, cold: null };
    const sh = W.shift(rev, st);
    return {
        redline: st.rpm,
        shift: sh.rpm,
        max: rev.max,
        cold: { rpm: st.rpm, by: st.by, word: sh.word, redline: rev.redline, known: st.known },
    };
}

module.exports = { guard, SHIFT_GAP };
