"""Test the actual 1.1.5 preview build with a catalog missing the Harman TASU entry.
The catalog and native config are synthetic; no production files or car are used."""
import json, tempfile, subprocess, sys, os
from pathlib import Path
from copy import deepcopy
from build import manifest_for, fit_to_unit
from bmw_diag_plan import extend, TASU, TASU_INSTANCE, WHEEL
root=Path(__file__).resolve().parents[2]
spec=json.loads((root/'apps/silin_cabin_diag/app.json').read_text(encoding='utf-8'))
ambient=json.loads((root/'apps/ambient_config/app.json').read_text(encoding='utf-8'))
assert spec['version']=='1.1.5'
assert spec['signals'][TASU]==ambient['signals'][TASU]
expected={'instances':TASU_INSTANCE,'methods':['sendTasuRequest'],'broadcasts':['sendTasuResponse']}
# The latest real archive confirms a usable BMW wheel catalog but a rejected TASU
# check; it does not contain the full master catalog. This is a reduced fixture
# that reproduces that condition, not a reconstruction of the entire car.
db={'interfaces':{WHEEL:{'fields':{}}},'instanceIDs':{WHEEL:{'1':1}},'datatypes':{}}
with tempfile.TemporaryDirectory() as d:
    p=Path(d)/'catalog.json'
    for scenario in ['absent-harman','named-without-ids','complete','missing-method','missing-instance']:
        test=deepcopy(db)
        if scenario!='absent-harman':
            test['interfaces'][TASU]={'methods':{'sendTasuRequest':{}},'events':{'sendTasuResponse':{}}}
            test['instanceIDs'][TASU]={TASU_INSTANCE:1}
        if scenario=='complete':
            test['interfaces'][TASU]['methods']['sendTasuRequest']={'id':1}
            test['interfaces'][TASU]['events']['sendTasuResponse']={'id':32769}
        if scenario=='missing-method':
            test['interfaces'][TASU]['methods']={}
        if scenario=='missing-instance':
            test['instanceIDs'].pop(TASU)
        p.write_text(json.dumps(test),encoding='utf-8')
        s=deepcopy(spec)
        plan=extend(s,str(p))
        manifest=manifest_for(deepcopy(s))
        fit_to_unit(manifest,s,str(p))
        actual=manifest['proxies'].get(TASU)
        if scenario in ('absent-harman','named-without-ids','complete'):
            assert plan['bdcProbe'] is True and actual==expected,(scenario,actual)
            print('PASS build manifest:',scenario,actual)
        else:
            assert actual!=expected,(scenario,actual)
            print('KNOWN LIMITATION: standard fitter may remove part/all of TASU:',scenario,actual)
    # Check the documented fail-closed behavior if the whole catalog is absent.
    s=deepcopy(spec); plan=extend(s,str(Path(d)/'not-found.json'))
    assert plan['bdcProbe'] is False
    print('KNOWN LIMITATION: full catalog unavailable; BDC disabled')
    p.write_text(json.dumps(db),encoding='utf-8')
    env=dict(os.environ,MGU_SOMEIP_CATALOG=str(p))
    subprocess.check_call([sys.executable,'kit/tools/build.py','silin_cabin_diag','--language','ru','--preview-only'],cwd=str(root),env=env)
    src=root/'dist/silin_cabin_diag/source'
    m=json.loads((src/'manifest.json').read_text(encoding='utf-8'))
    plan=json.loads((src/'javascript/diagnostic-plan.json').read_text(encoding='utf-8'))
    assert m['proxies'][TASU]==expected and plan['bdcProbe'] is True
    print('PASS actual generated preview source/manifest and runtime plan; no native installer executed')
