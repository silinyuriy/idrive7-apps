"""Network-free regressions for the update inventory and its failure cases."""
from contextlib import redirect_stdout
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import upstream_review as review


class ReviewTests(unittest.TestCase):
    def test_inventory(self):
        local = review.local_catalog()
        review.validate(review.read(review.SNAPSHOT), local)
        self.assertIn('p96_lights', local)
        self.assertIn('silin_standby', local)
        self.assertNotIn('p96_standby', local)
        self.assertIn('id7_cockpit_plus', local)
        self.assertIn('cockpit-fullview', local)

    def test_cockpit_source_pins_are_independent_of_store_versions(self):
        pins = review.pinned_sources()
        self.assertEqual(set(pins[review.COCKPIT]), {'id7_cockpit_plus', 'cockpit-fullview'})
        self.assertEqual(set(pins[review.MAPS]), set(review.MAP_IDS))
        sources = review.read(review.SNAPSHOT)['sources']
        sources[review.COCKPIT]['products']['id7_cockpit_plus']['version'] = '99.0.0'
        self.assertIn((review.COCKPIT, 'id7_cockpit_plus', pins[review.COCKPIT]['id7_cockpit_plus'],
                       '99.0.0'), list(review.pending(sources)))

    def test_store_guard_and_usable_releases(self):
        snapshot = review.read(review.SNAPSHOT)
        store = snapshot['sources'][review.STORE]['products']
        required = store['robertn_store']['requires']['mgu-store-guard']
        self.assertGreaterEqual(review.semver(store['mgu-store-guard']['version']), review.semver(required))
        store['mgu-store-guard']['version'] = '0.0.0'
        with self.assertRaisesRegex(ValueError, 'Incompatible release dependency'):
            review.validate(snapshot, review.local_catalog())
        del store['mgu-store-guard']
        with self.assertRaisesRegex(ValueError, 'Missing product|Untracked release dependency'):
            review.validate(snapshot, review.local_catalog())

    def test_native_release_dependencies(self):
        for component, dependency in (('mgu-updater', 'mgu-python'), ('mgu-uplink', 'mgu-updater'),
                                      ('mgu-render', 'mgu-deploy')):
            with self.subTest(component=component):
                snapshot = review.read(review.SNAPSHOT)
                products = snapshot['sources'][review.STORE]['products']
                self.assertIn(dependency, products[component]['requires'])
                products[dependency]['version'] = '0.0.0'
                with self.assertRaisesRegex(ValueError, 'Incompatible release dependency ' + dependency):
                    review.validate(snapshot, review.local_catalog())

    def test_tagged_dependencies_use_tag_commit(self):
        def fetch(path, *args):
            if path == review.STORE + '/commits/robertn_store@0.9.64':
                return {'sha': 'b' * 40}
            self.assertEqual(path, review.STORE + '/contents/apps/robertn_store/release.json?ref=' + 'b' * 40)
            return {'requires': {'mgu-store-guard': '1.0.0'}}

        products = {'robertn_store': {'version': '0.9.64'}}
        with patch.dict(review.RELEASE_FILES, {review.STORE: {'robertn_store': 'apps/robertn_store/release.json'}}):
            review.tagged_dependencies(review.STORE, products, fetch)
        self.assertEqual(products['robertn_store']['release_commit'], 'b' * 40)
        self.assertEqual(products['robertn_store']['requires'], {'mgu-store-guard': '1.0.0'})

    def test_kit_version_change_does_not_clear_deferred_features(self):
        sources = review.read(review.SNAPSHOT)['sources']
        for name in ('live_data', 'mgu-inputgate'):
            base = review.pinned_sources()[review.BASE][name]
            sources[review.BASE]['products'][name]['version'] = '99.0.0'
            self.assertIn((review.BASE, name, base, '99.0.0'), list(review.pending(sources)))

    def test_cockpit_release_has_its_own_companion_and_dependencies(self):
        def fetch(path, *args):
            if path.endswith('/commits/HEAD'):
                return {'sha': 'a' * 40}
            if '/releases?' in path:
                return [dict(tag_name='v1.0.0', id=3, published_at='stamp', draft=False, prerelease=False)]
            if path.endswith('/commits/v1.0.0'):
                return {'sha': 'b' * 40}
            source = path.endswith('ref=' + 'a' * 40)
            self.assertTrue(source or path.endswith('ref=' + 'b' * 40))
            name = path.split('/')[-2]
            ver = '2.0.0' if source else '1.0.0'
            deps = {'cockpit-fullview': ver} if name == 'id7_cockpit_plus' else {}
            return {'id': name, 'version': ver, 'requires': deps}

        result = review.inspect(review.COCKPIT, fetch)
        self.assertEqual(result['commit'], 'a' * 40)
        app = result['products']['id7_cockpit_plus']
        self.assertEqual(app['source_requires']['cockpit-fullview'], '2.0.0')
        self.assertEqual(app['requires']['cockpit-fullview'], '1.0.0')
        self.assertEqual(result['products']['cockpit-fullview']['release_commit'], 'b' * 40)
        self.assertEqual(result['products']['cockpit-fullview']['source_version'], '2.0.0')

    def test_cockpit_mixed_release_rejected(self):
        snapshot = review.read(review.SNAPSHOT)
        tool = snapshot['sources'][review.COCKPIT]['products']['cockpit-fullview']
        tool['version'] = '0.0.0'
        with self.assertRaisesRegex(ValueError, 'Incompatible FullView'):
            review.validate(snapshot, review.local_catalog())
        del tool['release_commit']
        with self.assertRaisesRegex(ValueError, 'mixed Cockpit'):
            review.validate(snapshot, review.local_catalog())

    def test_garage_release_stays_distinct_from_source(self):
        published = {name: {'version': '1.0.0'} for name in review.GARAGE_IDS}

        def fetch(path, *args):
            if path == review.GARAGE + '/commits/HEAD':
                return {'sha': 'a' * 40}
            name = path.split('/')[-2]
            self.assertTrue(path.endswith('/app.json?ref=' + 'a' * 40))
            if name == 'p96_health':
                return {'id': name, 'version': '1.0.1', 'requires': {'p96-renderd': '0.3.15'}}
            return {'id': name, 'version': '1.0.0'}

        with patch.object(review, 'garage_catalog', return_value=published):
            result = review.inspect(review.GARAGE, fetch)['products']
        self.assertEqual(result['p96_health'], {'version': '1.0.0', 'source_version': '1.0.1',
                                               'source_requires': {'p96-renderd': '0.3.15'}})
        self.assertEqual(result['p96_lights'], {'version': '1.0.0'})

    def test_missing_standalone_store_fonts_rejects_snapshot(self):
        snapshot = review.read(review.SNAPSHOT)
        del snapshot['sources'][review.STORE]['products']['mgu-store-fonts']
        with self.assertRaisesRegex(ValueError, 'Missing product'):
            review.validate(snapshot, review.local_catalog())

    def test_new_app_is_not_silently_excluded(self):
        with tempfile.TemporaryDirectory() as work:
            root = Path(work)
            (root / 'mgu-repo.json').write_text(json.dumps({
                'apps': {'path': 'apps/*', 'manifest': 'app.json'}, 'components': [], 'tools': []}))
            app = root / 'apps/unmapped'
            app.mkdir(parents=True)
            (app / 'app.json').write_text('{"id":"unmapped","version":"1.0.0"}')
            with self.assertRaisesRegex(ValueError, 'unmapped'):
                review.local_catalog(root)

    def test_source_pinned_before_manifest_and_identity_checked(self):
        sha = '1' * 40

        def fetch(path, *args):
            if path.endswith('/commits/HEAD'):
                return {'sha': sha}
            self.assertTrue(path.endswith('/apps/szs_ambient/app.json?ref=' + sha))
            return {'id': 'wrong_id', 'version': '2.0.0'}

        with self.assertRaisesRegex(ValueError, 'szs_ambient'):
            review.inspect(review.SZS, fetch)

    def test_same_version_new_commit_or_new_asset(self):
        def item(sha, digest):
            return {'demo/source': {'commit': sha, 'products': {
                'demo': {'version': '1.0.0', 'sha256': digest}}}}
        with redirect_stdout(io.StringIO()) as out:
            review.changes(item('a', 'one'), item('a', 'one'))
            self.assertEqual(out.getvalue(), '')
            review.changes(item('a', 'one'), item('b', 'one'))
            self.assertIn('/compare/a...b', out.getvalue())
            review.changes(item('b', 'one'), item('b', 'two'))
            self.assertIn('two', out.getvalue())

    def test_stable_releases_per_product(self):
        def release(tag, draft=False, pre=False):
            return dict(tag_name=tag, draft=draft, prerelease=pre, published_at='stamp', id=2)
        first = [release('a@0.9.9'), release('a@0.9.14'), release('a@0.9.99', True),
                 release('a@0.9.20', pre=True), release('a@1.2.3-beta')] * 20
        fetch = lambda path: first if path.endswith('page=1') else [release('b@1.2.3')]
        products = review.stable_tags('test', {'a': 'a@', 'b': 'b@'}, fetch)
        self.assertEqual(products['a']['version'], '0.9.14')
        self.assertEqual(products['b']['version'], '1.2.3')
        with self.assertRaisesRegex(ValueError, 'Missing'):
            review.stable_tags('test', {'missing': 'abc@'}, fetch)

    def test_later_page_and_unpublished_releases(self):
        def fetch(path):
            def release(v, published):
                return dict(tag_name='app@' + v, draft=False, prerelease=False, published_at=published, id=1)
            if path.endswith('page=1'):
                return [release('1.0.0', 'stamp')] * 100
            return [release('1.2.0', 'stamp'), release('2.0.0', None)]
        result = review.stable_tags('test', {'app': 'app@'}, fetch)
        self.assertEqual(result['app']['version'], '1.2.0')

    def test_unchanged_snapshot_still_reports_unported_source(self):
        sources = review.read(review.SNAPSHOT)['sources']
        pins = review.pinned_sources()
        base = pins[review.GARAGE]['p96_lights']
        product = sources[review.GARAGE]['products']['p96_lights']
        product['version'] = '9.9.9'
        for _ in range(2):
            self.assertIn((review.GARAGE, 'p96_lights', base, '9.9.9'), list(review.pending(sources)))
        product['version'] = base
        self.assertFalse(any(name == 'p96_lights' for _, name, _, _ in review.pending(sources)))

    def test_protect_user_settings_and_store_identity(self):
        row = dict(key='start', type='choice', default='group', options=[['group', 'Together']])
        before = dict(id='app', settings=[row])
        extra = dict(row, options=row['options'] + [['other', 'Another option']])
        self.assertEqual(review.compare_manifest(before, dict(before, settings=[extra])), 1)
        for after in (dict(before, id='replaced'), dict(before, settings=[]),
                      dict(before, settings=[row, row]), dict(before, settings=[dict(row, options=[])]),
                      dict(before, settings=[dict(row, default='other')]),
                      dict(before, settings=[dict(row, type='bool')])):
            with self.assertRaises(ValueError):
                review.compare_manifest(before, after)

    def test_only_new_translations_allowed_without_review(self):
        before = {'Light': 'Подсветка'}
        self.assertEqual(review.compare_translations(before, dict(before, Door='Дверь')), 1)
        for after in ({}, {'Light': 'Light'}):
            with self.assertRaisesRegex(ValueError, 'Light'):
                review.compare_translations(before, after)

    def test_bad_catalog_and_bad_asset(self):
        data = json.dumps({'components': [{'id': 'p96_lights', 'version': '1.0.0',
                                          'artifact': {'name': 'demo', 'sha256': 'x'}}]}).encode()
        catalog = {'name': 'catalog.json', 'id': 42, 'digest': 'sha256:wrong'}

        def fetch(path, *args):
            if path.endswith('/42'):
                return data
            return dict(draft=False, prerelease=False, assets=[catalog, {'name': 'demo', 'digest': 'sha256:y'}])

        with self.assertRaisesRegex(ValueError, 'checksum'):
            review.garage_catalog(fetch)
        catalog['digest'] = 'sha256:' + hashlib.sha256(data).hexdigest()
        with self.assertRaisesRegex(ValueError, 'asset mismatch'):
            review.garage_catalog(fetch)

    def test_partial_scan_is_never_success(self):
        with patch.object(review, 'REPOS', {'ok/repo', 'bad/repo'}), \
                patch.object(review, 'inspect', side_effect=lambda r: {'ok/repo': {}}[r]):
            with self.assertRaisesRegex(ValueError, 'bad/repo'):
                review.observe()


if __name__ == '__main__':
    unittest.main()
