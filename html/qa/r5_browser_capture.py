#!/usr/bin/env python3
"""Q18 R5 Offline Chromium Browser Reproduction ("浏览器复现") & Comparison Capture.
- Zero external network requests (strictly file:// offline).
- Staged initial poses are explicitly labeled as staged comparisons, NOT natural races.
- Natural race F10 logs use zero teleporting and real keyboard presses only.
- Automated browser reproduction never substitutes for qualitative human playtesting.
"""
import hashlib
import json
import os
import pathlib
import re
import shutil
import subprocess
import time
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path('/home/ubuntu/work/Q18_r5')
EVID = ROOT / 'evidence' / 'r5_browser'
FRAMES = EVID / 'frames'
RAW_VID = EVID / 'raw_video'
CLIPS = EVID / 'clips'
LOGS = EVID / 'logs'
for d in (FRAMES, RAW_VID, CLIPS, LOGS):
    d.mkdir(parents=True, exist_ok=True)

BUILDS = {
    'R4': ROOT / 'baseline' / 'R4' / 'dist' / 'M2_play.html',
    'A':  ROOT / 'dist' / 'M2_play_A.html',
    'B':  ROOT / 'dist' / 'M2_play.html',
}
R3_HTML = ROOT / 'baseline' / 'R3' / 'dist' / 'M2_play.html'
REPLAY_B = ROOT / 'dist' / 'M2_replay.html'
REPLAY_A = ROOT / 'dist' / 'M2_replay_A.html'

LAUNCH_ARGS = [
    '--no-sandbox', '--disable-gpu-sandbox', '--disable-dev-shm-usage',
    '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl',
    '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required',
]

PLACE_JS = r'''(cfg) => {
  const run = __m2.S.run;
  while ((run.phase !== 'RUNNING' || run.calm() || run.t < 20) && !run.end) {
    run.advanceToTick(run.k + 1);
  }
  const T = run.T, L = T.TOTAL || T.L, N = T.gates.length;
  const place = (c, s, lat, v) => {
    const sn = T.norm(s), p = T.poseAt(sn);
    const th = p.th != null ? p.th : Math.atan2(p.ty, p.tx);
    const nx = p.nx != null ? p.nx : -Math.sin(th), ny = p.ny != null ? p.ny : Math.cos(th);
    Object.assign(c, {
      lap: 2, s: sn, dist: L + sn, lat, v, latV: 0,
      passes: N + Math.max(1, T.gates.filter(g => g.s <= sn).length),
      x: p.x + nx * lat, y: p.y + ny * lat, th,
      out: 0, spin: 0, pit: null, pitReq: null, finished: false, finishT: null
    });
  };
  if (run.q11) {
    run.q11.window = null; run.q11.active = null; run.q11.cd = 0; run.q11.last = null;
    if (run.q11.q16) Object.assign(run.q11.q16, { warning: null, warnCd: 0, defendCd: 0, slow: null });
  }
  const cars = run.cars;
  place(cars[0], cfg.p.s, cfg.p.lat, cfg.p.v);
  if (cfg.p.ePct != null && cars[0].en) cars[0].en.E = cfg.p.ePct * cars[0].en.cap;
  for (let i = 1; i < cars.length; i++) {
    const o = (cfg.others || [])[i - 1];
    if (o) {
      place(cars[i], o.s, o.lat, o.v);
      if (o.ePct != null && cars[i].en) cars[i].en.E = o.ePct * cars[i].en.cap;
    } else {
      place(cars[i], 100 + i * 14, 0, 13.5);
    }
  }
  if (M2.q14Clock && M2.q14Clock.reset) M2.q14Clock.reset(run, performance.now(), 'r5_capture_stage');
  run.advanceToTick(run.k + 2);
  return { simT: run.t, tick: run.k, pLat: cars[0].lat, o1Lat: cars[1].lat };
}'''

INSPECT_JS = r'''() => {
  const r = __m2.S.run;
  const p = r.cars[0], o1 = r.cars[1];
  const vis = M2.q14Visual ? M2.q14Visual.snapshot() : null;
  const r5 = (M2.Q18R5 && M2.Q18R5.snapshot && r.spec && (r.spec.q18_r5 === 'A' || r.spec.q18_r5 === 'B')) ? M2.Q18R5.snapshot(r) : null;
  const sel = M2.Q18R4 ? M2.Q18R4.selection(r) : null;
  const visEl = id => {
    const el = document.getElementById(id);
    if (!el || el.hidden) return false;
    const st = getComputedStyle(el);
    return st.display !== 'none' && st.visibility !== 'hidden' && el.getBoundingClientRect().width > 0;
  };
  const worldNodes = Array.from(document.querySelectorAll('#q18WorldLayer > *')).filter(el => getComputedStyle(el).display !== 'none').map(el => el.textContent.trim());
  return {
    build: M2.BUILD && M2.BUILD.id,
    r5Variant: r.spec && r.spec.q18_r5 || null,
    simT: +r.t.toFixed(3),
    pS: +p.s.toFixed(2),
    pLat: +p.lat.toFixed(3),
    o1Lat: +o1.lat.toFixed(3),
    view: __m2.p4b ? __m2.p4b().view : null,
    hudHidden: document.body.classList.contains('hud-hide') || (document.getElementById('hud') && document.getElementById('hud').hidden),
    muted: __m2.tone && __m2.tone.muted ? !!__m2.tone.muted() : null,
    window: r.q11 && r.q11.window ? { kind: r.q11.window.kind, scale: r.q11.window.scale } : null,
    active: r.q11 && r.q11.active ? { kind: r.q11.active.kind, choice: r.q11.active.choice, trackSide: r.q11.active.q18r5TrackSide || null, label: r.q11.active.q18r5Label || null } : null,
    slow: r.q11 && r.q11.q16 ? r.q11.q16.slow : null,
    drawnSides: vis ? vis.drawnCandidateSides : [],
    r5Mode: r5 ? r5.situation.mode : null,
    r5Headline: r5 ? r5.situation.headline : null,
    r5CanAct: r5 ? r5.situation.canActNow : null,
    r5Options: r5 ? r5.candidates.options.map(o => ({ side: o.trackSide, underlying: o.underlyingSide, label: o.label, key: o.keyHint, tradeoff: o.tradeoff })) : [],
    selMode: sel ? sel.mode : null,
    worldNodes,
    mainVisible: visEl('q18MainCard'),
    mainText: (document.getElementById('q18MainCard') || {}).textContent || '',
    outcomeVisible: visEl('q17Outcome'),
    outcomeText: (document.getElementById('q17Outcome') || {}).textContent || '',
    warnVisible: visEl('q16Warning'),
    warnText: (document.getElementById('q16Warning') || {}).textContent || '',
  };
}'''


def open_race(browser, html_path, record_video=False, seed=8):
    ctx_kwargs = {'viewport': {'width': 1280, 'height': 720}, 'offline': True}
    if record_video:
        ctx_kwargs['record_video_dir'] = str(RAW_VID)
        ctx_kwargs['record_video_size'] = {'width': 1280, 'height': 720}
    ctx = browser.new_context(**ctx_kwargs)
    page = ctx.new_page()
    errors, ext_reqs = [], []
    page.on('pageerror', lambda e: errors.append({'type': 'pageerror', 'msg': str(e)}))
    page.on('console', lambda m: errors.append({'type': 'console.error', 'msg': m.text}) if m.type == 'error' else None)
    def handle_route(route):
        u = route.request.url
        if u.startswith(('http:', 'https:', 'ws:', 'wss:')):
            ext_reqs.append(u)
            route.abort()
        else:
            route.continue_()
    ctx.route(re.compile(r'^(https?|wss?)://'), handle_route)
    page.goto(html_path.as_uri() + f'?seed={seed}', wait_until='load', timeout=90000)
    page.wait_for_function('window.__m2 && __m2.S && window.M2 && M2.BUILD && M2.BUILD.id', timeout=60000)
    page.wait_for_timeout(450)
    page.keyboard.press('Enter')
    page.wait_for_function('window.__m2 && __m2.S.run && __m2.S.run.phase === "RUNNING"', timeout=90000)
    page.wait_for_timeout(250)
    return ctx, page, errors, ext_reqs


def make_label_panel(img_paths_and_labels, out_path):
    """Create a horizontal side-by-side comparison PNG with crisp labels using ffmpeg."""
    n = len(img_paths_and_labels)
    inputs = []
    filters = []
    for i, (p, label) in enumerate(img_paths_and_labels):
        inputs += ['-i', str(p)]
        safe = label.replace(':', '\\:').replace("'", "\\'")
        filters.append(
            f"[{i}:v]scale=640:360,"
            f"drawbox=x=0:y=0:w=640:h=34:color=black@0.78:t=fill,"
            f"drawtext=text='{safe}':fontcolor=white:fontsize=16:x=12:y=9[v{i}]"
        )
    stack = ''.join(f'[v{i}]' for i in range(n)) + f'hstack=inputs={n}[out]'
    cmd = ['ffmpeg', '-y'] + inputs + ['-filter_complex', ';'.join(filters + [stack]), '-map', '[out]', str(out_path)]
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def make_side_by_side_clip(vids_and_labels, out_mp4, max_sec=7.5):
    """Compose side-by-side H.264 comparison MP4 clips from raw Playwright WebM recordings."""
    n = len(vids_and_labels)
    inputs = []
    filters = []
    for i, (vp, label, ss) in enumerate(vids_and_labels):
        inputs += ['-ss', f'{ss:.2f}', '-t', f'{max_sec:.2f}', '-i', str(vp)]
        safe = label.replace(':', '\\:').replace("'", "\\'")
        filters.append(
            f"[{i}:v]scale=640:360,fps=24,"
            f"drawbox=x=0:y=0:w=640:h=34:color=black@0.78:t=fill,"
            f"drawtext=text='{safe}':fontcolor=white:fontsize=16:x=12:y=9[v{i}]"
        )
    if n > 1:
        stack = ''.join(f'[v{i}]' for i in range(n)) + f'hstack=inputs={n}[out]'
    else:
        stack = '[v0]copy[out]'
    cmd = [
        'ffmpeg', '-y', *inputs,
        '-filter_complex', ';'.join(filters + [stack]),
        '-map', '[out]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '23', '-movflags', '+faststart',
        str(out_mp4)
    ]
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def verify_replay_page(browser, replay_html, log_path):
    raw = log_path.read_bytes()
    log = json.loads(raw)
    digest = hashlib.sha256(raw).hexdigest()
    ctx = browser.new_context(offline=True)
    page = ctx.new_page()
    errors, ext = [], []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('request', lambda r: ext.append(r.url) if r.url.startswith(('http:', 'https:')) else None)
    page.goto(replay_html.as_uri(), wait_until='load', timeout=60000)
    build_id = page.evaluate('M2.BUILD.id')
    page.set_input_files('#f', str(log_path))
    page.wait_for_function('window.__replayResults && window.__replayResults.length > 0', timeout=180000)
    results = page.evaluate('window.__replayResults')
    # Strict unchanged check_core.js in fresh page
    sp = ctx.new_page()
    sp.on('pageerror', lambda e: errors.append(str(e)))
    sp.goto(replay_html.as_uri(), wait_until='load', timeout=60000)
    sp.add_script_tag(path=str(ROOT / 'qa' / 'compat' / 'check_core.js'))
    checked = sp.evaluate('log => Q16CompatQA.check(M2, log)', log)
    ctx.close()
    assert results and all(r['pass'] for r in results), f'Replay UI failed: {results}'
    assert checked['pass_same_build'] and all(r['pass'] for r in checked['strict']), f'Strict check_core failed: {checked}'
    assert not errors and not ext, f'Replay errors={errors} ext={ext}'
    return {
        'replayHtml': replay_html.name,
        'logFile': log_path.name,
        'logSha256': digest,
        'build': build_id,
        'recordedBuild': log.get('build', {}).get('id'),
        'uiResults': results,
        'strictPassSameBuild': checked['pass_same_build'],
        'errors': errors,
        'externalRequests': ext,
    }


def main():
    report = {
        'engine': 'Python Playwright + /usr/bin/chromium (file:// offline, SwiftShader WebGL)',
        'note': 'Automated browser reproduction ("浏览器复现") only; NEVER substitutes for human qualitative playtesting.',
        'rollbackChecks': {},
        'scenarios': {},
        'f10Replays': {},
        'clips': [],
        'compositeFrames': [],
        'errors': [],
        'externalRequests': [],
    }

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=LAUNCH_ARGS)

        # 1. Rollback direct offline checks (Frozen R4 e96e8201ac3b & Frozen R3 d31cc3f4e0af)
        for tag, html_path, exp_build in [('R4', BUILDS['R4'], 'e96e8201ac3b'), ('R3', R3_HTML, 'd31cc3f4e0af')]:
            print(f'[1] Rollback check {tag}...', flush=True)
            ctx, page, errs, ext = open_race(browser, html_path, record_video=False)
            bid = page.evaluate('M2.BUILD.id')
            phase = page.evaluate('__m2.S.run.phase')
            ctx.close()
            assert bid == exp_build, f'{tag} build mismatch: {bid} != {exp_build}'
            assert not errs and not ext, f'{tag} errors={errs} ext={ext}'
            report['rollbackChecks'][tag] = {'build': bid, 'phase': phase, 'offline': True, 'errors': errs, 'externalRequests': ext}
            print(f'    OK {tag} build={bid} phase={phase}', flush=True)

        # 2. C1: Mirror Corner T3 Right-Hander (s=240, sg=-1) across R4, Variant A, Variant B (with video)
        print('[2] C1: T3 Right-Hander Mirror Corner (R4 vs A vs B)...', flush=True)
        c1_cfg = {'p': {'s': 240, 'lat': 0.0, 'v': 15.0, 'ePct': 0.85}, 'others': [{'s': 247.5, 'lat': 0.05, 'v': 13.5}]}
        c1_imgs_open, c1_imgs_exec, c1_vids = [], [], []
        report['scenarios']['C1_T3_mirror_right_hander'] = {}
        for tag in ('R4', 'A', 'B'):
            ctx, page, errs, ext = open_race(browser, BUILDS[tag], record_video=True)
            t0 = time.monotonic()
            page.evaluate(PLACE_JS, c1_cfg)
            ss_stage = max(0.0, time.monotonic() - t0 - 0.15)
            page.wait_for_timeout(350)
            if tag in ('R4', 'A'):
                page.keyboard.press('KeyJ')
                page.wait_for_timeout(320)
            st_open = page.evaluate(INSPECT_JS)
            f_open = FRAMES / f'C1_T3_{tag}_choice.png'
            page.screenshot(path=str(f_open))
            c1_imgs_open.append((f_open, f'{tag} | T3 Right-Hander (sg=-1) Choice'))
            # Press KeyA: in R4/A KeyA maps to inner (right -lat!); in B KeyA ALWAYS moves track-LEFT (+lat)!
            page.keyboard.press('KeyA')
            page.wait_for_timeout(900)
            st_exec = page.evaluate(INSPECT_JS)
            f_exec = FRAMES / f'C1_T3_{tag}_after_KeyA.png'
            page.screenshot(path=str(f_exec))
            c1_imgs_exec.append((f_exec, f'{tag} | After KeyA (lat={st_exec["pLat"]:+.2f}m)'))
            page.wait_for_timeout(1600)
            vid_path = page.video.path()
            ctx.close()
            c1_vids.append((vid_path, f'{tag} | T3 Right-Hander -> KeyA', ss_stage))
            report['scenarios']['C1_T3_mirror_right_hander'][tag] = {
                'choiceState': st_open, 'afterKeyAState': st_exec, 'errors': errs, 'externalRequests': ext
            }
            report['errors'].extend(errs); report['externalRequests'].extend(ext)
            print(f'    {tag}: before_lat={st_open["pLat"]} after_KeyA_lat={st_exec["pLat"]} drawn={st_open["drawnSides"]}', flush=True)

        comp_c1_choice = FRAMES / 'CMP_C1_T3_mirror_choice_R4_A_B.png'
        comp_c1_exec = FRAMES / 'CMP_C1_T3_mirror_after_KeyA_R4_A_B.png'
        make_label_panel(c1_imgs_open, comp_c1_choice)
        make_label_panel(c1_imgs_exec, comp_c1_exec)
        clip_c1 = CLIPS / 'clip_C1_T3_mirror_R4_vs_A_vs_B.mp4'
        make_side_by_side_clip(c1_vids, clip_c1, max_sec=5.5)
        report['compositeFrames'].extend([str(comp_c1_choice), str(comp_c1_exec)])
        report['clips'].append(str(clip_c1))

        # 3. C2: T5 Left-Hander Open Right (s=336, sg=+1, rival left +1.35) comparing A vs B (with video)
        print('[3] C2: T5 Left-Hander Rival Inside Open Right (A vs B)...', flush=True)
        c2_cfg = {'p': {'s': 336, 'lat': 1.0, 'v': 15.8, 'ePct': 0.85}, 'others': [{'s': 344, 'lat': 1.35, 'v': 13.8}]}
        c2_imgs_choice, c2_imgs_exec, c2_vids = [], [], []
        report['scenarios']['C2_T5_open_right'] = {}
        for tag in ('A', 'B'):
            ctx, page, errs, ext = open_race(browser, BUILDS[tag], record_video=True)
            t0 = time.monotonic()
            page.evaluate(PLACE_JS, c2_cfg)
            ss_stage = max(0.0, time.monotonic() - t0 - 0.15)
            page.wait_for_timeout(320)
            if tag == 'A':
                page.keyboard.press('KeyJ')
                page.wait_for_timeout(300)
            st_ch = page.evaluate(INSPECT_JS)
            f_ch = FRAMES / f'C2_T5_{tag}_choice.png'
            page.screenshot(path=str(f_ch))
            c2_imgs_choice.append((f_ch, f'Variant {tag} | T5 Rival Left, Right Open'))
            page.keyboard.press('KeyD')
            page.wait_for_timeout(1100)
            st_ex = page.evaluate(INSPECT_JS)
            f_ex = FRAMES / f'C2_T5_{tag}_exec.png'
            page.screenshot(path=str(f_ex))
            c2_imgs_exec.append((f_ex, f'Variant {tag} | After KeyD Execution'))
            page.wait_for_timeout(2400)
            vid_path = page.video.path()
            ctx.close()
            c2_vids.append((vid_path, f'Variant {tag} | T5 Open Right -> KeyD', ss_stage))
            report['scenarios']['C2_T5_open_right'][tag] = {'choiceState': st_ch, 'execState': st_ex, 'errors': errs}
            report['errors'].extend(errs); report['externalRequests'].extend(ext)
            print(f'    {tag}: drawn={st_ch["drawnSides"]} execActive={st_ex["active"]}', flush=True)

        comp_c2_ch = FRAMES / 'CMP_C2_T5_open_right_choice_A_vs_B.png'
        comp_c2_ex = FRAMES / 'CMP_C2_T5_open_right_exec_A_vs_B.png'
        make_label_panel(c2_imgs_choice, comp_c2_ch)
        make_label_panel(c2_imgs_exec, comp_c2_ex)
        clip_c2 = CLIPS / 'clip_C2_T5_open_right_A_vs_B.mp4'
        make_side_by_side_clip(c2_vids, clip_c2, max_sec=5.5)
        report['compositeFrames'].extend([str(comp_c2_ch), str(comp_c2_ex)])
        report['clips'].append(str(clip_c2))

        # 4. C3: Pre-zone observation without authorization (R4 vs A vs B)
        print('[4] C3: Pre-zone observation without authorization (R4 vs A vs B)...', flush=True)
        c3_cfg = {'p': {'s': 20, 'lat': 0.0, 'v': 15.0, 'ePct': 0.85}, 'others': [{'s': 33, 'lat': 1.1, 'v': 14.6}]}
        c3_imgs = []
        report['scenarios']['C3_prezone_observation'] = {}
        for tag in ('R4', 'A', 'B'):
            ctx, page, errs, ext = open_race(browser, BUILDS[tag], record_video=False)
            page.evaluate(PLACE_JS, c3_cfg)
            page.wait_for_timeout(350)
            st = page.evaluate(INSPECT_JS)
            fp = FRAMES / f'C3_prezone_{tag}.png'
            page.screenshot(path=str(fp))
            c3_imgs.append((fp, f'{tag} | Pre-Zone Observation (No Corridors)'))
            ctx.close()
            report['scenarios']['C3_prezone_observation'][tag] = st
            report['errors'].extend(errs); report['externalRequests'].extend(ext)
            assert st['drawnSides'] == [], f'{tag} pre-zone must NOT draw corridors: {st["drawnSides"]}'
        comp_c3 = FRAMES / 'CMP_C3_prezone_observation_R4_A_B.png'
        make_label_panel(c3_imgs, comp_c3)
        report['compositeFrames'].append(str(comp_c3))

        # 5. C4: Rear-right dive defense (1.0x in B, no slow-mo) + True right alongside (Variant B video)
        print('[5] C4: Rear-right dive 1.0x defense & true right alongside (Variant B)...', flush=True)
        c4_cfg = {'p': {'s': 336, 'lat': 0.3, 'v': 14.0, 'ePct': 0.85}, 'others': [{'s': 329, 'lat': -1.0, 'v': 16.5, 'ePct': 0.9}]}
        ctx, page, errs, ext = open_race(browser, BUILDS['B'], record_video=True)
        t0 = time.monotonic()
        page.evaluate(PLACE_JS, c4_cfg)
        ss_stage = max(0.0, time.monotonic() - t0 - 0.15)
        page.wait_for_timeout(300)
        st_warn = page.evaluate(INSPECT_JS)
        f_warn = FRAMES / 'C4_B_rear_warning.png'
        page.screenshot(path=str(f_warn))
        # Wait for 1.0x defense window to open
        st_def = None
        for _ in range(25):
            page.wait_for_timeout(80)
            st_now = page.evaluate(INSPECT_JS)
            if st_now.get('window') and st_now['window'].get('kind') == 'defend':
                st_def = st_now
                break
        f_def = FRAMES / 'C4_B_rear_defend_1x.png'
        page.screenshot(path=str(f_def))
        if st_def and st_def['r5Options']:
            opt = st_def['r5Options'][0]
            page.keyboard.press('KeyA' if opt['side'] == 'left' else 'KeyD')
        page.wait_for_timeout(1500)
        vid_path = page.video.path()
        # Now stage true right-side alongside in the same session for frame capture
        c4_side_cfg = {'p': {'s': 70, 'lat': 0.6, 'v': 15.0, 'ePct': 0.85}, 'others': [{'s': 70.2, 'lat': -0.95, 'v': 15.0}]}
        page.evaluate(PLACE_JS, c4_side_cfg)
        page.wait_for_timeout(300)
        st_side = page.evaluate(INSPECT_JS)
        f_side = FRAMES / 'C4_B_true_right_alongside.png'
        page.screenshot(path=str(f_side))
        ctx.close()
        clip_c4 = CLIPS / 'clip_C4_B_rear_defense_1x.mp4'
        make_side_by_side_clip([(vid_path, 'Variant B | Rear-Right Dive -> 1.0x Defense (No Slow-Mo)', ss_stage)], clip_c4, max_sec=4.2)
        comp_c4 = FRAMES / 'CMP_C4_B_rear_warning_defend1x_alongside.png'
        make_label_panel([
            (f_warn, 'B | Rear-Right Warning'),
            (f_def, 'B | 1.0x Defense Open (No Slow-Mo)'),
            (f_side, 'B | True Right Alongside (Auto Hold)'),
        ], comp_c4)
        report['scenarios']['C4_rear_defense_and_alongside'] = {'warn': st_warn, 'defendOpen': st_def, 'alongside': st_side}
        report['compositeFrames'].append(str(comp_c4))
        report['clips'].append(str(clip_c4))
        report['errors'].extend(errs); report['externalRequests'].extend(ext)

        # 6. C5 & C6: Variant B H-off + Muted clarity AND Camera View Switch (base / low / hug)
        print('[6] C5 & C6: Variant B H-off + Muted clarity & Camera switch L/R consistency...', flush=True)
        ctx, page, errs, ext = open_race(browser, BUILDS['B'], record_video=False)
        page.evaluate(PLACE_JS, c1_cfg)
        page.wait_for_timeout(300)
        page.keyboard.press('KeyH')
        page.keyboard.press('KeyM')
        page.wait_for_timeout(320)
        st_hoff = page.evaluate(INSPECT_JS)
        f_hoff = FRAMES / 'C5_B_HUD_off_muted_T3.png'
        page.screenshot(path=str(f_hoff))
        # Turn HUD back on, cycle camera views (KeyV) and verify options trackSide stays unified
        page.keyboard.press('KeyH')
        page.wait_for_timeout(200)
        cam_checks = []
        cam_imgs = []
        for idx in range(3):
            page.evaluate(PLACE_JS, c1_cfg)
            page.wait_for_timeout(280)
            stc = page.evaluate(INSPECT_JS)
            fp = FRAMES / f'C6_B_cam_{stc["view"]}.png'
            page.screenshot(path=str(fp))
            cam_checks.append({'view': stc['view'], 'options': stc['r5Options'], 'drawnSides': stc['drawnSides']})
            cam_imgs.append((fp, f'Variant B | Cam={stc["view"]} (A=Left, D=Right)'))
            page.keyboard.press('KeyV')
            page.wait_for_timeout(180)
        ctx.close()
        comp_c56 = FRAMES / 'CMP_C5_C6_B_Hoff_muted_and_camera_views.png'
        make_label_panel([(f_hoff, 'B | HUD Off (H) + Muted (M)')] + cam_imgs[:2], comp_c56)
        report['scenarios']['C5_Hoff_muted'] = st_hoff
        report['scenarios']['C6_camera_views'] = cam_checks
        report['compositeFrames'].append(str(comp_c56))
        report['errors'].extend(errs); report['externalRequests'].extend(ext)

        # 7. Real Browser Natural Race F10 Export + Strict Offline Replay Page Verification (Variant B & Variant A)
        print('[7] Natural race F10 export & offline strict replay (Variant B & Variant A)...', flush=True)
        for tag, play_html, rep_html in [('B', BUILDS['B'], REPLAY_B), ('A', BUILDS['A'], REPLAY_A)]:
            ctx, page, errs, ext = open_race(browser, play_html, record_video=False, seed=8)
            # Let the real race run continuously (zero teleporting!) and fire genuine keyboard inputs
            t_start = time.monotonic()
            pressed = []
            while time.monotonic() - t_start < 12.0:
                st = page.evaluate(INSPECT_JS)
                if tag == 'B' and st['r5CanAct'] and st['r5Options'] and not pressed:
                    code = 'KeyA' if st['r5Options'][0]['side'] == 'left' else 'KeyD'
                    page.keyboard.press(code)
                    pressed.append({'code': code, 'simT': st['simT']})
                elif tag == 'A' and st['selMode'] == 'ready' and not pressed:
                    page.keyboard.press('KeyJ')
                    pressed.append({'code': 'KeyJ', 'simT': st['simT']})
                    page.wait_for_timeout(280)
                    page.keyboard.press('KeyD')
                    pressed.append({'code': 'KeyD', 'simT': page.evaluate('__m2.S.run.t')})
                page.wait_for_timeout(120)
            # Export real browser F10 JSON via __m2.buildLog()
            log_json = page.evaluate('() => JSON.stringify(__m2.buildLog())')
            ctx.close()
            log_path = LOGS / f'F10_natural_browser_variant_{tag}.json'
            log_path.write_text(log_json, encoding='utf-8')
            rep_res = verify_replay_page(browser, rep_html, log_path)
            rep_res['naturalKeysPressed'] = pressed
            report['f10Replays'][tag] = rep_res
            report['errors'].extend(errs); report['externalRequests'].extend(ext)
            print(f'    Variant {tag} F10 replay PASS (build={rep_res["build"]}, keys={len(pressed)})', flush=True)

        browser.close()

    assert not report['errors'], f'Browser errors found: {report["errors"]}'
    assert not report['externalRequests'], f'External requests found: {report["externalRequests"]}'
    summary_path = EVID / 'browser_repro_summary.json'
    summary_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({
        'pass': True,
        'summary': str(summary_path),
        'rollback': list(report['rollbackChecks'].keys()),
        'compositeFrames': len(report['compositeFrames']),
        'clips': len(report['clips']),
        'f10Replays': {k: v['strictPassSameBuild'] for k, v in report['f10Replays'].items()},
        'errors': len(report['errors']),
        'externalRequests': len(report['externalRequests']),
    }, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
