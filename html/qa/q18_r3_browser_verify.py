import json, os
from playwright.sync_api import sync_playwright

HTML = "file:///home/ubuntu/work/Q18_r3_src/dist/M2_play.html"
SHOT_DIR = "/tmp/q18_r3_shots"
os.makedirs(SHOT_DIR, exist_ok=True)

report = {
    "errors": [],
    "meta": {},
    "scene1_p1_rear": {},
    "scene2_defend_with_zone_bg": {},
    "scene3_defend_committed": {},
    "scene4_attack_options": {},
    "scene5_attack_committed": {},
    "scene6_defend_alongside": {},
    "scene7_enhanced_compare": {},
    "keys_zero_silence": [],
    "pit_ui": {},
    "audio_check": {},
}

PLACE_HELPER = """
window.__r3Place = (car, lap, s, lat, v) => {
  const run = window.__m2.S.run, T = run.T;
  const L = T.TOTAL || T.L, nG = T.gates.length;
  const sn = T.norm(s), p = T.poseAt(sn);
  const th = p.th != null ? p.th : Math.atan2(p.ty, p.tx);
  const nx = p.nx != null ? p.nx : -Math.sin(th), ny = p.ny != null ? p.ny : Math.cos(th);
  car.lap = lap; car.s = sn; car.dist = (lap - 1) * L + sn; car.lat = lat; car.v = v;
  const gIdx = T.gates.filter(g => g.s <= sn).length;
  car.passes = (lap - 1) * nG + Math.max(1, gIdx);
  car.x = p.x + nx * lat; car.y = p.y + ny * lat; car.th = th;
  car.out = 0; car.spin = 0; car.pit = null; car.pitReq = null;
  car.finished = false; car.finishT = null;
};
window.__r3ClearDuel = () => {
  const run = window.__m2.S.run;
  if (run.q11) {
    run.q11.window = null;
    run.q11.active = null;
    run.q11.cd = 0;
    if (run.q11.q16) {
      run.q11.q16.warning = null;
      run.q11.q16.warnCd = 0;
      run.q11.q16.defendCd = 0;
    }
  }
};
"""

with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path="/usr/bin/chromium",
        headless=True,
        args=[
            "--no-sandbox",
            "--disable-gpu-sandbox",
            "--use-gl=angle",
            "--use-angle=swiftshader",
            "--enable-webgl",
            "--ignore-gpu-blocklist",
        ],
    )
    ctx = browser.new_context(viewport={"width": 1440, "height": 900})
    page = ctx.new_page()
    page.on("pageerror", lambda e: report["errors"].append(f"pageerror: {e}"))
    page.on("console", lambda m: report["errors"].append(f"console.{m.type}: {m.text}") if m.type == "error" else None)

    page.goto(HTML, wait_until="domcontentloaded", timeout=30000)
    page.wait_for_timeout(1000)

    # 进入默认短赛
    for _ in range(8):
        st = page.evaluate("""() => {
          const ov = document.getElementById('q14Overlay');
          if (ov && !ov.hidden) return { inRace: true };
          const btns = Array.from(document.querySelectorAll('button, .btn, .mode-card, [data-action]')).filter(x => x.offsetParent !== null);
          const pick = btns.find(x => /发车|开始比赛|直接开始|短赛|12 圈|进入比赛|开始驾驶/i.test(x.textContent || '')) || btns[0];
          if (pick) { pick.click(); return { inRace: false, clicked: (pick.textContent || '').trim().slice(0, 40) }; }
          return { inRace: false };
        }""")
        if st.get("inRace"):
            break
        page.keyboard.press("Enter")
        page.wait_for_timeout(450)

    # 等绿灯发车进入 RUNNING 且非冷静期
    page.wait_for_timeout(4800)
    page.evaluate(PLACE_HELPER)

    # 先让仿真走到第 2 圈运行稳态（避免 lap=1 冷静期阻挡开窗）
    page.evaluate("""() => {
      const run = window.__m2.S.run;
      while ((run.phase !== 'RUNNING' || run.calm() || run.t < 20) && !run.end) {
        run.advanceToTick(run.k + 1);
      }
    }""")
    page.wait_for_timeout(150)

    report["meta"] = page.evaluate("""() => ({
      build: window.M2 && window.M2.BUILD && window.M2.BUILD.id,
      screen: window.__m2 && window.__m2.screen(),
      phase: window.__m2 && window.__m2.S.run && window.__m2.S.run.phase,
      end: window.__m2 && window.__m2.S.run && window.__m2.S.run.end,
      q14Visible: !(document.getElementById('q14Overlay') || {}).hidden,
    })""")

    def snapshot_hud():
        return page.evaluate("""() => {
          const g = id => document.getElementById(id);
          const rect = el => {
            if (!el || el.hidden) return null;
            const r = el.getBoundingClientRect();
            return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) };
          };
          const obs = window.__q18UI && window.__q18UI.observable ? window.__q18UI.observable() : {};
          const m = obs.model || {};
          const rear = g('q18RearBar');
          const zone = g('q18ZoneBar');
          const warn = g('q16Warning');
          const routes = g('q17Routes');
          const duel = g('q16Duel');
          const beat = g('q18BeatBanner');
          const ready = g('q16Ready');
          const outcome = g('q17Outcome');
          const mini = g('minimap');
          return {
            screen: window.__m2.screen(),
            end: window.__m2.S.run.end,
            pos: m.position,
            view: m.view,
            enhanced: window.M2.q14Visual.isEnhancedFeedback(),
            rear: { hidden: !rear || rear.hidden, text: rear ? rear.textContent.trim() : '', rect: rect(rear), state: rear && rear.dataset.state },
            zone: { hidden: !zone || zone.hidden, bg: zone && zone.dataset.bg, text: zone ? zone.textContent.trim() : '', rect: rect(zone) },
            warn: { hidden: !warn || warn.hidden, kind: warn && warn.dataset.kind, text: warn ? warn.textContent.trim() : '', rect: rect(warn) },
            routes: { hidden: !routes || routes.hidden, collapsed: routes && routes.dataset.collapsed, text: routes ? routes.textContent.trim() : '', rect: rect(routes) },
            duel: { hidden: !duel || duel.hidden, compact: duel && duel.dataset.compact, text: duel ? duel.textContent.trim() : '', rect: rect(duel) },
            beat: { hidden: !beat || beat.hidden, text: beat ? beat.textContent.trim() : '' },
            ready: { hidden: !ready || ready.hidden, text: ready ? ready.textContent.trim() : '' },
            outcome: { hidden: !outcome || outcome.hidden, text: outcome ? outcome.textContent.trim() : '' },
            minimapRect: rect(mini),
            defendPriority: m.defendPriority,
            window: m.window ? { id: m.window.id, kind: m.window.kind, committed: m.window.committed, chosen: m.window.chosen, status: m.window.status } : null,
            rearModel: m.rear || null,
          };
        }""")

    # === 场景 1：P1 领跑被 P2 追近（全视角核验 + 分离排位后车间隔与物理近车方向）===
    page.evaluate("""() => {
      const run = window.__m2.S.run;
      window.__r3ClearDuel();
      const p0 = run.cars[0], p1 = run.cars[1];
      window.__r3Place(p0, 3, 210, 0.3, 15.0);
      window.__r3Place(p1, 3, 198, -1.6, 17.5); // 右后方（lat 更负）逼近
      for (let i = 2; i < run.cars.length; i++) window.__r3Place(run.cars[i], 3, 120 - i * 16, 0, 14.0);
      for (let k = 0; k < 18; k++) run.advanceToTick(run.k + 1);
    }""")
    page.wait_for_timeout(160)
    p1_views = []
    for i in range(4):
        p1_views.append(snapshot_hud())
        if i == 0:
            page.screenshot(path=os.path.join(SHOT_DIR, "01_p1_rear_chase.png"))
        page.keyboard.press("KeyV")
        page.wait_for_timeout(180)
    report["scene1_p1_rear"] = {
        "views": [
            {
                "view": x["view"],
                "pos": x["pos"],
                "rearText": x["rear"]["text"],
                "rearRect": x["rear"]["rect"],
                "minimapRect": x["minimapRect"],
                "rearModel": x["rearModel"],
            }
            for x in p1_views
        ]
    }

    # === 场景 2：防守开窗 + 进攻区预告同屏（在超车区间内触发真实防守开窗，验证进攻条自动压为背景态无冲突按键）===
    page.evaluate("""() => {
      const run = window.__m2.S.run;
      window.__r3ClearDuel();
      const p0 = run.cars[0], p1 = run.cars[1], p2 = run.cars[2];
      const z = (run.T.overtakeZones && run.T.overtakeZones[0]) || { s0: 300, s1: 420 };
      const s0 = run.T.norm(z.s0 + 30);
      // 放在超车区间前半段，确保进攻区预告处于激活态，同时后车迫近触发真实防守自动开窗
      window.__r3Place(p2, 3, s0 + 13, 0.2, 15.0);
      window.__r3Place(p0, 3, s0, 0.0, 14.0);
      window.__r3Place(p1, 3, s0 - 6.8, -0.5, 17.8);
      for (let i = 3; i < run.cars.length; i++) window.__r3Place(run.cars[i], 3, 120 - i * 14, 0, 14.0);
      for (let k = 0; k < 260; k++) {
        run.advanceToTick(run.k + 1);
        if (run.q11 && run.q11.window && run.q11.window.kind === 'defend') break;
      }
    }""")
    page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
    report["scene2_defend_with_zone_bg"] = snapshot_hud()
    page.screenshot(path=os.path.join(SHOT_DIR, "02_defense_window_with_zone_bg.png"))

    # === 场景 3：按下 [A] 提交防守「护内」，观察原位置收束确认条与不另弹重复卡 ===
    page.evaluate("""() => {
      const run = window.__m2.S.run;
      if (run.q11 && run.q11.window && run.q11.window.kind === 'defend') {
        run.handle({ kind: 'key', type: 'keydown', code: 'KeyA', repeat: false, t_req: run.t });
        run.handle({ kind: 'key', type: 'keyup', code: 'KeyA', repeat: false, t_req: run.t });
        for (let k = 0; k < 6; k++) run.advanceToTick(run.k + 1);
      }
      return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    }""")
    report["scene3_defend_committed"] = snapshot_hud()
    page.screenshot(path=os.path.join(SHOT_DIR, "03_defense_committed_collapsed.png"))

    # === 场景 4：干净进攻选线窗（超车区间内贴近前车按 [J] 开窗，查动词语义、左右弯方位、真实反切）===
    page.evaluate("""() => {
      const run = window.__m2.S.run;
      window.__r3ClearDuel();
      const p0 = run.cars[0], p1 = run.cars[1];
      const z = (run.T.overtakeZones && run.T.overtakeZones[0]) || { s0: 300, s1: 420 };
      const s0 = run.T.norm(z.s0 + 35);
      window.__r3Place(p1, 3, s0 + 7.5, 1.35, 14.2); // 前车偏内侧 -> 左内/右外 + 真实反切成立
      window.__r3Place(p0, 3, s0, 0.1, 15.8);
      p0.batt = 0.85;
      for (let i = 2; i < run.cars.length; i++) window.__r3Place(run.cars[i], 3, run.T.norm(s0 - 95 - i * 18), 0, 14.0);
      for (let k = 0; k < 8; k++) run.advanceToTick(run.k + 1);
    }""")
    page.wait_for_timeout(120)
    page.keyboard.press("KeyJ")
    page.wait_for_timeout(160)
    report["scene4_attack_options"] = snapshot_hud()
    page.screenshot(path=os.path.join(SHOT_DIR, "04_attack_options_verbs.png"))

    # === 场景 5：按下 [D] 提交「留外 · 保出弯」，查原位置收束确认条与推进动作 ===
    page.keyboard.press("KeyD")
    page.wait_for_timeout(160)
    report["scene5_attack_committed"] = snapshot_hud()
    page.screenshot(path=os.path.join(SHOT_DIR, "05_attack_committed_collapsed.png"))

    # === 场景 6：防守已物理并排收起失效路线实测 ===
    page.evaluate("""() => {
      const run = window.__m2.S.run;
      window.__r3ClearDuel();
      const p0 = run.cars[0], p1 = run.cars[1];
      const z = (run.T.overtakeZones && run.T.overtakeZones[0]) || { s0: 300, s1: 420 };
      const s0 = run.T.norm(z.s0 + 25);
      window.__r3Place(p0, 3, s0, 0.55, 14.2);
      window.__r3Place(p1, 3, s0 - 5.2, -0.65, 17.8);
      for (let i = 2; i < run.cars.length; i++) window.__r3Place(run.cars[i], 3, 120 - i * 14, 0, 14.0);
      for (let k = 0; k < 220; k++) {
        run.advanceToTick(run.k + 1);
        if (run.q11 && run.q11.window && run.q11.window.kind === 'defend') break;
      }
      // 在防守窗打开状态下检查并排距离，若刚开窗时尚未完全贴齐则自然推至贴齐并重算当前帧防守计划
      if (run.q11 && run.q11.window && run.q11.window.kind === 'defend') {
        window.__r3Place(p1, 3, run.T.norm(p0.s - 0.8), -0.65, p0.v + 0.5);
        run.advanceToTick(run.k + 1);
      }
    }""")
    page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
    report["scene6_defend_alongside"] = snapshot_hud()
    page.screenshot(path=os.path.join(SHOT_DIR, "06_defense_alongside_pruned.png"))

    # === 场景 7：基础反馈（[H] 关） vs 强化反馈（[H] 开）对照 ===
    on_snap = page.evaluate("""() => ({
      enhanced: window.M2.q14Visual.isEnhancedFeedback(),
      beat: window.__q18UI.observable().model.beat,
    })""")
    page.keyboard.press("KeyH")
    page.wait_for_timeout(180)
    off_snap = page.evaluate("""() => ({
      enhanced: window.M2.q14Visual.isEnhancedFeedback(),
      beat: window.__q18UI.observable().model.beat,
      keyBar: (document.getElementById('q18KeyBar') || {}).textContent || '',
    })""")
    page.screenshot(path=os.path.join(SHOT_DIR, "07_enhanced_off_basic_clear.png"))
    page.keyboard.press("KeyH")
    page.wait_for_timeout(150)
    report["scene7_enhanced_compare"] = {"on": on_snap, "off": off_snap}

    # === 场景 8：14 键零沉默 + 预约进站与取消 UI + 语音不读菜单/无积压 ===
    page.evaluate("() => window.__r3ClearDuel()")
    test_keys = ["KeyV", "KeyH", "KeyH", "ArrowUp", "ArrowDown", "Digit1", "Digit2", "Digit3", "Digit0", "KeyE", "KeyJ", "Space", "KeyA", "KeyD"]
    for code in test_keys:
        prev = page.evaluate("() => (window.__q18UI.observable().keyFeedbackLog || []).length")
        page.keyboard.press(code)
        page.wait_for_timeout(120)
        cur = page.evaluate("""(prev) => {
          const log = (window.__q18UI.observable().keyFeedbackLog || []);
          return { added: log.length - prev, last: log.length ? log[log.length - 1] : null };
        }""", prev)
        report["keys_zero_silence"].append({"code": code, **cur})

    page.keyboard.press("Digit1")
    page.wait_for_timeout(160)
    booked = page.evaluate("""() => {
      const b = document.getElementById('q18PitBar');
      return { hidden: !b || b.hidden, text: b ? b.textContent.trim() : '' };
    }""")
    page.keyboard.press("Digit0")
    page.wait_for_timeout(160)
    cancelled = page.evaluate("""() => {
      const b = document.getElementById('q18PitBar');
      return { hidden: !b || b.hidden, text: b ? b.textContent.trim() : '' };
    }""")
    report["pit_ui"] = {"booked": booked, "cancelled": cancelled}

    report["audio_check"] = page.evaluate("""() => window.__m2.q18().audio""")

    browser.close()

with open("/tmp/q18_r3_shots/browser_report.json", "w", encoding="utf-8") as f:
    json.dump(report, f, ensure_ascii=False, indent=2)
print(json.dumps(report, ensure_ascii=False, indent=2))
