'use strict';
const assert=require('assert'),C=require('../../apps/silin_cabin_diag/catalog'),qr=require('../runtime/qr');
let n=0;function ok(v,s){assert.ok(v,s);n++;}
const db={interfaces:{
    'de.bmw.infotainment.KombiIF':{serviceId:10,fields:{
        statusNavigationDisplay:{dataRef:'NavigationDisplay',getter:{id:5},setter:{id:6}},
        statusSeatBeltWarningDisplay:{dataRef:'Warning',getter:{id:8},setter:{id:9}},
        statusSpeedLimitDisplay:{dataRef:'Speed',getter:{id:1}},
        statusVIN:{dataRef:'Text',getter:{id:2}}}},
    'de.bmw.infotainment.navigation.guiding.Guidance':{serviceId:20,fields:{
        guidingProvider:{dataRef:'Provider',getter:{id:4}},
        projectedGuidanceActive:{dataRef:'Boolean',getter:{id:5}},
        waypoints:{dataRef:'NavigationDisplay',getter:{id:7}},
        routePreviewTarget:{dataRef:'NavigationDisplay',getter:{id:8},setter:{id:9}}},
        methods:{cancelGuidance:{id:2},setNavigationDisplayTarget:{id:3,parameters:[{name:'target',dataRef:'NavigationDisplay'}]}}},
    'de.bmw.infotainment.account.UserAccount':{fields:{password:{dataRef:'Text',getter:{id:1}}}}},
    datatypes:{NavigationDisplay:{type:'enum',items:{INSTRUMENT_CLUSTER:1,HUD_DISPLAY:2}},
        Warning:{type:'enum',items:{WARNING_ON:1}},Speed:{type:'enum',items:{SPEED_DISPLAY:1}}}};
const txt=C.clusterAudit(db);
ok(txt.includes('statusNavigationDisplay')&&txt.includes('r=5 s=- w=6'),'potential independent presentation control metadata');
ok(txt.includes('routePreviewTarget')&&txt.includes('setNavigationDisplayTarget'),'potential native display destination methods');
ok(!txt.includes('statusSeatBeltWarningDisplay')&&!txt.includes('statusSpeedLimitDisplay'),'warnings excluded');
ok(!txt.includes('cancelGuidance')&&!txt.includes('guidingProvider')&&!txt.includes('projectedGuidanceActive')&&!txt.includes('waypoints'),'not route state or control');
ok(!txt.includes('statusVIN')&&!txt.includes('password'),'no private fields');
ok(txt.includes('metadata only; no commands'),'no claim of write support');
ok(C.clusterAudit({interfaces:{},datatypes:{}}).includes('NO_MATCH'),'absence explicitly bounded to schema');
const big={interfaces:{},datatypes:db.datatypes};
for(let i=0;i<100;i++)big.interfaces['de.bmw.infotainment.KombiIF'+i]=db.interfaces['de.bmw.infotainment.KombiIF'];
const limit=C.clusterAudit(big);
ok(limit.length<=1050&&limit.includes('candidates=100')&&/omitted=[1-9]/.test(limit),'bounded output and explicit omissions');
const pages=C.reportPages(limit,'cluster',qr.capacity(15,'M'));
ok(pages.length<=3,'at most 3 QR photos');
ok(pages.map(p=>p.toString('ascii').split('\n').slice(1).join('\n')).join('')===limit,'full emitted text reassembled');
ok(pages.every(p=>qr.encode(p,{version:15,ecl:'M'}).size===77),'actual QR encoder');
console.log('Cluster display schema audit: '+n+' checks passed (metadata fixtures; no vehicle writes)');
