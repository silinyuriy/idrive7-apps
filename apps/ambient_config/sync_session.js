'use strict';
// Manual, fail-closed UI for the stationary RGB trial. This module has no
// vehicle transport: it does not change any condition for writing to BDC.
const ARM_MS=20000;
function vehicleReason(s){
    if(s.panicked)return 'stop-all';
    if(!s.stateSeen)return 'vehicle-state-unknown';
    if(s.away)return 'vehicle-away';
    if(s.speedRaw===null||s.speedRaw===undefined||!Number.isFinite(s.speedAge)||s.speedAge<0||s.speedAge>3000)return 'speed-unknown';
    if(s.speedRaw!==0)return 'speed-nonzero';
    if(!s.gearAvailable)return 'gear-unknown';
    if(!s.gearP)return 'gear-not-p';
    if(!s.doorsAvailable)return 'doors-unknown';
    if(!s.doorsClosed)return 'doors-not-closed';
    if(!s.indicatorsAvailable)return 'indicators-unknown';
    if(!s.indicatorIdle)return 'indicators-not-idle';
    if(s.comfort)return 'other-ambient-owner';
    if(s.strobeEnabled)return 'strobe-enabled';
    if(s.strobeRunning)return 'strobe-running';
    return null;
}
class SyncSession {
    constructor(o){
        this.o=o;this.now=o.now||Date.now;
        this.setTimer=o.setTimer||setTimeout;this.clearTimer=o.clearTimer||clearTimeout;
        this.status='idle';this.reason=null;this.timer=null;this.until=0;
    }
    _note(kind,reason,begin){
        try{if(this.o.note)this.o.note(kind,reason,!!begin);}catch(e){}
    }
    _state(status,reason){
        this.status=status;this.reason=reason||null;this.o.change();
    }
    _clear(){if(this.timer!==null){this.clearTimer(this.timer);this.timer=null;}}
    _block(reason,phase){
        this._clear();this._note(phase||'blocked',reason);this._state('blocked',reason);
    }
    _check(){return this.o.vehicleReason()||this.o.writerReason();}
    arm(){
        if(this.status==='running'){this.o.cancel();this._note('cancel-request',null);return;}
        if(this.status==='armed'){this.exit();return;}
        this._clear();this._note('arm-attempt',null,true);
        const reason=this._check();
        if(reason){this._block(reason,'arm-blocked');return;}
        this.until=this.now()+ARM_MS;this._state('armed',null);this._note('armed',null);
        this.timer=this.setTimer(()=>{if(this.status==='armed')this._block('expired','expired');},ARM_MS);
    }
    exit(){
        if(this.status==='running'){this.o.cancel();this._note('cancel-request',null);return;}
        this._clear();this._note('exit',null);this._state('idle',null);
    }
    select(slot,scene){
        if(this.status==='idle')return false;
        if(this.status==='running'){this.o.cancel();this._note('cancel-request',null);return true;}
        // Blocked/expired/failed/completed trials always consume a favourite
        // press. Only an explicit exit restores the ordinary colour path.
        if(this.status!=='armed'){this._note('selection-ignored',this.reason||this.status);return true;}
        this._clear();
        const why=this.now()>=this.until?'expired':this._check()||(!this.o.sceneOk(scene)?'unsupported-favourite':null);
        if(why){this._block(why,'select-blocked');return true;}
        this._state('running',null);this._note('start',null);
        try{
            Promise.resolve(this.o.start(scene,slot+1)).then(result=>{
                const status=result&&result.status||'failed',reason=result&&result.reason||'unknown';
                this._note('result-'+status,reason);
                this._state(status,reason);
            },()=>{this._note('result-failed','exception');this._state('failed','exception');});
        }catch(e){this._note('result-failed','exception');this._state('failed','exception');}
        return true;
    }
}
module.exports={SyncSession,vehicleReason,ARM_MS};
