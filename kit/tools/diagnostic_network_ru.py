"""Translate complete network diagnostics, preserving the reported ECU roles and bus IDs."""
from collections import Counter, defaultdict
import re

FRAME = re.compile(r'(Message|Telegram|Signal|Missing message|Invalid signal)\b([^()]*)\(([^()]+)\)(.*)', re.I)
BODY = re.compile(r'(?:Сообщение|Сигнал)\s*\(([^()]+)\)', re.I)
ID = r'(?:0x[0-9A-Fa-f]+|[0-9]+(?:\.[0-9]+){1,})'
LABEL_ID = re.compile(r'(.+?)(,\s*(' + ID + r'))$')
ENDPOINT = r'[A-Z][A-Z0-9_]*(?:[-.][A-Z0-9_]+)*(?: [0-9]+)?'
ENDPOINTS = re.compile(ENDPOINT + r'(?:\s*/\s*' + ENDPOINT + r')*')
TOKEN = re.compile(r'0x[\dA-Fa-f]+|(?<!\w)\d+(?:\.\d+)*(?!\w)')
ROLE = {
    'receiver': 'получатель', 'recipient': 'получатель', 'receiving unit': 'получатель',
    'receives': 'получатель', 'sender': 'отправитель', 'transmitter': 'отправитель',
    'sending unit': 'отправитель', 'sent by': 'отправитель', 'transmits': 'отправитель',
}
ROLE_WORDS = '|'.join(sorted(ROLE, key=len, reverse=True))
PREFIX_ROLE = re.compile('(' + ROLE_WORDS + r')(?:\s+is\s+|\s*:\s*|\s+)(.+)', re.I)
POSTFIX_ROLE = re.compile(r'(.+?)\s+(?:(?:as|is)\s+)?(' + ROLE_WORDS + ')', re.I)
NAMED = {'instrument panel': 'комбинация приборов', 'instrument cluster': 'комбинация приборов',
         'head unit': 'головное устройство', 'automatic air conditioning': 'блок климат-контроля',
         'steering column switch cluster': 'блок подрулевых переключателей'}
# Values are complete fault conditions. Do not equate an undefined signal,
# an outdated message, a failed checksum and a message that was never received.
CONDITIONS = {
    'отсутствует': 'missing|absent|is absent|not present',
    'не получено': 'not received|is not received|was not received',
    'устарело': 'outdated|is outdated|not current|is not current|no longer current|not up to date|not up-to-date',
    'ошибка контрольной суммы': 'wrong checksum|faulty checksum|checksum faulty|checksum wrong|checksum fault|checksum error|incorrect checksum|has incorrect checksum|has an incorrect checksum|has wrong checksum|has faulty checksum|with incorrect checksum|with wrong checksum|with faulty checksum|has a checksum error',
    'истекло время ожидания': 'timeout',
    'недействителен': 'invalid|not valid|is not valid',
    'не определён': 'undefined|not defined|is not defined',
    'ошибка': 'faulty|defective|fault|error|incorrect',
}
CONDITION = {en: ru for ru, group in CONDITIONS.items() for en in group.split('|')}


def endpoint(clause):
    match = PREFIX_ROLE.fullmatch(clause)
    if match:
        role, value = match.groups()
    else:
        match = POSTFIX_ROLE.fullmatch(clause)
        if not match:
            return None
        value, role = match.groups()
    if not ENDPOINTS.fullmatch(value):
        value = NAMED.get(value.lower())
    return (ROLE[role.lower()], value) if value else None


def parse(source):
    match = FRAME.fullmatch(source)
    if not match:
        return None
    kind, prefix, subject, tail = match.groups()
    kind = kind.lower()
    condition = prefix.strip(' ,:').lower()
    if kind in ('missing message', 'invalid signal'):
        if condition:
            return None
        condition, kind = kind.split()
    clauses = re.split(r'\s*[,;]\s*', tail.strip(' ,;:'))
    if not condition and clauses and clauses[0].lower() in CONDITION:
        condition = clauses.pop(0).lower()
    if condition not in CONDITION:
        return None
    roles = {}
    for clause in clauses:
        role = endpoint(clause)
        if not role or role[0] in roles:
            return None
        roles[role[0]] = role[1]
    if not roles:
        return None
    return kind, subject, condition, roles


BUS_ID = re.compile(r'(?<![A-Za-z0-9])[A-Z][A-Z0-9_]{1,}(?![A-Za-z0-9])')
SIDE = {'left': r'лев', 'right': r'прав', 'front': r'перед|спереди', 'rear': r'зад|сзади'}


def compatible_subject(source, target):
    if Counter(TOKEN.findall(source)) != Counter(TOKEN.findall(target)):
        return False
    if Counter(BUS_ID.findall(source)) - Counter(BUS_ID.findall(target)):
        return False
    for side, russian in SIDE.items():
        if bool(re.search(r'\b' + side + r'\b', source, re.I)) != bool(re.search(russian, target, re.I)):
            return False
    return True


def terms(imported):
    # Reuse only an entire subject from paired BMW descriptions. Keep the
    # original ID and reject ambiguous translations, even if one is frequent.
    candidates = defaultdict(set)
    for source, target in imported.items():
        en = FRAME.fullmatch(source)
        ru = BODY.match(target)
        if not en or not ru:
            continue
        name, translation = en[3], ru[1]
        if not compatible_subject(name, translation):
            continue
        if not re.search(r'[А-Яа-яЁё]', translation):
            continue
        candidates[name].add(translation)
    return {name: next(iter(values)) for name, values in candidates.items() if len(values) == 1}


def translate(parsed, labels, reviewed_labels):
    if not parsed:
        return None
    kind, subject, condition, roles = parsed
    base = LABEL_ID.fullmatch(subject)
    if subject in reviewed_labels:
        label = reviewed_labels[subject]
    elif base and base[1] in reviewed_labels:
        label = reviewed_labels[base[1]] + base[2]
    elif re.fullmatch(r'(?:-\s*)?' + ID, subject):
        label = subject
    else:
        label = labels.get(subject)
    if not label:
        return None
    fault = CONDITION[condition]
    signal = kind == 'signal'
    if signal:
        fault = {'не получено': 'не получен', 'устарело': 'устарел'}.get(fault, fault)
    else:
        fault = {'недействителен': 'недействительно', 'не определён': 'не определено'}.get(fault, fault)
    details = [fault] + [role + ' ' + roles[role] for role in ('получатель', 'отправитель') if role in roles]
    return ('Сигнал' if signal else 'Сообщение') + ' (' + label + '): ' + ', '.join(details)

# Compare explicitly labelled endpoints only. Never infer a control unit from
# the first acronym, the numeric DTC or the punctuation inside the subject.
RU_ROLE = re.compile(r'(получатель|при[её]мник|отправитель|передатчик)\s+([^,:;()]+)', re.I)
RU_ROLES = {'получатель': 'получатель', 'приемник': 'получатель', 'приёмник': 'получатель',
            'отправитель': 'отправитель', 'передатчик': 'отправитель'}


def correct_endpoints(source, target):
    parsed = parse(source)
    if not parsed:
        return None
    subject = BODY.match(target)
    if not subject:
        return None
    matches = list(RU_ROLE.finditer(target, subject.end()))
    roles = [RU_ROLES[m[1].lower()] for m in matches]
    if len(roles) != len(set(roles)) or set(roles) != parsed[3].keys():
        return None
    # Retain any qualifier in the Russian body or endpoint. Only replace
    # the complete role value when both sides consist of comparable ECU IDs.
    result = target
    for role, match in reversed(list(zip(roles, matches))):
        original = parsed[3][role]
        old = match[2].strip()
        if target[match.end():].lstrip().startswith('('):
            continue
        if not ENDPOINTS.fullmatch(original) or not ENDPOINTS.fullmatch(old.upper()):
            continue
        def members(s):
            return {v.strip().upper() for v in s.split('/')}
        if members(original) != members(old):
            start = match.start(2)
            result = result[:start] + original + result[start + len(old):]
    return result if result != target else None
