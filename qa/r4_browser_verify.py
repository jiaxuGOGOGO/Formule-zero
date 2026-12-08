"""Q18 R4 offline Chromium QA. No product file edits/builds. Staged initial states are NOT natural races.
Native Playwright video retains wall-time and game-authored selection slow motion. Audio not captured by video.
"""
import argparse,hashlib,json,os,pathlib,subprocess,time,traceback,re
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parents[1];OUT=ROOT/'evidence/browser';OUT.mkdir(parents=True,exist_ok=True)
P=argparse.ArgumentParser();P.add_argument('--wait',action='store_true');P.add_argument('--scene',default='all');args=P.parse_args()
if args.wait:
 start=time.monotonic()
 while not pathlib.Path('/tmp/r4_build_ready').exists():
  if time.monotonic()-start>1200:raise RuntimeError('build marker timeout; no final test executed')
  print('waiting /tmp/r4_build_ready; no build or product mutation',flush=True);time.sleep(15)
HTML=ROOT/'dist/M2_play.html'
report={'schema':1,'build_sha256':hashlib.sha256(HTML.read_bytes()).hexdigest(),'build_marker':pathlib.Path('/tmp/r4_build_ready').read_text() if pathlib.Path('/tmp/r4_build_ready').exists() else None,'engine':'Python Playwright + /usr/bin/chromium, file:// offline, SwiftShader WebGL','errors':[],'external_requests':[],'scenes':[],'keys':[],'videos':[],'limitations':['自动化真实引擎，不替代真人体验。','除 natural_seed8 外，各场均一次性布置初始位置与车速，之后只使用实际键盘、原生墙钟与原生物理；不是自然比赛。','Playwright video 无音轨；另以原生 WebAudio 播放开始/结束日志验证语音，未验证扬声器听感。','未使用模拟时间重新编码录像，保留原生窗口慢放、全部交互等待。']}
PLACE=r'''(kind) => {
const run=__m2.S.run;while((run.phase!=='RUNNING'||run.calm()||run.t<20)&&!run.end)run.advanceToTick(run.k+1);
const T=run.T,L=T.TOTAL||T.L,N=T.gates.length;
const place=(c,s,lat,v)=>{const sn=T.norm(s),p=T.poseAt(sn),th=p.th!=null?p.th:Math.atan2(p.ty,p.tx),nx=p.nx!=null?p.nx:-Math.sin(th),ny=p.ny!=null?p.ny:Math.cos(th);Object.assign(c,{lap:Math.floor((2*L+s)/L)+1,s:sn,dist:2*L+s,lat,v,passes:Math.floor((2*L+s)/L)*N+Math.max(1,T.gates.filter(g=>g.s<=sn).length),x:p.x+nx*lat,y:p.y+ny*lat,th,out:0,spin:0,pit:null,pitReq:null,finished:false,finishT:null});};
if(run.q11){run.q11.window=null;run.q11.active=null;run.q11.cd=0;if(run.q11.q16)Object.assign(run.q11.q16,{warning:null,warnCd:0,defendCd:0,slow:null});}
const z=(T.overtakeZones||[])[0]||{s0:45,s1:115};const s=z.s0+18;
if(kind==='attack'){place(run.cars[0],z.s0-18,0.1,15.8);place(run.cars[1],z.s0-9,1.35,14.2);run.cars[0].batt=.85;for(let i=2;i<run.cars.length;i++)place(run.cars[i],s-95-i*18,0,14);}
if(kind==='defense_clash'||kind==='defense_hold'){place(run.cars[0],s,0.55,14.0);place(run.cars[1],s-8.5,-0.65,17.8);if(kind==='defense_clash')place(run.cars[2],s+13,0.2,15);for(let i=kind==='defense_clash'?3:2;i<run.cars.length;i++)place(run.cars[i],s-95-i*18,0,14);}
if(kind==='leader'){place(run.cars[0],210,.3,15);place(run.cars[1],198,-1.6,17.5);for(let i=2;i<run.cars.length;i++)place(run.cars[i],120-i*16,0,14);}
M2.q14Clock.reset(run,performance.now(),'r4_test_initial_state');return {kind,zone:z,startSim:run.t};
}'''
SAMPLER=r'''() => {
window.__r4Frames=[];window.__r4Stop=false;
const trim=x=>x?JSON.parse(JSON.stringify(x)):null;
const visible=el=>!!el&&!el.hidden&&el.getBoundingClientRect().width>0&&getComputedStyle(el).display!=='none';
const loop=()=>{if(window.__r4Stop)return;const r=__m2.S.run;if(r){
const sel=M2.Q18R4?M2.Q18R4.selection(r):null,vis=M2.q14Visual.snapshot(),ui=__m2.q18().ui,model=ui&&ui.model;
const dom=Array.from(document.querySelectorAll('#q17Routes .route[data-side], #q17Routes [data-action-side], #q18MainCard .route[data-side]')).filter(visible).map(el=>({side:el.dataset.side||el.dataset.actionSide,text:el.textContent.trim()}));
const drawn=[...new Set(vis.drawnCandidateSides||(vis.routeSamples||[]).filter(x=>!x.committed&&!x.approach).map(x=>x.side))].sort();
const legal=['inner','middle','outer'].filter(s=>M2.Q18R4&&M2.Q18R4.canSubmit(r,s).ok).sort();
const car=r.cars[0],target=r.cars.find(c=>c.id===((sel&&sel.targetId)||(sel&&sel.nearby&&sel.nearby.nearest&&sel.nearby.nearest.id))),cam=__m2.p4b(),project=c=>{try{return __m2.project(c.x,c.y,.6)}catch(_){return null}};
const g=id=>{const el=document.getElementById(id);return {visible:visible(el),text:el?el.textContent.trim():'',data:el?{...el.dataset}:null};};
window.__r4Frames.push({wall:performance.now(),sim:r.t,tick:r.k,phase:r.phase,selection:sel?{mode:sel.mode,kind:sel.kind,targetId:sel.targetId,windowId:sel.windowId,choices:sel.choices,keys:sel.keys,automaticHold:sel.automaticHold,nearby:sel.nearby,readFact:sel.readFact,reason:sel.reason}:null,legal,dom,drawn,primitiveCounts:vis.primitiveCounts,firstRelation:vis.firstRelation,drawnRawSides:[...new Set((vis.routeSamples||[]).filter(x=>!x.committed).map(x=>x.side))],routeSampleCount:(vis.routeSamples||[]).length,ui:g('q17Routes'),main:g('q18MainCard'),zone:g('q18ZoneBar'),warn:g('q16Warning'),keybar:g('q18KeyBar'),feedback:g('q18KeyFeedback'),outcome:g('q17Outcome'),rear:g('q18RearBar'),model: model?{view:model.view,position:model.position,routes:model.routes,kind:model.kind,windowId:model.windowId}:null,p:{id:car.id,x:car.x,y:car.y,s:car.s,dist:car.dist,lat:car.lat,v:car.v,th:car.th,project:project(car)},rival:target?{id:target.id,x:target.x,y:target.y,dist:target.dist,lat:target.lat,v:target.v,project:project(target)}:null,camera:cam,visualCamera:vis.camera});
}requestAnimationFrame(loop);};requestAnimationFrame(loop);
}'''
def save(): (OUT/'summary.json').write_text(json.dumps(report,ensure_ascii=False,indent=2))
with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox','--disable-gpu-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist','--autoplay-policy=no-user-gesture-required'])
 specs=[('natural_seed8','natural','base',False),('defense_clash_base','defense_clash','base',True),('defense_hold_base','defense_hold','base',False),('attack_base','attack','base',True),('attack_low','attack','low',True),('attack_hug','attack','hug',True),('leader_base','leader','base',False)]
 for name,kind,view,video in specs:
  if args.scene!='all' and args.scene!=name:continue
  print('START',name,flush=True)
  ctx=browser.new_context(viewport={'width':1440,'height':900},**({'record_video_dir':str(OUT/'raw_video'),'record_video_size':{'width':1440,'height':900}} if video else {}))
  page=ctx.new_page();topen=time.monotonic();vid=page.video
  page.on('pageerror',lambda e,n=name:report['errors'].append({'scene':n,'type':'pageerror','message':str(e)}))
  page.on('console',lambda m,n=name:report['errors'].append({'scene':n,'type':'console.error','message':m.text}) if m.type=='error' else None)
  def route_handler(route):
   u=route.request.url
   if u.startswith(('http:','https:','ws:','wss:')):report['external_requests'].append({'scene':name,'url':u});route.abort()
   else:route.continue_()
  ctx.route(re.compile(r'^(https?|wss?)://'),route_handler)
  page.goto(HTML.as_uri()+'?seed=8',wait_until='load',timeout=90000)
  page.wait_for_function('window.__m2 && __m2.S && M2.BUILD.id',timeout=60000)
  page.wait_for_timeout(600);page.keyboard.press('Enter')
  page.wait_for_function('window.__m2&&__m2.S.run&&__m2.S.run.phase==="RUNNING"',timeout=90000)
  source={'type':'自然标准快捷比赛 + 真键盘，不摆车' if kind=='natural' else '测试布置初始状态 + 原生物理后续演进','seed':8,'kind':kind}
  if kind!='natural':source['initial']=page.evaluate(PLACE,kind)
  for _ in range(4):
   if page.evaluate('() => __m2.p4b().view')==view:break
   page.keyboard.press('KeyV');page.wait_for_timeout(180)
  page.wait_for_timeout(280)
  startwall=time.monotonic()-topen;page.evaluate(SAMPLER);start=time.monotonic();keys=[];shot_saved=set();committed=False;opened=False
  while time.monotonic()-start<(12 if kind in ('attack','natural') else 9):
   state=page.evaluate('''() => {const r=__m2.S.run,s=M2.Q18R4&&M2.Q18R4.selection(r);return {sim:r.t,sel:s,window:!!r.q11.window,keys:(__m2.q18().ui.keyFeedbackLog||[]).length};}''')
   sel=state.get('sel') or {};elapsed=time.monotonic()-start
   code=None
   if kind=='natural':
    if elapsed>.7 and not opened:code='ArrowUp';opened=True
    elif sel.get('canOpen') and sel.get('mode')=='ready':code='KeyJ'
    elif sel.get('mode')=='window' and sel.get('choices') and not committed:code='KeyD' if 'outer' in sel['choices'] else 'KeyA';committed=True
   if kind=='attack':
    if not opened and sel.get('canOpen'):code='KeyJ';opened=True
    elif sel.get('mode')=='window' and sel.get('choices') and not committed and elapsed>1.4:code='KeyD' if 'outer' in sel['choices'] else ('KeyA' if 'inner' in sel['choices'] else 'Space');committed=True
   if kind=='defense_clash' and sel.get('mode')=='window' and sel.get('choices') and not committed and elapsed>1:code='KeyA' if 'inner' in sel['choices'] else 'Space';committed=True
   if code:
    page.keyboard.press(code);keys.append({'code':code,'wall_from_scene':elapsed,'sim_before':state['sim'],'selection_before':{'mode':sel.get('mode'),'choices':sel.get('choices'),'kind':sel.get('kind')}})
   mark='active' if sel.get('mode')=='active' else 'alongside' if sel.get('automaticHold') else 'window' if sel.get('mode')=='window' else None
   if mark and mark not in shot_saved and (view=='base' or mark=='active'):
    page.screenshot(path=str(OUT/(name+'_'+mark+'.png')));shot_saved.add(mark)
   page.wait_for_timeout(100)
  page.evaluate('() => {window.__r4Stop=true;}');frames=page.evaluate('() => window.__r4Frames');audio=page.evaluate('() => __m2.q18().audio');build=page.evaluate('() => M2.BUILD');keylog=page.evaluate('() => __m2.q18().ui.keyFeedbackLog')
  if kind=='leader':page.screenshot(path=str(OUT/'leader_reference.png'))
  if kind=='natural':
   for code in ['KeyV','KeyH','KeyH','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Digit1','Digit2','Digit3','Digit0','KeyE','KeyJ','Space','KeyA','KeyD']:
    prev=page.evaluate('() => __m2.q18().ui.keyFeedbackLog.length');page.keyboard.press(code);page.wait_for_timeout(150)
    log=page.evaluate('() => __m2.q18().ui.keyFeedbackLog');report['keys'].append({'code':code,'added':len(log)-prev,'last':log[-1] if log else None})
   report['native_audio']=page.evaluate('() => __m2.q18().audio');report['renderer']=page.evaluate('() => __m2.r3()');report['build']=build
  mismatches=[];boundary=[]
  for i,f in enumerate(frames):
   s=f['selection'] or {};dom=sorted(set(x['side'] for x in f['dom']));physical=f['legal'];draw=f['drawn'];want=sorted(s.get('choices') or [])
   if dom!=physical or draw!=physical or want!=physical:
    row={'index':i,'sim':f['sim'],'wall':f['wall'],'tick':f['tick'],'mode':s.get('mode'),'dom':dom,'legal':physical,'drawn':draw,'choices':want}
    if i<2 or (i>0 and frames[i-1]['selection'] and frames[i-1]['selection'].get('mode')!=s.get('mode')):boundary.append(row)
    else:mismatches.append(row)
  poses=[]
  for a,b in zip(frames,frames[1:]):
   dt=b['sim']-a['sim']
   if dt>0:poses.append({'index':len(poses),'dt':dt,'travel':((b['p']['x']-a['p']['x'])**2+(b['p']['y']-a['p']['y'])**2)**.5,'dlat':abs(b['p']['lat']-a['p']['lat'])})
  summary={'name':name,'source':source,'view_requested':view,'views_observed':sorted(set((f['model']or{}).get('view','?') for f in frames)),'frame_count':len(frames),'sim_range':[frames[0]['sim'],frames[-1]['sim']] if frames else None,'wall_duration_s':time.monotonic()-start,'modes':sorted(set((f['selection']or{}).get('mode','missing') for f in frames)),'auto_hold_frames':sum(bool((f['selection']or{}).get('automaticHold')) for f in frames),'set_mismatches':mismatches,'boundary_frames':boundary,'keys':keys,'keylog':keylog,'audio':audio,'max_position_step_m':max((x['travel'] for x in poses),default=0),'max_lateral_step_m':max((x['dlat'] for x in poses),default=0),'screenshots':sorted(str(OUT/(name+'_'+s+'.png')) for s in shot_saved),'trace_file':str(OUT/(name+'_frames.json'))}
  (OUT/(name+'_frames.json')).write_text(json.dumps(frames,ensure_ascii=False,indent=2));report['scenes'].append(summary);save()
  endwall=time.monotonic()-topen;ctx.close()
  if video:
   raw=vid.path();clip=OUT/(name+'.mp4');subprocess.run(['ffmpeg','-y','-hide_banner','-loglevel','error','-i',raw,'-ss',str(startwall),'-t',str(endwall-startwall),'-an','-c:v','libx264','-preset','fast','-crf','23','-pix_fmt','yuv420p',str(clip)],check=True)
   report['videos'].append({'scene':name,'file':str(clip),'capture':'Playwright native browser video (wall-time), trim navigation/countdown; no speed filter; original game clock including decision slowdown','audio':'No audio stream: Playwright recorder does not capture audio','raw':str(raw),'trim_wall_start_s':startwall,'trim_wall_duration_s':endwall-startwall});save()
  print('DONE',name,'frames',len(frames),'mismatch',len(mismatches),'modes',summary['modes'],flush=True)
 browser.close()
save();print('FINAL',OUT/'summary.json',flush=True)
