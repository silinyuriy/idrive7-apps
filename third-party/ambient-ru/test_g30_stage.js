// SPDX-License-Identifier: GPL-3.0-only
'use strict';
// Offline G30 staging. No garage_app, diagnostic proxy or timers.
const assert = require('assert');
const path = require('path');
const dir = path.resolve(process.argv[2]);
const G = require(path.join(dir,'g30'));
const Lin = require(path.join(dir,'lin'));
const Start = require(path.join(dir,'g30_start'));
const locs = [15,13,12,18,17,16,8,6,5,11,10,9,1,29,23,21,22,19,3];

async function run(pair, fault) {
    const scene = G.make(pair,70);
    const live = locs.map(() => [50,30,20,10]);
    const lights = locs.map((loc,i) => ({loc,bus:0,nad:i+1}));
    let now = 100, missing = false, checks = 0, probes = 0, busy = 0;
    const accepted = [], events = [];
    const out = {scene, lights, autoStart:true, _startPending:true, _startId:1,
        _last:new Map(), _own:new Set(), _overs:new Map(), _sentNow:new Set(),
        _cmds:[], _release:[], _openDoors:[], _times:[], writes:0,
        bdc:Lin.BDC, _groupChange:{scene,previous:null,arrival:true}, startGate:()=>null,
        log:{warn(){},info(){}}, emit:(key,s,reason)=>events.push([key,reason]),
        listenerCount:()=>0, now:()=>now, sleep:async ms=>{now+=ms;},
        at:l=>G.colour(scene,l), _moving:()=>false, _beats:new Map(),
        diag:{async physical(ecu,sid,d,ms,match,opts) {
            now+=30;
            if (sid===0x22 && d[0]===0xf1) {
                probes++;
                if (fault==='sleep' || (fault==='wake' && probes===1)) {now+=ms-30;return null;}
                return [98,...d,15,38,128];
            }
            if (sid===0x22) {
                const raw = [98,...d];
                live.forEach(([b,r,g,blue],i)=>raw.push(locs[i],blue,g,r,b,0,0,0,0,0));
                while (raw.length<263) raw.push(255,0,0,0,0,0,0,0,0,0);
                if (missing) {
                    checks++;
                    if (fault==='stop') out._stopped=true;
                    if (fault==='lock') out.held=true;
                    if (fault==='flag') raw[9]=7;
                    if (fault==='white') raw[8]=60;
                    if (fault==='lit') raw[7]=5;
                    if (fault==='stale' && checks===2) raw[4]^=1;
                    if (fault==='black') raw[24]=raw[25]=raw[26]=0;
                    if (fault==='partial') raw.pop();
                    if (fault==='late') now+=9500;
                }
                return raw;
            }
            if (sid===0x19) return [89,2,255];
            if (sid!==46) throw Error('unexpected service');
            if (d[2]===3 && (fault==='busy' || fault==='blocked') && ++busy<=(fault==='busy'?2:3))
                throw Error('transport refused: APP_REQUEST_TEMPORARILY_NOT_ACCEPTED');
            accepted.push(d.slice());
            if (d[2]===3 && fault==='denied') return [127,46,34];
            if (d[2]===3 && fault==='dropped') return null;
            live.forEach((v,i)=>{
                if (d[2] && d[2]!==i+1) return;
                v[0]=d[4];
                if (d[5]!==255) v.splice(1,3,...d.slice(5,8));
            });
            if (fault==='reveal' && d[4]) return null;
            if (fault==='broadcast' && !d[2] && !d[4]) return null;
            if ((fault==='lost15' ? d[2]===15 : d[2]===3 && !['ok','wake','busy'].includes(fault)) ||
                (fault==='twice' && d[2]===6)) {
                missing=true;
                if (fault==='pending') opts.onPending();
                now+=ms-30;
                return null;
            }
            return [110,d[0],d[1]];
        }}
    };
    const task = Start.attempt(out,60);
    if (fault==='queued') now+=46000;
    await task;
    const reveal = accepted.filter(d=>d[4]);
    const pass = ['ok','wake','busy','lost3','lost15'].includes(fault);
    assert.strictEqual(reveal.length,pass||fault==='reveal'?1:0);
    assert.strictEqual(!!out._groupSample,pass);
    assert.strictEqual(accepted.filter(d=>d[2]===3).length<=1,true);
    if (pass) {
        assert.deepStrictEqual(accepted.map(d=>d[2]),[0,3,6,9,12,15,16,18,0]);
        assert(accepted.slice(0,8).every(d=>d[3]===1 && d[4]===0));
        assert.deepStrictEqual(reveal[0].slice(3,8),[1,70,255,255,255]);
        const target=lights.map(l=>[70].concat(G.colour(scene,l).rgb.map(n=>Math.min(254,n))));
        assert.deepStrictEqual(live,target);
        assert.strictEqual(out._last.size,19);
        assert.strictEqual(out._release.length,0);
        if (fault.startsWith('lost')) assert(checks>=4);
        if (fault==='busy') assert.strictEqual(busy,3);
    } else if (fault==='sleep' || fault==='queued') {
        assert(events.some(([e,why])=>e==='startWait' && why==='probe'));
        assert.strictEqual(accepted.length,0);
    } else {
        assert(!events.some(([e])=>e==='startWait'));
        if (fault!=='stop' && fault!=='lock') assert.deepStrictEqual(out._release,[{bus:0,again:true}]);
    }
    if (fault==='sleep') assert(now<20000);
}
async function main() {
    const cases = ['ok','wake','sleep','queued','busy','blocked','lost3','lost15','denied','dropped',
        'broadcast','reveal','stop','lock','flag','white','lit','stale','black','partial','late','twice','pending'];
    assert.strictEqual(G.pairs.length,14);
    for (let i=0;i<14;i++) {
        if (i<7) assert.deepStrictEqual(G.pairs[i].slice(1),G.pairs[i+7].slice(1).reverse());
        for (const name of cases) {
            try { await run(i,name); } catch (e) { e.message += ' pair='+i+' case='+name; throw e; }
        }
    }
    console.log('G30 shared start: '+cases.length*14+' cases OK');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
