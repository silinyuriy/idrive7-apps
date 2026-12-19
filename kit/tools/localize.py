"""Fixed-language packages. Add a locales/<tag>.json catalog to build another language."""
# Translation by: 抖音 小白科技杂物社 / BiliBili 小白151 / GitHub JackieZ123430
import copy
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
LOCALES = ROOT / 'kit/runtime/locales'


def normalize_language(language):
    """Accept regional Korean and Spanish CLI tags while keeping one catalog/package identity."""
    tag = language.lower().replace('_', '-')
    return 'ko' if tag in ('ko', 'ko-kr') else 'es' if tag in ('es', 'es-es') else language


def credit(language):
    """A translation's credit (corner, settings rows, entry comment), shipped only in that language's
    builds: kit/localization/credit.<language>.json. None when the language has no credit file."""
    path = ROOT / 'kit/localization' / ('credit.%s.json' % language)
    return json.loads(path.read_text(encoding='utf-8')) if language != 'en' and path.exists() else None


def credit_name(language):
    """Settings-row name of a translation credit; Chinese keeps its original CN_CREDITS."""
    return 'CN_CREDITS' if language == 'zh-CN' else language.split('-')[0].upper() + '_CREDITS'


def zh_credit():
    return credit('zh-CN')


def languages():
    return ['en'] + sorted(p.stem for p in LOCALES.glob('*.json') if p.stem != 'en')


def discover_hmi_locales():
    """Discover shared BMW locale descriptors with a corresponding translation catalog."""
    descriptors = ROOT / 'kit/localization/hmi-locales'
    return {
        path.stem: json.loads(path.read_text(encoding='utf-8'))
        for path in sorted(descriptors.glob('*.json'))
        if (LOCALES / path.name).is_file()
    }


def load_locale(language):
    if language not in languages():
        raise ValueError('Unknown language: ' + language)
    return {} if language == 'en' else json.loads((LOCALES / (language + '.json')).read_text(encoding='utf-8'))


def text(value, words):
    s = str(value)
    return words.get(s, s).replace(' (default)', ' ' + words.get('(default)', '(default)'))


def package_version(version, language):
    revisions = json.loads((Path(__file__).parent / 'locale-revisions.json').read_text(encoding='utf-8'))
    return version if language == 'en' else version + '-' + language.lower().replace('-', '.') + '.' + str(revisions.get(language, 1))


def localize_spec(spec, language, words=None, localize_widget=True):
    language = normalize_language(language)
    words = load_locale(language) if words is None else words
    s = copy.deepcopy(spec)
    s['version'] = package_version(s['version'], 'en' if language == 'ru' else language)
    if language == 'ru' and s.get('texts', {}).get('ru', {}).get('description'):
        s['description'] = s['texts']['ru']['description']
    if language != 'ru':
        s['title'] = text(s['title'], words)
    if localize_widget and language in ('zh-CN', 'ru') and isinstance(s.get('startWidget'), dict) and 'name' in s['startWidget']:
        if language != 'ru' or s['startWidget']['name'] != s['title']:
            s['startWidget']['name'] = text(s['startWidget']['name'], words)
    for screen in s.get('screens', []):
        if 'title' in screen and not (language == 'ru' and screen['title'] == s['title']):
            screen['title'] = text(screen['title'], words)
        for button in screen.get('buttons', []):
            button[1] = text(button[1], words)
        for item in screen.get('items', []):
            if len(item) > 2 and isinstance(item[2], str):
                item[2] = text(item[2], words)
    for setting in s.get('settings', []):
        label = setting['label']
        if language == 'ru' and setting['key'] == 'redline' and label == 'Redline':
            label = 'Rev limit'
        if language == 'ru' and setting['key'] == 'drive' and label == 'Steering wheel':
            label = 'Steering wheel position'
        setting['label'] = text(label, words)
        if language == 'ru' and setting.get('group') == 'Units':
            setting['group'] = text('Measurement units', words)
        for option in setting.get('options', []):
            option[1] = text(option[1], words)
    return s


def unicode_resources(ui, strings, language='en', prefix='SID_CN_STATIC_', words=None):
    """Localize static resources; give initial Text cells stable Unicode StringIds (prefix + a number)."""
    words = load_locale(language) if words is None else words
    counter = [0]

    def visit(obj):
        if isinstance(obj, dict):
            value = obj.get('value')
            if obj.get('type') == 'Text' and isinstance(value, str) and value:
                sid = prefix + '%04d' % counter[0]
                counter[0] += 1
                strings[sid] = value
                obj.update(value=sid, type='StringId')
            else:
                for item in obj.values():
                    visit(item)
        elif isinstance(obj, list):
            for item in obj:
                visit(item)

    visit(ui)
    # build_ui emits the launcher SID first. Preserve its name on matching
    # title bars too, without changing ordinary controls like 'Redline'.
    launcher = next(iter(strings), '')
    app_name = strings.get(launcher) if language == 'ru' and launcher.endswith('_TITLE') else None
    for key in strings:
        if app_name and key.endswith('_TITLE') and strings[key] == app_name:
            continue
        strings[key] = text(strings[key], words)
        if credit(language) and key.endswith('_' + credit_name(language) + '_TITLE'):
            strings[key] = credit(language)['settingsTitle']
    for n in range(256):
        strings['SID_CN_DYNAMIC_%04d' % n] = ''
    if len(strings) > 1024:
        raise ValueError('HMI string bundle exceeds the verified 1024-resource budget')
