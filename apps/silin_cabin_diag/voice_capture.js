'use strict';
/* A user-initiated, time-bounded read-only test. No input interception,
 * no speech recording, no writes, no link to the strobe.
 * Button enum values are recorded as observed, never inferred.
 */
const {PTT_IFACE,PTT_FIELD,PTT_MEMBER}=require('./catalog');
const MAX_MS=25000, SETUP_MS=10000, MAX_EVENTS=32;
function scalar(v,allowed){
    const raw=v&&typeof v==='object'?v[PTT_MEMBER]:v;
    if(Number.isInteger(raw)&&raw>=0&&raw<=255)return String(raw);
    if(typeof raw==='string'&&allowed.includes(raw))return raw;
    return 'unknown';
}
function capture(signals,ptt,notify,opts){
    const o=opts||{}, now=o.now||Date.now, later=o.setTimeout||setTimeout, cancel=o.clearTimeout||clearTimeout;
    let active=true,watch=null,timeout=null,at=null,events=[],last=null,overflow=false,ready=false;
    let resolve;const done=new Promise(r=>{resolve=r;});
    const shut=(s)=>{if(s&&typeof s.shutdown==='function')Promise.resolve().then(()=>s.shutdown()).catch(()=>{});};
    const emit=(phase)=>{try{notify(phase);}catch(e){}};
    function stop(why){
        if(!active)return;
        active=false;if(timeout!==null)cancel(timeout);timeout=null;
        const available=!!(watch&&watch.available);
        shut(watch);watch=null;
        const text=['live PTT read-only; end='+why+' ready='+Number(ready)+' available='+Number(available),
            'initial read and notifications; times relative to capture; no suppression',
            ...events.map(e=>'  '+e.ms+'ms '+e.value),'events='+events.length+' overflow='+Number(overflow)].join('\n')+'\n';
        resolve(text);
    }
    if(!ptt||!ptt.verified||!ptt.instance||!signals||typeof signals.watch!=='function'){
        stop('no-verified-instance');return {done,stop};
    }
    function observe(v){
        if(!active||!ready)return;
        const value=scalar(v,ptt.allowed||[]);
        if(value===last)return;
        last=value;
        if(events.length>=MAX_EVENTS){overflow=true;return;}
        const t=now();
        if(t<at)return;
        events.push({ms:Math.round(t-at),value});
    }
    emit('connecting');
    timeout=later(()=>stop('setup-timeout'),SETUP_MS);
    Promise.resolve().then(()=>signals.watch(PTT_IFACE,ptt.instance,{[PTT_FIELD]:observe},{warn(){},info(){}})).then(s=>{
        if(!active){shut(s);return;}
        watch=s;
        if(!s||s.error||!s.proxy){stop('subscription-unavailable');return;}
        cancel(timeout);ready=true;at=now();emit('recording');
        // One explicit initial getter, if supported. This does not transmit a
        // command to the button or voice assistant. Native watch callbacks
        // can arrive before this; avoid stale getter responses after an event.
        const proxy=s.proxy;
        if(typeof proxy.getValue==='function'){
            Promise.resolve().then(()=>proxy.getValue(PTT_FIELD,3000)).then(v=>{if(last===null)observe(v);},()=>{});
        }
        timeout=later(()=>stop('time-limit'),MAX_MS);
    },()=>stop('subscription-error'));
    return {done,stop};
}
module.exports={capture,scalar,MAX_MS,SETUP_MS,MAX_EVENTS};
