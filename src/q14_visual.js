/* Q14 presentation. Run, cars, fixed dt and event log are strictly read-only. */
(function(root){
  'use strict';
  const M2=root.M2, clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  const openOf=r=>{const w=r&&r.q11&&r.q11.window;return w&&w.q14&&r.t>=w.openT&&r.t<w.closeT?w:null;};
  let clock=null;
  function reset(run,wall,reason){clock={run,wall,sim:run.t||0,scale:1,window:null,until:0,recover:null,reason:reason||'reset',episodes:[],highlightSlow:null};return clock.sim;}
  function area(a,b){
    if(!clock||b<=a)return 0;
    if(!clock.recover)return (b-a)*clock.scale/1000;
    const r=clock.recover, integral=t=>{const u=clamp(t-r.start,0,100);return (r.from*u+(1-r.from)*u*u/200+Math.max(0,t-r.start-100))/1000;};
    return integral(b)-integral(a);
  }
  function recover(wall,why){if(clock.scale<1&&!clock.recover){clock.recover={start:wall,from:clock.scale};const e=clock.episodes[clock.episodes.length-1];if(e){e.endWall=wall;e.reason=why;}}}
  function target(run,wall){
    if(run.spec.q16===true)return target16(run,wall);
    if(!clock||clock.run!==run)reset(run,wall,'attach');
    if(run.phase==='PAUSED'){clock.wall=wall;clock.sim=run.t;clock.scale=1;clock.recover=null;clock.until=0;return run.t;}
    wall=Math.max(clock.wall,wall);
    if(clock.until&&wall>=clock.until&&!clock.recover){const end=clock.until;clock.sim+=area(clock.wall,end);clock.wall=end;recover(end,'real_timeout');}
    clock.sim+=area(clock.wall,wall);clock.wall=wall;
    if(clock.recover&&wall>=clock.recover.start+100){clock.scale=1;clock.recover=null;clock.until=0;}
    return Math.max(run.t,clock.sim);
  }
  function map(run,wall){return target(run,wall);}
  function discard(run,seconds){if(clock&&clock.run===run)clock.sim=Math.max(run.t,clock.sim-seconds);}
  function observe(run,wall){
    if(run.spec.q16===true)return observe16(run,wall);
    if(!clock||clock.run!==run)reset(run,wall,'observe');
    const w=openOf(run), id=w&&(w.id!=null?w.id:w.openT);
    if(w&&clock.window!==id){target(run,wall);clock.window=id;clock.scale=.30;clock.recover=null;clock.until=wall+1500;clock.episodes.push({id,startWall:wall,startT:run.t,scale:.30});if(clock.episodes.length>30)clock.episodes.shift();}
    else if(!w&&clock.scale<1)recover(wall,'window_end');
  }
  function inputDone(run,inp,rec,wall,wasOpen){
    if(run.spec.q16===true){if(run.phase==='PAUSED')reset(run,wall,'paused');else observe16(run,wall);return;}
    if(!clock||clock.run!==run)reset(run,wall,'input');
    if(inp.kind==='long_frame'||run.phase==='PAUSED'){reset(run,wall,inp.kind);return;}
    if(inp.kind==='key'&&inp.type==='keydown'&&!inp.repeat&&wasOpen&&['KeyA','ArrowLeft','KeyD','ArrowRight','KeyJ'].includes(inp.code)){target(run,wall);recover(wall,'choice');}
    if(clock.sim<run.t)clock.sim=run.t;
  }
  // Q17: a submitted HUD/ground frame must cross a browser paint opportunity.
  // Only presentation time is latched; native Run, physics and event rules are untouched.
  function stage16(run){
    const q=run.q11,w=openOf(run),warning=q&&q.q16&&q.q16.warning;
    return w?{key:'window:'+w.id,id:w.id,kind:w.kind,window:true,scale:q.q16.slow?q.q16.slow.scale:1,row:w}:warning?{key:'warning:'+warning.id,id:warning.id,kind:'warning',window:false,scale:1,row:warning}:null;
  }
  function afterRender(run){
    if(!clock||clock.run!==run||!clock.presentation||!clock.presentation.pending||clock.presentation.scheduled)return;
    const c=clock,e=c.presentation;e.scheduled=true;
    // Two real RAF callbacks cross a rendering opportunity after draw submission.
    // No DOM injection, synthetic event, fake timer, or simulation rewind.
    root.requestAnimationFrame(()=>root.requestAnimationFrame(()=>{
      if(clock!==c||c.run!==run||c.presentation!==e)return;
      if(run.phase==='PAUSED'||root.document&&root.document.visibilityState!=='visible'){e.scheduled=false;return;}
      const wall=root.performance.now();e.pending=false;e.firstPresentedWall=wall;
      c.wall=wall;c.sim=run.t;c.until=wall+e.durationMs;
      const ep=c.episodes.at(-1);if(e.window&&ep&&ep.id===e.id){ep.startWall=wall;ep.firstPresentedWall=wall;}
      if(M2.q14UI&&M2.q14UI.presented)M2.q14UI.presented(run,wall);
    }));
  }
  function target16(run,wall){
    if(!clock||clock.run!==run)reset(run,wall,'attach16');
    wall=Math.max(clock.wall,wall);
    if(run.phase==='PAUSED'){clock.wall=wall;clock.sim=run.t;clock.scale=1;return run.t;}
    observe16(run,wall);
    if(clock.presentation&&clock.presentation.pending){clock.wall=wall;clock.sim=run.t;return run.t;}
    const slow=run.q11&&run.q11.q16&&run.q11.q16.slow;
    let scale=slow?slow.scale:1;
    // Q18: 0.5s 渲染层高光慢放（仅改变墙钟映射速率，严禁改动 120 Hz 物理步长）
    if(!slow && clock.highlightSlow){
      if(wall < clock.highlightSlow.until){
        const u = clamp((wall - clock.highlightSlow.start) / Math.max(1, clock.highlightSlow.until - clock.highlightSlow.start), 0, 1);
        scale = u > 0.72 ? clock.highlightSlow.scale + (1 - clock.highlightSlow.scale) * ((u - 0.72) / 0.28) : clock.highlightSlow.scale;
      } else {
        clock.highlightSlow = null;
      }
    }
    clock.sim+=(wall-clock.wall)*scale/1000;clock.wall=wall;clock.scale=scale;
    return Math.max(run.t,clock.sim);
  }
  function triggerHighlightSlow(wall, durationMs, scale){
    if(!clock)return;
    const dur = Number.isFinite(durationMs) ? durationMs : 500;
    const sc = Number.isFinite(scale) ? scale : 0.42;
    clock.highlightSlow = { start: wall, until: wall + dur, scale: sc, durationMs: dur };
  }
  function observe16(run,wall){
    if(!clock||clock.run!==run)reset(run,wall,'observe16');
    const stage=stage16(run),previous=clock.presentation;
    if(stage&&(!previous||previous.key!==stage.key)){
      const row=stage.row,durationMs=(row.closeT-row.openT)/stage.scale*1000;
      clock.presentation={key:stage.key,id:stage.id,kind:stage.kind,window:stage.window,pending:true,scheduled:false,preparedWall:wall,firstPresentedWall:null,durationMs};
      clock.wall=wall;clock.sim=run.t;
    }else if(!stage&&previous){clock.presentation=null;}
    const w=openOf(run),slow=run.q11&&run.q11.q16&&run.q11.q16.slow,id=w&&slow?w.id:null;
    if(id!=null&&clock.window!==id){
      clock.window=id;clock.wall=wall;clock.sim=run.t;clock.scale=slow.scale;clock.recover=null;
      const duration=(w.closeT-w.openT)/slow.scale*1000;clock.until=0;
      clock.episodes.push({id,kind:w.kind,preparedWall:wall,startWall:null,startT:run.t,openT:w.openT,closeT:w.closeT,scale:slow.scale,durationMs:duration,perfectLoMs:(w.perfectLo-w.openT)/slow.scale*1000,perfectHiMs:(w.perfectHi-w.openT)/slow.scale*1000});
      if(clock.episodes.length>60)clock.episodes.shift();
    }else if(id==null&&clock.window!=null){
      const e=clock.episodes.at(-1);if(e&&!e.endWall){e.endWall=wall;e.endT=run.t;e.reason=run.q11&&run.q11.active?'choice':'expired_or_cancelled';}
      clock.window=null;clock.scale=1;clock.until=0;clock.sim=run.t;clock.wall=wall;
    }else{clock.scale=slow?slow.scale:1;if(clock.sim<run.t)clock.sim=run.t;}
  }
  M2.q14Clock=Object.freeze({reset,target,map,discard,observe,inputDone,afterRender,triggerHighlightSlow,snapshot:()=>clock?{wall:clock.wall,sim:clock.sim,scale:clock.recover?clock.recover.from+(1-clock.recover.from)*clamp((clock.wall-clock.recover.start)/100,0,1):clock.scale,until:clock.until,reason:clock.reason,highlightSlow:clock.highlightSlow?Object.assign({},clock.highlightSlow):null,presentation:clock.presentation?Object.assign({},clock.presentation):null,episodes:clock.episodes.map(e=>Object.assign({},e))}:null});
  let env=null,ref=null,cursor=0,seen=new Set(),pulse=null,boost=null,force=[],contact=null,trails=[],notices=[],newEvents=[];
  function prepare(run,snap,now,extra){
    if(isQ15(run,snap))return prepare15(run,snap,now,extra);
    selectionFrame=null;response18=null;drawnCandidateSides=[];primitiveCounts={};
    if(extra&&extra.tone&&extra.tone.q18Nearby)extra.tone.q18Nearby(null);
    if(!run||run.spec.q14!==true||!snap||!snap.cars||!snap.cars[0]){env=null;selectionFrame=null;drawnCandidateSides=[];primitiveCounts={};routeSamples15=[];incomingSamples15=[];return;}
    if(ref!==run){ref=run;cursor=0;seen.clear();pulse=boost=contact=null;force=[];trails=[];notices=[];}
    env={run,snap,now,extra:extra||{}};
    const rows=run.log&&run.log.events||[], p=snap.cars[0];newEvents=[];
    if(cursor>rows.length)cursor=0;
    for(const e of rows.slice(cursor)){
      if(!/^(q14_|q13_counter|overtake|q13_pursuit|pit_service)/.test(e.type))continue;
      if(Number.isFinite(e.t)&&run.t-e.t>1)continue;
      const key=e.type+':'+e.k+':'+(e.id||e.windowId||e.targetId||e.a||'')+':'+(e.phase||'');if(seen.has(key))continue;seen.add(key);newEvents.push(e);
      if(e.type==='q14_choice'){
        pulse={t0:now,until:now+720,targetId:e.targetId,kind:e.grade==='Perfect'?'perfect':'good'};
        if(e.kind!=='defend')boost={t0:now,until:now+(e.grade==='Perfect'?1300:750),targetId:e.targetId};
        notices.push({text:(e.grade||'GOOD').toUpperCase()+' · '+(e.choice==='inner'?'内线':e.choice==='outer'?'外线':'智能选线'),t0:now,until:now+800,kind:'choice'});
      }
      if(e.type==='q13_counter'&&['close','crossover'].includes(e.phase)){pulse={t0:now,until:now+500,targetId:e.targetId,kind:'counter'};notices.push({text:'强力反制！对手交叉线回击',t0:now,until:now+1500,kind:'counter'});}
      if(e.type==='q14_force'&&e.braking===true&&e.near===true&&e.speedAfter<e.speedBefore)force.push({event:e,t0:now,until:now+850});
      if(e.type==='q14_result'&&e.success===true&&e.kind==='defend'){notices.push({text:'精准关门！守住 P'+p.pos,t0:now,until:now+1750,kind:'defend'});}
      if(e.type==='overtake'&&e.a===p.id&&['on_track','other_offroad'].includes(e.kind)&&prepare.prevPos>p.pos){
        const before=prepare.prevPos;notices.push({text:'P'+before+' → P'+p.pos,t0:now,until:now+1600,kind:'pass',event:e});pulse={t0:now,until:now+650,targetId:e.b,kind:'pass'};
      }
    }
    cursor=rows.length;
    prepare.prevPos=p.pos;
    const tiers=p.tiers||{},light=tiers.light||0;if(env.prevLight!=null&&light>env.prevLight)contact={t0:now,until:now+450};
    // Native light collision counts only; Good alone does not invent contact.
    if(prepare.prevRef===run&&light>(prepare.prevLight||0))contact={t0:now,until:now+450};prepare.prevRef=run;prepare.prevLight=light;
    force=force.filter(f=>now<f.until);notices=notices.filter(n=>now<n.until).slice(-5);trails=trails.filter(t=>now<t.until);
    if(boost&&now<boost.until&&(!trails.length||now-trails[trails.length-1].t0>35)){trails.push({x:p.x,y:p.y,th:p.th,t0:now,until:now+850});if(trails.length>36)trails.shift();}
  }
  function cameraEffect(snap){if(env&&isQ15(env.run,snap))return camera15(snap);if(!env||env.snap!==snap||!env.extra.live||env.extra.view&&env.extra.view.effects==='off')return null;const on=pulse&&env.now<pulse.until,hit=contact&&env.now<contact.until;if(!on&&!hit)return null;const reduced=root.matchMedia&&root.matchMedia('(prefers-reduced-motion: reduce)').matches;if(reduced)return null;const p=snap.cars[0],b=snap.cars.find(c=>c.id===(pulse&&pulse.targetId))||p,a=on?env.now-pulse.t0:0,k=on?Math.sin(Math.PI*clamp(a/720,0,1))*.22:0,age=hit?env.now-contact.t0:a,shake=(hit?.002: on&&pulse.kind==='good'?.0015:0)*Math.sin(age*.11)*Math.max(0,1-age/150);return {tx:(p.x+b.x)/2,ty:(p.y+b.y)/2,k,push:1-k*.36,roll:env.extra.view&&env.extra.view.effects!=='off'?shake:0};}
  function ground(T,s,lat,z){const q=T.poseAt((s%T.TOTAL+T.TOTAL)%T.TOTAL);return [q.x-Math.sin(q.th)*lat,q.y+Math.cos(q.th)*lat,z||.075];}
  function primitives(T,snap){
    if(env&&isQ15(env.run,snap))return primitives15(T,snap);
    if(!env||env.snap!==snap||!env.extra.live)return [];
    const out=[],p=snap.cars[0],now=env.now, tri=(a,b,c,col,alpha)=>out.push({pts:[a,b,c],color:col,alpha}), quad=(a,b,c,d,col,alpha)=>{tri(a,b,c,col,alpha);tri(a,c,d,col,alpha);};
    const w=openOf(env.run),cs=M2.q14Clock.snapshot(),slow=cs&&cs.scale<.99;
    if(w&&slow){for(const name of ['inner','outer']){
      const lat=w.q14[name+'Lat'];if(!Number.isFinite(lat))continue;const col=name==='inner'?'#ffd35c':'#52edcb', end=clamp((w.q14.cornerS-p.s+T.TOTAL)%T.TOTAL,15,42),start=p.s+2;
      for(let d=0;d<end;d+=1.4){const s=start+d, half=.33;quad(ground(T,s,lat-half),ground(T,s+1.4,lat-half),ground(T,s+1.4,lat+half),ground(T,s,lat+half),col,.42);}
      for(let d=5;d<end;d+=6){tri(ground(T,start+d+2,lat),ground(T,start+d-.5,lat-.78),ground(T,start+d-.5,lat+.78),col,.95);}
    }}
    for(const t of trails){const f=1-(now-t.t0)/850,c=Math.cos(t.th),s=Math.sin(t.th),pt=(u,v)=>[t.x+c*u-s*v,t.y+s*u+c*v,.09];quad(pt(-1,-.17),pt(.9,-.17),pt(.9,.17),pt(-1,.17),'#9aefa7',f*.65);}
    if(boost&&now<boost.until){const c=Math.cos(p.th),s=Math.sin(p.th),pt=(u,v,z)=>[p.x+c*u-s*v,p.y+s*u+c*v,z],f=1-(now-boost.t0)/(boost.until-boost.t0);tri(pt(-.9,-.22,.27),pt(-.9,.22,.27),pt(-2.2-f*1.4,0,.27),'#70ffd3',.85);}
    for(const f of force){const c=snap.cars.find(c=>c.id===f.event.targetId);if(!c)continue;const age=(now-f.t0)/850,co=Math.cos(c.th),si=Math.sin(c.th);for(let j=0;j<4;j++){const u=-1-age*(1.8+j*.3),v=(j%2?1:-1)*.52,x=c.x+co*u-si*v,y=c.y+si*u+co*v,z=.23+age*.5,r=.15+age*.38;quad([x-r,y-r,z],[x+r,y-r,z],[x+r,y+r,z],[x-r,y+r,z],'#ffffff',(1-age)*.42);}}
    if(contact&&now<contact.until){const t=(now-contact.t0)/450,b=snap.cars.filter(c=>!c.isPlayer).sort((a,b)=>Math.hypot(a.x-p.x,a.y-p.y)-Math.hypot(b.x-p.x,b.y-p.y))[0];if(b&&Math.hypot(b.x-p.x,b.y-p.y)<4){const x=(b.x+p.x)/2,y=(b.y+p.y)/2;for(let j=0;j<5;j++){const a=j*1.26,r=.12+t*.7;tri([x,y,.16],[x+Math.cos(a)*r,y+Math.sin(a)*r,.23],[x+Math.cos(a+.18)*r,y+Math.sin(a+.18)*r,.23],'#ffe395',1-t);}}}
    return out;
  }
  function draw2d(ctx,cam,T,snap){for(const o of primitives(T,snap)){ctx.beginPath();o.pts.forEach((p,i)=>{const q=cam.toScreen(p[0],p[1]),y=q[1]-cam.heightPx(p[2]);if(i)ctx.lineTo(q[0],y);else ctx.moveTo(q[0],y);});ctx.closePath();ctx.fillStyle=o.color;ctx.globalAlpha=o.alpha;ctx.fill();}ctx.globalAlpha=1;}
  function create3d(THREE){const max=36000,g=new THREE.BufferGeometry(),a=new Float32Array(max*3),c=new Float32Array(max*4);g.setAttribute('position',new THREE.BufferAttribute(a,3));g.setAttribute('color',new THREE.BufferAttribute(c,4));const m=new THREE.ShaderMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide,vertexShader:'attribute vec4 color; varying vec4 vc; void main(){vc=color;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',fragmentShader:'varying vec4 vc; void main(){gl_FragColor=vc;}'});const mesh=new THREE.Mesh(g,m);mesh.frustumCulled=false;mesh.renderOrder=4;return {mesh,update(T,snap,on){if(snap&&snap.r7&&snap.r7.r8){if(mesh.visible||g.drawRange.count!==0){g.setDrawRange(0,0);mesh.visible=false;}return 0;}/* Q18 R8: legacy R5/R6 ground route bands never drawn under R8 */const rows=on?primitives(T,snap):[];let n=0;for(const o of rows){const hex=parseInt(o.color.slice(1),16);for(const p of o.pts){if(n>=max)break;a.set(p,n*3);c.set([(hex>>16&255)/255,(hex>>8&255)/255,(hex&255)/255,o.alpha],n*4);n++;}}g.setDrawRange(0,n);g.attributes.position.needsUpdate=true;g.attributes.color.needsUpdate=true;mesh.visible=n>0;return n;}};}
  // Q15 owns presentation only. No synthetic success, no pose/physics mutations.
  const isQ15=(r,s)=>!!(r&&r.spec&&r.spec.q15===true||s&&s.q15);
  const window15=r=>{const w=r&&r.q11&&r.q11.window;return w&&w.q15&&r.t>=w.openT&&r.t<w.closeT?w:null;};
  let shot15=null,storyboard15=[],cameraState15=null,routeSamples15=[],incomingSamples15=[],goldSparks=[],q18State=null,q18Feint=null,q18OutcomeFx=null,q18LastBeat=0,enhancedFeedback=true;
  let selectionFrame=null,r5Frame=null,response18=null,drawnCandidateSides=[],primitiveCounts={};
  function frameSelection(run,snap){return env&&(!run||env.run===run)&&env.snap===snap?selectionFrame:null;}
  function frameR5(run,snap){return env&&(!run||env.run===run)&&env.snap===snap?r5Frame:null;}
  function observeResponse18(run,snap,now,selection){
    const a=run.q11&&run.q11.active,p=snap.cars[0];
    if(!a||!a.q15){response18=null;return null;}
    const fact=selection&&selection.nearby&&selection.nearby.cars.find(c=>c.id===a.targetId);
    const gap=fact&&Number.isFinite(fact.gapM)?fact.gapM:null;
    const lat=Number.isFinite(p.lat)?p.lat:null;
    if(!response18||response18.id!==a.id){response18={id:a.id,targetId:a.targetId,tick:snap.k,lat,gap,first:null};return response18;}
    // Same-tick repaint, held key and wall time cannot manufacture progress.
    if(!response18.first&&snap.k>response18.tick){
      const lateral=lat!=null&&response18.lat!=null?lat-response18.lat:0;
      const relative=gap!=null&&response18.gap!=null?gap-response18.gap:0;
      if(Math.abs(lateral)>=.16||Math.abs(relative)>=.45){
        response18.first={tick:snap.k,simT:run.t,wallMs:now,lateralM:lateral,relativeGapM:relative,source:Math.abs(lateral)>=.16?'native_lateral_change':'shared_relative_gap_change',until:now+420};
      }
    }
    return response18;
  }
  function key15(e){return [e.type,e.k,e.t,e.windowId,e.targetId,e.kind,e.phase].join(':');}
  function prepare15(run,snap,now,extra){
    if(!snap||!snap.cars||!snap.cars[0]){env=null;selectionFrame=null;r5Frame=null;drawnCandidateSides=[];primitiveCounts={};routeSamples15=[];incomingSamples15=[];return;}
    if(ref!==run){ref=run;cursor=0;seen.clear();pulse=boost=contact=null;force=[];trails=[];notices=[];shot15=null;storyboard15=[];cameraState15=null;goldSparks=[];q18State=null;q18Feint=null;q18OutcomeFx=null;q18LastBeat=0;response18=null;r5Frame=null;}
    env={run,snap,now,extra:extra||{}};newEvents=[];
    routeSamples15=[];incomingSamples15=[];drawnCandidateSides=[];primitiveCounts={};
    selectionFrame=env.extra.selection||M2.Q18R4&&M2.Q18R4.selection(run)||null;
    r5Frame=(run&&run.spec&&(run.spec.q18_r5==='A'||run.spec.q18_r5==='B')&&M2.Q18R5&&M2.Q18R5.snapshot)?M2.Q18R5.snapshot(run):null;
    if(env.extra.tone&&env.extra.tone.q18Nearby)env.extra.tone.q18Nearby(selectionFrame&&selectionFrame.nearby,snap.cars);
    const response=selectionFrame?observeResponse18(run,snap,now,selectionFrame):null;
    if(!env.extra.live)return;
    const rows=run.log&&run.log.events||[],p=snap.cars[0],tone=env.extra.tone;if(cursor>rows.length)cursor=0;
    for(const e of rows.slice(cursor)){
      if(!/^(q18_|q17_|q16_|q15_|q14_choice$|q14_result$|pit_age_warning$)/.test(e.type)||Number.isFinite(e.t)&&run.t-e.t>1.2)continue;
      const key=key15(e);if(seen.has(key))continue;seen.add(key);newEvents.push(e);
      if(e.type==='q18_zone_warn'){if(tone&&tone.q18Zone)tone.q18Zone('warn');}
      else if(e.type==='q18_zone_enter'){if(tone&&tone.q18Zone)tone.q18Zone('enter');}
      else if(e.type==='q18_zone_exit'){if(tone&&tone.q18Zone)tone.q18Zone('exit');}
      else if(e.type==='pit_age_warning'){if(tone&&tone.q18PitWarn)tone.q18PitWarn('pitwarn:'+e.lap);}
      else if(e.type==='q15_highlight'&&['attack','counter','defend'].includes(e.kind)&&e.route&&e.targetId!=null&&e.windowId!=null&&Number.isFinite(e.fromPos)&&Number.isFinite(e.toPos)){
        if(selectionFrame){newEvents.pop();continue;}
        shot15={event:Object.assign({},e),key,t0:now,enterMs:240,holdMs:820,exitMs:340,until:now+1400};
        const row={key,windowId:e.windowId,kind:e.kind,route:e.route,targetId:e.targetId,fromPos:e.fromPos,toPos:e.toPos,startWall:now,endWall:now+1400,enterMs:240,holdMs:820,exitMs:340,shots:['常规双车','压低深入侧追',e.kind==='defend'?'尾随后车·红灯白烟火花':'并排换位·能量尾焰','平滑退出'],source:'q15_highlight'};
        storyboard15.push(row);if(storyboard15.length>40)storyboard15.shift();
        const rank=e.kind==='defend'?'守住 P'+e.toPos:'P'+e.fromPos+' → P'+e.toPos;
        notices.push({text:({attack:'超车成功！',counter:'反击成功！',defend:'守位成功！'})[e.kind]+' / '+rank,kind:e.kind,cinematic:true,event:Object.assign({},e),t0:now,until:now+2200});
      }else if(e.type==='q17_engage'||e.type==='q14_choice'){
        const chName=e.choice==='inner'?'切入内线！':e.choice==='outer'?'切入外线！':'保持中线！';
        if(!selectionFrame)notices.push({text:chName,kind:'commit',t0:now,until:now+1400});
        if(!selectionFrame&&e.type==='q17_engage'&&tone&&tone.q18Beat)tone.q18Beat(3,{choice:e.choice});
      }else if(e.type==='q14_result'){
        if(selectionFrame){q18OutcomeFx=null;goldSparks=[];}
        const ok=e.success===true;
        const defType=e.kind==='defend'?(e.defendOutcome||(ok?'held':'overtaken')):null;
        const realHigh=ok&&(e.kind!=='defend'||defType==='held')&&(!selectionFrame||!e.contact&&!e.q15Blocked&&!(e.q15&&e.q15.blocked)&&!(e.q18Track&&e.q18Track.deviated));
        const neutralDef=e.kind==='defend'&&(defType==='threat_cleared'||defType==='alongside');
        const noticeText=ok?(e.kind==='defend'?'守住位置！':'超车成功！'):neutralDef?(defType==='threat_cleared'?'威胁解除':'仍在并排'):(e.kind==='defend'?'被反超':'未能通过');
        notices.push({text:noticeText,kind:realHigh?'win':ok||neutralDef?'regular':'fail',cinematic:realHigh&&enhancedFeedback&&!selectionFrame,t0:now,until:now+(realHigh?2400:1600)});
        if(!neutralDef&&(!ok||realHigh)){
          q18OutcomeFx={success:realHigh,kind:e.kind,t0:now,until:now+(realHigh?2400:1500),shakeUntil:now+(realHigh?260:180),blurUntil:0,reason:e.causeText||e.reason||''};
          if(tone&&tone.q18Beat&&(!selectionFrame||enhancedFeedback))tone.q18Beat(5,{success:realHigh,clean:realHigh,kind:e.kind});
        }
        // Q18-R2: Strictly obey presentation ban — NO forced highlight slow-mo after duel! Particles only for verified wins when enhancedFeedback is ON.
        if(realHigh&&enhancedFeedback){
          for(let i=0;i<28;i++){
            const ang=(i/28)*Math.PI*2+(i%3)*0.17, spd=2.2+(i%5)*0.9;
            goldSparks.push({x:p.x,y:p.y,z:0.35+(i%4)*0.14,vx:Math.cos(ang)*spd,vy:Math.sin(ang)*spd,vz:1.1+(i%3)*0.45,t0:now,until:now+950+(i%4)*140,size:0.13+(i%3)*0.05,col:i%3===0?'#fff7cc':'#ffd24c'});
          }
        }
      }else if(e.type==='q15_retry')notices.push({text:'路线被封 / 寻找下一次窗口',kind:'regular',t0:now,until:now+1000});
    }
    cursor=rows.length;notices=notices.filter(n=>now<n.until).slice(-5);
    if(shot15&&now>=shot15.until)shot15=null;
    const boostActive=!!(p.en&&(p.en.boostOn||p.en.otNow||(p.en.cr&&p.en.cr.on))||p.otOn>0);
    if((boostActive||(shot15&&shot15.event.kind!=='defend'))&&(!trails.length||now-trails[trails.length-1].t0>36)){
      trails.push({x:p.x,y:p.y,th:p.th,boost:boostActive,t0:now,until:now+520});
    }
    trails=trails.filter(t=>now<t.until).slice(-36);
    goldSparks=goldSparks.filter(s=>now<s.until);

    // Q18 统一低中高三档爽感 × 戏剧化 5 节拍状态机（纯渲染层读取）
    const q11=run.q11||{}, w=window15(run), act=q11.active, z=q11.q18Zone||{};
    const targetCar=act?snap.cars.find(c=>c.id===act.targetId):(w?snap.cars.find(c=>c.id===w.targetId):(snap.gapAhead?snap.cars.find(c=>c.id===snap.gapAhead.id):null));
    const targetFact=selectionFrame&&selectionFrame.nearby&&selectionFrame.nearby.cars.find(c=>targetCar&&c.id===targetCar.id);
    const lonGap=selectionFrame?(targetFact?Math.abs(targetFact.gapM):99):targetCar&&Number.isFinite(p.dist)&&Number.isFinite(targetCar.dist)?Math.abs(targetCar.dist-p.dist):99;
    let beat=0,tier='none',label='',sub='',shakePx=0,blurPx=0,borderCol=null;
    if(q18OutcomeFx&&now<q18OutcomeFx.until){
      beat=5;tier='high';
      if(q18OutcomeFx.success){
        label=q18OutcomeFx.kind==='defend'?'守位成功！':'超车成功！';
        sub='累计成功 '+(q11.overtakeWins||0)+' 次';
        shakePx=now<q18OutcomeFx.shakeUntil?4.2*(1-(now-q18OutcomeFx.t0)/320):0;
        borderCol='#ffd24c';
      }else{
        label=q18OutcomeFx.reason&&q18OutcomeFx.reason.includes('碰撞')?'被顶出！':'未能通过！';
        sub=q18OutcomeFx.reason||'保持节奏再寻机会';
        shakePx=now<q18OutcomeFx.shakeUntil?2.5:0;
        blurPx=now<q18OutcomeFx.blurUntil?2.2:0;
        borderCol='#ff4d4f';
      }
    }else if(act&&act.q15){
      const bodyLen=M2.CAR_BODY&&M2.CAR_BODY.length?M2.CAR_BODY.length:1.85;
      const sideBySide=selectionFrame?!!(targetFact&&targetFact.alongside):lonGap<bodyLen*0.95;
      if(sideBySide){
        beat=4;tier='mid';label='并排推进';sub='车距 '+lonGap.toFixed(1)+'m · 保持线路';shakePx=1.2;borderCol='#ffb84d';
      }else{
        beat=3;tier='mid';
        label=act.choice==='inner'?'执行内线':act.choice==='outer'?'执行外线':'执行中路';
        sub=act.q18Avoid&&run.t<act.q18Avoid.untilT?act.q18Avoid.text:'车体沿路线响应中';
        shakePx=1.0;borderCol=act.choice==='inner'?'#ff4d4f':act.choice==='outer'?'#38b6ff':'#f8fafc';
      }
      if(selectionFrame){
        beat=response&&response.first?(sideBySide?4:3):0;
        tier=beat?'mid':'low';label='';sub='';shakePx=0;borderCol=null;
      }
    }else if(w&&w.kind!=='defend'){
      // Q18-R3: No fake feint animation; window open stays calm low-tier read.
      beat=0;tier='low';label='';sub='';shakePx=0;borderCol='#38b6ff';
    }else if((z.state==='inside'||z.state==='in')||(p.draft>0.12&&snap.gapAhead&&snap.gapAhead.dist<26)){
      beat=1;tier='low';
      if(p.draft>0.12&&snap.gapAhead&&snap.gapAhead.dist<26){label='尾流锁定';sub='距前车 '+snap.gapAhead.dist.toFixed(1)+'m · 吸尾流提速';}
      else{label='进入超车区间';sub=(z.zone?z.zone.name:'超车区')+' · 可用路线 '+(z.availCount??z.availRoutes??0)+' 条';}
      shakePx=0.3;borderCol=z.zone?z.zone.color:'#38b6ff';
    }
    if(boostActive&&shakePx<1.3)shakePx=1.3;
    if(selectionFrame){
      shakePx=0;blurPx=0;label='';sub='';borderCol=null;
      if(response&&response.first&&!response.first.cued){response.first.cued=true;if(enhancedFeedback&&tone&&tone.q18Beat)tone.q18Beat(3,{progress:true,source:response.first.source});}
    }else if(beat!==q18LastBeat&&beat>0&&beat!==2&&beat!==3&&beat!==5&&tone&&tone.q18Beat){tone.q18Beat(beat);}
    q18LastBeat=beat;
    if(!enhancedFeedback){shakePx=0;blurPx=0;goldSparks.length=0;}
    const feintActive=false;
    const feintYaw=0;
    q18State={beat,tier,label,sub,shakePx,blurPx,borderCol,lonGap:Number.isFinite(lonGap)&&lonGap<90?+lonGap.toFixed(1):null,boostActive,feintActive,feintYaw,goldSparks:goldSparks.length,enhancedFeedback,highlightSlow:false,firstResponse:response&&response.first?Object.assign({},response.first):null};
  }
  function camera15(snap){
    cameraState15={active:false,source:null,phase:'regular',autoDirectorSuppressed:true};
    if(!env||env.snap!==snap||!env.extra.live)return null;
    // Shared nearby facts inform cues, never force a shot or hide a blind spot by turning the camera.
    if(selectionFrame)return null;
    if(!enhancedFeedback)return null;
    const p=snap.cars[0],w=window15(env.run),h=shot15&&env.now<shot15.until?shot15:null;
    const reduced=root.matchMedia&&root.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const act=env.run.q11&&env.run.q11.active;
    const e=h&&h.event,o=snap.cars.find(c=>c.id===(e?e.targetId:act?act.targetId:w&&w.targetId));
    if(env.extra.view&&env.extra.view.effects==='off')return null;
    if(reduced)return null;
    // 节拍 5 高光成功：平稳拉远展示甩开距离，绝不晕镜
    if(h&&o){
      const sep=Math.hypot(p.x-o.x,p.y-o.y),lat=-(o.x-p.x)*Math.sin(p.th)+(o.y-p.y)*Math.cos(p.th),side=lat>=0?-1:1;
      const age=env.now-h.t0,u=clamp(age/h.enterMs,0,1),ease=u*u*(3-2*u),out=clamp((age-h.enterMs-h.holdMs)/h.exitMs,0,1),k=ease*(1-out*out*(3-2*out));
      const pullOut=clamp(age/1100,0,1);
      const defend=e.kind==='defend',mix=defend?.60:.42,dist=Math.max(7.2,sep*.85+3.5+pullOut*3.2),pitch=Math.asin(clamp(1.65/dist,.10,.26));
      const effect={q15:true,cinematic:true,source:'q15_highlight',key:h.key,k,tx:p.x+(o.x-p.x)*mix,ty:p.y+(o.y-p.y)*mix,yaw:p.th+side*.58*(1-pullOut*.35),pitch,dist,fov:65+pullOut*3,push:1+pullOut*0.08,roll:0,subjectId:defend?o.id:p.id};
      const safe=chooseRoadCamera15(effect,env.run.T,p.th,h);Object.assign(effect,safe);
      cameraState15=Object.assign({active:true,phase:age<240?'enter':age<1060?'hold':'exit',ageMs:age,progress:clamp(age/1400,0,1),captureId:h.key,enterMs:240,totalMs:1400,windowId:e.windowId,kind:e.kind,targetId:o.id,fromPos:e.fromPos,toPos:e.toPos,autoDirectorSuppressed:true},effect);return effect;
    }
    // Q18 节拍 3/4 平稳低追与侧追（不晕镜，温和混合权重）
    if(q18State&&o&&(q18State.beat===3||q18State.beat===4)){
      const sep=Math.hypot(p.x-o.x,p.y-o.y),lat=-(o.x-p.x)*Math.sin(p.th)+(o.y-p.y)*Math.cos(p.th),side=lat>=0?-1:1;
      const sideMode=q18State.beat===4;
      const k=sideMode?0.36:0.24,yawOff=sideMode?side*0.36:side*0.16;
      const dist=sideMode?Math.max(7.5,sep*1.1+4.8):Math.max(8.5,sep*0.9+5.6);
      const effect={q15:true,cinematic:false,source:sideMode?'q18_beat4_side':'q18_beat3_low',k,tx:p.x+(o.x-p.x)*0.35,ty:p.y+(o.y-p.y)*0.35,yaw:p.th+yawOff,pitch:sideMode?0.24:0.27,dist,fov:64,push:0.95,roll:0,subjectId:p.id};
      cameraState15=Object.assign({active:true,phase:sideMode?'beat4_side':'beat3_low',autoDirectorSuppressed:true},effect);
      return effect;
    }
    // Q18 节拍 1/2 尾流微拉近 & 0.3s 佯攻轻摆 & 电推推背
    if(q18State&&(q18State.beat===1||q18State.beat===2||q18State.boostActive)){
      const push=q18State.boostActive?0.93:q18State.beat===1?0.96:0.97;
      const yawOff=q18State.feintActive?q18State.feintYaw*0.45:0;
      return {tx:p.x,ty:p.y,k:0.14,push,roll:yawOff*0.04};
    }
    // Defense preview stays an ordinary elevated dual-car framing, never a movie.
    if(w&&w.kind==='defend'&&o&&env.run.spec.q16!==true){
      const sep=Math.hypot(p.x-o.x,p.y-o.y),lat=-(o.x-p.x)*Math.sin(p.th)+(o.y-p.y)*Math.cos(p.th),side=lat>=0?-1:1;
      const cs=M2.q14Clock.snapshot(),age=cs&&cs.episodes.length?env.now-cs.episodes[cs.episodes.length-1].startWall:500,u=clamp(age/450,0,1),k=u*u*(3-2*u);
      const effect={q15:true,cinematic:false,source:'defense_window',k,tx:(p.x+o.x)/2,ty:(p.y+o.y)/2,yaw:p.th+side*.30,pitch:.52,dist:Math.max(18,sep*2+7),fov:64,push:1,roll:0,subjectId:o.id};cameraState15=Object.assign({active:true,phase:'defense_preview',autoDirectorSuppressed:true},effect);return effect;
    }
    return null;
  }
  function chooseRoadCamera15(effect,T,heading,h){
    if(!T||!T.nearest||!M2.cam3d)return {};
    let best=null;const angles=[.82,-.82,.58,-.58,.36,-.36,0];
    for(const d of [effect.dist,effect.dist*.85])for(const angle of angles){
      const pitch=Math.asin(Math.min(.25,1.35/d)),yaw=heading+angle,P=M2.cam3d.makePose('chase',effect.tx,effect.ty,yaw,pitch,d,effect.fov);
      const n=T.nearest(P.px,P.py);if(n.dist>T.HW-.40)continue;
      let visible=true;for(let i=1;i<5;i++){const u=i/5;if(T.nearest(P.px+(P.tx-P.px)*u,P.py+(P.ty-P.py)*u).dist>T.HW+.05){visible=false;break;}}if(!visible)continue;
      const continuity=h.lastSafeYaw==null?0:Math.abs(M2.cam3d.wrapPi(yaw-h.lastSafeYaw)),score=Math.abs(angle)*2-Math.abs(d-effect.dist)*.08-continuity*1.5;
      if(!best||score>best.score)best={score,yaw,pitch,dist:d,roadLat:n.lat,safety:'in_road_sightline'};
    }
    if(best){h.lastSafeYaw=best.yaw;return best;}return {safety:'project_to_road'};
  }
  function constrainCamera15(P,T,effect){
    if(!effect||!effect.cinematic||!T||!T.nearest||P.pz>=4.5)return P;
    const n=T.nearest(P.px,P.py),limit=Math.max(.5,T.HW-.40),lat=clamp(n.lat,-limit,limit),q=T.poseAt(n.s),x=q.x-Math.sin(q.th)*lat,y=q.y+Math.cos(q.th)*lat;
    if(n.dist<=limit){if(cameraState15)cameraState15.roadSafety={withinRoad:true,lat:n.lat,margin:T.HW-n.dist,corrected:false};return P;}
    const u=clamp((4.5-P.pz)/1.6,0,1),k=u*u*(3-2*u),px=P.px+(x-P.px)*k,py=P.py+(y-P.py)*k,dx=P.tx-px,dy=P.ty-py,horizontal=Math.hypot(dx,dy);
    const Q=M2.cam3d.makePose(P.mode,P.tx,P.ty,Math.atan2(dy,dx),Math.atan2(P.pz,horizontal),Math.hypot(horizontal,P.pz),P.fov_v_deg);Q.roll=P.roll;Q.jit=P.jit;Q.shake=P.shake;
    if(cameraState15)cameraState15.roadSafety={withinRoad:T.nearest(Q.px,Q.py).dist<=T.HW,lat:T.nearest(Q.px,Q.py).lat,margin:T.HW-T.nearest(Q.px,Q.py).dist,corrected:true};return Q;
  }
  function primitives15(T,snap){
    if(!env||env.snap!==snap||!env.extra.live)return [];
    let primitiveType='effect';drawnCandidateSides=[];primitiveCounts={};
    const out=[],now=env.now,p=snap.cars[0],w=window15(env.run),tri=(a,b,c,color,alpha)=>{out.push({pts:[a,b,c],color,alpha,type:primitiveType});primitiveCounts[primitiveType]=(primitiveCounts[primitiveType]||0)+1;},quad=(a,b,c,d,col,alpha)=>{tri(a,b,c,col,alpha);tri(a,c,d,col,alpha);};routeSamples15=[];incomingSamples15=[];
    // Native committed plan stays visible until resolution: D does not erase the S.
    const isR5B=!!(env.run&&env.run.spec&&env.run.spec.q18_r5==='B'&&r5Frame);
    const active=env.run.q11&&env.run.q11.active,plan=active&&active.q15?active:selectionFrame&&selectionFrame.mode!=='window'?null:w;
    if(isR5B&&!active&&r5Frame.situation.canActNow&&r5Frame.candidates&&r5Frame.candidates.options.length&&M2.q15Duel&&typeof M2.q15Duel.routeLat==='function'){
      const start=r5Frame.candidates.planStartS,len=r5Frame.candidates.planLengthM;
      if(Number.isFinite(start)&&Number.isFinite(len)&&len>0){
        primitiveType='candidate';
        for(const opt of r5Frame.candidates.options){
          if(!opt.selectable||!opt.knots||opt.knots.length<2)continue;
          const dir=opt.trackSide;
          const cons=r5Frame.candidates.planConstraints||{minLat:-T.HW+0.5,maxLat:T.HW-0.5};
          const fakePlan={q15:{constraints:cons,routes:{[dir]:{knots:opt.knots}}}};
          // Distinct BOTH in hue AND in geometry: Left (A/←) = cyan-teal solid outer edge + left-angled chevrons;
          // Right (D/→) = warm amber double-dashed rail + right-angled chevrons.
          const color=dir==='left'?'#38e8c6':'#ff9f43';
          const narrow=opt.risk==='high'||opt.risk==='medium';
          const N=Math.max(28,Math.min(120,Math.ceil(len/0.75)));
          const point=u=>({s:start+u*len,lat:M2.q15Duel.routeLat(fakePlan,dir,u)});
          if(!drawnCandidateSides.includes(dir))drawnCandidateSides.push(dir);
          for(let i=0;i<N;i++){
            const a=point(i/N),b=point((i+1)/N);
            if(!Number.isFinite(a.lat)||!Number.isFinite(b.lat))continue;
            const ahead=(start+((i+.5)/N)*len-p.s+T.TOTAL*1.5)%T.TOTAL-T.TOTAL*.5;
            if(ahead<0.8||ahead>34)continue;
            routeSamples15.push({side:dir,underlyingSide:opt.underlyingSide,u:i/N,s:a.s,lat:a.lat,committed:false,narrow,color,source:'q18_r5_authorized_corridor'});
            const half=narrow?0.24:0.30, alpha=0.66;
            if(dir==='right'&&i%3===2)continue;
            if(dir==='left'&&i%5===4)continue;
            quad(ground(T,a.s,a.lat-half,.095),ground(T,b.s,b.lat-half,.095),ground(T,b.s,b.lat+half,.095),ground(T,a.s,a.lat+half,.095),color,alpha*0.36);
            const edgeSign=dir==='left'?1:-1;
            quad(ground(T,a.s,a.lat+edgeSign*half-0.04,.115),ground(T,b.s,b.lat+edgeSign*half-0.04,.115),ground(T,b.s,b.lat+edgeSign*half+0.04,.115),ground(T,a.s,a.lat+edgeSign*half+0.04,.115),color,0.94);
            if(dir==='right')quad(ground(T,a.s,a.lat-0.03,.115),ground(T,b.s,b.lat-0.03,.115),ground(T,b.s,b.lat+0.03,.115),ground(T,a.s,a.lat+0.03,.115),'#fff3d6',0.70);
            else quad(ground(T,a.s,a.lat-0.03,.115),ground(T,b.s,b.lat-0.03,.115),ground(T,b.s,b.lat+0.03,.115),ground(T,a.s,a.lat+0.03,.115),'#e6fffa',0.72);
            if(i%8===2){
              const m=point((i+.4)/N),n=point(Math.min(1,(i+2.1)/N));
              const tipLat=n.lat+(dir==='left'?0.18:-0.18);
              tri(ground(T,n.s,tipLat,.145),ground(T,m.s,m.lat-0.56,.145),ground(T,m.s,m.lat+0.56,.145),color,0.92);
            }
          }
        }
      }
    }else if(isR5B&&!active&&r5Frame.situation.mode==='defend_warning'&&r5Frame.situation.target){
      // Calm rear-approach ground wedge anchored directly to actual rival car position (no invented turn prediction).
      const rival=snap.cars.find(c=>c.id===r5Frame.situation.targetId);
      if(rival&&Number.isFinite(rival.s)&&Number.isFinite(rival.lat)){
        primitiveType='threat_cue';
        for(let j=0;j<3;j++){
          const s0=rival.s+1.8+j*2.0;
          tri(ground(T,s0+1.3,rival.lat,.12),ground(T,s0,rival.lat-0.55,.12),ground(T,s0,rival.lat+0.55,.12),'#ff6b57',0.68-j*0.14);
        }
      }
    }
    if((!isR5B||active)&&plan&&M2.q15Duel&&typeof M2.q15Duel.routeLat==='function'){
      const P=plan.q15,start=Number.isFinite(P.startS)?P.startS:P.anchor&&P.anchor.s,len=P.lengthM,committed=plan===active,approach=!!(committed&&plan.q17&&plan.q17.phase==='approach');
      const progress=committed?clamp(P.progress||0,0,1):0;
      const trackDev=!!(committed&&plan.q18Track&&plan.q18Track.deviated);
      const redFlashOn=trackDev&&(Math.floor(now/120)%2===0);
      const sidesToDraw=committed?[plan.choice]:selectionFrame?selectionFrame.choices:['inner','middle','outer'];
      if(Number.isFinite(start)&&Number.isFinite(len)&&len>0)for(const side of sidesToDraw){
        const route=P.routes&&P.routes[side];if(!route)continue;
        if(!committed&&selectionFrame&&(!selectionFrame.routes[side]||selectionFrame.routes[side].selectable!==true))continue;
        primitiveType=committed?'execution':'candidate';
        const declared=plan.routes&&plan.routes[side]||route,nativeRisk=declared.risk||P.risk&&P.risk[side]||plan.q17&&plan.q17.risk||{},risk=typeof nativeRisk==='string'?{level:nativeRisk}:nativeRisk;
        const blocked=route.previewStatus==='blocked'||declared.safe===false||committed&&(P.blocked||plan.q15Blocked),narrow=!blocked&&(['narrow','high','medium'].includes(risk.level)||risk.narrow===true||route.narrow===true);
        // Q18-R3: Never paint an occupied/invalid route as a suggested corridor during preview.
        if(!committed&&(route.present===false||declared.present===false||blocked))continue;
        const hasPreview=!!(route.previewKnots&&typeof M2.q15Duel.previewRouteLat==='function'),released=route.switchCommitted===true||route.previewStatus==='released',releaseU=Number.isFinite(route.conditionalFromU)?route.conditionalFromU:.32;
        // Q18 规范配色：内线红(#ff4d4f)、外线蓝(#38b6ff)、中线白(#f8fafc)、不可行灰(#8c96a0)；执行偏离 > 0.5 车宽红闪(#ff1f1f)
        const baseColor=side==='inner'?'#ff4d4f':side==='outer'?'#38b6ff':'#f8fafc';
        const color=redFlashOn?'#ff1f1f':blocked?'#8c96a0':narrow?'#ff9c38':baseColor;
        const N=Math.max(32,Math.min(180,Math.ceil(len/.65))),point=u=>{const conditional=side==='outer'&&!released&&u>=releaseU,planned=hasPreview&&conditional,lat=planned?M2.q15Duel.previewRouteLat(plan,side,u):M2.q15Duel.routeLat(plan,side,u);return {s:start+u*len,lat,conditional,planned};};
        for(let i=0;i<N;i++){
          const a=point(i/N),b=point((i+1)/N);if(!Number.isFinite(a.lat)||!Number.isFinite(b.lat))continue;
          if(committed&&selectionFrame){
            // A short neutral execution trace is no longer a selectable coloured corridor.
            const ahead=(start+((i+.5)/N)*len-p.s+T.TOTAL*1.5)%T.TOTAL-T.TOTAL*.5;
            if(ahead<1||ahead>12||blocked)continue;
            quad(ground(T,a.s,a.lat-.055,.11),ground(T,b.s,b.lat-.055,.11),ground(T,b.s,b.lat+.055,.11),ground(T,a.s,a.lat+.055,.11),'#d5dedf',.40);
            routeSamples15.push({side,u:i/N,s:a.s,lat:a.lat,committed:true,source:'selected_execution_trace',color:'#d5dedf',progress});
            continue;
          }
          const passed=committed&&(i+1)/N<progress,alpha=blocked?.36:passed?.20:approach?.55:committed?.88:.68,half=committed?.36:.28;
          routeSamples15.push({side,u:i/N,s:a.s,lat:a.lat,conditional:a.conditional,planned:a.planned,releaseRequired:a.conditional,previewStatus:route.previewStatus,switchCommitted:!!route.switchCommitted,committed,approach,passed,blocked,narrow,deviated:trackDev,color,source:'native_q15_plan',progress});
          // Q18 半透明虚线质感：预览阶段用清晰虚线节段；提交执行后高亮连续带 + 引导箭头
          if(!committed && (i%4===3))continue;
          if(!committed&&!drawnCandidateSides.includes(side))drawnCandidateSides.push(side);
          // A broad ground glow plus high-contrast rails remain readable in low 3D views.
          quad(ground(T,a.s,a.lat-half-.14,.085),ground(T,b.s,b.lat-half-.14,.085),ground(T,b.s,b.lat+half+.14,.085),ground(T,a.s,a.lat+half+.14,.085),color,alpha*.20);
          if(a.conditional&&i%4>=2)continue;
          quad(ground(T,a.s,a.lat-half,.11),ground(T,b.s,b.lat-half,.11),ground(T,b.s,b.lat+half,.11),ground(T,a.s,a.lat+half,.11),color,alpha*.58);
          for(const edge of [-1,1])quad(ground(T,a.s,a.lat+edge*half-.032,.12),ground(T,b.s,b.lat+edge*half-.032,.12),ground(T,b.s,b.lat+edge*half+.032,.12),ground(T,a.s,a.lat+edge*half+.032,.12),color,alpha*.95);
          if(!blocked)quad(ground(T,a.s,a.lat-.04,.13),ground(T,b.s,b.lat-.04,.13),ground(T,b.s,b.lat+.04,.13),ground(T,a.s,a.lat+.04,.13),'#ffffff',alpha*.78);
          if(i%9===0&&!passed&&!blocked){const m=point((i+.5)/N),n=point(Math.min(1,(i+2.4)/N));tri(ground(T,n.s,n.lat,.16),ground(T,m.s,m.lat-.70,.16),ground(T,m.s,m.lat+.70,.16),color,.95);}
          if(blocked&&i%14===4&&!passed){const z=.19,a1=ground(T,a.s-.55,a.lat-.65,z),b1=ground(T,a.s+.55,a.lat+.65,z),c1=ground(T,a.s+.65,a.lat+.5,z),d1=ground(T,a.s-.45,a.lat-.8,z);quad(a1,b1,c1,d1,'#fff3e1',.92);quad(ground(T,a.s-.55,a.lat+.65,z),ground(T,a.s+.55,a.lat-.65,z),ground(T,a.s+.65,a.lat-.5,z),ground(T,a.s-.45,a.lat+.8,z),'#fff3e1',.92);}
        }
      }
    }
    // Rear threat is anchored to the real rival, not to the player's forward plan.
    // Reuse the simulation's spline routine with the native opponentRoute knots;
    // reanchor only the presentation's first knot to the actual current lateral position.
    if(!selectionFrame&&w&&w.kind==='defend'&&M2.q15Duel){
      const rival=snap.cars.find(c=>c.id===w.targetId),P=w.q15,route=P.opponentRoute;
      if(rival&&route&&route.knots&&route.knots.length>1&&Number.isFinite(rival.s)){
        const lateral=Number.isFinite(rival.lat)?rival.lat:P.opponentAnchor&&P.opponentAnchor.lat;
        if(Number.isFinite(lateral)){
          const R={q15:Object.assign({},P,{routes:{incoming:{knots:route.knots.map((k,i)=>i===0?[0,lateral]:k.slice())}}})};
          const signed=Number.isFinite(p.dist)&&Number.isFinite(rival.dist)?p.dist-rival.dist:(p.s-rival.s+T.TOTAL)%T.TOTAL,gap=Math.max(0,signed),length=Math.max(6,Math.min(24,gap+6)),full=route.lengthM||P.lengthM,N=Math.ceil(length/1.1);
          const point=d=>{const u=clamp(d/full,0,1),lat=M2.q15Duel.routeLat(R,'incoming',u);return {s:rival.s+d,lat,u};};
          for(let i=0;i<N;i++){const a=point(i*length/N),b=point((i+1)*length/N),color='#ff6651';if(!Number.isFinite(a.lat)||!Number.isFinite(b.lat))continue;
            quad(ground(T,a.s,a.lat-.20,.085),ground(T,b.s,b.lat-.20,.085),ground(T,b.s,b.lat+.20,.085),ground(T,a.s,a.lat+.20,.085),color,.34);
            if(i%3===1){const m=point((i+.5)*length/N),n=point(Math.min(length,(i+1.4)*length/N));tri(ground(T,n.s,n.lat,.10),ground(T,m.s,m.lat-.52,.10),ground(T,m.s,m.lat+.52,.10),color,.78);}
            incomingSamples15.push({source:'actual_rival_native_spline',targetId:rival.id,s:a.s,lat:a.lat,u:a.u,sourcePosition:{x:rival.x,y:rival.y,s:rival.s,lat:lateral},behindPlayer:a.s<p.s});
          }
        }
      }
    }
    // Q18 [E] 电推蓝金双层尾焰（独立于 highlight，只要真实电推开启即渲染）
    const boostOn=!!(q18State&&q18State.boostActive)&&!(env.extra.view&&env.extra.view.effects==='off');
    if(boostOn){
      primitiveType='boost';
      const co=Math.cos(p.th),si=Math.sin(p.th),pt=(u,v,z)=>[p.x+co*u-si*v,p.y+si*u+co*v,z];
      const flicker=0.85+0.25*Math.sin(now*0.045);
      primitiveType='history';
      for(const t of trails){if(!t.boost)continue;const rear=(t.x-p.x)*co+(t.y-p.y)*si;if(selectionFrame&&(rear>-.9||rear<-5.5))continue;const a=clamp((t.until-now)/520,0,1),tc=Math.cos(t.th),ts=Math.sin(t.th),tp=(u,v,z)=>[t.x+tc*u-ts*v,t.y+ts*u+tc*v,z];quad(tp(-0.9,-0.20,0.12),tp(0.5,-0.20,0.12),tp(0.5,0.20,0.12),tp(-0.9,0.20,0.12),selectionFrame?'#9aadb4':'#38b6ff',a*(selectionFrame?.12:.48));}
      primitiveType='boost';
      for(const side of [-1,1]){
        tri(pt(-0.75,side*0.16-0.14,0.25),pt(-0.75,side*0.16+0.14,0.25),pt(-3.6*flicker,side*0.16,0.25),'#38b6ff',0.90);
        tri(pt(-0.75,side*0.16-0.07,0.27),pt(-0.75,side*0.16+0.07,0.27),pt(-2.5*flicker,side*0.16,0.27),'#ffd24c',0.96);
      }
    }
    // Q18 节拍 2 佯攻 0.3s 车头轻摆可视化光弧（仅渲染层，不改物理）
    if(q18State&&q18State.feintActive&&!(env.extra.view&&env.extra.view.effects==='off')){
      const thF=p.th+q18State.feintYaw,co=Math.cos(thF),si=Math.sin(thF),pt=(u,v,z)=>[p.x+co*u-si*v,p.y+si*u+co*v,z];
      tri(pt(1.9,0,0.22),pt(1.0,-0.46,0.22),pt(1.0,0.46,0.22),'#38b6ff',0.52);
    }
    // Q18 节拍 5 成功金色粒子爆发
    if(goldSparks.length&&!(env.extra.view&&env.extra.view.effects==='off')){
      primitiveType='clean_result';
      for(const sp of goldSparks){
        const age=(now-sp.t0)/1000,life=clamp((sp.until-now)/(sp.until-sp.t0),0,1);
        const sx=sp.x+sp.vx*age,sy=sp.y+sp.vy*age,sz=Math.max(0.12,sp.z+sp.vz*age-1.4*age*age),r=sp.size*(0.5+0.6*life);
        tri([sx-r,sy-r,sz],[sx+r,sy,sz+r*0.6],[sx,sy+r,sz],sp.col,life*0.95);
      }
    }
    if(selectionFrame){
      const first=response18&&response18.first;
      if(first&&now<first.until&&enhancedFeedback&&!(env.extra.view&&env.extra.view.effects==='off')){
        primitiveType='first_relation';
        const co=Math.cos(p.th),si=Math.sin(p.th),f=clamp((first.until-now)/420,0,1),pt=(u,v)=>[p.x+co*u-si*v,p.y+si*u+co*v,.12];
        // Small local accents expose real response; no screen overlay, pose animation or movie.
        for(const side of [-1,1])quad(pt(-.1,side*.65),pt(.55,side*.65),pt(.55,side*.69),pt(-.1,side*.69),'#d9f4f1',f*.65);
      }
      return out;
    }
    if(!shot15||env.extra.view&&env.extra.view.effects==='off')return out;
    const h=shot15,e=h.event,age=now-h.t0,f=Math.min(1,age/350)*clamp((h.until-now)/340,0,1),o=snap.cars.find(c=>c.id===e.targetId);
    if(e.kind==='defend'&&o){
      const co=Math.cos(o.th),si=Math.sin(o.th),pt=(u,v,z)=>[o.x+co*u-si*v,o.y+si*u+co*v,z];
      const nativeBrake=o.pedal==='brake'||o.ctrl&&o.ctrl.pedal==='brake';
      for(const side of [-1,1]){if(nativeBrake)quad(pt(-.6,side*.21-.1,.24),pt(-.6,side*.21+.1,.24),pt(-.6,side*.21+.1,.42),pt(-.6,side*.21-.1,.42),'#ff302b',.95*f);for(let j=0;j<6;j++){const t=((age/900+j/6)%1),u=-1-t*2.8,r=.12+t*.38,z=.18+t*.65,v=side*(.3+t*.3);quad(pt(u-r,v-r,z),pt(u+r,v-r,z),pt(u+r,v+r,z),pt(u-r,v+r,z),'#ffffff',(1-t)*.55*f);if(j<3){const v2=side*(.25+t*.6);tri(pt(u,v2,.12),pt(u-.5,v2+side*.14,.16),pt(u-.55,v2,.11),'#ffd494',f*(1-t));}}}
    }else{
      for(const t of trails){const a=clamp((t.until-now)/600,0,1),co=Math.cos(t.th),si=Math.sin(t.th),pt=(u,v,z)=>[t.x+co*u-si*v,t.y+si*u+co*v,z];quad(pt(-1,-.22,.11),pt(.7,-.22,.11),pt(.7,.22,.11),pt(-1,.22,.11),e.kind==='counter'?'#dbadff':'#74ffdd',a*.6*f);}
      const co=Math.cos(p.th),si=Math.sin(p.th),pt=(u,v,z)=>[p.x+co*u-si*v,p.y+si*u+co*v,z];for(const side of [-1,1]){tri(pt(-.7,side*.15-.12,.25),pt(-.7,side*.15+.12,.25),pt(-3.5-f,side*.15,.25),'#67ffdc',f*.92);tri(pt(-.7,side*.15-.06,.26),pt(-.7,side*.15+.06,.26),pt(-2.4,side*.15,.26),'#fff8d9',f*.95);}
    }
    return out;
  }
  function snapshot15(){const w=env&&window15(env.run),h=shot15&&env.now<shot15.until?shot15:null,o=h&&env.snap.cars.find(c=>c.id===h.event.targetId),braking=!!(o&&(o.pedal==='brake'||o.ctrl&&o.ctrl.pedal==='brake'));return {enabled:true,q15:true,q18:q18State?Object.assign({},q18State):null,selection:selectionFrame,drawnCandidateSides:drawnCandidateSides.slice(),primitiveCounts:Object.assign({},primitiveCounts),primitiveTypeCount:Object.keys(primitiveCounts).length,firstRelation:response18&&response18.first?Object.assign({windowId:response18.id,targetId:response18.targetId},response18.first):null,window:w,events:newEvents.slice(),notices:notices.map(n=>Object.assign({},n)),highlight:h&&Object.assign({},h.event),storyboard:storyboard15.map(s=>Object.assign({},s)),camera:cameraState15&&Object.assign({},cameraState15),routeSamples:routeSamples15.map(s=>Object.assign({},s)),incomingSamples:incomingSamples15.map(s=>Object.assign({},s)),fxEvidence:h?{targetId:h.event.targetId,targetBrakingNow:braking,brakeLightSource:'native_snapshot_pedal',smokeType:h.event.kind==='defend'?'highlight_event_tail':null,smokeIsCurrentSlip:false,sourceEvent:'q15_highlight'}:null,trails:trails.length,forced:[],contact:false};}
  function snapshot15R5(){const base=snapshot15();base.r5=r5Frame;return base;}
  M2.q14Visual=Object.freeze({prepare,frameSelection,frameR5,cameraEffect,draw2d,create3d,setEnhancedFeedback:on=>{enhancedFeedback=!!on;if(!enhancedFeedback)goldSparks.length=0;return enhancedFeedback;},isEnhancedFeedback:()=>enhancedFeedback,constrainCamera:constrainCamera15,recordCamera:pose=>{if(env&&isQ15(env.run,env.snap)&&cameraState15&&pose)cameraState15.actualPose={px:pose.px,py:pose.py,pz:pose.pz,tx:pose.tx,ty:pose.ty,pitch:pose.pitch,yaw:pose.yaw,dist:pose.dist,fov:pose.fov_v_deg};},snapshot:()=>env&&isQ15(env.run,env.snap)?snapshot15R5():env?{enabled:true,window:openOf(env.run),events:newEvents.slice(),notices:notices.map(n=>Object.assign({},n)),forced:force.map(f=>Object.assign({},f)),trails:trails.length,contact:contact&&env.now<contact.until}: {enabled:false,events:[],notices:[]}});
})(typeof globalThis!=='undefined'?globalThis:this);
