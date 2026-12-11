"""Local source-only camera QA. No build/product mutation. Outputs /tmp/r4_camera_verify.
One-time staged attack state, camera epoch reset to exclude placement residual.
Legacy base reproduced by capping only the argument to the repaired camera at 0.1s.
"""
import hashlib,json,pathlib,re,time
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parents[1]
OUT=pathlib.Path('/tmp/r4_camera_verify');OUT.mkdir(exist_ok=True)
source=(ROOT/'qa/r4_browser_verify.py').read_text()
PLACE=re.search(r"PLACE=r'''(.*?)'''",source,re.S).group(1)
INSTALL=r'''legacy=>{
 const cam=__m2.cam,original=cam.update;window.camFrames=[];
 cam.update=function(s,T,dt,key){
  original.call(this,s,T,legacy?Math.min(dt,.1):dt,key);
  const p=s.cars[0],o=s.cars[1],z=(T.overtakeZones||[])[0]||{s0:45};
  const point=T.poseAt(T.norm(z.s0)),ahead=T.poseAt(T.norm(p.s+12));
  const tg=this.target3(p,this.yaw),pr=c=>this.project(c.x,c.y,.6);
  window.camFrames.push({wall:performance.now(),sim:s.t,dt,view:this.view,p:{x:p.x,y:p.y,s:p.s,v:p.v,th:p.th,project:pr(p)},rival:{x:o.x,y:o.y,project:pr(o)},entry:this.project(point.x,point.y,0),ahead12:this.project(ahead.x,ahead.y,0),residual:Math.hypot(tg[0]-this.tx,tg[1]-this.ty),yawResidual:M2.cam3d.wrapPi(this.trackYaw(T,p)-this.yaw),pose:{tx:this.pose.tx,ty:this.pose.ty,yaw:this.pose.yaw,dist:this.pose.dist,pitch:this.pose.pitch},selection:M2.Q18R4.selection(__m2.S.run).mode});
 };
 cam.epoch=null;
}'''
report={'camera_sha256':hashlib.sha256((ROOT/'src/camera.js').read_bytes()).hexdigest(),'source_url':(ROOT/'index.html').as_uri(),'initialization':'one-time staged attack; same seed8 native advance to t20; camera epoch reset once; then native wall clock/physics and real keys only','limitations':['SwiftShader automation, not human smoothness validation','old base recreated by original 0.1s dt cap, not old dist build','entry naturally passes behind camera; offscreen is recorded, not claimed visible forever'],'errors':[],'scenes':[]}
with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox','--disable-gpu-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist'])
 for name,view,legacy in [('legacy_base','base',True),('fixed_base','base',False),('reference_low','low',False)]:
  print('START',name,flush=True)
  ctx=browser.new_context(viewport={'width':1440,'height':900});page=ctx.new_page()
  page.on('pageerror',lambda e:report['errors'].append(str(e)))
  page.goto((ROOT/'index.html').as_uri()+'?seed=8',wait_until='domcontentloaded');page.wait_for_timeout(500);page.keyboard.press('Enter')
  page.wait_for_function('window.__m2&&__m2.S.run&&__m2.S.run.phase==="RUNNING"',timeout=20000)
  initial=page.evaluate(PLACE,'attack')
  page.evaluate('(view)=>{__m2.cam.setView(view);__m2.cam.vBlend=null;}',view)
  page.evaluate(INSTALL,legacy)
  start=time.monotonic();opened=False;committed=False;shot=False
  while time.monotonic()-start<8:
   s=page.evaluate('()=>M2.Q18R4.selection(__m2.S.run)')
   if s.get('canOpen') and not opened:page.keyboard.press('KeyJ');opened=True
   elif s.get('mode')=='window' and s.get('choices') and not committed:
    page.keyboard.press('KeyA' if 'inner' in s['choices'] else 'Space');committed=True
   if s.get('mode')=='active' and not shot and time.monotonic()-start>3:
    page.screenshot(path=str(OUT/(name+'.png')));shot=True
   page.wait_for_timeout(120)
  frames=page.evaluate('()=>window.camFrames');page.screenshot(path=str(OUT/(name+'_end.png')))
  (OUT/(name+'_frames.json')).write_text(json.dumps(frames,ensure_ascii=False,indent=2))
  post=frames[1:];summary={'name':name,'initial':initial,'frames':len(frames),'wall_s':(frames[-1]['wall']-frames[0]['wall'])/1000 if len(frames)>1 else None,'sim_range':[frames[0]['sim'],frames[-1]['sim']],'player_visible':sum(f['p']['project']['inside'] for f in post),'rival_visible':sum(f['rival']['project']['inside'] for f in post),'ahead12_visible':sum(f['ahead12']['inside'] for f in post),'post_frames':len(post),'max_target_residual_m':max(f['residual'] for f in post),'max_abs_yaw_residual_rad':max(abs(f['yawResidual']) for f in post),'player_ndc_y_range':[min(f['p']['project']['y'] for f in post),max(f['p']['project']['y'] for f in post)],'dist_range':[min(f['pose']['dist'] for f in post),max(f['pose']['dist'] for f in post)],'entry_inside_by_frame':[f['entry']['inside'] for f in frames]}
  report['scenes'].append(summary);print(json.dumps(summary,ensure_ascii=False),flush=True);ctx.close()
 browser.close()
(OUT/'summary.json').write_text(json.dumps(report,ensure_ascii=False,indent=2))
print('DONE',OUT/'summary.json',flush=True)
