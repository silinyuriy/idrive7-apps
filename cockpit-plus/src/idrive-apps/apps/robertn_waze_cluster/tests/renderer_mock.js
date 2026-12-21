'use strict';
const EventEmitter = require('events');
const MAP_RECT = { x: 173, y: 140, w: 453, h: 200 };
function status(rect, changed) {
    const r = rect || MAP_RECT;
    const g = Object.assign({ v: 1, id: 4, app: 'waze-on-cluster-hud', target: 'hud', state: 'shown', known: 1,
        px: r.x, py: r.y, pw: r.w, ph: r.h, pv: 1, sx: r.x, sy: r.y, sw: r.w, sh: r.h, sv: 1 }, changed);
    return 'layer 4 video of ' + g.app + ' on ' + g.target + ', content z 0: ' + g.state + '\nvideo_geometry ' + JSON.stringify(g) + '\n';
}

class Client extends EventEmitter {
    constructor() { super(); this.targets = 'map:1088x480 panel:1920x720 hud:800x480'; this.texts = true;
        this.avoidVideo = true;
        this.mapOverlap = true;
        this.layers = new Map(); this.calls = []; this.ref = 1; this.asks = 0; this.closes = 0; }
    connect() { this.calls.push(['connect']); }
    close() { this.closes++; this.calls.push(['close']); }
    font(o) { const r = this.ref++; this.layers.set(r, { kind: 'font', o }); this.calls.push(['font', r, o]); return r; }
    text(o) { const r = this.ref++; this.layers.set(r, Object.assign({ kind: 'text' }, o)); this.calls.push(['text', r, o]); return r; }
    set(r, o) { Object.assign(this.layers.get(r), o); this.calls.push(['set', r, o]); }
    setText(r, s) { this.layers.get(r).text = s; this.calls.push(['setText', r, s]); }
    textStyle(r, o) { Object.assign(this.layers.get(r), o); this.calls.push(['textStyle', r, o]); }
    drop(r) { this.layers.delete(r); this.calls.push(['drop', r]); }
    status() { this.asks++; }
    prepareGuide(on) { this.calls.push(['guide_prepare', on]); }
    textsNow() { return Array.from(this.layers.values()).filter((l) => l.kind === 'text'); }
    visible() { return this.textsNow().filter((l) => l.visible); }
}

module.exports = { Client, status, MAP_RECT };
