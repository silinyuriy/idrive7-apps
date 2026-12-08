'use strict';
// Favourite slot and hit-target regression: no transport, renderer or car required.
const assert = require('assert');
const { Control, FAVS } = require('../../apps/ambient_config/control');
const { FavouriteView, CONFIRM_MS, savedHex } = require('../../apps/ambient_config/favview');
const clone = v => JSON.parse(JSON.stringify(v));
let checks = 0;
const eq = (a,b,m) => { assert.deepStrictEqual(a,b,m); checks++; };
const ok = (v,m) => { assert.ok(v,m); checks++; };
function scene(n) { return {kind:'solid',upper:{rgb:[n,222,101],bright:100},lower:{rgb:[255,n,144],bright:70},speed:2, custom:n}; }
function rig(seed) {
    const values = {favs:clone(seed),look:scene(33),on:true,keep:true,follow:false,mode_sport:'original'};
    let writes = 0, redraws = 0, now = 0; const logs=[],reasons=[];
    const c = new Control({settings:{get:k=>values[k],set:(k,v)=>{writes++;values[k]=clone(v);}},
        lights:{scene:null,show(s,reason){this.scene=clone(s);reasons.push(reason);},carColour(){this.scene=null;}},log:{info(s){logs.push(s);},warn(){},error(){}}});
    const G = {panel(){}, boundedText(cv,s,x,y,size,color,width){cv.labels.push({s,x,y,size,width});},
        button(cv,t,x,y,w,h,label,run,opts){cv.labels.push({s:label,key:opts.key});cv.target(x,y,w,h,run,opts.key);}};
    const v = new FavouriteView({control:c,G,withAlpha:(s)=>s,nearest:rgb=>rgb[0]===255?'Cyan':'Red',
        translate:s=>({Red:'Красный',Cyan:'Бирюзовый',Solid:'Постоянный',Save:'Сохранить'}[s]||s),names:{solid:'Solid'},
        redraw:()=>{redraws++;},now:()=>now});
    const frame = () => {const cv={labels:[],targets:[],roundRect(){},text(){},target(x,y,w,h,run,key){this.targets.push({x,y,w,h,run,key});}};
        v.draw(cv,{accent:'#f00',text:'#fff',dim:'#ccc',crit:'#f00'},c.look());return cv;};
    const tap = (key) => {const f=frame(),target=f.targets.find(q=>q.key===key);ok(!!target,'target '+key);target.run();};
    return {c,v,values,frame,tap,logs,reasons,writes:()=>writes,redraws:()=>redraws,advance:ms=>{now+=ms;}};
}
const old=Array.from({length:6},(_,i)=>scene(i===4?0:i)); // includes duplicate-looking slots
const r=rig(old);
eq(FAVS,10,'ten slots');eq(r.c.favs(),old,'preserve all existing values');eq(r.writes(),0,'read/update does not rewrite favourites');
let cv=r.frame();eq(cv.targets.length,16,'six use + six delete + four save');
ok(cv.labels.some(x=>x.s==='Красный')&&cv.labels.some(x=>x.s==='Бирюзовый'),'independent translations');
eq(savedHex([0,5,255]),'#0005FF','zero padding and uppercase');
eq(savedHex([22,255,225]),'#16FFE1','original Tiffany bytes not LIN bytes');
eq(savedHex([255,45,170]),'#FF2DAA','original pink bytes');
for (const invalid of [null,[1,2],[0,0,256],[0,-1,255],[0,1.5,255],['0',0,255]]) eq(savedHex(invalid),'—','invalid input not guessed');
const expectedHex=old.flatMap?old.flatMap(s=>[savedHex(s.upper.rgb),savedHex(s.lower.rgb)]):[].concat(...old.map(s=>[savedHex(s.upper.rgb),savedHex(s.lower.rgb)]));
eq(cv.labels.filter(l=>/^#[0-9A-F]{6}$/.test(l.s)).map(l=>l.s),expectedHex,'each stored pair in slot order including duplicates');
eq(r.values.favs,old,'drawing HEX does not mutate colours');eq(r.writes(),0,'no persistent writes when viewing HEX');
for(const l of cv.labels.filter(l=>/^#[0-9A-F]{6}$/.test(l.s))) {
    const row=(l.y-92)%206;ok((row===49||row===97)&&l.size===17&&l.width===208,'HEX within own colour row');
}

for(let i=6;i<10;i++)r.tap('fav-save-'+i);
eq(r.values.favs.slice(0,6),old,'four added without changing first six');
eq(r.values.favs.length,10,'ten stored');
eq(r.c.saveFav(),-1,'full returns no slot');eq(r.values.favs.slice(0,6),old,'no eviction on full');
const full=clone(r.values.favs);
for(let i=0;i<10;i++){
    const q=rig(full); const before=clone(q.values.favs), current=clone(q.values.look);
    q.tap('del-'+i);eq(q.values.favs,before,'first press non-destructive '+i);
    ok(q.frame().labels.some(x=>x.key==='del-'+i&&x.s==='Confirm'),'visible local confirmation '+i);
    q.tap('del-'+i);before[i]=null;eq(q.values.favs,before,'only the selected slot is empty '+i);
    eq(q.values.look,current,'deleting never changes active look');ok(q.redraws()>=2,'both clicks redraw');
    q.tap('fav-save-'+i);before[i]=current;eq(q.values.favs,before,'refill same slot '+i);
}
const q=rig(full);q.tap('del-0');q.tap('del-1');eq(q.values.favs,full,'switching pending slot deletes nothing');q.tap('del-1');eq(q.values.favs[0],full[0],'different slot unchanged');eq(q.values.favs[1],null,'second slot deleted');
const e=rig(full);e.tap('del-2');e.advance(CONFIRM_MS+1);ok(e.v.expire(),'expiry marks view dirty');e.tap('del-2');eq(e.values.favs,full,'expired confirmation cannot delete');e.v.reset();e.tap('del-2');eq(e.values.favs,full,'tab change clears confirmation');
const stale=rig(full);const callback=stale.frame().targets.find(x=>x.key==='del-3').run;callback();stale.values.favs[3]=scene(72);callback();eq(stale.values.favs[3],scene(72),'stale callback cannot delete replacement');
const fixed=rig(full);fixed.tap('del-5');fixed.tap('del-5');const restarted=rig(fixed.values.favs);eq(restarted.c.favs(),fixed.values.favs,'restart retains holes and every other slot');
restarted.tap('fav-9');eq(restarted.values.look,full[9],'last slot selectable');
eq(restarted.reasons.slice(-1),['favourite'],'manual favourite trace reaches lights.show');
ok(restarted.logs.some(x=>x.startsWith('ambient selection: favourite=10; upper=')&&x.includes('; lower=')),'selection logged without changing slots');
restarted.c.carColour();ok(restarted.logs.includes('ambient selection: original; target=car'),'original colour selection recorded');
eq(restarted.values.favs,fixed.values.favs,'observations do not modify favourite slots');
cv=rig(full).frame();eq(cv.targets.length,20,'20 separate targets');eq(new Set(cv.targets.map(t=>t.key)).size,20,'unique target keys');
for(let i=0;i<cv.targets.length;i++){const a=cv.targets[i];ok(a.x>=24&&a.y>=44&&a.x+a.w<=1576&&a.y+a.h<=512,'target in panel '+a.key);for(let j=i+1;j<cv.targets.length;j++){const b=cv.targets[j];ok(a.x+a.w<=b.x||b.x+b.w<=a.x||a.y+a.h<=b.y||b.y+b.h<=a.y,'no overlap '+a.key+'/'+b.key);}}
console.log('ambient favourites: '+checks+' checks passed');
