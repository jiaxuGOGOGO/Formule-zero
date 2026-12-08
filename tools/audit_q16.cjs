#!/usr/bin/env node
'use strict';
// Inspect the six original compressed F10s. No simulation, network or file modification.
const fs=require('fs'), path=require('path'), z=require('zlib'), crypto=require('crypto'), assert=require('assert/strict');
const expected=new Set(['D2_s8_SH','D3_s29_HS','D4_s37_MM'].flatMap(x=>['active','idle'].map(arm=>'q16_'+x+'_'+arm)));
const mean=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:null;
function read(f){
 const data=fs.readFileSync(f),n=JSON.parse(z.gunzipSync(data));assert.equal(n.runs.length,1);const r=n.runs[0],s=r.spec,id=s.run_id;assert(expected.has(id));
 assert.equal(s.q16,true);assert.equal(s.laps,12);assert.equal(r.trace_hz,120);assert.equal(r.trace_every_ticks,1);assert.equal(r.k_final,r.trace.length);
 const ids=['P',...r.ai.map(v=>v.id)];assert.equal(ids.length,6);
 const ev=r.events,by=t=>ev.filter(e=>e.type===t),cars=r.end.summary.standings;
 assert.equal(cars.length,6);const player=cars.find(c=>c.isPlayer);assert(player);
 const safe=ids.map(id=>({id,fourWheelTicks:0,fourWheelEpisodes:0,recoveries:by('recover').filter(e=>e.car===id).length}));const prev=Array(6).fill(0);
 for(let i=0;i<r.trace.length;i++){
  const row=r.trace[i];assert.equal(row.length,109);assert.equal(row[0],i+1);
  for(let j=0;j<6;j++){const out=row[6+j*18];assert(Number.isInteger(out)&&out>=0&&out<=4);if(out===4){safe[j].fourWheelTicks++;if(prev[j]!==4)safe[j].fourWheelEpisodes++;}prev[j]=out;}
 }
 const nativeOpen=by('q11_open'), cmdOpen=by('q16_open'),attack=nativeOpen.filter(e=>e.kind!=='defend'),defense=nativeOpen.filter(e=>e.kind==='defend');
 const matches=(a,b)=>Math.abs(a.t-b.t)<1e-7&&a.kind===b.kind&&a.targetId===b.targetId;
 const key=(i,code,t)=>i.type==='keydown'&&!i.repeat&&i.decision==='accepted'&&i.code===code&&Math.abs(i.t_eff-t)<1e-7;
 const origin=attack.map(e=>{const c=cmdOpen.find(x=>matches(x,e)), ks=r.inputs.filter(i=>(key(i,'KeyJ',e.t)||key(i,'Space',e.t)));
  return {id:e.id,t:e.t,kind:e.kind,car:e.targetId,geometryM:e.actualDistanceM,timeGapS:e.gapSec,source:c?.sourceKey||null,keys:ks.map(i=>({seq:i.seq,code:i.code})),manual:!!c&&ks.length===1&&ks[0].code===c.sourceKey};});
 const high=by('q15_highlight'), resolves=by('q11_resolve');const movies=high.map(e=>{const w=resolves.find(x=>x.id===e.windowId&&x.kind===e.kind);return {id:e.windowId,t:e.t,target:e.targetId,kind:e.kind,route:e.route,from:e.fromPos,to:e.toPos,semantic:!!(w&&w.success&&e.physicalOnly&&e.grade==='Perfect'&&(e.kind==='defend'?e.held&&e.forceObserved&&e.fromPos===e.toPos:e.nativeOnTrackPass&&e.toPos<e.fromPos))};});
 const warn=by('q16_warning');const defendAudit=defense.map(e=>{const w=warn.filter(x=>x.targetId===e.targetId&&x.t<e.t).at(-1);return {id:e.id,t:e.t,target:e.targetId,warn:w?.t??null,leadSimS:w?e.t-w.t:null,durationSimS:e.closeT-e.openT,goldSimS:e.perfectHi-e.perfectLo};});
 const idle=id.endsWith('_idle');if(idle)assert.equal(r.inputs.length,0,'idle has inputs');
 return {id,build:n.build.id,sha256:crypto.createHash('sha256').update(data).digest('hex'),finishedCars:cars.filter(c=>c.finished).length,player:{position:player.pos,rawS:player.finishT,penaltyS:player.penS||0},allCarSamples:r.trace.length*6,safety:safe,recoveryCounter:cars.reduce((a,c)=>a+c.recoveries,0),keys:r.inputs.length,idle,readyEvents:by('q16_ready').length,attempts:r.inputs.filter(i=>i.type==='keydown'&&['KeyJ','Space'].includes(i.code)).length,rejections:by('q16_reject').length,attackWindows:attack.length,attackMeanM:mean(attack.map(e=>e.actualDistanceM)),attackMeanS:mean(attack.map(e=>e.gapSec)),missingManualOrigin:origin.filter(e=>!e.manual).length,attacks:origin,warningCount:warn.length,defenseWindows:defense.length,defenseAudit:defendAudit,defenseSuccess:resolves.filter(e=>e.kind==='defend'&&e.success).length,cinema:movies};
}
const dir=process.argv[2];if(!dir){console.error('用法：node tools/audit_q16.cjs 比赛数据/F10');process.exit(2);}
const races=fs.readdirSync(dir).filter(n=>n.endsWith('.native.json.gz')).sort().map(n=>read(path.join(dir,n)));assert.deepEqual(new Set(races.map(x=>x.id)),expected);assert.equal(new Set(races.map(x=>x.build)).size,1);
const pairs=races.filter(x=>!x.idle).map(a=>{const b=races.find(x=>x.id===a.id.replace(/_active$/,'_idle'));const delta=b.player.rawS-a.player.rawS;return {pair:a.id.replace(/^q16_|_active$/g,''),active:a.player,idle:b.player,delta,over5:delta>5};});
const total=k=>races.reduce((a,x)=>a+x[k],0),sumSafety=k=>races.flatMap(x=>x.safety).reduce((a,x)=>a+x[k],0);
console.log(JSON.stringify({schema:'q16-independent-f10/1',build:races[0].build,method:'不重跑比赛。轨迹从第1个120 Hz物理步到记录结束，含玩家冲线后的整段；不含发车初始定格。真实墙钟见独立浏览器采样。',pairs,races,totals:{carTicks:total('allCarSamples'),fourWheelTicks:sumSafety('fourWheelTicks'),fourWheelEpisodes:sumSafety('fourWheelEpisodes'),recoveries:sumSafety('recoveries'),finishedCars:total('finishedCars'),missingManualOrigin:total('missingManualOrigin'),attackWindows:total('attackWindows'),defenseWindows:total('defenseWindows'),warnings:total('warningCount'),defended:total('defenseSuccess'),movies:races.flatMap(x=>x.cinema).length}},null,2));
