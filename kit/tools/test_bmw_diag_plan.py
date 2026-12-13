import json
import os
import tempfile
from pathlib import Path
from copy import deepcopy
from bmw_diag_plan import extend, choose, WHEEL, GUIDANCE, CAP, TASU, TASU_INSTANCE, verified_plan, KOMBI, CLUSTER_EXACT
from build import manifest_for, fit_to_unit

root=Path(__file__).resolve().parents[2]
spec=json.loads((root/'apps/silin_cabin_diag/app.json').read_text(encoding='utf-8'))
extra='de.bmw.infotainment.controlelements.CruiseControlButtons'
multi='de.bmw.infotainment.controlelements.MultifunctionButtons'
db={'interfaces':{
 WHEEL:{'fields':{'statusSpecialFunctionButton':{'getter':{'id':1},'notifier':{'id':32769}},
                  'statusUnlistedSwitch':{'notifier':{'id':32770},'dataRef':'SetEnum'},
                  'statusPhoneButton':{'getter':{'id':2}},'statusHornButton':{'getter':{'id':3}},
                  'operationWriteOnlyButton':{'setter':{'id':4}}}},
 extra:{'fields':{'operationCruiseButton':{'notifier':{'id':32771},'dataRef':'SetEnum'},
                  'statusSpeed':{'getter':{'id':5}}}},
 multi:{'fields':{'statusSetButton':{'getter':{'id':6}}}},
 GUIDANCE:{'fields':{'navigationDisplayState':{'getter':{'id':7}},'destinationAddress':{'getter':{'id':8}}}}
 },'instanceIDs':{WHEEL:{'1':1},extra:{'1':1},multi:{'1':1,'2':2},GUIDANCE:{'Main_Instance':1}},
 'datatypes':{'SetEnum':{'items':{'KEINE_AKTION':0,'SET_TASTER_GEDRUECKT':1}}}}
for i in range(60):
    db['interfaces'][WHEEL]['fields']['statusExtraButton%d'%i]={'notifier':{'id':33000+i}}
# Broad discovery is retained only as metadata.
climate='de.bmw.infotainment.climate.Climate2'
db['interfaces'][climate]={'fields':{'statusAirConditionParkFunctions':{'getter':{'id':11},'dataRef':'Park'}}}
db['datatypes']['Park']={'members':[{'name':'statusSetupRemoteStart'},{'name':'other'}]}
signals,meta=verified_plan(db,spec)
assert climate not in signals and meta['remoteStartFields']==[
    {'iface':climate,'field':'statusAirConditionParkFunctions','members':['statusSetupRemoteStart']}]
db['interfaces'][climate]['fields']['statusAirConditionParkFunctions']['getter']=None
assert not verified_plan(db,spec)[1]['remoteStartFields']
del db['interfaces'][climate]
discovery_spec=deepcopy(spec)
discovery=choose(db,discovery_spec)
assert discovery_spec['signals'][extra]['operationCruiseButton']=='s'
assert discovery_spec['signals'][WHEEL]['statusUnlistedSwitch']=='s'
assert any(x['reason']=='capture-cap' for x in discovery['omitted'])
# The installer gets only exact, verified fields, never candidates.
db['interfaces'][WHEEL]['fields']['operationSteerWheelFAV']={'getter':None,'notifier':{'id':32777}}
db['interfaces'][WHEEL]['fields']['operationSteerWheelFC']={'getter':{'id':0},'notifier':None}
with tempfile.TemporaryDirectory() as d:
    p=os.path.join(d,'catalog.json')
    with open(p,'w') as stream: json.dump(db,stream)
    plan=extend(spec,p)
assert plan['expanded']
assert spec['signals'][WHEEL]['statusSpecialFunctionButton']=='rs'
assert spec['signals'][WHEEL]['operationSteerWheelFAV']=='s'
assert 'operationSteerWheelFC' not in spec['signals'][WHEEL]
assert extra not in spec['signals']
assert multi not in spec['signals']
assert GUIDANCE not in spec['signals']
assert all('w' not in v for row in spec['signals'].values() for k,v in row.items() if not k.startswith('_'))
assert any(x['reason']=='metadata-only' and x['field']=='operationCruiseButton' for x in plan['omitted'])
assert any(x['reason']=='no-valid-read-access' and x['field']=='operationSteerWheelFC' for x in plan['omitted'])
assert extend({'id':'unrelated','diagnosticReadScope':True},'/missing') is None
missing=json.loads((root/'apps/silin_cabin_diag/app.json').read_text(encoding='utf-8'))
fallback=extend(missing,'/missing')
assert missing['signals']=={} and all(not rows for rows in fallback['plans'].values())
print('Verified static BMW install plan: read-only, real access IDs, missing-catalog fallback, candidates metadata only passed')

# Retain the exact known native descriptor even when the catalog omits Harman.
base=json.loads((root/'apps/silin_cabin_diag/app.json').read_text(encoding='utf-8'))
assert plan['bdcProbe'] and TASU in spec['signals']
ambient=json.loads((root/'apps/ambient_config/app.json').read_text(encoding='utf-8'))
assert spec['signals'][TASU]==ambient['signals'][TASU]
# An absent Harman entry is not evidence that the known native transport is unavailable.
missing_harman=deepcopy(base);missing_harman['signals']=deepcopy(spec['signals'])
manifest_harman=manifest_for(deepcopy(missing_harman))
with tempfile.TemporaryDirectory() as d:
    pth=os.path.join(d,'catalog.json')
    with open(pth,'w') as stream: json.dump(db,stream)
    fit_to_unit(manifest_harman,missing_harman,pth)
assert manifest_harman['proxies'][TASU]['methods']==['sendTasuRequest']
db['interfaces'][TASU]={'methods':{'sendTasuRequest':{'id':1},'unrelatedWrite':{'id':2}},'events':{'sendTasuResponse':{'id':32769}}}
db['instanceIDs'][TASU]={TASU_INSTANCE:1}
verified,p=verified_plan(db,base)
assert p['bdcProbe'] and verified[TASU]['_methods']==['sendTasuRequest'] and verified[TASU]['_broadcasts']==['sendTasuResponse']
assert not any(TASU==row['iface'] for rows in p['plans'].values() for row in rows)
from build import manifest_for, fit_to_unit
compiled=deepcopy(base)
compiled['signals']=verified
manifest=manifest_for(deepcopy(compiled))
with tempfile.TemporaryDirectory() as d:
    pth=os.path.join(d,'catalog.json')
    with open(pth,'w') as stream: json.dump(db,stream)
    fit_to_unit(manifest,compiled,pth)
assert manifest['proxies'][TASU]['methods']==['sendTasuRequest']
assert manifest['proxies'][TASU]['broadcasts']==['sendTasuResponse']
db['interfaces'][TASU]['events']['sendTasuResponse']={}
verified,p=verified_plan(db,base)
assert p['bdcProbe'] and verified[TASU]==ambient['signals'][TASU]
# No arbitrary additional methods can be requested by this app.
modified=deepcopy(base);modified['signals'][TASU]['_methods'].append('unrelatedWrite')
rejected,p=verified_plan(db,modified)
assert not p['bdcProbe'] and TASU not in rejected
assert not fallback['bdcProbe']
print('BDC transport matches Ambient config, exact allowlist, standard manifest fitter and missing-catalog fallback passed')

# Display additions must match the vehicle's observed interface schema,
# including both accessor IDs and the type. Setters never enter the manifest.
from copy import deepcopy
for (iface,name),(instance,service,getter,notifier,ref) in CLUSTER_EXACT.items():
    u=db['interfaces'].setdefault(iface,{'fields':{}})
    u['serviceId']=service
    u['fields'][name]={'getter':{'id':getter},'notifier':{'id':notifier},'setter':{'id':99},'dataRef':ref}
    db['instanceIDs'][iface]={instance:1}
verified,p=verified_plan(db,base)
for (iface,name) in CLUSTER_EXACT:
    assert verified[iface][name]=='rs'
    assert any(q['iface']==iface and name in q['fields'] for q in p['plans']['cluster'])
assert all('w' not in v for row in verified.values() for k,v in row.items() if not k.startswith('_'))
for (iface,name),(instance,service,getter,notifier,ref) in CLUSTER_EXACT.items():
    for key,val in [('getter',{'id':getter+1}),('notifier',{'id':notifier+1}),('dataRef','WrongType')]:
        bad=deepcopy(db)
        bad['interfaces'][iface]['fields'][name][key]=val
        rejected,plan=verified_plan(bad,base)
        assert name not in rejected.get(iface,{})
        assert any(z['field']==name and z['reason']=='display-schema-mismatch' for z in plan['omitted'] if 'field' in z)
compiled=deepcopy(base)
compiled['signals']=verified
manifest=manifest_for(deepcopy(compiled))
with tempfile.TemporaryDirectory() as d:
    pth=os.path.join(d,'catalog.json')
    with open(pth,'w') as stream: json.dump(db,stream)
    fit_to_unit(manifest,compiled,pth)
for iface,name in CLUSTER_EXACT:
    assert manifest['proxies'][iface]['attributes'][name]=='rs'
print('Exact G30 cluster display schema: four read-only fields and rejection of changed IDs/types passed')
