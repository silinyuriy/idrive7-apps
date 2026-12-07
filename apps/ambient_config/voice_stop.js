'use strict';
/* Experimental pure contract for a future, independently verified input gate.
 * No vehicle signal IDs, no IPC, no registration; never used by main.js yet.
 * The verified gate must consume a complete physical gesture before delivery.
 * An ordinary SOME/IP notification is NOT a consumed gesture.
 */
function voiceStop(strobe, log) {
    let last = -1;
    return function stopOnConsumedPress(event) {
        if (!event || event.button !== 'voice' || event.action !== 'press' ||
            event.consumed !== true || !Number.isSafeInteger(event.sequence) ||
            event.sequence < 0 || event.sequence <= last) return false;
        last = event.sequence;
        if (strobe.running !== 'strobe') return false;
        strobe.stop();
        if (log && typeof log.info === 'function') log.info('strobe: stop by consumed voice button');
        return true;
    };
}
module.exports = {voiceStop};
