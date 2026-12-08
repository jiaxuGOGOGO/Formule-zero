'use strict';
// Finite short stints only; never complete a 12-lap race.
const assert = require('assert');
require('../src/config.js'); require('../src/q13_tyres.js');
const { M2 } = require('./load.js');
const fs = require('fs');
const base = { mode:'race', track:'loopB', laps:12, soft5_q10:true, tyre_age14:true, pit_guard15:true,
 q13:true, pilot:'driver',driver:'D1',seed:13,ai_level:1, tyre13:true,punch13:true,
 q11_duel:true,energy:true,manager:true,lines:true,battle:true,fair_rng:true,wind_physics:true };
function spec(route, extra) { return Object.assign({},base,{ q12_route:route, parts:{tyre:M2.Q12_STRATEGY.routes[route].start} },extra); }
function runProbe(route,p,until,extra) {
 const r = new M2.Run(spec(route,extra),{recording:false}), start=r.player().dist, warm={}, rows=[];
 r.player().agent.pace=p; r._agentParams(r.player());
 // Disable discretionary pit requests, but stop strictly before legal service.
 let next=0.5;
 while(r.t<280 && !r.end && (r.player().dist-start)/r.T.TOTAL<until) {
  r.advanceToTick(r.k+12);
  for(const c of r.cars) if(warm[c.id]==null && c.q13Tyre.band==='optimal') warm[c.id]={t:r.t,m:c.q13Tyre.rollingM,fraction:c.q13Tyre.rollingM/r.T.TOTAL};
  const x=(r.player().dist-start)/r.T.TOTAL;
  if(x>=next) { rows.push({distanceLaps:x,wear:r.player().wear,tempC:r.player().q13Tyre.tempC,v:r.player().v,pit:r.player().pits.length});next+=.5; }
 }
 const c=r.player(), x=(c.dist-start)/r.T.TOTAL;
 return {route,pace:p,seconds:r.t,actualDistanceLaps:x,wear:c.wear,remaining:1-c.wear,tempC:c.q13Tyre.tempC,
  measuredWearPerLap:c.wear/x,estimatedExhaustDistanceLaps:x/Math.max(c.wear,1e-9),warm,rows,
  cars:r.cars.map(c=>({id:c.id,tyre:c.tyre,wear:c.wear,tempC:c.q13Tyre.tempC,band:c.q13Tyre.band,pits:c.pits.length,spinN:c.spinN,recoveries:c.recoveries}))};
}
const out={model:M2.q13Tyres.rules.model,probes:[]};
for(const [route,p,n] of [['SH','std',4.75],['SH','save',2.25],['SH','push',2.25],['MM','std',2.25],['HS','std',2.25]]) {
 const q=runProbe(route,p,n); out.probes.push(q); console.log(route,p,q.actualDistanceLaps.toFixed(3),'wear',q.wear.toFixed(4),'temp',q.tempC.toFixed(1),'exhaust',q.estimatedExhaustDistanceLaps.toFixed(2));
}
// Warm-up all six after an actual service state transition (not an entire stint).
const pit=new M2.Run(spec('SH'),{recording:false});pit.advanceTo(8);
for(const c of pit.cars) { c.pit={to:'T2',repair:false,ph:'stop'};pit._pitService(c);pit._pitExit(c); }
const warmOut={};
while(pit.t<30 && Object.keys(warmOut).length<6){pit.advanceToTick(pit.k+12);for(const c of pit.cars)if(c.q13Tyre.band==='optimal'&&!warmOut[c.id])warmOut[c.id]={fraction:c.q13Tyre.rollingM/pit.T.TOTAL,tempC:c.q13Tyre.tempC};}
out.postServiceWarm=warmOut; assert.equal(Object.keys(warmOut).length,6);for(const x of Object.values(warmOut))assert(x.fraction<.5);
// A genuinely worn tyre must retain mobile traction, while giving a smaller physical mu.
const healthy=new M2.Run(spec('MM',{ai_ids:[]}),{recording:false}), dead=new M2.Run(spec('MM',{ai_ids:[],wear0:.95}),{recording:false});
for(const r of [healthy,dead]) {const c=r.player();c.q13Tyre.tempC=90;M2.q13Tyres.prepare(r,c);c.ctrl={r:0,pedal:'throttle',ers:false}; for(let n=0;n<360;n++)M2.carStepG1(c,c.P,c.ctrl,1/120);}
out.wornTraction={fresh:{v:healthy.player().v,mu:healthy.player().mu},worn:{v:dead.player().v,mu:dead.player().mu}};
assert(out.wornTraction.worn.v>1);assert(out.wornTraction.worn.mu<out.wornTraction.fresh.mu*.8);
// Same spec + fixed input schedule => browser/Node/F10 physical replay path equality.
const a=new M2.Run(spec('MM')), b=new M2.Run(spec('MM'));
for(let k=12;k<=1800;k+=12){a.advanceToTick(k);b.advanceToTick(k);}assert.deepStrictEqual(a.snapshot(),b.snapshot());
out.identicalFixedGridSnapshots=true;
const rr=M2.replay.runRecord(a), replay=M2.replay.replayRun(rr), comparison=M2.replay.compareRun(rr,replay);
assert.deepStrictEqual(a.snapshot(),replay.snapshot());
assert.equal(comparison.trace.max_abs,0);assert.equal(comparison.events.mismatches,0);
out.f10ShortReplay=comparison;
const inputRun=new M2.Run(spec('MM'));
for(const [t,type] of [[5,'keydown'],[5.02,'keyup'],[8,'keydown'],[8.02,'keyup']])
 inputRun.handle({kind:'key',type,code:'ArrowUp',t_req:t,seq:inputRun.log.inputs.length});
inputRun.advanceTo(22);
const inputReplay=M2.replay.replayRun(M2.replay.runRecord(inputRun));
out.f10WithPaceInputs=M2.replay.compareRun(M2.replay.runRecord(inputRun),inputReplay);
assert(out.f10WithPaceInputs.pass);assert.deepStrictEqual(inputRun.snapshot(),inputReplay.snapshot());
const vm=require('vm'),pathModule=require('path'),browser=vm.createContext({console});
for(const name of ['config','q13_tyres','track','sim','weather2','ai','shadow13','raceline','q11_duel','replay'])
 vm.runInContext(fs.readFileSync(pathModule.join(__dirname,'../src',name+'.js'),'utf8'),browser,{filename:name+'.js'});
browser.probeSpec=JSON.stringify(spec('MM'));
const browserSnapshot=vm.runInContext('const browserRun = new M2.Run(JSON.parse(probeSpec)); browserRun.advanceToTick(1800); JSON.stringify(browserRun.snapshot());',browser);
assert.equal(browserSnapshot,JSON.stringify(a.snapshot()));out.browserGlobalVsNodeIdentical=true;
// Controlled physics load unit probes, not inferred from UI heat percentages.
function thermalProbe(p,deploy,traffic,slip){
 const r=new M2.Run(spec('MM',{ai_ids:[]}),{recording:false}),c=r.player();c.q13Pit={pace:p};
 c.q13Tyre.tempC=95;c.aLon=4;
 for(let k=0;k<2400;k++)M2.q13Tyres.integrate(c,c.P,{pedal:'throttle'},1/120,15,9,slip,0,deploy,traffic,9);
 return {tempC:c.q13Tyre.tempC,wear:c.wear,band:c.q13Tyre.band};
}
out.controlledThermal={std:thermalProbe('std',false,0,0),deploy:thermalProbe('std',true,0,0),traffic:thermalProbe('std',true,1,.6),save:thermalProbe('save',false,0,0),push:thermalProbe('push',true,.5,.2)};
assert(out.controlledThermal.deploy.tempC>out.controlledThermal.std.tempC);
assert(out.controlledThermal.traffic.tempC>105);assert(out.controlledThermal.save.tempC<out.controlledThermal.std.tempC);
assert(out.controlledThermal.save.wear<out.controlledThermal.std.wear);
for(const extra of [{q13:false},{q13:true,q12_route:undefined},{q13:'true'}]){const r=new M2.Run(spec('MM',extra));assert(r.cars.every(c=>!c.q13Tyre));}
out.optInGuards=true;
const path=process.argv[2]||'/home/ubuntu/q13/qa/tyre_probe.json';fs.writeFileSync(path,JSON.stringify(out,null,2)+'\n');console.log(path);
