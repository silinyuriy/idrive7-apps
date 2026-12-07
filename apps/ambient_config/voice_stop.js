'use strict';
// A supplemental stop-only input; never starts lamps or controls the assistant.
const fs=require('fs');
const IFACE='de.bmw.infotainment.controlelements.SteeringWheelPushButton';
const FIELD='statusPTTButton1', MEMBER='operationPushButtonPTTSteeringWheel';
const CATALOG='/etc/oap/someip/someip-interfaces.json';
function resolve(db){
    const i=db&&db.interfaces&&db.interfaces[IFACE],f=i&&i.fields&&i.fields[FIELD];
    if(!f||Number(i.serviceId)!==46341||Number(f.getter&&f.getter.id)!==4||Number(f.notifier&&f.notifier.id)!==32772)return null;
    const instances=db.instanceIDs&&db.instanceIDs[IFACE];
    const keys=instances?Object.keys(instances).filter(k=>instances[k]!==null&&instances[k]!==undefined&&instances[k]!==false):[];
    if(keys.length!==1||!/^[A-Za-z0-9_.-]{1,80}$/.test(keys[0]))return null;
    const types=db.datatypes||{},wrap=types[f.dataRef||f.typeRef];
    const member=wrap&&Array.isArray(wrap.members)&&wrap.members.find(m=>m.name===MEMBER);
    let ref=member&&(member.dataRef||member.typeRef), type, seen=new Set();
    while(ref&&!seen.has(ref)&&seen.size<8){seen.add(ref);type=types[ref];if(!type||type.items)break;ref=type.dataRef||type.baseType||type.extends;}
    const valid=new Map(), codes=new Set();
    if(type&&type.items)Object.keys(type.items).forEach(name=>{
        if(!/^[A-Za-z0-9_]{1,100}$/.test(name)||/invalid|unknown|error|unbefuellt|uninitialized|not.?available|reserved|signal_/.test(name.toLowerCase()))return;
        const item=type.items[name],raw=item&&typeof item==='object'?item.value:item;
        if(raw===null||raw===undefined||typeof raw==='boolean'||raw==='')return;
        const n=Number(raw);if(!Number.isInteger(n)||n<0||n>255)return;
        valid.set(name,n);codes.add(n);
    });
    if(codes.size<2)return null;
    return {instance:keys[0],decode(v){
        const raw=v&&typeof v==='object'?v[MEMBER]:v;
        return typeof raw==='string'?(valid.has(raw)?valid.get(raw):null):typeof raw==='number'&&codes.has(raw)?raw:null;
    }};
}
function read(io){
    const f=io||fs,s=f.statSync(CATALOG);if(!s.isFile()||s.size<=0||s.size>24*1024*1024)return null;
    return resolve(JSON.parse(f.readFileSync(CATALOG,'utf8')));
}
function handler(strobe,decode,log,enabled){
    let last=null;
    return v=>{
        if(!enabled()){last=null;return;}
        const value=decode(v);if(value===null){last=null;return;}
        const previous=last;last=value;
        // First observation establishes a baseline. Duplicate, unknown, and
        // unsupported values never trigger. Any verified state transition
        // during strobe is a conservative stop, not an inferred press code.
        if(previous!==null&&previous!==value&&strobe.running==='strobe'){
            strobe.stop();
            log.info('strobe: stopped by voice-button state change');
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
