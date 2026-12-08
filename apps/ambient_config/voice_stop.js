'use strict';
// A supplemental stop-only input; never starts lamps or controls the assistant.
const fs=require('fs');
const IFACE='de.bmw.infotainment.controlelements.SteeringWheelPushButton';
const FIELD='statusPTTButton1', MEMBER='operationPushButtonPTTSteeringWheel';
const CATALOG='/etc/oap/someip/someip-interfaces.json';
// Exact enum recovered from the owner's complete QR report; no guessing.
const STATES=Object.freeze({KEINE_AKTION:0,PTT_MINUS_TASTER_GEDRUECKT:1,PTT_MINUS_TASTER_BERUEHRT:2,SIGNAL_UNGUELTIG:3});
function resolve(db){
    const i=db&&db.interfaces&&db.interfaces[IFACE],f=i&&i.fields&&i.fields[FIELD];
    if(!f||Number(i.serviceId)!==46341||Number(f.getter&&f.getter.id)!==4||Number(f.notifier&&f.notifier.id)!==32772)return null;
    const instances=db.instanceIDs&&db.instanceIDs[IFACE];
    const keys=instances?Object.keys(instances).filter(k=>instances[k]!==null&&instances[k]!==undefined&&instances[k]!==false):[];
    if(keys.length!==1||keys[0]!=='1')return null;
    const types=db.datatypes||{},wrap=types[f.dataRef||f.typeRef];
    const member=wrap&&Array.isArray(wrap.members)&&wrap.members.find(m=>m.name===MEMBER);
    let ref=member&&(member.dataRef||member.typeRef), type, seen=new Set();
    while(ref&&!seen.has(ref)&&seen.size<8){seen.add(ref);type=types[ref];if(!type||type.items)break;ref=type.dataRef||type.baseType||type.extends;}
    if(!type||!type.items||!Object.keys(STATES).every(name=>{
        const item=type.items[name],raw=item&&typeof item==='object'?item.value:item;
        return raw!==null&&raw!==undefined&&raw!==''&&typeof raw!=='boolean'&&Number(raw)===STATES[name];
    }))return null;
    return {instance:keys[0],decode(v){
        const raw=v&&typeof v==='object'?v[MEMBER]:v;
        const n=typeof raw==='string'&&Object.prototype.hasOwnProperty.call(STATES,raw)?STATES[raw]:raw;
        return typeof n==='number'&&(n===0||n===1||n===2)?n:null;
    }};
}
function read(io){
    const f=io||fs,s=f.statSync(CATALOG);if(!s.isFile()||s.size<=0||s.size>24*1024*1024)return null;
    return resolve(JSON.parse(f.readFileSync(CATALOG,'utf8')));
}
function handler(strobe,decode,log,enabled){
    let neutral=false, down=false;
    return v=>{
        if(!enabled()){neutral=false;down=false;return;}
        const value=decode(v);
        if(value===null){neutral=false;down=false;return;}
        if(value===0){neutral=true;down=false;return;}
        // Touch is not a press and is not proof of release.
        if(value!==1||!neutral||down)return;
        down=true;
        if(strobe.running==='strobe'){
            strobe.stop();
            log.info('strobe: stop requested by verified voice-button press');
        }
    };
}
async function watch(signals,strobe,log,enabled){
    let schema;try{schema=read();}catch(e){schema=null;}
    if(!schema){log.warn('voice-button stop: exact schema unavailable');return null;}
    const sub=await signals.watch(IFACE,schema.instance,{[FIELD]:handler(strobe,schema.decode,log,enabled)},log);
    if(!sub||sub.error||!sub.proxy){if(sub&&sub.shutdown)await sub.shutdown();log.warn('voice-button stop: read subscription unavailable');return null;}
    return sub;
}
module.exports={resolve,handler,watch,IFACE,FIELD,MEMBER};
