#!/usr/bin/env python3
"""Build the dedicated X400 channel from exactly reviewed upstream releases."""
import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
APP_ID = 'robertn_waze_cluster'
IDS = ('cluster-render', 'waze-on-cluster', 'robertn_waze_cluster')
GEOMETRY = '504x368+400+72'
REV = 1
COMPONENT_REVISIONS = {'cluster-render': 6, 'waze-on-cluster': 1, APP_ID: 13}
APP_NAMES=json.loads((HERE/'overlays/hud-eta/names.json').read_text(encoding='utf-8'))
APP_TITLE=APP_NAMES['appTitle']
SERVICE_TITLE=APP_NAMES['serviceTitle']

def git(root, *args):
    return subprocess.check_output(['git', '-C', str(root), *args], text=True).strip()

def run(root, *args, env=None):
    subprocess.run(args, cwd=root, env=env, check=True)

def need(condition, message):
    if not condition:
        raise SystemExit(message)

def read(p):
    return json.loads(p.read_text(encoding='utf-8'))

def write(p, data):
    p.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

def localize_component_name(component):
    if component['id']==APP_ID:
        component['title']=APP_TITLE
        component.setdefault('texts',{}).setdefault('ru',{})['title']=APP_TITLE
    elif component['id']=='cluster-render':
        component.setdefault('title','Cluster renderer')
        component.setdefault('texts',{}).setdefault('ru',{})['title']=component['title']
    elif component['id']=='waze-on-cluster':
        component['title']=SERVICE_TITLE
        words=component.setdefault('texts',{}).setdefault('ru',{})
        words['title']=SERVICE_TITLE
        words['description']=APP_NAMES['serviceDescription']
    # Store resolves localized metadata before the default component name.
    for words in component.get('texts',{}).values():
        if 'title' in words:
            words['title']=component['title']

def change(p, old, new):
    s = p.read_text(encoding='utf-8')
    need(s.count(old) == 1, 'Upstream changed: review ' + str(p))
    p.write_text(s.replace(old, new), encoding='utf-8')

def own_version(v, component):
    need(component in COMPONENT_REVISIONS, 'Unknown X400 component: ' + component)
    need(re.fullmatch(r'\d+\.\d+\.\d+', v), 'Unexpected version: ' + str(v))
    a,b,c = map(int,v.split('.'))
    need(c < 1000, 'Upstream patch needs a reviewed channel version: ' + v)
    return f'{a}.{b}.{c+1000*COMPONENT_REVISIONS[component]}'

def reviewed_upstream(path=None):
    lock=read(path or HERE/'reviewed-upstream.json')
    need(lock.get('schema')==1 and set(lock.get('components',{}))==set(IDS),
         'Invalid reviewed upstream component set')
    need(re.fullmatch(r'[0-9a-f]{40}',lock.get('sourceCommit','')), 'Invalid reviewed source commit')
    for i,c in lock['components'].items():
        need(re.fullmatch(r'\d+\.\d+\.\d+',c.get('version','')) and c.get('tag')==i+'@'+c['version']
             and re.fullmatch(r'[0-9a-f]{40}',c.get('commit','')), 'Invalid reviewed release: '+i)
    return lock

def released_selection(releases, lock):
    if releases and isinstance(releases[0],list):
        releases=[item for page in releases for item in page]
    versions={}
    tags={}
    for i in IDS:
        options=[]
        for r in releases:
            match=re.fullmatch(re.escape(i)+r'@(\d+\.\d+\.\d+)',r.get('tag_name',''))
            if match and not r.get('draft') and not r.get('prerelease') and r.get('published_at'):
                options.append((tuple(map(int,match[1].split('.'))),r['tag_name']))
        reviewed=lock['components'][i]
        need(any(tag==reviewed['tag'] for version,tag in options),
             'Reviewed ref is not a published stable release: '+reviewed['tag'])
        latest=max(options)
        if latest[0]>tuple(map(int,reviewed['version'].split('.'))):
            print('New upstream release awaits X400 compatibility review: '+latest[1]+
                  '; retaining '+reviewed['tag'],flush=True)
        versions[i]=reviewed['version']
        tags[i]=reviewed['tag']
    return versions,tags

def check_reviewed_metadata(meta, lock=None):
    lock=lock or reviewed_upstream()
    need(meta.get('upstreamCommit')==lock['sourceCommit'], 'Unreviewed source commit')
    need(meta.get('upstreamVersions')=={i:c['version'] for i,c in lock['components'].items()},
         'Unreviewed upstream component versions')
    need(meta.get('upstreamTags')=={i:c['tag'] for i,c in lock['components'].items()},
         'Unreviewed upstream release tags')
    need(meta.get('reviewedUpstream')==lock, 'Missing or changed reviewed upstream provenance')

def ancestor(root,a,b):
    return subprocess.run(['git','-C',str(root),'merge-base','--is-ancestor',a,b]).returncode == 0

def component_commit(root, tag, message, paths):
    epoch = git(root,'show','-s','--format=%ct',tag)
    env = dict(os.environ, GIT_AUTHOR_DATE=epoch+' +0000', GIT_COMMITTER_DATE=epoch+' +0000')
    need(not git(root, 'diff', '--cached', '--name-only'), 'Unexpected staged changes before component commit')
    # git archive HEAD is the build input. In particular, new HUD modules and
    # font/license files must be tracked, not just edits to existing files.
    run(root,'git','add','-A','--',*paths,env=env)
    run(root,'git','-c','user.name=X400 build','-c','user.email=41898282+github-actions[bot]@users.noreply.github.com','commit','-m',message,env=env)

def overlay_digest(overlay):
    inputs = [p for p in overlay.rglob('*') if p.is_file()
              and not any(part in ('tests', '__pycache__') for part in p.relative_to(overlay).parts)
              and (p.relative_to(overlay).parts[0] == 'files' or p.suffix in ('.py', '.json'))]
    need((overlay/'apply.py') in inputs, 'Missing permanent source overlay: '+str(overlay))
    h = hashlib.sha256()
    for p in sorted(inputs):
        need(not p.is_symlink(), 'Overlay inputs must be regular files: ' + str(p))
        h.update(p.relative_to(overlay).as_posix().encode() + b'\0')
        h.update(hashlib.sha256(p.read_bytes()).digest())
    return h.hexdigest()

def apply_overlay(root, overlay=None):
    overlay = overlay or HERE/'overlays/hud-eta'
    fingerprint = overlay_digest(overlay)
    app = root/'apps'/APP_ID
    run(root, sys.executable, str(overlay/'apply.py'), str(app))
    run(root, sys.executable, str(overlay/'rename.py'), str(app))
    # Commit the generator's outputs too: release.js rejects a build which
    # rewrites shipped locale files after the source has been exported.
    run(root, 'node', str(app/'tools/gen_locales.js'))
    return {'sha256': fingerprint}

def apply_native_overlay(root, overlay=None):
    overlay = overlay or HERE/'overlays/hud-collision'
    fingerprint = overlay_digest(overlay)
    run(root, sys.executable, str(overlay/'apply.py'), str(root/'native/cluster-render'))
    return {'sha256': fingerprint}

def version_component(root, component, old, new, dependencies=True):
    d = root/('apps' if component == APP_ID else 'native')/component
    if component == APP_ID:
        p = d/'mgu-app.json'
        obj = read(p)
        need(obj['version'] == old, 'App version changed during overlay')
        obj['version']=new; write(p,obj)
        staged = d/obj['tree']
        for name in ('package.json','npm-shrinkwrap.json','rhmiData/application.json'):
            p = staged/name
            if p.exists():
                obj = read(p)
                if name.startswith('rhmiData/'):
                    obj['application']['version']=new
                else:
                    obj['version']=new
                write(p,obj)
        p = d/'release.json'
    else:
        p = d/'component.json'
        obj = read(p)
        need(obj['version'] == old, 'Tool version changed during preparation')
        obj['version']=new
        for f in obj.get('versionFiles',[]):
            change(d/f,"VERSION = '"+old+"'","VERSION = '"+new+"'")
        write(p,obj)
    obj = read(p)
    for dep,v in obj.get('requires',{}).items():
        if dep in IDS and dependencies:
            # A requirement follows the dependency's channel revision, never
            # the app's. Renderer collision support and the app have separate
            # revisions; the unchanged capture daemon keeps its own revision.
            if component == 'waze-on-cluster' and dep == 'cluster-render':
                # Unchanged capture artifact keeps its reviewed minimum. Raising
                # its dependency would change bytes under an already published version.
                need((old,new,v)==('0.14.29','0.14.1029','0.5.3'),
                     'Capture/renderer compatibility requires fresh review')
                obj['requires'][dep]='0.5.2003'
            else:
                obj['requires'][dep]=own_version(v,dep)
    write(p,obj)

def adapt_release_test(root):
    # The upstream app only requires its capture daemon. Our app also uses
    # renderer features directly. Keep every other assertion and strengthen
    # the dependency test rather than removing the X400 renderer requirement.
    change(root/'release/test/release_test.js',
           "    assert.deepStrictEqual(Object.keys(app.requires), ['waze-on-cluster']);",
           "    assert.deepStrictEqual(Object.keys(app.requires).sort(), ['cluster-render', 'waze-on-cluster']);\n    assert.strictEqual(app.requires['cluster-render'], renderer.version,\n        'the X400 HUD and permanent guide policy require the matching renderer');")


def prepare(root, releases_file, out):
    dirs = {i: root / ('apps' if i == APP_ID else 'native') / i for i in IDS}
    releases = read(releases_file)
    lock=reviewed_upstream()
    versions,tags=released_selection(releases,lock)
    commits = {i:git(root,'rev-parse',t+'^{commit}') for i,t in tags.items()}
    need(commits=={i:c['commit'] for i,c in lock['components'].items()},
         'Reviewed release tag moved to a different commit')
    candidates = [s for s in commits.values() if all(ancestor(root,c,s) for c in commits.values())]
    need(candidates,'Latest released components do not have a common released descendant; review')
    upstream = candidates[0]
    need(upstream==lock['sourceCommit'], 'Reviewed release source commit changed')
    need(ancestor(root,upstream,'origin/main'),'Release not on upstream main')
    run(root,'git','checkout','--detach',upstream)
    run(root,'git','submodule','update','--init','--recursive')
    for i in IDS:
        p = dirs[i] / ('mgu-app.json' if i=='robertn_waze_cluster' else 'component.json')
        need(read(p)['version']==versions[i], 'Release/source version mismatch: '+i)
        # The exact release commits above are recorded in reviewed-upstream.json.
        print(i,versions[i],commits[i],flush=True)

    # The fresh app no longer has the old carplay_area.js. Use the upstream-supported
    # --safe option, only for IC_HIGH default resolution; keep custom saved geometries.
    patch = dirs['waze-on-cluster']/'patch/patchd.js'
    change(patch, "function planArgs(panel, mode) {", """// X400: opt in by installing this dedicated release channel.
function x400Args(args) {
    var p = args.indexOf('--panel');
    if (p < 0 || args[p + 1] !== 'high' || args.indexOf('--safe') >= 0 || args.indexOf('--res') >= 0) return args;
    return args.concat(['--safe', '504x368+400+72']);
}
function planArgs(panel, mode) {""")
    change(patch, "    return args;\n}\n\n/* Android Auto's:", "    return x400Args(args);\n}\n\n/* Android Auto's:")
    change(patch, "inmemApply(CP, keep || planArgs('high', 'avb'),", "inmemApply(CP, keep ? x400Args(keep) : planArgs('high', 'avb'),")
    # Check behavior against the real upstream geometry parser. No changes to the
    # patcher's default, Android Auto, recovery, stock file or native warnings.
    test = r"""
    const assert = require('assert'), fs = require('fs'), vm = require('vm'), path = require('path');
    const dir = path.resolve('native/waze-on-cluster/patch');
    const source = fs.readFileSync(path.join(dir,'patchd.js'),'utf8');
    const a = source.indexOf('function x400Args('), b = source.indexOf("/* Android Auto's:",a);
    assert(a >= 0 && b > a);
    const box = {UDP_PORT:1234,FIFO:'/tmp/test.fifo'};
    vm.runInNewContext(source.slice(a,b),box);
    const geometry = '504x368+400+72';
    const list = x => Array.from(x);
    for (const mode of ['avb','udp','fifo']) {
      const args = list(box.planArgs('high',mode));
      assert.strictEqual(args[args.indexOf('--safe')+1],geometry);
      assert(!list(box.planArgs('mid',mode)).includes('--safe'));
    }
    for (const args of [['--panel','high','--safe','full'],['--panel','high','--safe',geometry],['--panel','high','--res','stock'],['--panel','high','--res','800x400'],['--panel','mid']])
      assert.deepStrictEqual(list(box.x400Args(args)),args);
    assert.deepStrictEqual(list(box.x400Args(['--panel','high'])),['--panel','high','--safe',geometry]);
    const {resFor} = require(path.join(dir,'carplay_patch.js'));
    const g = resFor('high',undefined,geometry);
    assert.deepStrictEqual([g.w,g.h,g.safew,g.safeh,g.safex,g.safey],[1088,480,504,368,400,72]);
    assert.strictEqual(resFor('high',undefined,undefined).safex,286);
    console.log('PASS X400: high only, all capture modes, saved custom geometry and stock parser preserved');
    """
    run(root,'node','-e',test)
    # Commit just the patch, then version each component separately, so a component
    # keeps its version and source epoch while its upstream release is unchanged.
    component_commit(root,tags['waze-on-cluster'],'X400: explicit default IC_HIGH guidance area', ['native/waze-on-cluster'])
    overlay = None
    native_overlay = None
    for i in IDS:
        if i == 'cluster-render':
            native_overlay = apply_native_overlay(root)
        if i == APP_ID:
            overlay = apply_overlay(root)
        old = versions[i]
        new = own_version(old,i)
        version_component(root,i,old,new)
        component_commit(root,tags[i],'X400 channel: '+i+' '+new+' (upstream '+old+')',
                         [dirs[i].relative_to(root).as_posix()]+(['release/texts/ru.json'] if i==APP_ID else []))
    adapt_release_test(root)
    # Separate test-only commit: shipped component files and epochs are unchanged.
    component_commit(root,tags[APP_ID],'X400: verify direct app-to-renderer requirement', ['release/test/release_test.js'])
    out.mkdir(parents=True,exist_ok=True)
    write(out/'upstream.json',{
        'upstreamCommit':upstream, 'upstreamVersions':versions, 'upstreamTags':tags,
        'x400Revision':REV, 'componentRevisions':COMPONENT_REVISIONS,
        'componentEpochs':{i:int(git(root,'show','-s','--format=%ct',tags[i])) for i in IDS},
        'reviewedUpstream':lock,
        'hudEtaOverlay':overlay, 'hudCollisionOverlay':native_overlay, 'geometry':GEOMETRY,
        'source':'https://github.com/robertnisipeanu/idrive-apps'})
    print('Prepared released source',upstream,flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('releases', type=Path)
    parser.add_argument('out', type=Path)
    args = parser.parse_args()
    prepare(args.source.resolve(), args.releases.resolve(), args.out.resolve())

if __name__ == '__main__':
    main()
