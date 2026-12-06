'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm');
const root=path.resolve(__dirname, '../..');
const out=path.join(root, 'dist/ru-live-data-catalog');
if (!fs.existsSync(out)) fs.mkdirSync(out);
const dict=JSON.parse(fs.readFileSync(path.join(root,'kit/runtime/locales/ru.json'),'utf8'));
const sandbox={module:{exports:{}},exports:{},process:{env:{}},require:(x)=>{if(x==='./locale.json')return {language:'ru',strings:dict};throw Error('Unexpected dependency '+x);}};
vm.runInNewContext(fs.readFileSync(path.join(root,'kit/runtime/i18n.js'),'utf8')+'\nmodule.exports.__unexplained=ruUnexplained;',sandbox);
const i18n=sandbox.module.exports;
const result={created:new Date().toISOString().slice(0,10),note:'Actual i18n.t outputs with current ru.json; no DTC descriptions included.',groups:{}};
const map=new Map();
const acceptedTechnical=new Set(['VANOS','Valvetronic','MIL','IBS','SGBD','LPG','CNG','ASC','PCU48']);
function add(group,text,source,kind){
 if(typeof text!=='string'||!/[A-Za-z]/.test(text))return;
 const output=i18n.t(text),rawRemaining=Array.from(i18n.__unexplained(output));
 const remaining=Array.from(i18n.__unexplained(output.replace(/Check Engine/g,''))).filter(x=>!acceptedTechnical.has(x));
 const key=group+'\0'+text;
 if(map.has(key)){map.get(key).sources.push(source);return;}
 const row={text,output,remaining,rawRemaining,missing:remaining.length>0,kind,sources:[source]};
 map.set(key,row);(result.groups[group]||(result.groups[group]=[])).push(row);
}
function useful(groups,section){
 for(const g of groups||[]){
  add('curated_useful',g.group,'apps/live_data/useful.js:'+section,'group');
  for(const x of g.items||[]){
   add('curated_useful',x.name,'apps/live_data/useful.js:'+section+':'+(x.c||x.minus||x.all),'name');
   for(const v of Object.values(x.map||{}))add('curated_useful',v,'apps/live_data/useful.js:'+section+':'+x.name,'value');
  }
 }
}
const use=require(path.join(root,'apps/live_data/useful.js'));
for(const [key,val]of Object.entries(use))if(Array.isArray(val))useful(val,key);
for(const [key,val]of Object.entries(use.bySgbd))useful(val,key);
useful(use.BANK2(4),'second_engine_bank_4_cylinders');
const ascii=s=>String(s).replace(/ä/g,'ae').replace(/ö/g,'oe').replace(/ü/g,'ue').replace(/Ä/g,'Ae').replace(/Ö/g,'Oe').replace(/Ü/g,'Ue').replace(/ß/g,'ss').replace(/µ/g,'u').replace(/[^\x20-\x7e°²³±·]/g,'');
const builtin=path.join(root,'apps/live_data/builtin');
for(const unit of ['BATT48','PCU48','DME8FF_R']){
 const data=JSON.parse(fs.readFileSync(path.join(builtin,unit+'.json'),'utf8'));
 const enFile=path.join(builtin,unit+'.en.json'),en=fs.existsSync(enFile)?JSON.parse(fs.readFileSync(enFile,'utf8')):{};
 const used=new Set();
 for(const [did,e]of Object.entries(data)){
  // Both entry and field descriptions are display titles; field titles mimic nameOf exactly.
  if(e.d){const english=en[e.d]||e.d;used.add(e.d);add('advanced_catalog',ascii(english),'apps/live_data/builtin/'+unit+'.json:'+did+':d','entry');}
  (e.f||[]).forEach((f,j)=>{
   const de=f.d||e.d;used.add(de);
   let s=en[de]||de;
   if(!s||s==='-')s=f.n&&f.n!=='-'?f.n:e.a;
   const multi=e.f.length>1&&!f.d;
   add('advanced_catalog',ascii(s)+(multi?' ('+(j+1)+')':''),'apps/live_data/builtin/'+unit+'.json:'+did+':field'+j,'field');
  });
 }
 for(const [de,enText]of Object.entries(en))if(!used.has(de))add('unused_english_catalog',ascii(enText),'apps/live_data/builtin/'+unit+'.en.json:'+de,'unused_dictionary_entry');
 const meta=JSON.parse(fs.readFileSync(path.join(builtin,unit+'.meta.json'),'utf8'));
 for(const [enumName,values]of Object.entries(meta.enums||{}))for(const val of Object.values(values||{}))add('advanced_enum',val,'apps/live_data/builtin/'+unit+'.meta.json:'+enumName,'value');
}
const std=require(path.join(root,'apps/live_data/std.js'));
for(const key of ['IDENT','OBD','INFO'])for(const [id,e]of Object.entries(std[key])){
 add('standard_obd',e.d,'apps/live_data/std.js:'+key+':'+id,'entry');
 for(const f of e.f||[])add('standard_obd',f.d,'apps/live_data/std.js:'+key+':'+id,'field');
}
for(const [enumName,values]of Object.entries(std.ENUMS))for(const val of Object.values(values))add('standard_obd',val,'apps/live_data/std.js:'+enumName,'value');
const sig=require(path.join(root,'apps/live_data/signals.js'));
for(const x of Object.values(sig.GROUPS||{}))if(typeof x==='string')add('car_signals',x,'apps/live_data/signals.js:GROUPS','group');
for(const x of Object.values(sig.ITEMS||{})){
 add('car_signals',x.name,'apps/live_data/signals.js:'+x.id,'name');
 for(const val of Object.values(x.e||{}))add('car_signals',val,'apps/live_data/signals.js:'+x.id,'value');
}
result.stats={};const missingAll=new Map();
for(const [key,rows]of Object.entries(result.groups)){
 result.stats[key]={unique:rows.length,missing:rows.filter(r=>r.missing).length};
 for(const r of rows.filter(r=>r.missing)){
  if(!missingAll.has(r.text))missingAll.set(r.text,{text:r.text,output:r.output,remaining:r.remaining,groups:[],sources:[]});
  const m=missingAll.get(r.text);m.groups.push(key);m.sources.push(...r.sources);
 }
}
result.stats.total_unique_missing=missingAll.size;
fs.writeFileSync(path.join(out,'live-data-audit.json'),JSON.stringify(result,null,2)+'\n');
fs.writeFileSync(path.join(out,'live-data-missing.json'),JSON.stringify(Array.from(missingAll.values()),null,2)+'\n');
const quality=[];for(const [key,rows]of Object.entries(result.groups))for(const r of rows)if(/quality/i.test(r.text))quality.push({group:key,...r});
fs.writeFileSync(path.join(out,'quality-audit.json'),JSON.stringify(quality,null,2)+'\n');
console.log(JSON.stringify(result.stats,null,2));
console.log('Quality missing:',quality.filter(r=>r.missing).map(r=>r.text));

if (missingAll.size) throw new Error('Untranslated Live Data display texts: ' + missingAll.size);
console.log('PASS Live Data built-in display text catalog');
