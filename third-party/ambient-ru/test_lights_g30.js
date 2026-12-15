// SPDX-License-Identifier: GPL-3.0-only
'use strict';
const assert = require('assert'), path = require('path');
const load = name => require(path.resolve(process.argv[2], name));
const G = load('g30'), S = load('scenes'), LK = load('looks'), lin = load('lin'), Lights = load('lights').Lights;
const known = require('../../kit/tools/fixtures/ambient_sync_trace_20261208.json').requests[0][7]
    .map((loc,i) => Object.assign(lin.place(loc), {bus:0, nad:i + 1})).sort((a,b) => a.y - b.y);
const cabin = new Lights({known, diag: {}, log: {info(){},warn(){}}});
const expected = [['00ffa0','ff00ff'],['ffb300','0000ff'],['ff0000','005f66'],['ffb300','702963'],
    ['70ffe5','753cff'],['ffa347','ca2855'],['ffd700','007a4d']];
assert(G.matches(known));
for (const bad of [[], lin.sample(), known.slice(1), known.slice(1).concat(known[1])]) assert(!G.matches(bad));
for (const bad of [{bus:1},{nad:27},{loc:0},{blind:true}]) {
    assert(!G.matches([Object.assign({},known[0],bad)].concat(known.slice(1))));
}
assert(!G.make(-1,100) && !G.make(expected.length,80));
assert.strictEqual(G.pairs.length, expected.length);
assert.strictEqual(G.pairs[0][0], 'Мятный / Розовый');
const accents = [3,6,9,12,15,16,18];
const hex = rgb => Buffer.from(rgb).toString('hex');
for (const decor of ['lower','upper']) {
    S.setDecor(decor);
    for (let i=0;i<expected.length;i++) {
        const scene = G.make(i,80);
        const saved = LK.of('Test', scene, {}, {});
        const restored = LK.clean(JSON.parse(JSON.stringify([saved])))[0];
        assert(LK.same(restored,scene,{},{}));
        assert(!LK.same(restored,Object.assign({},scene,{g30:false}),{},{}));
        cabin.scene = restored.scene;
        const frame = cabin._plan(0);
        assert.strictEqual(frame.length, 13);
        assert.strictEqual(frame[0].lights.length,19);
        assert.deepStrictEqual(frame[0].want.rgb,scene.upper.rgb);
        assert.strictEqual(frame[0].nad,0);
        assert.deepStrictEqual(frame.slice(1).map(it=>it.nad).sort((a,b)=>a-b),[1,2,4,5,7,8,10,11,13,14,17,19]);
        const result = {};
        frame.forEach(it => it.lights.forEach(l => {result[l.nad]=it.want;}));
        for (const l of known) {
            assert.strictEqual(hex(result[l.nad].rgb),expected[i][accents.includes(l.nad)?0:1]);
            assert.strictEqual(result[l.nad].bright,80);
            assert.deepStrictEqual(S.lightAt(scene,l,0),result[l.nad]);
        }
    }
}
const ordinary = G.make(0,70);
delete ordinary.g30;
assert.strictEqual(S.lightAt(ordinary,{part:'lower',loc:12},0),ordinary.lower);
console.log('Lights RU: 7 G30 schemes, 19 addresses, grouped frame, save and restore, layout checks OK');
