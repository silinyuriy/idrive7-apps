'use strict';
/* Read-only, foreground-only schema inspection. No bus, diagnostic,
 * coding or control connection; no logs of vehicle values or speech.
 * All exported strings come from interface/type names, numeric IDs and enums.
 */
const fs = require('fs');
const crypto = require('crypto');
const PATH = '/etc/oap/someip/someip-interfaces.json';
const MAX_BYTES = 24 * 1024 * 1024;
const VOICE = /voice|speech|sds|sprach|ptt|push.?to.?talk|microphon/i;
const INPUT = /button|key|switch|press|control.?element|steering.?wheel|multifunction|mfl|bedien|taste/i;
const WHEEL = /steering.?wheel|multifunction|mfl|lenkrad/i;
const LIGHT = /ambient|ambiente|interior.*light|innenlicht|colour.*layer|color.*layer|hue.*layer/i;
const SECRET = /password|credential|token|telephoneNumber|phoneNumber|userAccount|vinNumber|privateKey/i;
const safe = (s) => typeof s === 'string' && /^[A-Za-z0-9_.$:<>/\[\]-]{1,160}$/.test(s) && !SECRET.test(s) ? s : null;
const obj = (o) => o && typeof o === 'object' && !Array.isArray(o);
function num(n) {
    if (Number.isSafeInteger(n) && n >= -2147483648 && n <= 4294967295) return String(n);
    if (typeof n === 'string' && /^(?:-?[0-9]{1,10}|0x[0-9a-f]{1,8})$/i.test(n)) return n;
    return '-';
}
function id(v) { return num(obj(v) ? v.id : v); }
function fields(db, ref, seen, out, depth) {
    if (!safe(ref) || seen.has(ref) || depth > 7 || out.size >= 100) return;
    seen.add(ref); out.add(ref);
    const d = Object.prototype.hasOwnProperty.call(db.datatypes, ref) && db.datatypes[ref];
    if (!obj(d)) return;
    if (obj(d.items)) {
        const keys = Object.keys(d.items).filter(k => safe(k));
        // Put voice/lighting symbols before generic enum entries in the limited report.
        keys.sort((a,b) => Number(VOICE.test(b)||LIGHT.test(b)) - Number(VOICE.test(a)||LIGHT.test(a)) || a.localeCompare(b));
        for (const k of keys) {
            if (out.size >= 100) break;
            const v=d.items[k];
            out.add(k + '=' + num(obj(v) ? v.value : v));
        }
    }
    const members = Array.isArray(d.members) ? d.members : [];
    for (const m of members) {
        if (!obj(m) || out.size >= 100) continue;
        const name = safe(m.name), type = safe(m.dataRef);
        if (name) out.add(name + (type ? ':'+type : ''));
        fields(db,m.dataRef,seen,out,depth+1);
    }
    for (const k of ['dataRef','elementDataRef','baseType','extends']) fields(db,d[k],seen,out,depth+1);
}
function symbols(db,f) {
    const out=new Set(), seen=new Set(), refs=[f.dataRef,f.typeRef,f.elementDataRef];
    for (const key of ['parameters','arguments','members']) {
        const p=f[key];
        if (!p || typeof p !== 'object') continue;
        for (const k of Object.keys(p).slice(0,128)) {
            const v=p[k]; if (!obj(v)) continue;
            const name=safe(v.name)||safe(k), type=safe(v.dataRef)||safe(v.typeRef);
            if(name&&type) out.add(name+':'+type);
            refs.push(v.dataRef,v.typeRef);
        }
    }
    for(const ref of refs) fields(db,ref,seen,out,0);
    return Array.from(out);
}
function scan(db, mode) {
    if(!obj(db)||!obj(db.interfaces)||!obj(db.datatypes)) throw Error('SCHEMA');
    const rows=[];
    for(const name of Object.keys(db.interfaces).sort()){
        if(!safe(name)) continue;
        const iface=db.interfaces[name];
        if(!obj(iface)) continue;
        for(const kind of ['fields','events','methods']){
            if(mode==='voice' && kind==='methods') continue; // input event/field candidates only
            const group=iface[kind];
            if(!obj(group)) continue;
            for(const field of Object.keys(group).sort()){
                const f=group[field];
                if(!safe(field)||!obj(f)) continue;
                // Fast prefilter: avoid traversing thousands of unrelated interface types.
                const direct=name+' '+field+' '+String(f.dataRef||'')+' '+String(f.typeRef||'');
                if(mode==='voice'&&!INPUT.test(direct)&&!VOICE.test(direct)&&!WHEEL.test(direct)) continue;
                if(mode==='ambient'&&!LIGHT.test(direct)&&!/VehicleCondition|DoorsWindowsRoofMirrors/.test(name)) continue;
                const types=symbols(db,f), words=direct+' '+types.join(' ');
                let score=0;
                if(mode==='voice'){
                    if(!(VOICE.test(words)&&INPUT.test(words))&&!(WHEEL.test(words)&&INPUT.test(words))) continue;
                    score=8*Number(VOICE.test(words))+5*Number(VOICE.test(field))+4*Number(WHEEL.test(words))+3*Number(INPUT.test(field))+2*Number(kind==='events'||f.notifier!==undefined);
                }else{
                    const native=name==='de.bmw.infotainment.misc.ComfortFunctionIuK';
                    const wake=/VehicleCondition|DoorsWindowsRoofMirrors/.test(name)&&/VehicleCondition|CentralLockingSystemAndPanelStatus/i.test(field);
                    if(!LIGHT.test(words)&&!wake) continue;
                    score=20*Number(native)+12*Number(/^(?:status)?AmbientLightInteriorColour$/i.test(field))+5*Number(/hue|layer|ambient/i.test(field))+2*Number(wake);
                }
                rows.push({name,kind,field,svc:id(iface.serviceId),id:id(f.id),get:id(f.getter),notify:id(f.notifier),set:id(f.setter),types,score});
            }
        }
    }
    rows.sort((a,b)=>b.score-a.score||(a.name+'.'+a.field).localeCompare(b.name+'.'+b.field));
    const maxRows=mode==='voice'?12:10;
    const selected=rows.slice(0,maxRows);
    // Compact deterministic report; only metadata, never raw values. Each
    // selected row carries the highest-ranked type/member evidence first.
    const lines=['schema=1 mode='+mode+' candidates='+rows.length+' exported='+selected.length,
        'catalog metadata only; candidate does not prove live signal or supported write'];
    selected.forEach((r,i)=>{
        lines.push((i+1)+') '+r.name+' '+r.kind+'.'+r.field);
        lines.push('svc='+r.svc+' id='+r.id+' get='+r.get+' notify='+r.notify+' set='+r.set);
        const wanted=r.types.slice().sort((a,b)=> {
            const relevant=(s)=> mode==='voice'?Number(VOICE.test(s))*3+Number(WHEEL.test(s))*2+Number(INPUT.test(s)):Number(LIGHT.test(s))*3+Number(/layer|hue|colour|color|brightness|mode/i.test(s));
            return relevant(b)-relevant(a);
        });
        // Keep individual symbols intact; bounded evidence with explicit omission count.
        let used=0,shown=0;
        for(const s of wanted){
            if(used+s.length+1>360) continue;
            lines.push('  '+s);used+=s.length+1;shown++;
        }
        if(shown<wanted.length) lines.push('  omittedSymbols='+String(wanted.length-shown));
    });
    if(rows.length>selected.length) lines.push('omittedCandidates='+String(rows.length-selected.length));
    if(!selected.length) lines.push('NO_MATCH; no signal identity inferred');
    return lines.join('\n')+'\n';
}
function readCatalog(io) {
    const f=io||fs;
    let fd;
    try{
        fd=f.openSync(PATH,'r');
        const s=f.fstatSync(fd);
        if(!s.isFile()||!Number.isSafeInteger(s.size)||s.size<=0||s.size>MAX_BYTES) throw Error('SIZE');
        const b=Buffer.alloc(s.size);let pos=0;
        while(pos<b.length){const n=f.readSync(fd,b,pos,b.length-pos,pos);if(!Number.isSafeInteger(n)||n<=0||n>b.length-pos)throw Error('READ');pos+=n;}
        if(f.fstatSync(fd).size!==b.length)throw Error('CHANGED');
        let db;try{db=JSON.parse(b.toString('utf8'));}catch(e){throw Error('JSON');}
        return {ok:true,voice:scan(db,'voice'),ambient:scan(db,'ambient')};
    }catch(e){
        const reason=['EACCES','EPERM','ENOENT','SIZE','READ','CHANGED','JSON','SCHEMA'].indexOf(e.code||e.message)>=0 ? e.code||e.message:'UNAVAILABLE';
        return {ok:false,reason,voice:'catalog unavailable: '+reason+'\n',ambient:'catalog unavailable: '+reason+'\n'};
    }finally{if(fd!==undefined)try{f.closeSync(fd);}catch(e){}}
}
function reportPages(text, mode, capacity) {
    // All report output is ASCII; avoid splitting Unicode or inventing a
    // shortened report. Header + payload, reconstruct in page order.
    if(!/^[\x20-\x7e\n]*$/.test(text))throw Error('non-ASCII report');
    const digest=crypto.createHash('sha256').update(text,'ascii').digest('hex').slice(0,16);
    const head=(i,n)=>'MGUCABIN1 '+mode+' '+digest+' '+i+'/'+n+'\n';
    const room=capacity-head(999,999).length;
    if(room<40)throw Error('QR capacity');
    const count=Math.max(1,Math.ceil(text.length/room));
    if(count>999)throw Error('report too large');
    return Array.from({length:count},(_,i)=>Buffer.from(head(i+1,count)+text.slice(i*room,(i+1)*room),'ascii'));
}
module.exports={PATH,MAX_BYTES,scan,readCatalog,reportPages};
