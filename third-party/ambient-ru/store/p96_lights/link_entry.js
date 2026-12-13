'use strict';
/* Paget96 Garage: the head unit links this file with its own oap-sdk into javascript/app.js, then the app starts. */
var pick = function (m, name) { return m && m[name] ? m[name] : m; };
global.p96OapSdk = {
    OnlineApp: pick(require('oap-sdk/src/core/OnlineApp.js'), 'OnlineApp'),
    logging: pick(require('oap-sdk/src/logging/logging'), 'logging')
};
var entry = './garage_app.js';
require(entry);
