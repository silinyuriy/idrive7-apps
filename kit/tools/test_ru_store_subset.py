#!/usr/bin/env python3
"""Exercise exactly the shared paths advertised to MGU Store, not a full checkout."""
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT=Path(__file__).resolve().parents[2]

def main():
    conf=json.loads((ROOT/'mgu-repo.json').read_text())
    spec=conf['apps']['build']
    assert spec['args']==['{id}','--language','ru']
    with tempfile.TemporaryDirectory(prefix='ru-store-subset-') as name:
        work=Path(name)
        for rel in spec['shared']:
            p=ROOT/rel
            # The Store creates this from its donor; we do not ship it.
            if rel==spec.get('sdk') and not p.exists():
                continue
            assert p.exists(), 'Missing advertised shared path: '+rel
            q=work/rel
            q.parent.mkdir(parents=True,exist_ok=True)
            if p.is_dir():
                shutil.copytree(p,q,dirs_exist_ok=True)
            else:
                shutil.copy2(p,q)
        for p in sorted(ROOT.glob('apps/*/app.json')):
            i=p.parent.name
            app=work/'apps'/i
            shutil.copytree(p.parent,app)
            subprocess.run(['python3',spec['python'],i,'--language','ru','--preview-only'],cwd=work,check=True)
            stage=work/'dist'/i/'source'/'javascript'
            locale=json.loads((stage/'kit/locale.json').read_text())
            assert locale['language']=='ru', i
            if i=='dtc_scanner':
                assert 'revision' not in locale and (stage/'diagnostic_i18n.pack').stat().st_size>10000, i
                subprocess.run(['node',str(ROOT/'kit/tools/test_diagnostic_ru.js'),str(stage)],cwd=work,check=True)
            else:
                assert len(locale['revision'])==10, i
            shutil.rmtree(app)
            shutil.rmtree(work/'dist')
            print('PASS Store subset:',i,flush=True)
    print('PASS all Russian app source subsets (no BMW SDK)')

if __name__=='__main__':
    main()
