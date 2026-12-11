/* Read-only Q16 strict QA: native verifier unchanged; exact extra checks never override failure. */
(function(root){
'use strict';
function diff(a,b,p,out){
 if(typeof a==='number'&&typeof b==='number'){if(a!==b)out.push({path:p,log:a,replay:b});return;}
 if(a===null||b===null||typeof a!=='object'||typeof b!=='object'){if(a!==b)out.push({path:p,log:a,replay:b});return;}
 if(Array.isArray(a)!==Array.isArray(b)){out.push({path:p,reason:'array/object'});return;}
 for(const k of [...new Set([...Object.keys(a),...Object.keys(b)])].sort())diff(a[k],b[k],p+'.'+k,out);
}
function check(M2,log){
 const Native=M2.Run,replayRuns=[],dt=[];
 class Observed extends Native{
  constructor(spec){super(spec);replayRuns.push(this);this._qaDt={count:0,min:null,max:0,nonpositive:0,aboveH:0,partial:0};dt.push(this._qaDt);}
  _substep(a,b,grid){const d=b-a,s=this._qaDt;if(s){s.count++;s.min=s.min===null?d:Math.min(s.min,d);s.max=Math.max(s.max,d);if(!(d>0))s.nonpositive++;if(d>M2.TIME.h_s+1e-12)s.aboveH++;if(d<M2.TIME.h_s-1e-12)s.partial++;}return super._substep(a,b,grid);}
 }
 let native;M2.Run=Observed;try{native=M2.replay.verify(log);}finally{M2.Run=Native;}
 const strict=log.runs.map((rr,i)=>{
  const r=replayRuns[i];if(!r)return {i,error:'native replay did not construct Run',pass:false};
  const payload=[],input=[],end=[];diff(rr.events,r.log.events,'events',payload);
  const fields=M2.replay.INPUT_FIELDS.concat(['decision','reason','phase_before','phase_after','t_eff','H_after','veh_after']);
  for(let j=0;j<Math.max(rr.inputs.length,r.log.inputs.length);j++)for(const f of fields)diff(rr.inputs[j]?.[f],r.log.inputs[j]?.[f],`inputs.${j}.${f}`,input);
  diff(rr.k_final,r.k,'k_final',end);diff(rr.t_final,r.t,'t_final',end);diff(rr.end,r.end,'end',end);
  let maxAbs=0,mismatches=0,first=null,shapeFailures=0,gapFailures=0,comparedValues=0;
  const width=1+r.cars.length*M2.TRACE_PER_CAR;
  for(let j=0;j<Math.max(rr.trace.length,r.log.trace.length);j++){
   const a=rr.trace[j],b=r.log.trace[j];if(!a||!b||a.length!==width||b.length!==width){shapeFailures++;first??={row:j,reason:'missing row or wrong all-car width',width};continue;}
   if(j&&a[0]!==rr.trace[j-1][0]+1)gapFailures++;
   for(let c=0;c<width;c++){comparedValues++;const d=a[c]===b[c]?0:Number.isFinite(a[c])&&Number.isFinite(b[c])?Math.abs(a[c]-b[c]):Infinity;maxAbs=Math.max(maxAbs,d);if(d!==0){mismatches++;first??={row:j,column:c,k:a[0],car:c===0?null:r.cars[Math.floor((c-1)/M2.TRACE_PER_CAR)]?.id,field:c===0?'k':(c-1)%M2.TRACE_PER_CAR,log:a[c],replay:b[c]};}}
  }
  const dense=rr.spec.q16===true||rr.spec.q16_duel===true;
  const coverage=dense&&rr.trace_every_ticks===1&&rr.trace_hz===1/M2.TIME.h_s&&rr.trace.length===rr.k_final&&rr.trace[0]?.[0]===1&&rr.trace.at(-1)?.[0]===rr.k_final&&!gapFailures&&dt[i].count===rr.trace.length&&dt[i].partial===0;
  const trace={rowsLog:rr.trace.length,rowsReplay:r.log.trace.length,carCount:r.cars.length,fieldsPerCar:M2.TRACE_PER_CAR,rowWidth:width,comparedValues,max_abs:maxAbs,mismatches,shapeFailures,gapFailures,fullEveryPhysicalTick:coverage,nativePhysicalSteps:dt[i].count,partialPhysicalSteps:dt[i].partial,first};
  return {i,event_payload:{mismatches:payload.length,first:payload.slice(0,8)},input_fields:{mismatches:input.length,first:input.slice(0,8)},end_full:{mismatches:end.length,first:end.slice(0,8)},trace,dt:dt[i],pass:!payload.length&&!input.length&&!end.length&&maxAbs===0&&!mismatches&&!shapeFailures&&coverage&&!dt[i].nonpositive&&!dt[i].aboveH};
 });
 const extraOk=strict.every(r=>r.pass);
 return {environment:{node:root.process?.version},build:M2.BUILD,H_s:M2.TIME.h_s,native,strict,pass_same_build:native.pass&&extraOk,pass_compat:native.pass_compat&&extraOk,notes:['Q16 all declared F10 car columns at every physical grid tick: exact max_abs=0, no tolerance.','All event payloads, effective inputs and full end are exact. Native verifier and tolerances unchanged.','Node uses deterministic fixed steps/key sequence only; no real browser wall-duration evidence.']};
}
root.Q16CompatQA={check,diff};if(typeof module!=='undefined')module.exports=root.Q16CompatQA;
})(typeof globalThis!=='undefined'?globalThis:this);
