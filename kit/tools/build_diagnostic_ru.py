#!/usr/bin/env python3
"""Package/audit Russian diagnostic descriptions independently of UI text.

Normal builds use the committed catalog and need no source database. --report
checks coverage against the bundled English database. Unknown descriptions stay
English. Use import_diagnostic_ru.py to create diagnostic-full.ru.json from EN/RU
DiagDocDb databases.
"""
import argparse
from collections import Counter
import csv
import hashlib
import json
from pathlib import Path
import re

from build_diagnostic_zh import database_strings, normalize
from import_diagnostic_ru import hex_values

ROOT = Path(__file__).resolve().parents[2]
LOCALIZATION = ROOT / 'kit/localization'


FUSE = re.compile(r'(EVSV|IPB|ZIMH), electronic fuse (\d+)(?: \(([^()]+)\))?: (.+)')
FUSE_USE = {
    None: '',
    'for external power supply': ' (внешнее электропитание)',
    'for heating of front radar sensor': ' (обогрев переднего радиолокационного датчика)',
    'for terminal 30B relay F7': ' (реле F7 клеммы 30B)',
}


def read_clauses(filename):
    result = {}
    for line in (LOCALIZATION / filename).read_text(encoding='utf-8').splitlines():
        if line and not line.startswith('#'):
            key, value = line.split('\t')
            if not value or key in result:
                raise ValueError('Invalid or repeated diagnostic rule: ' + key)
            result[key] = value
    return result


def translate_fuse(source, clauses):
    match = FUSE.fullmatch(source)
    if not match:
        return None
    ecu, number, use, condition = match.groups()
    if use not in FUSE_USE or condition.lower() not in clauses:
        return None
    return f'{ecu}, электронный предохранитель {number}{FUSE_USE[use]}: {clauses[condition.lower()]}'


# Boundaries keep ECU names such as DME2 or SME2t literal. A dotted signal ID
# and a hexadecimal identifier each remain one token, including leading zeroes.
NUMBER_TOKEN = re.compile(r'(?<![a-zA-Z0-9_])(?:0x[0-9a-fA-F]+|[0-9]+(?:\.[0-9]+)*)(?![a-zA-Z0-9_])')


def translate_numbered(source, templates):
    if '{' in source or '}' in source:
        return None
    numbers = []
    def slot(match):
        numbers.append(match.group())
        return '{%d}' % (len(numbers) - 1)
    template = templates.get(NUMBER_TOKEN.sub(slot, source))
    return template.format(*numbers) if template else None


def build_catalog(texts):
    full = LOCALIZATION / 'diagnostic-full.ru.json'
    imported = json.loads(full.read_text(encoding='utf-8'))
    values = {source: value for source, value in imported.items() if source in texts}
    origins = dict.fromkeys(values, 'context_match')
    clauses = read_clauses('diagnostic-efuse.ru.tsv')
    templates = read_clauses('diagnostic-numbered.ru.tsv')
    for key, value in templates.items():
        slots = re.compile(r'\{\d+\}')
        if not slots.search(key) or Counter(slots.findall(key)) != Counter(slots.findall(value)):
            raise ValueError('Numbered diagnostic template has different parameters: ' + key)
    for source in sorted(texts - values.keys()):
        translation = translate_fuse(source, clauses) or translate_numbered(source, templates)
        if translation:
            values[source] = translation
            origins[source] = 'rule_generated'
    ui = json.loads((ROOT/'kit/runtime/locales/ru.json').read_text(encoding='utf-8'))
    for source, value in ui.items():
        if source not in values and len(source) > 20 and '{' not in source and '|' not in source:
            values[source] = value
            origins[source] = 'ui_match'
    for name, status in [('overrides', 'existing_override'), ('reviewed', 'source_reviewed')]:
        entries = json.loads((LOCALIZATION / f'diagnostic-{name}.ru.json').read_text(encoding='utf-8'))
        values.update(entries)
        origins.update(dict.fromkeys(entries, status))
    for source in values:
        value = re.sub(r'[\x00-\x1f\x7f]', ' ', values[source])
        values[source] = re.sub(r' +', ' ', value).strip()
    for source, value in list(values.items()):
        values.setdefault(normalize(source), value)
    return values, origins


def catalog():
    return build_catalog(database_strings())[0]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--report', type=Path, required=True)
    parser.add_argument('--require-complete', action='store_true')
    args = parser.parse_args()
    args.report.mkdir(parents=True, exist_ok=True)
    texts = database_strings()
    values, origins = build_catalog(texts)
    untranslated = sorted(texts - values.keys())
    number = re.compile(r'(?<![A-Za-z0-9_])\d+(?:\.\d+)*(?![A-Za-z0-9_])')
    for source in texts - set(untranslated):
        if re.search(r'<unk>|\u2047|\ufffd', values[source]):
            raise ValueError('Invalid translation placeholder: ' + source)
        translated_numbers = re.sub(r'(?<=\d),(?=\d)', '.', values[source])
        if Counter(number.findall(source)) - Counter(number.findall(translated_numbers)):
            raise ValueError('Numeric literal lost: ' + source)
        if normalize(source) not in values:
            raise ValueError('Normalized display key missing: ' + source)
        if hex_values(source) - hex_values(values[source]):
            raise ValueError('Hex ID lost: ' + source)
    statuses = {source: origins.get(source, 'normalized_match' if source in values else 'missing')
                for source in texts}
    counts = dict(sorted(Counter(statuses.values()).items()))
    stats = {
        'database_sha256': hashlib.sha256((ROOT/'apps/dtc_scanner/dtc_db.pack').read_bytes()).hexdigest(),
        'database_unique': len(texts),
        'mapped': len(texts) - len(untranslated),
        'by_review_status': counts,
        'russian_descriptions': sum(bool(re.search(r'[А-Яа-яЁё]', values[s])) for s in texts if s in values),
        'missing': len(untranslated),
        'catalog_keys': len(values),
        'review_pending': len(texts) - counts.get('source_reviewed', 0),
    }
    with (args.report/'translations.csv').open('w', encoding='utf-8-sig', newline='') as f:
        writer = csv.writer(f)
        writer.writerow(['source', 'translation', 'review_status'])
        writer.writerows((s, values.get(s, ''), statuses[s]) for s in sorted(texts))
    (args.report/'missing.txt').write_text('\n'.join(untranslated) + ('\n' if untranslated else ''), encoding='utf-8')
    (args.report/'coverage.json').write_text(json.dumps(stats, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
    print(json.dumps(stats, ensure_ascii=False))
    if args.require_complete and stats['review_pending']:
        raise SystemExit(f"Diagnostic release blocked: {len(untranslated)} missing, "
                         f"{stats['review_pending']} descriptions pending source review (including missing)")


if __name__ == '__main__':
    main()
