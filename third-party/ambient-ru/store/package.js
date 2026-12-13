'use strict';
// Store's offline Node 8 build. Both archives are plain OAP packages with
// require('oap-sdk') resolved on the unit. No BMW donor code in this repo.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const id = process.argv[2];
if (!['ambient_rgb', 'szs_ambient'].includes(id)) throw Error('Unsupported app');
const app = require('./' + id + '/app.json');
if (app.id !== id || !/^\d+\.\d+\.\d+$/.test(app.version)) throw Error('Invalid manifest');
const file = id + '@' + app.version + '.tgz';
const data = fs.readFileSync(path.join(__dirname, '../published', file));
if (data.length !== app.size || crypto.createHash('sha256').update(data).digest('hex') !== app.sha256) {
    throw Error('Invalid archive: ' + file);
}
fs.writeFileSync(path.join(process.env.MGU_OUT, file), data, {flag: 'wx'});
