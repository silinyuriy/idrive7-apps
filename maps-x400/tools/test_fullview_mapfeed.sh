#!/bin/sh
# Use the shipped MapFeed implementation, service and ID7 host protocol
# against the upstream test rig. Only this temporary fixture selects id7.
set -eu
src=$(cd "$1" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$src/native/waze-on-cluster"
sed -e 's/sc.backend = "fake";/sc.backend = "id7";/' -e 's/^int main()$/int original_map_feed_tests()/' test/map_feed_test.cpp > "$tmp/x400.cpp"
cat >> "$tmp/x400.cpp" <<'CPP'

int main()
{
    signal(SIGPIPE, SIG_IGN);
    Rig r;
    const auto f = atlas(6);
    r.pump(1800, &f);
    bool drawn = false;
    ok("X400: decoded frame on 0x100", r.st().state == "showing" && r.st().target == "map" &&
       r.drawing("map", f, &drawn) && drawn);
    cr::Client view("maps_x400_fullview", r.path);
    r.other = &view;
    r.pump(200, &f);
    cr::Host h;
    h.into = "panel"; h.target = "map";
    h.x = 144; h.y = 64; h.w = 1632; h.h = 540;
    h.src_w = 1088; h.src_h = 480;
    cr::LayerOptions a;
    a.klass = "overlay"; a.target = "panel"; a.x = 952; a.y = 344; a.w = a.h = 16;
    cr::ImageOptions io;
    io.w = io.h = 16;
    const std::vector<uint8_t> pixels(1024);
    for (int i = 0; i != 3; ++i) {
        const auto ref = view.image(a, io);
        ok("X400: anchor and map host", ref && view.pixels(ref, {}, pixels.data(), pixels.size()) && view.host(h));
        r.pump(2600, &f);
        bool masked = false;
        for (const auto *l : r.svc->compositor().layers())
            if (l->params.x400_mask && l->params.hosted == "map")
                masked = l->target() == 1 && l->params.rect.x == 144 && l->params.rect.y == 64 &&
                         l->params.rect.w == 1632 && l->params.rect.h == 540;
        ok("X400: masked frame on 0x203, source pixels intact", masked && r.st().state == "showing" &&
           r.st().hosted && r.st().target == "panel" && r.drawing("panel", f, &drawn) && drawn);
        view.unhost("map");
        view.drop(ref);
        r.pump(2600, &f);
        ok("X400: native view returns with the same atlas", r.st().state == "showing" && !r.st().hosted &&
           r.st().target == "map" && r.drawing("map", f, &drawn) && drawn && !r.map_layer()->params.x400_mask);
    }
    r.other = nullptr;
    return failures ? 1 : 0;
}
CPP
make -s -j3 -f Makefile -f - TEMP="$tmp" fixture <<'MK'
.PHONY: fixture
fixture: $(call objs,$(filter-out test/map_feed_test.cpp,$(MF_SRC)),$(MF))
	$(CXX) $(MF_FLAGS) -Itest -o "$(TEMP)/x400" "$(TEMP)/x400.cpp" $^ -lpthread
MK
"$tmp/x400"
