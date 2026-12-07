#!/usr/bin/env python3
"""Historical test scope is reproducible and never leaks into the repository."""
import subprocess
import tempfile
import unittest
from pathlib import Path

from reviewed_capture_tests import PREFIX, git, historical_tags, refs, scope_tags


class ReviewedCaptureTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        subprocess.run(['git', 'init', '-q', str(self.root)], check=True)
        git(self.root, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
            'commit', '-q', '--allow-empty', '-m', 'fixture')
        for v in ('0.5.0', '0.14.9', '0.14.29', '0.14.30', '0.15.0', '0.15.2', '0.14.29-rc1'):
            git(self.root, 'tag', 'waze-on-cluster@'+v)
        git(self.root, 'tag', 'cluster-render@0.8.24')
        git(self.root, 'remote', 'add', 'origin', 'https://example.invalid/original')
        self.original = refs(self.root)

    def test_numeric_scope(self):
        keep, other = scope_tags(self.original, (0, 14, 29))
        self.assertEqual(set(keep), {PREFIX+v for v in ('0.5.0','0.14.9','0.14.29')})
        self.assertEqual(set(keep)|set(other), set(self.original))

    def test_wildcard_fetch_and_restore(self):
        head = git(self.root, 'rev-parse', 'HEAD')
        with historical_tags(self.root, (0, 14, 29)) as keep:
            git(self.root, 'fetch', '--no-tags', 'origin', '+'+PREFIX+'*:'+PREFIX+'*')
            self.assertEqual(refs(self.root), keep)
            self.assertIn('cluster-render@0.8.24', git(self.root,'tag','-l').splitlines())
        self.assertEqual(refs(self.root), self.original)
        self.assertEqual(git(self.root, 'remote', 'get-url', 'origin'), 'https://example.invalid/original')
        self.assertEqual(git(self.root, 'rev-parse', 'HEAD'), head)

    def test_failure_restores(self):
        with self.assertRaisesRegex(RuntimeError,'fixture failure'):
            with historical_tags(self.root, (0, 14, 29)):
                raise RuntimeError('fixture failure')
        self.assertEqual(refs(self.root), self.original)
        self.assertEqual(git(self.root, 'remote', 'get-url', 'origin'), 'https://example.invalid/original')

    def test_missing_release_rejected(self):
        with self.assertRaisesRegex(ValueError,'Historical tags missing'):
            with historical_tags(self.root, (0, 14, 28)):
                self.fail('unexpected historical scope')
        self.assertEqual(refs(self.root), self.original)


if __name__ == '__main__':
    unittest.main()
