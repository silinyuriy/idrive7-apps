'use strict';
// Only a change in the BMW selector identifies a menu switch. The offset
// field is a separate signal, not a measurement of the brightness of LEDs.
const FIELD='statusBrightnessValueBrightnessOffsetAmbientePanoramicRoofInteriorLighting';
const MENU='statusMenuAmbientePanoramicRoofInteriorLighting';
function selector(v){
    if(v && typeof v==='object')v=v[MENU];
    if(typeof v!=='number' && typeof v!=='string')return null;
    const m=/^(?:FARBAUSWAHL_)?([1-9]|1[0-2])$/.exec(String(v));
    return m ? Number(m[1]) : null;
}
function decode(v){
    if(typeof v!=='string'||/^FARBAUSWAHL_/.test(v))return v;
    try{return JSON.parse(v);}catch(e){return null;}
}
function summarize(events){
    const sequence=[],distinct=new Set();
    let count=0,switches=0,brightnessSamples=0,brightnessTransitions=0;
    let last=null,level=null,gap=false;
    for(const row of events||[]){
        if(!Array.isArray(row)||!Number.isInteger(row[0])||row[0]<0||row[0]>300000)continue;
        if((row[1]==='capture' && /^worker (restarted|shutdown)/.test(row[2]))||
           (row[1]==='ambient.connection' && row[2]!=='available')){
            // The first sample on reconnect is a baseline again.
            if(count||brightnessSamples)gap=true;
            last=level=null;
            continue;
        }
        if(row[1]!=='ambient.statusAmbientLightInteriorColour')continue;
        const v=decode(row[2]),code=selector(v),b=v && typeof v==='object'?v[FIELD]:null;
        if(Number.isInteger(b)&&b>=0&&b<=254){
            brightnessSamples++;
            if(level!==null&&level!==b)brightnessTransitions++;
            level=b;
        }
        if(code===null)continue;
        count++;
        if(code===last)continue;
        if(last!==null)switches++;
        sequence.push({ms:row[0],code,baseline:last===null});
        distinct.add(code);
        last=code;
    }
    return {count,switches,distinct:distinct.size,sequence,brightnessSamples,brightnessTransitions,gap};
}
module.exports={summarize,FIELD,MENU,selector};
