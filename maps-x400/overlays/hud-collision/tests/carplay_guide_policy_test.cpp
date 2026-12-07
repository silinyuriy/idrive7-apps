/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "carplay_guide_policy.h"
#include <cstdio>
#include <string>
#include <vector>
using namespace crs;
struct Spec {
    std::string follows = "map";
    bool take_over_stock = true;
    uint32_t content_class = 0;
    uint64_t slot = 0x105;
    std::vector<uint64_t> take_over_contents = {0x01000310};
    std::vector<uint64_t> table_slots;
};
int main() {
    unsigned n = 0, failures = 0;
    auto check = [&](bool ok, const char *why) { ++n; if (!ok) { ++failures; std::printf("FAIL %s\n", why); } };
    Spec s;
    check(permanent_carplay_guide(s, true), "verified 105");
    s.slot = 0x103; check(permanent_carplay_guide(s, true), "verified 103");
    check(!permanent_carplay_guide(s, false), "not ID7 policy");
    s.slot = 0; s.table_slots = {0x103, 0x105}; check(permanent_carplay_guide(s, true), "auto slot before observation");
    s.table_slots.push_back(0x104); check(!permanent_carplay_guide(s, true), "foreign slot refused");
    s = Spec(); s.slot = 0x323; check(!permanent_carplay_guide(s, true), "HUD refused");
    s = Spec(); s.take_over_contents.push_back(0x01000314); check(!permanent_carplay_guide(s, true), "seat belt content refused");
    s = Spec(); s.take_over_contents = {0x01000314}; check(!permanent_carplay_guide(s, true), "not navigation");
    s = Spec(); s.take_over_contents.clear(); check(!permanent_carplay_guide(s, true), "empty list");
    s = Spec(); s.content_class = 1; check(!permanent_carplay_guide(s, true), "foreign class");
    s = Spec(); s.take_over_stock = false; check(!permanent_carplay_guide(s, true), "disabled hold");
    s = Spec(); s.follows = "hud"; check(!permanent_carplay_guide(s, true), "foreign target");
    for (bool lead_on : {false,true}) for (bool lead_exists : {false,true}) for (bool lead_allows : {false,true}) {
        const bool declined = guide_declined(true, lead_exists, lead_allows);
        check(guide_wanted(true, lead_on, declined, true, false, false), "permanent independent of map");
        check(!guide_wanted(true, lead_on, declined, false, false, false), "no box no empty scene");
        check(!guide_wanted(true, lead_on, declined, true, true, false), "warning has priority");
        check(!guide_wanted(true, lead_on, declined, true, false, true), "failure budget unchanged");
    }
    check(!guide_wanted(false,false,false,true,false,false), "legacy waits for map");
    check(guide_wanted(false,true,false,true,false,false), "legacy map shown");
    check(!guide_wanted(false,true,guide_declined(false,true,false),true,false,false), "legacy respects map decline");
    std::printf("%u checks; %u failures\n", n, failures);
    return failures ? 1 : 0;
}
