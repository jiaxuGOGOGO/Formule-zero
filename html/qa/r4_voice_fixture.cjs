/* Deterministic scheduler fixture; the audio device/decoder and wall clock are controlled, the shipped dispatch method is not. */
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
let ms=0,started=0,stopped=0;const env={M2:{AUDIO:{}},performance:{now:()=>ms},Uint8Array,atob,setTimeout};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/audio.js'),'utf8'),env);
const voice=Object.create(env.M2.SpeedTone.prototype),defer=()=>{let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve}};
const fakeCtx={currentTime:0,state:'running',createBufferSource(){return{connect(){},start(){started++},stop(){stopped++}}},createGain(){return{gain:{value:0},connect(){}}}};
Object.assign(voice,{ctx:fakeCtx,enabled:true,master:{},q17VoiceCache:{}});
(async()=>{
 let d=defer();voice.q17VoiceCache.risk=d.promise;let late=voice._q17Say('风险','fixture','late','risk');ms=620;d.resolve({duration:.3});await new Promise(setImmediate);assert(late.expiredDropped&&!late.speechStarted&&started===0);
 let a=defer(),b=defer();Object.assign(voice.q17VoiceCache,{risk:a.promise,blocked:b.promise});let old=voice._q17Say('前事件','fixture','prior','risk');ms=640;let next=voice._q17Say('后事件','fixture','latest','blocked');ms=650;b.resolve({duration:.4});a.resolve({duration:.4});await new Promise(setImmediate);assert(old.speechCancelled&&!old.speechStarted&&next.speechStarted&&started===1);
 ms=690;let newest=voice._q17Say('替代当前播放','fixture','replace','blocked');await new Promise(setImmediate);assert(next.speechInterrupted&&newest.speechStarted&&started===2&&stopped===1);
 env.M2={...env.M2};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/build_info.js'),'utf8'),env);
 console.log(JSON.stringify({build:env.M2.BUILD.id,scope:'调度夹具；不测人耳、语音音质、真实解码耗时。',pass:true,late,old,next,newest,metrics:voice._q18Metrics,started,stopped},null,2));
})().catch(e=>{console.error(e);process.exitCode=1});
