#!/usr/bin/env node
'use strict';
// One complete native 12-lap race, no invented inputs or score/time adjustment.
// node tools/q17_race.cjs D2 active /path/to/results [--formal]
const fs=require('fs'),path=require('path'),zlib=require('zlib'),crypto=require('crypto'),assert=require('assert/strict');
const [driver,arm,dir,...flags]=process.argv.slice(2),formal=flags.includes('--formal');
if(!dir)throw Error('usage: node tools/q17_race.cjs D2|D3|D4 active|idle <outdir> [--formal]');
if(formal&&process.env.Q17_CANDIDATE)throw Error('final must use the unmodified browser default');
const plan=require('../qa/q17/plan.json'),cfg=plan.cases.find(x=>x.driver===driver&&x.arm===arm);assert(cfg);
const {M2,Driver,H}=require('../tests/driver.js'),{createPolicy}=require('../qa/q17/policy.cjs');
const spec={...plan.baseSpec,parts:{...plan.baseSpec.parts,tyre:{SH:'T1',HS:'T2',MM:'T0'}[cfg.route]},driver,seed:cfg.seed,q12_route:cfg.route,run_id:cfg.id};
const d=new Driver(spec),r=d.run,p=r.player(),wall=Date.now(),inputs=[];assert.equal(r.cars.length,6);assert(r.q11.q16&&r.spec.q17);fs.mkdirSync(dir,{recursive:true});
if(fs.existsSync(path.join(dir,cfg.id+'.summary.json')))throw Error('refusing to overwrite '+cfg.id);
function key(code,role,w,meta){const ms=r.t*1000;const x=d.feed({kind:'key',type:'keydown',code,repeat:false,t_req:r.t,pre_discard:null},ms);d.feed({kind:'key',type:'keyup',code,repeat:false,t_req:r.t,pre_discard:null},ms);inputs.push({k:r.k,t:r.t,code,role,decision:x.decision,reason:x.reason,window:w?.id??null,meta});return x;}
const policy=createPolicy(r,plan,key),cornerLaps={},safety=Object.fromEntries(r.cars.map(c=>[c.id,{out4Steps:0,out4Episodes:0,wasOut:false}]));let carSteps=0,cliff=0,maxWear=0;
const observe=()=>{carSteps+=r.cars.length;for(const c of r.cars){const a=safety[c.id],b=c.out===4;if(b){a.out4Steps++;if(!a.wasOut)a.out4Episodes++;}a.wasOut=b;}if(p.finished||r.phase!=='RUNNING'||p.pit||p.crash||r.lapOf(p)<1)return;maxWear=Math.max(maxWear,p.wear);if(p.wear>=.85)cliff++;const id=r.T.primAt(r.T.norm(p.s)).id;if(!/^T[1-6]$/.test(id))return;const lap=r.lapOf(p),table=cornerLaps[id]??={};const a=table[lap]??={min:Infinity,max:0,steps:0,brake:0};a.steps++;a.min=Math.min(a.min,p.v);a.max=Math.max(a.max,p.v);if(p.ctrl.pedal==='brake')a.brake++;};
const trace=r._trace;r._trace=function(){if(formal)trace.call(this);observe();policy.observe();};policy.observe();
while(!r.end&&r.t<720){r.advanceToTick(r.k+1);const n=policy.observe();if(arm==='active')policy.act(n);if(r.k%14400===0)console.log(cfg.id,Math.round(r.t)+'s simulation',Math.round((Date.now()-wall)/1000)+'s elapsed');}
assert(r.end,'race did not end');if(arm==='idle')assert.equal(r.log.inputs.length,0);const standings=r.standings();const player=standings.find(c=>c.isPlayer);const rd=policy.finish(),segs=rd.segments.filter(x=>x.light==='eligible');
const count=k=>r.log.events.filter(e=>e.type===k).length;
const summary={schema:'q17-6car-race/1',mode:formal?'formal':'candidate',node:process.version,v8:process.versions.v8,build:M2.BUILD.id,candidate:process.env.Q17_CANDIDATE||'default',tuning:M2.q17Tune.current(),cfg,spec,physicsH:H,carSteps,safety,recoveries:count('recover'),standings,player,lapTimes:p.lapTimes,cliffS:cliff*H,maxWear,cornerLaps,inputs,ready:{segments:segs,seconds:segs.reduce((n,x)=>n+x.durationS,0),count:segs.length,all:rd.segments.filter(x=>x.light==='all')},events:r.log.events.filter(x=>/^q17_|^q16_(open|warning|reject|press)$|^q11_(open|resolve|press)$|^q15_highlight$|^contact$|^recover$|^crash$/.test(x.type)),runWallS:(Date.now()-wall)/1000};
if(formal){const f=cfg.id+'.native.json.gz';const native=M2.replay.sessionLog([M2.replay.runRecord(r)],{note_test:'Q17 fixed pair; native inputs only. Node scripted player, not human.'});const gz=zlib.gzipSync(Buffer.from(JSON.stringify(native)+'\n'),{level:3});fs.writeFileSync(path.join(dir,f),gz,{flag:'wx'});summary.f10={name:f,sha256:crypto.createHash('sha256').update(gz).digest('hex'),bytes:gz.length};assert.equal(r.k,r.log.trace.length);}
fs.writeFileSync(path.join(dir,cfg.id+'.summary.json'),JSON.stringify(summary)+'\n',{flag:'wx'});console.log(JSON.stringify({id:cfg.id,time:player.finishT,position:player.pos,carSteps,out:Object.values(safety).reduce((n,x)=>n+x.out4Steps,0),recover:summary.recoveries,ready:[summary.ready.count,summary.ready.seconds],cliffS:summary.cliffS,elapsed:summary.runWallS}));
