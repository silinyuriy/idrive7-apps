'use strict';
// The app's personal service journal. No BMW/CBS data or diagnostic writes.
const LIMIT = 30;
const isNum = (n) => typeof n === 'number' && isFinite(n);
const dayStart = (ms) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };

// A manual entry has a date, not a time. Mileage orders services on the same day
// so importing one does not replace a later service merely because of its timestamp.
function compare(a, b) {
    const days = dayStart(a.at) - dayStart(b.at);
    return days || (isNum(a.km) && isNum(b.km) ? a.km - b.km : 0) || a.at - b.at;
}
function history(record) {
    if (!record) return [];
    const rows = Array.isArray(record.history) ? record.history.slice() : [];
    if (isNum(record.at) && !rows.some((e) => e.at === record.at && e.km === record.km)) rows.push({ km: record.km, at: record.at });
    return rows.filter((e) => e && isNum(e.at)).map((e) => ({ km: isNum(e.km) ? e.km : null, at: e.at })).sort(compare);
}

function parse(mileage, date, now, odometer) {
    const digits = String(mileage == null ? '' : mileage).trim().replace(/\s/g, '');
    if (!/^\d{1,7}$/.test(digits)) return { error: 'Enter the service mileage in whole kilometres.' };
    const km = Number(digits);
    if (isNum(odometer) && km > odometer) return { error: 'Service mileage cannot exceed the current odometer.' };
    const raw = String(date || '').replace(/\./g, '');
    if (!/^\d{8}$/.test(raw)) return { error: 'Enter the service date as DD.MM.YYYY.' };
    const d = Number(raw.slice(0, 2)), m = Number(raw.slice(2, 4)), y = Number(raw.slice(4));
    const at = new Date(y, m - 1, d).getTime(), check = new Date(at);
    if (y < 1970 || check.getFullYear() !== y || check.getMonth() !== m - 1 || check.getDate() !== d) {
        return { error: 'Enter a valid service date.' };
    }
    if (dayStart(at) > dayStart(now)) return { error: 'The service date cannot be in the future.' };
    return { entry: { km, at } };
}

// Return a new record; the caller saves it only after the user confirms.
function insert(record, entry) {
    const rows = history(record);
    if (rows.some((e) => dayStart(e.at) === dayStart(entry.at) && e.km === entry.km)) return { error: 'This service date and mileage are already recorded.' };
    if (isNum(entry.km) && rows.some((e) => isNum(e.km) && ((dayStart(e.at) < dayStart(entry.at) && e.km > entry.km) ||
        (dayStart(e.at) > dayStart(entry.at) && e.km < entry.km)))) return { error: 'The mileage does not match the order of the recorded service dates.' };
    rows.push(entry);
    rows.sort(compare);
    // Keep the existing 30-entry limit, but never silently discard the entry just entered.
    if (rows.length > LIMIT && rows.indexOf(entry) < rows.length - LIMIT) return { error: 'This item already has 30 more recent services. The older entry was not saved.' };
    const kept = rows.slice(-LIMIT), last = kept[kept.length - 1];
    return { record: { km: last.km, at: last.at, history: kept }, previous: last !== entry };
}

module.exports = { LIMIT, dayStart, compare, history, parse, insert };
