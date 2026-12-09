'use strict';
const assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
const {M2}=require('../tests/load');require('../src/q12_strategy');
const p=Object.freeze({throttle:1,brake:0,steer:.45}),a=Object.freeze({throttle:0,brake:.8,steer:-.72});
assert.deepEqual(M2.arbitrate(p,a,'player',42),{...p,source:'player',tick:42});
assert.deepEqual(M2.arbitrate(p,a,'driver',42),{...a,source:'driver',tick:42});
assert.equal(M2.arbitrate(p,a,{pilot:'driver',takeover:true},42).source,'player');
const Q=JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(fs.readFileSync(path.join(__dirname,'../src/app.js'),'utf8'))[1]);
let spec=Object.assign({},Q,{run_id:'order2',driver:'D2',seed:8,track:'gpSpielberg',laps:8,q17:true,q16:true,q15:true,q14:true,q13:true,q11_duel:true,q18_r5:'B',q18_r5_grade_neutral:true,q18_r6:'p2a',q18_r7:'full',q18_r8:true,q18_r9:true,q18_r10:true,q18_r11:true,q18_r12:true,q18_flags:{'q18.0.brakesrc':true,'q18.2.modes':true}});
spec=M2.q11Duel.applyField(M2.q12Strategy.apply(spec,null));
if(process.argv.includes('--order3'))Object.assign(spec.q18_flags,{'q18.3.steering':true,'q18.3.brake':true,'q18.3.rescueCap':true,'q18.3.damage':true});
const r=new M2.Run(spec);let seq=0;
const key=(code,down)=>r.handle({kind:'key',code,type:down?'keydown':'keyup',t_req:r.t,seq:seq++});
const script=[[370,'KeyW',true],[650,'KeyW',false],[650,'KeyS',true],[700,'KeyS',false],[720,'KeyC',true],[721,'KeyC',false],[730,'ArrowUp',true],[731,'ArrowUp',false],[900,'KeyE',true],[901,'KeyE',false],[950,'ShiftLeft',true],[951,'KeyS',true],[970,'KeyS',false],[980,'ShiftLeft',false],[1500,'KeyC',true],[1501,'KeyC',false]];
if(process.argv.includes('--order3')){script.push([400,'KeyA',true],[470,'KeyA',false],[500,'KeyD',true],[530,'KeyD',false]);script.sort((a,b)=>a[0]-b[0]);}
let i=0,maxDv=0,oldV=0,sourceErrors=0,aBrake=0,aBad=0;
while(r.k<3960&&!r.end){while(i<script.length&&script[i][0]<=r.k){key(script[i][1],script[i][2]);i++;}r.advanceToTick(r.k+1);const s=r.q18Mode,c=r.player();if(s){if(s.pilot==='player'&&c.ctrl.pedal==='brake'){aBrake++;if(c.ctrl.src!=='player'&&c.ctrl.src!=='rescue')aBad++;}if(!['player','driver'].includes(s.source))sourceErrors++;}maxDv=Math.max(maxDv,Math.abs(c.v-oldV));oldV=c.v;}
const log=M2.replay.sessionLog([M2.replay.runRecord(r)]),v=M2.replay.verify(log);
assert.equal(M2.LOG_FORMAT,'m2-session/15');assert.equal(v.runs[0].cmp.trace.max_abs,0);assert.equal(v.replay_pass,true);assert.equal(aBad,0);assert.equal(sourceErrors,0);assert.ok(log.runs[0].inputs.some(x=>x.kind==='mode_change'&&Number.isInteger(x.tick)));
const out={build:M2.BUILD.id,format:log.format,replay:v.replay_pass,maxAbs:v.runs[0].cmp.trace.max_abs,ticks:r.k,aBrake,aBad,sourceErrors,maxTickSpeedJump:maxDv,changes:r.q18Mode.changes,brake:r.q18BrakeSrc()};
if(process.argv.includes('--order3')){out.input=r.q18Input;assert.ok(Object.keys(r.q18Input.steerHistogram).length>=2);assert.ok(r.q18Input.brakeHistogram['0.55']>0);assert.ok(r.q18Input.brakeHistogram['1']>0);}
if(process.argv.includes('--order3')){
  const press=log.runs[0].inputs.find(e=>e.code==='KeyS'&&e.type==='keydown');
  const established=log.runs[0].arbitration.find(e=>e.k>=press.tick&&e.source==='player'&&e.brake>=.55);
  out.brakeBuildTicks=established?established.k-press.tick:null;
  out.brakeBuildSeconds=out.brakeBuildTicks==null?null:out.brakeBuildTicks*M2.TIME.h_s;
  assert.ok(out.brakeBuildSeconds!=null&&out.brakeBuildSeconds<=.2);
}
if(process.argv[2]){fs.writeFileSync(process.argv[2],JSON.stringify(log));fs.writeFileSync(process.argv[2]+'.report.json',JSON.stringify(out,null,2));}
console.log(JSON.stringify(out));
