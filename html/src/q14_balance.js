/* Q14 native race management. No seed/rank checks or result/trajectory edits.
 * Hardware compression retains turbo, gear, brake, aero and actual battery.
 * Correct timed lines unlock a bounded drivetrain-efficiency gameplay perk;
 * combustion-fuel inventory is not simulated. Actual tyre forces/heat and
 * native electrical deployment remain in G1, with no battery or wear refund. */
(function(root){
'use strict';
const M2=root.M2;
const RULES=Object.freeze({id:'q14-balance-v6-final',powerCenter:84,powerCompression:.18,
 accelCompression:.4,managedGripUse:.97,managedBrakeUse:.95,reserve:.22,
 hotC:103,coolC:97,cruiseV:15.4,thermalEfficiencyC:2.5,perfectRhythmS:225,goodRhythmS:150,
 driveEfficiency:.10,exitEfficiency:.02,exitDurationS:6,balancedGrip:.12,rearBalance:.04,brakeMargin:.9});
const enabled=r=>r.spec.q14===true&&r.spec.q13===true;
function state(r,c){
 if(!enabled(r))return null;
 if(!c.q14Balance)c.q14Balance={rules:RULES.id,managed:false,eventCursor:0,cooling:false,activationT:null,activationWindow:null,rhythmUntilT:0,exitUntilT:0,renewals:[],lastWindow:null,explicitPace:false};
 return c.q14Balance;
}
const rhythm=(r,q)=>q.managed&&r.t<q.rhythmUntilT;
function hardware(c,q){
 if(q.paramsSource!==c.P){
  const original=c.P;
   // Q18 R9 (params carry q18r9 only with spec.q18_r9): the flow-band power multiplier is applied AFTER the hardware compression
   const k9=original.q18r9&&M2.Q18R9?M2.Q18R9.powerK:1;
   q.basePower=(RULES.powerCenter+(original.power/k9-75)*RULES.powerCompression)*k9;
  q.baseAccel=6+(original.accel_max-6)*RULES.accelCompression;
  q.baseGrip=original.grip;q.baseRear=original.rear_k||1.02;
  c.P=Object.assign({},original,{power:q.basePower,accel_max:q.baseAccel});
  q.paramsSource=c.P;
 }
}
function prepare(r,c){
 const q=state(r,c);if(!q)return;hardware(c,q);
 const tune17=r.spec.q17===true&&r.spec.q16===true&&M2.q17Tune?M2.q17Tune.current():null;
 if(tune17){
  c.q17Tune=tune17;
  if(q.baseDownforce17==null)q.baseDownforce17=c.P.downforce_k;
  c.P.downforce_k=M2.q17Tune.groundDownforce(q.baseDownforce17,c.v);
  q.groundDf17=c.P.downforce_k-q.baseDownforce17;
 }
 if(!c.isPlayer)return;
 while(q.eventCursor<r.log.events.length){const e=r.log.events[q.eventCursor++];
  if(e.type==='pace'){q.explicitPace=true;continue;}
  const isPress=/^q(?:11|12|13|14)_press$/.test(e.type);
  if(tune17&&isPress){
   const id=e.windowId??e.id;
   if(['Perfect','Good'].includes(e.grade))(q.pending17||(q.pending17={}))[id]={grade:e.grade};
   // Q18: When unified engage fires immediately at commit, q17_engage arrives in the same step.
   if(e.engaged!==true)continue;
  }
  const engage17=tune17&&e.type==='q17_engage';
  if(!engage17&&!isPress)continue;
  const windowId=e.windowId??e.id,active=r.q11?.active;
  const grade=engage17?(e.grade??q.pending17?.[windowId]?.grade??active?.grade):e.grade;
  if(!['Perfect','Good'].includes(grade))continue;
  if(engage17){
   const plan=active?.q15,route=plan?.routes?.[active?.choice];
   if(e.safe===false||e.routeSafe===false||route?.safe===false||active?.q15Blocked||active?.q17?.phase==='blocked')continue;
  }
  if(q.lastWindow===windowId)continue;q.lastWindow=windowId;
  if(!q.managed){q.managed=true;q.activationT=r.t;q.activationWindow=windowId;
   r._ev('q14_management',{phase:'activate',windowId,reason:'explicit_committed_line',cost:'native electrical debit and actual tyre load; no instant reward'});}
  if(engage17||e.hitOpen===true || !e.q14){
   const duration=grade==='Perfect'?(tune17?tune17.perfectRhythmS:RULES.perfectRhythmS):(tune17?tune17.goodRhythmS:RULES.goodRhythmS);
   q.rhythmUntilT=r.t+duration;q.exitUntilT=r.t+RULES.exitDurationS;q.commitEnergy=e.energyBefore??c.en?.E??0;q.paid=false;
   q.renewals.push({windowId,t:r.t,grade,hitOpen:e.hitOpen??null,untilT:q.rhythmUntilT,trigger:engage17?'q17_engage':'legacy_press'});
   if(engage17&&q.pending17)delete q.pending17[windowId];
   r._ev('q14_management',{phase:'renew',windowId,grade,hitOpen:e.hitOpen??null,untilT:q.rhythmUntilT,
    reason:engage17?'safe_real_engagement':'correct_paid_commitment',cost:'native map energy debit, force/slip/heat abrasion'});
  }
 }
 const temp=c.q13Tyre?.tempC??90;
 if(q.managed||tune17&&q.explicitPace){if(temp>=RULES.hotC)q.cooling=true;if(temp<=RULES.coolC)q.cooling=false;}
 q.rhythmActive=rhythm(r,q);
 if(c.en&&q.commitEnergy-c.en.E>.5)q.paid=true;
 // This modifies propulsion requests, never velocity, distance or resource stock.
 // The fixed base prevents multiplication accumulating across 120Hz ticks.
 const live=q.rhythmActive&&!q.cooling&&c.agent?.pace!=='save'&&!c.pit&&!c.crash&&!c.finished&&!c.spin&&!r.sc;
 const charged=!c.en||c.en.E>RULES.reserve*c.en.cap;
 const working=temp>=(c.q13Tyre?.lowC??75)&&temp<=(c.q13Tyre?.highC??105);
 const eligible=live&&charged&&working&&q.paid;
 // Q15 paid drivetrain efficiency survives a cool low-load SAVE stint, but
 // SAVE never inherits the extra corner grip/rear budget. Thermal cooling,
 // real reserve, tyre working range, spin/SC/pit and expiry still veto it.
 const efficient15=r.spec.q15===true&&q.rhythmActive&&!q.cooling&&charged&&working&&q.paid&&!c.pit&&!c.crash&&!c.finished&&!c.spin&&!r.sc;
	 const activeDuel=!!(r.q11?.active&&!r.q11.active.q15Blocked&&r.q11.active.kind!=='defend'&&(!c.en||c.en.E>0.10*c.en.cap)&&!c.pit&&!c.crash&&!c.finished&&!c.spin&&!r.sc);
	 const gain=(eligible||efficient15||activeDuel)?(tune17?tune17.driveEfficiency:RULES.driveEfficiency)+(r.t<q.exitUntilT||activeDuel?(tune17?tune17.exitEfficiency:RULES.exitEfficiency):0):0;
 // Driver-selected race map: progressive, clean STANDARD laps use the installed
 // torque and rear platform more effectively than fuel-save running. It is
 // driven ONLY by physical load, temperature and the explicit pace instruction;
 // neither READY, J, A/D, target, seed nor position enters the calculation.
 let mapped17=0;if(tune17){
  const raceMap=q.explicitPace&&c.agent?.pace==='std'&&!q.cooling&&temp>=68&&temp<104&&c.wear<.89&&c.v>5&&!c.out&&!c.spin&&!c.pit&&!c.crash&&!c.finished&&!r.sc;
  const clean=raceMap&&Math.abs(c.beta||0)<.12&&(c.slip||0)<.35;
  const dt=M2.TIME.h_s; q.cleanDuty17=Math.max(0,Math.min(1,(q.cleanDuty17||0)+(clean?dt/1.1:-dt/.65)));
  mapped17=raceMap?q.cleanDuty17:0;q.mapDuty17=mapped17;
 }
	 const mappedGain=tune17?mapped17*(.26+tune17.driveEfficiency*.50):0;
	 const duelBoost=activeDuel?Math.max(gain,mappedGain)+0.30:Math.max(gain,mappedGain);
	 c.P.power=q.basePower*(1+duelBoost);c.P.accel_max=q.baseAccel*(1+duelBoost);
	 c.P.grip=q.baseGrip*(1+Math.max(eligible?RULES.balancedGrip:0,mapped17*.15,activeDuel?.10:0));c.P.rear_k=q.baseRear+Math.max(eligible?RULES.rearBalance:0,mapped17*.032,activeDuel?.03:0);
 q.balancedGripActive=eligible;
 if(q.driveGain!==gain){q.driveGain=gain;r._ev('q14_management',{phase:'drivetrain',gain,power:c.P.power,accelMax:c.P.accel_max,
  reason:gain?'correct_line_efficiency':'expired_hot_or_low_charge',batteryE:c.en?.E??null,temperatureC:temp,
  cost:'native force, slip, thermal abrasion and map consumption; combustion fuel inventory not modeled'});}
}
function drivingPace(r,c,fallback){
 const q=state(r,c);if(!q||!c.isPlayer)return fallback;
 return c.agent?.pace||'std';
}
function control(r,c,ctl,lv,env){
 const q=state(r,c);if(!q||!c.isPlayer)return {ctl,lv};
 if(r.sc||c.pit||c.crash||c.finished)return {ctl,lv};
 // Q15 explicitly commanded STD/PUSH is permission to contest real track
 // position, not a free power/energy/grip reward. Do not reapply the waiting
 // cruise/no-pass ceiling before a close duel can ever become eligible.
 // Save/cooling keeps its native conservative policy; all traffic, entry,
 // friction-circle, weather and projected-edge limits still run in AI/G1.
 if(r.spec.q15===true&&q.explicitPace&&c.agent?.pace!=='save'&&!q.managed){
  env.follow=0;env.q11NoPass=false;
  q.requestedContest=true;
  // Remove ONLY the discretionary Q11 waiting-cruise speed. vCap from the
  // actual car (pit, flags etc.) and subsequent traffic/edge envelopes remain.
  if(r.spec.q17===true){env.vCap=c.vCap??null;return {ctl,lv:{...lv,grip_use:Math.max(lv.grip_use,.965),brake_use:Math.max(lv.brake_use,.94)}};}
  return {ctl,lv};
 }
 if(r.spec.q15===true)q.requestedContest=false;
	 const inActiveDuel=!!(r.q11?.active&&!r.q11.active.q15Blocked);
	 if(q.managed){
	  env.follow=0;env.q11NoPass=false;if(c.vCap==null)env.vCap=null;
	  if(inActiveDuel||q.balancedGripActive)return {ctl:Object.assign({},ctl,{brake_margin:Math.min(ctl.brake_margin,inActiveDuel?.86:RULES.brakeMargin),lane_rate:Math.max(ctl.lane_rate||2,inActiveDuel?3.8:ctl.lane_rate||2)}),lv:Object.assign({},lv,{grip_use:Math.max(lv.grip_use,inActiveDuel?.985:RULES.managedGripUse),brake_use:Math.max(lv.brake_use,inActiveDuel?.96:RULES.managedBrakeUse)})};
	  return {ctl,lv};
	 }
 if(!(r.q11?.r7&&M2.q18R7.noCruise(r,c))&&!r.q11?.active&&r.t>=(r.q11?.deployUntilT||0)&&['save','std'].includes(c.agent?.pace)){
  const ahead=r._ahead(c);env.follow=ahead&&ahead.dt<2.8?.25:0;env.q11NoPass=!!(ahead&&ahead.dt<2.8);
  if(M2.ai.radiusAt(r.T,c.s+3)===Infinity&&M2.ai.radiusAt(r.T,c.s+12)===Infinity)env.vCap=Math.min(env.vCap??Infinity,RULES.cruiseV);
 }
 return {ctl,lv};
}
function energy(r,c){
 const q=state(r,c);if(!q||!c.isPlayer||!c.en||!q.managed)return false;
 const en=c.en,safe=!c.pit&&!c.crash&&!c.finished&&!c.spin&&!r.sc&&c.vCap==null;
 if(r.t<(r.q11?.deployUntilT||0))return false;
 en.q11Deploy=false;en.fol=0;
 en.eff=!safe||q.cooling||c.agent?.pace==='save'?'save':r.q11?.manualMap?en.map:
  rhythm(r,q)&&en.E>RULES.reserve*en.cap?(c.v<M2.ENERGY.taper.v_lo?'full':'bal'):'save';
 q.energyMap=en.eff;q.energyE=en.E;
 return true;
}
M2.q14Balance=Object.freeze({rules:RULES,enabled,prepare,drivingPace,control,energy});
})(typeof globalThis!=='undefined'?globalThis:this);
