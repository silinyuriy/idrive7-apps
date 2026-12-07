#!/usr/bin/env python3
"""Run the unmodified upstream capture tests against the reviewed release set.

The pinned source's rollback tests enumerate *all* waze-on-cluster tags,
and automatically fetch them again. Newer upstream tags make the historical
build depend on the date of the CI run. Scope both the local tags and its
temporary origin to releases through the reviewed tag, run every upstream
test, then restore both. No production source, test assertion, binary, or
release check is changed. Forward-version compatibility is NOT certified.
Only use the CLI on the disposable CI clone, never on a developer checkout.
"""
import argparse
from contextlib import contextmanager
import os
from pathlib import Path
import re
import subprocess
import tempfile

from prepare import reviewed_upstream, own_version, read

PREFIX = 'refs/tags/waze-on-cluster@'


def git(root, *args, data=None):
    return subprocess.check_output(['git', '-C', str(root), *args],
                                   input=data, text=True).strip()


def refs(root):
    output = git(root, 'for-each-ref', '--format=%(refname) %(objectname)', PREFIX+'*')
    return dict(line.split() for line in output.splitlines() if line)


def version(ref):
    m = re.fullmatch(re.escape(PREFIX)+r'(\d+)\.(\d+)\.(\d+)', ref)
    return tuple(map(int, m.groups())) if m else None


def scope_tags(all_tags, ceiling):
    keep, other = {}, {}
    for ref, oid in all_tags.items():
        v = version(ref)
        (keep if v is not None and v <= ceiling else other)[ref] = oid
    return keep, other


def update(root, updates):
    if updates:
        git(root, 'update-ref', '--stdin', data='\n'.join(updates)+'\n')


@contextmanager
def historical_tags(root, ceiling):
    """Temporarily constrain tags AND wildcard fetch to a local mirror."""
    root = Path(root).resolve()
    all_tags = refs(root)
    keep, other = scope_tags(all_tags, ceiling)
    selected = PREFIX+'.'.join(map(str, ceiling))
    if selected not in keep or PREFIX+'0.5.0' not in keep:
        raise ValueError('Historical tags missing; fetch the complete upstream tag set before tests')
    urls = git(root, 'config', '--get-all', 'remote.origin.url').splitlines()
    if len(urls) != 1:
        raise ValueError('Expected exactly one origin URL')
    original = urls[0]
    with tempfile.TemporaryDirectory(prefix='woc-reviewed-origin-') as tmp:
        mirror = Path(tmp)/'origin.git'
        subprocess.run(['git', 'clone', '--quiet', '--shared', '--bare', '--no-tags',
                        str(root), str(mirror)], check=True)
        mirror_refs = refs(mirror)
        update(mirror, ['delete '+ref+' '+oid for ref, oid in mirror_refs.items() if ref not in keep]
               + ['update '+ref+' '+oid for ref, oid in keep.items()])
        if refs(mirror) != keep:
            raise ValueError('Could not construct exact historical mirror')
        try:
            git(root, 'remote', 'set-url', 'origin', str(mirror))
            update(root, ['delete '+ref+' '+oid for ref, oid in other.items()])
            if refs(root) != keep:
                raise ValueError('Unexpected tags in historical test checkout')
            print('Capture rollback scope: '+str(len(keep))+' historical stable tags through '
                  +selected.removeprefix('refs/tags/')+'; all upstream tests run unchanged.', flush=True)
            print('Outside reviewed scope (not certified): '+', '.join(sorted(other)), flush=True)
            yield keep
            if refs(root) != keep:
                raise ValueError('Historical test unexpectedly changed tag scope')
        finally:
            # Even a failed test restores the original Git state. The original
            # objects remain accessible through the clone's object database.
            current = refs(root)
            update(root, ['delete '+ref+' '+oid for ref, oid in current.items() if ref not in all_tags]
                   + ['update '+ref+' '+oid for ref, oid in all_tags.items()])
            git(root, 'remote', 'set-url', 'origin', original)
            if refs(root) != all_tags:
                raise ValueError('Failed to restore original upstream tags')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', required=True, type=Path)
    args = parser.parse_args()
    root = args.source.resolve()
    # This operation is deliberately restricted to the workflow's disposable clone.
    runner = os.environ.get('RUNNER_TEMP')
    if not runner or root != Path(runner).resolve()/'maps-upstream':
        raise SystemExit('Use only the disposable RUNNER_TEMP/maps-upstream CI checkout')
    lock = reviewed_upstream()['components']['waze-on-cluster']
    ceiling = tuple(map(int, lock['version'].split('.')))
    if git(root, 'rev-parse', lock['tag']+'^{commit}') != lock['commit']:
        raise SystemExit('Reviewed capture tag moved')
    subprocess.run(['git','-C',str(root),'merge-base','--is-ancestor',lock['commit'],'HEAD'],check=True)
    spec = read(root/'native/waze-on-cluster/component.json')
    if spec['version'] != own_version(lock['version'], 'waze-on-cluster'):
        raise SystemExit('Capture checkout is not the prepared reviewed version')
    with historical_tags(root, ceiling):
        subprocess.run(['make', '-C', str(root/'native/waze-on-cluster'), 'test'], check=True)


if __name__ == '__main__':
    main()
