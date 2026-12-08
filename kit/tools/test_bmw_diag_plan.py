import json
import os
import tempfile
from pathlib import Path
from bmw_diag_plan import extend, WHEEL, GUIDANCE, CAP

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
with tempfile.TemporaryDirectory() as d:
    p=os.path.join(d,'catalog.json')
    with open(p,'w') as stream: json.dump(db,stream)
    plan=extend(spec,p)
assert plan["expanded"]
requested = spec["signals"]
wheel = requested[WHEEL]
guidance = requested[GUIDANCE]
assert requested[extra]["operationCruiseButton"] == "s"
assert wheel["statusUnlistedSwitch"] == "s"
assert guidance["navigationDisplayState"] == "r"
for name in ("statusPhoneButton", "statusHornButton", "operationWriteOnlyButton"):
    assert name not in wheel
assert "destinationAddress" not in guidance
assert multi not in requested
assert all('w' not in v for row in spec['signals'].values() for k,v in row.items() if not k.startswith('_'))
assert sum(len(row['fields']) for row in plan['plans']['set'])<=CAP['set']
assert any(x['reason']=='capture-cap' for x in plan['omitted'])
assert any(x['iface']==multi and x['reason']=='instance-unresolved' for x in plan['omitted'])
assert extend({'id':'unrelated','diagnosticReadScope':True},'/missing') is None
print('Unit-specific BMW plan: exact SET enum, additional cruise interface, read-only flags, privacy, caps and unresolved instances passed')
