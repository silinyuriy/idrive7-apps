#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# Run in a disposable, offline test environment. No SDK, boot hooks or transport.
set -eu
cd "$(dirname "$0")/.."
work=$(mktemp -d)
mkdir "$work/cockpit" "$work/maps" "$work/native" "$work/driver" "$work/visual"
tar xzf packages/id7_cockpit_plus@*.tgz -C "$work/cockpit"
tar xzf packages/robertn_waze_cluster@*.tgz -C "$work/maps"
tar xzf packages/waze-on-cluster@*.tgz -C "$work/native"
tar xzf packages/cluster-render@*.tgz -C "$work/driver"
mkdir -p "$work/real/native/waze-on-cluster"
ln -s "$work/native/files" "$work/real/native/waze-on-cluster/patch"
node -v
node tools/cover-order.js "$work/cockpit/package"
node tools/panel_test.js "$work/cockpit/package" "$work/real" "$work/visual"
for module in "$work"/maps/src/*.js; do
    cmp "$module" "src/idrive-apps/apps/robertn_waze_cluster/src/$(basename "$module")"
    node --check "$module"
done
cmp "$work/maps/src/cluster_render_client.js" "$work/driver/files/cluster_render_client.js"
node --check "$work/native/files/patchd.js"
node --check "$work/native/files/safe_area.js"
node --check "$work/cockpit/package/javascript/app.js"
for test in src/idrive-apps/apps/robertn_waze_cluster/tests/test_hud*.js; do
    node "$test"
done
if [ "$#" = 1 ]; then
    mkdir -p "$1"
    cp "$work/visual/"* "$1/"
fi
