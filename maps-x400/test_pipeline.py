#!/usr/bin/env python3
"""Regression checks for local overlays, immutable versions and source delivery."""
import copy
import contextlib
import io
import json
import os
import subprocess
import tarfile
import tempfile
import unittest
from pathlib import Path

import finalize
import local_app
import local_native
import prepare
import publish


def tgz(path, entries):
    with tarfile.open(path, 'w:gz') as tar:
        for name, value in entries.items():
            data=value if isinstance(value,bytes) else json.dumps(value).encode()
            info=tarfile.TarInfo(name); info.size=len(data); info.mode=0o644
            tar.addfile(info,io.BytesIO(data))


class PipelineTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)

    def test_store_names_only(self):
        for ident,title in zip(prepare.IDS,('Cluster renderer','Maps on cluster service','Maps on cluster')):
            component={'id':ident,'title':title,'texts':{'ko':{'title':'지도','description':'설명'}}}
            prepare.localize_component_name(component)
            self.assertEqual(component['texts']['ko'],{'title':title,'description':'설명'})

    def test_component_revision_and_dependencies(self):
        self.assertEqual(prepare.own_version('0.8.24','cluster-render'),'0.8.6024')
        self.assertEqual(prepare.own_version('0.14.29','waze-on-cluster'),'0.14.1029')
        self.assertEqual(prepare.own_version('0.6.21',prepare.APP_ID),'0.6.13021')
        app=self.root/'apps'/prepare.APP_ID; (app/'package').mkdir(parents=True)
        publish.write(app/'mgu-app.json',{'version':'0.6.21','tree':'package'})
        publish.write(app/'package/package.json',{'version':'0.6.21'})
        publish.write(app/'release.json',{'requires':{'cluster-render':'0.8.24','waze-on-cluster':'0.14.19'}})
        prepare.version_component(self.root,prepare.APP_ID,'0.6.21','0.6.13021')
        self.assertEqual(publish.read(app/'release.json')['requires'],
                         {'cluster-render':'0.8.6024','waze-on-cluster':'0.14.1019'})
        with self.assertRaises(SystemExit):
            prepare.own_version('0.6.1000',prepare.APP_ID)

    def test_unchanged_capture_keeps_published_dependency_floor(self):
        path=self.root/'native/waze-on-cluster'
        path.mkdir(parents=True)
        manifest={'id':'waze-on-cluster','version':'0.14.29',
                  'requires':{'mgu-deploy':'0.8.35','cluster-render':'0.5.3'}}
        publish.write(path/'component.json',manifest)
        prepare.version_component(self.root,'waze-on-cluster','0.14.29','0.14.1029')
        after=publish.read(path/'component.json')
        self.assertEqual(after['version'],'0.14.1029')
        self.assertEqual(after['requires'],{'mgu-deploy':'0.8.35','cluster-render':'0.5.2003'})

    def test_release_test_requires_the_x400_renderer(self):
        path=self.root/'release/test/release_test.js'
        path.parent.mkdir(parents=True)
        before='// retained upstream test\n'+"    assert.deepStrictEqual(Object.keys(app.requires), ['waze-on-cluster']);"+'\n// retained deploy and safety assertions\n'
        path.write_text(before)
        prepare.adapt_release_test(self.root)
        after=path.read_text()
        self.assertEqual(after,before.replace("    assert.deepStrictEqual(Object.keys(app.requires), ['waze-on-cluster']);","    assert.deepStrictEqual(Object.keys(app.requires).sort(), ['cluster-render', 'waze-on-cluster']);\n    assert.strictEqual(app.requires['cluster-render'], renderer.version,\n        'the X400 HUD and permanent guide policy require the matching renderer');"))
        self.assertIn("assert.strictEqual(app.requires['cluster-render'], renderer.version,",after)
        with self.assertRaisesRegex(SystemExit,'Upstream changed'):
            prepare.adapt_release_test(self.root)
        self.assertEqual(path.read_text(),after)

    def test_published_releases_do_not_silently_replace_the_reviewed_stack(self):
        lock=prepare.reviewed_upstream()
        releases=[dict(tag_name=c['tag'],published_at='fixture',draft=False,prerelease=False)
                  for c in lock['components'].values()]
        releases.append(dict(tag_name='cluster-render@0.9.1',published_at='fixture',draft=False,prerelease=False))
        output=io.StringIO()
        with contextlib.redirect_stdout(output):
            versions,tags=prepare.released_selection(releases,lock)
        self.assertEqual(versions['cluster-render'],'0.8.24')
        self.assertIn('awaits X400 compatibility review: cluster-render@0.9.1',output.getvalue())
        releases[0]['prerelease']=True
        with self.assertRaisesRegex(SystemExit,'not a published stable release'):
            prepare.released_selection(releases,lock)

    def test_component_commit_carries_new_modules_and_only_its_directory(self):
        def git(*args):
            return subprocess.check_output(['git',*args],cwd=self.root,text=True,stderr=subprocess.DEVNULL).strip()
        git('init','--quiet')
        (self.root/'README').write_text('baseline')
        git('add','README')
        env=dict(os.environ,GIT_AUTHOR_DATE='1700000000 +0000',GIT_COMMITTER_DATE='1700000000 +0000')
        subprocess.run(['git','-c','user.name=Test','-c','user.email=test@example.invalid',
                        'commit','--quiet','-m','baseline'],cwd=self.root,env=env,check=True)
        app=self.root/'apps'/prepare.APP_ID
        (app/'src').mkdir(parents=True)
        (app/'src/new_hud.js').write_text('module.exports = {};\n')
        (app/'LICENSE-font.txt').write_text('Font license\n')
        (self.root/'unrelated.txt').write_text('keep outside component')
        prepare.component_commit(self.root,'HEAD','HUD overlay',['apps/'+prepare.APP_ID])
        listed=git('ls-tree','-r','--name-only','HEAD')
        self.assertIn('src/new_hud.js',listed)
        self.assertIn('LICENSE-font.txt',listed)
        self.assertNotIn('unrelated.txt',listed)
        self.assertEqual(git('show','-s','--format=%ct','HEAD'),'1700000000')

    def test_overlay_digest_tracks_production_inputs_only(self):
        overlay=self.root/'overlay'; (overlay/'files/src').mkdir(parents=True)
        (overlay/'tests').mkdir()
        (overlay/'apply.py').write_text('print("apply")\n')
        module=overlay/'files/src/hud.js'; module.write_text('v1')
        before=prepare.overlay_digest(overlay)
        (overlay/'tests/test_hud.js').write_text('new test')
        self.assertEqual(before,prepare.overlay_digest(overlay))
        module.write_text('v2')
        self.assertNotEqual(before,prepare.overlay_digest(overlay))

    def test_source_archive_reproducibility(self):
        source=self.root/'source'; source.mkdir()
        (source/'LICENSE').write_text('complete license')
        (source/'run.sh').write_text('#!/bin/sh\n'); (source/'run.sh').chmod(0o755)
        a=self.root/'a.tar.gz'; b=self.root/'b.tar.gz'
        finalize.archive_source(source,a,1700000000)
        os.utime(source/'LICENSE',(1750000000,1750000000))
        finalize.archive_source(source,b,1700000000)
        self.assertEqual(a.read_bytes(),b.read_bytes())
        with tarfile.open(a) as tar:
            self.assertEqual(tar.getmember('./run.sh').mode,0o755)
            self.assertEqual(tar.extractfile('./LICENSE').read(),b'complete license')

    def fixture(self):
        out=self.root/'out'; out.mkdir()
        repo=self.root/'repo'; repo.mkdir()
        source=self.root/'source'; source.mkdir()
        app=source/'apps'/prepare.APP_ID
        (app/'src').mkdir(parents=True); (app/'package').mkdir()
        manifest={'schema':1,'id':prepare.APP_ID,'version':'0.6.13021','tree':'package',
                  'modules':['src/entry.js','src/hud.js'],'sdk':[]}
        publish.write(app/'mgu-app.json',manifest)
        (app/'src/entry.js').write_text('entry\n'); (app/'src/hud.js').write_text('HUD\n')
        publish.write(app/'package/package.json',{'name':prepare.APP_ID,'version':'0.6.13021'})
        (app/'package/rhmiData').mkdir()
        publish.write(app/'package/rhmiData/application.json',{'application':{'version':'0.6.13021'}})
        (app/'package/LICENSE-font.txt').write_text('Complete font license\n')
        app_manifest=copy.deepcopy(manifest)
        app_manifest['tree']=prepare.APP_ID+'@0.6.13021'
        entries={'mgu-app.json':app_manifest}
        for p in app.rglob('*'):
            if p.is_file() and p.name!='mgu-app.json':
                rel=p.relative_to(app).as_posix().replace('package/',app_manifest['tree']+'/',1)
                entries[rel]=p.read_bytes()
        versions={'cluster-render':'0.8.24','waze-on-cluster':'0.14.29',prepare.APP_ID:'0.6.21'}
        components=[]
        for i in prepare.IDS:
            version=prepare.own_version(versions[i],i)
            kind='app' if i==prepare.APP_ID else 'tool'
            artifact=out/(i+'@'+version+'.tgz')
            native_manifest={'id':i,'kind':'tool','version':version,'files':[],'units':[]}
            if kind=='tool':
                native=source/'native'/i
                native.mkdir(parents=True)
                publish.write(native/'component.json',native_manifest)
            tgz(artifact,entries if kind=='app' else {'component.json':native_manifest})
            component={'id':i,'kind':kind,'version':version,'artifact':
                       {'name':artifact.name,'size':artifact.stat().st_size,'sha256':publish.digest(artifact)}}
            if kind=='app': component['build']='unit'
            components.append(component)
        archive=out/'x400-source.tar.gz'
        lock=prepare.reviewed_upstream()
        meta={'upstreamVersions':versions,'componentRevisions':prepare.COMPONENT_REVISIONS,
              'componentEpochs':{i:1700000000 for i in prepare.IDS},'geometry':prepare.GEOMETRY,
              'hudEtaOverlay':{'sha256':'0'*64},'hudCollisionOverlay':{'sha256':'1'*64},
              'upstreamCommit':lock['sourceCommit'],
              'upstreamTags':{i:c['tag'] for i,c in lock['components'].items()},'reviewedUpstream':lock}
        (source/'x400-build').mkdir()
        publish.write(source/'x400-build/upstream.json',meta)
        publish.write(source/'x400-build/reviewed-upstream.json',lock)
        finalize.archive_source(source,archive,1700000000)
        cat=dict(meta,schema=2,components=components,correspondingSource={
            'name':archive.name,'size':archive.stat().st_size,'sha256':publish.digest(archive)})
        publish.write(out/'catalog.json',cat); publish.write(out/'upstream.json',meta)
        publish.write(repo/'mgu-repo.json',{'apps':{'build':{'args':['{id}','--language','ru']}},'components':[]})
        staged=self.root/'staged'; staged.mkdir()
        return out,repo,source,staged

    def test_publish_checks_full_app_against_corresponding_source(self):
        out,repo,source,staged=self.fixture()
        config,unchanged=publish.stage(out,repo,staged)
        self.assertEqual(len(config['components']),3)
        self.assertEqual([c['id'] for c in config['components']], list(publish.IDS))
        self.assertFalse(unchanged)
        (staged/prepare.APP_ID/'src/hud.js').write_text('uncommitted HUD revision')
        with self.assertRaisesRegex(ValueError,'source differs'):
            publish.source_matches_app(out/'x400-source.tar.gz',staged/prepare.APP_ID)

    def test_source_hash_mismatch_is_refused(self):
        out,repo,source,staged=self.fixture()
        with (out/'x400-source.tar.gz').open('ab') as f: f.write(b'tampered')
        with self.assertRaisesRegex(ValueError,'source hash/size mismatch'):
            publish.stage(out,repo,staged)

    def test_unreviewed_upstream_cannot_be_published(self):
        out,repo,source,staged=self.fixture()
        meta=publish.read(out/'upstream.json')
        meta['upstreamVersions']['cluster-render']='0.9.1'
        publish.write(out/'upstream.json',meta)
        with self.assertRaisesRegex(SystemExit,'Unreviewed upstream component versions'):
            publish.stage(out,repo,staged)

    def test_source_archive_retains_reviewed_release_provenance(self):
        out,repo,source,staged=self.fixture()
        publish.write(source/'x400-build/reviewed-upstream.json',{'schema':1,'components':{}})
        archive=out/'x400-source.tar.gz'
        finalize.archive_source(source,archive,1700000000)
        cat=publish.read(out/'catalog.json')
        cat['correspondingSource'].update(size=archive.stat().st_size,sha256=publish.digest(archive))
        publish.write(out/'catalog.json',cat)
        with self.assertRaisesRegex(ValueError,'Source provenance mismatch'):
            publish.stage(out,repo,staged)

    def test_same_native_version_cannot_change_bytes(self):
        out,repo,source,staged=self.fixture()
        prior=publish.read(out/'catalog.json')
        prior['components'][0]['artifact']['sha256']='f'*64
        previous=repo/publish.DEST; previous.mkdir(parents=True)
        publish.write(previous/'catalog.json',prior)
        with self.assertRaisesRegex(ValueError,'Same version has different bytes'):
            publish.stage(out,repo,staged)

    def test_native_revision_cannot_relabel_an_old_binary(self):
        versions={i:c['version'] for i,c in prepare.reviewed_upstream()['components'].items()}
        prior={i:{'version':prepare.own_version(v,i)} for i,v in versions.items()}
        local_app.require_native_reuse(prior,{'upstreamVersions':versions})
        prior['cluster-render']['version']='0.8.1024'
        with self.assertRaisesRegex(ValueError,'Native component revision changed: cluster-render'):
            local_app.require_native_reuse(prior,{'upstreamVersions':versions})

    def test_local_native_packing_preserves_the_rebuildable_source_manifest(self):
        source=self.root/'renderer'; source.mkdir()
        (source/'build/target').mkdir(parents=True)
        (source/'build/target/cluster-render').write_bytes(b'verified target fixture')
        manifest={'id':'cluster-render','kind':'tool','version':'0.8.6024','build':['make','target'],
                  'files':[{'path':'cluster-render','from':'build/target/cluster-render','mode':'0755'}]}
        publish.write(source/'component.json',manifest)
        before=(source/'component.json').read_bytes()
        packed=self.root/'packed'; packed.mkdir()
        local_native.stage_built_tool(source,packed)
        self.assertEqual((source/'component.json').read_bytes(),before)
        self.assertNotIn('build',publish.read(packed/'component.json'))
        self.assertEqual((packed/'build/target/cluster-render').read_bytes(),b'verified target fixture')

    def test_socket_exception_never_skips_page_assertions(self):
        blocked="Error: listen EPERM: operation not permitted /tmp/woc-r-6.sock\ncode: 'EPERM',\nsyscall: 'listen'\n"
        self.assertTrue(local_app.socket_bind_failure('page',blocked))
        self.assertFalse(local_app.socket_bind_failure('page','FAIL AssertionError: unexpected rows\n'+blocked))
        self.assertFalse(local_app.socket_bind_failure('page','FAIL TypeError: wrong lifecycle\n'+blocked))
        self.assertFalse(local_app.socket_bind_failure('page','FAIL another broken scenario\n'+blocked))
        self.assertFalse(local_app.socket_bind_failure('page','FAIL AssertionError: unexpected rows'))

    def test_collision_overlay_provenance_is_required(self):
        out,repo,source,staged=self.fixture()
        cat=publish.read(out/'catalog.json')
        del cat['hudCollisionOverlay']
        publish.write(out/'catalog.json',cat)
        with self.assertRaisesRegex(ValueError,'HUD collision overlay fingerprint'):
            publish.stage(out,repo,staged)

    def test_native_corresponding_source_cannot_claim_a_previous_version(self):
        out,repo,source,staged=self.fixture()
        file=source/'native/cluster-render/component.json'
        native=publish.read(file); native['version']='0.8.1024'; publish.write(file,native)
        archive=out/'x400-source.tar.gz'
        finalize.archive_source(source,archive,1700000000)
        cat=publish.read(out/'catalog.json')
        cat['correspondingSource'].update(size=archive.stat().st_size,sha256=publish.digest(archive))
        publish.write(out/'catalog.json',cat)
        with self.assertRaisesRegex(ValueError,'Native source/package version mismatch: cluster-render'):
            publish.stage(out,repo,staged)

    def test_missing_license_is_refused_before_source_publication(self):
        out,repo,source,staged=self.fixture()
        artifact=out/(prepare.APP_ID+'@0.6.13021.tgz')
        finalize.check_exported_app(source,artifact)
        (source/'apps'/prepare.APP_ID/'package/LICENSE-font.txt').unlink()
        with self.assertRaisesRegex(ValueError,'absent from committed source'):
            finalize.check_exported_app(source,artifact)

    def test_local_source_cannot_write_outside_work_or_install_git_hooks(self):
        for index,name in enumerate(('../outside','./.git/config')):
            archive=self.root/('bad'+str(index)+'.tgz')
            tgz(archive,{name:b'unexpected'})
            target=self.root/('work'+str(index)); target.mkdir()
            with self.assertRaises(ValueError):
                local_app.unpack_source(archive,target)


if __name__=='__main__':
    unittest.main(verbosity=2)
