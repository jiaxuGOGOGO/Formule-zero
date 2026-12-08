/* Q12 deterministic physical duels, retaining the q11 event/API contract.
 * All times are absolute Run.t seconds. No rank/distance/speed/energy awards.
 * energyBrain is deliberately unchanged: sim owns the native E-key override.
 */
(function(root) {
  'use strict';
  const M2 = root.M2, clamp = (x,a,b) => Math.max(a,Math.min(b,x));
  const RULES = Object.freeze({windowS:3, gapS:1, perfectMin:.3, perfectMax:1.5,
    clearance:.42, goodClearance:.15, maxActionS:16, minStraight:35, deploymentS:24, cruiseV:16.1,
    earlyCooldownS:46, middleCooldownS:34, finalCooldownS:12,
    earlyMax:2, middleMax:3, earlyReserve:.42, middleReserve:.34, finalReserve:.12,
    earlyDeployS:24, middleDeployS:24, finalDeployS:24, slowRatio:.965,
    upsetEnergy:.78, upsetDraft:.55, upsetTail:1.8, upsetGapS:.55, upsetWidthS:.22,
    freshSoftWear:.22, softMaxDeltaS:.32});
  const legal = c => !c.pit && !c.crash && !c.finished && !c.spin;
  const sound = c => !!c && !c.pit && !c.crash && !c.spin;
  const mainLaps = r => r.spec.q18_r11 === true && M2.Q18R11 ? M2.Q18R11.laps : 12;   // Q18 R11: the 8-lap grand prix is the main race
  function eligible(r) { return r.spec.q11_duel === true && r.spec.mode === 'race' && r.laps === mainLaps(r) &&
    !r.spec.event && !r.spec.challenge && r.spec.pilot === 'driver' && !!r.player().agent; }
  const isQ14 = r => (r.spec.q15===true || r.spec.q14===true && r.spec.q13===true && r.cars.length===6) && eligible(r);
  const isR5 = r => !!(r && r.spec && (r.spec.q18_r5 === 'A' || r.spec.q18_r5 === 'B'));
  const isR5A = r => !!(r && r.spec && r.spec.q18_r5 === 'A');
  const isR5B = r => !!(r && r.spec && r.spec.q18_r5 === 'B');
  const isR5GradeNeutral = r => isR5B(r) && r.spec.q18_r5_grade_neutral !== false;
  function stage(r,c) {
    const lap=Math.max(1,r.lapOf(c)||1), final=lap>=9, middle=lap>=5;
    return {lap, phase:final?'final':middle?'middle':'early',
      cooldownS:final?RULES.finalCooldownS:middle?RULES.middleCooldownS:RULES.earlyCooldownS,
      reservePct:final?RULES.finalReserve:middle?RULES.middleReserve:RULES.earlyReserve,
      deployMaxS:final?RULES.finalDeployS:middle?RULES.middleDeployS:RULES.earlyDeployS};
  }
  function init(r) {
    if (!eligible(r)) return;
    // Public qualifying-group grid, installed at construction t=0 only.
    // Native car builds, driver traits, energy and fresh/cold tyre state survive.
    // Staggered 6.8m rows leave genuine launch room; no running pose changes.
    if(r.spec.q15!==true && r.spec.q13===true && r.spec.q13_grid==='counter_qualifying' && r.t===0) {
      const order=['AI-3','P','AI-5','AI-4','AI-7','AI-1'];
      const slots=[[27,1.1],[23.6,-1.1],[3.2,1.1],[-3.6,-1.1],[-10.4,1.1],[-17.2,-1.1]];
      if(order.length===r.cars.length && order.every(id=>r.cars.some(c=>c.id===id))) {
        for(const c of r.cars) {
          const sl=slots[order.indexOf(c.id)],p=r.T.poseAt(r.T.norm(sl[0]));
          c.x=p.x-Math.sin(p.th)*sl[1];c.y=p.y+Math.cos(p.th)*sl[1];c.th=p.th;
          r._updTrack(c);c.stintDist0=c.dist;
        }
        r.gridOrder=order;
        for(let i=0;i<r.cars.length;i++)for(let j=i+1;j<r.cars.length;j++)
          r.order[i+'_'+j]=r.cars[i].dist>=r.cars[j].dist?1:-1;
        r._ev('q13_qualifying_grid',{selection:'counter_qualifying',order,slots,preRace:true,physicalOnly:true});
      }
    }
    r.q11 = {enabled:true,version:2, window:null, last:null, active:null, opened:0, pressed:0, resolved:0,
      abandoned:0, perfect:0, good:0, successes:0, cooldownUntilT:0, seen:{}, lastOrder:{},
      stageOpened:{early:0,middle:0,final:0}, stageCooldownUntilT:{early:0,middle:0,final:0},
      recentLost:null, resources:null, rules:RULES};
    if(isQ14(r)) { r.q14={enabled:true,version:1}; r._ev('q14_init',{version:1,keys:['KeyA','KeyD','KeyJ','ArrowLeft','ArrowRight'],fixedDt:1/120,physicalOnly:true}); }
    r.player().agent.pace = 'save'; r._agentParams(r.player());
    for(const c of r.cars) c.q11Physics=true;
    if(r.spec.q13===true) {
      r.q13Counter={count:0,cooldownUntilT:12,encounter:null,last:null};
      r._ev('q13_counter_init',{maxPerRace:2,cooldownS:r.q14?65:110,frequency:r.q14?null:.42,
        ...(r.q14?{trigger:'Perfect selects strong defender occupied corridor; no seed lottery'}:{}),
        field:r.spec.q13_field||'default',hardTargets:r.cars.filter(x=>x!==r.player()&&traits(x).hardCounter).map(x=>({id:x.id,traits:traits(x)}))});
    }
    if(isQ15(r)) { r.q11.q15={cooldown:{attack:0,counter:0,defend:0},retry:null,highlighted:{},rules:Q15_RULES}; r._ev('q15_duel_init',{rules:Q15_RULES,physicalOnly:true,priority:['defend','counter','attack']}); }
    if(q16Enabled(r)){r.q11.q16={version:1,ready:null,warning:null,slow:null,feedback:null,serial:0,warningRetryT:0,lastReadyKey:null};r._ev('q16_duel_init',{rules:Q16_RULES,physicalOnly:true,openKeys:['KeyJ','Space'],choiceKeys:['KeyA','KeyD','ArrowLeft','ArrowRight']});}
    if(q17Enabled(r)){
      r.q11.q18Zone={state:'none',zone:null,distM:null,availRoutes:0,result:null,untilT:0,attempted:false,lapZones:{},totalZoneEntries:0};
      r.q11.overtakeWins=0;r.q11.defendWins=0;
      r._q18Perf={routeCalcCount:0,routeCalcMaxMs:0,routeCalcSumMs:0,routeCalcLastMs:0,trackSamples:0,trackWithinHalf:0,trackMaxErrM:0,trackSumErrM:0,avoidCount:0};
    }
    if(isR5(r)){
      r.q11.q18r5={variant:r.spec.q18_r5,gradeNeutral:isR5GradeNeutral(r),lock:null,lastDirectT:-99,directCommits:0};
      r._ev('q18_r5_init',{variant:r.spec.q18_r5,gradeNeutral:isR5GradeNeutral(r),physicalOnly:true});
    }
    if(r6Level(r)>0)r6Init(r);
    if(r7Level(r)>0&&M2.q18R7)M2.q18R7.init(r,r7Level(r));
    if(r.spec.q18_r11===true&&M2.q18R11)M2.q18R11.init(r);
    r.q11MotionFor = c => motion(r,c);
    r._ev('q11_init', {rules:RULES,version:2,pilot:'driver',defaultPace:'save',keyConfirm:'KeyJ',keyPass:null,passMode:'timeout'});
  }
  function resources(r,c) {
    const E = c.en ? c.en.E / c.en.cap : (c.P.ers_cap > 0 ? c.ers/c.P.ers_cap : 0);
    // Shared tyreGrip already includes native/Q13 wear AND thermal effects.
    // Weather and damage remain separate; never multiply heatK a second time.
    const tyreGrip=M2.tyreGrip?M2.tyreGrip(c):M2.tyreFactor(c.wear)*(c.heatK!=null?c.heatK:1);
    const grip = clamp(tyreGrip * (c.wx ? c.wx.k : 1) * (1-(c.dmgG||0)),0,1);
    const wind = c.windL3 ? M2.windPhysics.sample(c,c.P) : null;
    const tail = wind ? Math.max(0,wind.tail||0) : 0;
    const tyreId=c.tyre || (c.cfg&&c.cfg.parts.tyre) || 'T0';
    const freshSoft=tyreId==='T1' && c.wear<=RULES.freshSoftWear && grip>.80;
    const softDelta=freshSoft?RULES.softMaxDeltaS*clamp(1-c.wear/RULES.freshSoftWear,0,1)*grip:0;
    const quality = clamp(.52*grip + .34*E + .14*(c.draft||0) + Math.min(.08,tail*.01),0,1);
    return {energyPct:E, energy:c.en ? c.en.E : c.ers, tyreWear:c.wear, grip,tyreId,freshSoft,softDelta,
      draft:c.draft||0, tailwind:tail, headwind:wind ? wind.head||0 : 0, quality,
      creditS:c.en && c.en.credit ? (c.en.credit.on ? c.otOn : c.en.credit.left) : 0};
  }
  function traits(c) {
    const a=c.ai||c.agent||{}, d=a.drv||{}, rt=a.rt;
    const aggr=rt?clamp((rt.atk-40)/59,0,1):(Number.isFinite(d.aggr)?d.aggr:.5);
    const err=rt?clamp(.65-.6*(rt.con-40)/59,0,1):(Number.isFinite(d.err)?d.err:.35);
    const defense=rt&&Number.isFinite(rt.dfn)?clamp((rt.dfn-40)/59,0,1):
      a.lv&&a.lv.defend&&err<=.18?clamp(.78+(.18-err),0,1):0;
    const hardCounter=!!(a.lv&&a.lv.defend)&&defense>=.78&&err<=.18;
    return {who:d.who||c.name||c.id,style:d.style||'',aggr,err,
      defense,hardCounter,defenseSource:rt?'agent.rt.dfn':'native lv.defend + ai.drv.err',
      defenseLabel:hardCounter?'强防守 · 稳定守线':'常规防守',
      pace:Number.isFinite(d.pace)?d.pace:1,tyreCare:rt?1.15-.3*(rt.tyr-40)/59:(d.tyre||1),
      source:rt?'agent.rt':'ai.drv',type:aggr>=.7?'aggressive':aggr<=.4?'patient':'balanced',
      label:aggr>=.7?'激进晚刹':aggr<=.4?'克制守线':'均衡防守'};
  }
  function paceIndex(c) {
    const P=c.P,a=c.ai||c.agent||{},lv=a.lv||{}, tyre=c.tyre||(c.cfg&&c.cfg.parts.tyre)||'T0';
    // Cached native top speed plus installed physical grip/brakes and actual driver
    // utilization. Normalize compound grip so fresh-soft timing is reported separately.
    let baseGrip=P.grip;
    if(M2.tyreParams && c.cfg && c.cfg.parts) {
      const cur=M2.tyreParams(c.cfg.parts,tyre), mid=M2.tyreParams(c.cfg.parts,'T0');
      if(cur.grip>0) baseGrip*=mid.grip/cur.grip;
    }
    const top=Number.isFinite(c.vTop)?c.vTop:(P.v_max||18);
    const grip=Math.max(.1,baseGrip*(lv.grip_use||.88)*(1-(c.dmgG||0)));
    const brake=Math.max(.1,Math.min(P.brake_max||grip,baseGrip)*(lv.brake_use||.85));
    return {index:Math.pow(Math.max(1,top),.55)*Math.pow(grip,.225)*Math.pow(brake,.225),
      topSpeed:top,baseGrip,gripUse:lv.grip_use||.88,brakeUse:lv.brake_use||.85};
  }
  // Pure evaluator used by BOTH native opportunity/open and fixed-condition probes.
  // It is not a win probability. Geometry, traffic and stage limits remain separate.
  function compareWindow(r,c,o,kind,R) {
    const live=resources(r,c); R=Object.assign({},live,R||{});
    // Recompute bonus when callers override wear/compound/grip, unless explicit.
    if(arguments[4] && !Object.prototype.hasOwnProperty.call(arguments[4],'softDelta')) {
      R.freshSoft=R.tyreId==='T1' && R.tyreWear<=RULES.freshSoftWear && R.grip>.80;
      R.softDelta=R.freshSoft?RULES.softMaxDeltaS*clamp(1-R.tyreWear/RULES.freshSoftWear,0,1)*R.grip:0;
    }
    const playerPace=paceIndex(c),targetPace=paceIndex(o),paceRatio=playerPace.index/targetPace.index;
    const tr=traits(o), tier=paceRatio<RULES.slowRatio?'slow':paceRatio>1.035?'fast':'neutral';
    const gap=trackGap(r,c,o),gapS=Math.abs(gap)/Math.max(5,c.v,o.v), attacking=kind!=='defend';
    const quality=clamp(.52*R.grip+.34*R.energyPct+.14*R.draft+Math.min(.08,R.tailwind*.01),0,1);
    const baseWidthS=RULES.perfectMin+(RULES.perfectMax-RULES.perfectMin)*clamp((quality-.25)/.65,0,1);
    const personalityDelta=tr.type==='aggressive'?-.12:tr.type==='patient'?.08:0;
    let widthS=clamp(baseWidthS+R.softDelta+personalityDelta,RULES.perfectMin,RULES.perfectMax+RULES.softMaxDeltaS);
    let gate=true,gateReason='normal_physical_window',upset=false;
    if(attacking && tier==='slow') {
      upset=R.freshSoft && R.energyPct>=RULES.upsetEnergy &&
        (R.draft>=RULES.upsetDraft || R.tailwind>=RULES.upsetTail) &&
        gapS<=RULES.upsetGapS && c.v>=o.v-.15;
      gate=upset;gateReason=upset?'rare_resource_upset':'slower_car_requires_fresh_soft_high_energy_slipstream_or_tailwind';
      widthS=upset?Math.min(RULES.upsetWidthS,.12+R.softDelta*.3):0;
    }
    if(isQ14(r) && attacking && R.energyPct>.18 && R.grip>.65) { gate=true; gateReason='q14_real_gap_paid_line'; widthS=Math.max(.18,widthS); }
    const st=stage(r,c);
    return {gate,gateReason,widthS,baseWidthS,softDelta:R.softDelta,personalityDelta,paceRatio,
      tier,pace:tr.pace,traits:tr,playerTraits:traits(c),playerPace,targetPace,upset,
      freshSoft:R.freshSoft,tyreId:R.tyreId,quality,gapS,phase:st.phase,lap:st.lap,
      cooldownS:st.cooldownS,reservePct:st.reservePct,deployMaxS:st.deployMaxS};
  }
  function upcoming(r,c) {
    let best=null;
    for(const p of r.T.prims) {
      if(p.kind==='A' || p.length<RULES.minStraight) continue;
      const d=r.T.fwd(c.s,p.s0), eta=d/Math.max(4,c.v);
      if(eta<=RULES.windowS+.12 && (!best || eta<best.eta)) best={p,eta,d};
    }
    return best;
  }
  function trackGap(r,a,b) {
    const d=b.dist-a.dist, geometric=r.T.fwd(a.s,b.s);
    const g=geometric>r.T.TOTAL/2 ? geometric-r.T.TOTAL : geometric;
    return Math.abs(d-g)<r.T.TOTAL*.35 ? g : Infinity;
  }
  function corridorFree(r,c,lat,clear,reserved=null) {
    const width=M2.CAR_BODY.width+clear,horizon=.65;
    for(const x of r.cars) {
      if(x===c || !legal(x)) continue;
      const g=trackGap(r,c,x); if(!Number.isFinite(g)) continue;
      const near=Math.abs(g)<M2.CAR_BODY.length+1+Math.abs(c.v-x.v)*horizon;
      const future=x.lat+(x.latV||0)*horizon;
      const sweep=near && (x.lat-c.lat)*(x.lat-lat)<=0;
      if(sweep || (near && Math.min(Math.abs(lat-x.lat),Math.abs(lat-future))<width)) return false;
      if(Math.abs(g)<Math.max(5,c.v*.8) && Math.abs(lat-x.lat)<width) return false;
      if(reserved && reserved.car===x && Math.abs(g)<Math.max(8,c.v) &&
        (Math.abs(lat-reserved.lat)<width || (near && (reserved.lat-c.lat)*(reserved.lat-lat)<=0))) return false;
    }
    return true;
  }
  function lane(r,c,o,clear,scan=false) {
    const edge=r.T.HW-M2.CAR_BODY.width/2-.28, width=M2.CAR_BODY.width+clear;
    const choices=[clamp(c.lat,-edge,edge),clamp(o.lat-width,-edge,edge),clamp(o.lat+width,-edge,edge)];
    if(scan) for(const dir of [-1,1]) for(let off=width+.20;off<2*edge;off+=.20) choices.push(clamp(o.lat+dir*off,-edge,edge));
    let best=null;
    for(const lat of choices) {
      if(Math.abs(lat-o.lat)<width-.015 || !corridorFree(r,c,lat,clear)) continue;
      let room=edge-Math.abs(lat);
      for(const x of r.cars) if(x!==c && legal(x) && Math.abs(trackGap(r,c,x))<Math.max(7,c.v)) room=Math.min(room,Math.abs(lat-x.lat)-width);
      const score=room-.20*Math.abs(lat-c.lat);
      if(!best || score>best.score) best={lat,score};
    }
    return best;
  }
  function perfectLane(r,c,o,clear) {
    const normal=lane(r,c,o,clear,true);
    const corner=r.T.prims.filter(p=>p.kind==='A').map(p=>({p,d:r.T.fwd(c.s,p.s0)})).sort((x,y)=>x.d-y.d)[0];
    if(!corner || corner.d>90 || trackGap(r,c,o)<M2.CAR_BODY.length+2) return normal;
    const edge=r.T.HW-M2.CAR_BODY.width/2-.45;
    const inside=o.lat+corner.p.sg*(M2.CAR_BODY.width+clear+.12);
    // The ideal inside is only a preference; never clamp it onto an occupied
    // target line or waive the real sweep/traffic test to make Perfect win.
    return Math.abs(inside)<=edge && corridorFree(r,c,inside,clear)?{lat:inside,score:0}:normal;
  }
  function opportunity(r,c,z) {
    const R=resources(r,c); let pick=null;
    for(const o of r.cars) {
      if(o===c || !legal(o) || o.v<4) continue;
      const g=trackGap(r,c,o), dt=Math.abs(g)/Math.max(5,c.v,o.v);
      if(!Number.isFinite(g) || dt>RULES.gapS || Math.abs(g)<.15) continue;
      const ahead=g>0,closing=ahead?c.v-o.v:o.v-c.v;
      const kind=ahead?(r.q11.recentLost && r.q11.recentLost.targetId===o.id && r.t-r.q11.recentLost.t<70?'counter':'attack'):'defend';
      const comparison=compareWindow(r,c,o,kind,R); if(!comparison.gate) continue;
      // Optimistic reach gate only. Actual thrust, traffic, braking and accounting
      // decide the result; earned credit is never converted to fictitious metres.
      const duration=Math.min(7,z.p.length/Math.max(5,c.v));
      const extra=R.energyPct>comparison.reservePct && !(c.en&&c.en.lock)?Math.min(2.2,36*(c.en?c.en.depK:1)/Math.max(6,c.v)):0;
      const boostS=Math.min(duration,comparison.deployMaxS);
      const reach=closing*duration+extra*boostS*(duration-.5*boostS);
      if(ahead && reach<Math.max(M2.CAR_BODY.length,g)*.55) continue;
      if(!ahead && closing<-.1 && !(o.otOn>0)) continue;
      if(!lane(r,c,o,RULES.clearance,true)) continue;
      if(!pick || (ahead && pick.gap<0) || (ahead===(pick.gap>0) && dt<pick.gapS)) pick={target:o,kind,gap:g,gapS:dt,closing,resources:R,comparison};
    }
    return pick;
  }
  function open(r,z,pick,meta) {
    const q=r.q11,c=r.player(),R=pick.resources,C=pick.comparison,width=C.widthS;
    const openT=r.t,closeT=openT+RULES.windowS,center=closeT-.85,reasons=[];
    reasons.push('真实车距 '+pick.gapS.toFixed(2)+' 秒，'+(pick.kind==='defend'?'后车正在接近':'前车可追近'));
    reasons.push(C.traits.who+' · '+C.traits.label+'（侵略 '+C.traits.aggr.toFixed(2)+' / 稳定失误 '+C.traits.err.toFixed(2)+'）');
    reasons.push('真实性能比 '+C.paceRatio.toFixed(3)+' · '+(C.tier==='slow'?'慢车打快车，仅资源逆袭窄窗':C.tier==='fast'?'性能占优，正常机会':'性能接近，正常机会'));
    reasons.push(R.energyPct>.55?'电量充足，可部署加速':R.energyPct>.2?'电量一般，保留分段储备':'电量偏低，完美带收窄');
    reasons.push(R.grip>.82?'轮胎抓地稳定':'轮胎／路面抓地下降');
    reasons.push(C.softDelta>0?'新软胎完美带加成 +'+C.softDelta.toFixed(2)+' 秒':'非新软胎：胎加成 +0.00 秒');
    reasons.push((C.phase==='final'?'最后4圈独立短冷却':'前8圈分段克制')+' · 储备 '+Math.round(C.reservePct*100)+'%');
    if(R.draft>.2) reasons.push('正在利用真实尾流');
    if(R.headwind>0) reasons.push('逆风段，尾流遮蔽更重要');
    if(R.tailwind>0) reasons.push('顺风可延续直道速度');
    const id=++q.opened;
    q.window=Object.assign({id,kind:pick.kind,targetId:pick.target.id,openT,closeT,
      perfectLo:clamp(center-width/2,openT,closeT),perfectHi:clamp(center+width/2,openT,closeT),
      reasons,zoneId:z.p.id,zoneS:z.p.s0,zoneEndS:z.p.s1,etaS:z.eta,gapS:pick.gapS,
      gapSec:pick.gapS,gapM:pick.gap,resources:R,perfectWidthS:width},C,meta||{});
    if(r.q14) {
      q.window.q14=q14Plan(r,c,pick.target,pick.kind);
      q.window.perfectLo=openT+.18; q.window.perfectHi=openT+.18+clamp(width*.15,.18,.27);
      q.window.perfectWidthS=q.window.perfectHi-q.window.perfectLo;
    }
    if(isQ15(r)) {
      q.window.q14=q15Base(r,c,pick.target,pick.kind,z);
      q.window.longitudinalGapSec=Math.abs(pick.gap)/Math.max(5,c.v,pick.target.v);
      q.window.q15=pick.q15;q.window.advantage=pick.advantage;q.window.actualDistanceM=pick.actualDistanceM;
      const P=q.window.q15,free=['inner','outer'].filter(side=>P.routes[side].safe);
      q.window.q14.innerLat=P.routes.inner.lat;q.window.q14.outerLat=P.routes.outer.lat;q.window.q14.opponentLat=pick.target.lat;
      if(pick.kind!=='defend'&&free.length)q.window.q14.recommended=free.includes(q.window.q14.recommended)?q.window.q14.recommended:free[0];
      q.q15.cooldown[pick.kind]=r.t+(pick.kind==='defend'?Q15_RULES.defendCooldownS:pick.kind==='counter'?Q15_RULES.counterCooldownS:Q15_RULES.attackCooldownS);
      q.window.closeT=r.t+.85;
      if(q16Enabled(r)){const duration=q.window.durationS;const width=.168,center=r.t+duration*.55;q.window.closeT=r.t+duration;q.window.perfectLo=center-width/2;q.window.perfectHi=center+width/2;q.window.perfectWidthS=width;}
    }
    if(!isQ15(r) && !(meta&&meta.secondChance)) {
      q.seen[C.lap+':'+z.p.id]=true;
      q.stageOpened[C.phase]++;q.stageCooldownUntilT[C.phase]=r.t+C.cooldownS;
    }
    q.cooldownUntilT=q.stageCooldownUntilT[C.phase];
    r._ev('q11_open',Object.assign({grade:null,success:false,contact:false,sc:false,safetyCar:false},q.window));
  }
  function event(r,w,extra) {
    return Object.assign({id:w.id,kind:w.kind,targetId:w.targetId,car:r.player().id,
      counterId:w.counterId||null,parentWindowId:w.parentWindowId||null,secondChance:!!w.secondChance,
      tier:w.tier,pace:w.pace,paceRatio:w.paceRatio,traits:w.traits,softDelta:w.softDelta,phase:w.phase,
      ...(w.q16?{q16:true,sourceKey:w.commitSourceKey||w.sourceKey||null}:{}),
      grade:null,success:false,contact:false,sc:!!r.sc,safetyCar:!!r.sc,longitudinalChange:false,held:false},extra||{});
  }
  function abandon(r,why) {
    const q=r.q11,w=q.window; if(!w) return;
    q.abandoned++;q.resolved++;q.window=null;
    if(q16Enabled(r)){q.q16.slow=null;r._ev('q16_cancel',{windowId:w.id,kind:w.kind,sourceKey:w.sourceKey||null,reason:why,simT:r.t});if(why==='timeout'&&!isR5B(r))q16Reject(r,null,'expired_no_input');}
    const names={timeout:'未按 J，主动放弃且未耗用决斗资源',no_safe_side:'双方／集团没有安全变道空间',target_out_of_range:'目标已离开真实车距范围',phase_changed_before_press:'按 J 前真实前后关系已改变',interrupted:'安全车、接管或车辆状态中断',run_end:'比赛结束，未提交机会'};
    const r5Abandon=isR5B(r)?{
      r5Outcome:why==='timeout'?'no_input_ended':'target_lost',
      r5Title:why==='timeout'?'未出手 · 保持原线':why==='target_out_of_range'?'目标离开 · 机会取消':why==='phase_changed_before_press'?'前后变化 · 机会取消':why==='no_safe_side'?'无安全空道 · 保持原线':'交锋中止',
      r5Reason:why==='timeout'?'本次未按切线键，自然延续原走线（无额外惩罚）':(names[why]||('机会取消：'+why))
    }:{};
    // Q18 R6 P1: not pressing in a defense window is the third option ("let him"). Say so now, and follow the rival
    // to report what actually happened (r6Step -> q18r6_yield_result). Never worded as a held or a lost defense.
    if(r6Level(r)>=2&&w.kind==='defend'&&why==='timeout'){
      const side=w.r6Commit&&w.r6Commit.trackSide||null;
      r5Abandon.r5Outcome='no_input_ended';r5Abandon.r5Title='未防守 · 让线';
      r5Abandon.r5Reason='没有按键：保持原线，把'+(side==='left'?'左侧':side==='right'?'右侧':'旁侧')+'让给 '+w.targetId+'（接下来看他是否过去）';
      q.r6.yieldWatch={windowId:w.id,targetId:w.targetId,trackSide:side,startT:r.t,untilT:r.t+R6_RULES.yieldWatchS,forcedBrakeS:0,forcedLiftS:0};
    }
    const row=event(r,w,Object.assign({grade:'Pass',abandoned:true,reason:why,causeText:isR5B(r)?r5Abandon.r5Reason:(names[why]||('机会取消：'+why)),
      outcome:'pass',untilT:r.t+2.5,consumedEnergy:0,consumedCreditS:0},r5Abandon));
    q.last=row;r._ev('q11_abandon',row);r._ev('q11_resolve',row);
    if(w.secondChance&&r.q13Counter&&r.q13Counter.encounter) {
      counterEvent(r,r.q13Counter.encounter,'resolve',why,row);r.q13Counter.encounter=null;
    }
  }
  function defensiveLane(r,c,a) {
    const next=r.T.prims.filter(x=>x.kind==='A').map(p=>({p,d:r.T.fwd(c.s,p.s0)})).sort((x,y)=>x.d-y.d)[0];
    const edge=r.T.HW-M2.CAR_BODY.width/2-.35;
    const proposed=next && next.d<90?clamp((next.p.sg||1)*edge*.55,-edge,edge):c.lat;
    const p=r.player();
    return Math.abs(proposed-a.lat)>=M2.CAR_BODY.width+a.clearance &&
      corridorFree(r,c,proposed,a.clearance,{car:p,lat:a.lat})?proposed:c.lat;
  }
  function applyField(spec) {
    // Public opt-in six-car qualifying group. All cars retain native capability.
    // 'counter_pair' is the explicit actual-physics two-car fallback, not legacy tyres.
    // Seed is a disclosed scenario preset, never consulted by a special gate.
    // The route fields below are exactly native q12Strategy.apply(...,'SH').
    if(spec.q13===true && spec.q13_field==='counter') return Object.assign({},spec,
      {driver:'D1',seed:31,parts:{power:'P2',brake:'B1',tyre:'T1'},
        q12_route:'SH',soft5_q10:true,tyre_age14:true,pit_guard15:true,tyre13:true,
        q11_duel:true,rules_style:'energy',wind_physics:true,
        ai_ids:['AI-3','AI-5','AI-4','AI-7','AI-1'],start_pos:'last',q13_grid:'counter_qualifying'});
    if(spec.q13===true && spec.q13_field==='counter_pair') return Object.assign({},spec,
      {ai_ids:['AI-3'],start_pos:spec.start_pos||'last'});
    return spec.q13===true && spec.q13_field==='rivals' ? Object.assign({},spec,
      {ai_ids:['AI-1','AI-7','AI-5','AI-4','AI-3']}) : spec;
  }
  function counterEvent(r,e,phase,reason,extra) {
    const c=r.player(),o=r.cars.find(x=>x.id===e.targetId),g=o?trackGap(r,c,o):Infinity;
    const texts={early_close:'强防守对手提前一次合法关门，另侧仍有真实空间',
      full_separation_cross:'车身已完全分开，对手可沿真实交叉线出弯回击',
      second_chance:'弯后真实车距仍可争夺：按 J 再次出手',
      no_safe_side:'弯后没有安全的空侧线，无法再次反击',
      target_out_of_range:'弯后目标已离开真实争位距离，未发放反击窗口',
      resources_low:'弯后电量或轮胎状态不足，无法安全反击',
      unstable_state:'弯后车辆仍有明显滑移或路外状态，无法安全反击',
      interrupted:'安全车、车辆或驾驶状态改变，反击中止',
      no_corner_exit:'本次争位未形成可验证的弯道出口，未发放反击窗口'};
    const row=Object.assign({counterId:e.counterId,parentWindowId:e.parentWindowId,
      targetId:e.targetId,car:c.id,phase,reason,causeText:texts[reason]||reason,t:r.t,
      grade:'Perfect',success:false,gapM:Number.isFinite(g)?g:null,
      gapSec:Number.isFinite(g)?Math.abs(g)/Math.max(5,c.v,o.v):null,
      traits:o?traits(o):null,resources:resources(r,c),targetResources:o?resources(r,o):null,
      oneMove:true,legal:true,physicalOnly:true},extra||{});
    row.stagePhase=extra&&extra.phase||null;row.phase=phase;
    r.q13Counter.last=row;r._ev('q13_counter',row);return row;
  }
  function stableCounter(c) {
    return legal(c)&&!c.out&&c.errK==null&&Math.abs(c.beta||0)<.12&&(c.slip||0)<.35;
  }
  function prepareCounter(r,w,a,c,o) {
    if(r.q14) { q14Counter(r,w,a,c,o); return; }
    const Q=r.q13Counter;
    if(!Q || w.secondChance || a.grade!=='Perfect' || a.kind==='defend' || Q.encounter ||
      Q.count>=2 || r.t<Q.cooldownUntilT || !traits(o).hardCounter || r.calm() ||
      !stableCounter(c)||!stableCounter(o)||a.startGap<M2.CAR_BODY.length+3) return;
    const R=resources(r,c),O=resources(r,o);
    if(R.energyPct<.55||O.energyPct<.45||R.grip<.82||O.grip<.82||c.en&&c.en.lock||o.en&&o.en.lock) return;
    // Commit at a substantial braking corner, not a <12m transition in a
    // chicane. The defender still traverses all intervening geometry normally;
    // the reserved one-move line is held by native steering, never a pose snap.
    const corner=r.T.prims.filter(p=>p.kind==='A'&&p.length>=12).map(p=>({p,d:r.T.fwd(o.s,p.s0)})).sort((x,y)=>x.d-y.d)[0];
    if(!corner || corner.d<Math.max(12,o.v*.9) || corner.d>200) return;
    const edge=r.T.HW-M2.CAR_BODY.width/2-.35;
    const door=clamp(corner.p.sg*edge*.55,-edge,edge);
    const shift=Math.abs(door-o.lat),time=shift/Math.max(.5,(o.ai||o.agent).ctl.lane_rate||2)+.6;
    const catchT=(a.startGap-M2.CAR_BODY.length-2)/Math.max(.5,c.v-o.v);
    if(shift<.25 || catchT<time+.5 || corner.d/Math.max(5,o.v)<time+.8 ||
      !corridorFree(r,o,door,a.clearance,{car:c,lat:c.lat})) return;
    const alternate=lane(r,c,Object.assign({},o,{lat:door}),a.clearance,true);
    if(!alternate || Math.abs(alternate.lat-door)<M2.CAR_BODY.width+a.clearance ||
      !corridorFree(r,c,alternate.lat,a.clearance,{car:o,lat:door})) return;
    const hash=s=>String(s).split('').reduce((h,ch)=>Math.imul(h,31)+ch.charCodeAt(0)|0,7);
    const u=M2.fairU(r.spec.seed||1,1301,hash(c.id),hash(o.id),w.id,r.lapOf(c));
    if(u>=.42) return;
    const e={counterId:++Q.count,parentWindowId:w.id,targetId:o.id,cornerId:corner.p.id,
      startedT:r.t,doorLat:door,playerLat:alternate.lat,seenCorner:false,exitT:null,followup:false};
    Q.encounter=e;Q.cooldownUntilT=r.t+110;
    a.lat=alternate.lat;a.targetLane=door;a.defendedOnce=true;a.defenseMoved=true;
    a.counterId=e.counterId;a.parentWindowId=w.id;
    r._ev('q11_defense',event(r,a,{grade:'Perfect',lat:door,legal:true,oneMove:true,early:true,
      moved:true,counterId:e.counterId,reservedPlayerLat:a.lat}));
    counterEvent(r,e,'close','early_close',{targetLat:door,playerLat:a.lat,cornerId:e.cornerId});
  }
  function counterStep(r) {
    const Q=r.q13Counter,e=Q&&Q.encounter;if(!e||e.followup) return;
    const c=r.player(),o=r.cars.find(x=>x.id===e.targetId);
    const stop=reason=>{counterEvent(r,e,'unavailable',reason);Q.encounter=null;};
    if(r.sc||r.pilot!=='driver'||!legal(c)||!o||!legal(o)) {stop('interrupted');return;}
    const p=r.T.primAt(r.T.norm(c.s));
    if(p.id===e.cornerId)e.seenCorner=true;
    if(e.seenCorner&&p.id!==e.cornerId&&e.exitT==null)e.exitT=r.t;
    if(e.exitT==null) {if(r.t-e.startedT>38)stop('no_corner_exit');return;}
    if(r.t<e.exitT+3) return;
    const g=trackGap(r,c,o),gapS=Math.abs(g)/Math.max(5,c.v,o.v),R=resources(r,c);
    let reason=!Number.isFinite(g)||gapS>1.15?'target_out_of_range':
      !stableCounter(c)||!stableCounter(o)?'unstable_state':
      R.energyPct<.25||R.grip<.78||c.en&&c.en.lock?'resources_low':
      Math.abs(g)<.3||!lane(r,c,o,RULES.clearance,true)?'no_safe_side':null;
    if(reason) {if(r.t>=e.exitT+5)stop(reason);return;}
    // First outcome is evaluated from actual geometry before the second order.
    if(r.q11.active) resolve(r,'physical_outcome');
    if(r.q11.window) return;
    const z={p,eta:0},kind=g>0?'counter':'defend',C=compareWindow(r,c,o,kind,R);
    if(!C.gate) {if(r.t>=e.exitT+5)stop('target_out_of_range');return;}
    open(r,z,{target:o,kind,gap:g,gapS,resources:R,comparison:C},
      {counterId:e.counterId,parentWindowId:e.parentWindowId,secondChance:true});
    r.q11.window.reasons.unshift('强敌弯后反击：真实出口后 '+(r.t-e.exitT).toFixed(1)+' 秒；普通冷却不吞此窗');
    e.followup=true;
    counterEvent(r,e,'window','second_chance',{windowId:r.q11.window.id,openT:r.q11.window.openT,
      closeT:r.q11.window.closeT,perfectLo:r.q11.window.perfectLo,perfectHi:r.q11.window.perfectHi});
  }
  function press(r,choice) {
    const q=r.q11,w=q.window,c=r.player();
    if(q16Enabled(r)&&(!w||!w.q16||!['inner','outer','middle'].includes(choice)||!w.commitSourceKey))return ['discarded','q16_native_choice_required'];
    if(q16Enabled(r)){
      const gate=w.q18r5Direct?{ok:true,reason:null}:q18R4CanSubmitInternal(r,choice,w.commitSourceKey);
      if(!gate.ok){
        if(gate.reason==='expired_no_input')abandon(r,'timeout');
        else if(gate.reason==='outside_zone_commit')abandon(r,'left_zone');
        else if(gate.reason==='target_invalid'||gate.reason==='phase_changed_before_press')abandon(r,gate.reason==='phase_changed_before_press'?'phase_changed_before_press':'target_out_of_range');
        return ['discarded','q18_'+gate.reason];
      }
    }
    if(!w || r.t<w.openT || r.t>w.closeT) return ['discarded','q11_no_window'];
    const o=r.cars.find(x=>x.id===w.targetId);
    if(r.phase!=='RUNNING' || r.pilot!=='driver' || r.sc || !legal(c) || !o || !legal(o)) return ['discarded','q11_not_legal'];
    const q15Z=isQ15(r)?q15Zone(r,c):null;
    if(isQ15(r)&&!(w.q17?q17CommitValid(r,w,c,o):q16Enabled(r)&&w.kind==='defend'?q16DefenseValid(r,c,o,q15Qualify(r,c,o,w.kind,q15Z),q15Z):q15Qualify(r,c,o,w.kind,q15Z).valid)){abandon(r,'target_out_of_range');return ['discarded','q15_real_qualification_failed'];}
    const actualGap=trackGap(r,c,o);
    const rawGrade=r.t>=w.perfectLo && r.t<=w.perfectHi?'Perfect':'Good';
    const gradeNeutral=isR5GradeNeutral(r);
    const grade=gradeNeutral?'Standard':rawGrade;
    const maxGapS=w.q17?1.65:1.15;
    if(!Number.isFinite(actualGap) || Math.abs(actualGap)/Math.max(5,c.v,o.v)>maxGapS) {abandon(r,'target_out_of_range');return ['discarded','q11_target_out_of_range'];}
    if((w.kind==='defend') !== (actualGap<0)) {abandon(r,'phase_changed_before_press');return ['discarded','q11_phase_changed'];}
    const clearance=gradeNeutral?0.30:(grade==='Perfect'?RULES.clearance:RULES.goodClearance);
    const selected=w.q14?(choice==='inner'||choice==='outer'||choice==='middle'?choice:w.q14.recommended):null;
    const hitOpen=w.q14?selected===w.q14.recommended:null;
    const side=w.q14?{lat:selected==='middle'?(w.q15?.routes?.middle?.lat??0):selected==='inner'?w.q14.innerLat:w.q14.outerLat}:r.spec.q13===true&&grade==='Perfect'&&w.kind!=='defend'?
      perfectLane(r,c,o,clearance):lane(r,c,o,clearance) || lane(r,c,o,clearance,true);
    if(!side) {abandon(r,'no_safe_side');return ['discarded','q11_no_safe_side'];}
    const E=c.en?c.en.E:c.ers,st=stage(r,c),cap=c.en?c.en.cap:c.P.ers_cap;
    const power=36*(c.en?c.en.depK:1);
    const deployS=cap>0 && power>0 && E>st.reservePct*cap ? (gradeNeutral?18:(grade==='Perfect'?st.deployMaxS:14)) : 0; // Real debits only when throttle deploys. Turning/braking must not spend a nominal full-power time budget.
    q.pressed++;if(!gradeNeutral)q[grade==='Perfect'?'perfect':'good']++;q.deployUntilT=r.t+deployS;
    q.deployReservePct=st.reservePct;
    q.active=Object.assign(event(r,w),{grade,lat:side.lat,pressT:r.t,
      ...(isR5B(r)?{rawGrade,gradeNeutral,q18r5Direct:!!w.q18r5Direct,q18r5TrackSide:w.q18r5TrackSide||null,q18r5Label:w.q18r5Label||null,startPlayerLat:c.lat,startTargetLat:o.lat}:{}),
      startGap:actualGap,startPlayerDist:c.dist,startTargetDist:o.dist,
      endT:r.t+(r.spec.q13===true&&grade==='Perfect'?26:RULES.maxActionS),
      zoneId:w.zoneId,zoneEndS:w.zoneEndS,energyBefore:E,
      creditBefore:c.en&&c.en.credit?(c.en.credit.on?c.otOn:c.en.credit.left):0,
      nativeOvertakeStart:(r.overtakes||[]).length,brakeStrategies:[],
      contact:false,contactTier:null,sc:false,defendedOnce:false,targetLane:o.lat,
      clearance,crossed:false,heldSinceT:null,deployS,reservePct:st.reservePct});
    const a=q.active;
    if(w.q14) {
      a.q14=Object.assign({},w.q14,{choice:selected,hitOpen}); a.choice=selected; a.hitOpen=hitOpen;
      a.targetLane=w.q14.opponentLat; a.defendedOnce=w.kind!=='defend';
      a.q14Force=null;
      r._ev('q14_choice',event(r,w,{windowId:w.id,grade,choice:selected,recommended:w.q14.recommended,opponentLine:w.q14.opponentLine,hitOpen,q14:true,pressT:r.t}));
      r._ev('q14_line',event(r,w,{windowId:w.id,grade,choice:selected,lat:a.lat,targetLat:a.targetLane,cornerS:w.q14.cornerS,physicalOnly:true}));
    }
    if(w.secondChance) Object.assign(a,{counterId:w.counterId,parentWindowId:w.parentWindowId,secondChance:true});
    if(isQ15(r))q15Commit(r,w,a,c,o,q15Z);else prepareCounter(r,w,a,c,o);
    if(w.secondChance&&r.q13Counter.encounter) {
      a.targetLane=r.q13Counter.encounter.doorLat;a.defendedOnce=true;
    }
    // Reserve BOTH destinations at commitment, before either native AI decides.
    // Even Perfect is not permission for a target's autonomous blocker to rejoin
    // the attacker's destination. AI still applies its own emergency protection.
    if(!w.q14 && grade==='Good' && w.kind!=='defend' && actualGap>M2.CAR_BODY.length+1) {
      a.targetLane=defensiveLane(r,o,a);a.defendedOnce=true;
      a.defenseMoved=Math.abs(a.targetLane-o.lat)>.05;
      r._ev('q11_defense',event(r,a,{grade,lat:a.targetLane,legal:true,oneMove:true,early:true,
        moved:a.defenseMoved,reservedPlayerLat:a.lat,traits:a.traits}));
    }
    q.window=null;r._agentParams(c);
    // Native earned credit only. Early phases do not automatically consume it.
    if((!a.q17||a.q17.engagedT!=null) && st.phase==='final' && deployS>0 && c.en && c.en.credit && !c.en.credit.on && c.en.E>.12*c.en.cap && !c.en.lock) r._enOtUse(c,'q11_'+grade);
    r._ev('q11_press',event(r,w,{grade,pressT:r.t,lat:a.lat,targetLat:a.targetLane,gapM:actualGap,
      ...(w.q16?{q16:true,sourceKey:w.commitSourceKey,openSourceKey:w.sourceKey}:{}),
      counterId:a.counterId||null,parentWindowId:a.parentWindowId||null,secondChance:!!a.secondChance,
      energyBefore:E,resources:resources(r,c),deployS:a.q17&&a.q17.engagedT==null?0:deployS,reservePct:st.reservePct,
      ...(a.q17?{q17:true,phase:a.q17.phase,engaged:a.q17.engagedT!=null,risk:a.q17.risk,riskReasons:a.q17.riskReasons,hitOpen:a.hitOpen}:{}),
      ...(w.q14?{q14:true,choice:selected,hitOpen,recommended:w.q14.recommended,opponentLine:w.q14.opponentLine}:{})}));
    q.last=event(r,w,{grade,untilT:r.t+2.5,pending:true,outcome:'pending',causeText:'已提交'+grade+'；双方安全预留走线，等待真实超越／守住结果'});
    return ['accepted','q11_'+grade.toLowerCase()];
  }
  function restoreStrategy(r) {
    for(const c of r.cars) {
      const a=c.ai||c.agent,s=a&&a.q12Strategy;
      if(!s) continue;
      if(a.ctl===s.ctl) a.ctl=s.base;
      delete a.q12Strategy;
    }
  }
  function resolve(r,why) {
    const q=r.q11,a=q&&q.active;if(!a) return;
    const c=r.player(),o=r.cars.find(x=>x.id===a.targetId),gap=o?trackGap(r,c,o):null;
    const validGap=Number.isFinite(gap);
    const exchanged=a.crossed && a.startGap>0 && validGap && gap<-M2.CAR_BODY.length;
    const held=a.kind==='defend' && a.startGap<0 && validGap && gap<-.3 && !a.lost && (!a.q14 || !!a.forceObserved);
    const physical=why==='physical_outcome' || why==='run_end' || (!!o && (c.finished||o.finished));
    const success=physical && !a.sc && !r.sc && sound(c) && sound(o) && (a.kind==='defend'?held:exchanged);
    const lost=validGap && (a.kind==='defend'?(gap>.3 || !!a.lost):gap>.3);
    const outcome=success?'won':!physical || a.sc || r.sc || !sound(c)||!sound(o)?'interrupted':lost?'lost':'no_change';
    let causeText=success?(a.kind==='defend'?'关门成功，化解后车进攻':a.kind==='counter'?'拿回位置，车身已完全领先':'完成超车，整车已领先'):
      outcome==='interrupted'?(a.sc||r.sc?'安全车介入，争位中止':c.crash?'车辆受损，争位中止':c.pit||(o&&o.pit)?'进入维修区，争位结束':'争位对象或驾驶状态改变'):
      a.contact?'轮对轮接触，未能拉开车身':a.kind==='defend'?(a.lost?'后车切入并完成反超':'后车并排，未能稳住位置'):
      a.defenseMoved?'对手提前一次关门，守住路线':c.en && c.en.E<c.en.cap*.12?'电量见底，尾段未能超过':a.crossed?'一度领先，未能稳住整车优势':validGap&&gap<a.startGap?'已追近，直道结束前未过整车':'对手守住路线，未能完成超车';
    const energyAfter=c.en?c.en.E:c.ers,creditAfter=c.en&&c.en.credit?(c.en.credit.on?c.otOn:c.en.credit.left):0;
    const nativePairOvertakes=(r.overtakes||[]).slice(a.nativeOvertakeStart||0).filter(x=>
      (x.a===c.id&&x.b===a.targetId)||(x.b===c.id&&x.a===a.targetId));
    const row=event(r,a,{grade:a.grade,success,outcome,causeText,contact:a.contact,contactTier:a.contactTier,
      sc:a.sc||!!r.sc,safetyCar:a.sc||!!r.sc,longitudinalChange:exchanged,held,
      actualStartGapM:a.startGap,actualEndGapM:validGap?gap:null,playerTravelM:c.dist-a.startPlayerDist,
      targetTravelM:o?o.dist-a.startTargetDist:null,reason:why,abandoned:false,untilT:r.t+3,
      energyBefore:a.energyBefore,energyAfter,netEnergyUsed:Math.max(0,a.energyBefore-energyAfter),
      creditBeforeS:a.creditBefore,creditAfterS:creditAfter,defendedOnce:a.defendedOnce,
      defenseMoved:!!a.defenseMoved,
      brakeStrategyUsed:!!a.brakeStrategyUsed,brakeMargin:a.brakeMargin,brakeStrategies:a.brakeStrategies||[],
      nativePairOvertakes,nativePassesMade:nativePairOvertakes.filter(x=>x.a===c.id&&x.kind==='on_track').length,
      nativePassesLost:nativePairOvertakes.filter(x=>x.b===c.id&&x.kind==='on_track').length,
      reservePct:a.reservePct,deployS:a.deployS,
      ...(a.q14?{q14:true,choice:a.choice,hitOpen:a.hitOpen,forceObserved:!!a.forceObserved,force:a.forceObserved||null}:{})});
    if(a.q17)q17Result(r,a,row);
    if(isQ15(r)){row.q15={route:a.route,choice:a.choice,hitOpen:a.hitOpen,blocked:a.q15Blocked,blockedReason:a.q15.blockedReason,blockedT:a.q15.blockedT,trajectoryAudit:Object.assign({},a.q15.audit)};q15Highlight(r,a,row);}
    if(a.q14) r._ev('q14_result',Object.assign({windowId:a.id,physicalOnly:true},row));
    q.resolved++;if(row.success) q.successes++;q.last=row;q.active=null;
    if(a.counterId&&r.q13Counter&&r.q13Counter.encounter) {
      counterEvent(r,r.q13Counter.encounter,'resolve',why,Object.assign({},row,{secondChance:!!a.secondChance}));
      if(a.secondChance||why==='interrupted'||why==='run_end')r.q13Counter.encounter=null;
    }
    // Q18-R2: Taper duel-linked boost immediately on resolve (keep <=0.35s corner exit smoothness), never touching manual [E].
    const tailT=why==='physical_outcome'?(r.t+0.35):r.t;
    if(c.q18DuelBoostUntilT&&c.q18DuelBoostUntilT>tailT)c.q18DuelBoostUntilT=tailT;
    const manualEnd=c.q18ManualBoostUntilT||0;
    if(q.deployUntilT&&q.deployUntilT>Math.max(manualEnd,tailT))q.deployUntilT=Math.max(manualEnd,tailT);
    restoreStrategy(r);r._agentParams(c);r._ev('q11_resolve',row);
  }
  function step(r) {
    const q=r.q11;if(!q) return;
    if(q16Enabled(r)){q16Step(r);return;}
    if(isQ15(r)){q15Step(r);return;}
    counterStep(r);
    const c=r.player();q.resources=resources(r,c);const st=stage(r,c);
    // Stop the duel deployment at its actual reserve; never assign energy itself.
    if(r.t<(q.deployUntilT||0) && q.resources.energyPct<=(q.deployReservePct||0)) q.deployUntilT=r.t;
    const deploying=r.t<(q.deployUntilT||0);
    if(q.wasDeploying!==deploying) {q.wasDeploying=deploying;r._agentParams(c);}
    for(const o of r.cars) {
      if(o===c) continue;
      const g=trackGap(r,c,o),prev=q.lastOrder[o.id];
      if(Number.isFinite(g) && legal(o) && Math.abs(g)>.3) {if(prev===-1 && g>.3) q.recentLost={targetId:o.id,t:r.t};q.lastOrder[o.id]=g>0?1:-1;}
    }
    if(q.active) {
      const a=q.active,o=r.cars.find(x=>x.id===a.targetId),g=o?trackGap(r,c,o):Infinity;
      a.sc=a.sc||!!r.sc;
      if(g<-M2.CAR_BODY.length*.55 && a.startGap>0) a.crossed=true;
      if(a.kind==='defend' && g>.3) a.lost=true;
      if(r.sc || !legal(c) || !o || !legal(o) || r.pilot!=='driver') {resolve(r,'interrupted');return;}
      if(a.q14) q14ForceStep(r,a,c,o,g);
      if(a.q14 && !a.counterId && r.t-a.pressT<=5) q14Counter(r,{id:a.id,q14:a.q14,secondChance:a.secondChance},a,c,o);
      if(!a.q14&&r.q13Counter&&!a.counterId&&r.t-a.pressT<=1.5) {
        // A press just before a straight may find the defender still exiting the
        // previous corner. Wait for honest stable geometry; never force a move.
        const live=Object.assign({},a,{id:a.id});
        const start=a.startGap;a.startGap=g;prepareCounter(r,live,a,c,o);a.startGap=start;
      }
      if(a.q14 && a.kind==='defend' && a.forceObserved && g<-M2.CAR_BODY.length && r.t-a.forceObserved.t>=.6) { resolve(r,'physical_outcome');return; }
      if(a.kind!=='defend' && a.crossed && g<-M2.CAR_BODY.length && r.t-a.pressT>1) {
        if(a.heldSinceT==null) a.heldSinceT=r.t;
        if(r.t-a.heldSinceT>=.5) {resolve(r,'physical_outcome');return;}
      } else a.heldSinceT=null;
      const zone=r.T.primAt(r.T.norm(c.s));
      if(zone.id===a.zoneId) a.zoneEntered=true;else if(a.zoneEntered) a.zonePassed=true;
      if(r.t>=a.endT) {resolve(r,'physical_outcome');return;}
      return;
    }
    if(q.window) {
      const o=r.cars.find(x=>x.id===q.window.targetId);
      if(o) {q.window.gapM=trackGap(r,c,o);q.window.gapSec=Math.abs(q.window.gapM)/Math.max(5,c.v,o.v);q.window.gapS=q.window.gapSec;}
      if(r.sc || !legal(c) || !o || !legal(o) || r.pilot!=='driver') abandon(r,'interrupted');
      else if(r.t>q.window.closeT+1e-9) abandon(r,'timeout');
      return;
    }
    q.cooldownUntilT=q.stageCooldownUntilT[st.phase]||0;
    const capped=st.phase==='early'?q.stageOpened.early>=RULES.earlyMax:st.phase==='middle'?q.stageOpened.middle>=RULES.middleMax:false;
    if(capped || r.phase!=='RUNNING' || r.pilot!=='driver' || r.sc || r.calm() || !legal(c) || c.v<5 || r.t<q.cooldownUntilT) return;
    const z=upcoming(r,c);if(!z || q.seen[st.lap+':'+z.p.id]) return;
    const pick=opportunity(r,c,z);if(pick) open(r,z,pick);
  }
  function brakeStrategy(r,c,a) {
    const agent=c.ai||c.agent;if(!agent || !agent.ctl) return;
    let s=agent.q12Strategy;
    if(!s || agent.ctl!==s.ctl) {
      s={base:agent.ctl,ctl:Object.assign({},agent.ctl)};agent.q12Strategy=s;agent.ctl=s.ctl;
    }
    const tr=traits(c),p=r.T.primAt(r.T.norm(c.s));
    // Only reduce a pre-existing conservative margin, never braking capability,
    // grip, corner limit, opponent speed or yielding obligations. Native envelope
    // still computes the exact tyre/weather/lane-dependent attainable speed.
    const stable=legal(c) && !r.calm() && !c.out && c.errK==null &&
      Math.abs(c.beta||0)<(s.base.beta_lift||.3)*.7 && (c.slip||0)<(s.base.slip_lift||1)*.7;
    const nearCorner=r.T.prims.some(x=>x.kind==='A' && r.T.fwd(c.s,x.s0)<Math.min(70,c.v*c.v/(2*Math.max(1,c.P.grip))+8));
    const late=tr.type==='aggressive' && stable && p.kind!=='A' && nearCorner;
    s.ctl.brake_margin=late?Math.max(.3,s.base.brake_margin-Math.min(.65,.25+.5*(tr.aggr-.7))):s.base.brake_margin;
    if(late && s.ctl.brake_margin<s.base.brake_margin) {
      a.brakeStrategyUsed=true;a.brakeMargin=s.ctl.brake_margin;
      if(!a.brakeStrategies) a.brakeStrategies=[];
      if(!a.brakeStrategies.some(x=>x.car===c.id)) a.brakeStrategies.push({car:c.id,who:tr.who,
        aggr:tr.aggr,brakeMarginBefore:s.base.brake_margin,brakeMargin:s.ctl.brake_margin});
      if(!s.logged) {s.logged=true;r._ev('q11_strategy',event(r,a,{car:c.id,strategy:'native_late_brake',
        brakeMarginBefore:s.base.brake_margin,brakeMargin:s.ctl.brake_margin,traits:tr,physicalOnly:true}));}
    }
  }
  function motion(r,c) {
    const q=r.q11,a=q&&q.active;
    const w=q&&q.window;
    if(isQ15(r))return a&&!r.sc&&legal(c)?q15Motion(r,c,a):null;
    if(r.q14 && w&&w.q14&&c.id===w.targetId&&w.kind!=='defend'&&!r.sc&&legal(c)) return {lat:w.q14.opponentLat,lockLine:true,clearance:RULES.clearance,id:w.id,kind:'defend',grade:'Good',oneMove:true,reserved:true};
    const e=r.q13Counter&&r.q13Counter.encounter;
    if(!a&&e&&c.id===e.targetId&&!r.sc&&legal(c)) {
      // Same single destination remains reserved between the two orders. This
      // is not a second block or a rejoin; native steering/safety still applies.
      return {lat:e.doorLat,lockLine:true,clearance:RULES.clearance,id:e.parentWindowId,
        kind:'counter',grade:'Perfect',oneMove:true,reserved:true,untilT:e.startedT+43};
    }
    if(!a || r.sc || !legal(c)) {
      const agent=c.ai||c.agent,s=agent&&agent.q12Strategy;
      if(s) {if(agent.ctl===s.ctl) agent.ctl=s.base;delete agent.q12Strategy;}
      return null;
    }
    const p=r.player(),o=r.cars.find(x=>x.id===a.targetId);if(!o) return null;
    if(c!==p && c!==o) return null;
    if(a.zonePassed) {
      const agent=c.ai||c.agent,s=agent&&agent.q12Strategy;
      if(s) {if(agent.ctl===s.ctl) agent.ctl=s.base;delete agent.q12Strategy;}
      // At a corner exit, keep reservation until fully separated; releasing both
      // cars' autonomous lane goals while still alongside causes a common rejoin.
      if(Math.abs(trackGap(r,p,o))>M2.CAR_BODY.length+2 && !(r.spec.q13===true&&a.grade==='Perfect')) return null;
    } else brakeStrategy(r,c,a);
    const lat=c===p?a.lat:a.targetLane;
    return {lat,lockLine:true,clearance:a.clearance,id:a.id,kind:a.kind,grade:a.grade,
      ...(a.q14&&c===o&&a.q14Force&&r.t<a.q14Force.untilT?{q14Force:a.q14Force}:{}),
      oneMove:c===o && a.defendedOnce,reserved:true,reservedPlayerLat:a.lat,reservedTargetLat:a.targetLane,untilT:a.endT};
  }

  // Q14 targets are immutable Frenet offsets selected before commitment.
  // Inner/outer refer to the next physical corner's sign, never screen x.
  function q14Plan(r,c,o,kind) {
    const next=r.T.prims.filter(p=>p.kind==='A').map(p=>({p,d:r.T.fwd(c.s,p.s0)})).sort((a,b)=>a.d-b.d)[0];
    const sg=next?(next.p.sg||1):1,edge=r.T.HW-M2.CAR_BODY.width/2-.45;
    const tr=traits(o),O=resources(r,o),g=trackGap(r,c,o);
    const hard=(tr.hardCounter||tr.defense>=.6||tr.aggr>=.65&&tr.err<=.3)&&O.energyPct>.2&&O.grip>.7;
    const line=o.lat*sg>=0?'inner':'outer';
    const innerLat=sg*Math.min(edge,Math.max(.8,M2.CAR_BODY.width*.8));
    const outerLat=-innerLat;
    // Holding the occupied side is already a legal one-move defense. A move to
    // its projected corridor is allowed only while cars are fully separated.
    const proposed=line==='inner'?innerLat:outerLat;
    const canMove=kind!=='defend'&&g>M2.CAR_BODY.length+1.5&&corridorFree(r,o,proposed,RULES.clearance,{car:c,lat:c.lat});
    const opponentLat=canMove?proposed:o.lat;
    const opponentLine=Math.abs(opponentLat-innerLat)<=Math.abs(opponentLat-outerLat)?'inner':'outer';
    return {innerLat,outerLat,cornerS:next?next.p.s0:c.s,cornerSign:sg,cornerId:next?next.p.id:null,
      recommended:kind==='defend'?opponentLine:opponentLine==='inner'?'outer':'inner',
      opponentLine,opponentLat,hardCounter:hard,hitOpen:null,oneMove:kind!=='defend',
      definition:kind==='defend'?'choice matches approaching attack side':'choice avoids occupied defender side'};
  }
  function q14Counter(r,w,a,c,o) {
    const Q=r.q13Counter,P=w.q14;
    if(!P||!Q||w.secondChance||Q.encounter||Q.count>=2||r.t<Q.cooldownUntilT||a.kind==='defend'||a.grade!=='Perfect'||a.hitOpen||!P.hardCounter||r.calm())return;
    const g=trackGap(r,c,o),O=resources(r,o);
    if(g<=M2.CAR_BODY.length+.5||Math.abs(g)/Math.max(5,c.v,o.v)>1.15||O.energyPct<.2||O.grip<.7||!legal(c)||!legal(o))return;
    if(Math.abs(o.lat-a.targetLane)>M2.CAR_BODY.width*.6)return;
    const e={counterId:++Q.count,parentWindowId:w.id,targetId:o.id,cornerId:P.cornerId,
      startedT:r.t,doorLat:a.targetLane,playerLat:a.lat,seenCorner:false,exitT:null,followup:false};
    Q.encounter=e;Q.cooldownUntilT=r.t+65;
    a.counterId=e.counterId;a.parentWindowId=w.id;a.defendedOnce=true;a.defenseMoved=Math.abs(o.lat-a.targetLane)>.1;
    r._ev('q11_defense',event(r,a,{grade:a.grade,lat:a.targetLane,legal:true,oneMove:true,early:true,moved:a.defenseMoved,q14:true}));
    counterEvent(r,e,'close','early_close',{q14:true,choice:a.choice,opponentLine:P.opponentLine,blocked:true,targetLat:a.targetLane,playerLat:a.lat});
  }
  function q14ForceStep(r,a,c,o,g) {
    if(a.kind!=='defend'||!a.hitOpen||a.lost||!legal(o)||r.sc||isQ15(r)&&(a.grade!=='Perfect'||a.q15Blocked))return;
    let f=a.q14Force;
    if(isQ15(r)&&f&&f.appliedT!=null&&r.t>f.appliedT&&r.t<=f.untilT) {
      const m=f.metrics||(f.metrics={lastT:f.appliedT,lastV:f.speedBefore,minV:f.speedBefore,brakeDurationS:0,peakDecelMps2:0,accumulatedDeltaVMps:0});
      const dt=r.t-m.lastT,dv=m.lastV-o.v;
      if(dt>0&&dt<=.1&&o.ctrl&&o.ctrl.pedal==='brake'&&dv>0){m.brakeDurationS+=dt;m.peakDecelMps2=Math.max(m.peakDecelMps2,dv/dt);m.minV=Math.min(m.minV,o.v);}
      m.lastT=r.t;m.lastV=o.v;m.accumulatedDeltaVMps=Math.max(0,f.speedBefore-m.minV);
      m.averageDecelMps2=m.accumulatedDeltaVMps/Math.max(.001,m.brakeDurationS);
      m.substantive=m.accumulatedDeltaVMps>=.8||m.brakeDurationS>=.45&&m.accumulatedDeltaVMps>=.55&&m.averageDecelMps2>=1.2;
    }
    const actualCommand=!isQ15(r)||f&&f.metrics&&f.metrics.substantive&&f.appliedT!=null&&r.t>f.appliedT&&
      !c.out&&!o.out&&!a.contact&&g<0&&Math.abs(c.lat-o.lat)<M2.CAR_BODY.width+RULES.clearance;
    if(f && !a.forceObserved && actualCommand && r.t<=f.untilT && o.ctrl&&o.ctrl.pedal==='brake' && f.speedBefore-o.v>.15) {
      const row=event(r,a,{windowId:a.id,grade:a.grade,targetId:o.id,speedBefore:f.speedBefore,speedAfter:o.v,
        speedChange:o.v-f.speedBefore,actualSpeedChange:o.v-f.speedBefore,braking:true,near:true,gapM:g,
        actualGapM:g,physicalOnly:true,untilT:r.t+.85,t:r.t,
        ...(isQ15(r)?{forceMetrics:Object.assign({},f.metrics)}:{})});
      a.forceObserved=row;r._ev('q14_force',row);
    }
    if(f||r.t-a.pressT>5)return;
    const gap=-g,body=M2.CAR_BODY.length;
    // No reverse-order, distant or side-contact 'force' claims. Both cars must
    // retain body clearance; the attacking car visibly brakes through its own
    // brakes while steering a small outward escape, not a synthetic velocity hit.
    if(gap<body+.5||gap>Math.max(body+2,o.v*.65)||o.v<c.v-.5||Math.abs(c.lat-a.lat)>.4)return;
    if(isQ15(r)&&(o.v-c.v<=.12||Math.abs(o.lat-c.lat)>=M2.CAR_BODY.width+RULES.clearance))return;
    if(gap<body+1 && Math.abs(o.lat-c.lat)<M2.CAR_BODY.width+.12)return;
    const edge=r.T.HW-M2.CAR_BODY.width/2-.45;
    const outward=clamp(o.lat-a.q14.cornerSign*.35,-edge,edge);
    if(corridorFree(r,o,outward,RULES.goodClearance,{car:c,lat:a.lat}))a.targetLane=outward;
    if(isQ15(r)&&a.q15){a.q15.opponentAnchor.dist=o.dist;a.q15.opponentRoute={knots:[[0,o.lat],[1,a.targetLane]],lengthM:Math.max(12,o.v*1.3),safe:true};}
    f=a.q14Force={targetId:o.id,windowId:a.id,speedBefore:o.v,targetSpeed:Math.max(4,o.v-2.3),
      startedT:r.t,untilT:r.t+1.2,near:true,gapM:g,physicalOnly:true};
  }

  // Q15: physical qualification, independent defense scheduling and shared S routes.
  // This section changes driver commands only. No pose, velocity, distance or rank writes.
  const isQ15 = r => r.spec.q15 === true;
  const Q15_RULES = Object.freeze({attackM:6,attackS:.35,defendS:.4,
    attackCooldownS:10,counterCooldownS:5,defendCooldownS:8,retryS:1.25,
    wheelMarginM:.45,clearanceM:.42,holdS:.6});
  const smooth15 = u => {u=clamp(u,0,1);return u*u*u*(10+u*(-15+6*u));};
  function q15Gap(r,c,o) {
    const g=trackGap(r,c,o), dx=o.x-c.x,dy=o.y-c.y;
    const actualM=Number.isFinite(dx)&&Number.isFinite(dy)?Math.hypot(dx,dy):Infinity;
    const sec=actualM/Math.max(5,c.v,o.v),longitudinalSec=Math.abs(g)/Math.max(5,c.v,o.v),dot=dx*Math.cos(c.th)+dy*Math.sin(c.th);
    const angle=Math.atan2(Math.sin(o.th-c.th),Math.cos(o.th-c.th));
    return {gapM:g,gapSec:sec,longitudinalSec,actualDistanceM:actualM,forward:dot,aligned:Math.abs(angle)<.65};
  }
  function q15Zone(r,c) {
    const p=r.T.primAt(r.T.norm(c.s));
    const corners=r.T.prims.filter(x=>x.kind==='A');
    const next=corners.map(x=>({p:x,d:r.T.fwd(c.s,x.s0)})).sort((a,b)=>a.d-b.d)[0];
    const prev=corners.map(x=>({p:x,d:r.T.fwd(x.s1,c.s)})).sort((a,b)=>a.d-b.d)[0];
    const braking=next&&next.d<=Math.max(next.p.brake||0,Math.min(38,c.v*c.v/(2*Math.max(1,c.P.grip))+8));
    const approach=next&&next.d<=Math.max(18,c.v*2.0);
    const exit=prev&&prev.d<=Math.max(12,c.v*1.2);
    if(!braking&&!approach&&!exit) return null;
    return {p:braking||approach?next.p:p,eta:0,d:0,
      context:braking?'braking':approach?'approach':'exit',corner:braking||approach?next.p:prev.p};
  }
  function q15Qualify(r,c,o,kind,z) {
    const G=q15Gap(r,c,o),R=resources(r,c),O=resources(r,o),C=compareWindow(r,c,o,kind,R);
    const attack=kind!=='defend',closingSpeed=attack?c.v-o.v:o.v-c.v;
    const paceAdvantage=attack?C.paceRatio:1/C.paceRatio;
    const deploymentAdvantage=attack?R.energyPct-O.energyPct:O.energyPct-R.energyPct;
    const attacker=attack?c:o,AR=attack?R:O,BR=attack?O:R;
    const deploying=!!(attacker.en&&attacker.en.dA>0&&attacker.ctrl&&attacker.ctrl.pedal==='throttle');
    const draftDelta=AR.draft-BR.draft,freshDelta=AR.softDelta-BR.softDelta,gripDelta=AR.grip-BR.grip;
    const tractionScore=.45*gripDelta+.20*Math.max(0,draftDelta)+.20*Math.max(0,deploymentAdvantage)+.15*Math.max(0,freshDelta)+(deploying?.08:0);
    const advantage={closingSpeedMps:closingSpeed,paceRatio:paceAdvantage,energyDeltaPct:deploymentAdvantage,
      draft:AR.draft,draftDelta,freshSoft:AR.freshSoft,freshSoftDeltaS:freshDelta,gripDelta,deploying,tractionScore,
      reliable:closingSpeed>.12||paceAdvantage>1.015||tractionScore>.06&&closingSpeed>=-.15};
    const facing=attack?G.forward>0:G.forward<0;
    const range=attack?G.gapM>0&&G.gapM<=6&&G.actualDistanceM<=6&&G.gapSec<=.35&&G.longitudinalSec<=.35:
      G.gapM<0&&G.gapSec<=.4&&G.longitudinalSec<=.4;
    const valid=!!z&&legal(c)&&legal(o)&&c.v>=5&&o.v>=4&&Number.isFinite(G.gapM)&&
      G.aligned&&facing&&range&&Math.abs(G.gapM)>.15&&advantage.reliable&&R.grip>.60;
    C.gate=valid;C.gateReason=valid?'q15_real_distance_zone_advantage':'q15_real_qualification_failed';
    return {valid,G,R,C,advantage};
  }
  function q15RouteLat(w,side,u) {
    const P=w&&w.q15,route=P&&P.routes&&P.routes[side];
    if(!route)return NaN;
    u=clamp(u,0,1);const K=route.knots;
    for(let i=1;i<K.length;i++)if(u<=K[i][0]) {
      const a=K[i-1],b=K[i],t=smooth15((u-a[0])/(b[0]-a[0]));
      return clamp(a[1]+(b[1]-a[1])*t,P.constraints.minLat,P.constraints.maxLat);
    }
    return K[K.length-1][1];
  }
  function q15Base(r,c,o,kind,z) {
    const B=q14Plan(r,c,o,kind),sg=z.corner?z.corner.sg||1:B.cornerSign;
    const edge=r.T.HW-M2.CAR_BODY.width/2-.45,size=Math.min(edge,Math.max(.8,M2.CAR_BODY.width*.8));
    B.cornerSign=sg;B.cornerS=z.corner?z.corner.s0:B.cornerS;B.cornerId=z.corner?z.corner.id:B.cornerId;
    B.innerLat=sg*size;B.outerLat=-sg*size;B.opponentLat=o.lat;
    B.opponentLine=o.lat*sg>=0?'inner':'outer';
    B.recommended=kind==='defend'?B.opponentLine:B.opponentLine==='inner'?'outer':'inner';
    return B;
  }
  function q15Plan(r,c,o,kind,z,base) {
    const pose=r.T.poseAt(r.T.norm(c.s)),half=M2.CAR_BODY.width/2;
    const edge=r.T.HW-half-Q15_RULES.wheelMarginM,sg=z.corner?z.corner.sg||1:base.cornerSign||1;
    const width=M2.CAR_BODY.width+Q15_RULES.clearanceM;
    const routes={};
    for(const side of ['inner','outer']) {
      const sign=side==='inner'?sg:-sg;
      // Destinations are genuinely disjoint body corridors, not just labels.
      const desired=kind==='defend'?base[side+'Lat']:o.lat+sign*(width+.18);
      const lat=clamp(desired,-edge,edge),safe=kind==='defend'?
        Math.abs(trackGap(r,c,o))>M2.CAR_BODY.length+.5 && r.cars.every(x=>x===o||x===c||!legal(x)||
          Math.abs(trackGap(r,c,x))>Math.max(8,c.v*.8)||
          Math.abs(lat-x.lat)>=width&&!(Math.abs(trackGap(r,c,x))<M2.CAR_BODY.length+1&&(x.lat-c.lat)*(x.lat-lat)<=0)):
        Math.abs(lat-o.lat)>=width&&corridorFree(r,c,lat,Q15_RULES.clearanceM);
      // S in curvature: outside setup / apex / exit on the same empty side.
      // Switchback closes toward the rival only as far as the reserved wheel gap.
      const setup=side==='outer'?sign*edge:clamp(lat+sign*.28,-edge,edge),exit=clamp(lat+sign*.12,-edge,edge);
      const returnLat=kind==='defend'?lat:clamp(o.lat-sign*(width+.18),-edge,edge);
      // Q18 R6 P2(a): geometry is a lateral corridor, so it is named as one (R5 names kept when R6 P2a is off).
      routes[side]={name:r6Level(r)>=3?(kind==='defend'?(side==='inner'?'cover_inner':'hold_outer'):'corridor_'+side):kind==='defend'?(side==='inner'?'chop':'squeeze'):
        side==='inner'?'divebomb':'switchback',safe,lat,
        knots:side==='outer'?[[0,clamp(c.lat,-edge,edge)],[.32,setup],[1,setup]]:
          [[0,clamp(c.lat,-edge,edge)],[.30,setup],[.65,lat],[1,exit]],
        returnLat,shoulderLat:setup,switchCommitted:false,requiresReversal:side==='outer',
        previewKnots:side==='outer'?[[0,clamp(c.lat,-edge,edge)],[.32,setup],[1,returnLat]]:null,
        conditionalFromU:side==='outer'?.32:null,previewStatus:side==='outer'?'conditional':'released',
        separationM:width,opponentLat:o.lat};
    }
    const lengthM=clamp(Math.max(24,c.v*2.4),24,46),G=q15Gap(r,c,o);
    const plan={version:1,anchor:{s:c.s,dist:c.dist,x:pose.x,y:pose.y,th:pose.th,lat:c.lat},
      lengthM,gapM:G.gapM,gapSec:G.gapSec,actualDistanceM:G.actualDistanceM,context:z.context,
      routes,opponentAnchor:{s:o.s,dist:o.dist,lat:o.lat},
      constraints:{minLat:-edge,maxLat:edge,halfWidth:r.T.HW,bodyHalfWidth:half,
        wheelMarginM:Q15_RULES.wheelMarginM,minSeparationM:width,continuous:true,physicalOnly:true},
      opponentRoute:{knots:[[0,o.lat],[1,o.lat]],safe:true},progress:0};
    return q17Enabled(r)?q17Plan(r,c,o,kind,z,base,plan):plan;
  }
  function q15Pick(r,z,onlyTarget) {
    const q=r.q11,c=r.player(),all=[];
    for(const o of r.cars) {
      if(o===c||onlyTarget&&o.id!==onlyTarget)continue;
      const g=trackGap(r,c,o),kind=g<0?'defend':q.recentLost&&q.recentLost.targetId===o.id&&r.t-q.recentLost.t<15?'counter':'attack';
      const Q=q15Qualify(r,c,o,kind,z);if(!Q.valid||r.t<(q.q15.cooldown[kind]||0))continue;
      const base=q15Base(r,c,o,kind,z),P=q15Plan(r,c,o,kind,z,base);
      // Defense is independent of the attacking empty-side gate.
      if(kind!=='defend'&&!P.routes.inner.safe&&!P.routes.outer.safe)continue;
      if(kind==='defend'&&!P.routes[base.recommended].safe)continue;
      all.push({target:o,kind,gap:g,gapS:Q.G.gapSec,actualDistanceM:Q.G.actualDistanceM,
        resources:Q.R,comparison:Q.C,advantage:Q.advantage,q15:P});
    }
    all.sort((a,b)=>(a.kind==='defend'?0:a.kind==='counter'?1:2)-(b.kind==='defend'?0:b.kind==='counter'?1:2)||a.gapS-b.gapS);
    return {pick:all[0]||null,others:all.slice(1)};
  }
  function q15Queue(r,pick,reason) {
    const Q=r.q11.q15;
    if(Q.retry&&Q.retry.targetId===pick.target.id&&Q.retry.kind===pick.kind)return;
    const retry={targetId:pick.target.id,kind:pick.kind,createdT:r.t,untilT:r.t+Q15_RULES.retryS,reason};
    // Never overwrite an existing deferred encounter. Priority is explicit.
    if(!Q.retry) {Q.retry=retry;r._ev('q15_retry',retry);}
  }
  function q15Step(r) {
    const q=r.q11,Q=q.q15,c=r.player();q.resources=resources(r,c);
    if(r.t<(q.deployUntilT||0)&&q.resources.energyPct<=(q.deployReservePct||0))q.deployUntilT=r.t;
    const deploying=r.t<(q.deployUntilT||0);if(q.wasDeploying!==deploying){q.wasDeploying=deploying;r._agentParams(c);}
    for(const o of r.cars)if(o!==c&&legal(o)) {
      const g=trackGap(r,c,o),prev=q.lastOrder[o.id];
      if(Number.isFinite(g)&&Math.abs(g)>.3){if(prev===-1&&g>.3)q.recentLost={targetId:o.id,t:r.t};q.lastOrder[o.id]=g>0?1:-1;}
    }
    const z=q15Zone(r,c),busy=q.active||q.window;
    if(busy&&z&&!r.sc) {const candidates=q15Pick(r,z);if(candidates.pick&&candidates.pick.target.id!==busy.targetId)q15Queue(r,candidates.pick,'busy_preserve_active');}
    if(q.active) {
      const a=q.active,o=r.cars.find(x=>x.id===a.targetId),g=o?trackGap(r,c,o):Infinity;
      a.sc=a.sc||!!r.sc;if(a.q15)a.q15.progress=clamp((c.dist-a.q15.anchor.dist)/a.q15.lengthM,0,1);
      if(r.sc||!legal(c)||!o||!legal(o)||r.pilot!=='driver'){resolve(r,'interrupted');return;}
      if(a.q17&&a.q17.phase==='approach'){
        if(!q17TryEngage(r,a,c,o)){if(r.t>=a.q17.approachUntilT)resolve(r,'physical_outcome');return;}
      }
      q15RouteStep(r,a,c,o,g);
      if(a.startGap>0&&g<-M2.CAR_BODY.length*.55)a.crossed=true;
      if(a.kind==='defend'&&g>.3)a.lost=true;
      // Q18 R6 P1: no scripted force-brake. A committed defense is measured on the rival's own native pedal only.
      const r6Def=r6Level(r)>=2&&a.kind==='defend';
      if(r6Def){if(r6DefendStep(r,a,c,o,g))return;}
      else q14ForceStep(r,a,c,o,g);
      if(a.q17)q17Completion(r,a,c,o);
      const settled=r6Def?false:a.kind==='defend'?a.forceObserved&&!a.lost&&g<-M2.CAR_BODY.length:
        a.crossed&&g<-M2.CAR_BODY.length;
      const q18HoldS=a.q17?.q18?0.35:Q15_RULES.holdS;
      if(settled) {if(a.heldSinceT==null)a.heldSinceT=r.t;if(r.t-a.heldSinceT>=q18HoldS&&(!a.q17||a.q17.completion.complete)&&((a.q17&&a.q17.q18)||!a.q15.routes[a.choice].requiresReversal||a.q15.audit.reversalM>=.8)){resolve(r,'physical_outcome');return;}}
      else a.heldSinceT=null;
      if(r.t>=a.endT)resolve(r,'physical_outcome');return;
    }
    if(q.window) {
      const w=q.window,o=r.cars.find(x=>x.id===w.targetId);
      if(r.sc||!legal(c)||!o||!legal(o)||r.pilot!=='driver'){abandon(r,'interrupted');return;}
      const V=q15Qualify(r,c,o,w.kind,z);w.gapM=V.G.gapM;w.gapSec=w.gapS=V.G.gapSec;
      w.actualDistanceM=V.G.actualDistanceM;w.longitudinalGapSec=V.G.longitudinalSec;w.advantage=V.advantage;
      w.q15.gapM=w.gapM;w.q15.gapSec=w.gapSec;w.q15.actualDistanceM=w.actualDistanceM;
      if(!V.valid)abandon(r,'target_out_of_range');else if(r.t>w.closeT+1e-9)abandon(r,'timeout');return;
    }
    if(r.phase!=='RUNNING'||r.pilot!=='driver'||r.sc||r.calm()||!legal(c)||!z)return;
    if(Q.retry&&r.t>Q.retry.untilT)Q.retry=null;
    let selected=q15Pick(r,z);
    if(Q.retry) {
      const deferred=q15Pick(r,z,Q.retry.targetId).pick;
      if(deferred&&(!selected.pick||selected.pick.kind!=='defend'))selected={pick:deferred,others:selected.pick&&selected.pick.target!==deferred.target?[selected.pick]:[]};
    }
    if(selected.pick) {
      if(Q.retry&&Q.retry.targetId===selected.pick.target.id)Q.retry=null;
      open(r,z,selected.pick,{q15:selected.pick.q15,advantage:selected.pick.advantage,actualDistanceM:selected.pick.actualDistanceM});
      for(const other of selected.others)q15Queue(r,other,'priority_defend_counter_attack');
    }
  }
  function q15Commit(r,w,a,c,o,z) {
    const P=q18R4LiveWindowPlan(r,w,c,o,z),route=P.routes[a.choice];
    if(a.choice==='outer'&&!w.q17)P.lengthM=clamp(c.v*4.8,50,88);
    if(w.q17){
      P.lengthM=clamp(Math.max(28,Math.abs(a.startGap)+18,c.v*2.2),28,56);
    }
    a.q15=P;a.route=route.name;a.hitOpen=a.choice===w.q14.recommended&&route.safe;
    a.q14.hitOpen=a.hitOpen;a.q15EmptySide=route.safe&&a.kind!=='defend';
    a.fromPos=(r.standings().find(x=>x.id===c.id)||{}).pos??null;
    a.targetLane=o.lat;P.blocked=!route.safe;a.q15Blocked=!route.safe;
    const sign=a.choice==='outer'?-a.q14.cornerSign:a.q14.cornerSign;
    P.audit={startLat:c.lat,lastLat:c.lat,maxAway:c.lat*sign,startAway:c.lat*sign,
      excursionM:0,reversalM:0,totalLateralM:0,switchCommitted:false};
    a.lat=route.safe?route.lat:c.lat;
    // Short physical maneuver. Native energy deployment retains its own reserve gate.
    a.endT=r.t+Math.max(5,P.lengthM/Math.max(5,c.v)+3);
    if(w.q17)q17Commit(r,w,a,c,o);
  }
  function q15RouteStep(r,a,c,o,g) {
    const P=a.q15,route=P.routes[a.choice],audit=P.audit,sign=a.choice==='outer'?-a.q14.cornerSign:a.q14.cornerSign;
    const away=c.lat*sign;audit.totalLateralM+=Math.abs(c.lat-audit.lastLat);audit.lastLat=c.lat;
    audit.maxAway=Math.max(audit.maxAway,away);audit.excursionM=audit.maxAway-audit.startAway;
    audit.reversalM=Math.max(audit.reversalM,audit.maxAway-away);
    if(a.q17){
      const rawU=(c.dist-P.anchor.dist)/P.lengthM;
      if(!a.q15Blocked&&!P.blocked&&rawU>=0&&rawU<=1.0){
        const planned=q15RouteLat(a,a.choice,rawU);
        const effPlanned=(a.q18Avoid&&a.q18Avoid.active&&r.t<a.q18Avoid.untilT)?
          clamp(planned+a.q18Avoid.peakOffset*clamp((a.q18Avoid.untilT-r.t)/0.30,0,1),P.constraints.minLat,P.constraints.maxLat):planned;
        const err=Number.isFinite(effPlanned)?Math.abs(c.lat-effPlanned):0;
        const halfW=M2.CAR_BODY.width*0.5; // 0.375m
        const tr=a.q18Track||(a.q18Track={curErr:0,maxErr:0,offPath:false,samples:0,withinHalf:0});
        tr.curErr=err;tr.maxErr=Math.max(tr.maxErr,err);tr.offPath=err>halfW;tr.samples++;
        if(err<=halfW)tr.withinHalf++;
        if(r._q18Perf){
          r._q18Perf.trackSamples++;if(err<=halfW)r._q18Perf.trackWithinHalf++;
          r._q18Perf.trackMaxErrM=Math.max(r._q18Perf.trackMaxErrM,err);r._q18Perf.trackSumErrM+=err;
        }
      }
      // Smooth 0.3s return after collision/edge avoidance nudge.
      if(a.q18Avoid&&r.t>=a.q18Avoid.untilT){a.q18Avoid.active=false;a.q18Avoid.offset=0;}
      return;
    }
    if(!route.requiresReversal||route.switchCommitted||P.blocked)return;
    const u=clamp((c.dist-P.anchor.dist)/P.lengthM,0,1),remainingS=Math.max(.8,(1-u)*P.lengthM/Math.max(5,c.v));
    if(u<.32||u>.78||audit.excursionM<.65)return;
    const closing=Math.max(0,c.v-o.v),body=M2.CAR_BODY.length;
    const separated=g>body+2+closing*(remainingS+.5)||g<-(body+2+Math.max(0,o.v-c.v)*(remainingS+.5));
    if(!separated)return;
    const clear=Q15_RULES.clearanceM;
    const emptyThird=r.cars.every(x=>x===c||x===o||!legal(x)||
      Math.abs(trackGap(r,c,x))>body+2+Math.abs(c.v-x.v)*remainingS||
      Math.min(Math.abs(x.lat-c.lat),Math.abs(x.lat-route.returnLat))>=M2.CAR_BODY.width+clear&&
      (x.lat-c.lat)*(x.lat-route.returnLat)>0);
    if(!emptyThird||Math.abs(route.returnLat-c.lat)<.8)return;
    const now=q15RouteLat(a,a.choice,u);
    route.knots=[[0,route.knots[0][1]],[.32,route.shoulderLat],[u,now],[1,route.returnLat]];
    if(u===.32)route.knots.splice(2,1);
    route.lat=route.returnLat;route.switchCommitted=true;route.previewKnots=route.knots;route.previewStatus='released';audit.switchCommitted=true;audit.switchAtS=c.s;
    r._ev('q15_route_switch',{windowId:a.id,kind:a.kind,route:a.route,targetId:o.id,gapM:g,
      fromLat:now,toLat:route.returnLat,u,physicalOnly:true});
  }
  function q15PreviewLat(w,side,u) {
    const P=w&&w.q15,R=P&&P.routes&&P.routes[side];if(!R)return NaN;
    if(!R.previewKnots)return q15RouteLat(w,side,u);
    return q15RouteLat({q15:Object.assign({},P,{routes:{[side]:Object.assign({},R,{knots:R.previewKnots})}})},side,u);
  }
  function q15SampleControlLat(r,c,absoluteS) {
    if(!isQ15(r)||!r.q11||!r.q11.active||r.sc||!legal(c)||!Number.isFinite(absoluteS))return null;
    const a=r.q11.active,P=a.q15,p=r.player(),o=r.cars.find(x=>x.id===a.targetId);
    if(!P||c!==p&&c!==o||P.blocked||a.q15Blocked)return null;
    if(a.q17&&a.q17.phase!=='engaged'&&a.q17.phase!=='completed')return null;
    // Q18 R6 P0: the duel target steers its own native line (see r6OpponentPlan); no commanded lateral route.
    if(c!==p&&r6Level(r)>=1)return null;
    const raw=r.T.fwd(c.s,r.T.norm(absoluteS)),signed=raw>r.T.TOTAL/2?raw-r.T.TOTAL:raw;
    if(c===p){
      const u=(c.dist-P.anchor.dist+signed)/P.lengthM;
      let lat=q15RouteLat(a,a.choice,u);
      if(a.q18Avoid&&a.q18Avoid.active&&r.t<a.q18Avoid.untilT){
        const k=clamp((a.q18Avoid.untilT-r.t)/0.30,0,1);
        lat=clamp(lat+a.q18Avoid.peakOffset*k,P.constraints.minLat,P.constraints.maxLat);
      }
      return lat;
    }
    const u=clamp((c.dist-P.opponentAnchor.dist+signed)/(P.opponentRoute.lengthM||P.lengthM),0,1),K=P.opponentRoute.knots;
    return K[0][1]+(K[1][1]-K[0][1])*smooth15(u);
  }
  function q15Motion(r,c,a) {
    const p=r.player(),o=r.cars.find(x=>x.id===a.targetId);if(!o||(c!==p&&c!==o))return null;
    if(a.q17&&a.q17.phase!=='engaged'&&a.q17.phase!=='completed')return null;
    const P=a.q15,u=clamp((c.dist-(c===p?P.anchor.dist:P.opponentAnchor.dist))/
      (c===p?P.lengthM:P.opponentRoute.lengthM||P.lengthM),0,1);
    let lat;
    if(c===p) {
      if(P.blocked||a.q15Blocked)return null;
      lat=q15RouteLat(a,a.choice,u);
      // Runtime sweep veto: a rival sealing the reserved side invalidates highlight.
      // Existing native steering protects the car, without teleports or rank awards.
      const goal=P.routes[a.choice].lat,g=trackGap(r,c,o);
      const sealed=a.kind!=='defend'&&g>-.3&&g<M2.CAR_BODY.length+2&&
        Math.abs(goal-o.lat)<P.constraints.minSeparationM&&Math.abs(lat-o.lat)<P.constraints.minSeparationM&&
        Math.abs(c.lat-o.lat)<P.constraints.minSeparationM;
      const unsafeSweep=Math.abs(g)<M2.CAR_BODY.length+.5&&Math.abs(c.lat-o.lat)<P.constraints.minSeparationM&&
        (o.lat-c.lat)*(o.lat-lat)<=0;
      const thirdBlocked=r.cars.some(x=>x!==c&&x!==o&&legal(x)&&Math.abs(trackGap(r,c,x))<M2.CAR_BODY.length+1&&
        (Math.abs(lat-x.lat)<P.constraints.minSeparationM||(x.lat-c.lat)*(x.lat-lat)<=0));
      if(a.q17){
        const audit=q17Clearance(r,a,c,o,lat);
        if(!audit.safe){
          // Q18-R2: If opponent genuinely seals the chosen corridor, safely abort/yield on current side — never secretly swap sides or yank back.
          if(audit.reason==='opponent_sealed'){
            a.q15Blocked=true;P.blocked=true;P.blockedReason='opponent_sealed';P.blockedT=r.t;
            P.routes[a.choice].previewStatus='blocked';a.q17.phase='blocked';
            if(c.q18DuelBoostUntilT&&c.q18DuelBoostUntilT>r.t)c.q18DuelBoostUntilT=r.t;
            return null;
          }
          // Bounded micro-avoidance only for sudden sweep/third-car squeeze (never side-swap).
          if(audit.reason==='unsafe_sweep'||audit.reason==='third_car'){
            const edge=P.constraints.maxLat;
            const awayDir=o.lat>=c.lat?-1:1;
            const nudge=clamp(awayDir*0.36,-edge-lat,edge-lat);
            if(!a.q18Avoid||!a.q18Avoid.active){
              a.q18Avoid={active:true,reason:'安全避让 · 保持净空',startedT:r.t,untilT:r.t+0.30,peakOffset:nudge};
              if(r._q18Perf)r._q18Perf.avoidCount++;
            }
            lat=clamp(lat+a.q18Avoid.peakOffset*clamp((a.q18Avoid.untilT-r.t)/0.30,0,1),-edge,edge);
          } else {
            a.q15Blocked=true;P.blocked=true;P.blockedReason=audit.reason;P.blockedT=r.t;P.routes[a.choice].previewStatus='blocked';a.q17.phase='blocked';return null;
          }
        }
      } else if(sealed||unsafeSweep||thirdBlocked) {
        a.q15Blocked=true;P.blockedReason=sealed?'opponent_sealed':unsafeSweep?'unsafe_sweep':'third_car';P.blockedT=r.t;P.routes[a.choice].previewStatus='blocked';return null;
      }
    } else {
      const K=P.opponentRoute.knots;
      lat=K[0][1]+(K[1][1]-K[0][1])*smooth15(u);
    }
    if(c===o&&a.q14Force&&r.t<a.q14Force.untilT&&a.q14Force.appliedT==null)
      a.q14Force.appliedT=r.t;
    // Q18 R6 P0: never write a lateral lane lock for the duel target. Only the (P0-only) force record still passes through.
    if(c===o&&r6Level(r)>=1)return a.q14Force&&r.t<a.q14Force.untilT?{clearance:Q15_RULES.clearanceM,id:a.id,kind:a.kind,grade:a.grade,q14Force:a.q14Force,r6Unlocked:true}:null;
    return {lat,clearance:Q15_RULES.clearanceM,lockLine:true,id:a.id,kind:a.kind,grade:a.grade,
      reserved:true,oneMove:c===o,untilT:a.endT,
      ...(c===o&&a.q14Force&&r.t<a.q14Force.untilT?{q14Force:a.q14Force}:{})};
  }
  function q15Highlight(r,a,row) {
    const Q=r.q11.q15,c=r.player(),key=a.id+':'+a.kind;
    if(Q.highlighted[key]||(isR5GradeNeutral(r)?false:a.grade!=='Perfect')||!row.success||row.sc||a.contact||a.q15Blocked)return;
    const route=a.q15.routes[a.choice],audit=a.q15.audit;
    if(!(a.q17&&a.q17.q18)&&route.requiresReversal&&(!audit.switchCommitted||audit.excursionM<.65||audit.reversalM<.8))return;
    const defense=a.kind==='defend';
    if(a.q17&&(!a.q17.completion.complete||a.q17.engagedT==null))return;
    const nativePass=row.nativePairOvertakes.some(x=>x.a===c.id&&x.b===a.targetId&&x.kind==='on_track');
    const q18Pass=a.q17?.q18?((nativePass||row.longitudinalChange)&&a.q15EmptySide):(a.q15EmptySide&&a.hitOpen&&nativePass&&row.longitudinalChange);
    const q18Def=a.q17?.q18?(row.defendOutcome==='held'&&!a.lost):(a.hitOpen&&a.forceObserved&&a.q14Force&&a.q14Force.metrics&&a.q14Force.metrics.substantive&&row.held);
    if(defense?!q18Def:!q18Pass)return;
    const toPos=(r.standings().find(x=>x.id===c.id)||{}).pos??null;
    if(!defense&&(a.fromPos==null||toPos==null||toPos>=a.fromPos))return;
    if(a.q17&&defense&&!isR5B(r)&&(a.fromPos==null||toPos!==a.fromPos))return;
    Q.highlighted[key]=true;
    const high={kind:a.kind,route:a.route,targetId:a.targetId,windowId:a.id,fromPos:a.fromPos,toPos,
      grade:a.grade||'Perfect',physicalOnly:true,gapM:row.actualEndGapM,held:row.held,trajectoryAudit:Object.assign({},audit),
      nativeOnTrackPass:!defense,forceObserved:defense&&!!a.forceObserved,choice:a.choice,
      forceMetrics:defense&&a.q14Force&&a.q14Force.metrics?Object.assign({},a.q14Force.metrics):null};
    row.q15Highlight=high;Q.lastHighlight=high;r._ev('q15_highlight',high);
  }

  // Q18 unified intent-to-execution duel + 3 designated loopB overtaking zones + dynamic 3-route planner.
  // This module never writes poses, velocities, travelled distance or standings.
  function q17Enabled(r){return !!r&&r.spec.q17===true&&q16Enabled(r);}
  const Q18_ZONES=Object.freeze([
    Object.freeze({id:'OZ_DRS',type:'drs',name:'直道尾段 · DRS',short:'直道区',icon:'⚡',color:'#38bdf8',s0:45,s1:115,tip:'观察尾流与净空'}),
    Object.freeze({id:'OZ_MULTI',type:'multi',name:'复合弯道 · S弯',short:'复合弯',icon:'〰',color:'#34d399',s0:235,s1:272,tip:'多线路博弈'}),
    Object.freeze({id:'OZ_BRAKE',type:'braking',name:'重制动区前 · 入弯',short:'重制动',icon:'🔥',color:'#f87171',s0:325,s1:372,tip:'入弯净空与出弯取舍'})
  ]);
  const zoneK = r => r.spec.q18_r11 === true && r.T && r.T.id !== 'loopB' && r.T.TOTAL ? r.T.TOTAL / 422.3 : 1;   // Q18 R11 only (loopGP): zones defined on loopB stations, scaled; loopB untouched (no float perturbation)
  function q18ZoneAt(r,s){ const zk = zoneK(r); if (zk !== 1) s = s / zk;
    const sn=r.T.norm(s);
    for(const z of Q18_ZONES){if(sn>=z.s0&&sn<=z.s1)return {inZone:true,zone:z,distM:0};}
    let best=null;
    for(const z of Q18_ZONES){
      const d=r.T.fwd(sn,z.s0);
      if(d>0&&d<=50&&(!best||d<best.distM))best={inZone:false,approach:true,zone:z,distM:d};
    }
    return best||{inZone:false,approach:false,zone:null,distM:null};
  }
  function q18ZoneStep(r){
    if(!q17Enabled(r)||!r.q11||!r.q11.q18Zone)return;
    const zst=r.q11.q18Zone,c=r.player(),lap=Math.max(1,r.lapOf(c)||1);
    const info=q18ZoneAt(r,c.s);
    if(info.inZone){
      const prevId=zst.state==='inside'&&zst.zone?zst.zone.id:null;
      const rd=r.q11.q16?.ready;
      const avail=rd&&rd.routes?['inner','middle','outer'].filter(k=>rd.routes[k]?.safe).length:0;
      if(prevId!==info.zone.id){
        zst.attempted=false;zst.result=null;zst.totalZoneEntries++;
        if(!zst.lapZones[lap])zst.lapZones[lap]=[];
        if(!zst.lapZones[lap].includes(info.zone.id))zst.lapZones[lap].push(info.zone.id);
        r._ev('q18_zone_enter',{zoneId:info.zone.id,name:info.zone.name,kind:info.zone.kind,color:info.zone.color,availCount:avail,lap,simT:r.t});
      }
      zst.state='inside';zst.zone=info.zone;zst.distM=0;zst.availRoutes=avail;zst.availCount=avail;
    } else {
      if(zst.state==='inside'&&zst.zone){
        const prevZ=zst.zone;
        zst.state='exit';zst.untilT=r.t+2.2;
        const activeCrossing=!!(r.q11.active&&r.q11.active.kind!=='defend');
        if(!zst.result)zst.result=activeCrossing?'in_progress':zst.attempted?'fail':'none';
        r._ev('q18_zone_exit',{zoneId:prevZ.id,name:prevZ.name,kind:prevZ.kind,color:prevZ.color,result:zst.result,lap,simT:r.t});
      } else if(zst.state==='exit'&&r.t>=zst.untilT){
        zst.state='none';zst.zone=null;zst.result=null;
      }
      if(zst.state!=='exit'){
        if(info.approach){
          const prevWarn=zst.state==='approach'&&zst.zone?zst.zone.id:null;
          zst.state='approach';zst.zone=info.zone;zst.distM=info.distM;zst.availRoutes=0;zst.availCount=0;
          if(prevWarn!==info.zone.id){
            r._ev('q18_zone_warn',{zoneId:info.zone.id,name:info.zone.name,kind:info.zone.kind,color:info.zone.color,distM:+info.distM.toFixed(1),lap,simT:r.t});
          }
        }
        else {zst.state='none';zst.zone=null;zst.distM=null;zst.availRoutes=0;zst.availCount=0;}
      }
    }
  }
  function q17Limits(){
    const t=M2.q17Tune&&M2.q17Tune.current?M2.q17Tune.current():{};
    const bounded=(v,d,a,b)=>clamp(Number.isFinite(v)?v:d,a,b);
    return {rangeM:bounded(t.rangeM,26,18,28),gapS:1.50,latchS:bounded(t.latchS,.8,.6,1.0)};
  }
  function q17Zone(r,c){const local=q15Zone(r,c);if(local)return local;
    const next=r.T.prims.filter(p=>p.kind==='A').map(p=>({p,d:r.T.fwd(c.s,p.s0)})).sort((a,b)=>a.d-b.d)[0];
    return next?{p:r.T.primAt(r.T.norm(c.s)),corner:next.p,context:'straight',eta:0,d:next.d}:null;
  }
  const copy17=x=>x==null?x:JSON.parse(JSON.stringify(x));
  function q17Ev(r,type,a,data){
    if((type==='q17_latch'||type==='q17_latch_clear')&&(r.r11&&r.r11.r12&&r.r11.mode==='drive'))return;   // Q18 R12: silent in drive mode
    r._ev(type,Object.assign({q17:true,windowId:a&&a.id||null,targetId:a&&a.targetId||null,
      simT:r.t,tick:r.k,physicalOnly:true},data||{}));
  }
  function q17RiskRoutes(P){
    const out={};for(const side of ['inner','middle','outer']){const R=P.routes[side];if(!R)continue;out[side]={name:R.name,label:R.label,
      actionTitle:R.actionTitle||R.label||'',actionSub:R.actionSub||R.tradeoff||'',screenSide:R.screenSide||'',cornerDir:R.cornerDir||'',
      present:R.present!==false,duplicate:!!R.duplicate,tradeoff:R.tradeoff||'',color:R.color||'#f8fafc',safe:R.safe,failReason:R.failReason||null,risk:R.risk,riskLabel:R.riskLabel,riskReasons:R.riskReasons.slice(),lat:R.lat,
      previewStatus:R.previewStatus,requiresReversal:R.requiresReversal,previewKnots:copy17(R.previewKnots||R.knots)};}return out;
  }
  function q17Plan(r,c,o,kind,z,base,P){
    const t0=typeof performance!=='undefined'?performance.now():0;
    const edge=P.constraints.maxLat,sg=base.cornerSign||1,width=P.constraints.minSeparationM;
    const cornerDir=sg>0?'left':'right';
    const closing=kind==='defend'?o.v-c.v:c.v-o.v;
    const Rres=resources(r,c);
    const curGapM=trackGap(r,c,o);
    const nearbyFacts=q18R4NearbyFacts(r);
    const targetFact=nearbyFacts.cars.find(x=>x.id===o.id);
    const defendAlongside=kind==='defend'&&!!(targetFact&&targetFact.alongside);
    P.defendAlongside=defendAlongside;
    P.cornerSign=sg;P.cornerDir=cornerDir;
    P.alongsideSide=defendAlongside?targetFact.side:null;
    // Build 3rd dynamic route: middle / standard racing line (white).
    // For attack/counter, switchback/middle is ONLY valid when rival leaves a genuine crossover/center corridor.
    const rivalOffCenter=Math.abs(o.lat)>=0.45;
    const nearCorner=!!(z&&(z.context==='braking'||z.context==='approach'||(Number.isFinite(z.d)&&z.d<75)));
    const midTarget=kind==='defend'?(defendAlongside?clamp(c.lat,-edge*.82,edge*.82):clamp(c.lat*.65,-edge*.55,edge*.55)):
      (rivalOffCenter?(nearCorner?clamp(-Math.sign(o.lat)*Math.min(edge*.42,0.58),-edge*.65,edge*.65):0):clamp(o.lat>=0?o.lat-width-.08:o.lat+width+.08,-edge*.72,edge*.72));
    const midSafe=kind==='defend'?(defendAlongside?Math.abs(midTarget-o.lat)>=M2.CAR_BODY.width+.18:Math.abs(curGapM)>M2.CAR_BODY.length+.4):
      (Math.abs(midTarget-o.lat)>=width-.05&&corridorFree(r,c,midTarget,Q15_RULES.clearanceM*.85));
    const isSwitchback=kind!=='defend'&&rivalOffCenter&&nearCorner;
    P.routes.middle={name:r6Level(r)>=3?(kind==='defend'?'hold_line':'corridor_middle'):kind==='defend'?'center_hold':(isSwitchback?'switchback_exit':'center_slip'),safe:midSafe,lat:midTarget,
      knots:[[0,clamp(c.lat,-edge,edge)],[.40,clamp((c.lat+midTarget)*.5,-edge,edge)],[1,midTarget]],
      returnLat:midTarget,shoulderLat:midTarget,switchCommitted:false,requiresReversal:false,
      previewKnots:null,conditionalFromU:null,previewStatus:midSafe?'released':'blocked',
      separationM:width,opponentLat:o.lat,color:'#f8fafc'};
    const startLat=clamp(c.lat,-edge,edge);
    P.routes.middle.knots=[[0,startLat],[.45,startLat+(midTarget-startLat)*.72],[.80,midTarget],[1,midTarget]];
    for(const side of ['inner','middle','outer']){
      const R=P.routes[side],sign=side==='inner'?sg:side==='outer'?-sg:0;
      if(kind!=='defend'&&side!=='middle'){
        const apex=clamp(o.lat+sign*(width+.12),-edge,edge);
        const mid=startLat+(apex-startLat)*.72;
        R.lat=apex;R.shoulderLat=mid;R.returnLat=apex;
        R.knots=[[0,startLat],[.45,mid],[.80,apex],[1,apex]];
        R.previewKnots=copy17(R.knots);
        R.conditionalFromU=null;R.sameSideS=false;R.requiresReversal=false;R.switchCommitted=false;
        R.safe=Math.abs(apex-o.lat)>=width-.05&&corridorFree(r,c,apex,Q15_RULES.clearanceM*.85);
      } else if(side==='middle'){
        R.previewKnots=copy17(R.knots);
      } else if(kind==='defend'&&defendAlongside){
        // Already alongside: forbid moving across rival's body; only keep lines that leave car-width clearance.
        const crossesRival=(o.lat-c.lat)*(o.lat-R.lat)<=0;
        if(crossesRival||Math.abs(R.lat-o.lat)<M2.CAR_BODY.width+.22){
          R.safe=false;
        }
      }
      const screenSide=side==='middle'?'中路':(sign>0?(side==='inner'?'左内':'左外'):(side==='inner'?'右内':'右外'));
      R.screenSide=screenSide;R.cornerDir=cornerDir;
      R.color=side==='inner'?'#ff4d4f':side==='outer'?'#38b6ff':'#f8fafc';
      if(kind==='defend'){
        R.label=side==='inner'?'护内':side==='outer'?'留外':'保线';
        R.actionTitle=side==='inner'?'护内 · 守入口':side==='outer'?'留外 · 守走线':'保线 · 守出口';
        R.tradeoff=side==='inner'?'封内侧入弯 · 出弯偏紧':side==='outer'?'避内侧拥挤 · 让出内缝':'保常规线 · 守出弯动量';
        R.actionSub=R.tradeoff;
      } else {
        R.label=side==='inner'?'内线':side==='outer'?'外线':(isSwitchback?'反切':'中路');
        R.actionTitle=side==='inner'?'抢内 · 先占弯心':side==='outer'?'留外 · 保出弯':(isSwitchback?'反切 · 出口再争':'中路 · 顺势抽头');
        const lowEn=Rres.energyPct<0.20, lowGrip=Rres.grip<0.68;
        R.tradeoff=side==='inner'?(lowEn?'低电无推 · 靠晚刹抢位':'制动更晚 · 抢弯心占位'):
          side==='outer'?(lowGrip?'外线抓地偏紧 · 线更长':lowEn?'低电 · 靠外线保弯速':'线更长 · 拼出弯速度'):
          (isSwitchback?'等前车顶宽 · 出口再争':'中路空当 · 保持动量');
        R.actionSub=R.tradeoff;
      }
      const reasons=[];let failReason=null;
      if(!R.safe){reasons.push(defendAlongside?'alongside_leave_space':'occupied_corridor');failReason=defendAlongside?'已并排·须留空间':'空间不足';}
      if(kind!=='defend'&&R.safe&&side==='outer'&&closing<-1.2&&Rres.energyPct<.35){
        reasons.push('speed_delta_low');R.safe=false;failReason='速度差不够';
      }
      if(Rres.grip<.68)reasons.push('low_grip');
      if(Math.abs(trackGap(r,c,o))<M2.CAR_BODY.length+1&&Math.abs(c.lat-o.lat)<width)reasons.push('close_sweep');
      R.failReason=failReason;
      R.risk=!R.safe?'high':reasons.length?'medium':'low';
      R.riskLabel=!R.safe?('不可行 · '+(failReason||'空间不足')):(R.actionSub||'可行');
      R.riskReasons=reasons;R.previewStatus=R.safe?'released':'blocked';
      R.present=kind==='defend'&&defendAlongside?R.safe:true;
      R.duplicate=false;
    }
    // Q18-R2: Dynamic 0–3 genuine candidates — never pad a 3rd route if middle overlaps inner/outer.
    if(kind!=='defend'&&P.routes.middle){
      const M=P.routes.middle,I=P.routes.inner,O=P.routes.outer;
      const dupInner=I&&I.safe&&Math.abs(M.lat-I.lat)<0.50;
      const dupOuter=O&&O.safe&&Math.abs(M.lat-O.lat)<0.50;
      const noCrossoverNeed=!rivalOffCenter&&I&&O&&(I.safe||O.safe);
      if(dupInner||dupOuter||noCrossoverNeed){
        M.present=false;M.duplicate=dupInner||dupOuter;M.safe=false;M.previewStatus='blocked';
        M.failReason=dupInner||dupOuter?'与主线重合':'无交叉反切空间';M.risk='high';M.riskLabel='不可行 · '+M.failReason;
      }
    }
    const primaryBlocked=['inner','outer','middle'].map(k=>P.routes[k]).find(R=>R&&R.present!==false&&!R.safe&&R.failReason);
    P.primaryRejectReason=primaryBlocked?primaryBlocked.failReason:'空间不足';
    if(r._q18Perf&&typeof performance!=='undefined'){
      const dt=Math.max(0,performance.now()-t0);
      r._q18Perf.routeCalcCount++;r._q18Perf.routeCalcLastMs=dt;
      r._q18Perf.routeCalcMaxMs=Math.max(r._q18Perf.routeCalcMaxMs,dt);
      r._q18Perf.routeCalcSumMs+=dt;
    }
    P.q17=true;P.q18=true;return P;
  }
  function q17LatchClear(r,reason){
    const s=r.q11.q16,L=s.latch;if(!L)return;
    q17Ev(r,'q17_latch_clear',null,{targetId:L.targetId,reason,latchUntilT:L.untilT});s.latch=null;
  }
  function q17LatchValid(r,L){
    if(!L||r.t>L.untilT+1e-9)return false;
    const c=r.player(),o=r.cars.find(x=>x.id===L.targetId);
    if(r.phase!=='RUNNING'||r.pilot!=='driver'||r.sc||r.calm()||!legal(c)||!o||!legal(o))return false;
    // Q18-R2: Stale latch can NEVER bypass overtaking zone boundaries.
    if(L.kind!=='defend'&&!q18ZoneAt(r,c.s).inZone)return false;
    const C=q16Candidate(r,o,L.kind,q17Zone(r,c)||L.zone,L.limits);
    return !C.reason||['too_far','not_local','no_advantage','qualification_lost'].includes(C.reason)&&
      C.Q.G.aligned&&C.Q.G.forward>0&&C.Q.G.gapM>.15&&C.Q.G.actualDistanceM<=L.limits.rangeM+3&&
      !(c.out>(c.kerb||0))&&C.plan&&
      (C.plan.routes.inner.safe||C.plan.routes.outer.safe||C.plan.routes.middle?.safe);
  }
  function q17Tick(r){
    q18ZoneStep(r);
    const q=r.q11,s=q.q16;if(s.latchTick===r.k)return;s.latchTick=r.k;
    if(q.active||q.window||s.warning){q17LatchClear(r,'owned_encounter');return;}
    if(s.latch&&!q17LatchValid(r,s.latch))q17LatchClear(r,r.t>s.latch.untilT?'expired':'hard_invalid');
    const c=r.player(),z=q17Zone(r,c),o=r.cars.filter(x=>x!==c&&legal(x)&&trackGap(r,c,x)>.15)
      .sort((a,b)=>trackGap(r,c,a)-trackGap(r,c,b))[0];
    if(!o||!z||r.phase!=='RUNNING'||r.pilot!=='driver'||r.sc||r.calm()||!legal(c))return;
    const kind=q.recentLost&&q.recentLost.targetId===o.id&&r.t-q.recentLost.t<15?'counter':'attack',C=q16Candidate(r,o,kind,z);
    if(C.reason)return;
    const limits=q17Limits(),fresh=!s.latch||s.latch.targetId!==o.id||s.latch.kind!==kind;
    s.latch={targetId:o.id,kind,atT:fresh?r.t:s.latch.atT,lastValidT:r.t,untilT:r.t+limits.latchS,
      tick:r.k,limits,zone:z,routes:q17RiskRoutes(C.plan)};
    if(fresh)q17Ev(r,'q17_latch',null,{targetId:o.id,kind,limits,latchUntilT:s.latch.untilT,
      gapM:C.Q.G.gapM,actualDistanceM:C.Q.G.actualDistanceM,gapSec:C.Q.G.gapSec,routes:s.latch.routes});
  }
  function q17CommitValid(r,w,c,o){
    const G=q15Gap(r,c,o);
    if(w.kind!=='defend'&&!q18ZoneAt(r,c.s).inZone)return false;
    return legal(c)&&legal(o)&&!c.spin&&!(c.out>(c.kerb||0))&&G.aligned&&(w.kind==='defend'?G.forward<0:G.forward>0)&&
      Number.isFinite(G.gapM)&&Math.abs(G.gapM)>.15&&G.gapSec<=1.65;
  }
  function q17Commit(r,w,a,c,o){
    // Q18 P0: Unified Intent & Execution — zero waiting phase, immediate engaged execution!
    const R=a.q15.routes[a.choice];
    const neutral=isR5GradeNeutral(r);
    a.q17={version:2,q18:true,phase:R.safe?'engaged':'blocked',limits:copy17(w.limits||q17Limits()),risk:R.risk,
      riskReasons:R.riskReasons.slice(),engagedT:r.t,approachUntilT:r.t,
      completion:{complete:false,progress:0,brakeS:0,lateBrakeS:0,route:R.name},
      clearance:{safe:true,minLateralM:null,minBodyGapM:null,samples:0,blockedBy:null,reason:null},
      timingReason:neutral?'r5_grade_neutral':(a.grade==='Perfect'?'perfect_timing':'timing_good')};
    if(r.q11.q18Zone&&r.q11.q18Zone.state==='inside')r.q11.q18Zone.attempted=true;
    a.q15.audit.switchCommitted=!!R.switchCommitted;
    a.fromPos=(r.standings().find(x=>x.id===c.id)||{}).pos??null;
    a.nativeOvertakeStart=(r.overtakes||[]).length;
    a.endT=r.t+Math.max(8.5,Math.min(13.5,Math.abs(a.startGap)/1.4+5.5));
    // Immediately activate real electrical deployment + battery boost when attacking on a safe line!
    const deployDur=neutral?3.8:(a.grade==='Perfect'?4.8:3.6);
    r.q11.deployUntilT=Math.max(r.q11.deployUntilT||0,r.t+deployDur);
    r.q11.deployReservePct=0.10;
    if(a.kind!=='defend'&&R.safe&&c.en&&!c.en.lock&&c.en.E>=0.15*c.en.cap){
      if(c.en.credit&&!c.en.credit.on&&c.en.credit.left>0)r._enOtUse(c,'q18_duel');
      const bDur=neutral?3.4:(a.grade==='Perfect'?4.2:3.2);
      c.q18DuelBoostUntilT=Math.max(c.q18DuelBoostUntilT||0,r.t+bDur);
      c.q18BoostDur=bDur;
    }
    r._agentParams(c);
    q17LatchClear(r,'committed');
    if(r6Level(r)>=1){
      // The rival's plan is created from positions the moment the player CAN act (q16Step), so it normally predates the
      // key. If the press lands on that very first tick, the same position-only rule runs here; it never sees which key.
      const S6=r.q11.r6,plan=a.kind!=='defend'?r6OpponentPlan(r,c,o,'commit_tick'):null;
      if(plan&&a.q15.opponentRoute){a.q15.opponentRoute={knots:[[0,o.lat],[1,plan.destLat]],lengthM:Math.max(12,o.v*1.3),safe:true};}
      const rear=a.kind==='defend'?(w.r6Commit||S6.rear[o.id]&&S6.rear[o.id].commit||null):null;
      a.r6={planKey:plan?plan.key:null,rearCommit:rear?Object.assign({},rear):null,judge:r6Judge(r,a,c,o,plan)};
      r._ev('q18r6_commit',{windowId:a.id,targetId:o.id,kind:a.kind,choice:a.choice,trackSide:a.q18r5TrackSide||null,
        judge:a.r6.judge,opponentPlan:plan?plan.plan:null,opponentCommitT:plan?plan.commitT:rear?rear.obsT:null,
        opponentPlanBeforePress:plan?plan.commitT<r.t-1e-9:null,rearCommit:a.r6.rearCommit,control:r6ControlVars(r),physicalOnly:true});
    }
    q17Ev(r,'q17_commit',a,{kind:a.kind,grade:a.grade,choice:a.choice,risk:R.risk,riskReasons:R.riskReasons,
      limits:a.q17.limits,routes:q17RiskRoutes(a.q15),actualDistanceM:q15Gap(r,c,o).actualDistanceM,
      phase:a.q17.phase,sourceKey:w.commitSourceKey});
    const G=q15Gap(r,c,o);
    q17Ev(r,'q17_engage',a,{kind:a.kind,grade:a.grade,choice:a.choice,risk:R.risk,
      riskReasons:R.riskReasons,phase:a.q17.phase,gapM:G.gapM,actualDistanceM:G.actualDistanceM,
      gapSec:G.gapSec,fromPos:a.fromPos,route:a.route,hitOpen:a.hitOpen,routeSafe:R.safe,routes:q17RiskRoutes(a.q15),
      anchor:{s:a.q15.anchor.s,dist:a.q15.anchor.dist,lat:a.q15.anchor.lat},lengthM:a.q15.lengthM,knots:copy17(R.knots),
      opponentAnchor:copy17(a.q15.opponentAnchor),opponentKnots:copy17(a.q15.opponentRoute.knots),constraints:copy17(a.q15.constraints)});
  }
  function q17TryEngage(r,a,c,o){
    if(a.q17&&a.q17.engagedT!=null)return true;
    const z=q17Zone(r,c),Q=q15Qualify(r,c,o,a.kind,z),G=Q.G;
    const P=q15Plan(r,c,o,a.kind,Object.assign({},z,{corner:r.T.prims.find(p=>p.id===a.q14.cornerId)||z.corner}),a.q14);
    const R=P.routes[a.choice],S=a.q17;
    if(a.choice==='outer')P.lengthM=clamp(c.v*4.5,48,82);
    a.q15=P;a.lat=R.safe?R.lat:c.lat;a.targetLane=o.lat;
    a.q15EmptySide=R.safe&&a.kind!=='defend';a.hitOpen=a.kind==='defend'?a.choice===a.q14.opponentLine:R.safe;
    a.q14.hitOpen=a.hitOpen;a.q15Blocked=P.blocked=!R.safe;
    const sign=a.choice==='outer'?-a.q14.cornerSign:a.q14.cornerSign;
    P.audit={startLat:c.lat,lastLat:c.lat,maxAway:c.lat*sign,startAway:c.lat*sign,
      excursionM:0,reversalM:0,totalLateralM:0,switchCommitted:!!R.switchCommitted};
    a.fromPos=(r.standings().find(x=>x.id===c.id)||{}).pos??null;
    a.startGap=Q.G.gapM;a.crossed=false;a.heldSinceT=null;
    a.nativeOvertakeStart=(r.overtakes||[]).length;
    S.phase=R.safe?'engaged':'blocked';S.engagedT=r.t;S.risk=R.risk;S.riskReasons=R.riskReasons.slice();
    if(!R.safe){P.blockedReason='opponent_sealed';P.blockedT=r.t;}
    // Release only the defending outer preview, after checking that same
    // candidate with the unchanged native dynamic sweep/third-car gate.
    // A rejected preview remains distinct from the actual shoulder route.
    if(a.kind==='defend'&&a.choice==='outer'&&R.safe&&R.previewKnots){
      const pending={...a,q15:{...P,routes:{...P.routes,outer:{...R,
        knots:copy17(R.previewKnots),lat:R.returnLat}}}};
      const clear=q17Clearance(r,pending,c,o,q15RouteLat(pending,'outer',0),false);
      if(clear.safe&&!clear.yielding){
        R.knots=copy17(R.previewKnots);R.lat=R.returnLat;R.switchCommitted=true;
        R.conditionalFromU=null;P.audit.switchCommitted=true;a.lat=R.lat;
      }
    }
    a.endT=r.t+Math.max(6,P.lengthM/Math.max(5,c.v)+4);
    r.q11.deployUntilT=r.t+a.deployS; r._agentParams(c);
    q17Ev(r,'q17_engage',a,{kind:a.kind,grade:a.grade,choice:a.choice,risk:S.risk,
      riskReasons:S.riskReasons,phase:S.phase,gapM:Q.G.gapM,actualDistanceM:Q.G.actualDistanceM,
      gapSec:Q.G.gapSec,fromPos:a.fromPos,route:a.route,hitOpen:a.hitOpen,routeSafe:R.safe,routes:q17RiskRoutes(P),
      anchor:{s:P.anchor.s,dist:P.anchor.dist,lat:P.anchor.lat},lengthM:P.lengthM,knots:copy17(R.knots),
      opponentAnchor:copy17(P.opponentAnchor),opponentKnots:copy17(P.opponentRoute.knots),constraints:copy17(P.constraints)});
    return true;
  }
  function q17Clearance(r,a,c,o,lat,record=true){
    const P=a.q15,S=a.q17,body=M2.CAR_BODY,margin=P.constraints.minSeparationM,
      u=clamp((c.dist-P.anchor.dist)/P.lengthM,0,1),goal=P.routes[a.choice].lat;
    let reason=null,blockedBy=null,minLat=Infinity,minBody=Infinity,yielding=false;
    for(const x of r.cars){if(x===c||!legal(x))continue;
      const g=trackGap(r,c,x);if(!Number.isFinite(g))continue;
      if(a.q17.q18&&a.kind!=='defend'&&x===o&&g<-body.length*.40)continue;
      const horizons=a.q17.q18?[0,.12,.25]:[0,.12,.3,.6];
      for(const t of horizons){
        const long=g+(x.v-c.v)*t;
        if(Math.abs(long)>body.length+(a.q17.q18?.28:.45))continue;
        const desired=q15RouteLat(a,a.choice,u+c.v*t/P.lengthM);
        const slew=Math.max(a.q17.q18?3.4:.4,(c.agent.ctl.lane_rate||2))*t;
        const own=t===0?c.lat:c.lat+clamp(desired-c.lat,-slew,slew);
        // The selected opponent is commanded to maintain its own reserved
        // corridor; noisy corner latV is not a fictitious second defense move.
        // Q18 R6: the target is no longer commanded to stay put, so its real lateral velocity is projected like any other car.
        const rival=x===o&&r6Level(r)<1?x.lat:x.lat+clamp((x.latV||0)*t,-.6,.6);
        const sep=Math.abs(own-rival),heading=Math.abs(Math.sin(x.th-c.th));
        const projectedWidth=body.width+body.length*heading*.5;
        minLat=Math.min(minLat,sep);minBody=Math.min(minBody,sep-projectedWidth);
        const crossing=(x.lat-c.lat)*(x.lat-desired)<0;
        if(x===o&&a.kind!=='defend'&&sep<margin&&Math.abs(lat-x.lat)<margin&&Math.abs(goal-x.lat)<margin&&Math.abs(g)<body.length+.35){
          if(Math.abs(goal-P.opponentRoute.knots[1][1])>=margin&&Math.abs(g)>body.length+.15){yielding=true;blockedBy=x.id;break;}
          if(a.q17.q18&&r.t-(a.q17.engagedT||0)<0.45&&Math.abs(g)>body.length){yielding=true;blockedBy=x.id;break;}
          reason='opponent_sealed';blockedBy=x.id;break;
        }
        if(sep<projectedWidth+(a.q17.q18?.05:.10)||crossing&&sep<margin){
          if(x===o&&Math.abs(goal-P.opponentRoute.knots[1][1])>=margin&&Math.abs(g)>body.length+.15){
            yielding=true;blockedBy=x.id;break;
          }
          if(a.q17.q18&&x===o&&Math.abs(g)>body.length+.05&&Math.abs(goal-x.lat)>=body.width+.14){
            yielding=true;blockedBy=x.id;break;
          }
          reason=x===o?'unsafe_sweep':'third_car';blockedBy=x.id;break;
        }
        if(x===o&&sep<margin&&Math.abs(lat-x.lat)<margin&&Math.abs(goal-x.lat)<margin){
          // Real destination intrusion blocks. Merely being behind and still
          // developing the outward line calls for lift, never permanent cancel.
          if(Math.abs(goal-P.opponentRoute.knots[1][1])>=margin&&Math.abs(g)>body.length+.15){yielding=true;blockedBy=x.id;break;}
          if(a.q17.q18&&r.t-(a.q17.engagedT||0)<0.45&&Math.abs(g)>body.length){yielding=true;blockedBy=x.id;break;}
          if(a.q17.q18&&a.kind==='defend'){yielding=true;blockedBy=x.id;break;}
          if(a.q17.q18&&Math.abs(g)>body.length*.45){reason='unsafe_sweep';blockedBy=x.id;break;}
          reason='opponent_sealed';blockedBy=x.id;break;
        }
      }
      if(reason)break;
    }
    const row={safe:!reason,yielding:!reason&&yielding,minLateralM:Number.isFinite(minLat)?minLat:null,
      minBodyGapM:Number.isFinite(minBody)?minBody:null,samples:S.clearance.samples+1,blockedBy,
      reason:reason|| (yielding?'longitudinal_yield':null)};
    if(!record)return row; // Candidate probing must not alter live clearance/events.
    S.clearance=row;
    if(S.lastClearanceSafe!==row.safe||S.lastYielding!==row.yielding||S.lastClearanceReason!==row.reason){
      q17Ev(r,'q17_clearance',a,Object.assign({grade:a.grade,choice:a.choice,gapM:trackGap(r,c,o)},row));
      S.lastClearanceSafe=row.safe;S.lastYielding=row.yielding;S.lastClearanceReason=row.reason;
    }
    return row;
  }
  function q17Completion(r,a,c,o){
    const S=a.q17,P=a.q15,C=S.completion;if(S.engagedT==null)return;
    const dt=Math.max(0,Math.min(.05,r.t-(S.lastAuditT??r.t)));S.lastAuditT=r.t;
    if(c.ctrl&&c.ctrl.pedal==='brake')C.brakeS+=dt;
    if(c.agent.mem.q17LateBrake&&c.agent.mem.q17LateBrake.active)C.lateBrakeS+=dt;
    C.progress=P.progress;C.excursionM=P.audit.excursionM;C.reversalM=P.audit.reversalM;
    const R=P.routes[a.choice],tracking=Math.abs(c.lat-q15RouteLat(a,a.choice,P.progress));
    const g=o?trackGap(r,c,o):Infinity;
    const passedCar=a.kind!=='defend'&&a.crossed&&Number.isFinite(g)&&g<-M2.CAR_BODY.length*.85;
    const defendedCar=a.kind==='defend'&&!a.lost&&Number.isFinite(g)&&g<-M2.CAR_BODY.length*.5&&(r.t-S.engagedT>=1.0||!!a.forceObserved);
    const done=!a.q15Blocked&&!a.contact&&!(c.out>(c.kerb||0))&&
      (S.q18?(passedCar||defendedCar||(c.dist>=P.anchor.dist+P.lengthM-1e-6&&tracking<.48)):(c.dist>=P.anchor.dist+P.lengthM-1e-6&&P.progress>=1-1e-9&&tracking<.42&&(!R.requiresReversal||C.excursionM>=.65&&C.reversalM>=.8)&&!c.out));
    if(done&&!C.complete){C.complete=true;C.completedT=r.t;S.phase='completed';
      q17Ev(r,'q17_complete',a,{kind:a.kind,grade:a.grade,route:a.route,choice:a.choice,
        risk:S.risk,completion:copy17(C),clearance:copy17(S.clearance),gapM:trackGap(r,c,o)});}
  }
  const Q17_CAUSES=Object.freeze({not_engaged:'选择已记录，但未形成贴身真实交锋',high_risk_good:'高危走线 + Good 时机：未取得完整安全位置优势',
    timing_good:'Good 时机：未取得完整安全位置优势',opponent_sealed:'对手封住预选走廊，动态净空保护中止走线',
    unsafe_sweep:'横向扫掠净空不足，未跨过对手车身',third_car:'第三车侵入路线，动态净空保护中止走线',
    incomplete_route:'路线未完整完成，不能确认本次攻防成功',no_native_position_change:'未形成原生超越与真实名次改善',
    defense_not_forced:'后车未出现可验证的实际受迫减速，不能冒称防守成功',contact:'真实车身发生擦碰，本次没有无接触高光',interrupted:'车辆或赛况变化，攻防中断'});
  function q17Result(r,a,row){
    const S=a.q17,c=r.player(),toPos=(r.standings().find(x=>x.id===c.id)||{}).pos??null;
    const pass=row.nativePairOvertakes.some(x=>x.a===c.id&&x.b===a.targetId&&x.kind==='on_track');
    const pairLost=row.nativePairOvertakes.some(x=>x.a===a.targetId&&x.b===c.id&&x.kind==='on_track');
    const defend=a.kind==='defend',changed=(pass||(row.longitudinalChange&&a.startGap>0&&row.actualEndGapM!=null&&row.actualEndGapM<-M2.CAR_BODY.length*.8))&&a.fromPos!=null&&toPos!=null&&toPos<=a.fromPos;
    const lv6=r6Level(r),D6=a.r6d||null;
    // Q18 R6 P1: "forced" is the rival's own native brake / lift while directly behind the player; never a scripted cap.
    const forced=lv6>=2&&defend?!!(D6&&(D6.forcedBrakeS>=R6_RULES.forcedBrakeS||D6.forcedLiftS>=R6_RULES.forcedLiftS)):
      !!(a.forceObserved&&a.q14Force&&a.q14Force.metrics&&a.q14Force.metrics.substantive);
    // Q18-R2 honest 4-way defense outcome attribution: held / alongside / overtaken / threat_cleared.
    // Only report "对手被迫收油" when native substantive braking was actually observed.
    // Rival backing off naturally or pitting is 'threat_cleared', never credited as active defense win.
    const oNow=r.cars.find(x=>x.id===a.targetId);
    const endGap=row.actualEndGapM;
    const r5B=isR5B(r);
    // Explicit R5 Variant B physical alongside check (matching M2.Q18R4.nearbyFacts: longitudinal + lateral + heading aligned).
    const physAlongside=(()=>{
      if(!oNow||!legal(oNow)||endGap==null)return {yes:false,side:null,latDiffM:null};
      const ang=Math.atan2(Math.sin(oNow.th-c.th),Math.cos(oNow.th-c.th));
      if(Math.abs(ang)>Q18R4_THRESHOLDS.alignedRad)return {yes:false,side:null,latDiffM:null};
      const latDiff=oNow.lat-c.lat, absLat=Math.abs(latDiff), absGap=Math.abs(endGap);
      const yes=absGap<=Q18R4_THRESHOLDS.alongsideLongM&&absLat>=Q18R4_THRESHOLDS.alongsideLatMinM&&absLat<=Q18R4_THRESHOLDS.alongsideLatMaxM;
      const side=latDiff>Q18R4_THRESHOLDS.sideDeadbandM?'left':latDiff<-Q18R4_THRESHOLDS.sideDeadbandM?'right':'center';
      return {yes,side,latDiffM:latDiff};
    })();
    let defendOutcome=null;
    let thirdCarPosDrop=false;
    if(defend){
      // Explicit native rule fix in R5 Variant B:
      // (1) CE1 fix: overtaken is strictly pair-specific vs targetId, NEVER triggered by a 3rd car changing overall standings.
      // (2) CE2 fix: stillAlongside requires physical lateral separation + longitudinal overlap + heading alignment, matching nearbyFacts.
      const overtaken=r5B?!!(a.lost||pairLost||(endGap!=null&&endGap>0.3)):!!(a.lost||(endGap!=null&&endGap>0.3)||(a.fromPos!=null&&toPos!=null&&toPos>a.fromPos));
      thirdCarPosDrop=r5B&&!overtaken&&a.fromPos!=null&&toPos!=null&&toPos>a.fromPos;
      const stillAlongside=r5B?(!overtaken&&physAlongside.yes):(!overtaken&&endGap!=null&&Math.abs(endGap)<=M2.CAR_BODY.length*1.05);
      const rivalNaturalExit=!overtaken&&!stillAlongside&&!forced&&(!!(oNow&&(oNow.pit||oNow.crash||oNow.finished))||!oNow||(endGap!=null&&endGap<-Math.max(8.5,c.v*0.80)&&Math.abs(a.startGap)>M2.CAR_BODY.length+1.2));
      defendOutcome=overtaken?'overtaken':stillAlongside?'alongside':rivalNaturalExit?'threat_cleared':'held';
      row.defendOutcome=defendOutcome;
      row.forcedRivalLift=forced;
      if(r5B){row.thirdCarPosDrop=thirdCarPosDrop;row.endAlongside=physAlongside.yes;row.endAlongsideSide=physAlongside.side;row.endLatDiffM=physAlongside.latDiffM;}
    }
    // Q18 R6 P1: "still ahead" is not a defense win unless the rival was observed to brake / lift because of us.
    const defOk=r5B?(defendOutcome==='held'&&!a.contact&&(lv6<2||forced)):(S.q18?(defendOutcome==='held'&&!a.contact&&a.fromPos!=null&&toPos!=null&&toPos<=a.fromPos):(forced&&row.held&&a.fromPos===toPos));
    const atkOk=S.q18?(changed&&!a.contact):(S.completion.complete&&changed&&row.longitudinalChange);
    const qualified=S.engagedT!=null&&(S.q18?true:!a.q15Blocked)&&(defend?defOk:atkOk);
    const sideWord=a.choice==='inner'?'内线':a.choice==='outer'?'外线':'中线';
    const actWord=a.q15&&a.q15.routes&&a.q15.routes[a.choice]&&a.q15.routes[a.choice].label?a.q15.routes[a.choice].label:sideWord;
    if(qualified){
      row.success=true;row.outcome='won';
      row.causeText=defend?(forced?'守住 · 对手收回':'守住 · 稳住线路'):(actWord+'完成真实超越');
    }
    if(!qualified){
      row.success=false;
      if(defend){
        row.outcome=defendOutcome==='overtaken'?'lost':defendOutcome==='threat_cleared'?'threat_cleared':defendOutcome==='alongside'?'alongside':'no_change';
      } else if(row.outcome==='won')row.outcome='no_change';
    }
    if(row.success){
      if(defend)r.q11.defendWins=(r.q11.defendWins||0)+1;
      else r.q11.overtakeWins=(r.q11.overtakeWins||0)+1;
    }
    if(r.q11.q18Zone&&(r.q11.q18Zone.state==='inside'||r.q11.q18Zone.state==='exit')){
      r.q11.q18Zone.result=row.success?'success':'failed';
    }
    const reason=row.success?null:row.outcome==='interrupted'?'interrupted':S.engagedT==null?'not_engaged':a.contact?'contact':
      a.q15Blocked?(a.q15.blockedReason||'opponent_sealed'):(!isR5GradeNeutral(r)&&a.grade==='Good')?(S.risk==='high'?'high_risk_good':'timing_good'):
      !S.completion.complete?'incomplete_route':defend&&!forced?'defense_not_forced':'no_native_position_change';
    S.failureReason=reason;S.failureText=reason?Q17_CAUSES[reason]||reason:null;
    if(defend&&!row.success){
      const exitContext=!!(a.q15&&a.q15.progress>=0.65);
      row.causeText=defendOutcome==='overtaken'?(exitContext?'被超越 · 出弯失位':'被超越 · 失位'):defendOutcome==='alongside'?'并排延续 · 保持线路':defendOutcome==='threat_cleared'?'威胁解除 · 后车退开':(S.failureText||'未能确认守位');
    }
    row.q17=copy17(S);row.q17.fromPos=a.fromPos;row.q17.toPos=toPos;row.q17.nativePositionChange=changed;
    if(defend){row.defendOutcome=defendOutcome;row.forcedRivalLift=forced;row.q17.defendOutcome=defendOutcome;row.q17.forcedRivalLift=forced;}
    if(a.q18Track)row.q18Track=Object.assign({},a.q18Track);
    if(reason&&!defend){
      row.causeText=a.q15Blocked?(sideWord+'被封 · 收手'):S.failureText;
    }
    if(r5B){
      const dirWord=a.q18r5TrackSide==='left'?'左侧':a.q18r5TrackSide==='right'?'右侧':sideWord;
      const tgtLabel=a.targetId||'原对手';
      let r5Outcome='target_lost', r5Title='未分出结果', r5Reason=row.causeText||'车距未拉开，保持节奏';
      if(!defend&&row.success){
        r5Outcome='overtake_completed';r5Title='超越完成';r5Reason='已通过'+dirWord+'完成对 '+tgtLabel+' 的真实超越';
      }else if(defend&&row.success){
        r5Outcome='defend_held';r5Title=thirdCarPosDrop?'守住原对手 · 另车越位':'守住位置';
        r5Reason=thirdCarPosDrop?(tgtLabel+' 仍在身后（另车改写总名次 P'+a.fromPos+'→P'+toPos+'）'):(forced?tgtLabel+' 受迫收油，威胁消退':'稳住线路，'+tgtLabel+' 未能越过');
      }else if(a.q15Blocked){
        r5Outcome='corridor_sealed';r5Title=dirWord+'收窄 · 已收手';
        r5Reason=a.q15.blockedReason==='third_car'?'第三车占住走廊，动态净空保护安全中止':(tgtLabel+' 封住'+dirWord+'走廊，已安全收手');
      }else if((defend&&defendOutcome==='alongside')||(!defend&&!row.success&&physAlongside.yes)){
        const asSide=physAlongside.side==='left'?'左侧':physAlongside.side==='right'?'右侧':'';
        r5Outcome='still_alongside';r5Title=asSide+'仍在并排';r5Reason='与 '+tgtLabel+' 仍在'+asSide+'并排，继续保持线路';
      }else if(defend&&defendOutcome==='overtaken'){
        r5Outcome='overtaken';r5Title='被反超';r5Reason=tgtLabel+' 已完成超越，注意下一段反击';
      }else if(row.outcome==='interrupted'||(defend&&defendOutcome==='threat_cleared')||!oNow||!legal(oNow)){
        r5Outcome='target_lost';r5Title=defend&&defendOutcome==='threat_cleared'?'威胁解除':'交锋中断';
        r5Reason=defend&&defendOutcome==='threat_cleared'?(tgtLabel+' 已退开或进站，威胁自然解除'):(row.causeText||'车辆或赛况变化，交锋中止');
      }else if(a.contact){
        r5Outcome='target_lost';r5Title='发生擦碰';r5Reason='与 '+tgtLabel+' 发生车身接触，未能干净完成';
      }else{
        r5Outcome='target_lost';r5Title='未分出结果';
        r5Reason=endGap!=null&&Number.isFinite(a.startGap)&&endGap<a.startGap-0.4?('对 '+tgtLabel+' 缩进 '+(a.startGap-endGap).toFixed(1)+'m，但尚未完全越过'):('未能越过 '+tgtLabel+'，保持当前节奏');
      }
      row.r5Outcome=r5Outcome;row.r5Title=r5Title;row.r5Reason=r5Reason;row.trackSide=a.q18r5TrackSide||null;
      row.causeText=r5Reason;
      if(row.q17){row.q17.r5Outcome=r5Outcome;row.q17.r5Title=r5Title;row.q17.r5Reason=r5Reason;row.q17.thirdCarPosDrop=thirdCarPosDrop;}
    }
    if(lv6>=1&&r.q11.r6){
      r6Settle(r,a,row,{forced,defendOutcome,toPos});
      r._ev('q18r6_result',{windowId:a.id,targetId:a.targetId,kind:a.kind,choice:a.choice,trackSide:a.q18r5TrackSide||null,level:lv6,
        success:row.success,r5Outcome:row.r5Outcome,title:row.r5Title,fact:row.r6Fact||null,columns:row.r6Columns,
        opponent:row.opponent,thirdCarPassedBy:row.thirdCarPassedBy||[],control:row.control,physicalOnly:true});
    }
    q17Ev(r,'q17_result',a,{kind:a.kind,grade:a.grade,choice:a.choice,risk:S.risk,riskReasons:S.riskReasons,
      success:row.success,outcome:row.outcome,failureReason:reason,causeText:row.causeText,engagedT:S.engagedT,
      defendOutcome:defend?defendOutcome:null,forcedRivalLift:defend?forced:false,
      ...(r5B?{r5Outcome:row.r5Outcome,r5Title:row.r5Title,r5Reason:row.r5Reason,thirdCarPosDrop,trackSide:row.trackSide}:{}),
      fromPos:a.fromPos,toPos,nativePositionChange:changed,completion:copy17(S.completion),clearance:copy17(S.clearance),contact:a.contact});
  }
  function q17Control(r,c,ctrl){
    const a=r.q11&&r.q11.active,mem=c.agent&&c.agent.mem;
    if(!q17Enabled(r)||!a||!a.q17||!mem||!c.isPlayer)return ctrl;
    mem.q17LateBrake={active:false};
    if(a.q17.engagedT!=null&&!a.q15Blocked&&a.q17.clearance.yielding){
      const o=r.cars.find(x=>x.id===a.targetId),g=o?trackGap(r,c,o):Infinity;
      if(a.q17.q18){
        // Q18: 仅在真正逼近防追尾距离且横向尚未错开时才短促收油/轻点刹，避免误刹车毁掉超车动量
        const latClr=o?Math.abs(c.lat-o.lat):9;
        if(o&&g>0&&g<M2.CAR_BODY.length+.35&&latClr<M2.CAR_BODY.width+.14&&c.v>o.v+.45){
          return Object.assign({},ctrl,{pedal:'brake',bv:0.22,tv:undefined});
        }
        if(o&&g>0&&g<M2.CAR_BODY.length+.65&&latClr<M2.CAR_BODY.width+.10&&ctrl.pedal==='throttle'){
          return Object.assign({},ctrl,{pedal:'coast',tv:undefined});
        }
      } else {
        if(o&&g>0&&c.v>Math.max(3,o.v-.25)){
        const force=mem.q15Safety&&mem.q15Safety.brakeForce||c.P.brake_max*.35;
        return Object.assign({},ctrl,{pedal:'brake',bv:clamp(force/c.P.brake_max,.1,1),tv:undefined});
      }
      if(ctrl.pedal==='throttle')return Object.assign({},ctrl,{pedal:'coast',tv:undefined});
      }
    }
    if(a.q17.phase!=='engaged'||a.kind==='defend'||a.choice!=='inner'||(a.grade!=='Perfect'&&a.grade!=='Good'&&!(isR5GradeNeutral(r)&&a.grade==='Standard'))||a.q15Blocked||a.contact||c.out||c.spin||c.errK!=null)return ctrl;
    const d=mem.q16Control;if(!d||ctrl.pedal!=='brake'||d.reason==='traffic_or_control_cap'||d.reason==='swept_edge'||d.below95)return ctrl;
    // Spend only the conservative preview interval, not tyre force or a speed
    // award. Native lane-envelope current safe speed and external caps remain.
    const tune=M2.q17Tune&&M2.q17Tune.current?M2.q17Tune.current():{};
    const baseRelease=Number.isFinite(tune.brakeReleaseS)?clamp(tune.brakeReleaseS,.08,.16):.12;
    const release=isR5GradeNeutral(r)?baseRelease*0.75:(a.grade==='Perfect'?baseRelease:baseRelease*0.65);
    const residual=Math.max(0,mem.q15Safety&&mem.q15Safety.brakeForce||0)*(c.agent.lv.brake_use||.85);
    const allowed=Math.min(d.safeSpeed,Math.sqrt(Math.max(0,d.routeVt*d.routeVt+2*residual*c.v*release)),d.externalVt??Infinity);
    if(c.v<=allowed+.03&&Math.abs(c.beta||0)<.10&&(c.slip||0)<.25){
      mem.q17LateBrake={active:true,simT:r.t,allowedSpeed:allowed,nativeRouteSpeed:d.routeVt,releaseS:release};
      if(!a.q17.lateBrakeLogged){a.q17.lateBrakeLogged=true;q17Ev(r,'q17_late_brake',a,copy17(mem.q17LateBrake));}
      return Object.assign({},ctrl,{pedal:'coast',bv:undefined});
    }
    return ctrl;
  }
  function q17Snapshot(r){
    if(!q17Enabled(r)||!r.q11)return null;const q=r.q11,s=q.q16,w=q.window,a=q.active;
    return copy17({version:2,q17:true,q18:true,ready:q16Ready(r),warning:s.warning,slow:s.slow,feedback:s.feedback,
      zone:q.q18Zone||null,overtakeWins:q.overtakeWins||0,defendWins:q.defendWins||0,
      window:w?Object.assign({},w,{routes:q17RiskRoutes(w.q15)}):null,
      active:a?{id:a.id,kind:a.kind,targetId:a.targetId,grade:a.grade,choice:a.choice,route:a.route,
        state:a.q17,routes:q17RiskRoutes(a.q15),track:a.q18Track||null,avoid:a.q18Avoid||null}:null,last:q.last,limits:q17Limits()});
  }
  M2.q17Duel=Object.freeze({enabled:q17Enabled,limits:q17Limits,snapshot:q17Snapshot,control:q17Control,causes:Q17_CAUSES,zones:Q18_ZONES,zoneAt:q18ZoneAt});
  // Q16 native clock only. UI protects exclusive 1x/.30x/.24x presentation.
  const Q16_RULES=Object.freeze({warningS:.90,attackWindowS:.600,attackScale:.30,defendWindowS:.480,defendScale:.24,perfectS:.320,feedbackWallMs:900,warningRangeS:1.10,warningRetryS:3,minEnergyPct:.20});
  function q16Enabled(r){return isQ15(r)&&(r.spec.q16===true||r.spec.q16_duel===true)&&eligible(r);}
  const Q16_TEXT=Object.freeze({no_target:'前方无目标车辆',not_running:'当前无法发起超车',busy:'正在执行超车路线',defense_warning_priority:'后车迫近：等待防守窗，不抢按',window_already_open:'选线窗已开启：按 A内线 / J中线 / D外线',early_choice:'尚未开启选线窗：请先按 J / 空格',expired_no_input:'选线窗已过期，未自动出手',outside_zone:'区外不可开辅助超车（可自然超车或手动 [E]）',outside_zone_commit:'已离开超车区，不可提交辅助超车',route_blocked:'该侧当前无安全净空，请选可行线或放弃',too_far:'车距过远（需 ≤1.5秒）',not_local:'当前不在有效交锋路段',energy_low:'电量偏低（仍可保线或等待）',tyre_worn:'轮胎抓地不足',speed_low:'车速过低，暂不可交锋',off_track:'需保持在赛道内',narrow:'赛道过窄，无安全净空',no_safe_side:'当前无安全路线',no_advantage:'差距拉大，暂无合理交锋可能',cooldown:'攻防冷却中，请稍候',target_invalid:'目标车辆状态已变',qualification_lost:'当前无法形成可控交锋',alongside_auto_hold:'已并排 · 系统自动保持线路',middle_open_guard:'刚开启选线 · 稍候再选中路',key_held:'请先松开按住的按键'});
  function q16Reject(r,key,reason){
    const s=r.q11.q16,row={serial:++s.serial,sourceKey:key||null,reason,reasonText:Q16_TEXT[reason]||reason,atT:r.t,simT:r.t,feedbackWallMs:800,physicalOnly:true};
    const ready=q16Ready(r);row.ready=ready;row.gapM=ready.gapM;row.gapSec=ready.gapSec;row.energyPct=ready.energyPct;
    if(reason==='too_far')row.reasonText+='（当前 '+(Number.isFinite(ready.actualDistanceM)?ready.actualDistanceM.toFixed(2):'—')+'米 / '+(Number.isFinite(ready.gapSec)?ready.gapSec.toFixed(3):'—')+'秒）';
    if(reason==='no_advantage'&&ready.advantage)row.reasonText+='（相对速度 '+ready.advantage.closingSpeedMps.toFixed(2)+'米/秒，性能比 '+ready.advantage.paceRatio.toFixed(3)+'）';
    if(reason==='energy_low')row.reasonText+='（当前 '+Math.round(ready.energyPct*100)+'%，需 >'+Math.round(Math.max(.22,stage(r,r.player()).reservePct)*100)+'% 且未锁定）';
    s.feedback=row;r._ev('q16_reject',row);return ['discarded','q16_'+reason];
  }
  function q16DefenseValid(r,c,o,Q,z){
    const G=Q.G,O=resources(r,o);
    return !!z&&legal(c)&&legal(o)&&c.v>=5&&o.v>=4&&G.aligned&&G.forward<0&&G.gapM<-.15&&G.gapSec<=.4&&G.longitudinalSec<=.4&&Q.advantage.reliable&&O.energyPct>.22&&!(o.en&&o.en.lock)&&O.grip>.60;
  }
  function q16Candidate(r,o,kind,z,frozenLimits){
    const c=r.player(),Q=q15Qualify(r,c,o,kind,z);
    const narrow=r.T.HW*2<2*M2.CAR_BODY.width+Q15_RULES.clearanceM+2*Q15_RULES.wheelMarginM;
    const base=z?q15Base(r,c,o,kind,z):null,plan=z?q15Plan(r,c,o,kind,z,base):null;
    const safe=!!plan&&(kind==='defend'?(plan.routes.inner.safe||plan.routes.outer.safe||plan.routes.middle?.safe):(plan.routes.inner.safe||plan.routes.outer.safe||plan.routes.middle?.safe));
    const energy=q17Enabled(r)?(Q.R.energyPct>=.20&&!(c.en&&c.en.lock)):(Q.R.energyPct>Math.max(.22,stage(r,c).reservePct)&&!(c.en&&c.en.lock));
    const limits=q17Enabled(r)?frozenLimits||q17Limits():{rangeM:6,gapS:.35};
    const z18=q17Enabled(r)?q18ZoneAt(r,c.s):null;
    const inZone18=!!(z18&&z18.inZone);
    // Q18-R2: Assisted attack/counter is strictly gated to designated zones; natural racing & manual [E] remain unrestricted.
    const maxRangeM=q17Enabled(r)?limits.rangeM:limits.rangeM;
    const maxGapSec=q17Enabled(r)?1.50:limits.gapS;
    const range=Q.G.gapM>0&&Q.G.forward>0&&Q.G.gapM<=maxRangeM&&Q.G.actualDistanceM<=maxRangeM&&Q.G.gapSec<=maxGapSec&&Q.G.longitudinalSec<=maxGapSec;
    const onTrack=!q17Enabled(r)||!(c.out>(c.kerb||0))&&!c.spin;
    // Loose realistic gate: no flat track-wide energy/tyre/speed% walls. Only reject when genuinely uncontrollable or uncontestable.
    const canContest=!q17Enabled(r)||kind==='defend'||!(Q.advantage.closingSpeedMps<-2.6&&Q.G.gapM>14);
    const cdUntil=r.q11.q15.cooldown[kind]||0;
    const cooldown=q17Enabled(r)?(r.t<cdUntil-5.5):(r.t<cdUntil);
    const reason=!legal(c)||!legal(o)||!Q.G.aligned?'target_invalid':kind!=='defend'&&!onTrack?'off_track':
      (q17Enabled(r)&&kind!=='defend'&&!inZone18)?'outside_zone':
      kind!=='defend'&&!range?'too_far':!z?'not_local':
      kind==='defend'?(!(r6Level(r)>=2?r6DefenseValid(r,c,o,Q):q16DefenseValid(r,c,o,Q,z))?'qualification_lost':!safe?'no_safe_side':cooldown?'cooldown':null):
      (!q17Enabled(r)&&!energy)?'energy_low':narrow?'narrow':!safe?'no_safe_side':!canContest?'no_advantage':!q17Enabled(r)&&!Q.advantage.reliable?'no_advantage':cooldown?'cooldown':!(q17Enabled(r)?Q.G.aligned&&Q.G.forward>0&&c.v>=5&&o.v>=4:Q.valid)?'qualification_lost':null;
    const nearInZone=(!q17Enabled(r)||kind==='defend'||inZone18)&&range;
    return {target:o,kind,Q,reason,plan,base,lights:{near:nearInZone,range:nearInZone,energy,gap:!!z&&!narrow&&safe,road:!!z&&!narrow&&safe},
      pick:{target:o,kind,gap:Q.G.gapM,gapS:Q.G.gapSec,actualDistanceM:Q.G.actualDistanceM,resources:Q.R,comparison:Q.C,advantage:Q.advantage,q15:plan}};
  }
  function q16Ready(r){
    if(!q16Enabled(r)||!r.q11.q16)return null;
    const q=r.q11,s=q.q16,c=r.player(),z=q17Enabled(r)?q17Zone(r,c):q15Zone(r,c);
    const targets=r.cars.filter(o=>o!==c&&legal(o)&&trackGap(r,c,o)>.15).sort((a,b)=>trackGap(r,c,a)-trackGap(r,c,b));
    const L=q17Enabled(r)&&q17LatchValid(r,s.latch)?s.latch:null;
    const o=L?r.cars.find(x=>x.id===L.targetId):targets[0],kind=L?L.kind:o&&q.recentLost&&q.recentLost.targetId===o.id&&r.t-q.recentLost.t<15?'counter':'attack';
    const C=o?q16Candidate(r,o,kind,z||L&&L.zone,L&&L.limits):null;
    const liveReason=C&&C.reason;
    if(L&&C&&['too_far','not_local','no_advantage','qualification_lost'].includes(C.reason))C.reason=null;
    const reason=r.phase!=='RUNNING'||r.pilot!=='driver'||r.sc||!legal(c)||r.calm()?'not_running':q.active?'busy':q.window?'window_already_open':s.warning?'defense_warning_priority':C?C.reason:'no_target';
    const R=resources(r,c),row={ready:!reason,kind,targetId:o?o.id:null,reason,reasonText:Q16_TEXT[reason]||'',
      lights:C?C.lights:{near:false,range:false,energy:R.energyPct>Math.max(.22,stage(r,c).reservePct)&&!(c.en&&c.en.lock),gap:false,road:false},
      gapM:C?C.Q.G.gapM:null,gapSec:C?C.Q.G.gapSec:null,actualDistanceM:C?C.Q.G.actualDistanceM:null,advantage:C?C.Q.advantage:null,local:!!z,energyPct:R.energyPct};
    if(q17Enabled(r)){
      const limits=L?L.limits:q17Limits(),G=C&&C.Q.G;
      const availCount=C&&C.plan?['inner','middle','outer'].filter(k=>C.plan.routes[k]?.safe).length:0;
      Object.assign(row,{q17:true,q18:true,limits:copy17(limits),liveReady:!liveReason&&!!C,latched:!!L,latchUntilT:L?L.untilT:null,
        latchRemainingS:L?Math.max(0,L.untilT-r.t):0,engageReady:!reason&&availCount>0,availRoutes:availCount,
        zone:q.q18Zone||null,
        routes:C&&C.plan?q17RiskRoutes(C.plan):null,risk:C&&C.plan?Object.fromEntries(['inner','middle','outer'].map(side=>[side,C.plan.routes[side]?.risk||'high'])):null});
      if(row.reason==='too_far')row.reasonText='车距过远（当前 '+(Number.isFinite(row.gapSec)?row.gapSec.toFixed(2):'—')+' 秒，需 ≤1.50 秒）';
      if(row.reason==='no_safe_side'&&C&&C.plan&&C.plan.primaryRejectReason)row.reasonText='当前无安全路线（'+C.plan.primaryRejectReason+'）';
      if(!row.reason&&row.energyPct<0.20)row.lowEnergyNote=true;
    }
    s.ready=row;return row;
  }
  function q16PublishReady(r){
    const row=q16Ready(r),s=r.q11.q16,key=JSON.stringify([row.ready,row.kind,row.targetId,row.reason,row.lights]);
    if(s.lastReadyKey!==key){s.lastReadyKey=key;
      // A signed gap is undefined once cars are no longer comparable. F10 is
      // JSON: emit its explicit null representation at the recording boundary,
      // never Infinity/NaN which would deserialize differently from live replay.
      const recorded=Object.assign({simT:r.t,sourceKey:null},row);
      if(r.spec.q17===true&&!Number.isFinite(recorded.gapM))recorded.gapM=null;
      if(!(r.r11&&r.r11.r12&&r.r11.mode==='drive'))r._ev('q16_ready',recorded);
    }
  }
  function q16CancelWarning(r,reason){
    const s=r.q11.q16,w=s.warning;if(!w)return;
    r._ev('q16_warning_cancel',{id:w.id,targetId:w.targetId,sourceKey:null,reason,simT:r.t});
    s.warning=null;s.slow=null;s.warningRetryT=r.t+3;
  }
  function q16Open(r,C,z,key){
    const q=r.q11,s=q.q16,defend=C.kind==='defend',r5Def=isR5B(r)&&defend;
    const duration=r5Def?1.15:(defend?.480:.600),scale=r5Def?1:(defend?.24:.30);
    const meta17=q17Enabled(r)?{q17:true,limits:copy17(s.latch&&s.latch.limits||q17Limits()),latched:!!s.latch,engageReady:C.Q.valid,routes:q17RiskRoutes(C.plan)}:{};
    open(r,z,C.pick,Object.assign(meta17,{q16:true,sourceKey:key||null,scale,durationS:duration,warningId:defend&&s.warning?s.warning.id:null,warningOpenT:defend&&s.warning?s.warning.openT:null}));
    const w=q.window;
    if(key)w.openKeyHeld=key;
    if(q17Enabled(r)){
      // Q18: generous golden perfect window (54% of selection window) for responsive feel.
      const pw=duration*0.54,mid=w.openT+duration*0.50;
      w.perfectLo=mid-pw/2;w.perfectHi=mid+pw/2;w.perfectWidthS=pw;
    }
    if(r5Def){
      const dirMap=q18R5BuildDirMap(r,C.plan,r.player(),C.target,'defend',z,null);
      w.q18r5DirLock=dirMap.lock;
      if(q.q18r5)q.q18r5.lock={key:'defend:'+w.id+':'+w.targetId,map:Object.assign({},dirMap.lock)};
    }
    if(w.q17){q17Ev(r,'q17_routes',w,{kind:w.kind,limits:w.limits,routes:w.routes,gapM:w.gapM,actualDistanceM:w.actualDistanceM,gapSec:w.gapSec});q17LatchClear(r,'window_opened');}
    s.warning=null;s.slow=r5Def?null:{owner:'q16-duel',token:++s.serial,scale,kind:C.kind,windowId:w.id};
    r._ev('q16_open',{windowId:w.id,kind:w.kind,targetId:w.targetId,sourceKey:w.sourceKey,openT:w.openT,closeT:w.closeT,
      perfectLo:w.perfectLo,perfectHi:w.perfectHi,durationS:duration,perfectWidthS:w.perfectWidthS,scale,
      warningId:w.warningId,warningOpenT:w.warningOpenT,simT:r.t,physicalOnly:true,actualDistanceM:w.actualDistanceM,gapSec:w.gapSec});
  }
  function q16Step(r){
    const q=r.q11,s=q.q16,c=r.player();q.resources=resources(r,c);const r12=!!(r.r11&&r.r11.r12);   // Q18 R12: no legacy windows / latches / ready rows in any mode
    if(q17Enabled(r)&&!r12)q17Tick(r);
    if(q.r6)r6Step(r);
    if(q.r7)M2.q18R7.step(r);
    if(r.t<(q.deployUntilT||0)&&q.resources.energyPct<=(q.deployReservePct||0))q.deployUntilT=r.t;
    const deploying=r.t<(q.deployUntilT||0);if(q.wasDeploying!==deploying){q.wasDeploying=deploying;r._agentParams(c);}
    for(const o of r.cars)if(o!==c&&legal(o)){
      const g=trackGap(r,c,o),prev=q.lastOrder[o.id];
      if(Number.isFinite(g)&&Math.abs(g)>.3){if(prev===-1&&g>.3)q.recentLost={targetId:o.id,t:r.t};q.lastOrder[o.id]=g>0?1:-1;}
    }
    if(q.active){q15Step(r);s.slow=null;q16PublishReady(r);return;}
    // Q18 R6 P0: once the player is authorised to attack and is within contest range, the rival commits its one
    // visible choice. Triggered by positions only, before any key, so the player can read it and then decide.
    // Trigger: the player closes to within planRangeM / planGapS of the car ahead, inside an overtaking zone or on its
    // approach. That is wider than the attack authorisation (26 m / 1.5 s), so the choice is normally on screen before
    // any corridor key is offered.
    if(q.r6&&!(q.r7&&q.r7.level>=2)&&!q.window&&!s.warning&&r.phase==='RUNNING'&&r.pilot==='driver'&&!r.sc&&!r.calm()&&legal(c)){
      const zi6=q18ZoneAt(r,c.s);
      if(zi6.inZone||zi6.approach){
        const o6=r.cars.filter(x=>x!==c&&legal(x)&&trackGap(r,c,x)>.15).sort((a,b)=>trackGap(r,c,a)-trackGap(r,c,b))[0];
        if(o6){const G6=q15Gap(r,c,o6);
          if(G6.aligned&&G6.forward>0&&G6.gapM<=R6_RULES.planRangeM&&G6.actualDistanceM<=R6_RULES.planRangeM&&G6.gapSec<=R6_RULES.planGapS&&c.v-o6.v>R6_RULES.planMinClosingMps)
            r6OpponentPlan(r,c,o6,zi6.inZone?'player_closing_in_zone':'player_closing_before_zone');}
      }
    }
    if(isR5B(r)&&q.q18r5&&!(q.r7&&q.r7.level>=2)&&!q.window&&!q.active){
      const zInfo=q18ZoneAt(r,c.s);
      if(!zInfo.inZone)q.q18r5.lock=null;
      else{
        const readyNow=q16Ready(r);
        if(!readyNow||!readyNow.ready||!readyNow.targetId)q.q18r5.lock=null;
        else{
          const lk='attack:'+(zInfo.zone?zInfo.zone.id:'z')+':'+readyNow.targetId;
          if(q.q18r5.lock&&q.q18r5.lock.key!==lk)q.q18r5.lock=null;
          else if(!q.q18r5.lock){
            const ev=q18R5EvalAttackDirect(r,null);
            if(ev.ok&&ev.dirMap)q.q18r5.lock={key:lk,map:Object.assign({},ev.dirMap.lock)};
          }
        }
      }
    }
    if(q.window){
      const w=q.window,o=r.cars.find(x=>x.id===w.targetId);
      if(r.sc||r.pilot!=='driver'||!legal(c)||!o||!legal(o)||r.phase!=='RUNNING')abandon(r,'interrupted');
      else if(r.t>=w.closeT-1e-9)abandon(r,'timeout');
      else {
        const V=q15Qualify(r,c,o,w.kind,q15Zone(r,c));
        w.gapM=V.G.gapM;w.gapSec=w.gapS=V.G.gapSec;w.actualDistanceM=V.G.actualDistanceM;w.liveQualified=V.valid;
        if(w.q17&&w.q14){
          const liveP=q18R4LiveWindowPlan(r,w,c,o);
          w.q15=liveP;w.routes=q17RiskRoutes(liveP);
        }
      }
      q16PublishReady(r);return;
    }
    if(r.phase!=='RUNNING'||r.pilot!=='driver'||r.sc||r.calm()||!legal(c)){q16CancelWarning(r,'interrupted');q16PublishReady(r);return;}
    const z=q15Zone(r,c);
    if(s.warning){
      const w=s.warning,o=r.cars.find(x=>x.id===w.targetId);w.remainingS=Math.max(0,w.closeT-r.t);
      if(!o||!legal(o)||trackGap(r,c,o)>=-.15)q16CancelWarning(r,'target_invalid');
      else if(r.t>=w.closeT-1e-9){const C=q16Candidate(r,o,'defend',z);if(!C.reason){const commit6=w.r6Commit||null;q16Open(r,C,z,null);if(commit6&&q.window)q.window.r6Commit=commit6;}else q16CancelWarning(r,C.reason);}
      q16PublishReady(r);return;
    }
    if(q.r6&&q.r6.level>=2){
      // Q18 R6 P1: the warning is bound to a rival's already-observed commitment (lane change toward / alongside the
      // player's side while closing). The q15Qualify opportunity score alone can no longer raise it.
      if(!(q.r7&&q.r7.level>=3)&&z&&r.t>=s.warningRetryT&&r.t>=(q.q15.cooldown.defend||0)){
        const T6=r6Threats(r,c,z);
        if(T6.length){const {o,Q,commit}=T6[0],base=q15Base(r,c,o,'defend',z);
          s.warning={id:++s.serial,targetId:o.id,side:base.opponentLine,openT:r.t,closeT:r.t+R6_RULES.warningS,remainingS:R6_RULES.warningS,
            advantage:Q.advantage,gapSec:Q.G.gapSec,sourceKey:null,r6Commit:commit,trigger:'observed_commitment'};
          s.slow={owner:'q16-duel',token:s.warning.id,scale:1,kind:'warning',windowId:null};
          r._ev('q16_warning',Object.assign({simT:r.t,scale:1,durationS:R6_RULES.warningS,physicalOnly:true,
            commitLeadS:r.t-commit.obsT,commitLiveAgoS:r.t-commit.liveT,windowOpensAtT:s.warning.closeT},s.warning));}
      }
      q16PublishReady(r);return;
    }
    if(r.t>=s.warningRetryT&&r.t>=(q.q15.cooldown.defend||0)){
      const threats=r.cars.filter(o=>o!==c&&legal(o)).map(o=>({o,Q:q15Qualify(r,c,o,'defend',z)}))
        .filter(x=>x.Q.G.gapM<-.15&&x.Q.G.forward<0&&x.Q.G.aligned&&x.Q.G.gapSec<=1.10&&x.Q.advantage.reliable&&c.v>=5&&x.o.v>=4&&resources(r,x.o).energyPct>.22&&!(x.o.en&&x.o.en.lock)&&resources(r,x.o).grip>.60&&Math.max(0,x.Q.G.actualDistanceM-Math.max(0,x.Q.advantage.closingSpeedMps)*.90)/Math.max(5,c.v,x.o.v)<=.4)
        .sort((a,b)=>a.Q.G.gapSec-b.Q.G.gapSec);
      if(threats.length){const {o,Q}=threats[0],base=z?q15Base(r,c,o,'defend',z):null;
        s.warning={id:++s.serial,targetId:o.id,side:base?base.opponentLine:o.lat>=0?'inner':'outer',openT:r.t,closeT:r.t+.90,remainingS:.90,advantage:Q.advantage,gapSec:Q.G.gapSec,sourceKey:null};
        s.slow={owner:'q16-duel',token:s.warning.id,scale:1,kind:'warning',windowId:null};
        r._ev('q16_warning',Object.assign({simT:r.t,scale:1,durationS:.90,physicalOnly:true},s.warning));}
    }
    q16PublishReady(r);
  }
  function q16Input(r,inp){
    const code=inp.code,q=r.q11,s=q.q16,openKey=code==='KeyJ'||code==='Space',choiceKey=/^(KeyA|KeyD|ArrowLeft|ArrowRight)$/.test(code);
    if(q.r7){const d7=M2.q18R7.input(r,inp);if(d7)return d7;}
    if(!openKey&&!choiceKey)return null;
    // Space resumes natively outside RUNNING. Arrows retain native map keys
    // outside an actual window; releases of owned choice keys always clear.
    if(inp.type!=='keydown'){
      if(q.window&&q.window.openKeyHeld===code)q.window.openKeyHeld=null;
      if(r.Cs[code]){delete r.Cs[code];if(r.q14Held)delete r.q14Held[code];return ['accepted','control_up'];}
    }
    if(r.phase!=='RUNNING'||r.pilot!=='driver')return null;
    if(choiceKey&&!q.window&&!isR5B(r)&&!/^(KeyA|KeyD)$/.test(code))return null;
    if(inp.type!=='keydown')return ['discarded','orphan_up'];
    if(inp.repeat)return ['discarded','repeat'];
    if(r.Cs[code]||r.Hs[code])return ['discarded','already_held'];
    r.Cs[code]=true;
    if(isR5B(r))return q18R5Input(r,code,openKey);
    if(openKey){
      // Q18: Pressing J / Space while selection window is ALREADY open selects the middle / standard racing line!
      if(q17Enabled(r)&&q.window){
        const w=q.window;
        if(w.openKeyHeld===code)return ['discarded','open_key_hold_guard'];
        const gate=q18R4CanSubmitInternal(r,'middle',code);
        if(!gate.ok){
          if(gate.reason==='expired_no_input'){abandon(r,'timeout');return q16Reject(r,code,'expired_no_input');}
          if(gate.reason==='outside_zone_commit'){abandon(r,'left_zone');return q16Reject(r,code,'outside_zone_commit');}
          if(gate.reason==='target_invalid'||gate.reason==='phase_changed_before_press'){abandon(r,gate.reason==='phase_changed_before_press'?'phase_changed_before_press':'target_out_of_range');return q16Reject(r,code,'target_invalid');}
          return q16Reject(r,code,gate.reason);
        }
        w.commitSourceKey=code;const result=press(r,'middle');
        if(result[0]==='accepted'){q.active.sourceKey=code;q.active.openSourceKey=w.sourceKey;s.slow=null;
          r._ev('q16_press',{windowId:w.id,kind:w.kind,targetId:w.targetId,sourceKey:code,openSourceKey:w.sourceKey,grade:q.active.grade,choice:q.active.choice,simT:r.t,physicalOnly:true});}
        else q16Reject(r,code,result[1]);q16PublishReady(r);return result;
      }
      // Q18-R2: While defense warning is active, J/Space never opens an attack window (single intent, no抢按).
      if(s.warning)return q16Reject(r,code,'defense_warning_priority');
      if(q17Enabled(r)&&q18R4NearbyFacts(r).alongside)return q16Reject(r,code,'alongside_auto_hold');
      const ready=q16Ready(r);if(!ready.ready)return q16Reject(r,code,ready.reason);
      const o=r.cars.find(x=>x.id===ready.targetId),z=(q17Enabled(r)?q17Zone(r,r.player()):q15Zone(r,r.player()))||(ready.latched?s.latch.zone:null),C=q16Candidate(r,o,ready.kind,z,ready.limits);
      if(ready.latched&&q17LatchValid(r,s.latch)&&['too_far','not_local','no_advantage','qualification_lost'].includes(C.reason))C.reason=null;
      if(C.reason)return q16Reject(r,code,C.reason);q16Open(r,C,z,code);q16PublishReady(r);return ['accepted','q16_open_'+ready.kind];}
    const w=q.window;if(!w)return q16Reject(r,code,'early_choice');
    const pickedSide=/^(KeyA|ArrowLeft)$/.test(code)?'inner':'outer';
    const gate=q18R4CanSubmitInternal(r,pickedSide,code);
    if(!gate.ok){
      if(gate.reason==='expired_no_input'){abandon(r,'timeout');return q16Reject(r,code,'expired_no_input');}
      if(gate.reason==='outside_zone_commit'){abandon(r,'left_zone');return q16Reject(r,code,'outside_zone_commit');}
      if(gate.reason==='target_invalid'||gate.reason==='phase_changed_before_press'){abandon(r,gate.reason==='phase_changed_before_press'?'phase_changed_before_press':'target_out_of_range');return q16Reject(r,code,'target_invalid');}
      return q16Reject(r,code,gate.reason);
    }
    w.commitSourceKey=code;const result=press(r,pickedSide);
    if(result[0]==='accepted'){q.active.sourceKey=code;q.active.openSourceKey=w.sourceKey;s.slow=null;
      r._ev('q16_press',{windowId:w.id,kind:w.kind,targetId:w.targetId,sourceKey:code,openSourceKey:w.sourceKey,grade:q.active.grade,choice:q.active.choice,simT:r.t,physicalOnly:true});}
    else q16Reject(r,code,result[1]);q16PublishReady(r);return result;
  }
  M2.q16Duel=Object.freeze({enabled:q16Enabled,ready:q16Ready,readiness:q16Ready,input:q16Input,rules:Q16_RULES});

  // Q18 R4: Single read-only authority for nearby physical facts, selection state, and live submission gates.
  const Q18R4_THRESHOLDS=Object.freeze({
    nearRangeM:28,
    alignedRad:.65,
    alongsideLongM:M2.CAR_BODY.length*.95,
    alongsideLatMinM:M2.CAR_BODY.width*.75,
    alongsideLatMaxM:M2.CAR_BODY.width+1.6,
    sideDeadbandM:.15,
    readFactLatM:.45,
    readFactCornerM:75,
    readFactApproachM:50,
    middleDebounceS:.025
  });
  const Q18R4_SIDE_KEYS=Object.freeze({
    inner:Object.freeze(['KeyA','ArrowLeft']),
    middle:Object.freeze(['KeyJ','Space']),
    outer:Object.freeze(['KeyD','ArrowRight'])
  });
  function q18R4ReadOnly(r,fn){
    const perf=r&&r._q18Perf?Object.assign({},r._q18Perf):null;
    const q16=r&&r.q11&&r.q11.q16;
    const prevReady=q16?q16.ready:undefined;
    try{return fn();}
    finally{
      if(perf&&r._q18Perf)Object.assign(r._q18Perf,perf);
      if(q16)q16.ready=prevReady;
    }
  }
  function q18R4NearbyFacts(r){
    const empty={version:1,simT:r&&Number.isFinite(r.t)?r.t:0,tick:r&&Number.isFinite(r.k)?r.k:0,playerId:null,cars:[],nearest:null,alongside:false,alongsideCars:[]};
    if(!r||!r.player)return empty;
    const c=r.player();
    if(!c)return empty;
    empty.playerId=c.id;
    if(!legal(c))return empty;
    const cars=[];
    for(const o of r.cars){
      if(o===c||!legal(o))continue;
      const G=q15Gap(r,c,o);
      if(!Number.isFinite(G.gapM)||!Number.isFinite(G.actualDistanceM))continue;
      const angle=Math.atan2(Math.sin(o.th-c.th),Math.cos(o.th-c.th));
      if(Math.abs(angle)>Q18R4_THRESHOLDS.alignedRad)continue;
      if(G.actualDistanceM>Q18R4_THRESHOLDS.nearRangeM||Math.abs(G.gapM)>Q18R4_THRESHOLDS.nearRangeM)continue;
      const lateralM=o.lat-c.lat;
      const absGap=Math.abs(G.gapM),absLat=Math.abs(lateralM);
      const side=lateralM>Q18R4_THRESHOLDS.sideDeadbandM?'left':lateralM<-Q18R4_THRESHOLDS.sideDeadbandM?'right':'center';
      const alongside=absGap<=Q18R4_THRESHOLDS.alongsideLongM&&absLat>=Q18R4_THRESHOLDS.alongsideLatMinM&&absLat<=Q18R4_THRESHOLDS.alongsideLatMaxM;
      const relation=alongside?'alongside':G.gapM>=0?'ahead':'behind';
      cars.push({id:o.id,gapM:G.gapM,gapSec:G.gapSec,actualDistanceM:G.actualDistanceM,lateralM,side,relation,aligned:true,alongside});
    }
    cars.sort((a,b)=>a.actualDistanceM-b.actualDistanceM||Math.abs(a.gapM)-Math.abs(b.gapM)||String(a.id).localeCompare(String(b.id)));
    const alongsideCars=cars.filter(x=>x.alongside);
    return {version:1,simT:r.t,tick:r.k,playerId:c.id,cars,nearest:cars[0]||null,alongside:alongsideCars.length>0,alongsideCars};
  }
  function q18R4LiveWindowPlan(r,w,c,o,z){
    const frozenCorner=r.T.prims.find(p=>p.id===w.q14.cornerId)||{sg:w.q14.cornerSign,s0:w.q14.cornerS,id:w.q14.cornerId};
    const zBase=z||(q17Enabled(r)?q17Zone(r,c):q15Zone(r,c))||{p:r.T.primAt(r.T.norm(c.s)),eta:0,d:0};
    const committedZone=Object.assign({},zBase,{corner:frozenCorner,context:w.q15?w.q15.context:zBase.context});
    return q15Plan(r,c,o,w.kind,committedZone,w.q14);
  }
  function q18R4KeyFree(r,code,w,ignoreCode){
    if(w&&w.openKeyHeld===code)return false;
    if(code!==ignoreCode&&((r.Cs&&r.Cs[code])||(r.Hs&&r.Hs[code])))return false;
    return true;
  }
  function q18R4ReadFact(r,c,nearby,zoneInfo){
    if(!q17Enabled(r)||!c||!legal(c)||r.phase!=='RUNNING'||r.pilot!=='driver'||r.sc||r.calm())return null;
    if(nearby.alongside)return null;
    if(!zoneInfo||zoneInfo.inZone||!zoneInfo.approach||!Number.isFinite(zoneInfo.distM)||zoneInfo.distM>Q18R4_THRESHOLDS.readFactApproachM)return null;
    const curPrim=r.T.primAt(r.T.norm(c.s));
    const nextCorner=r.T.prims.filter(p=>p.kind==='A').map(p=>({p,d:r.T.fwd(c.s,p.s0)})).sort((a,b)=>a.d-b.d)[0];
    if(!nextCorner||nextCorner.d<=0||nextCorner.d>Q18R4_THRESHOLDS.readFactCornerM||curPrim.id===nextCorner.p.id)return null;
    const limits=q17Limits();
    let pick=null;
    for(const o of r.cars){
      if(o===c||!legal(o))continue;
      const G=q15Gap(r,c,o);
      if(!Number.isFinite(G.gapM)||!G.aligned||G.forward<=0||G.gapM<=.15||G.gapM>limits.rangeM||G.actualDistanceM>limits.rangeM)continue;
      if(G.gapM>=nextCorner.d)continue;
      const latDiff=o.lat-c.lat;
      if(Math.abs(latDiff)<Q18R4_THRESHOLDS.readFactLatM||Math.abs(o.lat)<Q18R4_THRESHOLDS.readFactLatM)continue;
      if(!pick||G.gapM<pick.gapM)pick={o,gapM:G.gapM,latDiff};
    }
    if(!pick)return null;
    const o=pick.o,latDiff=pick.latDiff;
    const sg=nextCorner.p.sg||1;
    return {targetId:o.id,text:sg*o.lat>0?'前车占内':'前车偏外',source:'physical_gap_lateral_upcoming_corner',cornerId:nextCorner.p.id,cornerSign:sg,lateralM:latDiff};
  }
  function q18R4EvalWindow(r,nearby,ignoreCode){
    const q=r.q11,w=q&&q.window,c=r.player();
    const out={windowId:w?w.id:null,kind:w?w.kind:null,targetId:w?w.targetId:null,automaticHold:!!nearby.alongside,reason:null,routes:{},choices:[],keys:{}};
    if(!w){out.reason='no_window';return out;}
    if(r.phase!=='RUNNING'||r.pilot!=='driver'||r.sc||!legal(c)){out.reason='not_running';return out;}
    if(r.t<w.openT||r.t>=w.closeT-1e-9){out.reason='expired_no_input';return out;}
    const o=r.cars.find(x=>x.id===w.targetId);
    if(!o||!legal(o)){out.reason='target_invalid';return out;}
    const liveP=w.q14?q18R4LiveWindowPlan(r,w,c,o):w.q15;
    const riskRoutes=liveP?q17RiskRoutes(liveP):{};
    let windowFail=null;
    if(w.q17&&w.kind!=='defend'&&!q18ZoneAt(r,c.s).inZone)windowFail='outside_zone_commit';
    else if(nearby.alongside)windowFail='alongside_auto_hold';
    else{
      const G=q15Gap(r,c,o);
      if(!Number.isFinite(G.gapM)||Math.abs(G.gapM)<=.15)windowFail='target_invalid';
      else if((w.kind==='defend')!==(G.gapM<0))windowFail='phase_changed_before_press';
      else if(w.q17?!q17CommitValid(r,w,c,o):(isQ15(r)&&(w.kind==='defend'?!q16DefenseValid(r,c,o,q15Qualify(r,c,o,w.kind,q15Zone(r,c)),q15Zone(r,c)):!q15Qualify(r,c,o,w.kind,q15Zone(r,c)).valid)))windowFail='target_invalid';
    }
    const sides=w.q17?['inner','middle','outer']:['inner','outer'];
    for(const side of sides){
      const R=riskRoutes[side];
      if(!R)continue;
      const present=R.present!==false;
      const safe=R.safe===true;
      let blockedReason=windowFail;
      if(!blockedReason&&!present)blockedReason='not_present';
      if(!blockedReason&&!safe)blockedReason='route_blocked';
      if(!blockedReason&&side==='middle'&&r.t-w.openT<Q18R4_THRESHOLDS.middleDebounceS)blockedReason='middle_open_guard';
      const freeKeys=blockedReason?[]:Q18R4_SIDE_KEYS[side].filter(k=>q18R4KeyFree(r,k,w,ignoreCode));
      if(!blockedReason&&!freeKeys.length)blockedReason='key_held';
      const selectable=!blockedReason&&freeKeys.length>0;
      out.routes[side]=Object.assign({},R,{present,safe,selectable,blockedReason:selectable?null:blockedReason});
      if(selectable){
        out.choices.push(side);
        for(const k of freeKeys)out.keys[k]=side;
      }
    }
    if(!out.choices.length)out.reason=windowFail||'no_safe_side';
    return out;
  }
  function q18R4CanSubmitInternal(r,side,ignoreCode){
    return q18R4ReadOnly(r,()=>{
      if(!r||!r.q11||!['inner','middle','outer'].includes(side))return {ok:false,reason:'invalid_side',side,targetId:null,windowId:null,availRoutes:0};
      const nearby=q18R4NearbyFacts(r);
      const ev=q18R4EvalWindow(r,nearby,ignoreCode);
      const desc=ev.routes[side];
      const ok=!!(desc&&desc.selectable&&ev.choices.includes(side));
      const reason=ok?null:(ev.reason&&['no_window','not_running','expired_no_input','target_invalid','phase_changed_before_press','outside_zone_commit','alongside_auto_hold'].includes(ev.reason)?ev.reason:(desc&&desc.blockedReason)||ev.reason||'route_blocked');
      return {ok,reason,side,targetId:ev.targetId,windowId:ev.windowId,availRoutes:ev.choices.length};
    });
  }
  function q18R4Selection(r){
    return q18R4ReadOnly(r,()=>{
      const nearby=q18R4NearbyFacts(r);
      const c=r&&r.player?r.player():null;
      const zInfo=q17Enabled(r)&&c?q18ZoneAt(r,c.s):{inZone:false,approach:false,zone:null,distM:null};
      const zone={inZone:!!zInfo.inZone,approach:!!zInfo.approach,id:zInfo.zone?zInfo.zone.id:null,name:zInfo.zone?zInfo.zone.name:null,distM:zInfo.distM};
      const base={version:1,simT:r&&Number.isFinite(r.t)?r.t:0,tick:r&&Number.isFinite(r.k)?r.k:0,mode:'idle',kind:null,targetId:null,windowId:null,reason:'not_running',automaticHold:nearby.alongside,nearby,routes:{},choices:[],availRoutes:0,potentialAvailRoutes:0,keys:{},canOpen:false,canCommit:false,zone,readFact:null};
      if(!r||!r.q11||!c)return base;
      const q=r.q11,s=q.q16||{};
      if(q.active){
        const a=q.active,raw=a.q15?q17RiskRoutes(a.q15):{};
        const routes={};
        for(const side of Object.keys(raw))routes[side]=Object.assign({},raw[side],{selectable:false,blockedReason:'busy'});
        return Object.assign(base,{mode:'active',kind:a.kind,targetId:a.targetId,windowId:a.id,reason:'busy',routes});
      }
      if(q.window){
        const ev=q18R4EvalWindow(r,nearby,null);
        return Object.assign(base,{mode:'window',kind:ev.kind,targetId:ev.targetId,windowId:ev.windowId,reason:ev.reason,automaticHold:ev.automaticHold,routes:ev.routes,choices:ev.choices,availRoutes:ev.choices.length,potentialAvailRoutes:ev.choices.length,keys:ev.keys,canCommit:ev.choices.length>0});
      }
      if(s.warning){
        return Object.assign(base,{mode:'warning',kind:'defend',targetId:s.warning.targetId,reason:'defense_warning_priority'});
      }
      const ready=q16Enabled(r)?q16Ready(r):null;
      if(!nearby.alongside&&ready&&ready.ready===true){
        const openKeys={};
        for(const k of ['KeyJ','Space'])if(q18R4KeyFree(r,k,null,null))openKeys[k]='open';
        const routes={};
        if(ready.routes)for(const side of Object.keys(ready.routes))routes[side]=Object.assign({},ready.routes[side],{selectable:false,blockedReason:'not_open'});
        return Object.assign(base,{mode:'ready',kind:ready.kind||'attack',targetId:ready.targetId,reason:null,routes,potentialAvailRoutes:ready.availRoutes||0,keys:openKeys,canOpen:Object.keys(openKeys).length>0});
      }
      const readFact=q18R4ReadFact(r,c,nearby,zInfo);
      return Object.assign(base,{targetId:readFact?readFact.targetId:(ready&&ready.targetId)||null,reason:nearby.alongside?'alongside_auto_hold':(ready&&ready.reason)||'not_running',readFact});
    });
  }
  function q18R4CanSubmit(r,side){return q18R4CanSubmitInternal(r,side,null);}
  M2.Q18R4=Object.freeze({version:1,thresholds:Q18R4_THRESHOLDS,nearbyFacts:q18R4NearbyFacts,selection:q18R4Selection,canSubmit:q18R4CanSubmit});

  // ============================================================================
  // Q18 R5: Unified Forward-Track L/R Mapping, Single-Commitment Native Transaction,
  // and Reserved 6-Stage Read-Only Semantic Interface (M2.Q18R5):
  // factSource -> situation -> candidates -> commit -> motion -> outcome
  // ============================================================================
  function q18R5BrakingImminent(r,c,z){
    if(!z||!z.corner)return false;
    const d=Number.isFinite(z.d)?z.d:r.T.fwd(c.s,z.corner.s0);
    const curPrim=r.T.primAt(r.T.norm(c.s));
    if(curPrim&&curPrim.kind==='A')return true;
    return Number.isFinite(d)&&d>=0&&d<=Math.max(38,c.v*2.4);
  }
  function q18R5RouteCopy(r,c,o,kind,underlyingSide,trackSide,z,R){
    const braking=q18R5BrakingImminent(r,c,z);
    const res=resources(r,c);
    const dirArrow=trackSide==='left'?'◀':'▶';
    const dirWord=trackSide==='left'?'左':'右';
    const roleWord=underlyingSide==='inner'?'内线':underlyingSide==='outer'?'外线':'原线';
    const lv6=r6Level(r);
    if(lv6>=2&&kind==='defend'){
      // Q18 R6 P1: the three defense options and what each one gives up. Costs are native geometry, not awards.
      const label=underlyingSide==='inner'?(dirWord+' · 封内'):(dirWord+' · 守外');
      const tradeoff=underlyingSide==='inner'?'占住弯内侧 · 代价：弯更紧，出弯速度低':'留在外侧 · 代价：把内侧空间给他，保出弯速度';
      return {label,shortLabel:dirArrow+' '+label,tradeoff,brakingContext:braking};
    }
    if(lv6>=3&&kind!=='defend'){
      // Q18 R6 P2(a) honest corridor: this is a choice of SPACE, not of a racing line. No late-brake / apex promise.
      const side=R&&Number.isFinite(R.lat)&&o?(R.lat>o.lat?'左':'右'):dirWord;
      const label=dirWord+'走廊';
      const tradeoff='占前车'+side+'侧的空位（'+(underlyingSide==='inner'?'弯内侧：路短、弯更紧':'弯外侧：路长、弯更缓')+'）· 放弃另一侧';
      return {label,shortLabel:dirArrow+' '+label,tradeoff,brakingContext:braking};
    }
    if(kind==='defend'){
      const label=underlyingSide==='inner'?(dirWord+'护内'):(dirWord+'留外');
      const tradeoff=underlyingSide==='inner'
        ?(braking?'封内侧入弯 · 出弯弧线偏紧':'封内侧走廊 · 迫使后车绕远')
        :(braking?'守外侧弧线 · 让出内侧入口':'留外侧空间 · 保留出弯速度');
      return {label,shortLabel:dirArrow+' '+label,tradeoff,brakingContext:braking};
    }
    const label=underlyingSide==='inner'?(dirWord+'切内线'):(dirWord+'绕外线');
    let tradeoff;
    if(braking){
      if(underlyingSide==='inner'){
        const canLateBrake=!c.out&&!c.spin&&res.grip>=0.68;
        tradeoff=canLateBrake?'贴近弯心抢位 · 入弯可稍晚收油，出弯偏紧':'贴近弯心抢位 · 出弯弧线偏紧';
      }else{
        tradeoff=res.grip<0.68?'外侧路线更长 · 当前抓地偏紧':'外侧路线更长 · 保留更高出弯速度';
      }
    }else{
      tradeoff=underlyingSide==='inner'
        ?(res.energyPct<0.20?'直道切空侧 · 电量偏低，靠尾流跟近':'直道切入空侧 · 贴近目标抢位')
        :'走宽侧空道 · 路线略长但净空更宽';
    }
    return {label,shortLabel:dirArrow+' '+label,tradeoff,brakingContext:braking};
  }
  function q18R5ResolveTrackSide(c,o,kind,R){
    if(!R||!Number.isFinite(R.lat))return null;
    // Local track coordinates: +lat is ALWAYS forward-track LEFT, -lat is ALWAYS forward-track RIGHT.
    // Anchor direction to the actual initial/commitment corridor (knots[1] / R.lat), NEVER to inner/outer names or camera yaw.
    const initLat=(R.knots&&R.knots.length>1&&Number.isFinite(R.knots[1][1]))?R.knots[1][1]:R.lat;
    const targetLat=R.lat;
    if(kind==='defend'){
      const delta=targetLat-c.lat;
      const initDelta=initLat-c.lat;
      if(Math.abs(delta)<0.28)return null;
      if(Math.abs(initDelta)>0.12&&Math.sign(initDelta)!==Math.sign(delta))return null;
      return delta>0?'left':'right';
    }
    // Attack / counter: corridor passes either to the left (+lat) or right (-lat) of the rival,
    // and initial move does not contradict the corridor side.
    const relToRival=targetLat-o.lat;
    if(Math.abs(relToRival)<0.35)return null;
    const side=relToRival>0?'left':'right';
    const deltaFromPlayer=targetLat-c.lat;
    // Prevent confusing opposite-side mapping if player is far past the opposite side.
    if(side==='left'&&deltaFromPlayer<-0.45)return null;
    if(side==='right'&&deltaFromPlayer>0.45)return null;
    return side;
  }
  function q18R5BuildDirMap(r,plan,c,o,kind,z,existingLock){
    const out={options:[],byDir:{},lock:{},byUnderlying:{}};
    if(!plan||!plan.routes||!c||!o)return out;
    const candidates=[];
    for(const underlying of ['inner','outer']){
      const R=plan.routes[underlying];
      if(!R||R.present===false)continue;
      let dir=null;
      if(existingLock){
        if(existingLock.left===underlying)dir='left';
        else if(existingLock.right===underlying)dir='right';
        else continue; // Encounter lock prevents silent mid-encounter rebind!
      }else{
        dir=q18R5ResolveTrackSide(c,o,kind,R);
      }
      if(!dir)continue;
      candidates.push({dir,underlying,R});
    }
    // Ensure at most 1 distinct route per direction (left / right), never duplicates.
    for(const dir of ['left','right']){
      const list=candidates.filter(x=>x.dir===dir);
      if(!list.length)continue;
      list.sort((a,b)=>(b.R.safe?1:0)-(a.R.safe?1:0)||Math.abs(b.R.lat-c.lat)-Math.abs(a.R.lat-c.lat));
      const pick=list[0];
      out.lock[dir]=pick.underlying;
      out.byUnderlying[pick.underlying]=dir;
      const copy=q18R5RouteCopy(r,c,o,kind,pick.underlying,dir,z,pick.R);
      const item={
        id:dir,
        trackSide:dir,
        underlyingSide:pick.underlying,
        safe:pick.R.safe===true,
        lat:pick.R.lat,
        knots:copy17(pick.R.knots),
        risk:pick.R.risk||'low',
        failReason:pick.R.failReason||null,
        label:copy.label,
        shortLabel:copy.shortLabel,
        tradeoff:copy.tradeoff,
        brakingContext:copy.brakingContext,
        keys:dir==='left'?['KeyA','ArrowLeft']:['KeyD','ArrowRight'],
        keyHint:dir==='left'?'A / ←':'D / →'
      };
      out.byDir[dir]=item;
      out.options.push(item);
    }
    // De-duplicate: if both left and right exist and end up within 0.70m of each other, keep only the clearer lateral move.
    if(out.byDir.left&&out.byDir.right&&Math.abs(out.byDir.left.lat-out.byDir.right.lat)<0.70){
      const lSafe=out.byDir.left.safe, rSafe=out.byDir.right.safe;
      const dropDir=(lSafe&&!rSafe)?'right':(rSafe&&!lSafe)?'left':(Math.abs(out.byDir.left.lat-c.lat)>=Math.abs(out.byDir.right.lat-c.lat)?'right':'left');
      delete out.byDir[dropDir];
      delete out.lock[dropDir];
      out.options=out.options.filter(x=>x.trackSide!==dropDir);
    }
    return out;
  }
  function q18R5EvalAttackDirect(r,ignoreCode){
    const q=r.q11,s=q.q16,c=r.player(),nearby=q18R4NearbyFacts(r);
    if(r.phase!=='RUNNING'||r.pilot!=='driver'||r.sc||!legal(c)||r.calm())return {ok:false,reason:'not_running',nearby};
    if(q.active)return {ok:false,reason:'busy',nearby};
    if(s.warning)return {ok:false,reason:'defense_warning_priority',nearby};
    if(nearby.alongside)return {ok:false,reason:'alongside_auto_hold',nearby};
    const zInfo=q18ZoneAt(r,c.s);
    if(!zInfo.inZone)return {ok:false,reason:'outside_zone',nearby,zoneInfo:zInfo};
    const ready=q16Ready(r);
    if(!ready||!ready.ready)return {ok:false,reason:(ready&&ready.reason)||'no_target',nearby,zoneInfo:zInfo,ready};
    const o=r.cars.find(x=>x.id===ready.targetId);
    const z=(q17Zone(r,c))||(ready.latched&&s.latch?s.latch.zone:null);
    if(!o||!legal(o)||!z)return {ok:false,reason:'target_invalid',nearby,zoneInfo:zInfo};
    // Q18 R6: a car that has just rejoined from the pit lane makes no duel choice (see r6OpponentPlan), so the player is
    // not offered a corridor against it either. Without this the duel would settle with no rival plan at all.
    if(r6Level(r)>=1&&r6JustOutOfPits(r,o))return {ok:false,reason:'target_just_out_of_pits',nearby,zoneInfo:zInfo};
    const C=q16Candidate(r,o,ready.kind,z,ready.limits);
    if(ready.latched&&q17LatchValid(r,s.latch)&&['too_far','not_local','no_advantage','qualification_lost'].includes(C.reason))C.reason=null;
    if(C.reason)return {ok:false,reason:C.reason,nearby,zoneInfo:zInfo,C};
    // Encounter lock key: same target + kind + zone
    const lockKey='attack:'+(zInfo.zone?zInfo.zone.id:'z')+':'+o.id;
    const existingLock=(q.q18r5&&q.q18r5.lock&&q.q18r5.lock.key===lockKey)?q.q18r5.lock.map:null;
    const dirMap=q18R5BuildDirMap(r,C.plan,c,o,ready.kind,z,existingLock);
    const selectableOptions=[];
    const keys={};
    for(const opt of dirMap.options){
      const freeKeys=opt.safe?opt.keys.filter(k=>q18R4KeyFree(r,k,null,ignoreCode)):[];
      opt.selectable=opt.safe&&freeKeys.length>0;
      opt.blockedReason=opt.selectable?null:(!opt.safe?'route_blocked':'key_held');
      if(opt.selectable){
        selectableOptions.push(opt);
        for(const k of freeKeys)keys[k]=opt.trackSide;
      }
    }
    return {
      ok:selectableOptions.length>0,
      reason:selectableOptions.length>0?null:'no_safe_side',
      kind:ready.kind||'attack',target:o,targetId:o.id,zone:z,zoneInfo:zInfo,C,dirMap,
      lockKey,selectableOptions,keys,nearby
    };
  }
  function q18R5EvalDefendWindow(r,ignoreCode){
    const q=r.q11,w=q.window,c=r.player(),nearby=q18R4NearbyFacts(r);
    if(!w||w.kind!=='defend')return {ok:false,reason:'no_window',nearby};
    if(r.phase!=='RUNNING'||r.pilot!=='driver'||r.sc||!legal(c))return {ok:false,reason:'not_running',nearby};
    if(r.t<w.openT||r.t>=w.closeT-1e-9)return {ok:false,reason:'expired_no_input',nearby};
    if(nearby.alongside)return {ok:false,reason:'alongside_auto_hold',nearby};
    const o=r.cars.find(x=>x.id===w.targetId);
    if(!o||!legal(o))return {ok:false,reason:'target_invalid',nearby};
    const G=q15Gap(r,c,o);
    if(!Number.isFinite(G.gapM)||Math.abs(G.gapM)<=.15)return {ok:false,reason:'target_invalid',nearby};
    if(G.gapM>=0)return {ok:false,reason:'phase_changed_before_press',nearby};
    if(!q17CommitValid(r,w,c,o))return {ok:false,reason:'target_invalid',nearby};
    const z=q17Zone(r,c);
    const liveP=w.q14?q18R4LiveWindowPlan(r,w,c,o,z):w.q15;
    const existingLock=w.q18r5DirLock||null;
    const dirMap=q18R5BuildDirMap(r,liveP,c,o,'defend',z,existingLock);
    const selectableOptions=[];
    const keys={};
    for(const opt of dirMap.options){
      const freeKeys=opt.safe?opt.keys.filter(k=>q18R4KeyFree(r,k,w,ignoreCode)):[];
      opt.selectable=opt.safe&&freeKeys.length>0;
      opt.blockedReason=opt.selectable?null:(!opt.safe?'route_blocked':'key_held');
      if(opt.selectable){
        selectableOptions.push(opt);
        for(const k of freeKeys)keys[k]=opt.trackSide;
      }
    }
    return {
      ok:selectableOptions.length>0,
      reason:selectableOptions.length>0?null:'no_safe_side',
      window:w,kind:'defend',target:o,targetId:o.id,zone:z,liveP,dirMap,selectableOptions,keys,nearby
    };
  }
  function q18R5Input(r,code,openKey){
    const q=r.q11,s=q.q16;
    // In Variant B, J/Space never opens a 2-step menu, never steals E boost, never commits a hidden middle move.
    if(openKey)return q16Reject(r,code,'r5_direct_keys_hint');
    const dir=/^(KeyA|ArrowLeft)$/.test(code)?'left':'right';
    // Reject simultaneous opposing directional keys cleanly.
    const oppKeys=dir==='left'?['KeyD','ArrowRight']:['KeyA','ArrowLeft'];
    if(oppKeys.some(k=>r.Cs[k]||r.Hs[k]))return q16Reject(r,code,'dual_key_conflict');
    // Case 1: Active defense window -> single-commitment directional commit.
    if(q.window&&q.window.kind==='defend'){
      const ev=q18R5EvalDefendWindow(r,code);
      if(!ev.ok&&['expired_no_input','target_invalid','phase_changed_before_press'].includes(ev.reason)){
        abandon(r,ev.reason==='expired_no_input'?'timeout':ev.reason==='phase_changed_before_press'?'phase_changed_before_press':'target_out_of_range');
        return q16Reject(r,code,ev.reason==='phase_changed_before_press'?'target_invalid':ev.reason);
      }
      if(!ev.ok)return q16Reject(r,code,ev.reason);
      const opt=ev.dirMap.byDir[dir];
      if(!opt)return q16Reject(r,code,'no_direction_option');
      if(!opt.selectable)return q16Reject(r,code,opt.blockedReason||'route_blocked');
      const w=q.window;
      w.q15=ev.liveP;w.routes=q17RiskRoutes(ev.liveP);
      w.commitSourceKey=code;w.q18r5TrackSide=dir;w.q18r5Label=opt.label;
      const result=press(r,opt.underlyingSide);
      if(result[0]==='accepted'){
        q.active.sourceKey=code;q.active.openSourceKey=w.sourceKey;s.slow=null;
        r._ev('q16_press',{windowId:w.id,kind:w.kind,targetId:w.targetId,sourceKey:code,openSourceKey:w.sourceKey,grade:q.active.grade,choice:q.active.choice,trackSide:dir,simT:r.t,physicalOnly:true});
      }else q16Reject(r,code,result[1]);
      q16PublishReady(r);return result;
    }
    // Case 2: Defense warning active -> never open attack or leak into upcoming defense!
    if(s.warning)return q16Reject(r,code,'defense_warning_priority');
    // Case 3: Direct single-commitment attack / counter inside zone!
    const ev=q18R5EvalAttackDirect(r,code);
    if(!ev.ok)return q16Reject(r,code,ev.reason);
    const opt=ev.dirMap.byDir[dir];
    if(!opt)return q16Reject(r,code,'no_direction_option');
    if(!opt.selectable)return q16Reject(r,code,opt.blockedReason||'route_blocked');
    // Lock encounter direction binding and execute native zero-slow-mo open + immediate commit on exact same tick!
    if(q.q18r5)q.q18r5.lock={key:ev.lockKey,map:Object.assign({},ev.dirMap.lock)};
    const duration=0.600;
    const meta17={q17:true,limits:copy17(s.latch&&s.latch.limits||q17Limits()),latched:!!s.latch,engageReady:ev.C.Q.valid,routes:q17RiskRoutes(ev.C.plan)};
    open(r,ev.zone,ev.C.pick,Object.assign(meta17,{q16:true,q18r5Direct:true,sourceKey:code,scale:1,durationS:duration}));
    const w=q.window;
    w.commitSourceKey=code;w.q18r5TrackSide=dir;w.q18r5Label=opt.label;w.q18r5DirLock=Object.assign({},ev.dirMap.lock);
    if(w.q17){q17Ev(r,'q17_routes',w,{kind:w.kind,limits:w.limits,routes:w.routes,gapM:w.gapM,actualDistanceM:w.actualDistanceM,gapSec:w.gapSec,r5Direct:true,trackSide:dir});q17LatchClear(r,'r5_direct_commit');}
    s.warning=null;s.slow=null; // Strictly zero slow-mo clock leak!
    const result=press(r,opt.underlyingSide);
    if(result[0]==='accepted'){
      q.active.sourceKey=code;q.active.openSourceKey=code;s.slow=null;
      if(q.q18r5){q.q18r5.lastDirectT=r.t;q.q18r5.directCommits++;}
      r._ev('q18r5_direct_commit',{windowId:w.id,kind:w.kind,targetId:w.targetId,sourceKey:code,trackSide:dir,underlyingSide:opt.underlyingSide,label:opt.label,grade:q.active.grade,simT:r.t,physicalOnly:true});
      r._ev('q16_press',{windowId:w.id,kind:w.kind,targetId:w.targetId,sourceKey:code,openSourceKey:code,grade:q.active.grade,choice:q.active.choice,trackSide:dir,r5Direct:true,simT:r.t,physicalOnly:true});
    }else{
      if(q.window===w)abandon(r,'no_safe_side');
      q16Reject(r,code,result[1]);
    }
    q16PublishReady(r);return result;
  }

  function q18R5FactSource(r){
    return q18R4ReadOnly(r,()=>{
      const nearby=q18R4NearbyFacts(r);
      const c=r&&r.player?r.player():null;
      if(!c||!r)return {version:1,simT:0,tick:0,player:null,nearby,zone:null,upcomingCorner:null,cars:[]};
      const st=r.standings?r.standings():[];
      const posOf=id=>{const row=st.find(x=>x.id===id);return row?row.pos:null;};
      const zInfo=q17Enabled(r)?q18ZoneAt(r,c.s):{inZone:false,approach:false,zone:null,distM:null};
      const nextCorner=r.T.prims.filter(p=>p.kind==='A').map(p=>({p,d:r.T.fwd(c.s,p.s0)})).sort((a,b)=>a.d-b.d)[0]||null;
      const res=resources(r,c);
      const cars=nearby.cars.map(fc=>{
        const o=r.cars.find(x=>x.id===fc.id);
        const closingMps=o?(fc.gapM>=0?(c.v-o.v):(o.v-c.v)):0;
        const latV=o&&Number.isFinite(o.latV)?o.latV:0;
        const sg=nextCorner?nextCorner.p.sg:1;
        const roadSide=o?(o.lat>0.42?'left':o.lat<-0.42?'right':'center'):'center';
        const cornerRole=o&&nextCorner&&nextCorner.d<85?(sg*o.lat>0.42?'inside':sg*o.lat<-0.42?'outside':'center'):null;
        const latTrend=latV>0.35?'moving_left':latV<-0.35?'moving_right':'holding';
        const contesting=fc.alongside||(fc.gapM>0&&fc.actualDistanceM<=20&&closingMps>-0.6)||(fc.gapM<0&&fc.actualDistanceM<=16&&closingMps>0.25);
        return Object.assign({},fc,{
          name:o?(o.name||o.id):fc.id,
          pos:posOf(fc.id),
          x:o?o.x:null,y:o?o.y:null,th:o?o.th:null,v:o?o.v:null,lat:o?o.lat:null,latV,
          closingMps,roadSide,cornerRole,latTrend,
          engagement:fc.alongside?'alongside':contesting?'contesting':'following'
        });
      });
      return {
        version:1,simT:r.t,tick:r.k,variant:r.spec&&r.spec.q18_r5||'R4',
        player:{id:c.id,pos:posOf(c.id),s:c.s,lat:c.lat,latV:c.latV||0,v:c.v,x:c.x,y:c.y,th:c.th,energyPct:res.energyPct,grip:res.grip,tyreWear:res.tyreWear},
        zone:{inZone:!!zInfo.inZone,approach:!!zInfo.approach,id:zInfo.zone?zInfo.zone.id:null,name:zInfo.zone?zInfo.zone.name:null,short:zInfo.zone?zInfo.zone.short:null,color:zInfo.zone?zInfo.zone.color:null,distM:zInfo.distM},
        upcomingCorner:nextCorner?{id:nextCorner.p.id,sg:nextCorner.p.sg,dir:nextCorner.p.sg>0?'left':'right',distM:nextCorner.d}:null,
        nearby,cars
      };
    });
  }
  function q18R5SituationAndCandidates(r,facts){
    const q=r&&r.q11,s=q&&q.q16||{},c=r&&r.player?r.player():null;
    const emptySit={priority:'normal_driving',mode:'idle',kind:null,targetId:null,target:null,canActNow:false,whyNot:'normal_driving',headline:'',subline:'',doNothingMeaning:'保持当前驾驶节奏'};
    const emptyCand={options:[],keys:{},availCount:0,doNothingMeaning:'保持当前驾驶节奏',unifiedLR:isR5B(r)};
    if(!q||!c||r.phase!=='RUNNING'||r.pilot!=='driver')return {situation:emptySit,candidates:emptyCand};
    const findCar=id=>facts.cars.find(x=>x.id===id)||null;
    const describeRival=fc=>{
      if(!fc)return '';
      const idTag=(fc.pos?'P'+fc.pos+' ':'')+fc.name;
      if(fc.alongside)return idTag+' · '+(fc.side==='left'?'左侧并排':fc.side==='right'?'右侧并排':'并排');
      if(fc.gapM<0){
        const dSide=fc.side==='left'?'左后':fc.side==='right'?'右后':'正后';
        return idTag+' · '+dSide+(fc.closingMps>0.25?'拉近':'跟随')+' '+fc.actualDistanceM.toFixed(1)+'m';
      }
      const occ=fc.roadSide==='left'?'占左侧（右有空当）':fc.roadSide==='right'?'占右侧（左有空当）':'居中行驶';
      const move=fc.latTrend==='moving_left'?' · 向左收口':fc.latTrend==='moving_right'?' · 向右收口':'';
      return idTag+' · '+occ+move+' · '+fc.actualDistanceM.toFixed(1)+'m';
    };
    // 1. Active execution (takes priority over opening new choices, while still surfacing alongside safety).
    if(q.active){
      const a=q.active,tc=findCar(a.targetId);
      const alongside=facts.nearby.alongside;
      const blocked=!!(a.q15Blocked||(a.q17&&a.q17.phase==='blocked'));
      const label=a.q18r5Label||(a.q15&&a.q15.routes&&a.q15.routes[a.choice]&&a.q15.routes[a.choice].label)||a.choice;
      const sit={
        priority:alongside?'safety_alongside':'active_execution',
        mode:'active',kind:a.kind,targetId:a.targetId,target:tc,canActNow:false,whyNot:'busy',
        headline:blocked?'路线被封 · 安全收手':alongside?'并排推进 · 保持线路':('正在执行 · '+label),
        subline:tc?describeRival(tc):'',doNothingMeaning:'执行中，保持线路观察车身变化'
      };
      return {situation:sit,candidates:Object.assign({},emptyCand,{doNothingMeaning:sit.doNothingMeaning})};
    }
    // 2. Physical alongside safety constraint (preempts all lane selection).
    if(facts.nearby.alongside){
      const ac=facts.cars.filter(x=>x.alongside);
      const hasL=ac.some(x=>x.side==='left'),hasR=ac.some(x=>x.side==='right');
      const sideTxt=hasL&&hasR?'左右并排':hasL?'左侧并排':hasR?'右侧并排':'并排';
      const sit={
        priority:'safety_alongside',mode:'alongside',kind:null,targetId:ac[0]?ac[0].id:null,target:ac[0]||null,
        canActNow:false,whyNot:'alongside_auto_hold',
        headline:sideTxt+' · 保持线路',subline:'已进入车身并行，系统自动保持线路，不再切线',
        doNothingMeaning:'保持线路，留出车宽净空'
      };
      return {situation:sit,candidates:Object.assign({},emptyCand,{doNothingMeaning:sit.doNothingMeaning})};
    }
    // 3. Variant B unified L/R direct & defense flow.
    if(isR5B(r)){
      if(q.window&&q.window.kind==='defend'){
        const ev=q18R5EvalDefendWindow(r,null),tc=findCar(q.window.targetId);
        const sit={
          priority:'immediate_threat',mode:'defend_open',kind:'defend',targetId:q.window.targetId,target:tc,
          canActNow:ev.ok,whyNot:ev.reason,
          headline:tc?('防守决策 · '+(tc.side==='left'?'左后':tc.side==='right'?'右后':'后方')+'进攻'):'防守决策',
          subline:tc?describeRival(tc):'可单次选侧防守，或不按保持原线',
          doNothingMeaning:r6Level(r)>=2?'不按 = 让：保持原线，把他来的那一侧让给他':'不按：保持当前原走线（无惩罚）'
        };
        return {situation:sit,candidates:{options:ev.dirMap?ev.dirMap.options.filter(x=>x.selectable):[],keys:ev.keys||{},availCount:ev.selectableOptions?ev.selectableOptions.length:0,doNothingMeaning:sit.doNothingMeaning,unifiedLR:true,planStartS:ev.liveP&&ev.liveP.anchor?ev.liveP.anchor.s:null,planLengthM:ev.liveP?ev.liveP.lengthM:null,planConstraints:ev.liveP?ev.liveP.constraints:null}};
      }
      if(s.warning){
        const tc=findCar(s.warning.targetId);
        const dSide=tc?(tc.side==='left'?'左后':tc.side==='right'?'右后':'正后'):'后方';
        const sit={
          priority:'immediate_threat',mode:'defend_warning',kind:'defend',targetId:s.warning.targetId,target:tc,
          canActNow:false,whyNot:'defense_warning_priority',
          headline:s.warning.r6Commit?(dSide+(s.warning.r6Commit.kind==='lane_change'?'已出线':'已错开车身')+' · 准备防守'):(dSide+'逼近 · 准备防守'),subline:tc?describeRival(tc):'后车接近中 · 尚未开放切线',
          doNothingMeaning:'观察后车收口方向，开放后再决定是否切线'
        };
        return {situation:sit,candidates:Object.assign({},emptyCand,{doNothingMeaning:sit.doNothingMeaning})};
      }
      const ev=q18R5EvalAttackDirect(r,null);
      if(ev.ok){
        const tc=findCar(ev.targetId);
        const sit={
          priority:'attack_opportunity',mode:'attack_ready',kind:ev.kind,targetId:ev.targetId,target:tc,
          canActNow:true,whyNot:null,
          headline:(ev.kind==='counter'?'反击机会':'可选路线')+' · '+(facts.zone.short||'超车区'),
          subline:tc?describeRival(tc):'直接按对应方向提交，不按则保持跟车',
          doNothingMeaning:'不按：保持当前跟车节奏（无惩罚）'
        };
        return {situation:sit,candidates:{options:ev.selectableOptions,keys:ev.keys,availCount:ev.selectableOptions.length,doNothingMeaning:sit.doNothingMeaning,unifiedLR:true,planStartS:ev.C&&ev.C.plan&&ev.C.plan.anchor?ev.C.plan.anchor.s:null,planLengthM:ev.C&&ev.C.plan?ev.C.plan.lengthM:null,planConstraints:ev.C&&ev.C.plan?ev.C.plan.constraints:null}};
      }
      // Early neutral observation (outside zone, approaching rival, or non-contesting nearby car).
      const rel=facts.cars.find(x=>x.gapM<0&&x.closingMps>0.35&&x.actualDistanceM<=18)||facts.cars.find(x=>x.gapM>0&&x.actualDistanceM<=24)||facts.cars[0]||null;
      if(rel){
        const isRear=rel.gapM<0;
        const sit={
          priority:'early_observation',mode:'observe',kind:isRear?'defend':'attack',targetId:rel.id,target:rel,
          canActNow:false,whyNot:ev.reason||'observe_only',
          headline:isRear?((rel.side==='left'?'左后':rel.side==='right'?'右后':'后方')+(rel.closingMps>0.35?'正在拉近':'跟随中')):
            (rel.engagement==='following'?'接近前车 · 尚未争线':(rel.roadSide==='left'?'前车占左侧 · 右有空当':rel.roadSide==='right'?'前车占右侧 · 左有空当':'前车居中')),
          subline:facts.zone.inZone?(ev.reason==='no_safe_side'?'当前无安全空道 · 保持原线':'区内跟近观察中'):(facts.zone.approach?'距'+facts.zone.short+'约 '+Math.round(facts.zone.distM)+'m · 区外未授权':'区外观察 · 未授权切线'),
          doNothingMeaning:'继续观察车距与前车占位'
        };
        return {situation:sit,candidates:Object.assign({},emptyCand,{doNothingMeaning:sit.doNothingMeaning})};
      }
      return {situation:emptySit,candidates:emptyCand};
    }
    // 4. Variant A (or R4): Read directly from untouched M2.Q18R4.selection(r) + neutral world facts!
    const sel=q18R4Selection(r);
    const tc=findCar(sel.targetId)||(facts.cars[0]||null);
    const prio=sel.mode==='window'&&sel.kind==='defend'?'immediate_threat':sel.mode==='warning'?'immediate_threat':(sel.mode==='window'||sel.mode==='ready')?'attack_opportunity':tc?'early_observation':'normal_driving';
    const sit={
      priority:prio,mode:sel.mode,kind:sel.kind,targetId:tc?tc.id:sel.targetId,target:tc,
      canActNow:sel.canOpen||sel.canCommit,whyNot:sel.reason,
      headline:tc?describeRival(tc):'',subline:'',doNothingMeaning:'保持原线'
    };
    return {situation:sit,candidates:{options:sel.choices.map(side=>Object.assign({id:side,underlyingSide:side},sel.routes[side])),keys:sel.keys,availCount:sel.availRoutes,doNothingMeaning:'不按则保持原线',unifiedLR:false}};
  }
  function q18R5Motion(r){
    const q=r&&r.q11,a=q&&q.active,c=r&&r.player?r.player():null;
    if(!a||!c)return null;
    const o=r.cars.find(x=>x.id===a.targetId);
    const curGap=o?trackGap(r,c,o):null;
    const gapDelta=Number.isFinite(curGap)&&Number.isFinite(a.startGap)?(curGap-a.startGap):null;
    const playerLatDelta=Number.isFinite(a.startPlayerLat)?(c.lat-a.startPlayerLat):0;
    const targetLatDelta=(o&&Number.isFinite(a.startTargetLat))?(o.lat-a.startTargetLat):0;
    return {
      windowId:a.id,kind:a.kind,targetId:a.targetId,choice:a.choice,
      trackSide:a.q18r5TrackSide||null,label:a.q18r5Label||a.choice,
      progress:a.q15?a.q15.progress||0:0,
      playerLatDeltaM:+playerLatDelta.toFixed(3),
      targetLatDeltaM:+targetLatDelta.toFixed(3),
      currentGapM:Number.isFinite(curGap)?+curGap.toFixed(3):null,
      gapDeltaM:Number.isFinite(gapDelta)?+gapDelta.toFixed(3):null,
      blocked:!!(a.q15Blocked||(a.q17&&a.q17.phase==='blocked')),
      blockedReason:a.q15&&a.q15.blockedReason||null,
      yielding:!!(a.q17&&a.q17.clearance&&a.q17.clearance.yielding),
      avoiding:!!(a.q18Avoid&&a.q18Avoid.active&&r.t<a.q18Avoid.untilT),
      lateBrakeActive:!!(c.agent&&c.agent.mem&&c.agent.mem.q17LateBrake&&c.agent.mem.q17LateBrake.active),
      boostActive:!!(c.q18DuelBoostUntilT&&r.t<c.q18DuelBoostUntilT)
    };
  }
  function q18R5Outcome(r){
    const last=r&&r.q11&&r.q11.last;
    if(!last||last.pending)return null;
    return {
      windowId:last.windowId||last.id||null,kind:last.kind||null,targetId:last.targetId||null,
      success:!!last.success,outcome:last.outcome||null,defendOutcome:last.defendOutcome||null,
      r5Outcome:last.r5Outcome||null,r5Title:last.r5Title||null,r5Reason:last.r5Reason||last.causeText||null,
      thirdCarPosDrop:!!last.thirdCarPosDrop,trackSide:last.trackSide||null,
      fromPos:last.q17?last.q17.fromPos:null,toPos:last.q17?last.q17.toPos:null,
      actualEndGapM:last.actualEndGapM??null
    };
  }
  function q18R5CanCommit(r,dirOrSide){
    return q18R4ReadOnly(r,()=>{
      if(!r||!r.q11)return {ok:false,reason:'not_running'};
      if(!isR5B(r))return q18R4CanSubmitInternal(r,dirOrSide,null);
      const dir=(dirOrSide==='left'||dirOrSide==='right')?dirOrSide:null;
      if(!dir)return {ok:false,reason:'invalid_direction'};
      if(r.q11.window&&r.q11.window.kind==='defend'){
        const ev=q18R5EvalDefendWindow(r,null);
        if(!ev.ok)return {ok:false,reason:ev.reason,mode:'defend_open'};
        const opt=ev.dirMap.byDir[dir];
        return {ok:!!(opt&&opt.selectable),reason:opt?(opt.blockedReason||null):'no_direction_option',mode:'defend_open',underlyingSide:opt?opt.underlyingSide:null,targetId:ev.targetId};
      }
      const ev=q18R5EvalAttackDirect(r,null);
      if(!ev.ok)return {ok:false,reason:ev.reason,mode:'attack_direct'};
      const opt=ev.dirMap.byDir[dir];
      return {ok:!!(opt&&opt.selectable),reason:opt?(opt.blockedReason||null):'no_direction_option',mode:'attack_direct',underlyingSide:opt?opt.underlyingSide:null,targetId:ev.targetId};
    });
  }
  function q18R5Snapshot(r){
    return q18R4ReadOnly(r,()=>{
      const factSource=q18R5FactSource(r);
      const {situation,candidates}=q18R5SituationAndCandidates(r,factSource);
      const motion=q18R5Motion(r);
      const outcome=q18R5Outcome(r);
      return {
        version:1,
        variant:r&&r.spec&&r.spec.q18_r5||'R4',
        gradeNeutral:isR5GradeNeutral(r),
        factSource,situation,candidates,
        commit:{active:!!motion,canActNow:situation.canActNow,mode:situation.mode,keys:candidates.keys},
        motion,outcome
      };
    });
  }
  M2.Q18R5=Object.freeze({
    version:1,
    factSource:q18R5FactSource,
    situation:r=>q18R5Snapshot(r).situation,
    candidates:r=>q18R5Snapshot(r).candidates,
    canCommit:q18R5CanCommit,
    motion:q18R5Motion,
    outcome:q18R5Outcome,
    snapshot:q18R5Snapshot
  });

  // ============================================================================
  // Q18 R6 (spec.q18_r6 = 'p0' | 'p1' | 'p2a', cumulative; requires q18_r5 === 'B').
  //   P0  the duel target is no longer lane-locked: it makes ONE deterministic, visible
  //       choice from visible state and executes it through its own native AI line.
  //   P1  the defense warning is bound to a rival's already-observed commitment; the
  //       scripted force-brake is off; settlement reports only observed native facts.
  //   P2a corridors are named as corridors (no divebomb / switchback / late-brake promise).
  //   P3  control variables are logged; settlement carries judgement / execution / result.
  // Nothing here writes a pose, velocity, distance, rank or energy. No randomness.
  // The rival never reads the player's key: every rule input is a car position / speed.
  // ============================================================================
  const R6_LEVELS=Object.freeze({p0:1,p1:2,p2a:3});
  const r6Level=r=>isR5B(r)?(R6_LEVELS[r.spec.q18_r6]||0):0;
  // Q18 R7 (src/q18_r7.js): only on top of R6 p2a. Absent spec.q18_r7 => level 0 => every R7 branch below is dead.
  const R7_LEVELS=Object.freeze({p0:1,p1:2,p2:3,full:4});
  const r7Level=r=>r6Level(r)>=3?(R7_LEVELS[r.spec.q18_r7]||0):0;
  const R6_RULES=Object.freeze({observeS:.8,minMoveM:.35,moveNeedM:.5,sideBandM:.35,planLifeS:12,
    planRangeM:30,planGapS:2.0,planMinClosingMps:-.5,pitExitGraceS:4,
    concedeGrip:.62,concedeLiftS:.8,insideFrac:.75,cutMinCornerM:6,
    playerInsideM:M2.CAR_BODY.width*.75,playerInsideRangeM:6,
    roomOverlapM:M2.CAR_BODY.length+.6,roomMinM:M2.CAR_BODY.width+.30,
    rearRangeM:16,commitMoveM:.35,commitLatVMps:.5,commitOffsetM:M2.CAR_BODY.width*.75,commitOffsetRangeM:8,
    warnGapS:1.10,openGapS:1.10,warningS:.90,defendWindowS:1.15,commitFreshS:1.0,
    forcedRangeM:8,forcedLatM:1.3,forcedBrakeS:.12,forcedLiftS:.25,reachedM:.4,yieldWatchS:6});
  const R6_PLAN_TEXT=Object.freeze({cover_inside:'守内',cut_inside:'切内一次',hold_inside:'贴内保持',hold_outside:'让内线 · 留在外侧',concede:'放弃'});
  function r6ControlVars(r){
    const c=r.player(),a=c.agent||{};
    return {driverId:r.spec.driver||a.id||null,driverName:a.drv&&a.drv.who||null,ratings:a.rt?Object.assign({},a.rt):null,
      pace:a.pace||null,ai_level:r.aiLevel?r.aiLevel.id:null,ai_level_name:r.aiLevel?r.aiLevel.name:null,
      ai_ids:r.cars.filter(x=>x.ai).map(x=>x.id),seed:r.spec.seed==null?null:r.spec.seed,
      field:r.spec.q13_field||'standard',route:r.spec.q12_route||null,tyre:c.tyre||(c.cfg&&c.cfg.parts.tyre)||null};
  }
  function r6Init(r){
    const level=r6Level(r);
    r.q11.r6={version:1,level,mode:r.spec.q18_r6,plans:{},rear:{},yieldWatch:null,planCount:0};
    r.q18R6Room=car=>r6Room(r,car);
    r._ev('q18r6_init',{level,mode:r.spec.q18_r6,rules:R6_RULES,control:r6ControlVars(r),
      opponentRule:'visible-state rule, no randomness, never reads player keys',physicalOnly:true});
  }
  function r6Corner(r,c){
    const cur=r.T.primAt(r.T.norm(c.s));if(cur.kind==='A')return {p:cur,d:0};
    return r.T.prims.filter(p=>p.kind==='A').map(p=>({p,d:r.T.fwd(c.s,p.s0)})).sort((a,b)=>a.d-b.d)[0]||null;
  }
  // Minimum-room backstop: while body-overlapped with the player, a planned rival's own
  // line may not sweep inside the player's side. Clamps its steering TARGET only.
  function r6Room(r,car){
    const S=r.q11&&r.q11.r6;if(!S||car.isPlayer||r.sc||!legal(car))return null;
    const a=r.q11.active,involved=a&&a.targetId===car.id||Object.values(S.plans).some(p=>p.targetId===car.id&&r.t<p.untilT);
    if(!involved)return null;
    const p=r.player();if(!legal(p))return null;
    const g=trackGap(r,p,car);if(!Number.isFinite(g)||Math.abs(g)>=R6_RULES.roomOverlapM)return null;
    const d=car.lat-p.lat;if(Math.abs(d)<.3)return null;
    return {side:d>0?1:-1,lat:p.lat,min:R6_RULES.roomMinM};
  }
  function r6DestFree(r,o,dest,c){
    const body=M2.CAR_BODY,need=body.width+.30;
    for(const x of r.cars){
      if(x===o||!legal(x))continue;
      const g=trackGap(r,o,x);if(!Number.isFinite(g))continue;
      const near=Math.abs(g)<body.length+.8+Math.abs(o.v-x.v)*.5;
      if(!near)continue;
      if((x.lat-o.lat)*(x.lat-dest)<=0||Math.abs(dest-x.lat)<need)return false;
    }
    return true;
  }
  function r6JustOutOfPits(r,o){return Number.isFinite(o.lastPitK)&&(r.k-o.lastPitK)*M2.TIME.h_s<R6_RULES.pitExitGraceS;}
  // The single deterministic choice. Inputs are visible car state only.
  //   cannot contest (no defend ability / low grip / much slower)   -> concede (no throttle, no cover)
  //   player already holds the inside door alongside                -> hold_outside
  //   already on the inside half                                    -> cover_inside (or hold_inside if already there)
  //   on the outside half                                           -> cut_inside ONCE (cost: tighter radius = exit speed)
  //   centred                                                       -> cover_inside
  //   destination not free / corner too close                       -> hold_outside
  function r6OpponentPlan(r,c,o,why,keyTag){
    const S=r.q11.r6;if(!S||!legal(o)||r.sc)return null;
    // A car that has just rejoined from the pit lane (slow, at the track edge, fresh AI memory) is not a duel rival yet.
    // Found in a 150 s natural race: its "cut inside" was logged at the pit_exit tick and was not visible within 0.8 s.
    if(r6JustOutOfPits(r,o))return null;
    const zi=q18ZoneAt(r,c.s),key=keyTag!=null?(r.lapOf(c)||1)+':'+keyTag+':'+o.id:(r.lapOf(c)||1)+':'+(zi.zone?zi.zone.id:'z')+':'+o.id;
    if(S.plans[key])return S.plans[key];
    const K=r6Corner(r,o),agent=o.ai||o.agent,mem=agent&&agent.mem;if(!K||!agent||!mem)return null;
    const ctl=agent.ctl||agent.def&&agent.def.ctl||M2.AI_CTL,sg=K.p.sg||1;
    const laneMax=r.T.HW-(ctl.edge_margin||.7),inside=sg*o.lat,playerInside=sg*(c.lat-o.lat);
    const g=trackGap(r,c,o),O=resources(r,o),closing=c.v-o.v,canDefend=!!(agent.lv&&agent.lv.defend);
    const dest=clamp(sg*laneMax*R6_RULES.insideFrac,-laneMax,laneMax),free=r6DestFree(r,o,dest,c);
    // A lateral move needs road before the corner; inside the corner (or within cutMinCornerM of it) the car keeps its side.
    const room=K.d>=R6_RULES.cutMinCornerM;
    // A move must be finishable, at the car's own lane rate, before the attacker arrives. Otherwise it keeps its side.
    // Being caught by a faster car is NOT a reason to concede: that is exactly when a driver defends.
    const tMove=Math.abs(dest-o.lat)/Math.max(.5,ctl.lane_rate||2);
    const tArrive=closing>.2&&Number.isFinite(g)?Math.max(0,g-M2.CAR_BODY.length)/closing:Infinity,inTime=tMove<=tArrive;
    const can=free&&room&&inTime,noMove=!free?'inside_not_free':!room?'corner_too_close':'attacker_arrives_first';
    let plan,reason;
    if(!canDefend||(S.r7Concede?S.r7Concede(O.grip):O.grip<R6_RULES.concedeGrip)){plan='concede';reason=!canDefend?'no_defend_ability':'low_grip';}
    else if(playerInside>=R6_RULES.playerInsideM&&Number.isFinite(g)&&g<R6_RULES.playerInsideRangeM){plan='hold_outside';reason='player_already_inside';}
    else if(inside>=R6_RULES.sideBandM){const already=Math.abs(dest-o.lat)<R6_RULES.moveNeedM;plan=!already&&can?'cover_inside':'hold_inside';reason=already?'already_on_inside_line':can?'on_inside_half':noMove;}
    else if(inside<=-R6_RULES.sideBandM){plan=can?'cut_inside':'hold_outside';reason=can?'on_outside_half':noMove;}
    else{plan=can?'cover_inside':'hold_outside';reason=can?'centred':noMove;}
    const nowS=r.k*M2.TIME.h_s,moves=plan==='cover_inside'||plan==='cut_inside';
    // Offset from the rival's OWN racing line. The racing line itself sweeps outside-inside-outside, so absolute lateral
    // movement alone cannot tell "covering" from "just driving the line"; this offset can.
    const offLine=()=>mem.lnB?o.lat-M2.lines.E(mem.lnB,o.s):null,off0=offLine();
    let line=null;
    if(moves)line=M2.lines.r6Hold(mem,r.T,o.s,o.v,K.p,dest,nowS,'def',ctl,o.lat);
    else if(plan==='hold_outside')line=M2.lines.r6Hold(mem,r.T,o.s,o.v,K.p,clamp(o.lat,-laneMax,laneMax),nowS,'yld',ctl,o.lat);
    else if(plan==='hold_inside')mem.defCoolUntilS=nowS+(ctl.def_cool_s||7);
    else {
      // Concede must still be visible: no throttle AND no move to the inside (hold the current lateral through the corner).
      line=M2.lines.r6Hold(mem,r.T,o.s,o.v,K.p,clamp(o.lat,-laneMax,laneMax),nowS,'yld',ctl,o.lat);
      mem.r6LiftUntilS=nowS+R6_RULES.concedeLiftS;
    }
    const row={key,targetId:o.id,plan,planText:R6_PLAN_TEXT[plan],reason,why,commitT:r.t,commitK:r.k,untilT:r.t+R6_RULES.planLifeS,
      cornerId:K.p.id,cornerSign:sg,startLat:o.lat,destLat:moves?dest:o.lat,startV:o.v,nativeLine:line,
      rule:{insideM:inside,playerInsideM:playerInside,gapM:Number.isFinite(g)?g:null,grip:O.grip,canDefend,closingMps:closing,cornerDistM:K.d,destFree:free,
        moveTimeS:tMove,attackerArrivesInS:Number.isFinite(tArrive)?tArrive:null,moveInTime:inTime},
      offLineAtCommit:off0,
      obs:{latDelta:0,maxAbsLatDelta:0,latDeltaAtObserve:null,offLineDelta:off0==null?null:0,maxAbsOffLineDelta:off0==null?null:0,offLineDeltaAtObserve:null,
        brakeS:0,liftS:0,forcedBrakeS:0,forcedLiftS:0,minV:o.v,observed:false}};
    S.plans[key]=row;S.planCount++;
    const a=r.q11.active;
    if(a&&a.targetId===o.id&&a.q15&&a.q15.opponentRoute){a.q15.opponentRoute={knots:[[0,o.lat],[1,row.destLat]],lengthM:Math.max(12,o.v*1.3),safe:true};a.q15.opponentAnchor={s:o.s,dist:o.dist,lat:o.lat};}
    r._ev('q18r6_opponent_plan',{targetId:o.id,opponentPlan:plan,opponentPlanText:row.planText,opponentCommitT:r.t,reason,why,
      cornerId:row.cornerId,cornerSign:sg,startLat:row.startLat,destLat:row.destLat,rule:row.rule,nativeLine:line,
      readsPlayerKey:false,random:false,physicalOnly:true});
    return row;
  }
  // Is rival o being limited by the player c directly ahead of it, through its own native traffic envelope?
  function r6ForcedBy(r,o,c){
    const ag=o.ai||o.agent,d=ag&&ag.mem&&ag.mem.q16Control;if(!d||!o.ctrl)return null;
    const gp=trackGap(r,o,c);if(!Number.isFinite(gp)||gp<=0||gp>R6_RULES.forcedRangeM)return null;
    if(Math.abs(c.lat-o.lat)>=R6_RULES.forcedLatM)return null;
    if(!(Number.isFinite(d.externalVt)&&Number.isFinite(d.routeVt)&&d.externalVt<d.routeVt-1e-6))return null;
    for(const x of r.cars){
      if(x===o||x===c||!legal(x))continue;
      const gx=trackGap(r,o,x);
      if(Number.isFinite(gx)&&gx>0&&gx<gp&&Math.abs(x.lat-o.lat)<R6_RULES.forcedLatM)return null;
    }
    return o.ctrl.pedal==='brake'?'brake':o.ctrl.pedal==='coast'?'lift':null;
  }
  function r6OpponentFacts(P){
    if(!P)return {opponentPlan:null,opponentCommitT:null,opponentLatDelta:null,opponentBrake:false,opponentLift:false};
    const O=P.obs;
    return {opponentPlan:P.plan,opponentPlanText:P.planText,opponentCommitT:P.commitT,opponentReason:P.reason,opponentWhy:P.why,
      opponentLatDelta:O.latDelta,opponentMaxAbsLatDelta:O.maxAbsLatDelta,opponentLatDeltaAtObserve:O.latDeltaAtObserve,
      opponentOffLineDelta:O.offLineDelta,opponentMaxAbsOffLineDelta:O.maxAbsOffLineDelta,opponentOffLineDeltaAtObserve:O.offLineDeltaAtObserve,
      opponentBrake:O.brakeS>0,opponentBrakeS:O.brakeS,opponentLift:O.liftS>0,opponentLiftS:O.liftS,
      opponentForcedBrakeS:O.forcedBrakeS,opponentForcedLiftS:O.forcedLiftS,opponentStartV:P.startV,opponentMinV:O.minV,
      opponentStartLat:P.startLat,opponentDestLat:P.destLat};
  }
  function r6Step(r){
    const S=r.q11.r6;if(!S)return;
    const c=r.player(),h=M2.TIME.h_s;
    for(const key of Object.keys(S.plans)){
      const P=S.plans[key];if(P.done)continue;
      const o=r.cars.find(x=>x.id===P.targetId);
      if(!o||!legal(o)||r.t>=P.untilT){P.done=true;continue;}
      const O=P.obs;O.latDelta=o.lat-P.startLat;O.maxAbsLatDelta=Math.max(O.maxAbsLatDelta,Math.abs(O.latDelta));O.minV=Math.min(O.minV,o.v);
      const m6=(o.ai||o.agent||{}).mem;
      if(P.offLineAtCommit!=null&&m6&&m6.lnB){O.offLineDelta=o.lat-M2.lines.E(m6.lnB,o.s)-P.offLineAtCommit;O.maxAbsOffLineDelta=Math.max(O.maxAbsOffLineDelta,Math.abs(O.offLineDelta));}
      if(o.ctrl){if(o.ctrl.pedal==='brake')O.brakeS+=h;else if(o.ctrl.pedal==='coast')O.liftS+=h;}
      const f=r6ForcedBy(r,o,c);if(f==='brake')O.forcedBrakeS+=h;else if(f==='lift')O.forcedLiftS+=h;
      if(!O.observed&&r.t-P.commitT>=R6_RULES.observeS-1e-9){
        O.observed=true;O.latDeltaAtObserve=O.latDelta;O.offLineDeltaAtObserve=O.offLineDelta;
        const moved=Math.abs(O.latDelta)>=R6_RULES.minMoveM;
        const visible=P.plan==='cover_inside'||P.plan==='cut_inside'?moved:P.plan==='concede'?O.liftS+O.brakeS>0:true;
        O.visibleChoice=visible;
        r._ev('q18r6_opponent_obs',Object.assign({targetId:o.id,observeS:R6_RULES.observeS,visibleChoice:visible,
          movedAtLeastMinM:moved,physicalOnly:true},r6OpponentFacts(P)));
      }
    }
    if(S.level>=2){
      // Rear cars: record an ALREADY OBSERVED commitment (never a qualification score).
      const seen={};
      for(const o of r.cars){
        if(o===c||!legal(o)||!legal(c))continue;
        const g=trackGap(r,c,o);if(!Number.isFinite(g)||g>=-.15||g<-R6_RULES.rearRangeM)continue;
        const ang=Math.atan2(Math.sin(o.th-c.th),Math.cos(o.th-c.th));if(Math.abs(ang)>=.65)continue;
        seen[o.id]=true;
        const rec=S.rear[o.id]||(S.rear[o.id]={lat0:o.lat,t0:r.t,commit:null});
        const ag=o.ai||o.agent,passing=!!(ag&&ag.mem&&ag.mem.passing),rel=o.lat-c.lat,offset=Math.abs(rel),moved=Math.abs(o.lat-rec.lat0);
        const latV=o.latV||0,closing=o.v-c.v,away=rel*latV>=0;
        const laneChange=passing&&(moved>=R6_RULES.commitMoveM||Math.abs(latV)>=R6_RULES.commitLatVMps&&away)&&offset>=.2;
        const offsetClosing=offset>=R6_RULES.commitOffsetM&&closing>.3&&g>-R6_RULES.commitOffsetRangeM;
        if(laneChange||offsetClosing){
          if(!rec.commit){
            rec.commit={kind:laneChange?'lane_change':'offset_closing',obsT:r.t,obsK:r.k,liveT:r.t,trackSide:rel>0?'left':'right',
              movedM:moved,latVMps:latV,offsetM:offset,closingMps:closing,gapM:g,nativePassing:passing};
            r._ev('q18r6_rear_commit',Object.assign({targetId:o.id,physicalOnly:true},rec.commit));
          } else {rec.commit.trackSide=rel>0?'left':'right';rec.commit.offsetM=offset;rec.commit.liveGapM=g;rec.commit.liveT=r.t;}
        } else if(rec.commit&&!passing&&offset<.3){rec.commit=null;rec.lat0=o.lat;rec.t0=r.t;}
      }
      for(const id of Object.keys(S.rear))if(!seen[id])delete S.rear[id];
      // No-press follow-up: "I let him go" must be reported as exactly that.
      const Y=S.yieldWatch;
      if(Y){
        const o=r.cars.find(x=>x.id===Y.targetId),g=o?trackGap(r,c,o):NaN;
        const f=o&&legal(o)?r6ForcedBy(r,o,c):null;if(f==='brake')Y.forcedBrakeS+=h;else if(f==='lift')Y.forcedLiftS+=h;
        let outcome=null;
        if(r.q11.active||r.q11.window&&r.q11.window.targetId===Y.targetId)outcome='superseded';
        else if(!o||!legal(o)||!legal(c)||r.sc||!Number.isFinite(g))outcome='interrupted';
        else if(g>M2.CAR_BODY.length*.5)outcome='let_through';
        else if(r.t>=Y.untilT||g<-R6_RULES.rearRangeM)outcome='not_taken';
        if(outcome){
          S.yieldWatch=null;
          const name=Y.targetId,forced=Y.forcedBrakeS>=R6_RULES.forcedBrakeS||Y.forcedLiftS>=R6_RULES.forcedLiftS;
          const title=outcome==='let_through'?'让过 · 他干净过去了':outcome==='not_taken'?'未防守 · 他没有过来':outcome==='interrupted'?'交锋中断':null;
          const text=outcome==='let_through'?('我没有按，'+name+' 从'+(Y.trackSide==='left'?'左侧':Y.trackSide==='right'?'右侧':'旁侧')+'过去了（未防守，不记为失守）'):
            outcome==='not_taken'?('我没有按，'+name+' 仍在身后'+(forced?'，其间他自己收过油':'')+'（未防守，不记为守住）'):'车辆或赛况变化';
          if(title){
            const row={windowId:Y.windowId,targetId:Y.targetId,kind:'defend',noPress:true,outcome,r5Outcome:outcome==='let_through'?'let_through':'no_input_ended',
              r5Title:title,r5Reason:text,success:false,gapM:Number.isFinite(g)?g:null,forcedBrakeS:Y.forcedBrakeS,forcedLiftS:Y.forcedLiftS,
              watchedS:r.t-Y.startT,physicalOnly:true};
            r.q11.last=Object.assign({},row,{untilT:r.t+2.5,causeText:text,grade:'Pass'});
            r._ev('q18r6_yield_result',row);
          }
        }
      }
    }
  }
  function r6Threats(r,c,z){
    const S=r.q11.r6,out=[];
    for(const o of r.cars){
      if(o===c||!legal(o))continue;
      const rec=S.rear[o.id];if(!rec||!rec.commit)continue;
      // The commitment must still be happening (pulling out, or offset and closing) within commitFreshS, not merely have
      // happened once. Found in 150 s natural races: warnings were bound to commitments first seen 3.9 s and 6.5 s earlier.
      if(r.t-rec.commit.liveT>R6_RULES.commitFreshS)continue;
      const Q=q15Qualify(r,c,o,'defend',z),G=Q.G;
      if(!(G.gapM<-.15&&G.forward<0&&G.aligned&&G.gapSec<=R6_RULES.warnGapS&&c.v>=5&&o.v>=4&&o.v-c.v>-.3))continue;
      out.push({o,Q,commit:Object.assign({},rec.commit)});
    }
    return out.sort((a,b)=>a.Q.G.gapSec-b.Q.G.gapSec);
  }
  function r6DefenseValid(r,c,o,Q){
    const S=r.q11.r6,rec=S&&S.rear[o.id],G=Q.G;
    return !!(rec&&rec.commit)&&legal(c)&&legal(o)&&c.v>=5&&o.v>=4&&G.aligned&&G.forward<0&&G.gapM<-.15&&G.gapSec<=R6_RULES.openGapS;
  }
  // Committed defense: no scripted force. Count the rival's own native brake / lift while
  // it is directly behind the player, and resolve on physical facts.
  function r6DefendStep(r,a,c,o,g){
    const h=M2.TIME.h_s;
    const D=a.r6d||(a.r6d={startT:r.t,rivalLat0:o.lat,rivalV0:o.v,rivalLatDelta:0,rivalMaxAbsLatDelta:0,rivalMinV:o.v,
      forcedBrakeS:0,forcedLiftS:0,rawBrakeS:0,rawLiftS:0,reached:false,aheadSinceT:null,cornerSeen:false,exitT:null,forcedT:null});
    const f=r6ForcedBy(r,o,c);if(f==='brake')D.forcedBrakeS+=h;else if(f==='lift')D.forcedLiftS+=h;
    if(o.ctrl){if(o.ctrl.pedal==='brake')D.rawBrakeS+=h;else if(o.ctrl.pedal==='coast')D.rawLiftS+=h;}
    D.rivalLatDelta=o.lat-D.rivalLat0;D.rivalMaxAbsLatDelta=Math.max(D.rivalMaxAbsLatDelta,Math.abs(D.rivalLatDelta));D.rivalMinV=Math.min(D.rivalMinV,o.v);
    if(Math.abs(c.lat-a.lat)<R6_RULES.reachedM)D.reached=true;
    const forced=D.forcedBrakeS>=R6_RULES.forcedBrakeS||D.forcedLiftS>=R6_RULES.forcedLiftS;
    if(forced&&D.forcedT==null){
      D.forcedT=r.t;
      r._ev('q18r6_forced',{windowId:a.id,targetId:o.id,forcedBrakeS:D.forcedBrakeS,forcedLiftS:D.forcedLiftS,
        speedBefore:D.rivalV0,speedNow:o.v,gapM:g,native:true,scripted:false,physicalOnly:true});
    }
    if(g>.3){
      if(D.aheadSinceT==null)D.aheadSinceT=r.t;
      if(r.t-D.aheadSinceT>=.35&&g>M2.CAR_BODY.length*.5){resolve(r,'physical_outcome');return true;}
    } else D.aheadSinceT=null;
    const p=r.T.primAt(r.T.norm(c.s));
    if(p.id===a.q14.cornerId)D.cornerSeen=true;else if(D.cornerSeen&&D.exitT==null)D.exitT=r.t;
    const clearBehind=g<-(M2.CAR_BODY.length+1);
    if(clearBehind&&(D.forcedT!=null&&r.t-D.forcedT>=.6||D.exitT!=null&&r.t-D.exitT>=.5)){resolve(r,'physical_outcome');return true;}
    if(g<-Math.max(10,c.v*.9)&&r.t-D.startT>1.5){resolve(r,'physical_outcome');return true;}
    return false;
  }
  // Judgement is frozen from the facts at the press tick; it is never derived from the result.
  function r6Judge(r,a,c,o,plan){
    const P=a.q15,R=P.routes[a.choice],minSep=P.constraints.minSeparationM,body=M2.CAR_BODY;
    if(a.kind==='defend'){
      const rel=o.lat-c.lat,from=rel>.15?'left':rel<-.15?'right':'center',chosen=a.q18r5TrackSide||null;
      // For a defense the press is a choice of which space to give up, so this records a fact, not a verdict.
      const covers=from==='center'?null:chosen===from;
      return {ok:covers,coversRivalSide:covers,basis:'rival_side_at_press',rivalFrom:from,chosen,rivalRelLatM:rel,
        text:covers===null?'按键当刻他在正后方':covers?'我封的是他来的那一侧':'我留出了他来的那一侧'};
    }
    const L=R.lat,sideWord=a.choice==='inner'?'封内':a.choice==='outer'?'封外':'封中路';
    const third=r.cars.some(x=>x!==c&&x!==o&&legal(x)&&Math.abs(trackGap(r,c,x))<body.length+2&&Math.abs(L-x.lat)<minSep);
    const freeNow=R.safe===true&&Math.abs(L-o.lat)>=minSep-.05&&!third;
    const visibleBefore=!!plan&&plan.commitT<r.t-1e-9&&(plan.plan==='cover_inside'||plan.plan==='cut_inside');
    const sealing=visibleBefore&&Math.abs(L-plan.destLat)<minSep&&(Math.abs(o.lat-plan.startLat)>=.15||Math.abs(o.latV||0)>=.3);
    const ok=freeNow&&!sealing;
    return {ok,basis:'nearby_facts_at_press',corridorLat:L,rivalLat:o.lat,rivalLatV:o.latV||0,sideFreeAtPress:freeNow,thirdCarInCorridor:third,
      rivalAlreadySealing:sealing,rivalPlanVisibleBeforePress:visibleBefore,
      text:ok?'判断对 · 按键当刻这一侧是空的':sealing?('判断错 · 对手已'+sideWord):third?'判断错 · 该侧已有第三车':'判断错 · 该侧当刻不空'};
  }
  function r6Settle(r,a,row,X){
    const S=r.q11.r6,c=r.player(),level=S.level,defend=a.kind==='defend',D=a.r6d||null;
    const plan=a.r6&&a.r6.planKey?S.plans[a.r6.planKey]:null;
    const judge=a.r6&&a.r6.judge||null,tgt=a.targetId||'原对手';
    const facts=defend?{opponentPlan:'native_attack',opponentPlanText:'原生进攻',opponentCommitT:a.r6&&a.r6.rearCommit?a.r6.rearCommit.obsT:null,
        opponentCommitKind:a.r6&&a.r6.rearCommit?a.r6.rearCommit.kind:null,
        opponentLatDelta:D?D.rivalLatDelta:null,opponentMaxAbsLatDelta:D?D.rivalMaxAbsLatDelta:null,
        opponentBrake:!!(D&&D.rawBrakeS>0),opponentBrakeS:D?D.rawBrakeS:0,opponentLift:!!(D&&D.rawLiftS>0),opponentLiftS:D?D.rawLiftS:0,
        opponentForcedBrakeS:D?D.forcedBrakeS:0,opponentForcedLiftS:D?D.forcedLiftS:0,opponentStartV:D?D.rivalV0:null,opponentMinV:D?D.rivalMinV:null}:
      r6OpponentFacts(plan);
    row.opponent=facts;
    const forced=defend&&!!X.forced;
    const moved=Number.isFinite(facts.opponentMaxAbsLatDelta)&&facts.opponentMaxAbsLatDelta>=R6_RULES.minMoveM;
    const dirOf=d=>d>0?'左':'右';
    const oppText=defend?
      (forced?('原生'+(D.forcedBrakeS>=R6_RULES.forcedBrakeS?'刹车 '+D.forcedBrakeS.toFixed(2)+'s':'收油 '+D.forcedLiftS.toFixed(2)+'s')):moved?('向'+dirOf(facts.opponentLatDelta)+'改线 '+facts.opponentMaxAbsLatDelta.toFixed(1)+'m，未见受迫收油'):'没有改线，未见受迫收油'):
      (!plan?'未形成可见选择':(()=>{
        // Plan name, then what was actually measured. Never worded from the plan name alone.
        const bits=[moved?('横移 '+facts.opponentMaxAbsLatDelta.toFixed(1)+'m'):'没有横移'];
        if(facts.opponentBrakeS>.05)bits.push('刹车 '+facts.opponentBrakeS.toFixed(1)+'s');
        if(facts.opponentLiftS>.05)bits.push('收油 '+facts.opponentLiftS.toFixed(1)+'s');
        return plan.planText+'（实测：'+bits.join('、')+'）';})());
    if(plan)plan.done=true;   // facts are frozen at settlement; later driving is not attributed to this duel
    const S17=a.q17,done=!!(S17&&S17.completion&&S17.completion.complete);
    const exec=defend?{ok:!!(D&&D.reached),text:D&&D.reached?'车手到位':'车手未到位'}:
      a.q15Blocked?{ok:false,forcedAbort:true,text:'被迫收手 · 走廊被封'}:
      a.contact?{ok:false,text:'发生接触 · 未干净完成'}:
      row.success||done?{ok:true,text:'车手走完路线'}:{ok:false,text:'车手未兑现 · 路线未走完'};
    const from=a.fromPos,to=X.toPos,gapTxt=Number.isFinite(row.actualEndGapM)?('车距 '+row.actualEndGapM.toFixed(1)+'m'):'';
    const result={fromPos:from,toPos:to,endGapM:row.actualEndGapM,text:(Number.isFinite(from)&&Number.isFinite(to)?'名次 P'+from+'→P'+to:'名次未变')+(gapTxt?' · '+gapTxt:'')};
    row.r6Columns={judge,exec,result};row.r6Level=level;row.control=r6ControlVars(r);
    // P0-only keeps R5 wording (the columns and opponent facts are still logged). Interrupted duels keep their own text.
    if(level<2||row.outcome==='interrupted')return;
    const third=(r.overtakes||[]).slice(a.nativeOvertakeStart||0).filter(x=>x.b===c.id&&x.a!==a.targetId&&x.kind==='on_track').map(x=>x.a);
    let outcome=row.r5Outcome,title=row.r5Title;
    if(defend){
      const d=X.defendOutcome,side=a.r6&&a.r6.rearCommit?(a.r6.rearCommit.trackSide==='left'?'左侧':'右侧'):'旁侧';
      if(d==='overtaken'){
        const clean=!forced&&!a.contact;
        outcome='overtaken';title=clean?'他干净过去了':'被超过';
        row.r6Fact=clean?(tgt+' 从'+side+'干净通过，未见他刹车或收油'):('被原目标 '+tgt+' 超过'+(forced?'（他收过油，仍完成）':'')+(a.contact?'（有接触）':''));
      }else if(d==='held'&&forced){
        outcome='defend_held';title='他被迫收油';row.r6Fact=tgt+' '+oppText+'，仍在身后';
      }else if(d==='held'){
        outcome='defend_unproven';title='未被超 · 未见他受迫';row.r6Fact=tgt+' 仍在身后，但'+oppText+'——不记为守住';
      }else row.r6Fact=row.r5Reason;
      if(third.length)row.r6Fact+=' ｜ 被第三车 '+third.join('、')+' 超过';
      row.thirdCarPassedBy=third;
    }else{
      const sealWord=a.choice==='inner'?'封内':a.choice==='outer'?'封外':'封中路';
      if(row.success)title='超越完成';
      else if(judge&&judge.ok===false)title=judge.rivalAlreadySealing?('判断错 · 对手已'+sealWord):'判断错 · 该侧当刻不空';
      else if(a.q15Blocked)title=a.q15.blockedReason==='third_car'?'判断对 · 第三车随后占住该侧，已收手':'判断对 · 对手随后移入该侧，已收手';
      else if(a.contact)title='判断对 · 发生接触';
      else if(!exec.ok)title='判断对 · 车手未兑现';
      else title='判断对 · 走完走廊但没过去';
      row.r6Fact='他：'+oppText;
    }
    row.r5Outcome=outcome;row.r5Title=title;
    row.r5Reason=(defend?row.r6Fact+' ｜ '+(judge?judge.text:'')+' ｜ '+exec.text:row.r6Fact+' ｜ '+exec.text+' ｜ '+result.text);
    row.causeText=row.r5Reason;
    if(row.q17){row.q17.r5Outcome=outcome;row.q17.r5Title=title;row.q17.r5Reason=row.r5Reason;}
  }
  // Read-only view for QA / replay tooling. Never mutates the run.
  M2.Q18R6=Object.freeze({version:1,levels:R6_LEVELS,rules:R6_RULES,level:r6Level,planText:R6_PLAN_TEXT,
    state:r=>r&&r.q11&&r.q11.r6?copy17({level:r.q11.r6.level,mode:r.q11.r6.mode,plans:r.q11.r6.plans,rear:r.q11.r6.rear,yieldWatch:r.q11.r6.yieldWatch}):null,
    control:r=>r6ControlVars(r)});

  function energyBrain(r,c) {
    const q=r.q11;if(!q || !c.isPlayer || r.pilot!=='driver') return false;
    const en=c.en,a=q.active,pace=c.agent.pace;
    en.fol=0; en.otNow=false;
    en.q11Deploy=r.t<(q.deployUntilT||0) && en.E>.05*en.cap && !en.lock && !r.sc && legal(c);
    // Q18 R9.5 (spec.q18_r9 only): the autopilot breathes like the field — balanced deploy on the straights while the
    // battery is above breathE (the rest is the tactical reserve for a committed move / E). std pace only (save keeps charging).
    // Not while a car is lunging at the player's gearbox (< 1.2 s): defending with the battery is the player's call (a card / E).
    let rearT=Infinity; if(r.spec.q18_r9===true) for(const o of r.cars){ if(o===c||!legal(o)) continue; const g=trackGap(r,c,o); if(g<0) rearT=Math.min(rearT,-g/Math.max(5,o.v)); }
    // Q18 R10: the player owns the pace — the autopilot only spends what would otherwise be wasted (battery nearly full)
    const brE=r.spec.q18_r10===true&&M2.Q18R10?M2.Q18R10.breathFullE:(M2.Q18R9?M2.Q18R9.breathE:1);
    const breath=r.spec.q18_r9===true&&pace==='std'&&M2.Q18R9&&en.E>brE*en.cap&&rearT>1.2;
    en.eff=en.q11Deploy ? 'full' : q.manualMap?en.map:(pace==='push'||breath)?'bal':'save';
    if(r.r11&&r.r11.r12){en.q11Deploy=false;en.eff='save';}   // Q18 R12: no background deployment for the player
    if(r.sc || c.pit || c.crash || c.finished) en.eff='save';
    return true;
  }
  function pace(r,c) {
    const q=r.q11,a=q&&q.active;
    // Q12's 'std' was coerced to 'save' by the existing native agent hook.
    // Short committed Q13 Perfect uses native push (including its tyre cost),
    // never a car capability boost. It ends at actual physical resolution.
    if (r.q14 && c.isPlayer) return c.agent.pace; // Explicit Q14 temperature/pace management, never a hidden Perfect->push.
    if(r.spec.q13===true&&c.isPlayer&&a&&a.grade==='Perfect'&&!r.sc&&legal(c)) return 'push';
    return q && c.isPlayer && r.t<(q.deployUntilT||0) ? (c.agent.pace==='push'?'push':'std') : c.agent.pace;
  }
  function cruise(r,c) {
    if(!r.q11 || !c.isPlayer || r.pilot!=='driver' || r.sc || !legal(c) || r.t<(r.q11.deployUntilT||0)) return null;
    // The committed line must not be vetoed by Q11's preparation no-pass request
    // when a budget-limited deployment expires before the physical duel resolves.
    if((r.q11.active&&!(r.q11.active.q17&&r.q11.active.q17.phase==='approach')) || c.agent.pace==='push' || c.agent.pace==='std') return null; // Explicit change out of SAVE releases the conservative no-pass ceiling; AI physics still decides every pedal.
    let gap=Infinity;
    for(const o of r.cars) {if(o===c || !legal(o)) continue;const g=trackGap(r,c,o);if(g>0) gap=Math.min(gap,g/Math.max(5,c.v,o.v));}
    const release=Number.isFinite(gap)?clamp((gap-1.6)/1.2,0,1):0;
    return {v:RULES.cruiseV+1.7*release,follow:gap<2.8?.25:0,noPass:gap<2.8};
  }
  function contact(r,a,b,tier) {
    if(r.q11&&r.q11.r7)M2.q18R7.contact(r,a,b,tier);
    const q=r.q11,x=q&&q.active;if(!x || (!a.isPlayer&&!b.isPlayer)) return;
    const first=!x.contact;x.contact=true;if(tier) x.contactTier=tier;
    if(x.q17&&(first||tier&&x.q17.lastContactTier!==tier)){x.q17.lastContactTier=tier;q17Ev(r,'q17_contact',x,{a:a.id,b:b.id,tier:tier||null,actual:true,phase:x.q17.phase,completion:copy17(x.q17.completion)});}
  }
  // Internals shared with src/q18_r7.js (read-only helpers; lowercase so the rules snapshot does not collect it).
  M2.q11x=Object.freeze({trackGap,legal,resources,q15Gap,q18ZoneAt,r6Level,r7Level,r6Corner,r6OpponentPlan,abandon,clamp});
  M2.q15Duel=Object.freeze({routeLat:q15RouteLat,previewRouteLat:q15PreviewLat,sampleControlLat:q15SampleControlLat,qualify:q15Qualify,zone:q15Zone,plan:q15Plan,rules:Q15_RULES});
  M2.q11Duel=Object.freeze({init,step,press,abandon,motion,energyBrain,pace,cruise,contact,resolve,eligible,
    compareWindow,resources,traits,paceIndex,stage,applyField,rules:RULES});
})(typeof globalThis!=='undefined'?globalThis:this);
  const Q16_TEXT=Object.freeze({no_target:'前方无目标车辆',not_running:'当前无法发起超车',busy:'正在执行交锋路线',defense_warning_priority:'后车迫近：观察防守，尚未开放切线',window_already_open:'选线窗已开启：按 A内线 / J中线 / D外线',early_choice:'尚未开启选线窗：请先按 J / 空格',expired_no_input:'选线窗已过期，未自动出手',outside_zone:'当前在区外 · 未授权切线（可自然超车或手动 [E]）',outside_zone_commit:'已离开超车区，不可提交辅助超车',route_blocked:'该侧当前无安全净空 · 未执行',too_far:'车距过远（需 ≤1.5秒）',not_local:'当前不在有效交锋路段',energy_low:'电量偏低（仍可保线或等待）',tyre_worn:'轮胎抓地不足',speed_low:'车速过低，暂不可交锋',off_track:'需保持在赛道内',narrow:'赛道过窄，无安全净空',no_safe_side:'两侧均无安全走廊 · 保持原线',no_advantage:'差距拉大，暂无合理交锋可能',cooldown:'攻防冷却中，请稍候',target_invalid:'目标车辆状态已变',qualification_lost:'当前无法形成可控交锋',alongside_auto_hold:'已并排 · 系统自动保持线路',middle_open_guard:'刚开启选线 · 稍候再选中路',key_held:'请先松开按住的按键',dual_key_conflict:'左右键同时按下 · 未执行，请单选一侧',r5_direct_keys_hint:'直接按 A/← 向左 或 D/→ 向右；不按即保线；E 为独立电推',no_direction_option:'该侧无明确可行走廊 · 保持原线',target_just_out_of_pits:'前车刚出维修区 · 暂不交锋'});
