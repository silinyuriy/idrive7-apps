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
import diagnostic_network_ru as network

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


def translate_numbered(source, templates, ignore_case=False):
    if '{' in source or '}' in source:
        return None
    numbers = []
    def slot(match):
        numbers.append(match.group())
        return '{%d}' % (len(numbers) - 1)
    key = NUMBER_TOKEN.sub(slot, source)
    template = templates.get(key.lower() if ignore_case else key)
    return template.format(*numbers) if template else None



# Identifiers are case sensitive (e.g. SME2t). Unknown words, modifiers and
# nesting remain untranslated unless every clause can be accounted for.
ECU_NAMES = set('''
ACC ACC/FRSF ACP ACSM ADCAML ADCAMM AHL AHM AL ALBBF ALBFA AMPH AMPT ASD BATT12 BATT48 BATT48t BATTHAF
BCP BDC BDC-ZGM BFE BM BMTHL BMTHR CAS CBX-ECALL CBX-MEDIA CCC-GW CCU CDM CDMR CHAMP CID CON CPM CTM
CVM2 CVM DCS DDE DDE2 DKG DLPVL DLPVR DME2 DME DSC DVDC EARSH EARSV EDC EDME EGS-EME EGS EKPS ELV EME2
EME2t EME48 EME48t EME EMF ENS EPS ETC EVSV FCON FD2 FD FKA FLA FLEL FLER FRM FRS FRSF FZD GWS GZAR
HIM HKA HKFM HKL HMIT HMMK HRSNL HRSNML HRSNR HSR HU-B HU-H HUD ICM IHKA IPB IPF IPF2 JBE KAFAS KBM
KFS KGM KLE KOMBI LDM LEM LHML LHMR LIDARVM LIM MID MPAD2 MPAD2t MPAD MPM NVE PADI PCU48 PCU48t PCU PDC
PM PMA PSC QMVH RAD RAM RDME REM REMALI REMARE REME RFK RLMAL RLMAR RLMIL RLMIR RSE RSNECU RVC SAMH SAMV
SAS SASL SASR SBSR SC48 SC48t SCR SEC SFS SFZ SGR-EME SGR48 SGR48t SHD SINE SMBF SMBFH SME SME1t SME2t
SMFA SMFAH SMG SPNMHL SPNMHR SPNMVL SPNMVR SRSKHL SRSKHR SRSKVL SRSKVR SRSNML SRSNMR SRSNVL SRSNVR SSBF
STVL STVR SVT SWW SZL SZM TBX TCB TCU TFE TMBF TMBFH TMFA TMFAH TSG-BF TSG-FA TSGBF TSGBFH TSGFA TSGFAH
UCAP USS USSS V2X VIP VM VS VSG2t VSG WCMH WCMV2 WCMV ZGM2 ZGM ZIMH ZLRE CE GM ASA SBSL LM SSH RDC ARS MRS
BAT-HAD SEC1 EHC CIM SSFA CIC HPAD2 IPA2 CA ABS DWA IPA SEC2 VTG VDM SBE STH CCC-A SHZH CCC-BO HPAD DDC IPB2 CAN-FD PT-CAN2 PT-CAN DAB CAN_IPB_2 DOBD FlexRay
'''.split()) | {'DME 2'}


def clause_table(filename):
    entries = read_clauses(filename)
    table = {key.lower(): value for key, value in entries.items()}
    for key, value in entries.items():
        slots = r'\{[0-9]+\}'
        if Counter(re.findall(slots, key)) != Counter(re.findall(slots, value)):
            raise ValueError('Different clause parameters: ' + key)
    if len(table) != len(entries):
        raise ValueError('Duplicate case-insensitive clause in ' + filename)
    return table


def match_clause(text, table):
    # Match the case-folded literal while retaining numbers from the original.
    if "{" in text or "}" in text:
        return None
    key = text.lower()
    return table.get(key) or translate_numbered(text, table, ignore_case=True)


def whole_message(source, messages):
    ecu, _, message = source.partition(': ')
    if ecu in ECU_NAMES:
        ru = match_clause(message, messages)
        if ru:
            return ecu + ': ' + ru
    return match_clause(source, messages)


def subject_condition(source, subjects, conditions):
    head, sep, fault = source.rpartition(': ')
    condition = match_clause(fault, conditions)
    if not sep or not condition:
        return None
    parts = re.split(r'([,:] )', head)
    for i in range(0, len(parts), 2):
        part = parts[i]
        if part in ECU_NAMES:
            continue
        ru = match_clause(part, subjects)
        motor = re.fullmatch(r'servomotor M([0-9]+)', part, re.I)
        if not ru and motor:
            ru = subjects['servomotor m{0}'].format(motor[1])
        if not ru:
            return None
        parts[i] = ru if i else ru[0].upper() + ru[1:]
    return ''.join(parts) + sep + condition


def has_russian_text(target):
    return bool(re.search(r'[А-Яа-яЁё]', target))


def build_catalog(texts):
    full = LOCALIZATION / 'diagnostic-full.ru.json'
    imported = json.loads(full.read_text(encoding='utf-8'))
    values = {source: value for source, value in imported.items() if source in texts and has_russian_text(value)}
    origins = dict.fromkeys(values, 'context_match')
    for source, value in values.items():
        corrected = network.correct_endpoints(source, value)
        if corrected:
            values[source] = corrected
            origins[source] = 'endpoints_corrected'
    clauses = read_clauses('diagnostic-efuse.ru.tsv')
    templates = read_clauses('diagnostic-numbered.ru.tsv')
    for key, value in templates.items():
        slots = re.compile(r'\{\d+\}')
        if not slots.search(key) or Counter(slots.findall(key)) != Counter(slots.findall(value)):
            raise ValueError('Numbered diagnostic template has different parameters: ' + key)
    labels = network.terms(imported)
    reviewed_labels = read_clauses('diagnostic-network.ru.tsv')
    messages = clause_table('diagnostic-messages.ru.tsv')
    subjects = clause_table('diagnostic-subjects.ru.tsv')
    conditions = clause_table('diagnostic-conditions.ru.tsv')
    for source in sorted(texts - values.keys()):
        translation = (translate_fuse(source, clauses) or translate_numbered(source, templates)
                       or network.translate(network.parse(source), labels, reviewed_labels)
                       or subject_condition(source, subjects, conditions)
                       or whole_message(source, messages))
        if translation:
            values[source] = translation
            origins[source] = 'rule_generated'
    ui = json.loads((ROOT/'kit/runtime/locales/ru.json').read_text(encoding='utf-8'))
    for source, value in ui.items():
        if source not in values and len(source) > 20 and '{' not in source and '|' not in source:
            values[source] = value
            origins[source] = 'ui_match'
    for name, status in [('overrides', 'existing_override'), ('reviewed', 'source_reviewed'),
                         ('conflicts', 'source_conflict')]:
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



# Only compare a single, complete short-circuit clause. A diagnosis that
# lists alternatives ("ground or B+") cannot be reduced to a polarity.
POSITIVE = re.compile(r'(?:short(?: circuit)? (?:to|with|against) (?:b\+|positive(?: b\+)?)|b\+ short circuit)')
GROUND = re.compile(r'(?:short(?:ed| circuit)? (?:to|against) (?:ground(?: potential)?|earth)|ground short circuit)')
RU_SHORT = re.compile(r'(?:кз|короткое замыкание) на (плюс|b\+|плюс b\+|массу|минус)')


def check_polarity(source, target):
    en = source.rpartition(': ')[2].strip().lower()
    ru = RU_SHORT.fullmatch(target.rpartition(': ')[2].strip().lower())
    if not ru:
        return
    positive = ru[1] in ('плюс', 'b+', 'плюс b+')
    if (positive and GROUND.fullmatch(en)) or (not positive and POSITIVE.fullmatch(en)):
        raise ValueError('Short-circuit polarity reversed: ' + source)


# Compare explicit whole side names. Avoid matching abbreviations, the
# "прав" in "управление" or a side in descriptions which name both sides.
EN_SIDE = re.compile(r'\b(left|right)\b', re.I)
RU_SIDE = re.compile(r'\b(слева|справа|(?:лев|прав)(?:ого|ая|ый|ое|ых|ом|ому|ой|ую|ым|ые|ыми))\b', re.I)


def check_side(source, target):
    en = set(EN_SIDE.findall(source.lower()))
    ru = {'left' if side.startswith(('лев', 'слев')) else 'right'
          for side in RU_SIDE.findall(target.lower())}
    if len(en) == len(ru) == 1 and en != ru:
        raise ValueError('Left/right reversed: ' + source)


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
        identifier = re.match(r'(?:newDFC|xDFC|DFC|newFault)_[A-Za-z0-9_]+(?=:)', source)
        if identifier and identifier[0] not in values[source]:
            raise ValueError('Internal diagnostic identifier changed: ' + source)
        if not has_russian_text(values[source]):
            raise ValueError('Mapped diagnostic has no Russian text: ' + source)
        if re.search(r'<unk>|\u2047|\ufffd', values[source]):
            raise ValueError('Invalid translation placeholder: ' + source)
        check_polarity(source, values[source])
        check_side(source, values[source])
        if network.correct_endpoints(source, values[source]):
            raise ValueError('Endpoint mismatch in final catalog: ' + source)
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
        'russian_descriptions': sum(has_russian_text(values[s]) for s in texts if s in values),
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
