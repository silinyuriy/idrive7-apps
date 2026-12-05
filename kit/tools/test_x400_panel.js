'use strict';
// Exercise the UI's visible status and enable-button predicate on recorded geometry.
// No controller constructor, device connection or command is needed.
const assert = require('assert');
const path = require('path');
const src = path.resolve(process.argv[2]);
const i18n = require(path.join(src, 'i18n'));
const {WazeClusterControl, SIZE} = require(path.join(src, 'waze_cluster_control'));
const control = Object.create(WazeClusterControl.prototype);
control.patch = {link:'up', connected:() => true};
for (const [language, code] of [['ENGLISCH', 'en'], ['RUSSISCH', 'ru']]) {
    i18n.setHmiLanguage(language);
    assert.strictEqual(i18n.language(), code);
    if (code === 'ru') assert.strictEqual(i18n.t('Update needed'), 'Нужно обновление');
    for (const [offset, expected, enabled] of [[400, 'Patched', false], [286, 'Update needed', true]]) {
        control.patchStatus = {state:'patched', panel:'high', mode:'avb', res:SIZE, safe:'504x368+' + offset + '+72'};
        assert.strictEqual(control.statusText(), i18n.t('Status: {0}', i18n.t(expected)));
        assert.strictEqual(control.canEnable(), enabled);
    }
    control.patchStatus = {state:'patched', panel:'high', mode:'avb', res:SIZE, safe:'504x368+400+72', pending:'apply'};
    assert.strictEqual(control.canEnable(), false);
}
console.log('PASS X400 panel status, X286 warning and pending-state button in both locales');
