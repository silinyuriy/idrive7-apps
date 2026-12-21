"""Exercise the collision overlay on the actual corresponding native source.

Host binaries here are tests only. They are never packaged for the vehicle.
The production pipeline must use the reviewed Ubuntu18.04 target toolchain.
"""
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
spec = importlib.util.spec_from_file_location('hud_collision_overlay', HERE / 'apply.py')
overlay = importlib.util.module_from_spec(spec)
spec.loader.exec_module(overlay)


class NativeCollisionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(prefix='maps-hud-native-tests-')
        cls.root = Path(cls.temp.name)
        prefix = './native/cluster-render/'
        with tarfile.open(REPO / 'maps-x400/packaged/x400-source.tar.gz') as archive:
            for member in archive.getmembers():
                if not member.isfile() or not member.name.startswith(prefix):
                    continue
                rel = Path(member.name[len(prefix):])
                if '..' in rel.parts:
                    raise ValueError('Unsafe source path')
                dest = cls.root / rel
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(archive.extractfile(member).read())
        overlay.apply(cls.root)
        cls.inputs = {p: hashlib.sha256(p.read_bytes()).hexdigest()
                      for p in overlay.planned(cls.root)}

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def test_native_collision_and_flush_regressions(self):
        result = subprocess.run(['make', '-j4', 'build/host/avoid_video_test'],
                                cwd=self.root, text=True, capture_output=True, timeout=300)
        self.assertEqual(result.returncode, 0, result.stdout[-3000:] + result.stderr[-3000:])
        result = subprocess.run([str(self.root / 'build/host/avoid_video_test')],
                                cwd=self.root, text=True, capture_output=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn('avoid_video: 0 failures', result.stdout)
        self.assertIn('fade-out hidden-but-drawn pending map still blocks text', result.stdout)

    def test_fixed_map_overlap(self):
        result = subprocess.run(['make', '-j4', 'build/host/fixed_map_overlap_test'],
                                cwd=self.root, text=True, capture_output=True, timeout=300)
        self.assertEqual(result.returncode, 0, result.stdout[-3000:] + result.stderr[-3000:])
        result = subprocess.run([str(self.root / 'build/host/fixed_map_overlap_test')],
                                cwd=self.root, text=True, capture_output=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn('fixed_map_overlap: 0 failures', result.stdout)
        self.assertIn('unrelated video remains protected', result.stdout)

    def test_permanent_carplay_policy(self):
        exe = self.root / 'carplay-guide-policy-test'
        subprocess.run(['c++', '-std=c++14', '-Wall', '-Wextra', '-Werror',
                        '-I' + str(self.root / 'src'),
                        str(HERE / 'tests/carplay_guide_policy_test.cpp'), '-o', str(exe)],
                       check=True, capture_output=True, timeout=60)
        result = subprocess.check_output([str(exe)], text=True, timeout=20)
        self.assertIn('47 checks; 0 failures', result)

    def test_permanent_carplay_slot_regressions(self):
        result = subprocess.run(['make', '-j4', 'build/host/slots_test'],
                                cwd=self.root, text=True, capture_output=True, timeout=300)
        self.assertEqual(result.returncode, 0, result.stdout[-3000:] + result.stderr[-3000:])
        result = subprocess.run([str(self.root / 'build/host/slots_test')],
                                cwd=self.root, text=True, capture_output=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stdout[-4000:] + result.stderr[-4000:])
        self.assertIn('permanent policy without map or HUD: only guide requested', result.stdout)
        self.assertIn('permanent policy still releases for seat-belt warning', result.stdout)
        self.assertIn('next appearance is suppressed, no route signal required', result.stdout)
        self.assertIn('guide early: requests free 105 before first box', result.stdout)
        self.assertIn('guide early: yields immediately to warning', result.stdout)
        self.assertIn('guide early: releases on cancel or expiry', result.stdout)
        self.assertIn('guide preload: one known free slot, load without request', result.stdout)
        self.assertIn('guide preload: native warning cancels preparation', result.stdout)
        self.assertIn('guide preload: route cancel releases unmapped scene', result.stdout)
        self.assertIn('guide preload: actual box maps existing fetch, no second load', result.stdout)
        self.assertIn('guide preload: warning after prepared map releases guide', result.stdout)
        self.assertIn('guide preload: unsupported transport retains native behavior', result.stdout)

    def test_preview_default_rectangles_match_native_geometry(self):
        source = self.root / 'geometry-check.cpp'
        source.write_text('''#include "kit/map_geometry.h"
#include <cstdio>
int main() {
    for (unsigned w: {800u, 480u}) {
        const auto q = crk::map_quad(w, w == 800 ? 480 : 240, 1088, 480);
        std::printf("%u,%u,%u,%u\\n", q.x, q.y, q.w, q.h);
    }
}
'''.replace('#include <cstdio>', '#include <cstdio>\n#include <initializer_list>'))
        exe = self.root / 'geometry-check'
        subprocess.run(['c++', '-std=c++14', '-I' + str(self.root), str(source),
                        str(self.root / 'kit/map_geometry.cpp'), '-o', str(exe)],
                       check=True, capture_output=True, timeout=60)
        actual = subprocess.check_output([str(exe)], text=True).splitlines()
        self.assertEqual(actual, ['173,140,453,200', '0,14,480,212'])

    def test_overlay_is_idempotent(self):
        overlay.apply(self.root)
        self.assertEqual({p: hashlib.sha256(p.read_bytes()).hexdigest() for p in self.inputs}, self.inputs)

    def test_changed_anchor_fails_before_writes(self):
        with tempfile.TemporaryDirectory(prefix='maps-hud-anchor-') as tmp:
            root = Path(tmp)
            for name in {e['file'] for f in ('patches.json','carplay-guide.json','hud-fixed-map.json','carplay-preload.json','carplay-early.json','fullview.json')
                         for e in json.loads((HERE / f).read_text())['replacements']}:
                dest = root / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes((self.root / name).read_bytes())
            path = root / 'src/layer.h'
            path.write_text(path.read_text().replace('bool avoid_video = false;', 'bool an_upstream_change = false;'))
            before = {p: p.read_bytes() for p in root.rglob('*') if p.is_file()}
            with self.assertRaisesRegex(ValueError, 'upstream anchor changed'):
                overlay.apply(root)
            self.assertEqual({p: p.read_bytes() for p in root.rglob('*') if p.is_file()}, before)


if __name__ == '__main__':
    unittest.main()
