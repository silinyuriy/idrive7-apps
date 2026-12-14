#!/usr/bin/env python3
"""Use one English app name without changing localized controls or application identity."""
import json
import sys
from pathlib import Path

HERE=Path(__file__).resolve().parent
NAMES=json.loads((HERE/'names.json').read_text(encoding='utf-8'))
APP_TITLE=NAMES['appTitle']
SERVICE_TITLE=NAMES['serviceTitle']
SOURCE_KEY='Maps on cluster'
OLD_APP_TITLES={'Карты на приборах','Карты на приборках','Карты на приборках X400','Карты на панели и проекции',APP_TITLE}


def encoded(value):
    return (json.dumps(value,ensure_ascii=False,indent=2)+'\n').encode('utf-8')


def replace_title(obj,key,new,allowed,where):
    if obj.get(key) not in allowed:
        raise ValueError(f'{where}: unexpected existing Russian title {obj.get(key)!r}')
    obj[key]=new


def rename(root):
    root=root.resolve()
    spec=json.loads((root/'mgu-app.json').read_text(encoding='utf-8'))
    if spec.get('id')!='robertn_waze_cluster':
        raise ValueError('Expected app robertn_waze_cluster')
    tree=(root/spec['tree']).resolve()
    if root not in tree.parents:
        raise ValueError('mgu-app tree must be inside the app')
    outputs={}
    source_locale=root/'locales/ru.json'
    runtime_locale=tree/'locales/ru.json'
    if not source_locale.is_file() and not runtime_locale.is_file():
        raise ValueError('Russian app locale is missing')
    for path in sorted(source_locale.parent.glob('*.json')) + sorted(runtime_locale.parent.glob('*.json')):
        if not path.is_file():
            continue
        value=json.loads(path.read_text(encoding='utf-8'))
        words=value['words'] if path.parent==source_locale.parent else value
        if path.stem=='ru':
            replace_title(words,SOURCE_KEY,APP_TITLE,OLD_APP_TITLES,str(path))
        else:
            if not isinstance(words.get(SOURCE_KEY),str):
                raise ValueError(f'{path}: missing app name')
            words[SOURCE_KEY]=APP_TITLE
        outputs[path]=encoded(value)
    directory=tree/'rhmiData/variantGroups/Common/texts'
    if not (directory/'ru_RU.json').is_file():
        raise ValueError('Russian RHMI labels are missing')
    for texts in sorted(directory.glob('*.json')):
        value=json.loads(texts.read_text(encoding='utf-8'))
        if texts.stem=='ru_RU':
            replace_title(value,'SID_WOC_TITLE',APP_TITLE,OLD_APP_TITLES,str(texts))
        else:
            if not isinstance(value.get('SID_WOC_TITLE'),str):
                raise ValueError(f'{texts}: missing launcher title')
            value['SID_WOC_TITLE']=APP_TITLE
        outputs[texts]=encoded(value)

    # Full upstream source has a separate Store/catalog translation. This is
    # metadata outside the native artifacts; no native source/binary is edited.
    release_texts=root.parent.parent/'release/texts/ru.json'
    if root.parent.name=='apps' and release_texts.is_file():
        value=json.loads(release_texts.read_text(encoding='utf-8'))
        replace_title(value['robertn_waze_cluster'],'title',APP_TITLE,OLD_APP_TITLES,str(release_texts))
        replace_title(value['waze-on-cluster'],'title',SERVICE_TITLE,
                      OLD_APP_TITLES|{'Служба карт',SERVICE_TITLE},str(release_texts))
        value['waze-on-cluster']['description']=NAMES['serviceDescription']
        outputs[release_texts]=encoded(value)

    # Validate every input before writing. app id, UUIDs, package.name, profile
    # paths, settings and the native X400 geometry are deliberately not inputs.
    for path,data in outputs.items():
        path.write_bytes(data)
    print(json.dumps({'rename':APP_TITLE,'files':len(outputs),'root':str(root)},ensure_ascii=False))


if __name__=='__main__':
    if len(sys.argv)!=2:
        raise SystemExit('usage: rename.py <robertn_waze_cluster app root>')
    rename(Path(sys.argv[1]))
