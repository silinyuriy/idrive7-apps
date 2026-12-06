"""Apply the isolated UI correction to a temporary copy of the published JS panel."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
SRC = Path('maps-x400/packaged/robertn_waze_cluster/src')
PATCH = ROOT / 'kit/patches/maps-x400-panel.patch'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--node', default='node')
    node = parser.parse_args().node
    with tempfile.TemporaryDirectory() as name:
        work = Path(name)
        stage = work / SRC
        stage.mkdir(parents=True)
        for file in ('waze_cluster_control.js', 'locales.js', 'i18n.js'):
            shutil.copyfile(ROOT / SRC / file, stage / file)
        manifest = ROOT / SRC.parent / 'mgu-app.json'
        tree = json.loads(manifest.read_text())['tree']
        locales = stage.parent / tree / 'locales'
        locales.mkdir(parents=True)
        shutil.copyfile(manifest, stage.parent / 'mgu-app.json')
        shutil.copyfile(ROOT / SRC.parent / tree / 'locales/ru.json', locales / 'ru.json')
        panel = stage / 'waze_cluster_control.js'
        before = panel.read_bytes()
        old = b"const SAFE = '504x368+286+72';"
        new = b"const SAFE = '504x368+400+72';"
        # Run against an already corrected upstream snapshot as well.
        if before.count(new) != 1:
            if before.count(old) != 1:
                raise ValueError('Unrecognized panel geometry declaration')
            subprocess.run(['git', 'apply', str(PATCH)], cwd=work, check=True)
            if panel.read_bytes() != before.replace(old, new):
                raise ValueError('The UI correction changed more than its expected geometry')
        subprocess.run([node, str(ROOT / 'kit/tools/test_x400_panel.js'), str(stage)], check=True)


if __name__ == '__main__':
    main()
