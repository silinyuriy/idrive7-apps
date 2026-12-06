'use strict';
// Exercise the Store's published JS reader, resolver and RHMI rename on a local
// repo tree. No package is built, installed or activated by this test.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const repo = path.resolve(__dirname, '../..');
const store = path.resolve(process.argv[2], 'native/mgu-updater/js');
const {repoCatalog, renameApp} = require(path.join(store, 'sources'));
const {Updater} = require(path.join(store, 'updater'));
const {compareVersions} = require(path.join(store, 'catalog'));

async function readFile(rel) {
    try { return await fs.promises.readFile(path.join(repo, rel)); }
    catch (error) { if (error.code === 'ENOENT') error.missing = true; throw error; }
}
const json = rel => readFile(rel).then(data => JSON.parse(data));
const listDir = async rel => (await fs.promises.readdir(path.join(repo, rel), {withFileTypes: true}))
    .filter(entry => entry.isDirectory()).map(entry => entry.name);

async function collect(rel, prefix) {
    const files = [];
    for (const entry of await fs.promises.readdir(path.join(repo, rel), {withFileTypes: true})) {
        const name = prefix + entry.name, child = rel + '/' + entry.name;
        if (entry.isDirectory()) files.push(...await collect(child, name + '/'));
        else files.push({name, data: await readFile(child)});
    }
    return files;
}

async function main() {
    const catalog = await repoCatalog(readFile, null, null, listDir);
    assert.deepStrictEqual(catalog.skipped, []);
    const rows = new Map(catalog.components.map(entry => [entry.id, {entry, source: 'fork'}]));
    const maps = rows.get('robertn_waze_cluster');
    assert(maps && maps.entry.mguHmi.includes('ID7'));
    const expected = await json('maps-x400/packaged/catalog.json');
    for (const component of expected.components) {
        const entry = rows.get(component.id).entry;
        assert.strictEqual(entry.version, component.version);
        for (const [id, min] of Object.entries(component.requires)) {
            assert(compareVersions(entry.requires[id], min) >= 0);
        }
        if (entry.kind === 'tool') {
            const manifest = await json(entry.path + '/component.json');
            for (const file of manifest.files) {
                const data = await readFile(entry.path + '/' + file.from);
                assert.strictEqual(crypto.createHash('sha256').update(data).digest('hex'), file.sha256, file.path);
            }
        }
    }

    // Device fixture: iDrive 7 and the Deploy version reported by the owner.
    const u = Object.create(Updater.prototype);
    const installed = new Map([['mgu-deploy', '0.8.38']]);
    const fork = {id: 'fork', type: 'github', repo: 'silinyuriy/idrive7-apps'};
    const other = {id: 'other', type: 'github', repo: 'robertnisipeanu/idrive-apps'};
    const older = Object.assign({}, rows.get('waze-on-cluster').entry, {version: '0.14.29'});
    Object.assign(u, {unit: {hmi: 'ID7'}, stored: [fork], usb: [], aliases: {}, origins: {},
        providers: {}, conf: {}, unlisted: () => [], unremovable: () => [],
        installedVersion: id => installed.get(id), installedOf: id => installed.has(id),
        src: new Map([[fork.id, {def: fork, components: catalog.components, reader: {network: true}}]])});
    const plan = () => u.installPlan(maps, []).map(s => s.id);
    assert.deepStrictEqual(plan(), ['cluster-render', 'waze-on-cluster', maps.entry.id]);
    // Both branches list the daemon. The older installed row belongs to the
    // other source; its origin remains authoritative when the fork is added.
    installed.set('waze-on-cluster', older.version);
    u.origins['waze-on-cluster'] = {source: other.id};
    u.stored.push(other);
    u.src.set(other.id, {def: other, components: [older], reader: {network: true}});
    const conflicting = u.resolved();
    assert.strictEqual(conflicting.get(older.id).source, other.id);
    assert(conflicting.get(older.id + '@fork').entry.blocked);
    assert.throws(plan, /needs waze-on-cluster .*which no source has/);

    const files = await collect(maps.entry.path, '');
    const unit = maps.entry.id + '2';
    const alias = renameApp(maps.entry, files, unit);
    const fileMap = new Map(alias.files.map(f => [f.name, f.data]));
    const spec = JSON.parse(fileMap.get('mgu-app.json'));
    const original = await json(maps.entry.path + '/mgu-app.json');
    assert.strictEqual(spec.id, unit);
    for (const module of spec.modules) assert(fileMap.has(module), module);
    const rhmi = JSON.parse(fileMap.get(spec.tree + '/rhmiData/application.json')).application;
    const before = (await json(maps.entry.path + '/' + original.tree + '/rhmiData/application.json')).application;
    assert.strictEqual(rhmi.name, unit);
    for (const key of ['uuid', 'stringBundleUuid', 'resourceBundleUuid']) assert.notStrictEqual(rhmi[key], before[key]);
    assert.deepStrictEqual(rhmi.uiDescriptions, before.uiDescriptions);
    for (const ep of rhmi.entryPoints) assert.notStrictEqual(ep.name, maps.entry.id);
    console.log('PASS Store repo reader, native payload hashes, fresh ID7 plan, foreign-source version conflict and RHMI alias');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
