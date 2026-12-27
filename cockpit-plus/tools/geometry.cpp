// SPDX-License-Identifier: GPL-3.0-or-later
// Check FullView against the decoder's actual 4:2:0 crop, including both even edges.
#include "map_rect.h"
#include <cassert>
#include <cstdio>

int main()
{
    woc::MapRect crop{}, place{};
    const woc::MapRect source{0, 120, 1088, 360}, dest{96, 40, 1728, 600};
    if (!woc::host_crop({0, 0, 1088, 480}, 1632, 720, source, dest, &crop, &place))
        return 1;
    assert(crop.x == 0 && crop.y == 180 && crop.w == 1632 && crop.h == 540);
    // The central projection is unchanged up to the rear corners of
    // the lowest marker. Test the resampled margins in capture.js.
    const int marker = place.y - 32 + ((686 - crop.y) * 576 + crop.h / 2) / crop.h;
    assert(marker == 548 && marker + 22 <= 570);
    assert(marker + 33 < 588 && 634 < place.y + place.h);
    assert(place.x == dest.x && place.y == dest.y && place.w == dest.w && place.h == dest.h);
    assert(place.x + (816 - crop.x) * place.w / crop.w == 960);
    std::puts("PASS: FullView decodes 1632x540 at (0,180) into 1728x600, marker (960,548)");
    const woc::MapRect centre{316, 0, 456, 480}, tall{724, 112, 472, 496};
    assert(woc::host_crop({0, 0, 1088, 480}, 1632, 720, centre, tall, &crop, &place));
    assert(crop.x == 474 && crop.y == 0 && crop.w == 684 && crop.h == 720);
    assert(place.x >= 724 && place.x + place.w <= 1196 && place.y + place.h <= 608);
    assert(place.x + (816 - crop.x) * place.w / crop.w == 960);
    std::puts("PASS: G30 protected crop 684x720, marker x=960");
}
