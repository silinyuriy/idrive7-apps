'use strict';
const assert=require('assert'),{Display}=require('../runtime/display');
const spec=require('../../apps/silin_cabin_diag/app.json'),screen=spec.screens[0];
assert.strictEqual(spec.version,'1.1.14');
assert.strictEqual(spec.autostart,true);
assert.strictEqual(spec.title,'BMW Diagnostics');
assert.strictEqual(screen.nativeChrome,true);
const state={screen,settings:{get:()=> 'full'}};
assert.strictEqual(Display.prototype.layout.call(state),'standard');
assert.strictEqual(Display.prototype.layout.call({screen:{},settings:state.settings}),'full');
assert.strictEqual(Display.prototype.layout.call({screen:{},settings:{get:()=> 'standard'}}),'standard');
assert.deepStrictEqual(screen.buttons.map(b=>b[0]),['BTN_QR_PREV','BTN_NEXT','BTN_MODE','BTN_REFRESH']);
assert.deepStrictEqual(screen.buttons.map(b=>b[1]),['Назад','Далее','Раздел','Запись / Стоп']);
for(const own of [false,true]){
    const d={screen,ownable:()=>own,labels:{},ownHidden:new Set()};
    assert.deepStrictEqual(Display.prototype.buttons.call(d).map(b=>b.id),screen.buttons.map(b=>b[0]));
}
console.log('Native title and four ordered navigation buttons: passed');
