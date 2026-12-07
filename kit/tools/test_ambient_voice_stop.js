'use strict';
const assert = require('assert');
const {voiceStop} = require('../../apps/ambient_config/voice_stop.js');
const {indicatorStop} = require('../../apps/ambient_config/lever.js');
let n=0, stopped=0;
const strobe={running:null,stop(){stopped++;}};
const stop=voiceStop(strobe);
const event=(sequence,extra)=>Object.assign({button:'voice',action:'press',consumed:true,sequence},extra);
function ok(v,label){assert.ok(v,label);n++;}
ok(!stop(event(1))&&stopped===0,'inactive never starts/stops');
strobe.running='strobe';
ok(!stop(event(2,{consumed:false}))&&stopped===0,'passive event cannot claim consumption');
ok(!stop(event(2,{button:'volume'}))&&stopped===0,'other buttons ignored');
ok(!stop(event(2,{action:'release'}))&&stopped===0,'release never stops');
ok(stop(event(2))&&stopped===1,'verified press stops');
ok(!stop(event(2))&&stopped===1,'duplicate ignored');
ok(!stop(event(1))&&stopped===1,'out of order ignored');
ok(!stop(event(3,{sequence:NaN})),'invalid sequence');
for(const mode of ['show','learn','sequence','stealth']){
    strobe.running=mode;ok(!stop(event(3+n)),'other mode unchanged: '+mode);
}
strobe.running='strobe';
const old=indicatorStop(strobe);
ok(old('left')&&stopped===2,'existing indicator path intact');
ok(stop(event(100))&&stopped===3,'later valid voice event uses same stop');
console.log('voice-stop contract: '+n+' checks passed (simulated consumed input only)');
