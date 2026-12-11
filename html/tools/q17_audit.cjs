#!/usr/bin/env node
'use strict';
/** Read-only native F10 audit. Never loads game/runner, integrates physics or fabricates records. */
const fs=require('fs'),path=require('path'),zlib=require('zlib'),crypto=require('crypto'),assert=require('assert/strict');
const SCHEMA='q17-native-readonly-audit/1';
const TRACE_FIELDS=['x','y','theta','delta','v_mps','out_wheels','steer_r','pedal','passes','wear','draft','slip','boost','ers','pit_phase','crash_phase','damage_a','beta'];
const median=a=>{if(!a.length)return null;const s=a.slice().sort((x,y)=>x-y),n=s.length;return n%2?s[(n-1)/2]:(s[n/2-1]+s[n/2])/2;};
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const safeName=s=>String(s).replace(/[^a-zA-Z0-9_.-]/g,'_');
const num=x=>Number.isFinite(x)?x:null;
const count=a=>a.reduce((o,k)=>(o[k]=(o[k]||0)+1,o),{});
const eventTime=(e,h)=>Number.isFinite(e.simT)?e.simT:Number.isFinite(e.t)?e.t:e.k*h;
const windowId=e=>e.windowId??e.id;
function geometry(d){
 const TAU=2*Math.PI,EPS=1e-9,wrap=a=>{a=(a+Math.PI)%TAU;if(a<0)a+=TAU;return a-Math.PI;};
 let x=0,y=0,th=0,s=0;const prims=[];
 for(const q of d.prims){const p={id:q.id,name:q.name,kind:q.kind,x0:x,y0:y,th0:th,s0:s};
  if(q.kind==='S'){p.length=q.len;p.tx=Math.cos(th);p.ty=Math.sin(th);x+=p.length*p.tx;y+=p.length*p.ty;}
  else {const a=q.deg*Math.PI/180;p.R=q.R;p.sg=a>0?1:-1;p.ang=Math.abs(a);p.length=p.R*p.ang;p.cx=x-p.sg*p.R*Math.sin(th);p.cy=y+p.sg*p.R*Math.cos(th);p.alpha0=th-p.sg*Math.PI/2;th+=a;x=p.cx+p.sg*p.R*Math.sin(th);y=p.cy-p.sg*p.R*Math.cos(th);}
  s+=p.length;p.s1=s;prims.push(p);
 }
 assert(Math.abs(s-d.total)<1e-7,'descriptor total inconsistent');
 const norm=t=>d.closed?((t%s)+s)%s:Math.max(0,Math.min(s,t));
 const fwd=(a,b)=>d.closed?((b-a)%s+s)%s:b-a;
 function rel(p,qx,qy){if(p.kind==='S'){const dx=qx-p.x0,dy=qy-p.y0,u=dx*p.tx+dy*p.ty;return {inRange:u>=-EPS&&u<=p.length+EPS,u,lat:-dx*p.ty+dy*p.tx,s:p.s0+u};}const dx=qx-p.cx,dy=qy-p.cy,r=Math.hypot(dx,dy),a=wrap((Math.atan2(dy,dx)-p.alpha0)*p.sg);return {inRange:r>0&&a>=-EPS/p.R&&a<=p.ang+EPS/p.R,u:a*p.R,lat:p.sg*(p.R-r),s:p.s0+a*p.R};}
 function pose(t){t=norm(t);const p=prims.find(p=>t<=p.s1)||prims.at(-1),u=Math.max(0,Math.min(p.length,t-p.s0));if(p.kind==='S')return {x:p.x0+u*p.tx,y:p.y0+u*p.ty,th:p.th0};const a=p.th0+p.sg*u/p.R;return{x:p.cx+p.sg*p.R*Math.sin(a),y:p.cy-p.sg*p.R*Math.cos(a),th:a};}
 function project(qx,qy){let best={dist:Infinity,s:null,lat:null,prim:null};for(const p of prims){const r=rel(p,qx,qy);if(r.inRange&&Math.abs(r.lat)<best.dist)best={dist:Math.abs(r.lat),s:norm(r.s),lat:r.lat,prim:p.id};}return best;}
 function nearest(qx,qy){let best=null;for(const p of prims){const r=rel(p,qx,qy),u=Math.max(0,Math.min(p.length,r.u)),q=pose(p.s0+u),dist=Math.hypot(qx-q.x,qy-q.y);if(!best||dist<best.dist)best={dist,s:norm(p.s0+u),prim:p.id,lat:-(qx-q.x)*Math.sin(q.th)+(qy-q.y)*Math.cos(q.th)};}return best;}
 return {prims,norm,fwd,project,nearest,total:s,halfWidth:d.half_width,gates:d.gates};
}
function cell(row,j,bc,T){const a=row.slice(1+j*18,1+(j+1)*18);const cx=a[0]+bc[0]*Math.cos(a[2])-bc[1]*Math.sin(a[2]),cy=a[1]+bc[0]*Math.sin(a[2])+bc[1]*Math.cos(a[2]);return {a,cx,cy,proj:T.project(cx,cy),near:T.nearest(cx,cy)};}
function progress(c,T,finished){if(finished)return c.a[8]+1;const n=T.gates.length,passes=c.a[8],prev=passes>0?T.gates[(passes-1)%n].s:0,next=T.gates[passes%n].s,D=T.fwd(prev,next)||T.total;let d=T.fwd(prev,c.near.s);if(d>D)d=d-D>T.total-d?0:D;return passes+Math.max(0,Math.min(.999,d/D));}
function inputFor(e,r,h,codes){return r.inputs.filter(i=>i.kind==='key'&&i.type==='keydown'&&!i.repeat&&i.decision==='accepted'&&codes.includes(i.code)&&Math.abs(i.t_eff-eventTime(e,h))<1e-7);}
function executionChecks({mode,engage,complete,result,resolve,choice,selected,rows,h,contacts,targetIndex}){
 if(mode!=='q17')return null;
 const nearest=t=>rows[Math.max(0,Math.min(rows.length-1,Math.round(t/h)-1))];
 const engaged=engage?nearest(eventTime(engage,h)):null,ended=resolve?nearest(eventTime(resolve,h)):null,done=complete?nearest(eventTime(complete,h)):null;
 const route=engage?.routes?.[choice]||selected,knots=engage?.knots||route?.knots||route?.previewKnots,finalLat=Array.isArray(knots)&&knots.length?knots.at(-1)[1]:null;
 const traceEnd=done?.cs[0],traceStart=engaged?.cs[0],trackError=traceEnd&&Number.isFinite(finalLat)?Math.abs(traceEnd.near.lat-finalLat):null;
 const span=engaged&&done?rows.filter(x=>x.k>=engaged.k&&x.k<=done.k):[],lats=span.map(x=>x.cs[0].near.lat);
 let lateralTravel=0;for(let i=1;i<lats.length;i++)lateralTravel+=Math.abs(lats[i]-lats[i-1]);
 const endpointExcursion=lats.length?Math.max(...lats)-Math.min(...lats):null;
 const anchor=engage?.anchor||engage?.plan?.anchor||null,lengthM=num(engage?.lengthM??engage?.plan?.lengthM),forwardTravel=traceStart&&traceEnd?traceEnd.unwrapped-traceStart.unwrapped:null;
 const noNativePlayerContacts=contacts.every(x=>!['player_target','player_third'].includes(x.relation)),blocked=result?.phase==='blocked'||result?.clearance?.safe===false;
 const completeLogged=result?.completion?.complete??complete?.completion?.complete??null;
 const completionProgress=num(result?.completion?.progress??complete?.completion?.progress),progressApproximatelyOne=completionProgress!==null?completionProgress>=1-1e-9:null;
 const positionImproved=engaged&&ended?ended.position<engaged.position:null;
 const checks={engagedK:engaged?.k??null,completeK:done?.k??null,positionAtEngage:engaged?.position??null,reportedFromPos:engage?.fromPos??result?.fromPos??null,positionAtResolve:ended?.position??null,reportedToPos:result?.toPos??null,positionImprovedFromEngage:positionImproved,positionHeldFromEngage:engaged&&ended?ended.position===engaged.position:null,completionProgress,progressApproximatelyOne,engagePositionMatchesReported:engaged&&Number.isInteger(engage?.fromPos)?engaged.position===engage.fromPos:null,completeLogged,hasCompleteEvent:!!complete,routeAfterEngage:route||null,routeFinalLat:finalLat,completeEndpointLat:traceEnd?.near.lat??null,completeEndpointTrackingErrorM:trackError,completeEndpointTrackingWithin042M:trackError!==null?trackError<.42:null,completeEndpointOutWheels:traceEnd?.a[5]??null,completeEndpointRacing:done?done.exclude===null:null,forwardTravelToCompleteM:forwardTravel,lateralTravelToCompleteM:lateralTravel,observedLateralRangeM:endpointExcursion,anchorFromNativeEvent:anchor,lengthFromNativeEventM:lengthM,distanceCompletionIndependentlyCheckable:lengthM!==null&&forwardTravel!==null,distanceCompleteFromTrace:lengthM!==null&&forwardTravel!==null?forwardTravel>=lengthM-1e-6:null,noNativePlayerContacts,blocked,q17CompletionEvidenceConsistent:completeLogged===true&&progressApproximatelyOne===true&&!!complete&&!!engage&&trackError!==null&&trackError<.42&&traceEnd?.a[5]===0&&forwardTravel>0&&noNativePlayerContacts&&!blocked};
 const force=resolve?.force||null,metrics=force?.forceMetrics||null;
 const targetRows=targetIndex>=0&&engaged&&ended?rows.filter(x=>x.k>=engaged.k&&x.k<=ended.k):[];
 let targetBrakeS=0,targetCoastS=0,targetDrop=0,targetPeakDecel=0;
 for(let i=1;i<targetRows.length;i++){const prev=targetRows[i-1].cs[targetIndex].a,cur=targetRows[i].cs[targetIndex].a,dt=targetRows[i].t-targetRows[i-1].t,dv=prev[4]-cur[4];if(dv>0&&[0,2].includes(cur[7])){targetDrop+=dv;targetPeakDecel=Math.max(targetPeakDecel,dv/dt);if(cur[7]===2)targetBrakeS+=dt;else targetCoastS+=dt;}}
 checks.targetNativeForce=force;checks.targetNativeForceMetrics=metrics;
 checks.targetNativeSubstantiveForce=resolve?.forceObserved===true&&metrics?.substantive===true;
 checks.targetTraceDeceleration={brakingSeconds:targetBrakeS,coastingSeconds:targetCoastS,accumulatedObservedDropMps:targetDrop,peakObservedDecelerationMps2:targetPeakDecel};
 checks.targetForcedDecelerationEvidenceConsistent=checks.targetNativeSubstantiveForce&&targetDrop>=.55&&(targetBrakeS+targetCoastS)>0;
 checks.verdict=checks.q17CompletionEvidenceConsistent?'native completion + trace endpoint/motion consistent':'missing or inconsistent native completion/trace evidence';
 if(!checks.distanceCompletionIndependentlyCheckable)checks.distanceCaveat=!engage?'No native engagement; there is no executed route to evaluate.':!done?'No native completion endpoint: distances to resolve must not be treated as proof of a completed route.':!anchor||lengthM===null?'Missing native length/anchor: full longitudinal extent cannot be independently checked.':'Missing trace endpoint at engagement/completion.';
 return checks;
}
function auditFile(file,opts){
 const raw=fs.readFileSync(file),n=JSON.parse(zlib.gunzipSync(raw));assert(Array.isArray(n.runs)&&n.runs.length===1,'one native run required');const r=n.runs[0],id=r.spec.run_id,s=r.end.summary,T=geometry(r.track.descriptor),h=n.rules.TIME.h_s,bc=n.rules.CAR_BODY.body_center,ids=['P',...r.ai.map(c=>c.id)],events=r.events;
 assert(ids.length===6,'six car records required');assert(r.trace_every_ticks===1&&Math.abs(r.trace_hz-1/h)<1e-7,'full-step trace required');assert(r.trace.length===r.k_final,'full trace must reach k_final');
 const mode=r.spec.q17===true?'q17':'q16';if(opts.mode!=='all')assert.equal(mode,opts.mode,'Q16/Q17 source separation');
 const by=t=>events.filter(e=>e.type===t),go=by('go')[0];assert(go,'native go event required');
 const finishes=Object.fromEntries(ids.map(cid=>{const e=by('car_finish').find(e=>e.car===cid);const end=s.standings.find(c=>c.id===cid);return [cid,e?e.t_cross:Number.isFinite(end?.finishT)?s.timer_start+end.finishT:Infinity];}));
 const recoverKs=new Set(by('recover').filter(e=>e.car==='P').map(e=>e.k));
 const safety=ids.map(cid=>({id:cid,carSteps:r.trace.length,fourWheelSteps:0,fourWheelSegments:0,fourWheelSeconds:0,recoveryEvents:by('recover').filter(e=>e.car===cid),summaryRecoveries:s.standings.find(c=>c.id===cid)?.recoveries??null,episodes:[]}));
 const minima={},filtered={preGo:0,notStarted:0,pit:0,crash:0,finished:0,recoveryStep:0,invalidProjection:0,validRacingSteps:0};
 const tyre=[],service=by('pit_service').filter(e=>e.car==='P'),lapEvents=by('lap').filter(e=>e.car==='P');
 let prevWear=null,wearPositive=0,prevTyre=r.config.parts.tyre,serviceI=0,stint=0;const stateRows=[];
 const caches=Array(ids.length).fill(null),unwrap=Array(ids.length).fill(0),lastS=Array(ids.length).fill(null);
 const latestTyre={};
 for(let i=0;i<r.trace.length;i++){
  const row=r.trace[i];assert.equal(row.length,1+18*ids.length,'18 fields per car');assert.equal(row[0],i+1,'native tick continuity');const t=row[0]*h;
  const cs=ids.map((cid,j)=>{const c=cell(row,j,bc,T);const ss=c.near.s;if(lastS[j]===null)unwrap[j]=ss;else {let d=ss-lastS[j];if(d>T.total/2)d-=T.total;if(d< -T.total/2)d+=T.total;unwrap[j]+=d;}lastS[j]=ss;c.unwrapped=unwrap[j];c.finished=t>=finishes[cid]-1e-10;c.progress=progress(c,T,c.finished);return c;});
  const standings=cs.map((c,j)=>({id:ids[j],progress:c.progress,finished:c.finished,finishT:s.standings.find(c=>c.id===ids[j])?.finishT,penS:s.standings.find(c=>c.id===ids[j])?.penS||0})).sort((a,b)=>a.finished&&b.finished?(a.finishT+a.penS)-(b.finishT+b.penS):a.finished?-1:b.finished?1:b.progress-a.progress);
  for(let j=0;j<ids.length;j++){const out=cs[j].a[5];assert(Number.isInteger(out)&&out>=0&&out<=4);const a=safety[j];if(out===4){a.fourWheelSteps++;if(!caches[j]){a.fourWheelSegments++;caches[j]={startK:row[0],startSimT:t,endK:row[0],steps:0};a.episodes.push(caches[j]);}caches[j].endK=row[0];caches[j].endSimT=t;caches[j].steps++;}else caches[j]=null;}
  const c=cs[0],a=c.a,lap=a[8]===0?0:Math.floor((a[8]-1)/T.gates.length)+1;
  while(serviceI<service.length&&eventTime(service[serviceI],h)<=t+1e-10){prevTyre=service[serviceI].to;stint++;serviceI++;}
  if(t>eventTime(go,h)&&t<finishes.P&&prevWear!==null&&a[9]>=prevWear)wearPositive+=a[9]-prevWear;prevWear=a[9];
  let exclude=null;if(t<=eventTime(go,h)+1e-10)exclude='preGo';else if(lap===0)exclude='notStarted';else if(c.finished)exclude='finished';else if(a[14]!==0)exclude='pit';else if(a[15]!==0)exclude='crash';else if(recoverKs.has(row[0]))exclude='recoveryStep';else if(c.proj.prim===null)exclude='invalidProjection';
  if(exclude)filtered[exclude]++;else {filtered.validRacingSteps++;if(/^T[1-6]$/.test(c.proj.prim)){const k=c.proj.prim+':'+lap,old=minima[k];if(!old||a[4]<old.vMps)minima[k]={turn:c.proj.prim,lap,k:row[0],simT:t,raceT:t-s.timer_start,vMps:a[4],vKmh:a[4]*3.6,centerX:c.cx,centerY:c.cy,projectedS:c.proj.s,projectedLat:c.proj.lat,outWheels:a[5],wear:a[9],tyre:prevTyre,stint};}}
  stateRows.push({k:row[0],t,cs,lap,exclude,position:standings.findIndex(c=>c.id==='P')+1,tyre:prevTyre,stint});
 }
 for(const a of safety){a.fourWheelSeconds=a.fourWheelSteps*h;a.recoveries=a.recoveryEvents.length;a.recoveryCounterMatches=a.summaryRecoveries===a.recoveries;}
 const turns=Array.from({length:6},(_,i)=>{const turn='T'+(i+1),perLap=Object.values(minima).filter(x=>x.turn===turn).sort((a,b)=>a.lap-b.lap),lowest=perLap.reduce((m,x)=>!m||x.vMps<m.vMps?x:m,null);return {turn,name:T.prims.find(p=>p.id===turn)?.name,minimum:lowest,lapValleyMedianMps:median(perLap.map(x=>x.vMps)),lapValleyMedianKmh:median(perLap.map(x=>x.vKmh)),sampledLaps:perLap.length,missingLaps:Array.from({length:r.spec.laps},(_,i)=>i+1).filter(l=>!perLap.some(x=>x.lap===l)),perLap};});
 for(let i=0;i<s.lap_times.length;i++)tyre.push({lap:i+1,...s.lap_times[i],nativeLapWear:s.lap_wear?.[i]??null,event:lapEvents.find(e=>e.lap===i+1)||null});
 const rawStandings=s.standings.slice().filter(c=>c.finished&&Number.isFinite(c.finishT)).sort((a,b)=>a.finishT-b.finishT),player=s.standings.find(c=>c.isPlayer),leader=rawStandings[0];
 const windowEvents=by('q11_open'),windows=[];
 for(const open of windowEvents){const wid=windowId(open),target=open.targetId,match=e=>windowId(e)===wid&&(e.targetId===target||e.targetId==null),press=by('q11_press').find(match),resolve=by('q11_resolve').find(match),movie=by('q15_highlight').filter(match),q17Events=events.filter(e=>/^q17_/.test(e.type)&&match(e));const start=press?eventTime(press,h):eventTime(open,h),end=resolve?eventTime(resolve,h):r.t_final;
  const before=e=>eventTime(e,h)<start-1e-10||(Math.abs(eventTime(e,h)-start)<1e-10&&events.indexOf(e)<events.indexOf(press||resolve||open));
  const routeEvent=q17Events.filter(e=>e.type==='q17_routes'&&before(e)).at(-1),routes=routeEvent?.routes||open.q17?.routes||open.routes||open.q15?.routes||null,choice=press?.choice||resolve?.choice||null,selected=routes?.[choice]??null;
  const contacts=events.filter(e=>e.type==='contact'&&eventTime(e,h)>=start-1e-10&&eventTime(e,h)<=end+1e-10).map(e=>({relation:[e.a,e.b].includes('P')&&[e.a,e.b].includes(target)?'player_target':[e.a,e.b].includes('P')?'player_third':[e.a,e.b].includes(target)?'target_third':'third_third',event:e}));
  const passes=events.filter(e=>e.type==='overtake'&&eventTime(e,h)>=start-1e-10&&eventTime(e,h)<=end+1e-10),nativePasses=passes.filter(e=>e.a==='P'&&e.b===target&&e.kind==='on_track');
  const nearestRow=t=>stateRows[Math.max(0,Math.min(stateRows.length-1,Math.round(t/h)-1))],st=nearestRow(start),en=nearestRow(end),j=ids.indexOf(target),p=st.cs[0],pe=en.cs[0],targetStart=j>=0?st.cs[j]:null,targetEnd=j>=0?en.cs[j]:null;
  const engage=q17Events.find(e=>e.type==='q17_engage'),complete=q17Events.filter(e=>e.type==='q17_complete').at(-1),result=resolve?.q17??null;
  const span=stateRows.filter(x=>x.t>=start-1e-10&&x.t<=end+1e-10),lats=span.map(x=>x.cs[0].near.lat),lateralTravel=lats.slice(1).reduce((v,x,i)=>v+Math.abs(x-lats[i]),0),forwardTravel=pe.unwrapped-p.unwrapped;
  const previewSafe=selected?selected.safe===true:null,perfect=press?press.grade==='Perfect':false,completeLogged=mode==='q17'?(result?.completion?.complete??result?.completion?.completed??complete?.completion?.complete??complete?.completion?.completed??complete?.complete??null):null;
  const w={id:wid,kind:open.kind,targetId:target,openSimT:eventTime(open,h),pressSimT:press?start:null,resolveSimT:resolve?end:null,grade:press?.grade??resolve?.grade??null,choice,selectedPrePressPreview:selected,previewSource:routeEvent?'q17_routes':open.q17?.routes?'q11_open.q17.routes':open.routes?'q11_open.routes':open.q15?.routes?'q11_open.q15.routes':null,perfectAndSafePreview:press?perfect&&previewSafe===true&&selected?.risk!=='high':false,previewSafe,openInput:inputFor(open,r,h,['KeyJ','Space']),pressInput:press?inputFor(press,r,h,['KeyA','KeyD','ArrowLeft','ArrowRight']):[],nativeContacts:contacts,nativeContactCounts:count(contacts.map(x=>x.relation)),nativePlayerTargetOnTrackPasses:nativePasses,allNativeOvertakes:passes,execution:{startK:st.k,endK:en.k,playerForwardTravelM:forwardTravel,playerLateralTravelM:lateralTravel,minPlayerLat:lats.length?Math.min(...lats):null,maxPlayerLat:lats.length?Math.max(...lats):null,playerPositionAtPress:press?st.position:null,playerPositionAtResolve:resolve?en.position:null,positionImproved:press&&resolve?en.position<st.position:null,targetGapAtPressM:targetStart?targetStart.unwrapped-p.unwrapped:null,targetGapAtResolveM:targetEnd?targetEnd.unwrapped-pe.unwrapped:null,engageEvent:engage||null,completeEvent:complete||null,completeLogged,q17Result:result,fullRouteEvidence:mode==='q16'?'Q16 has no Q17 full-route completion contract; success is not full execution proof':completeLogged===true?'native completion reports complete; trace motion and native contacts retained for independent review':'Q17 completion missing/false; do not claim full execution'},resolveEvent:resolve||null,movies:movie,movieChecks:movie.map(e=>({event:e,resolveSuccess:resolve?.success===true,perfect:press?.grade==='Perfect',nativeOnTrackPass:nativePasses.length>0,hasNoParticipantNativeContacts:contacts.every(x=>x.relation==='third_third'),positionImproved:en.position<st.position,reportedPositionImproved:e.toPos<e.fromPos,fullRouteComplete:completeLogged,blocked:result?.clearance?.blocked??resolve?.q15?.blocked??null,q17DefenseMovieForbidden:false,qualifiedUnderQ17:mode==='q17'?resolve?.success===true&&press?.grade==='Perfect'&&nativePasses.length>0&&contacts.every(x=>x.relation==='third_third')&&en.position<st.position&&e.toPos<e.fromPos&&completeLogged===true&&open.kind!=='defend':null})),q17Events};
  w.execution.independentChecks=executionChecks({mode,engage,complete,result,resolve,choice,selected,rows:stateRows,h,contacts,targetIndex:j});
  if(mode==='q17'){
   const checks=w.execution.independentChecks;
   w.execution.playerPositionAtEngage=checks.positionAtEngage;
   w.execution.fullRouteEvidence=checks.verdict+(checks.distanceCaveat?' — '+checks.distanceCaveat:'');
   w.nativePlayerTargetOnTrackPassesAfterEngage=engage?nativePasses.filter(e=>eventTime(e,h)>=eventTime(engage,h)-1e-10):[];
   for(const check of w.movieChecks){
    check.positionImprovedFromEngage=checks.positionImprovedFromEngage;
    check.fullRouteTraceEvidenceConsistent=checks.q17CompletionEvidenceConsistent;
    check.fullRouteDistanceIndependentlyVerified=checks.distanceCompleteFromTrace;
    check.blocked=checks.blocked;
    const defense=open.kind==='defend';
    check.q17DefenseMovieForbidden=false;
    check.positionHeldFromEngage=checks.positionHeldFromEngage;
    check.reportedPositionHeld=check.event.fromPos===check.event.toPos;
    check.targetForcedDecelerationEvidenceConsistent=checks.targetForcedDecelerationEvidenceConsistent;
    check.defenseMovieEligible=defense&&!!engage&&resolve?.held===true&&checks.positionHeldFromEngage===true&&check.reportedPositionHeld&&checks.targetForcedDecelerationEvidenceConsistent;
    const actualOutcome=defense?check.defenseMovieEligible:check.perfect&&w.nativePlayerTargetOnTrackPassesAfterEngage.length>0&&check.positionImprovedFromEngage===true&&check.reportedPositionImproved;
    check.qualifiedUnderQ17=check.resolveSuccess&&check.hasNoParticipantNativeContacts&&checks.q17CompletionEvidenceConsistent&&actualOutcome;
    check.independentlyVerifiedCompleteMovie=check.qualifiedUnderQ17&&checks.distanceCompleteFromTrace===true;
   }
  }
  windows.push(w);
 }
 const outDir=path.join(opts.out,safeName(id));fs.mkdirSync(outDir,{recursive:true});const snippets=[];
 function snippet(label,lo,hi,meta){const rows=stateRows.filter(x=>x.t>=lo-1e-10&&x.t<=hi+1e-10);if(!rows.length)return null;const base=path.join(outDir,safeName(label)),csv=base+'.simplified.csv',fragment=base+'.f10-fragment.json.gz';
  const columns=['k','sim_t','race_t','car_id',...TRACE_FIELDS,'center_x','center_y','projected_s','projected_lat','projected_prim','nearest_s','nearest_lat','unwrapped_s','native_progress','player_lap','player_position','player_filter_reason'];
  const esc=v=>v==null?'':/[",\n]/.test(String(v))?'"'+String(v).replace(/"/g,'""')+'"':String(v),lines=[columns.join(',')];
  for(const row of rows)for(let j=0;j<ids.length;j++){const c=row.cs[j];lines.push([row.k,row.t,row.t-s.timer_start,ids[j],...c.a,c.cx,c.cy,num(c.proj.s),num(c.proj.lat),c.proj.prim,c.near.s,c.near.lat,c.unwrapped,c.progress,row.lap,row.position,row.exclude||''].map(esc).join(','));}
  fs.writeFileSync(csv,lines.join('\n')+'\n');
  const selectedEvents=events.filter(e=>eventTime(e,h)>=rows[0].t-1e-10&&eventTime(e,h)<=rows.at(-1).t+1e-10);
  const frag={format:'q17-F10-FRAGMENT/1',isCompleteF10:false,isReplayableFullRun:false,note:'仅真实原始 F10 的关键窗口片段，不是完整 F10；无重跑、无插帧、无合成事件。',source:{file:path.resolve(file),sha256:sha(raw),build:n.build,runId:id,fullTraceRows:r.trace.length},selection:{label,...meta,startK:rows[0].k,endK:rows.at(-1).k,startSimT:rows[0].t,endSimT:rows.at(-1).t,traceRows:rows.length},spec:r.spec,track:r.track,bodyCenter:bc,h_s:h,carOrder:ids,trace_columns:r.trace_columns,trace:r.trace.slice(rows[0].k-1,rows.at(-1).k),events:selectedEvents,inputs:r.inputs.filter(i=>i.t_eff>=rows[0].t-1e-10&&i.t_eff<=rows.at(-1).t+1e-10)};
  fs.writeFileSync(fragment,zlib.gzipSync(JSON.stringify(frag)));const ref={label,csv,fragment,startK:rows[0].k,endK:rows.at(-1).k,traceRows:rows.length,csvCarRows:rows.length*ids.length,...meta};snippets.push(ref);return ref;
 }
 if(opts.snippets!=='none'){
  for(const turn of turns)if(turn.minimum)snippet('minimum_'+turn.turn,turn.minimum.simT-1,turn.minimum.simT+1,{kind:'corner_minimum',turn:turn.turn,lap:turn.minimum.lap,minimumK:turn.minimum.k});
  for(const w of windows)if(w.pressSimT!==null)w.snippet=snippet('duel_'+w.id,w.openSimT-.25,(w.resolveSimT??r.t_final)+.25,{kind:'press_to_resolve_with_context',windowId:w.id,targetId:w.targetId,exactPressSimT:w.pressSimT,exactResolveSimT:w.resolveSimT});
 }
 const rr={id,mode,source:{path:path.resolve(file),sha256:sha(raw),bytes:raw.length,format:n.format,build:n.build,trackHash:r.track.hash},spec:r.spec,trace:{rows:r.trace.length,carSteps:r.trace.length*ids.length,h_s:h,hz:r.trace_hz,firstK:r.trace[0][0],lastK:r.trace.at(-1)[0],carOrder:ids,bodyCenter:bc},speedFilter:{policy:'t>go; passes>0 (SF-started lap); t<exact car_finish.t_cross; pit_phase=0; crash_phase=0; no player recovery step; valid native road project; NO speed cutoff/traffic/out-wheels trimming; per-lap minima in T1..T6, then median of those minima',counts:filtered},corners:turns,tyres:{wearUnit:'0..1 fraction (x100 percent)',nativeLapRecords:tyre,services:service,wearEnd:s.wear_end,tyreEnd:s.tyre_end,positiveTraceWearAccumulationUntilFinish:wearPositive,axlePlayer:s.axle7?.cars?.find(c=>c.car==='P')||null},rawLeadPlacement:{player:{id:'P',finished:player.finished,rawFinishS:player.finishT,penaltyS:player.penS||0,officialPosition:player.pos,rawPosition:rawStandings.findIndex(c=>c.id==='P')+1},rawLeader:leader?{id:leader.id,rawFinishS:leader.finishT}:null,rawGapToLeaderS:leader?player.finishT-leader.finishT:null,rawStandings:rawStandings.map((c,i)=>({id:c.id,rawPosition:i+1,rawFinishS:c.finishT,penaltyS:c.penS||0,officialPosition:c.pos}))},safety:{policy:'ALL native trace rows ALL cars, without any start/pit/crash/finish filtering; out_wheels===4; maximal consecutive steps are segments. Native recover events counted independently.',cars:safety,totals:{carSteps:r.trace.length*ids.length,fourWheelSteps:safety.reduce((v,a)=>v+a.fourWheelSteps,0),fourWheelSegments:safety.reduce((v,a)=>v+a.fourWheelSegments,0),recoveries:safety.reduce((v,a)=>v+a.recoveries,0)}},nativeContacts:{all:by('contact'),total:by('contact').length,player:by('contact').filter(e=>e.a==='P'||e.b==='P')},windows,snippets,caveats:['Recorded native data is not independent replay/authenticity certification. No game/runner loaded.','F10 does not prove rendered UI/player perception or real wall-clock movie duration; preview marking is native declared route and grade evidence only.','Projected vehicle center is x/y + logged CAR_BODY.body_center rotated by theta; beta rotates rendered body around this same center.','Derived positions reproduce native progressOf/standings using logged gates, body center and finished flags; exact input endpoint may be up to one recorded tick apart.','Q17 risk/completion fields are kept raw; absent fields stay null, never promoted to success.']};
 fs.writeFileSync(path.join(outDir,'audit.json'),JSON.stringify(rr,null,2)+'\n');return rr;
}
function renderReport(result){const fmt=x=>x==null?'缺失':Number(x).toFixed(3),lines=['# 本地 F10 只读审计：'+result.mode.toUpperCase(),'','没有重跑，没有修改游戏或 runner。来源 SHA-256、筛选计数和每圈谷值见 JSON。所有 `.f10-fragment.json.gz` 明确是片段，不是完整 F10。','','## 真实车身中心弯速（m/s）','','每格：真实最低速度 / 每圈最低速度的中位数。保留交通和出界造成的真实低速，不加速度门槛。排除起跑前、未过 SF、进站、事故阶段、恢复步及完赛后。','', '|比赛|T1|T2|T3|T4|T5|T6|','|---|---|---|---|---|---|---|'];
 for(const r of result.races)lines.push('|'+r.id+'|'+r.corners.map(c=>fmt(c.minimum?.vMps)+' / '+fmt(c.lapValleyMedianMps)).join('|')+'|');
 lines.push('','## 完赛 raw lead placement','','|比赛|原始完赛秒|原始/正式名次|距 raw 领先者秒|全部车辆四轮出界段/步|恢复|','|---|---:|---:|---:|---:|---:|');
 for(const r of result.races){const p=r.rawLeadPlacement.player,a=r.safety.totals;lines.push('|'+r.id+'|'+fmt(p.rawFinishS)+'|'+p.rawPosition+' / '+p.officialPosition+'|'+fmt(r.rawLeadPlacement.rawGapToLeaderS)+'|'+a.fourWheelSegments+' / '+a.fourWheelSteps+'|'+a.recoveries+'|');}
 lines.push('','## 轮胎真实损耗','','|比赛|轮胎路线|逐圈实际损耗 %（原生 lap_wear）|结束磨损 %|','|---|---|---|---:|');for(const r of result.races)lines.push('|'+r.id+'|'+[r.spec.parts.tyre,...r.tyres.services.map(e=>e.to)].join(' → ')+'|'+r.tyres.nativeLapRecords.map(l=>fmt(l.nativeLapWear*100)).join(', ')+'|'+fmt(r.tyres.wearEnd*100)+'|');
 lines.push('','## 互联窗口','','|比赛|已按选择键窗口|Perfect+日志预览安全|原生 P 接触|电影事件|','|---|---:|---:|---:|---:|');for(const r of result.races)lines.push('|'+r.id+'|'+r.windows.filter(w=>w.pressSimT!==null).length+'|'+r.windows.filter(w=>w.perfectAndSafePreview).length+'|'+r.nativeContacts.player.length+'|'+r.windows.reduce((n,w)=>n+w.movies.length,0)+'|');
 lines.push('','Q16 没有 Q17 完整路线完成契约，不能把 `success` 或电影直接说成 Q17 完整执行证据。Q17 正式会互联选择前线路声明、按键、press→resolve 的所有原生接触、路线完成事实、原生超车、真实名次和电影。片段 CSV 是逐物理步、六车逐行的简化列。','', '### active / idle 原始耗时差','','|配对|idle − active 秒（正数代表 active 更快）|','|---|---:|');for(const p of result.pairs)lines.push('|'+p.pair+'|'+fmt(p.idleMinusActiveRawS)+'|');
 lines.push('','## 限制','','F10 证明的是记录的模拟执行与原生预览声明，不证明屏幕实际渲染、用户看到的标记、独立墙钟反馈或电影时长。没有完整回放验证，SHA-256 仅用于绑定本地证据。','');return lines.join('\n');}
function main(argv){const opts={mode:'q16',input:null,out:null,snippets:'key',expect:6};
 for(let i=0;i<argv.length;i++){const a=argv[i];if(a==='--help'||a==='-h'){console.log('Usage: node q17_audit.cjs [--mode q16|q17|all] [--input DIR] [--out DIR] [--snippets key|none] [--expect N]\nDefaults: q16, ../../base/F10, ../../results/audit/q16. Q17 default input ../../results/formal; reads recursively. Read-only source, no replay.');return;}if(['--mode','--input','--out','--snippets','--expect'].includes(a)){assert(i+1<argv.length,'missing '+a);opts[a.slice(2)]=argv[++i];}else if(!a.startsWith('-')&&!opts.input)opts.input=a;else throw Error('unknown argument '+a);}
 assert(['q16','q17','all'].includes(opts.mode));assert(['key','none'].includes(opts.snippets));opts.expect=Number(opts.expect);const root=path.resolve(__dirname,'../..');opts.input=path.resolve(opts.input||(opts.mode==='q16'?path.join(root,'base/F10'):path.join(root,'results/formal')));opts.out=path.resolve(opts.out||path.join(root,'results/audit',opts.mode));assert(opts.out!==opts.input&&!opts.out.startsWith(opts.input+path.sep),'output must be separate from input');
 const walk=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(d,e.name)):e.isFile()&&e.name.endsWith('.native.json.gz')?[path.join(d,e.name)]:[]);
 if(!fs.existsSync(opts.input))throw Error('source not present yet: '+opts.input);const files=walk(opts.input).sort();assert(files.length===opts.expect,'expected '+opts.expect+' native files, found '+files.length+'; wait for all sources, or explicitly --expect N');fs.mkdirSync(opts.out,{recursive:true});
 const races=files.map(f=>{console.error('Audit '+path.basename(f));return auditFile(f,opts);});assert(new Set(races.map(r=>r.id)).size===races.length,'duplicate run ids');
 const pairs=races.filter(r=>/_active$/.test(r.id)).map(a=>{const b=races.find(b=>b.id===a.id.replace(/_active$/,'_idle'));return b?{pair:a.id.replace(/^q1[67]_|_active$/g,''),activeRawS:a.rawLeadPlacement.player.rawFinishS,idleRawS:b.rawLeadPlacement.player.rawFinishS,idleMinusActiveRawS:b.rawLeadPlacement.player.rawFinishS-a.rawLeadPlacement.player.rawFinishS}:null;}).filter(Boolean);
 const result={schema:SCHEMA,mode:opts.mode,inputDirectory:opts.input,outputDirectory:opts.out,createdUtc:new Date().toISOString(),method:'Only local gzip native F10 parsing. No simulation, replay, network or source/runner modification.',races,pairs,totals:{races:races.length,carSteps:races.reduce((n,r)=>n+r.safety.totals.carSteps,0),fourWheelSteps:races.reduce((n,r)=>n+r.safety.totals.fourWheelSteps,0),fourWheelSegments:races.reduce((n,r)=>n+r.safety.totals.fourWheelSegments,0),recoveries:races.reduce((n,r)=>n+r.safety.totals.recoveries,0)}};
 fs.writeFileSync(path.join(opts.out,'audit.json'),JSON.stringify(result,null,2)+'\n');fs.writeFileSync(path.join(opts.out,'summary.md'),renderReport(result));console.log(JSON.stringify({schema:SCHEMA,mode:opts.mode,json:path.join(opts.out,'audit.json'),summary:path.join(opts.out,'summary.md'),totals:result.totals,pairs},null,2));
}
if(require.main===module){try{main(process.argv.slice(2));}catch(e){console.error('AUDIT ERROR: '+e.message);process.exitCode=1;}}
module.exports={geometry,cell,progress,auditFile,main,TRACE_FIELDS,SCHEMA};
