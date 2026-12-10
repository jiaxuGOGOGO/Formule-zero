/* Q18 two-mode adapter. Native steering/physics remain in their existing modules. */
(function(root) {
  'use strict';
  const M2 = root.M2, BIT = { KeyW: 1, KeyS: 2, KeyA: 4, KeyD: 8, KeyE: 16 };
  function enabled(r) { return !!(r.spec.q18_r12 && r.q18f && r.q18f['q18.2.modes']); }
  function state(r) {
    if (!r.q18Mode) r.q18Mode = { pilot: r.spec.q18_pilot === 'driver' ? 'driver' : 'player', requested: null,
      shift: false, takeover: false, entered: -1, lowSince: null, safeSince: null, blendStart: -1, blendTicks: 0, from: null,
      pace: 1, burstLap: -1, burstCount: 0, burstReady: 0, source: 'player', last: null, held: {}, changes: [], blocked: null };
    return r.q18Mode;
  }
  function change(r, s, pilot, takeover, ticks, why) {
    s.from = s.last ? Object.assign({}, s.last) : null; s.blendStart = r.k; s.blendTicks = ticks;
    s.pilot = pilot; s.takeover = takeover; s.entered = r.k; s.lowSince = null;
    const e = { k: r.k, pilot, takeover, why }; s.changes.push(e); r._ev('mode_change', e);
    // q18-tel/2: write auto mode_change into the input stream so replay can reproduce it
    if (r.recording && r.log) r.log.inputs.push({ kind: 'mode_change', auto: true, pilot, takeover, why, tick: r.k, t_eff: r.t, decision: 'accepted', reason: 'auto_mode_change', phase_before: r.phase, phase_after: r.phase, H_after: Object.keys(r.Hs || {}).sort(), veh_after: (function(){ var P = r.player(); return [P.x, P.y, P.th, P.delta, P.v]; })(), seq: r.log.inputs.length });
  }
  function request(r, pilot) { const s = state(r); s.requested = pilot; return ['accepted', 'mode_change']; }
  function key(r, inp) {
    if (!enabled(r)) return null;
    const s = state(r), code = inp.code, down = inp.type === 'keydown';
    if (!['KeyW','KeyS','KeyA','KeyD','KeyE','ShiftLeft','ArrowUp','ArrowDown','KeyC','KeyQ'].includes(code)) return null;
    if (r.phase === 'PAUSED') return ['discarded', 'paused'];
    if (inp.repeat) return ['discarded', 'repeat'];
    if (code === 'KeyQ') return ['discarded', 'four_channels_only'];
    s.held[code] = down;
    if (BIT[code]) { if (down) r.r11.held |= BIT[code]; else r.r11.held &= ~BIT[code]; }
    if (code === 'ShiftLeft') s.shift = down;
    if (!down) return ['accepted','q18_mode_keyup'];
    if (code === 'KeyC') return request(r, s.pilot === 'driver' ? 'player' : 'driver');
    if (s.pilot === 'driver' && (code === 'ArrowUp' || code === 'ArrowDown')) {
      s.pace = (s.pace + (code === 'ArrowUp' ? 1 : 2)) % 3;
      M2.q18R11.setPace(r, s.pace + 1); r._ev('q18_pace', { k: r.k, pace: s.pace });
    }
    if (code === 'KeyE') {
      if (s.pilot === 'driver') {
        const lap = r.lapOf(r.player()); if (lap !== s.burstLap) { s.burstLap = lap; s.burstCount = 0; }
        if (r.k < s.burstReady || s.burstCount >= 2) { r._ev('q18_burst_denied',{k:r.k,lap}); return ['discarded','burst_cooldown_or_lap_cap']; }
        const before = r.r11.pulseN; M2.q18R12.eTap(r,r.r11);
        if (r.r11.pulseN > before) { s.burstCount++; s.burstReady = r.k + 1440; }
      } else {
        // Player 有意不受 driver 的 2次/圈 + 12s 冷却约束：eTap 自带电量门
        // （eMinFrac=15% 地板、每次耗 ~35–40%、满电至多 3 连），这是设计不对称，不是待修的 bug。
        if (r.r11 && r.r11.r12) M2.q18R12.eTap(r, r.r11);
      }
    }
    return ['accepted','q18_mode_key'];
  }
  function control(r,c,a) {
    const s = state(r), h = s.held;
    if (s.requested === 'driver') { change(r,s,'driver',false,12,'requested');s.requested=null;s.safeSince=null;s.blocked=null; }
    const p = M2.q18R12.playerCtl(r,c,a,true);
    const steer = (p.r || 0) * (p.sa ? p.sa.cap / c.P.delta_max_rad : 1);
    const player = { throttle:p.pedal==='throttle'?(p.tv==null?1:p.tv):0, brake:p.pedal==='brake'?(p.bv==null?1:p.bv):0, steer };
    const m = Math.max(h.KeyA || h.KeyD ? 1 : 0, h.KeyW ? 1 : 0, h.KeyS ? 1 : 0);
    if (s.pilot === 'driver') {
      const intent = m;
      if (s.shift && (!s.takeover || !s.forced)) { change(r,s,'driver',true,12,'shift'); s.forced=true; }
      else if (s.forced && !s.shift) { change(r,s,'driver',false,24,'shift_release'); s.forced=false; s.returnUntil=r.k+24; }
      else if (!s.forced && !s.takeover && r.k >= (s.returnUntil || 0) && intent >= .15) change(r,s,'driver',true,12,'input');
      if (s.takeover && !s.forced) {
        if (m < .05) { if (s.lowSince == null) s.lowSince=r.k; } else s.lowSince=null;
        if (s.lowSince != null && r.k-s.lowSince>=24 && r.k-s.entered>=24) change(r,s,'driver',false,12,'input_release');
      }
    }
    if (s.requested === 'player') {
      const piece=r.T.primAt(r.T.norm(c.s));let gap=Infinity;
      for(const o of r.cars){if(o===c||o.pit)continue;const d=r.T.fwd(c.s,o.s);if(d<r.T.TOTAL/2)gap=Math.min(gap,d-M2.CAR_BODY.length);}
      if (piece && piece.kind==='S' && gap>=4.5) { if(s.safeSince==null)s.safeSince=r.k; } else s.safeSince=null;
      s.blocked='等待直道及前方净空4.5米持续1秒';
      if(s.safeSince!=null&&r.k-s.safeSince>=120&&r.k-s.entered>=24){change(r,s,'player',false,12,'safe_handover');s.requested=null;s.blocked=null;}
    }
    let raw = {r:p.r,pedal:'coast'};
    if (s.pilot==='driver' || s.takeover) raw=M2.ai.decide(c,r,r.k,a);
    s.aiRaw={r:raw.r,pedal:raw.pedal,bv:raw.bv,tv:raw.tv};
    const ai={throttle:raw.pedal==='throttle'?(raw.tv==null?1:raw.tv):0,brake:raw.pedal==='brake'?(raw.bv==null?1:raw.bv):0,steer};
    const out=M2.arbitrate(player,ai,s,r.k);s.last=out;s.source=out.source;
    const ctrl=Object.assign({},p,{r:Math.sign(out.steer),sa:Object.assign({},p.sa,{cap:Math.abs(out.steer)*c.P.delta_max_rad}),pedal:out.brake>0?'brake':out.throttle>0?'throttle':'coast',bv:out.brake,tv:out.throttle,src:out.source==='player'&&p.src==='rescue'?'rescue':out.source});
    if(r.recording){if(!r.log.arbitration)r.log.arbitration=[];r.log.arbitration.push({k:r.k,throttle:out.throttle,brake:out.brake,steer:out.steer,source:out.source});}
    return ctrl;
  }
  function snapshot(r) { return enabled(r) ? JSON.parse(JSON.stringify(state(r))) : null; }
  M2.q18Modes={enabled,state,key,request,control,snapshot};
})(typeof globalThis!=='undefined'?globalThis:this);
