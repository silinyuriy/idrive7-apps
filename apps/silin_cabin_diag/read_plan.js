'use strict';
const base=require('./record_plans');
let expansion={schema:1,expanded:false,reason:'no unit-specific plan',omitted:[]};
try{const p=require('./diagnostic-plan.json');if(p&&p.schema===1)expansion=p;}catch(e){}
function plans(){
    if(!expansion.expanded||!expansion.plans)return base;
    const out={};
    for(const mode of ['set','cluster','palette']){
        const rows=expansion.plans[mode];
        if(!Array.isArray(rows)||rows.length>6)return base;
        if(!rows.every(r=>r&&/^[A-Za-z][A-Za-z0-9_]{0,100}$/.test(r.tag)&&/^de\.bmw\.[A-Za-z0-9_.]{1,200}$/.test(r.iface)&&/^[A-Za-z0-9_]{1,100}$/.test(r.instance)&&Array.isArray(r.fields)&&r.fields.length<=40&&r.fields.every(n=>/^[A-Za-z][A-Za-z0-9_]{0,100}$/.test(n))))return base;
        out[mode]=rows;
    }
    return out;
}
module.exports={plans:plans(),expansion};
