'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const source = fs.readFileSync(path.join(__dirname, '../third_party/standby-runtime/legacy/garage_render.js'), 'utf8');
function run(sockets, env) {
    const store = '/run/mgu-render/render.sock', garage = '/run/p96-renderd/render.sock', other = '/run/mgu-renderd/renderd.sock';
    const kit = { SOCKETS: [other, store] }, mod = { exports: {} };
    const req = (name) => {
        if (name === './kit/renderd') return kit;
        if (name === 'fs') return { statSync: (p) => ({isSocket: () => sockets.indexOf(p) >= 0}) };
        return {};
    };
    new Function('require','module','exports','process', source)(req, mod, mod.exports, {env: env || {}});
    return { kit, api: mod.exports, store, garage, other };
}
const S = '/run/mgu-render/render.sock', G = '/run/p96-renderd/render.sock', O = '/run/mgu-renderd/renderd.sock';
const x = run([S,G,O]);
assert.deepStrictEqual(x.kit.SOCKETS, [S,G,O]);
assert.strictEqual(x.api.home, false);
let n = 0;
const gpu = {path: O, at: 2, reconnect: () => { n++; }};
x.api.pickRenderer(gpu, 'auto'); assert.strictEqual(n, 0);
x.api.pickRenderer(gpu, 'garage'); assert.strictEqual(n, 1); assert.strictEqual(gpu.at, 0); assert.strictEqual(x.kit.SOCKETS[0], G);
gpu.path = G;
x.api.pickRenderer(gpu, 'garage'); assert.strictEqual(n, 1);
x.api.pickRenderer(gpu, 'store'); assert.strictEqual(n, 2); assert.strictEqual(x.kit.SOCKETS[0], S);
x.api.pickRenderer(gpu, 'software'); assert.strictEqual(n, 2);
const y = run([S,O]);
gpu.path = S; y.api.pickRenderer(gpu, 'garage'); assert.strictEqual(n, 2);
const z = run([S,G,O], {MGU_RENDERD_SOCKET: O});
z.api.pickRenderer(gpu, 'garage'); assert.strictEqual(n, 2); assert.deepStrictEqual(z.kit.SOCKETS, [O,S]);
console.log('Standby renderer selection: 12 assertions passed');
