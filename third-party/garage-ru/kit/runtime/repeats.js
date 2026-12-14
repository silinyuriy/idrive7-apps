'use strict';
/**
 * repeats.js - Paget96 Garage: a fault that repeats does not fill the app's log (mgu.js fileLog).
 *
 * The first FIRST lines of a kind are written as they are, so the cause and when it began stay in the log. After that they
 * are only counted, and the count is written at 1, 5, 15 and then every 60 minutes, with the newest text. A kind that was
 * quiet for QUIET_MS starts over. Warnings and errors count as the same kind when only their numbers differ; other lines
 * only when they are the same text. FATAL lines are always written.
 *
 *   const r = new Repeats();
 *   r.add(t, level, msg) -> [[level, text], ...] to write now (often one, none while counting)
 *   r.flush(t)           -> what is counted and not yet written, at the end
 */
const FIRST = 5, QUIET_MS = 10 * 60000, STEPS_MS = [60000, 5 * 60000, 15 * 60000, 60 * 60000], KINDS = 300;

class Repeats {
    constructor() { this.kinds = new Map(); }
    key(level, msg) {
        const s = String(msg).slice(0, 400);
        return level + '|' + (/WARN|ERROR/.test(level) ? s.replace(/0x[0-9a-f]+|\d+(\.\d+)?/gi, '#') : s);
    }
    static line(k) { return [k.level, 'repeated ' + k.held + ' more times in ' + Math.max(1, Math.round((k.last - k.from) / 60000)) + ' min: ' + k.msg]; }
    add(t, level, msg) {
        if (level === 'FATAL') return this.flush(t).concat([[level, msg]]);
        const out = [], key = this.key(level, msg);
        let k = this.kinds.get(key);
        if (k && (t - k.last > QUIET_MS || t < k.last)) { if (k.held) out.push(Repeats.line(k)); this.kinds.delete(key); k = null; }
        if (!k) {
            if (this.kinds.size >= KINDS) {
                // the kind seen longest ago makes room
                const old = this.kinds.keys().next().value, o = this.kinds.get(old);
                if (o.held) out.push(Repeats.line(o));
                this.kinds.delete(old);
            }
            k = { level: level, n: 0, held: 0, step: 0 };
        } else this.kinds.delete(key);
        this.kinds.set(key, k);              // newest last
        k.n++; k.last = t; k.msg = msg;
        if (k.n <= FIRST) { k.from = t; out.push([level, msg]); return out; }
        k.held++;
        if (t - k.from >= STEPS_MS[Math.min(k.step, STEPS_MS.length - 1)]) { out.push(Repeats.line(k)); k.held = 0; k.from = t; k.step++; }
        return out;
    }
    flush() {
        const out = [];
        this.kinds.forEach((k) => { if (k.held) { out.push(Repeats.line(k)); k.held = 0; k.from = k.last; } });
        return out;
    }
}

module.exports = { Repeats, FIRST, QUIET_MS };
