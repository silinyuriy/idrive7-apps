"""Read-only, bounded BMW diagnostic subscriptions chosen from the installed
unit catalog. Only used for silin_cabin_diag; no arbitrary method/setter,
wildcard or raw network access. The generated plan records omitted candidates.
"""
import json
import os
import re
from copy import deepcopy

TASU = 'com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu'
TASU_INSTANCE = 'SystemFunctionsInternalTasuInst1'
WHEEL = 'de.bmw.infotainment.controlelements.SteeringWheelPushButton'
GUIDANCE = 'de.bmw.infotainment.navigation.guiding.Guidance'
CARPLAY = 'de.bmw.infotainment.a4a.carplay.CarPlayManager'
KOMBI = 'de.bmw.infotainment.KombiIF'
AMBIENT = 'de.bmw.infotainment.misc.ComfortFunctionIuK'
BASE = {WHEEL:'set', GUIDANCE:'cluster', CARPLAY:'cluster', KOMBI:'cluster', AMBIENT:'palette'}
CAP = {'set':32, 'cluster':36, 'palette':16}
GROUP_CAP = {'set':5, 'cluster':5, 'palette':3}
NAME = re.compile(r'^[A-Za-z][A-Za-z0-9_]{0,100}$')
IFACE = re.compile(r'^de\.bmw\.[A-Za-z0-9_.]{1,200}$')
INSTANCE = re.compile(r'^[A-Za-z0-9_]{1,100}$')
PRIVATE = re.compile(r'vin|password|credential|token|telephone|phone|device|account|userId|contact|microphone|voice|audio|street|address|destination|waypoint|latitude|longitude|coord|location|position|currentRoad|intersection|conclusiveDart|lane|airbag|horn|timeDate',re.I)
INPUT = re.compile(r'button|key|switch|taste|taster|press|operation|bedien|betatigung|betaetigung|funktion',re.I)
WHEEL_GROUP = re.compile(r'steering.?wheel|multifunction|mfl|lenkrad',re.I)
CRUISE_GROUP = re.compile(r'cruise|geschwindigkeitsregel|speed.?control|tempomat|speed.?limit',re.I)
SET = re.compile(r'(^|[^a-z])set([^a-z]|$)|setztaste|set(?:button|key|taste|taster)|(?:button|key|taste|taster)set',re.I)
NAV_GROUP = re.compile(r'(^|\.)(?:Guidance|ProjectedModeGuiding|NavigationDisplay|GuidancePresentation|NavigationPresentation|KombiIF|CarPlayManager)$',re.I)
NAV = re.compile(r'guidance|guidingProvider|navigation|presentation|visualization|kombi|cluster|hud|display|configuration',re.I)
LIGHT = re.compile(r'ambient|ambiente|hue|colour|color|palette',re.I)
LIGHT_GROUP = re.compile(r'ambient|ambiente|interior.?light|interior.?illumination',re.I)

def symbols(db, field):
    pending = [field.get('dataRef'), field.get('typeRef'), field.get('elementDataRef')]
    seen, out = set(), []
    while pending and len(seen) < 96:
        ref = pending.pop()
        if not isinstance(ref, str) or ref in seen:
            continue
        seen.add(ref); out.append(ref)
        d = db.get('datatypes', {}).get(ref)
        if not isinstance(d, dict):
            continue
        items = d.get('items')
        if isinstance(items, dict):
            out.extend(str(k) for k in list(items)[:256])
        for key in ('dataRef','typeRef','elementDataRef','baseType','extends'):
            pending.append(d.get(key))
        for m in d.get('members', []) if isinstance(d.get('members'), list) else []:
            if isinstance(m, dict):
                out.append(str(m.get('name','')))
                pending.extend([m.get('dataRef'),m.get('typeRef')])
    return ' '.join(out)

def choose(db,spec):
    candidates = []
    skipped = []
    groups = {k: {} for k in CAP}
    signals = spec.get('signals', {})
    # The original reviewed fields retain priority and their fixed instances.
    for iface,mode in BASE.items():
        row=signals.get(iface,{})
        if not isinstance(row,dict): continue
        names=[n for n in row if not n.startswith('_') and NAME.fullmatch(n)]
        groups[mode][iface]={'tag': {WHEEL:'wheel',GUIDANCE:'guidance',CARPLAY:'carplay',KOMBI:'kombi',AMBIENT:'ambient'}[iface],
            'iface':iface,'instance':str(row.get('_instances','1')),'fields':names}
    for iface,unit in sorted(db.get('interfaces',{}).items()):
        if not IFACE.fullmatch(iface) or not isinstance(unit,dict) or PRIVATE.search(iface):
            continue
        if iface in BASE: mode=BASE[iface]
        elif WHEEL_GROUP.search(iface) or CRUISE_GROUP.search(iface): mode='set'
        elif NAV_GROUP.search(iface): mode='cluster'
        elif LIGHT_GROUP.search(iface): mode='palette'
        else: continue
        fields=unit.get('fields',{})
        if not isinstance(fields,dict): continue
        insts=db.get('instanceIDs',{}).get(iface,{})
        names=[str(k) for k,v in insts.items() if v and INSTANCE.fullmatch(str(k))] if isinstance(insts,dict) else []
        instance=groups[mode][iface]['instance'] if iface in groups[mode] else (names[0] if len(names)==1 else None)
        for n,d in sorted(fields.items()):
            if not NAME.fullmatch(n) or PRIVATE.search(n) or not isinstance(d,dict): continue
            if 'getter' not in d and 'notifier' not in d: continue
            if iface in groups[mode] and n in groups[mode][iface]['fields']: continue
            evidence=symbols(db,d)
            if mode=='set':
                if not INPUT.search(n+' '+evidence): continue
                direct=bool(SET.search(n+' '+evidence))
                if not (WHEEL_GROUP.search(iface) or direct): continue
                priority=100 if direct else 40
            elif mode=='cluster':
                if not NAV.search(n): continue
                priority=70 if re.search(r'enabled|visible|config|mode|state|active|available',n,re.I) else 30
            else:
                if not LIGHT.search(n): continue
                priority=60
            if not instance or (names and instance not in names):
                skipped.append({'mode':mode,'iface':iface,'field':n,'reason':'instance-unresolved'});continue
            access=('r' if 'getter' in d else '')+('s' if 'notifier' in d else '')
            candidates.append((priority,mode,iface,n,instance,access))
    for _,mode,iface,n,instance,access in sorted(candidates,key=lambda x:(-x[0],x[1],x[2],x[3])):
        g=groups[mode]
        if sum(len(x['fields']) for x in g.values())>=CAP[mode] or (iface not in g and len(g)>=GROUP_CAP[mode]):
            skipped.append({'mode':mode,'iface':iface,'field':n,'reason':'capture-cap'});continue
        if iface not in g:
            g[iface]={'tag':mode+'Extra'+str(len(g)),'iface':iface,'instance':instance,'fields':[]}
        g[iface]['fields'].append(n)
        row=signals.setdefault(iface,{'_optional':'BMW read-only diagnostic expansion','_instances':instance})
        row[n]=access
    return {'schema':1,'expanded':True,'plans':{k:list(v.values()) for k,v in groups.items()},'omitted':skipped,
        'scope':'bounded selected read-only field notifications/getters; not raw network traffic'}

# The installer generates native bindings before the app can start. Do not
# turn metadata name matches into proxy declarations. A missing or malformed
# unit catalog must not grant an unverified subscription.
def valid_id(value):
    if isinstance(value, dict):
        value = value.get('id')
    if isinstance(value, bool):
        return False
    try:
        n = int(value, 0) if isinstance(value, str) else value
        return isinstance(n, int) and 0 < n <= 65535
    except (ValueError, TypeError):
        return False

# Exact service/access IDs and data types observed in the owner's
# SHA-256 verified 2026-12-08 catalog/cluster.txt (schema 5).
# This is a fixed set of optional observations, not a discovery-based manifest.
CLUSTER_EXACT = {
    (GUIDANCE, 'visualizationInKombiNonNaviEnabled'): ('Main_Instance', 64282, 37, 32795, 'Bool'),
    (GUIDANCE, 'junction3dViewInKombiEnabled'): ('Main_Instance', 64282, 35, 32794, 'Bool'),
    (KOMBI, 'statusConfigurationKombi5'): ('1', 46363, 55, 32823, 'de.bmw.infotainmenttypes.InfotainmentTypes.StatusConfigurationKombi5Wrapper'),
    (KOMBI, 'statusHUDSelection'): ('1', 46363, 26, 32794, 'de.bmw.infotainmenttypes.InfotainmentTypes.StatusHUDSelection2Wrapper'),
}

def exact_id(value, expected):
    if not valid_id(value):
        return False
    if isinstance(value, dict):
        value = value.get('id')
    return (int(value, 0) if isinstance(value, str) else value) == expected

def cluster_match(unit, field, instance, expected):
    inst, service, getter, notifier, ref = expected
    return (instance == inst and exact_id(unit.get('serviceId'), service)
            and exact_id(field.get('getter'), getter) and exact_id(field.get('notifier'), notifier)
            and (field.get('dataRef') or field.get('typeRef')) == ref)

def remote_start_metadata(db):
    """Names only. These declarations never add proxies or read climate state."""
    out = []
    for service, name in (
        ('lsc.LSCDataSink', 'statusAirConditioningParkFunctions'),
        ('climate.Climate2', 'statusAirConditionParkFunctions'),
        ('climate.climatemaster.ClimateMaster', 'parkingFunctionsRES'),
    ):
        iface = 'de.bmw.infotainment.' + service
        unit = db['interfaces'].get(iface)
        fields = unit.get('fields') if isinstance(unit, dict) else None
        field = fields.get(name) if isinstance(fields, dict) else None
        if not isinstance(field, dict) or not any(valid_id(field.get(k)) for k in ('getter', 'notifier')):
            continue
        names = set(symbols(db, field).split())
        kept = sorted(names.intersection({'statusSetupRemoteStart', 'statusEngineRunParkFunction', 'remoteEngineStartEnabled'}))
        if kept:
            out.append({'iface':iface,'field':name,'members':kept})
    return out

def verified_plan(db, spec):
    plans = {k: [] for k in CAP}
    omitted = []
    safe_signals = {}
    groups = {WHEEL:'wheel', GUIDANCE:'guidance', CARPLAY:'carplay', KOMBI:'kombi', AMBIENT:'ambient'}
    for iface, row in spec.get('signals', {}).items():
        if iface not in BASE or not isinstance(row, dict):
            continue
        mode = BASE[iface]
        unit = db['interfaces'].get(iface)
        instances = db.get('instanceIDs', {}).get(iface, {})
        instance = str(row.get('_instances','1'))
        fields = unit.get('fields', {}) if isinstance(unit, dict) else {}
        inst_ok = isinstance(instances, dict) and valid_id(instances.get(instance))
        verified = {'_optional':'reviewed read-only diagnostic fields', '_instances':instance}
        for name, requested in row.items():
            if name.startswith('_'):
                continue
            field = fields.get(name) if isinstance(fields, dict) else None
            if not inst_ok or not isinstance(field, dict) or requested not in ('r','s','rs'):
                omitted.append({'mode':mode,'iface':iface,'field':name,'reason':'instance-or-field-unverified'})
                continue
            exact = CLUSTER_EXACT.get((iface, name))
            if exact is not None and not cluster_match(unit, field, instance, exact):
                omitted.append({'mode':mode,'iface':iface,'field':name,'reason':'display-schema-mismatch'})
                continue
            access = ''.join(c for c, key in [('r','getter'),('s','notifier')] if c in requested and valid_id(field.get(key)))
            if not access:
                omitted.append({'mode':mode,'iface':iface,'field':name,'reason':'no-valid-read-access'})
                continue
            if access != requested:
                omitted.append({'mode':mode,'iface':iface,'field':name,'reason':'access-reduced','actualAccess':access})
            verified[name] = access
        names = [name for name in verified if not name.startswith('_')]
        if names:
            safe_signals[iface] = verified
            plans[mode].append({'tag':groups[iface],'iface':iface,'instance':instance,'fields':names})
    # Use the same fixed native transport declaration as Ambient config,
    # whose BDC access works on the owner's MGU. The infotainment catalog is
    # not proof of the presence/absence of a Harman service; requiring a
    # numeric method/event ID here incorrectly removed it in 1.1.4.
    # The normal installer and fit_to_unit perform their existing checks;
    # the runtime must still successfully open its generated native proxy.
    transport = {'_instances':TASU_INSTANCE, '_methods':['sendTasuRequest'],
                 '_broadcasts':['sendTasuResponse']}
    row = spec.get('signals', {}).get(TASU)
    bdc_probe = isinstance(row, dict) and {k:v for k,v in row.items() if k != '_optional'} == transport
    if bdc_probe:
        safe_signals[TASU] = transport
    else:
        omitted.append({'mode':'set','iface':TASU,'reason':'exact TASU transport declaration missing'})
    # Still report possible additional fields, but never request them in the
    # manifest. The detailed static catalog is also included in the archive.
    discovery = choose(db, deepcopy(spec))
    for mode, rows in discovery['plans'].items():
        for row in rows:
            for name in row['fields']:
                if name not in spec.get('signals',{}).get(row['iface'],{}):
                    omitted.append({'mode':mode,'iface':row['iface'],'field':name,'reason':'metadata-only'})
    omitted.extend(discovery['omitted'])
    return safe_signals, {'schema':1,'expanded':True,'plans':plans,'omitted':omitted,
        'bdcProbe':bdc_probe,'bdcTransport':'static-native-manifest; runtime proxy required' if bdc_probe else 'unavailable',
        'remoteStartFields':remote_start_metadata(db),
        'scope':'verified read-only declarations, bounded BDC test and manual 1CR / DME FSC 017C checks. Climate fields are catalog names only.'}

def extend(spec,catalog):
    if spec.get('id')!='silin_cabin_diag' or spec.get('diagnosticReadScope') is not True:
        return None
    try:
        if os.path.getsize(catalog)>24*1024*1024: raise ValueError('catalog-size')
        with open(catalog,encoding='utf-8') as stream: db=json.load(stream)
        if not isinstance(db.get('interfaces'),dict) or not isinstance(db.get('datatypes'),dict) or not isinstance(db.get('instanceIDs'),dict):
            raise ValueError('schema')
        signals, plan = verified_plan(db,spec)
    except (OSError,ValueError,TypeError,AttributeError):
        signals = {}
        plan = {'schema':1,'expanded':True,'plans':{k:[] for k in CAP},
            'reason':'unit catalog unavailable; no extra proxies requested','omitted':[],'bdcProbe':False,
            'scope':'metadata and renderer observations only'}
    spec['signals'] = signals
    return plan
