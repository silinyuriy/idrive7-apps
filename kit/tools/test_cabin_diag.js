'use strict';
const assert=require('assert'), fs=require('fs'), vm=require('vm'), path=require('path');
const C=require('../../apps/silin_cabin_diag/catalog');
const qr=require('../runtime/qr');
let n=0;
function ok(x,msg){assert.ok(x,msg);n++;}
const db={interfaces:{
    'example.SteeringWheel':{serviceId:42,fields:{buttons:{dataRef:'MFLState',notifier:{id:32770},getter:{id:2}}}},
    'example.Controls':{serviceId:'0x0123',events:{keyPressed:{dataRef:'KeyEvent',id:32771}}},
    'example.VoiceControl':{serviceId:100,methods:{startRecognition:{id:5}}},
    'example.Audio':{serviceId:101,fields:{microphoneGain:{dataRef:'Number'}}},
    'de.bmw.infotainment.misc.ComfortFunctionIuK':{serviceId:55,fields:{ambientLightInteriorColour:{dataRef:'InteriorColour',setter:{id:7}},statusAmbientLightInteriorColour:{dataRef:'InteriorColour',getter:{id:8}}}},
    'example.VehicleCondition':{fields:{VehicleCondition:{dataRef:'Condition'}}},
    'example.UserAccount':{fields:{password:{dataRef:'Credential'}}}},
    datatypes:{MFLState:{type:'struct',members:[{name:'state',dataRef:'ButtonKind'}]},
        ButtonKind:{type:'enum',items:{VOICE_BUTTON:2,VOLUME_UP:3}},
        KeyEvent:{type:'struct',extends:'BaseEvent',members:[]},
        BaseEvent:{type:'struct',members:[{name:'voiceKey',dataRef:'ButtonKind'}]},
        InteriorColour:{type:'struct',members:[{name:'controlHueValueLayer1IndividualGroup',dataRef:'Hue'}]},
        Hue:{type:'enum',items:{SIGNAL_UNBEFUELLT:255}}, Credential:{items:{PASSWORD_VALUE:1}}}};
const voice=C.scan(db,'voice'),ambient=C.scan(db,'ambient');
ok(voice.includes('candidates=2 exported=2'),'voice button and control field only');
ok(voice.includes('VOICE_BUTTON=2')&&voice.includes('notify=32770'),'exact enum and notifier');
ok(voice.includes('voiceKey:ButtonKind'),'inherited member');
ok(!voice.includes('startRecognition')&&!voice.includes('microphoneGain')&&!voice.includes('PASSWORD'),'no speech control or credentials');
ok(ambient.includes('ambientLightInteriorColour')&&ambient.includes('set=7')&&ambient.includes('controlHueValueLayer1IndividualGroup'),'native palette metadata');
ok(ambient.includes('SIGNAL_UNBEFUELLT=255'),'enum value retained');
ok(ambient.includes('VehicleCondition'),'wake metadata');
ok(!ambient.includes('SteeringWheel')&&!ambient.includes('Credential'),'separate reports');
db.datatypes.ButtonKind.extends='MFLState';ok(C.scan(db,'voice').includes('candidates=2'),'cyclic reference bounded');
assert.throws(()=>C.scan({},'voice'),/SCHEMA/);n++;
const raw=Buffer.from(JSON.stringify(db)), fake=(failure,bytes)=>({openSync(file,mode){ok(file===C.PATH&&mode==='r','only fixed path read');if(failure)throw Object.assign(Error(failure),{code:failure});return 1;},fstatSync(){return{isFile:()=>true,size:bytes?bytes.length:raw.length};},readSync(fd,out,start,len,pos){return (bytes||raw).copy(out,start,pos,pos+len);},closeSync(){this.closed=true;}});
let io=fake();const report=C.readCatalog(io);ok(report.ok&&io.closed,'successful read closes file');
ok(C.readCatalog(fake('EACCES')).reason==='EACCES','permission denial explicitly reported');
ok(C.readCatalog(fake('ENOENT')).reason==='ENOENT','missing file explicitly reported');
ok(C.readCatalog(fake(null,Buffer.from('bad'))).reason==='JSON','invalid file handled');
io=fake();io.fstatSync=()=>({isFile:()=>true,size:C.MAX_BYTES+1});ok(C.readCatalog(io).reason==='SIZE'&&io.closed,'oversized input rejected before allocation');
const payload=report.set, cap=qr.capacity(15,'M'), pages=C.reportPages(payload,'set',cap);
ok(pages.length>=1&&pages.every(p=>p.length<=cap),'all pages fit QR');
ok(pages.map(p=>p.toString('ascii').split('\n').slice(1).join('\n')).join('')===payload,'complete ordered reassembly');
pages.forEach(p=>{const code=qr.encode(p,{version:15,ecl:'M'});ok(code.size===77,'real QR encoder');});
const many=Object.assign({},db,{interfaces:{}});
for(let i=0;i<30;i++)many.interfaces['example.SteeringWheel'+i]=db.interfaces['example.SteeringWheel'];
const limited=C.scan(many,'voice');ok(limited.includes('candidates=30 exported=12')&&limited.includes('omittedCandidates=18'),'limits are explicit');
async function uiTest(){
    let impl, clicks={}, frames=[], canvasCalls=[];
    const p=path.join(__dirname,'../../apps/silin_cabin_diag/main.js');
    const multi=Object.assign({},report,{set:report.set+'\n'+('fixture-only diagnostic text\n'.repeat(50))});
    const fakeCanvas={clear(){return this;},text(s){canvasCalls.push(s);},fillRect(){},textWidth(s,z){return s.length*z*0.6;},textScale:1};
    const context={require(name){if(name==='./kit/mgu')return{run(v){impl=v;}};if(name==='./kit/qr')return qr;if(name==='./catalog')return{readCatalog:()=>multi,reportPages:C.reportPages};if(name==='./voice_capture')return require('../../apps/silin_cabin_diag/voice_capture');if(name==='./page')return require('../../apps/silin_cabin_diag/page');throw Error(name);},setImmediate};
    vm.runInNewContext(fs.readFileSync(p,'utf8'),context);
    await impl.start({ui:{onClick(k,fn){clicks[k]=fn;},image(k,cv){frames.push(k);return Promise.resolve();}},theme:()=>({bg:'#000',text:'#fff',dim:'#ccc'}),canvas:()=>fakeCanvas,loop(){},onLayout(){}});
    ok(canvasCalls.some(s=>s.includes('Нажмите')),'user explicitly initiates read');
    clicks.BTN_REFRESH();await new Promise(r=>setImmediate(()=>setImmediate(r)));ok(canvasCalls.includes('Кнопка SET')&&canvasCalls.some(s=>s.startsWith('QR 1 из')),'SET QR page drawn');
    await clicks.BTN_NEXT();ok(canvasCalls.some(s=>s.startsWith('QR 2 из')),'next native button');
    await clicks.BTN_QR_PREV();ok(canvasCalls.filter(s=>s.startsWith('QR 1 из')).length>=2,'previous native button returns to first page');
    await clicks.BTN_MODE();ok(canvasCalls.includes('Приборная панель'),'cluster section selected independently');
    await clicks.BTN_MODE();ok(canvasCalls.includes('Штатные цвета'),'third independent read-only diagnostic');
    await clicks.BTN_MODE();ok(canvasCalls[canvasCalls.length-2]!==undefined&&canvasCalls.includes('Кнопка SET'),'cycle returns to SET');
    ok(frames.length>=5,'native image rendered');
    console.log('Cabin diagnostic: '+n+' checks passed (fixture and mock UI, no MGU access)');
}
uiTest().catch(e=>{console.error(e.stack);process.exitCode=1;});
