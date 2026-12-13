"""Run the pinned upstream Lights smoke test against the unpacked RU application on a fake head unit."""
from pathlib import Path
import subprocess
from build import once, original


def run(node, root, source):
    src = source / 'tests/p96_lights.smoke.js'
    original.require(original.digest(src) == '75fd81026f1edefa7c2d28074dfa76551dbb8a262880b2c63abc48c2ceccc14f',
                     'unexpected Lights test revision')
    js = src.read_text()
    # Test the installed modules, including the bundled Garage library and runtime.
    js = once(js, "path.join(__dirname, '..')", "path.join(__dirname, 'p96_lights')")
    js = once(js, "path.join(ROOT, 'kit', 'runtime')", "path.join(ROOT, 'kit')")
    js = once(js, "path.join(ROOT, 'apps', 'p96_lights')", "ROOT")
    js = once(js, next(line for line in js.splitlines() if line.startswith("fs.readdirSync(path.join(ROOT, 'lib'))")), '')
    js = once(js, "path.join(APP, 'app.json')", "path.join(RT, 'app-spec.json')")
    js = once(js, "path.join(dir, 'main.js')", "path.join(dir, 'garage_app.js')")
    # Isolate the simulated controllers. Otherwise two runs both use the same file in /tmp.
    js = once(js, "const path = require('path');", """const path = require('path');
const join = path.join;
path.join = (...parts) => {
    if (parts[0] === '/tmp' && /^p96-ambient/.test(parts[1])) parts[0] = __dirname;
    return join(...parts);
};""")
    # Inspect displayed words, not the English keys passed to Recorder.text().
    js = once(js, "drawn.push(String(s))",
              "drawn.push(arguments[5] && arguments[5].verbatim ? String(s) : require(path.join(RT, 'i18n')).t(s))")
    for en, ru in [
        (r'rest \d+ s more', r'До остывания ламп ещё \d+ с'),
        ('Left headlight, channel 3', 'Левая фара, канал 3'),
        ('Right headlight, channel 3', 'Правая фара, канал 3'),
        ('Body controller outputs on', 'Активные выходы BDC'),
        ('has not said its drive mode', 'Нет данных о режиме езды'),
        ('Last change, Sport: its colour sent to the lights', 'Режим Sport. Цвет передан модулям')
    ]:
        js = once(js, '/' + en + '/', '/' + ru + '/')
    script = Path(root) / 'smoke.js'
    script.write_text(js)
    subprocess.run([node, script], check=True, timeout=220)
