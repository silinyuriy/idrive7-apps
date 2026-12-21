# Redline navigation decoder

`../redline_nav.js` (flat Store module name) is the complete, unchanged `apps/redline/nav.js` from:

https://github.com/silinyuriy/idrive7-apps/blob/67bbf1aac6a1c5e5a1095c59621921efd3c2084c/apps/redline/nav.js

SHA256: `2d26bb40d6656342a3866c984216513b0e98bc585cf7f4ff5107da36cf7325ed`.

The upstream repository's MIT copyright and permission notice is preserved in `REDLINE_LICENSE`. Only its pure decoder is called. No Redline runtime, log probe, HUD control or native-navigation fallback is started.

The underlying recorded CarPlay data is Apple Maps on G21 (2026-11-09). It is not an on-car verification of Yandex Maps on G30. See `../../tests/README.md` for the data adapter and fixture provenance.
