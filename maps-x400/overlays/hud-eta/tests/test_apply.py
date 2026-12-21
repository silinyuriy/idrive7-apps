"""Exercise the overlay against the real corresponding Maps source archive."""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest

HERE = Path(__file__).resolve().parents[1]
REPO = HERE.parents[2]
spec = importlib.util.spec_from_file_location('hud_eta_apply', HERE / 'apply.py')
overlay = importlib.util.module_from_spec(spec)
spec.loader.exec_module(overlay)


def tree_digest(root):
    return {str(p.relative_to(root)): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in root.rglob('*') if p.is_file()}


class ApplyTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='maps-eta-apply-')
        self.root = Path(self.temp.name) / 'app'
        self.root.mkdir()
        prefix = './apps/robertn_waze_cluster/'
        with tarfile.open(REPO / 'maps-x400/packaged/x400-source.tar.gz') as archive:
            for member in archive.getmembers():
                if not member.isfile() or not member.name.startswith(prefix):
                    continue
                relative = Path(member.name[len(prefix):])
                self.assertNotIn('..', relative.parts)
                destination = self.root / relative
                destination.parent.mkdir(parents=True, exist_ok=True)
                destination.write_bytes(archive.extractfile(member).read())

    def tearDown(self):
        self.temp.cleanup()

    def test_real_source_is_complete_and_idempotent(self):
        overlay.apply(self.root)
        first = tree_digest(self.root)
        overlay.apply(self.root)
        self.assertEqual(tree_digest(self.root), first)
        app = json.loads((self.root / 'mgu-app.json').read_text())
        tree = self.root / app['tree']
        modules = set(app['modules'])
        for source in (HERE / 'files/src').rglob('*.js'):
            relative = source.relative_to(HERE / 'files/src')
            self.assertIn('src/' + str(relative), modules)
            self.assertEqual((self.root / 'src' / relative).read_bytes(), source.read_bytes())
        release = json.loads((self.root / 'release.json').read_text())
        self.assertEqual(release['requires']['cluster-render'], '0.8.24')
        package = json.loads((tree / 'package.json').read_text())
        self.assertEqual(package['mguAppStartType'], 'autostart')
        self.assertEqual(package['oapAppSettings']['visibility'], 'FOREGROUND')
        manifest = json.loads((tree / 'manifest.json').read_text())
        for iface, permissions in overlay.NAV_PROXIES.items():
            self.assertEqual(manifest['proxies'][iface], permissions)
            if iface.endswith('.GuidanceEventList'):
                self.assertEqual(permissions['methods'], ['queryContent'])
                self.assertNotIn('attributes', permissions)
            else:
                self.assertNotIn('methods', permissions)
                self.assertEqual(set(permissions['attributes'].values()), {'rs'})
        # The upstream generator must preserve every new Russian label.
        subprocess.run(['node', str(self.root / 'tools/gen_locales.js')], cwd=self.root, check=True, capture_output=True)
        result = subprocess.run(['node', str(self.root / 'tools/test_i18n.js')], cwd=self.root, text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stdout[-8000:] + result.stderr[-8000:])
        words = json.loads((tree / 'locales/ru.json').read_text())
        for en, ru in overlay.WORDS.items():
            self.assertEqual(words[en], ru)
        hmi = json.loads((tree / 'rhmiData/uiDescriptions/ID7/uiDescription.json').read_text())
        names = {c['name'] for c in hmi['containers']['1']['components'].values()}
        self.assertTrue({'wocEta', 'wocEtaPlace', 'wocEtaStatus', 'wocEtaReset'}.issubset(names))
        for path in (self.root / 'src').rglob('*.js'):
            subprocess.run(['node', '--check', str(path)], check=True, capture_output=True)
        for script in sorted((self.root / 'tests').glob('test_*.js')):
            subprocess.run(['node', str(script)], cwd=self.root, check=True, capture_output=True)

    def test_changed_upstream_anchor_fails_before_any_write(self):
        p = self.root / 'src/robertn_waze_cluster.js'
        text = p.read_text()
        text = text.replace("const { ProfileSync, sessionReader } = require('./profile_sync.js');", '// upstream renamed the profile API')
        p.write_text(text)
        before = tree_digest(self.root)
        with self.assertRaisesRegex(ValueError, 'entry hook'):
            overlay.apply(self.root)
        self.assertEqual(tree_digest(self.root), before)

    def test_native_layer_client_matches_reviewed_native_overlay(self):
        for filename in ['cluster_render_client.js', 'cluster_render_text.js']:
            expected = (REPO / 'maps-x400/packaged/cluster-render/files' / filename).read_text()
            # Published renderer can already contain the complete chained overlay.
            # Exact byte equality is stronger than replaying obsolete intermediate anchors.
            actual = (HERE / 'files/src' / filename).read_bytes()
            if expected.encode() == actual:
                continue
            # The packaged renderer already contains earlier overlays. Apply
            # only the candidate's new exact anchors first, then compare bytes.
            early = json.loads((HERE.parent / 'hud-collision' / 'fullview.json').read_text())['replacements']
            candidate = expected
            for patch in early:
                if patch['file'] != 'js/' + filename or patch['new'] in candidate:
                    continue
                self.assertEqual(candidate.count(patch['old']), 1)
                candidate = candidate.replace(patch['old'], patch['new'], 1)
            if candidate.encode() == actual:
                continue
            patches = []
            for name in ('patches.json','hud-fixed-map.json','carplay-preload.json','fullview.json'):
                patches.extend(json.loads((HERE.parent / 'hud-collision' / name).read_text())['replacements'])
            for patch in patches:
                if patch['file'] != 'js/' + filename or patch['new'] in expected:
                    continue
                self.assertEqual(expected.count(patch['old']), 1)
                expected = expected.replace(patch['old'], patch['new'], 1)
            self.assertEqual((HERE / 'files/src' / filename).read_bytes(),
                             expected.encode())


if __name__ == '__main__':
    unittest.main()
