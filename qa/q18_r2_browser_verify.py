import json, os, time
from playwright.sync_api import sync_playwright

HTML = "file:///home/ubuntu/work/Q18_r2_src/dist/M2_play.html"
SHOT_DIR = "/tmp/q18_r2_shots"
os.makedirs(SHOT_DIR, exist_ok=True)

report = {"errors": [], "views": [], "keys": [], "enhanced_compare": {}, "rear_checks": []}

with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path="/usr/bin/chromium",
        headless=True,
        args=["--no-sandbox", "--disable-gpu-sandbox", "--use-gl=angle", "--use-angle=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"]
    )
    ctx = browser.new_context(viewport={"width": 1440, "height": 900})
    page = ctx.new_page()
    page.on("pageerror", lambda e: report["errors"].append(f"pageerror: {e}"))
    page.on("console", lambda m: report["errors"].append(f"console.{m.type}: {m.text}") if m.type == "error" else None)

    page.goto(HTML, wait_until="domcontentloaded", timeout=30000)
    page.wait_for_timeout(1200)

    # 通过键盘/按钮进入默认短赛（Q18 聚焦模式）
    # 标题页 -> 短赛 -> 车库/直接发车
    btn_clicked = page.evaluate("""() => {
      const clickByText = (re) => {
        const btns = Array.from(document.querySelectorAll('button, .btn, [role="button"]'));
        const b = btns.find(x => re.test((x.textContent || '').trim()) && x.offsetParent !== null);
        if (b) { b.click(); return b.textContent.trim(); }
        return null;
      };
      return { step1: clickByText(/开始|进入|继续|短赛|发车/i) };
    }""")
    page.wait_for_timeout(600)
    # 连续点击菜单直到进入 drive 屏幕
    for _ in range(8):
        screen_state = page.evaluate("""() => {
          const ov = document.getElementById('q14Overlay');
          if (ov && !ov.hidden) return { inRace: true };
          const btns = Array.from(document.querySelectorAll('button, .btn, .mode-card, [data-action]')).filter(x => x.offsetParent !== null);
          const pick = btns.find(x => /发车|开始比赛|直接开始|短赛|12 圈|进入比赛|开始驾驶/i.test(x.textContent || '')) || btns[0];
          if (pick) { pick.click(); return { inRace: false, clicked: (pick.textContent || '').trim().slice(0, 40) }; }
          return { inRace: false, clicked: null };
        }""")
        if screen_state.get("inRace"):
            break
        page.keyboard.press("Enter")
        page.wait_for_timeout(500)

    # 等比赛跑到绿灯运行中（约 5 秒墙钟）
    page.wait_for_timeout(5500)

    # 检查构建号与焦点模式
    meta = page.evaluate("""() => ({
      build: window.M2 && window.M2.BUILD && window.M2.BUILD.id,
      overlayHidden: document.getElementById('q14Overlay') ? document.getElementById('q14Overlay').hidden : null,
      rearBarExists: !!document.getElementById('q18RearBar'),
      sideBadgeExists: !!document.getElementById('q18SideBadge'),
      boostBoxExists: !!document.getElementById('q18BoostBox')
    })""")
    report["meta"] = meta

    # 1. 多视角 [V] 切换检查：后方态势条始终在位可读且坐标稳定
    for i in range(4):
        st = page.evaluate("""() => {
          const bar = document.getElementById('q18RearBar');
          const r = bar ? bar.getBoundingClientRect() : null;
          const m = window.__q18UI && window.__q18UI.snapshot ? window.__q18UI.snapshot() : null;
          return {
            view: m && m.view,
            pos: m && m.position,
            rearHidden: bar ? bar.hidden : true,
            rearText: bar ? bar.textContent.trim() : '',
            rect: r ? { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) } : null,
            highlightSlow: m && m.beat ? m.beat.highlightSlow : null
          };
        }""")
        report["views"].append(st)
        if i == 0:
            page.screenshot(path=os.path.join(SHOT_DIR, "01_drive_view0_enhanced_on.png"))
        page.keyboard.press("KeyV")
        page.wait_for_timeout(350)

    # 2. [H] 强化反馈开 vs 关对照
    on_state = page.evaluate("""() => {
      const m = window.__q18UI && window.__q18UI.snapshot();
      return { enhanced: window.M2.q14Visual.isEnhancedFeedback(), beat: m && m.beat };
    }""")
    page.keyboard.press("KeyH")
    page.wait_for_timeout(350)
    off_state = page.evaluate("""() => {
      const m = window.__q18UI && window.__q18UI.snapshot();
      const kb = document.getElementById('q18KeyBar');
      return { enhanced: window.M2.q14Visual.isEnhancedFeedback(), beat: m && m.beat, keyBarText: kb ? kb.textContent.trim() : '' };
    }""")
    page.screenshot(path=os.path.join(SHOT_DIR, "02_enhanced_feedback_off.png"))
    page.keyboard.press("KeyH")
    page.wait_for_timeout(250)
    report["enhanced_compare"] = {"on": on_state, "off": off_state}

    # 3. 核心全按键零沉默实测（V / H / Z / X / C / 1 / 2 / 3 / 0 / E / J / Space / A / D）
    test_keys = ["KeyV", "KeyH", "KeyH", "ArrowUp", "ArrowDown", "Digit1", "Digit2", "Digit3", "Digit0", "KeyE", "KeyJ", "Space", "KeyA", "KeyD"]
    for code in test_keys:
        before_len = page.evaluate("() => (window.__q18UI.observable().keyFeedbackLog || []).length")
        page.keyboard.press(code)
        page.wait_for_timeout(180)
        after = page.evaluate("""(prev) => {
          const obs = window.__q18UI.observable();
          const log = obs.keyFeedbackLog || [];
          const kb = document.getElementById('q18KeyBar');
          const m = obs.model || {};
          return {
            added: log.length - prev,
            last: log.length ? log[log.length - 1] : null,
            keyBarText: kb && !kb.hidden ? kb.textContent.trim() : '',
            pitReq: m.resources && m.resources.pitReq,
            inPit: m.resources && m.resources.inPit
          };
        }""", before_len)
        report["keys"].append({"code": code, **after})

    # 确认按 1 后预约常驻条出现且显示真实圈次，再按 0 取消后消失
    page.keyboard.press("Digit1")
    page.wait_for_timeout(250)
    pit_req_state = page.evaluate("""() => {
      const bar = document.getElementById('q18PitBar');
      return { hidden: bar ? bar.hidden : true, kind: bar && bar.dataset.kind, text: bar ? bar.textContent.trim() : '' };
    }""")
    page.screenshot(path=os.path.join(SHOT_DIR, "03_pit_bar_and_rear_hud.png"))
    page.keyboard.press("Digit0")
    page.wait_for_timeout(250)
    pit_cancel_state = page.evaluate("""() => {
      const bar = document.getElementById('q18PitBar');
      return { hidden: bar ? bar.hidden : true, kind: bar && bar.dataset.kind, text: bar ? bar.textContent.trim() : '' };
    }""")
    report["pit_ui"] = {"booked": pit_req_state, "cancelled": pit_cancel_state}

    browser.close()

print(json.dumps(report, ensure_ascii=False, indent=2))
