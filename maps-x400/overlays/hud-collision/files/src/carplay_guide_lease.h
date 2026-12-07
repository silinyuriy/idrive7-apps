/* SPDX-License-Identifier: GPL-3.0-or-later
 * Narrow, expiring request for the stock iDrive 7 CarPlay maneuver box.
 * It never changes the map/HUD targets or the existing hold arbitration.
 */
#ifndef CRS_CARPLAY_GUIDE_LEASE_H
#define CRS_CARPLAY_GUIDE_LEASE_H
#include <stdint.h>
#include <algorithm>
#include <string>

namespace crs {

inline bool carplay_guide_slot(uint64_t slot)
{
    return slot == 0x103 || slot == 0x105;
}

/* The existing hold must be configured ONLY for the verified CarPlay box.
 * Do not apply a route lease to any custom takeover list or other slot. */
template<typename Spec>
bool carplay_guide_scope(const Spec &s)
{
    if (s.follows != "map" || !s.take_over_stock || s.content_class != 0 ||
        s.take_over_contents.size() != 1 || s.take_over_contents[0] != 0x01000310)
        return false;
    if (s.table_slots.empty())
        return carplay_guide_slot(s.slot);
    return (s.slot == 0 || carplay_guide_slot(s.slot)) &&
           std::all_of(s.table_slots.begin(), s.table_slots.end(), carplay_guide_slot);
}

/* Per socket, not persistent and not restored after a reconnect. */
class CarplayGuideLease {
public:
    bool renew(const std::string &hide, int64_t now_ms)
    {
        if (hide == "0") { renewed_ms_ = -1; return true; }
        if (hide != "1" || now_ms < 0) return false;
        renewed_ms_ = now_ms;
        return true;
    }
    bool live(int64_t now_ms) const
    {
        return renewed_ms_ >= 0 && now_ms >= renewed_ms_ &&
               now_ms - renewed_ms_ < 3500;
    }
private:
    int64_t renewed_ms_ = -1;
};

} // namespace crs
#endif
