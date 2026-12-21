// SPDX-License-Identifier: GPL-3.0-or-later
// Run after the two target builds. Keep upstream's release packer and all inputs.
// Skip invoking Docker a second time inside the offline packaging container.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const src = path.resolve(process.argv[2]), out = path.resolve(process.argv[3]);
const { buildArtifact } = require(path.join(src,'release/tool_artifact.js'));
for(const name of ['cluster-render','waze-on-cluster']) {
    const dir = path.join(src,'native',name);
    const stage = fs.mkdtempSync(path.join(os.tmpdir(),'cp-tool-'));
    const spec = JSON.parse(fs.readFileSync(path.join(dir,'component.json'),'utf8'));
    if (spec.id !== name || JSON.stringify(spec.build)!=='["make","target"]') throw Error('unexpected build '+name);
    delete spec.build;
    for(const f of [].concat(spec.files,spec.units,spec.dropins||[])){
        const key = f.from || f.path;
        if(!key || key.includes('..') || path.isAbsolute(key))throw Error('invalid component path');
        const dest=path.join(stage,key);
        fs.mkdirSync(path.dirname(dest),{recursive:true});
        fs.copyFileSync(path.join(dir,key),dest);
    }
    fs.writeFileSync(path.join(stage,'component.json'),JSON.stringify(spec));
    console.log(buildArtifact(stage,out));
}
