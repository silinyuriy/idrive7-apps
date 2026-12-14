"""Check that generated Russian titles retain the rename and app identity."""
import importlib.util
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest

HERE=Path(__file__).resolve().parents[1]
REPO=HERE.parents[2]
spec=importlib.util.spec_from_file_location('hud_eta_rename',HERE/'rename.py')
rename=importlib.util.module_from_spec(spec)
spec.loader.exec_module(rename)


class RenameTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(prefix='maps-name-')
        self.addCleanup(self.tmp.cleanup)
        self.source=Path(self.tmp.name)
        self.app=self.source/'apps/robertn_waze_cluster'
        with tarfile.open(REPO/'maps-x400/packaged/x400-source.tar.gz') as archive:
            for member in archive:
                if not member.isfile() or not (member.name.startswith('./apps/robertn_waze_cluster/')
                                                or member.name=='./release/texts/ru.json'):
                    continue
                rel=Path(member.name[2:])
                self.assertNotIn('..',rel.parts)
                target=self.source/rel
                target.parent.mkdir(parents=True,exist_ok=True)
                target.write_bytes(archive.extractfile(member).read())
        self.tree=self.app/json.loads((self.app/'mgu-app.json').read_text())['tree']

    def test_rhmi_runtime_and_catalog_titles_survive_regeneration(self):
        unchanged=[self.app/'mgu-app.json',self.app/'src/robertn_waze_cluster.js',
                   self.tree/'package.json',self.tree/'rhmiData/application.json',self.tree/'config/base.json']
        before={p:p.read_bytes() for p in unchanged}
        rename.rename(self.app)
        subprocess.run(['node',str(self.app/'tools/gen_locales.js')],check=True,capture_output=True)
        self.assertEqual(json.loads((self.tree/'locales/ru.json').read_text())['Maps on cluster'],rename.APP_TITLE)
        self.assertEqual(json.loads((self.tree/'rhmiData/variantGroups/Common/texts/ru_RU.json').read_text())['SID_WOC_TITLE'],rename.APP_TITLE)
        catalog=json.loads((self.source/'release/texts/ru.json').read_text())
        self.assertEqual(catalog['robertn_waze_cluster']['title'],rename.APP_TITLE)
        self.assertEqual(catalog['waze-on-cluster']['title'],rename.SERVICE_TITLE)
        self.assertEqual(before,{p:p.read_bytes() for p in unchanged})
        rename.rename(self.app)
        subprocess.run(['node',str(self.app/'tools/gen_locales.js')],check=True,capture_output=True)
        self.assertEqual(before,{p:p.read_bytes() for p in unchanged})

    def test_all_launcher_languages_and_runtime_keep_their_other_words(self):
        tables=list((self.tree/'rhmiData/variantGroups/Common/texts').glob('*.json'))
        locales=list((self.tree/'locales').glob('*.json'))
        self.assertIn('ko_KR.json',[p.name for p in tables])
        before={p:json.loads(p.read_bytes()) for p in tables+locales}
        # Test regeneration even when the saved source already has English titles.
        source=self.app/'locales/ko.json'
        value=json.loads(source.read_text())
        value['words'][rename.SOURCE_KEY]='지도'
        source.write_text(json.dumps(value))
        rename.rename(self.app)
        subprocess.run(['node',str(self.app/'tools/gen_locales.js')],check=True,capture_output=True)
        for path,expected in before.items():
            key='SID_WOC_TITLE' if path in tables else rename.SOURCE_KEY
            expected[key]=rename.APP_TITLE
            self.assertEqual(json.loads(path.read_bytes()),expected,path.name)

    def test_unexpected_source_title_is_rejected_before_writing(self):
        source=self.app/'locales/ru.json'
        value=json.loads(source.read_text()); value['words']['Maps on cluster']='Changed upstream product'
        source.write_text(json.dumps(value))
        before={p:p.read_bytes() for p in self.source.rglob('*') if p.is_file()}
        with self.assertRaisesRegex(ValueError,'unexpected existing Russian title'):
            rename.rename(self.app)
        self.assertEqual(before,{p:p.read_bytes() for p in self.source.rglob('*') if p.is_file()})


if __name__=='__main__':
    unittest.main()
