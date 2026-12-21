#!/bin/sh
# Host-only: exercise real local clients and the native service with FakePort
# and FakeGpu, no device sockets or vehicle. Pass a prepared source tree.
set -eu
src=$(cd "$1" && pwd)
tools=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$src/native/cluster-render"
# Use the ID7 code path only in the temporary FakePort harness.
sed 's/sc.backend = "host";/sc.backend = "id7";/' test/host_service.cpp > "$tmp/fixture.cpp"
make -s -j3 -f Makefile -f - TEMP="$tmp" fixture <<'MK'
.PHONY: fixture
fixture: $(CORE_OBJ)
	$(CXX) $(CXXFLAGS) $(HOSTINC) -Itest -o "$(TEMP)/service" "$(TEMP)/fixture.cpp" $(CORE_OBJ) -lpthread
MK
node "$tools/test_fullview_service.js" "$src/apps/robertn_waze_cluster/src" "$tmp/service" "$tmp/fake.sock"
