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
const stockOrder = [4,3,6,5,1,8,7,10,9,12,11];
assert.deepStrictEqual(G.stock.map(c=>c.slot), stockOrder);
assert.deepStrictEqual(G.stock.map(c=>c.name), ['Бронзовый','Бронзовый – Белый','Оранжевый','Оранжевый – Белый',
    'Белый','Синий','Синий – Белый','Зеленый','Зеленый – Белый','Сиреневый','Сиреневый – Белый']);
for (let raw=1;raw<=12;raw++) {
    const n=G.stockNumber(raw);
    assert.strictEqual(n, raw===2 ? 5 : stockOrder.indexOf(raw)+1);
    assert.strictEqual(G.stockSlot(n-1,raw),raw);
}
assert.strictEqual(G.stockSlot(11,3),null);
assert.strictEqual(G.stockNumber(0),null);
assert.deepStrictEqual(G.stock[0].rgb,[255,0,153]);
assert.deepStrictEqual(G.stock[3].rgb,[255,0,0]);
assert.deepStrictEqual(G.stock.filter(c=>c.white).map(c=>c.slot),[3,7,9,11]);
assert.strictEqual(G.stockNumber(7),7); // observed blue with white
assert.strictEqual(G.stockSlot(5,7),8);
for (let raw=1;raw<=12;raw++) for (let dest=1;dest<=11;dest++) {
    const order=G.bindStock(stockOrder,raw,dest);
    if(raw<=2||dest===5) { assert.strictEqual(order,null); continue; }
    assert.strictEqual(G.stockNumber(raw,order),dest);
    assert.strictEqual(G.stockSlot(dest-1,2,order),raw);
    assert.strictEqual(G.stockSlot(4,2,order),2);
    assert.strictEqual(new Set(order).size,11);
    assert.deepStrictEqual(G.bindStock(order,raw,stockOrder.indexOf(raw)+1),stockOrder);
}
for (const bad of [false,null,{},'8',[1],stockOrder.slice().reverse(),stockOrder.map(()=>1)]) {
    assert.strictEqual(G.stockNumber(7,bad),7);
}
assert.deepStrictEqual(G.stock.map(c=>c.slot), stockOrder);
for (const bad of [0,1.3,12,NaN,null,-1]) assert.strictEqual(G.bindStock(null,7,bad),null);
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
        assert.strictEqual(frame.length, 19);
        assert(frame.every(it => it.nad && it.lights.length === 1));
        assert.deepStrictEqual(frame.slice(0,7).map(it=>it.nad).sort((a,b)=>a-b),accents);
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
console.log('Lights RU: 7 G30 schemes, 19 addresses, direct RGB, save and restore, layout checks OK');
