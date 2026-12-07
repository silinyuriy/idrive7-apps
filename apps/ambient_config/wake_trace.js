'use strict';
/* Passive wake timing. No vehicle I/O, timers, writes or brightness changes.
 * A positive BDC reply measures transport only, not when an LED lights up.
 * Scene/ownership changes must not be interpreted as physical synchronization.
 */
const key = (l) => l.bus + ':' + l.nad;
function eligible(lights, select) {
    return lights.filter(select).map(key).sort().filter((k,i,a)=>i===0||k!==a[i-1]);
}
class WakeTrace {
    constructor(reason, profile, now, expected) {
        this.reason=reason; this.profile=profile; this.start=now;
        this.initial=expected.slice(); this.expected=expected.slice();
        this.changed=false; this.acked=new Set(); this.restore=[null,null];
        this.first=null; this.last=null; this.refused=0; this.onAttempts=0;
    }
    map(expected) {
        if(this.expected.join()!==expected.join()) this.changed=true;
        this.expected=expected.slice();
    }
    elapsed(now) {return Number.isFinite(now)&&now>=this.start?Math.round(now-this.start):null;}
    record(w,reply,now) {
        const ms=this.elapsed(now);
        if(ms===null)return;
        const ok=Array.isArray(reply)||Buffer.isBuffer(reply)?reply[0]===0x6e:false;
        if(!ok){this.refused++;return;}
        if(w.off){
            const b=w.r&&w.r.bus;
            if((b===0||b===1)&&this.restore[b]===null)this.restore[b]=ms;
            return;
        }
        if(!w.frame||w.frame[2]===0||!w.lights||w.lights.length!==1)return;
        this.onAttempts++;
        const k=key(w.lights[0]);
        if(!this.expected.includes(k)||this.acked.has(k))return;
        this.acked.add(k);
        if(this.first===null)this.first=ms;
        this.last=ms;
    }
    lines(reason, now, bdc, kind, readiness) {
        const n=(v)=>v===null?'?':String(v);
        const count=this.expected.filter(k=>this.acked.has(k)).length;
        const code=typeof kind==='string'&&/^[0-9A-F]{6}$/.test(kind)?kind:'unknown';
        const address=Number.isInteger(bdc)&&bdc>=0&&bdc<=255?bdc.toString(16):'?';
        const profile=typeof this.profile==='string'&&/^[a-z0-9-]{1,60}$/.test(this.profile)?this.profile:'unknown';
        return [
            'wake trace '+this.reason+' '+profile+': BDC='+address+'/'+code+'; map='+this.initial.length+'->'+this.expected.length+'; changed='+Number(this.changed)+'; gate='+readiness+'; end='+reason,
            'wake trace ACK ms: release='+this.restore.map(n).join('/')+'; first='+n(this.first)+'; last='+n(this.last)+'; elapsed='+n(this.elapsed(now))+'; modules='+count+'/'+this.expected.length+'; failures='+this.refused+'; transport only'
        ];
    }
}
module.exports={WakeTrace,eligible};
