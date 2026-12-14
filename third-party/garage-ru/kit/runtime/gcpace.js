'use strict';
/**
 * gcpace.js - when the home screen widget loop asks Node for a garbage collection (mgu.js Widget.loop).
 *
 * A PNG frame's buffers are freed lazily on the head unit's Node 8, so the loop collects now and then. Each collection
 * stops the app for 20 to 150 ms, which shows as a stutter on a screen the GPU renderer draws (F318: another app did
 * it 294 times in 13 minutes). So: only after every third picture really sent to the HMI (an unchanged picture is not
 * sent and frees nothing), and never while the GPU renderer shows one of our screens.
 *
 *   const pace = gcPacer({ gc: () => global.gc(), shown: () => display.active() });
 *   pace(widget.pushed)       after each round of the loop; returns whether it collected
 */
const EVERY = 3;

function gcPacer(o) {
    let at = 0;
    return (pushed) => {
        if (typeof o.gc !== 'function' || pushed - at < EVERY) return false;
        let shown = false;
        try { shown = !!(o.shown && o.shown()); } catch (e) { shown = false; }
        if (shown) return false;
        at = pushed;
        try { o.gc(); } catch (e) { /* not exposed */ }
        return true;
    };
}

module.exports = { gcPacer, EVERY };
