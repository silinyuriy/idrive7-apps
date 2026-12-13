'use strict';
// A passive observer. Keep replies in memory only as bounded categories until
// the controller has returned the lights. Never send or repeat a request.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const KEEP = 16, DAY = 86400000;
const speed = v => ['zero','nonzero','unknown'].includes(v);
const age = n => Number.isInteger(n) && n >= 0 && n <= 3000;
const reasons = ['stationary-check','session-unconfirmed','no-data','negative-reply','temperature','cooldown',
    'output-mismatch','time-limit','set-pressed','set-unavailable','indicator','beam-signal',
    'stopped','app-check','unknown','controller-unavailable','transport-error','invalid-reply','pending'];
const stages = ['gate','session','readback','output','active'];
const units = ['bdc','headlights'];
const nrc = code => typeof code === 'string' && /^[0-9A-F]{2}$/.test(code) && code !== '78' && code !== '00';
function clean(row, now) {
    if (!row || row.mode !== 'strobe' || !Number.isSafeInteger(row.at) || row.at <= 0 ||
        row.at > now || now-row.at > DAY || !Number.isSafeInteger(row.startAt) || row.startAt <= 0 ||
        row.startAt > row.at || !['lever','screen'].includes(row.trigger) || !stages.includes(row.stage) ||
        !speed(row.startSpeed) || !speed(row.speedSample) || !reasons.includes(row.reason) ||
        !Number.isSafeInteger(row.confirmedOutputs) || row.confirmedOutputs < 0 ||
        (row.reason === 'negative-reply' && !nrc(row.nrc))) return null;
    const out = {mode:'strobe', startAt:row.startAt, at:row.at, trigger:row.trigger, startSpeed:row.startSpeed,
        speedSample:row.speedSample, speedAgeMs:age(row.speedAgeMs) ? row.speedAgeMs : null,
        stage:row.stage, reason:row.reason, confirmedOutputs:row.confirmedOutputs};
    if (units.includes(row.unit)) out.unit = row.unit;
    if (['unknown','on','off','changed'].includes(row.beamSignal)) out.beamSignal = row.beamSignal;
    if (row.reason === 'set-unavailable' && nrc(row.setReadNrc)) out.setReadNrc = row.setReadNrc;
    if (row.reason === 'negative-reply') out.nrc = row.nrc;
    return out;
}

class StrobeHistory {
    constructor(opts) {
        this.now = opts.now || Date.now;
        this.sample = opts.sample || (() => null);
        this.rows = [];
        this.file = opts.dataDir && path.join(opts.dataDir, 'strobe-history-v1.json');
        if (!this.file) return;
        let fd;
        try {
            fd = fs.openSync(this.file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
            const st = fs.fstatSync(fd);
            if (!st.isFile() || st.size < 1 || st.size > 16384) return;
            const data = Buffer.alloc(st.size);
            if (fs.readSync(fd, data, 0, st.size, 0) !== st.size) return;
            const rows = JSON.parse(data.toString('utf8'));
            if (Array.isArray(rows)) {
                const now = this.now();
                this.rows = rows.slice(-KEEP).map(r => clean(r, now)).filter(Boolean);
                if (rows.length !== this.rows.length) this.persist();
            }
        } catch (_) { /* first use, unavailable storage or invalid old data */ }
        finally { if (fd !== undefined) try { fs.closeSync(fd); } catch (_) {} }
    }
    persist() {
        if (!this.file) return;
        let tmp;
        try {
            tmp = this.file + '.' + crypto.randomBytes(8).toString('hex') + '.tmp';
            fs.writeFileSync(tmp, JSON.stringify(this.rows), {mode:0o600, flag:'wx'});
            fs.renameSync(tmp, this.file);
        } catch (_) { if (tmp) try { fs.unlinkSync(tmp); } catch (_) {} }
    }
    snapshot() {
        const at = this.now();
        let v;
        try { v = this.sample(at); } catch (_) {}
        if (!v || !age(v.ageMs) || typeof v.moving !== 'boolean') return {at, speedSample:'unknown', speedAgeMs:null};
        return {at, speedSample:v.moving ? 'nonzero' : 'zero', speedAgeMs:v.ageMs};
    }
    observe(kind, target, sid, reply) {
        if (kind === 'begin') {
            const start = this.snapshot();
            this.run = {startAt:start.at, startSpeed:start.speedSample, trigger:target === 'lever' ? 'lever' : 'screen',
                confirmedOutputs:0, stage:'gate', beamSignal:'unknown', failures:[]};
            return;
        }
        const run = this.run;
        if (!run || run.closed) return;
        if (kind === 'beam') {
            if (typeof target !== 'boolean') return;
            const value = target ? 'on' : 'off';
            if (run.beamSignal === 'unknown') run.beamSignal = value;
            else if (run.beamSignal !== value) run.beamSignal = 'changed';
            return;
        }
        if (kind === 'set-read') {
            if (nrc(target)) run.setReadNrc = target;
            return;
        }
        if (kind === 'closing') {
            run.closed = this.snapshot();
            return;
        }
        if (kind === 'stop') { if (!run.stop) run.stop = this.snapshot(); return; }
        if (!['reply','transport-error','pending'].includes(kind) || ![0x10,0x22,0x2e,0x2f,0x31].includes(sid)) return;
        const stage = sid === 0x10 ? 'session' : sid === 0x22 ? 'readback' : 'output';
        run.stage = 'active';
        if (stage === 'readback') run.failures = run.failures.filter(f => f.stage !== stage);
        if (reply && reply[0] === sid + 0x40) {
            if (stage === 'output') run.confirmedOutputs++;
            return;
        }
        const item = Object.assign(this.snapshot(), {stage, reason:kind !== 'reply' ? kind : reply ? 'invalid-reply' : 'no-data'});
        if (target === 0x40) item.unit = 'bdc';
        else if (target === 0x43 || target === 0x44) item.unit = 'headlights';
        if (reply && reply.length === 3 && reply[0] === 0x7f && reply[1] === sid &&
            Number.isInteger(reply[2]) && reply[2] > 0 && reply[2] <= 255) {
            if (reply[2] === 0x78) item.reason = 'pending';
            else {
                item.reason = 'negative-reply';
                item.nrc = ('0' + reply[2].toString(16).toUpperCase()).slice(-2);
            }
        }
        run.failures.unshift(item);
        if (run.failures.length > 8) run.failures.pop();
    }
    complete(result, note) {
        const run = this.run;
        this.run = null;
        if (!run) return;
        // Only associate a refusal with the operation which actually ended
        // the run. Optional reads and cleanup replies cannot overwrite it.
        const phase = /diagnostic session/.test(note) ? 'session' :
            /refused \(/.test(note) ? 'output' :
            /no channel reading|high beams did not follow/.test(note) ? 'readback' : null;
        const failure = phase && run.failures.find(f => f.stage === phase &&
            (result.nrc ? f.nrc === result.nrc : !f.nrc || phase === 'readback'));
        const end = failure || (note === 'Strobe stopped' && run.stop) || run.closed || this.snapshot();
        const row = clean(Object.assign({stage:phase || run.stage}, result, {
            startAt:run.startAt, startSpeed:run.startSpeed, trigger:run.trigger,
            confirmedOutputs:run.confirmedOutputs, beamSignal:run.beamSignal, setReadNrc:run.setReadNrc
        }, end), this.now());
        if (!row) return;
        this.rows = this.rows.filter(r => r.at <= row.at && row.at-r.at <= DAY).slice(1-KEEP).concat(row);
        this.persist();
        return row;
    }
}
module.exports = {StrobeHistory, KEEP, DAY};
