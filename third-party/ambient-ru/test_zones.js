'use strict';
// Check the real packaged planner without opening a diagnostic session.
const assert = require('assert');
const path = require('path');
const { Lights } = require(path.resolve(process.argv[2], 'lights'));
const a = { rgb: [100, 8, 24], bright: 20 }, b = { rgb: [2, 20, 118], bright: 20 };
const split = l => l.nad % 2 ? a : b;
function rig() {
    const known = Array.from({length: 19}, (_, i) =>
        ({bus: 0, nad: i+1, name: 'module ' + i, y: i/20, part: 'upper'}));
    const r = new Lights({known, now: () => 1000, log: {info: () => {}}});
    r._kick = () => {};
    return r;
}
function transition(r, from, pick) {
    const final = {kind: 'solid', upper: a, lower: a, pick};
    r.show({kind: 'blend', upper: a, lower: a, from, then: final, pick});
    clearTimeout(r._onceTimer);
}
const r = rig();
transition(r, split, () => b);
assert.strictEqual(r.scene.kind, 'solid');
const w = r._next();
assert.strictEqual(w.lights.length, 19);
assert.strictEqual(w.frame[2], 0);
assert.deepStrictEqual(w.frame.slice(4,8), [20,2,20,118]);
assert.strictEqual(r._frame.todo.length, 0);
r.lights.forEach(l => r._last.set(l, Object.assign({at:1000, hold:60}, b)));
transition(r, () => b, split);
const writes = [];
let item;
while ((item = r._next())) {
    assert.ok(item.frame[2] > 0);
    writes.push(item.frame[2]);
    item.lights.forEach(l => r._last.set(l, Object.assign({at:1000,hold:60},item.want)));
    assert.ok(writes.length <= 19);
}
assert.deepStrictEqual(writes, [1,3,5,7,9,11,13,15,17,19]);
const partial = rig();
partial.carOwn('zones', l => l.nad === 14);
transition(partial, split, () => b);
assert.ok(partial._plan(100).every(it => it.nad !== 0 && it.nad !== 14));
const smooth = rig();
transition(smooth, () => a, () => b);
assert.strictEqual(smooth.scene.kind, 'blend');
assert.strictEqual(smooth._plan(500).length, 1);
const dark = rig();
dark.show({kind:'solid', upper:a, pick:l => l.nad === 1 ? b : {rgb:[0,0,0], bright:0}});
assert.ok(dark._plan(0).every(it => it.nad !== 0));
console.log('Ambient: 19 to 1, 10 changed only, OEM exclusion, smooth uniform fade and dark zones OK');
