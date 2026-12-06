#!/usr/bin/env python3
"""Package/audit Russian diagnostic descriptions independently of UI text.

Normal builds use the committed catalog and need no source database. --report
checks coverage against the bundled English database. Unknown descriptions stay
English. Use import_diagnostic_ru.py to create diagnostic-full.ru.json from EN/RU
DiagDocDb databases.
"""
import argparse
import csv
import hashlib
import json
from pathlib import Path
import re
import struct
import zlib

from build_diagnostic_zh import database_strings, normalize

ROOT = Path(__file__).resolve().parents[2]
LOCALIZATION = ROOT / 'kit/localization'


def catalog():
    full = LOCALIZATION / 'diagnostic-full.ru.json'
    imported = json.loads(full.read_text(encoding='utf-8')) if full.is_file() else {}
    texts = database_strings()
    values = {source: value for source, value in imported.items() if source in texts}
    # These entries shipped in the original diagnostic pack. Keep its source
    # independent from changes to the screen and menu vocabulary.
    legacy = json.loads((LOCALIZATION/'diagnostic-legacy.ru.json').read_text(encoding='utf-8'))
    values.update(legacy)
    # Exact, complete source descriptions only. Keeping this list separate lets
    # a release add reviewed translations without changing the lookup algorithm
    # or importing the draft branch's general translation rules.
    reviewed = LOCALIZATION / 'diagnostic-reviewed.ru.json'
    if reviewed.is_file():
        def exact_pairs(items):
            result = {}
            for source, value in items:
                if source in result or not isinstance(value, str) or not value.strip():
                    raise ValueError('Invalid or duplicate exact diagnostic translation: ' + source)
                result[source] = value
            return result
        exact = json.loads(reviewed.read_text(encoding='utf-8'), object_pairs_hook=exact_pairs)
        if not isinstance(exact, dict):
            raise ValueError('Exact diagnostic catalog must be a JSON object')
        unknown = set(exact) - texts
        if unknown:
            raise ValueError('Exact diagnostic source absent from database: ' + sorted(unknown)[0])
        values.update(exact)
    overrides = LOCALIZATION / 'diagnostic-overrides.ru.json'
    if overrides.is_file():
        values.update(json.loads(overrides.read_text(encoding='utf-8')))
    for source in values:
        value = re.sub(r'[\x00-\x1f\x7f]', ' ', values[source])
        values[source] = re.sub(r' +', ' ', value).strip()
    for source, value in list(values.items()):
        values.setdefault(normalize(source), value)
    return values


def database_record_stats(values):
    """Count DTCs separately from lookup contexts and distinct descriptions.

    A context is one (logical table, DTC) entry: ECU variant, diagnostic address,
    or code-only fallback. Repeated copies in these tables are not extra DTCs.
    The ambiguous table contains numbers of possible meanings, not descriptions.
    """
    data = (ROOT/'apps/dtc_scanner/dtc_db.pack').read_bytes()
    if data[:8] != b'MGUPACK1':
        raise ValueError('Not an MGUPACK1 database')
    length = struct.unpack('<I', data[8:12])[0]
    index = json.loads(zlib.decompress(data[12:12+length], -15))
    base = 12 + length
    tables = {}
    for name, (offset, size) in index['files'].items():
        logical = name.split('#')[0]
        if logical.startswith('tables/'):
            entries = json.loads(zlib.decompress(data[base+offset:base+offset+size], -15))
            table = tables.setdefault(logical, {})
            if table.keys() & entries.keys():
                raise ValueError('Duplicate DTC in packed table: ' + logical)
            table.update(entries)
    codes, covered_codes, missing_codes, ambiguous_codes = set(), set(), set(), set()
    records = missing_records = 0
    for name, entries in tables.items():
        for code, source in entries.items():
            if not re.fullmatch(r'[0-9A-F]{6}', code):
                raise ValueError('Invalid DTC in packed table: ' + name + ': ' + code)
            if name == 'tables/ambiguous.json':
                ambiguous_codes.add(code)
            elif isinstance(source, str):
                records += 1
                codes.add(code)
                if source in values:
                    covered_codes.add(code)
                else:
                    missing_records += 1
                    missing_codes.add(code)
    return {
        'database_codes_with_text': len(codes),
        'database_context_records': records,
        'database_ambiguous_codes': len(ambiguous_codes),
        'database_all_codes_including_ambiguous': len(codes | ambiguous_codes),
        'mapped_context_records': records - missing_records,
        'missing_context_records': missing_records,
        'codes_with_any_missing_text': len(missing_codes),
        'codes_with_only_missing_texts': len(codes - covered_codes),
        'codes_with_all_texts_covered': len(codes - missing_codes),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--report', type=Path, required=True)
    parser.add_argument('--require-complete', action='store_true')
    args = parser.parse_args()
    args.report.mkdir(parents=True, exist_ok=True)
    values = catalog()
    texts = database_strings()
    untranslated = sorted(texts - values.keys())
    number = re.compile(r'(?<![A-Za-z0-9_])\d+(?:\.\d+)*(?![A-Za-z0-9_])')
    from collections import Counter
    for source in texts - set(untranslated):
        if re.search(r'<unk>|\u2047|\ufffd', values[source]):
            raise ValueError('Invalid translation placeholder: ' + source)
        translated_numbers = re.sub(r'(?<=\d),(?=\d)', '.', values[source])
        if Counter(number.findall(source)) - Counter(number.findall(translated_numbers)):
            raise ValueError('Numeric literal lost: ' + source)
        if normalize(source) not in values:
            raise ValueError('Normalized display key missing: ' + source)
        from import_diagnostic_ru import hex_values
        if hex_values(source) - hex_values(values[source]):
            raise ValueError('Hex ID lost: ' + source)
    russian_descriptions = sum(bool(re.search(r'[А-Яа-яЁё]', values[s])) for s in texts if s in values)
    stats = {
        'database_sha256': hashlib.sha256((ROOT/'apps/dtc_scanner/dtc_db.pack').read_bytes()).hexdigest(),
        'database_unique': len(texts),
        'translated': len(texts) - len(untranslated),
        'russian_descriptions': russian_descriptions,
        'missing': len(untranslated),
        'non_russian_mapped_unique': len(texts) - len(untranslated) - russian_descriptions,
        'missing_russian_unique': len(texts) - russian_descriptions,
        'catalog_keys': len(values),
        'review_status': 'context-matched base plus exact source translations; not all descriptions individually verified',
        'counting_method': {
            'database_unique': 'distinct exact source descriptions in the packed lookup tables',
            'database_codes_with_text': 'distinct six-digit DTCs having a description, regardless of ECU/table',
            'database_context_records': 'entries keyed by logical lookup table and DTC; includes repeated fallback copies',
            'database_ambiguous_codes': 'DTCs with a count of alternative meanings instead of a single description',
            'missing': 'source descriptions without an exact or normalized catalog key',
            'missing_russian_unique': 'missing plus mapped values without Cyrillic; includes untranslated identifiers',
        },
    }
    stats.update(database_record_stats(values))
    with (args.report/'translations.csv').open('w', encoding='utf-8-sig', newline='') as f:
        writer = csv.writer(f)
        writer.writerow(['source', 'translation'])
        writer.writerows((s, values[s]) for s in sorted(texts) if s in values)
    (args.report/'missing.txt').write_text('\n'.join(untranslated) + ('\n' if untranslated else ''), encoding='utf-8')
    (args.report/'coverage.json').write_text(json.dumps(stats, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
    print(json.dumps(stats, ensure_ascii=False))
    if args.require_complete and untranslated:
        raise ValueError('%d missing translation keys' % len(untranslated))


if __name__ == '__main__':
    main()
