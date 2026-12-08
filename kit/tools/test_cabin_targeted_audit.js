'use strict';
const assert=require('assert'),C=require('../../apps/silin_cabin_diag/catalog'),qr=require('../runtime/qr');
const iface='de.bmw.infotainment.controlelements.SteeringWheelPushButton';
const db={interfaces:{
 [iface]:{serviceId:42,fields:{statusSetButton:{getter:{id:5},notifier:{id:32775},dataRef:'Button'},statusPTTButton1:{getter:{id:4},dataRef:'Voice'},statusMultifunctionButton:{notifier:{id:32776},dataRef:'Many'}},methods:{setCruiseSpeed:{id:7}}},
 'de.bmw.infotainment.cruise.Control':{fields:{statusCruiseSpeed:{getter:{id:8},dataRef:'Speed'}}},
 'de.bmw.infotainment.misc.ComfortFunctionIuK':{fields:{ambientLightInteriorColour:{setter:{id:10},dataRef:'RGB'},ambientLightUserSetting:{getter:{id:11},dataRef:'Palette'},statusAmbientLightInteriorColour:{getter:{id:12},dataRef:'RGB'}}},
 'de.bmw.body.interiorillumination.AmbientLight':{fields:{statusColourLibrary:{getter:{id:2},dataRef:'Palette'},statusBattery:{getter:{id:3}}}}
 },instanceIDs:{[iface]:{'1':1}},datatypes:{Button:{members:[{name:'operationPushButtonSetSteeringWheel',dataRef:'Key'}]},Key:{items:{SET_TASTER_GEDRUECKT:1,KEINE_AKTION:0,SIGNAL_UNGUELTIG:3}},Voice:{items:{VOICE_BUTTON:1}},Many:{items:Object.assign({},...Array.from({length:140},(_,i)=>({['AAA_'+i]:i})),{SET_TASTER:200})},Speed:{},RGB:{members:[{name:'controlHueValueLayer1IndividualGroup',dataRef:'Byte'}]},Palette:{items:{ENSEMBLE_1:1,ENSEMBLE_2:2}}}};
const s=C.targetedAudit(db,'set'),p=C.targetedAudit(db,'palette');
assert(s.includes('statusSetButton')&&s.includes('SET_TASTER_GEDRUECKT=1')&&s.includes('inst=1'));
assert(s.includes('statusMultifunctionButton')&&s.includes('SET_TASTER=200'));
assert(!s.includes('statusCruiseSpeed')&&!s.includes('setCruiseSpeed')&&!s.includes('statusPTTButton1'));
assert(p.includes('ambientLightInteriorColour')&&p.includes('statusColourLibrary')&&p.includes('ENSEMBLE_1=1'));
assert(!p.includes('statusBattery')&&!p.includes('statusSetButton'));
assert(C.targetedAudit({interfaces:{},datatypes:{}},'set').includes('NO_MATCH'));
for(const [mode,report] of [['set',s],['palette',p]]){
 assert(report.includes('metadata only')&&report.includes('omitted='));
 const pages=C.reportPages(report,mode,qr.capacity(15,'M'));
 assert(pages.every(b=>qr.encode(b,{version:15,ecl:'M'}).size===77));
 assert.strictEqual(pages.map(b=>b.toString('ascii').split('\n').slice(1).join('\n')).join(''),report);
}
const big={interfaces:{},datatypes:db.datatypes};
for(let i=0;i<100;i++)big.interfaces['de.bmw.infotainment.SteeringWheel'+i]=db.interfaces[iface];
const bounded=C.targetedAudit(big,'set');assert(bounded.length<2750&&/omitted=[1-9]/.test(bounded));
console.log('Targeted SET / palette: physical-input discrimination, late enum, bounded reports and QR integrity passed');
