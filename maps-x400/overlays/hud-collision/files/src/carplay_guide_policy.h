/* SPDX-License-Identifier: GPL-3.0-or-later
 * Permanent, narrowly scoped iDrive 7 CarPlay maneuver-box presentation policy.
 * No phone, route, HUD, application or socket state participates in this rule.
 */
#ifndef CRS_CARPLAY_GUIDE_POLICY_H
#define CRS_CARPLAY_GUIDE_POLICY_H
#include <stdint.h>
#include <algorithm>

namespace crs {
inline bool carplay_guide_slot(uint64_t slot)
{
    return slot == 0x103 || slot == 0x105;
}

template<typename Spec>
bool permanent_carplay_guide(const Spec &s, bool id7_policy)
{
    if (!id7_policy || s.follows != "map" || !s.take_over_stock || s.content_class != 0 ||
        s.take_over_contents.size() != 1 || s.take_over_contents[0] != 0x01000310)
        return false;
    if (s.table_slots.empty())
        return carplay_guide_slot(s.slot);
    return (s.slot == 0 || carplay_guide_slot(s.slot)) &&
           std::all_of(s.table_slots.begin(), s.table_slots.end(), carplay_guide_slot);
}

inline bool guide_declined(bool permanent, bool lead_exists, bool lead_allows)
{
    return !permanent && lead_exists && !lead_allows;
}

inline bool guide_wanted(bool permanent, bool lead_on, bool declined, bool boxed, bool blocked, bool given_up)
{
    return (permanent || lead_on) && !declined && boxed && !blocked && !given_up;
}
} // namespace crs
#endif
