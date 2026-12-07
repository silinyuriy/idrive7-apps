'use strict';
const assert = require('assert');
const {candidates} = require('./voice_button_catalog.js');
const db = {interfaces:{
    'example.SteeringWheel':{serviceId:42,fields:{buttons:{dataRef:'MFLState',notifier:{id:32770},getter:{id:2}}}},
    'example.Controls':{serviceId:'0x0123',events:{keyPressed:{dataRef:'KeyEvent',id:32771}}},
    'example.VoiceControl':{serviceId:100,methods:{startRecognition:{id:5}}},
    'example.Audio':{serviceId:101,fields:{microphoneGain:{dataRef:'Number'}}},
    'example.Drive':{fields:{rpm:{dataRef:'Number'}}}},
    datatypes:{MFLState:{type:'struct',members:[{name:'state',dataRef:'ButtonKind'}]},
        ButtonKind:{type:'enum',items:{VOICE_BUTTON:2,VOLUME_UP:3}},
        KeyEvent:{type:'struct',extends:'BaseEvent',members:[]},
        BaseEvent:{type:'struct',members:[{name:'voiceKey',dataRef:'ButtonKind'}]}}};
let n=0;
function ok(v,s){assert.ok(v,s);n++;}
const rows=candidates(db);
ok(rows.length===2,'only wheel or input candidates, not general microphone audio');
const wheel=rows.find(r=>r.interface==='example.SteeringWheel');
ok(wheel.notifierId===32770&&wheel.getterId===2,'read-only field metadata');
ok(wheel.symbols.includes('VOICE_BUTTON'),'enum evidence');
ok(rows.find(r=>r.field==='keyPressed').symbols.includes('voiceKey'),'inherited type evidence');
ok(!rows.some(r=>r.interface==='example.Drive'),'unrelated data excluded');
db.datatypes.ButtonKind.extends='MFLState';ok(candidates(db).length===2,'cycle is bounded');
assert.throws(()=>candidates({}),/catalog/);n++;
console.log('voice catalog: '+n+' checks passed');
