'use strict';
const {copy}=require('./common.cjs');
// Only current exposed native READY / current window / own HUD data. Never track geometry or seed.
function normalizeReady(r){const q=r.q11?.q16,raw=q?.ready;if(!raw)return {targetId:null,kind:null,range:false,energy:false,road:false,all:false,eligible:false};const lamps=raw.lights||raw;const flag=x=>x===true||x?.ok===true||x?.ready===true||x?.on===true;const n={targetId:raw.targetId??raw.target?.id??null,kind:raw.kind??null,range:flag(lamps.range),energy:flag(lamps.energy),road:flag(lamps.road)};n.all=n.range&&n.energy&&n.road;n.eligible=raw.ready===true;n.reason=raw.reason??null;return n;}
function createPolicy(r,plan,key){
 const P=plan.policy,p=r.player(),readySegments=[],previous={},opened=new Map(),attempted=new Set();let nextObserve=0,lastPace=-Infinity,lastSprint=-Infinity,sprintSince=null,lastPush=-Infinity,pushUntil=null,initialized=false,commandOrdinal=0;
 function observe(){const n=normalizeReady(r);for(const light of ['range','energy','road','all','eligible']){const a=previous[light],same=a&&a.targetId===n.targetId&&a.kind===n.kind;if(a&&(!n[light]||!same)){a.endT=r.t;a.durationS=r.t-a.startT;a.endK=r.k;delete previous[light];}if(n[light]&&(!a||!same)){const x={light,targetId:n.targetId,kind:n.kind,startT:r.t,startK:r.k,endT:null};readySegments.push(x);previous[light]=x;}}
  const w=r.q11?.window;if(w&&!opened.has(w.id))opened.set(w.id,{firstSeenT:r.t,kind:w.kind,targetId:w.targetId});return n;
 }
 function act(n){if(r.phase!=='RUNNING'||p.pit||p.crash||p.finished||r.sc)return;
  const w=r.q11?.window;
  if(w&&!attempted.has(w.id)){
   const seen=opened.get(w.id),scale=w.kind==='defend'?.24:.30; // specified cinematic scale, not measured browser time
   // Gold is visible NOW; do not read midpoint or future result. Sample the current bar at ordinary cadence.
   if(r.t>=(seen.nextBarObserveT??0)){seen.nextBarObserveT=r.t+P.barObservationIntervalMs/1000*scale;if(r.t>=w.perfectLo)seen.goldSeenT??=r.t;}
   if(seen.goldSeenT!=null&&r.t-seen.goldSeenT>=P.selectionReactionMs/1000*scale&&r.t<w.closeT){
    const recommended=w.q14?.recommended,route=w.q15?.routes;let side=recommended;
    if(side!=='inner'&&side!=='middle'&&side!=='outer')side='inner';
    if(route&&w.kind!=='defend'&&!route[side]?.safe){
     const fallback=['inner','outer','middle'].find(k=>route[k]?.safe);
     if(fallback)side=fallback;else return;
    }
    const code=side==='inner'?'KeyA':side==='outer'?'KeyD':'KeyJ';
    key(code,'duel-choice',w,{selected:side,observation:'current window recommended/safe 3-route, no future geometry',simulatedReactionMs:P.selectionReactionMs,goldFirstObservedSimT:seen.goldSeenT,currentSimT:r.t,currentGold:r.t>=w.perfectLo&&r.t<=w.perfectHi});attempted.add(w.id);
   }
   return;
  }
  const a=previous.eligible;
  const rawReady=r.q11?.q16?.ready;
  const inZone=rawReady?.zone?.state==='inside';
  const goodGap=!Number.isFinite(rawReady?.gapM)||rawReady.gapM<=(inZone?15.5:11.5);
  if(!w&&!r.q11?.active&&a&&n.eligible&&n.kind!=='defend'&&goodGap&&!a.commanded&&r.t-a.startT>=P.readyReactionMs/1000){a.commanded=true;key(commandOrdinal++%2===0?'KeyJ':'Space','duel-start',null,{targetId:n.targetId,kind:n.kind,ready:copy(n),simulatedReactionMs:P.readyReactionMs});return;}
  if(r.t+1e-9<nextObserve)return;nextObserve=r.t+P.observationIntervalMs/1000;
  if(!initialized){if(p.agent?.pace==='save')key('ArrowUp','pace-start',null,{intended:'std'});initialized=true;lastPace=r.t;}
  // Q18 手动零自动进站：主动玩家根据当前胎龄预警（剩 <= 1 圈）或中段强制一停窗口手动按键换胎
  if(!p.pitReq&&p.pits.length===0&&r.lapOf(p)>=4&&r.lapOf(p)<r.laps){
   const pg=r._pitGuard15Snap?r._pitGuard15Snap(p):null;
   const nearLimit=(pg&&pg.rem!=null&&pg.rem<=1)||(p.tyre==='T1'?r.lapOf(p)>=5:r.lapOf(p)>=Math.max(7,r.laps-4));
   if(nearLimit){
    const pitCode=p.tyre==='T1'?'Digit3':p.tyre==='T2'?'Digit1':'Digit2';
    key(pitCode,'manual-pit-req',null,{fromTyre:p.tyre,lap:r.lapOf(p),observation:'manual pit key under Q18 zero-auto-pit'});
   }
  }
  const temp=p.q13Tyre?.tempC,pace=p.agent?.pace;
  if(pushUntil!=null&&r.t>=pushUntil){if(pace==='push')key('ArrowDown','pace-push-end',null,{intended:'std'});pushUntil=null;lastPace=r.t;}
  if(r.t-lastPace>=P.minimumPaceHoldS){
   if((pace==='std'||pace==='push')&&(temp>=P.hotC||p.wear>=P.wearSaveFrom)){key('ArrowDown','pace-cool',null,{intended:pace==='push'?'std':'save'});lastPace=r.t;pushUntil=null;}
   else if(pace==='save'&&temp<=P.coolC&&p.wear<P.wearResumeBelow){key('ArrowUp','pace-resume',null,{intended:'std'});lastPace=r.t;}
   else if(pace==='std'&&n.range&&n.kind!=='defend'&&temp<P.coolC&&p.wear<.55&&r.t-lastPush>=P.pacePushMinimumIntervalS){key('ArrowUp','pace-push',null,{intended:'push'});lastPush=r.t;lastPace=r.t;pushUntil=r.t+P.pacePushHoldS;}
  }
  const enPct=p.en&&p.en.cap>0?p.en.E/p.en.cap:0, coolDone=!(p.en&&Number.isFinite(p.en.q18BoostCoolUntilT)&&r.t<p.en.q18BoostCoolUntilT);
  const boostNow=!!(p.en&&(p.en.otNow||(Number.isFinite(p.en.q18BoostUntilT)&&r.t<p.en.q18BoostUntilT)));
  const sprint=(!!r.q12SprintReady?.()||(enPct>=0.24&&coolDone))&&n.range&&n.kind!=='defend'&&n.targetId!=null;
  if(sprint){sprintSince??=r.t;if(r.t-sprintSince>=P.sprintReactionMs/1000&&r.t-lastSprint>=P.sprintMinimumIntervalS&&!boostNow){key('KeyE','sprint',null,{observation:'Q18 visible E boost ready',simulatedReactionMs:P.sprintReactionMs});lastSprint=r.t;sprintSince=null;}}else sprintSince=null;
 }
 function finish(){for(const a of Object.values(previous)){a.endT=r.t;a.endK=r.k;a.durationS=r.t-a.startT;a.endReason='run_end';}return {definition:'One rising-edge continuous true segment per light (including native eligible=raw.ready) + targetId + kind; target/kind change splits, not frames. Initial state is observed separately; each native tick thereafter.',segments:readySegments,counts:Object.fromEntries(['range','energy','road','all','eligible'].map(light=>[light,readySegments.filter(s=>s.light===light).length])),byTarget:readySegments.filter(s=>s.light==='eligible').map(s=>({...s})),openedSeen:Array.from(opened,([id,x])=>({id,...x})),timingNote:'Reaction delays are policy assumptions converted to native simulation seconds; NOT actual measured wall-clock durations or human gameplay evidence.'};}
 return {observe,act,finish};
}
module.exports={createPolicy,normalizeReady};
