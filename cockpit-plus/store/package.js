'use strict';
// Hand Store the approved package verbatim, without a build-time SDK or network.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const app = require('./id7_cockpit_plus/app.json');
const id = process.argv[2];
if (id !== 'id7_cockpit_plus' || id !== app.id || !/^\d+\.\d+\.\d+$/.test(app.version)) {
    throw Error('Invalid Cockpit+ manifest or id');
}
const name = id + '@' + app.version + '.tgz';
const data = fs.readFileSync(path.join(__dirname, '../packages', name));
if (data.length !== app.size || crypto.createHash('sha256').update(data).digest('hex') !== app.sha256) {
    throw Error('Invalid Cockpit+ archive: ' + name);
}
fs.writeFileSync(path.join(process.env.MGU_OUT, name), data, {flag: 'wx'});
