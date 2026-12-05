#!/usr/bin/env python3
"""Build a dedicated X400 channel from released upstream source, never main HEAD."""
import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(sys.argv[1]).resolve()
RELEASES = Path(sys.argv[2]).resolve()
OUT = Path(sys.argv[3]).resolve()
IDS = ('cluster-render', 'waze-on-cluster', 'robertn_waze_cluster')
DIRS = {i: ROOT / ('apps' if i == 'robertn_waze_cluster' else 'native') / i for i in IDS}
GEOMETRY = '504x368+400+72'
REV = 1
APP_REV = 2  # Only the control-panel app changes; keep existing native tools.

def git(*args):
    return subprocess.check_output(['git', '-C', str(ROOT), *args], text=True).strip()

def run(*args, env=None):
    subprocess.run(args, cwd=ROOT, env=env, check=True)

def need(condition, message):
    if not condition:
        raise SystemExit(message)

def read(p):
    return json.loads(p.read_text(encoding='utf-8'))

def write(p, data):
    p.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

def change(p, old, new):
    s = p.read_text(encoding='utf-8')
    need(s.count(old) == 1, 'Upstream changed: review ' + str(p.relative_to(ROOT)))
    p.write_text(s.replace(old, new), encoding='utf-8')

def own_version(v, component):
    a,b,c = map(int,v.split('.'))
    rev = APP_REV if component == 'robertn_waze_cluster' else REV
    return f'{a}.{b}.{c+1000*rev}'

def ancestor(a,b):
    return subprocess.run(['git','-C',str(ROOT),'merge-base','--is-ancestor',a,b]).returncode == 0

def component_commit(tag, message):
    epoch = git('show','-s','--format=%ct',tag)
    env = dict(os.environ, GIT_AUTHOR_DATE=epoch+' +0000', GIT_COMMITTER_DATE=epoch+' +0000')
    run('git','add','-u',env=env)
    run('git','-c','user.name=X400 build','-c','user.email=41898282+github-actions[bot]@users.noreply.github.com','commit','-m',message,env=env)

releases = read(RELEASES)
if releases and isinstance(releases[0], list):
    releases = [item for page in releases for item in page]
versions = {}
tags = {}
for i in IDS:
    options = []
    for r in releases:
        m = re.fullmatch(re.escape(i)+r'@(\d+\.\d+\.\d+)',r.get('tag_name',''))
        if m and not r.get('draft') and not r.get('prerelease') and r.get('published_at'):
            options.append((tuple(map(int,m[1].split('.'))),r['tag_name']))
    need(options, 'No published upstream release for '+i)
    v, tag = max(options)
    versions[i] = '.'.join(map(str,v))
    tags[i] = tag
commits = {i:git('rev-parse',t+'^{commit}') for i,t in tags.items()}
candidates = [s for s in commits.values() if all(ancestor(c,s) for c in commits.values())]
need(candidates,'Latest released components do not have a common released descendant; review')
upstream = candidates[0]
need(ancestor(upstream,'origin/main'),'Release not on upstream main')
run('git','checkout','--detach',upstream)
run('git','submodule','update','--init','--recursive')
for i in IDS:
    p = DIRS[i] / ('mgu-app.json' if i=='robertn_waze_cluster' else 'component.json')
    need(read(p)['version']==versions[i], 'Release/source version mismatch: '+i)
    # Never silently ship unversioned changes to a component from a different tag.
    # Top-level docs and tests are not part of the tool artifact; compare source anyway.
    print(i,versions[i],commits[i],flush=True)

# The fresh app no longer has the old carplay_area.js. Use the upstream-supported
# --safe option, only for IC_HIGH default resolution; keep custom saved geometries.
patch = DIRS['waze-on-cluster']/'patch/patchd.js'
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
run('node','-e',test)
# Commit just the patch, then version each component separately, so a component
# keeps its version and source epoch while its upstream release is unchanged.
component_commit(tags['waze-on-cluster'],'X400: explicit default IC_HIGH guidance area')
for i in IDS:
    d = DIRS[i]
    old = versions[i]
    new = own_version(old, i)
    if i == 'robertn_waze_cluster':
        # The UI and daemon must agree on the accepted safe geometry.
        change(d/'src/waze_cluster_control.js', "const SAFE = '504x368+286+72';", "const SAFE = '504x368+400+72';")
        # The upstream test daemon must emulate the actual X400 patch result.
        change(d/'tools/fakes.js', "this.safe = msg.panel === 'high' ? '504x368+286+72' : null;", "this.safe = msg.panel === 'high' ? '504x368+400+72' : null;")
        control_test = d/'tools/test_control.js'
        change(control_test, "assert.strictEqual(SAFE, '504x368+286+72');", """assert.strictEqual(SAFE, '504x368+400+72');
    patch.safe = '504x368+286+72';
    patch.announce('patched', 'high', null);
    await until('old X286 geometry', () => c.statusText() === 'Status: Update needed' && c.canEnable());
    patch.safe = SAFE;
    patch.announce('patched', 'high', null);
    await until('current X400 geometry', () => c.statusText() === 'Status: Patched' && !c.canEnable());""")
        p = d/'mgu-app.json'
        obj = read(p); obj['version']=new; write(p,obj)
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
        obj['version']=new
        for f in obj.get('versionFiles',[]):
            change(d/f,"VERSION = '"+old+"'","VERSION = '"+new+"'")
        write(p,obj)
    obj = read(p)
    for dep,v in obj.get('requires',{}).items():
        if dep in IDS:
            need(re.fullmatch(r'\d+\.\d+\.\d+',v),'Unexpected requirement: '+dep)
            obj['requires'][dep]=own_version(v, dep)
    write(p,obj)
    component_commit(tags[i],'X400 channel: '+i+' '+new+' (upstream '+old+')')
OUT.mkdir(parents=True,exist_ok=True)
write(OUT/'upstream.json',{'upstreamCommit':upstream,'upstreamVersions':versions,'upstreamTags':tags,'x400Revision':REV,'appRevision':APP_REV,'geometry':GEOMETRY,
    'source':'https://github.com/robertnisipeanu/idrive-apps'})
print('Prepared released source',upstream,flush=True)
