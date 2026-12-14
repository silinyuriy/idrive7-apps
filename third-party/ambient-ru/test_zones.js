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

// Exercise the packaged scene compiler and gate. The transport below never
// opens the vehicle link. A pending promise lets us control the exact order.
const lib = name => require(path.resolve(process.argv[2], name));
const { sceneOf } = lib('looks');
const { zoneOf } = lib('zones');
const { partOf } = lib('scenes');
const { gate } = lib('gate');
const { settings, title } = lib('kit/app-spec.json');
assert.strictEqual(title, 'Ambient');
assert.strictEqual(settings.find(s => s.key === 'syncStart').default, true);

const splitLook = { color: a, lights: {} };
const palette = { color: a, lights: {} };
for (let i = 1; i <= 19; i++) {
    splitLook.lights['0.' + i] = split({nad: i});
    palette.lights['0.' + i] = { rgb: [100 + i, 8, 24], bright: 40 - i };
}
function applyLook(lights, look) {
    const next = sceneOf(look, zoneOf, partOf);
    lights.carOwn('zones', next.car, true);
    lights.show(next.scene);
}
function transport(lights, answer) {
    const sent = [];
    lights.log.warn = () => {};
    lights.diag = gate({physical(target, sid, data) {
        sent.push(data.slice());
        if (answer && sent.length === 1) return answer(data);
        return Promise.resolve([0x6e, data[0], data[1]]);
    }});
    return sent;
}
const accepted = w => [0x6e, w[0], w[1]];
async function commonStart() {
    for (const look of [splitLook, palette]) {
        const lights = rig();
        let ack;
        const sent = transport(lights, () => new Promise(resolve => { ack = resolve; }));
        applyLook(lights, look);
        const running = lights._run();
        assert.strictEqual(sent.length, 1);
        assert.strictEqual(sent[0][2], 0);
        assert.strictEqual(sent[0][3], 1);
        assert.strictEqual(sent[0][4], look === palette ? 21 : 20);
        assert.strictEqual(lights._last.size, 0);
        ack(accepted(sent[0]));
        await running;
        lights.stop();
        assert.strictEqual(lights.diag.blocked, 0);
        assert.strictEqual(lights._last.size, 19);
        assert.strictEqual(sent.filter(w => w[2] === 0).length, 1);
        assert.strictEqual(sent.length, look === palette ? 20 : 10);
        lights.lights.forEach(l => {
            const target = look.lights['0.' + l.nad];
            assert.deepStrictEqual(lights._last.get(l).rgb, target.rgb);
            assert.strictEqual(lights._last.get(l).bright, target.bright);
        });
        lights._again();
        assert.ok(lights._plan(0).every(it => it.nad !== 0), 'no second common colour on renewal');
    }
    for (const refusal of [null, [0x7f, 0x2e, 0x22], [0x6e, 0, 0]]) {
        const failed = rig();
        const sent = transport(failed, () => refusal);
        applyLook(failed, palette);
        await failed._run();
        failed.stop();
        assert.strictEqual(failed._last.size, 0);
        assert.strictEqual(sent.length, 1, 'no individual fallback on missing or refused start');
        assert.ok(failed.error && failed._pauseTill > failed.now());
    }
    const interrupted = rig();
    let done;
    const pending = transport(interrupted, () => new Promise(resolve => { done = resolve; }));
    applyLook(interrupted, splitLook);
    const running = interrupted._run();
    interrupted.carColour();
    done(accepted(pending[0]));
    await running;
    interrupted.stop();
    assert.deepStrictEqual(pending.map(w => w.slice(2, 4)), [[0, 1], [0, 0]]);
    assert.strictEqual(interrupted._last.size, 0);
    // A changed look supersedes the queued colours when the first reply arrives.
    const changed = rig();
    let changeAck;
    const before = transport(changed, () => new Promise(resolve => { changeAck = resolve; }));
    applyLook(changed, splitLook);
    const changing = changed._run();
    applyLook(changed, {color: b});
    changeAck(accepted(before[0]));
    await changing;
    changed.stop();
    assert.deepStrictEqual(before.map(w => w[2]), [0, 0]);
    assert.deepStrictEqual(before[1].slice(5, 8), b.rgb);
    const uniform = rig();
    const writes = transport(uniform);
    applyLook(uniform, {color: b});
    await uniform._run();
    uniform.stop();
    assert.strictEqual(writes.length, 1);
    assert.deepStrictEqual(writes[0].slice(2,8), [0, 1, b.bright].concat(b.rgb));
    const two = rig();
    two.lights.slice(10).forEach(l => { l.bus = 1; });
    applyLook(two, {color:a, lights:{'0.1':b, '1.11':b}});
    const buses = two._plan(0);
    assert.strictEqual(buses.length, 2);
    assert.ok(buses.every(it => it.opening && it.nad === 0));
    assert.notStrictEqual(buses[0].lights[0].bus, buses[1].lights[0].bus);
    const fromDark = rig();
    transition(fromDark, () => ({bright:0, rgb:[0,0,0]}), () => a);
    assert.strictEqual(fromDark.scene.kind, 'solid');
    const protectedCases = [
        l => { l.syncStart = false; },
        l => { l.lights[1].fault = true; },
        l => { l.lights[2].blind = true; },
        l => { l.carOwn('driver', light => light.nad === 4); },
        l => { l.overlay('door', light => light.nad === 5, () => b); },
        l => { l._last.set(l.lights[0], Object.assign({at:1000, hold:60}, b)); },
        l => { applyLook(l, {color:a, lights:{'0.1':{rgb:[0,0,0], bright:20}}}); },
        l => { applyLook(l, {color:a, lights:{'0.1':'car'}}); },
        l => { applyLook(l, {color:a, lights:{'0.1':Object.assign({anim:'breathing'}, b)}}); }
    ];
    for (const protect of protectedCases) {
        const safe = rig();
        applyLook(safe, splitLook);
        protect(safe);
        const plan = safe._plan(0);
        assert.ok(plan.length && plan.every(it => it.nad > 0), String(protect));
        safe.stop();
    }
    console.log('Ambient: uniform, split, 19 distinct, renewal, reply ordering, abort, handback, two buses, exclusions OK');
}
commonStart().catch(err => { console.error(err); process.exitCode = 1; });
