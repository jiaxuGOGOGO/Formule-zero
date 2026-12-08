#!/usr/bin/env python3
"""Natural browser keyboard F10 export, offline file import and exact Chromium replay.

Default: a short real-wall-time session terminated with the supported F8 key,
NOT a completed 12-lap race. --end-mode in-progress retains null-end scope.
Node strict is reported separately as cross-runtime evidence, never silently
converted to a pass. No fixture, state placement, build or formal matches.
Use --log to recheck an existing immutable export, without starting a game.
"""
import argparse
import gzip
import hashlib
import json
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright
from r4_replay_page import verify_file

ROOT = Path(__file__).resolve().parents[1]


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--out-dir', default=str(ROOT / 'evidence/f10-browser'))
    ap.add_argument('--log', help='replay this existing browser export without recording')
    ap.add_argument('--expected-build')
    ap.add_argument('--end-mode', choices=['researcher', 'in-progress'], default='researcher')
    ap.add_argument('--seed', type=int, default=8)
    args = ap.parse_args()
    out = Path(args.out_dir).resolve()
    out.mkdir(parents=True, exist_ok=True)
    if args.log:
        log = Path(args.log).resolve()
        stem = log.name.removesuffix('.json.gz').removesuffix('.json')
    else:
        stem = 'keyboard-F10.' + ('ended' if args.end_mode == 'researcher' else 'partial')
        log = out / (stem + '.native.json.gz')
        if log.exists():
            raise FileExistsError(f'{log}: use a fresh --out-dir; never overwrite a real log')
        errors, http, keys = [], [], []
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path='/usr/bin/chromium', args=[
                '--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle',
                '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'])
            ctx = browser.new_context(offline=True, accept_downloads=True,
                                      viewport={'width': 1280, 'height': 800})
            page = ctx.new_page()
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.on('request', lambda q: http.append(q.url)
                    if q.url.startswith(('http:', 'https:')) else None)
            page.goto((ROOT / 'dist/M2_play.html').as_uri() + f'?seed={args.seed}')
            build = page.evaluate('M2.BUILD.id')
            if args.expected_build:
                assert build == args.expected_build, 'unexpected play build'
            runtime = ctx.new_cdp_session(page).send('Browser.getVersion')
            page.wait_for_timeout(600)
            def press(code):
                keys.append(code)
                page.keyboard.press(code)
            press('Enter')
            page.wait_for_function('window.__m2 && __m2.S.run && __m2.S.run.phase==="RUNNING"',
                                   timeout=35000)
            press('ArrowUp'); page.wait_for_timeout(250)
            press('KeyE'); page.wait_for_timeout(250)
            press('KeyH'); page.wait_for_timeout(100)
            if args.end_mode == 'researcher':
                # Supported real input finalizes this run, generating an actual summary.
                press('F8')
                page.wait_for_function('window.__m2.S.screen === "ended"', timeout=15000)
            with page.expect_download(timeout=20000) as ev:
                press('F10')
            download = ev.value
            raw = Path(download.path()).read_bytes()
            recorded = json.loads(raw)
            assert recorded['runs']
            log.write_bytes(gzip.compress(raw, compresslevel=5, mtime=0))
            record = {'build': build, 'download': download.suggested_filename,
                      'sha256': hashlib.sha256(log.read_bytes()).hexdigest(),
                      'rawJsonSha256': hashlib.sha256(raw).hexdigest(),
                      'offline': True, 'runtime': runtime, 'externalRequests': http,
                      'errors': errors, 'keyboardSequence': keys,
                      'endMode': args.end_mode, 'completeRace': False,
                      'scope': 'Real browser short session, no fixture/state placement; not formal 6/6.',
                      'recorded': [{k: r.get(k) for k in ('k_final', 't_final', 'in_progress')}
                                   | {'endReason': (r.get('end') or {}).get('reason'),
                                      'hasEndSummary': (r.get('end') or {}).get('summary') is not None}
                                   for r in recorded['runs']],
                      'inputs': [{'type': i['type'], 'code': i.get('code'), 'reason': i.get('reason')}
                                 for i in recorded['runs'][-1]['inputs']]}
            (out / (stem + '.export.json')).write_text(json.dumps(record, indent=2, ensure_ascii=False) + '\n')
            browser.close()
        assert not errors and not http
    digest = hashlib.sha256(log.read_bytes()).hexdigest()
    # Preserve the actual nonzero Node exit code, but do not prevent same-engine checks.
    node = subprocess.run(['node', 'qa/compat/strict_cli.cjs', str(log)], cwd=ROOT,
                          capture_output=True, text=True)
    (out / (stem + '.node-strict.json')).write_text(node.stdout)
    (out / (stem + '.node-status.json')).write_text(json.dumps({
        'exitCode': node.returncode, 'stderr': node.stderr,
        'scope': 'Extra Chromium-to-Node cross-runtime exact comparison, separate from formal 6/6.',
        'isPass': node.returncode == 0}, indent=2, ensure_ascii=False) + '\n')
    print(f'Node extra cross-runtime strict exit={node.returncode}; running authoritative same-Chromium strict', flush=True)
    res, strict = verify_file(log, out / (stem + '.import.json'),
                              out / (stem + '.chromium-strict.json'), args.expected_build)
    assert hashlib.sha256(log.read_bytes()).hexdigest() == digest
    summary = {'file': log.name, 'sha256': digest, 'build': res['build'],
               'nodeCrossRuntimeExit': node.returncode, 'nodeCrossRuntimePass': node.returncode == 0,
               'chromiumSameBuildStrictPass': strict['check']['pass_same_build'],
               'ordinaryFileInputPass': all(r['pass'] for r in res['results']),
               'recorded': res['recorded'], 'completeRace': False,
               'formalSixOfSix': 'Not run or modified by this script; independently audited Node-to-Node evidence.',
               'logUnchanged': True}
    (out / (stem + '.roundtrip.json')).write_text(json.dumps(summary, indent=2, ensure_ascii=False) + '\n')
    print(json.dumps(summary, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
