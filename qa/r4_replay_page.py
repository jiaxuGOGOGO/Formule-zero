#!/usr/bin/env python3
"""Offline native file-picker verification plus unchanged check_core in Chromium.

Usage: python3 qa/r4_replay_page.py LOG OUT.json [--strict-out OUT.json]
Never changes the log or native verifier. A partial run has no finish summary;
its exact null end is checked, but is NOT evidence of completed-race summary.
"""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ARGS = ['--no-sandbox', '--disable-dev-shm-usage']


def verify_file(log_path, output, strict_output=None, expected_build=None):
    log_path = Path(log_path).resolve()
    output = Path(output).resolve()
    raw = log_path.read_bytes()
    log = json.loads(gzip.decompress(raw) if raw[:2] == b'\x1f\x8b' else raw)
    digest = hashlib.sha256(raw).hexdigest()
    res = {'file': log_path.name, 'sha256': digest, 'offline': True,
           'errors': [], 'http': [], 'recordedBuild': log.get('build', {}).get('id'),
           'recorded': [{'k_final': r.get('k_final'), 't_final': r.get('t_final'),
                         'in_progress': r.get('in_progress', False),
                         'endReason': (r.get('end') or {}).get('reason'),
                         'hasEndSummary': (r.get('end') or {}).get('summary') is not None}
                        for r in log.get('runs', [])]}
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path='/usr/bin/chromium', args=ARGS)
        ctx = browser.new_context(offline=True)
        page = ctx.new_page()
        page.on('request', lambda q: res['http'].append(q.url)
                if q.url.startswith(('http:', 'https:')) else None)
        page.on('pageerror', lambda e: res['errors'].append(str(e)))
        page.goto((ROOT / 'dist/M2_replay.html').as_uri())
        res['build'] = page.evaluate('M2.BUILD.id')
        res['runtime'] = ctx.new_cdp_session(page).send('Browser.getVersion')
        res['userAgent'] = page.evaluate('navigator.userAgent')
        # Exercise the ordinary page's real input/change/decompression/UI path.
        page.set_input_files('#f', str(log_path))
        page.wait_for_function('window.__replayResults && window.__replayResults.length>0',
                               timeout=240000)
        res['results'] = page.evaluate('window.__replayResults')
        res['availableWindows'] = page.locator('#battlePick option').count()
        if res['availableWindows']:
            page.locator('#jumpResult').click()
            res['readout'] = page.locator('#battleInfo').inner_text()
        # Separate fresh page: ordinary verification cannot contaminate strict state.
        strict_page = ctx.new_page()
        strict_page.on('pageerror', lambda e: res['errors'].append(str(e)))
        strict_page.on('request', lambda q: res['http'].append(q.url)
                       if q.url.startswith(('http:', 'https:')) else None)
        strict_page.goto((ROOT / 'dist/M2_replay.html').as_uri())
        strict_page.add_script_tag(path=str(ROOT / 'qa/compat/check_core.js'))
        checked = strict_page.evaluate('log => Q16CompatQA.check(M2, log)', log)
        strict = {'file': log_path.name, 'sha256': digest, 'offline': True,
                  'runtime': res['runtime'], 'userAgent': res['userAgent'],
                  'recordedBuild': res['recordedBuild'], 'recorded': res['recorded'],
                  'checker': 'qa/compat/check_core.js (injected unchanged)',
                  'checkerSha256': hashlib.sha256((ROOT / 'qa/compat/check_core.js').read_bytes()).hexdigest(),
                  'scope': 'Same Chromium/V8 exact replay of this browser log; not formal 6/6 or full-race evidence.',
                  'check': checked}
        res['strictPassSameBuild'] = checked['pass_same_build']
        res['strictPassCompatible'] = checked['pass_compat']
        res['logUnchanged'] = hashlib.sha256(log_path.read_bytes()).hexdigest() == digest
        browser.close()
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(res, indent=2, ensure_ascii=False) + '\n')
    if strict_output:
        strict_output = Path(strict_output).resolve()
        strict_output.parent.mkdir(parents=True, exist_ok=True)
        strict_output.write_text(json.dumps(strict, indent=2, ensure_ascii=False) + '\n')
    print(json.dumps({'file': res['file'], 'build': res['build'], 'results': res['results'],
                      'strictPassSameBuild': res['strictPassSameBuild'], 'errors': res['errors'],
                      'http': res['http']}, ensure_ascii=False), flush=True)
    assert res['results'] and all(r['pass'] for r in res['results']), 'ordinary file-picker verification failed'
    assert checked['pass_same_build'] and all(r['pass'] for r in checked['strict']), 'unchanged strict check_core failed'
    assert not res['http'] and not res['errors'] and res['logUnchanged']
    if expected_build:
        assert res['build'] == res['recordedBuild'] == expected_build, 'unexpected build'
    return res, strict


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('log')
    ap.add_argument('output')
    ap.add_argument('--strict-out')
    ap.add_argument('--expected-build')
    args = ap.parse_args()
    verify_file(args.log, args.output, args.strict_out, args.expected_build)


if __name__ == '__main__':
    main()
