// SPDX-License-Identifier: GPL-3.0-or-later
// Mirror release/release.js stageTree and run the project's own no-SDK builder.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const src = path.resolve(process.argv[2]), out = path.resolve(process.argv[3]);
const stage=fs.mkdtempSync(path.join(os.tmpdir(),'cp-ctrl-'));
const dir='apps/robertn_waze_cluster';
for (const rel of ['tools',dir]) fs.cpSync(path.join(src,rel), path.join(stage,rel),{recursive:true,filter:f=>!f.endsWith('.tgz')});
const app=path.join(stage,dir);
const spec=JSON.parse(fs.readFileSync(path.join(app,'mgu-app.json'),'utf8'));
if (spec.id!=='robertn_waze_cluster' || spec.tree!=='package' || !/^\d+\.\d+\.\d+$/.test(spec.version)) throw Error('unexpected map package');
spec.tree=spec.id+'@'+spec.version;
fs.renameSync(path.join(app,'package'),path.join(app,spec.tree));
fs.writeFileSync(path.join(app,'mgu-app.json'),JSON.stringify(spec,null,2)+'\n');
cp.execFileSync(process.execPath,['tools/build.js'],{cwd:app,stdio:'inherit',env:{PATH:process.env.PATH,HOME:stage}});
fs.mkdirSync(out,{recursive:true});
fs.copyFileSync(path.join(app,spec.tree+'.src.tgz'),path.join(out,spec.tree+'.tgz'));
