#!/usr/bin/env node
'use strict';
// No installation, writes or network I/O. Run with the same JS engine as the recorder.
const fs=require('fs'),z=require('zlib'),path=require('path');
const {M2}=require('../tests/load.js');
if(process.argv.length<3){console.error('用法：node tools/verify_logs.cjs 路径/比赛.native.json.gz [其他.json …]');process.exit(2);}
for(const f of process.argv.slice(2)){
 try{
  const raw=fs.readFileSync(f),log=JSON.parse((raw[0]===31&&raw[1]===139?z.gunzipSync(raw):raw).toString('utf8'));
  if(!Array.isArray(log.runs)||!log.runs.length)throw Error('不是有驾驶记录的 F10 文件');
  const v=M2.replay.verify(log), receipt={file:path.basename(f),runtime:process.version,expectedBuild:M2.BUILD.id,recordedBuild:log.build?.id,compatibility:v.compat,passed:v.pass_compat,metadata:v.meta.mismatches.map(m=>m.path),runs:v.runs.map(r=>({id:r.run_id,pass:r.pass,error:r.error,traceRows:r.cmp?.trace.n_log,maxAbs:r.cmp?.trace.max_abs,traceFirst:r.cmp?.trace.first_mismatch,inputs:r.cmp?.inputs.n_log,inputMismatches:r.cmp?.inputs.mismatches.length,events:r.cmp?.events.n_log,eventMismatches:r.cmp?.events.mismatches,summaryEqual:r.cmp?.summary_equal}))};
  const exactQ16=log.runs.every(rr=>rr.spec?.q16===true);receipt.trajectoryExact=receipt.runs.every(r=>r.maxAbs===0&&r.traceFirst===null);receipt.passed=exactQ16?(v.pass&&receipt.trajectoryExact):v.pass_compat;console.log(JSON.stringify(receipt));if(!receipt.passed)process.exitCode=1;
 }catch(e){console.error(JSON.stringify({file:f,error:String(e)}));process.exitCode=1;}
}
