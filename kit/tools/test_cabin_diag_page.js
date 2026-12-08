'use strict';
const assert=require('assert'),{drawPage}=require('../../apps/silin_cabin_diag/page');
const t={text:'white',dim:'grey',ok:'green',warn:'red'};
let count=0;
for(const scale of [0.65,1,1.5])for(const mode of ['set','cluster','palette'])for(const phase of ['idle','connecting','recording','ready','error','pending']){
    const rows=[],cv={textScale:scale,textWidth:(s,z)=>s.length*z*0.68,text(s,x,y,z){rows.push({s,x,y,z,w:this.textWidth(s,z)});},fillRect(){}};
    const code=['ready','error'].includes(phase)?{size:77,get:()=>false}:null;
    drawPage(cv,t,{mode,phase,code,page:0,total:3,remaining:25,events:12,active:{sources:[{status:'available'}]},report:{ok:phase!=='error'}});
    rows.forEach((r,i)=>{assert(r.x+r.w<=1491);assert(r.y<=480);if(i)assert(r.y-rows[i-1].y>=Math.max(r.z,rows[i-1].z));if(code)assert(r.x>=550);});
    count++;
}
console.log('Cabin UI: '+count+' layout fixtures');

for(const phase of ['idle','pending','export-error','download']){
 const rows=[],cv={textScale:1,textWidth:(s,z)=>s.length*z*0.68,text(s,x,y,z){rows.push({s,x,y,z,w:this.textWidth(s,z)});},fillRect(){}};
 drawPage(cv,t,{mode:'export',phase,code:phase==='download'?{size:77,get:()=>false}:null,exported:{count:3,bytes:1024},error:'hotspot-off'});
 rows.forEach((v,i)=>{assert(v.x+v.w<=1491);assert(v.y<=480);if(i)assert(v.y-rows[i-1].y>=Math.max(v.z,rows[i-1].z));});
}
