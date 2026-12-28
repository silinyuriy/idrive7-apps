'use strict';
/* Runs against the real, overlaid app entry, without starting OnlineApp or
 * opening any vehicle connection. Source extraction is covered by test_apply. */
const assert = require('assert');
const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const entry = path.join(__dirname, '../src/robertn_waze_cluster.js');
if (!fs.existsSync(entry)) {
    console.log('HUD ETA app wiring: exercised after overlay by test_apply.py');
} else {
    let assertions = 0;
    const calls = [];
    class OnlineApp extends EventEmitter {
        constructor() { super(); this._initialized = true; this._appStatusService = {}; this._packageJson = { version: 'test' }; }
        registerActive() { calls.push('active'); return Promise.resolve(); }
        registerInactive() { calls.push('inactive'); return Promise.resolve(); }
        registerHmiVisible() { calls.push('hmi-visible'); return Promise.resolve(); }
        unregisterHmiVisible() { calls.push('hmi-hidden'); return Promise.resolve(); }
        getAppId() { return 'maps-test'; }
        initialized() { calls.push('initialized'); return Promise.resolve(); }
        destroyBundles() { return Promise.resolve(); }
    }
    class Control extends EventEmitter {
        constructor() { super(); this.patch = new EventEmitter(); }
        setWriteTarget() {}
        open() { calls.push('control-open'); }
        close() { calls.push('control-close'); }
    }
    class Logs extends EventEmitter { close() { calls.push('logs-close'); } }
    class Profiles extends EventEmitter {
        start() { calls.push('profiles-start'); }
        stop() { calls.push('profiles-stop'); }
    }
    let savedPanel = false, stockMap = false;
    class Panel extends EventEmitter {
        enabled() { return savedPanel; }
        monitoring() { return savedPanel || stockMap; }
        start() { calls.push('panel-start'); }
        stop() { calls.push('panel-stop'); }
    }
    let savedEtaEnabled = true;
    class Eta extends EventEmitter {
        constructor() { super(); this.onValue = savedEtaEnabled; }
        enabled() { return this.onValue; }
        start() { calls.push('eta-start'); }
        stop() { calls.push('eta-stop'); }
    }
    const logger = { info() {}, warn() {}, error() {} };
    function mockedRequire(name) {
        if (name === 'oap-sdk/src/core/OnlineApp.js') return OnlineApp;
        if (name === 'oap-sdk/src/logging/logging') return { getSDKLogger: () => logger };
        if (name === 'oap-sdk/src/someip/someipBuilders') return {};
        if (name === './i18n.js') return { t: (s) => s };
        if (name === './waze_cluster_control.js') return { WazeClusterControl: Control, SHOWN_ON: ['cluster', 'hud', 'both', 'off'] };
        if (name === './logs_control.js') return { LogsControl: Logs, ROWS: 4 };
        if (name === './profile_sync.js') return { ProfileSync: Profiles, sessionReader: () => () => null };
        if (name === './panel_settings.js') return { PanelMenu: class {} };
        if (name === './panel_navigation.js') return { SharedNavigation: EventEmitter, SharedHud: Eta };
        if (name === './cluster_fullview.js') return { SharedRoute: EventEmitter, ClusterFullview: Panel };
        if (name === './hud_eta_runtime.js') return { PLACES: ['under', 'over'] };
        return require(name);
    }
    const source = fs.readFileSync(entry, 'utf8');
    const marker = 'const app = new WazeClusterApp();';
    assert(source.indexOf(marker) > 0);
    const context = { require: mockedRequire, module: { exports: {} }, clearTimeout, setTimeout, setImmediate,
        process: { getuid: () => 1, exit: () => calls.push('exit') } };
    vm.runInNewContext(source.slice(0, source.indexOf(marker)) + 'module.exports = WazeClusterApp;', context, { filename: entry });
    const App = context.module.exports;
    const app = new App();
    function ok(v, label) { assertions++; assert(v, label); }
    async function run() {
        await app._appInitialized();
        ok(calls.includes('eta-start') && calls.includes('active'), 'background start keeps ETA active even without RHMI');
        ok(calls.indexOf('active') < calls.indexOf('initialized'), 'ACTIVE is declared before initialized report');
        calls.length = 0;
        app._setVisible(true);
        ok(calls.includes('hmi-visible') && calls.includes('control-open'), 'show still opens normal control panel');
        calls.length = 0;
        app._setVisible(false);
        ok(calls.includes('control-close') && calls.includes('hmi-hidden'), 'hide closes page control socket and reports hidden');
        ok(calls.includes('active') && !calls.includes('inactive'), 'enabled ETA keeps app alive behind other HMI screens');
        ok(!calls.includes('eta-stop'), 'closing page does not stop ETA');
        calls.length = 0;
        app._eta.onValue = false;
        app._eta.emit('settings');
        ok(calls.includes('inactive') && !calls.includes('active'), 'disabled ETA restores original inactive lifecycle');
        calls.length = 0;
        app._eta.onValue = true;
        app._eta.emit('settings');
        ok(calls.includes('active'), 'reenabling updates app activity');
        calls.length = 0;
        await app._handleShutdown({ reason: 'sleep' });
        ok(calls.includes('eta-stop') && calls.includes('profiles-stop') && calls.includes('exit'), 'requested shutdown closes ETA and exits normally');
        const stopped = calls.length;
        await app._handleShutdown({ reason: 'again' });
        ok(calls.length === stopped, 'shutdown is idempotent');
        calls.length = 0;
        savedEtaEnabled = false;
        const disabled = new App();
        await disabled._appInitialized();
        disabled.emit('appStatusProxyReady');
        await Promise.resolve();
        ok(calls.includes('eta-start') && calls.includes('initialized'), 'saved-off headless boot still initializes normally');
        ok(!calls.includes('active'), 'saved-off ETA does not hold ACTIVE on headless boot or status-ready event');
        await disabled._handleShutdown({ reason: 'sleep' });
        calls.length = 0;
        stockMap = true;
        const stock = new App();
        await stock._appInitialized();
        stock.emit('appStatusProxyReady');
        await Promise.resolve();
        stock._reportVisibilityStatus(false);
        ok(calls.includes('active') && !calls.includes('inactive'), 'stock map needs the BMW guard even without overlays or HUD');
        stockMap = false;
        stock._panel.emit('monitor');
        ok(calls.includes('inactive'), 'no active consumer after disabling the stock map');
        await stock._handleShutdown({ reason:'sleep' });
        calls.length = 0;
        savedPanel = true;
        const panel = new App();
        await panel._appInitialized();
        panel.emit('appStatusProxyReady');
        await Promise.resolve();
        ok(calls.includes('panel-start') && calls.includes('active'), 'panel without HUD survives a headless start');
        panel._reportVisibilityStatus(false);
        ok(!calls.includes('inactive'), 'hidden FullView remains active');
        await panel._handleShutdown({ reason: 'sleep' });
        ok(calls.includes('panel-stop'), 'FullView stops at shutdown');
        console.log('HUD ETA app wiring: ' + assertions + ' assertions passed');
    }
    run().catch((e) => { console.error(e.stack || e); process.exitCode = 1; });
}
