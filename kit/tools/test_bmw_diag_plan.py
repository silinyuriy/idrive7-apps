import json
import os
import tempfile
from pathlib import Path
from copy import deepcopy
from bmw_diag_plan import extend, choose, WHEEL, GUIDANCE, CAP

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
