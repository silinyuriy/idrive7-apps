'use strict';
const assert=require('assert'),C=require('../../apps/silin_cabin_diag/catalog'),qr=require('../runtime/qr'),zlib=require('zlib'),crypto=require('crypto');
function unpack(report){
    const parts=report.split('\n\n');assert.strictEqual(parts.length,2);
    const raw=zlib.inflateRawSync(Buffer.from(parts[1].trim(),'base64'));
    assert(parts[0].includes('rawBytes='+raw.length));
    assert(parts[0].includes('rawSha256='+crypto.createHash('sha256').update(raw).digest('hex')));
    return raw.toString('ascii');
}
const iface='de.bmw.infotainment.navigation.guiding.Guidance';
const db={interfaces:{[iface]:{serviceId:64282,fields:{
 junction3dViewInKombiEnabled:{dataRef:'Boolean',getter:{id:35},notifier:{id:32794},setter:{id:36}},
 visualizationInKombiNonNaviEnabled:{dataRef:'Boolean',getter:{id:37},notifier:{id:32795},setter:{id:38}},
 seatBeltWarningDisplay:{dataRef:'Warning',getter:{id:1}},
}}},datatypes:{Boolean:{type:'boolean'},NavigationDisplay:{items:{KOMBI_NAVIGATION:1,HUD_DISPLAY:2}},Warning:{items:{WARNING_ON:1}}},instanceIDs:{[iface]:{'Main_Instance':1}}};
for(let i=0;i<47;i++)db.interfaces[iface].fields['navigationDisplaySetting'+i]={dataRef:'NavigationDisplay',getter:{id:200+i},setter:{id:300+i}};
const legacy=C.clusterAudit(db);assert(legacy.includes('candidates=49')&&/omitted=[1-9]/.test(legacy));
const packed=C.clusterFollowUp(db),raw=unpack(packed);
assert(raw.includes('candidates=49')&&raw.includes('exported=49 omitted=0'));
for(let i=0;i<47;i++)assert(raw.includes('fields.navigationDisplaySetting'+i+' svc='));
assert(raw.includes('junction3dViewInKombiEnabled svc=64282 inst=Main_Instance r=35 s=32794 w=36 previous=1'));
assert(raw.includes('visualizationInKombiNonNaviEnabled svc=64282 inst=Main_Instance r=37 s=32795 w=38 previous=1'));
assert(raw.includes('KOMBI_NAVIGATION=1')&&raw.includes('refs=Boolean'));
assert(!raw.includes('seatBeltWarningDisplay'));
assert(packed.length<raw.length);
const pages=C.reportPages(packed,'cluster',qr.capacity(15,'M'));
assert(pages.every(b=>qr.encode(b,{version:15,ecl:'M'}).size===77));
assert.strictEqual(pages.map(b=>b.toString('ascii').split('\n').slice(1).join('\n')).join(''),packed);
assert.strictEqual(unpack(pages.map(b=>b.toString('ascii').split('\n').slice(1).join('\n')).join('')),raw);
assert(unpack(C.clusterFollowUp({interfaces:{},datatypes:{}})).includes('NO_MATCH'));
console.log('Complete cluster follow-up: all 49 fixture candidates, exact ids, checksum, compression and QR round-trip passed; no vehicle writes');
