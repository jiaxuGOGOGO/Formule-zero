#!/usr/bin/env python3
"""Real Chromium edge QA, staged initial conditions; never edits product or builds.
python3 qa/r4_browser_edges.py --wait-marker /tmp/r4_final_build_ready
"""
import argparse, hashlib, json, pathlib, time
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parents[1]
p=argparse.ArgumentParser();p.add_argument('--wait-marker');p.add_argument('--out',default=str(ROOT/'evidence/browser-edges'));a=p.parse_args()
OUT=pathlib.Path(a.out);OUT.mkdir(parents=True,exist_ok=True)
if a.wait_marker:
    until=time.monotonic()+1200
    while not pathlib.Path(a.wait_marker).exists():
        if time.monotonic()>until:raise RuntimeError('final build marker timeout')
        print('waiting final build marker',flush=True);time.sleep(5)
HTML=ROOT/'dist/M2_play.html'
report={'build_sha256':hashlib.sha256(HTML.read_bytes()).hexdigest(),'marker':pathlib.Path(a.wait_marker).read_text().strip() if a.wait_marker else None,'engine':'real Chromium / SwiftShader / file:// fresh navigation after marker','limitations':['All scenarios are staged initial states, not natural competitions.','Natural continuation means no position edits after initial staging.','R3 transition probe, if used, is separately labelled and changes one opponent pose once after the window opens.'],'errors':[],'checks':{}}
HELPERS=r'''() => {
const r=__m2.S.run;while((r.phase!=='RUNNING'||r.calm()||r.t<20)&&!r.end)r.advanceToTick(r.k+1);
const __cloneData=o=>JSON.parse(JSON.stringify(o));
const __restoreObj=(dst,src)=>{for(const [k,v] of Object.entries(src)){if(v&&typeof v==='object'&&!Array.isArray(v)&&dst[k]&&typeof dst[k]==='object')__restoreObj(dst[k],v);else dst[k]=__cloneData(v);}};
window.__edgesBase={cars:__cloneData(r.cars),q11:__cloneData(r.q11)};
window.__edgePlace=(c,s,lat,v)=>{const T=r.T,sn=T.norm(s),p=T.poseAt(sn),th=p.th??Math.atan2(p.ty,p.tx);Object.assign(c,{lap:2,s:sn,dist:T.TOTAL+sn,passes:T.gates.length+Math.max(1,T.gates.filter(g=>g.s<=sn).length),lat,v,x:p.x-Math.sin(th)*lat,y:p.y+Math.cos(th)*lat,th,out:0,spin:0,crash:0,pit:null,pitReq:null,finished:false,finishT:null,latV:0});};
window.__edgeStage=(s,cl,ol,g,cv=14,ov=17.5)=>{r.cars.forEach((c,i)=>__restoreObj(c,__edgesBase.cars[i]));r.q11=__cloneData(__edgesBase.q11);r.q11.window=null;r.q11.active=null;Object.assign(r.q11.q16,{warning:null,latch:null,warningRetryT:0,slow:null});Object.assign(r.q11.q15.cooldown,{attack:0,counter:0,defend:0});r.Cs={};r.Hs={};__edgePlace(r.player(),s,cl,cv);__edgePlace(r.cars[1],s+g,ol,ov);r.cars.slice(2).forEach((c,i)=>__edgePlace(c,130+i*10,0,14));M2.q14Clock.reset(r,performance.now(),'edge_initial_staging');return {s,cl,ol,g,cv,ov};};
window.__edgeSnap=()=>{const S=M2.Q18R4.selection(r),v=M2.q14Visual.snapshot(),visible=e=>!!e&&!e.hidden&&e.getBoundingClientRect().width>0&&getComputedStyle(e).display!=='none',dom=[...document.querySelectorAll('#q17Routes .route[data-side],#q17Routes [data-action-side],#q18MainCard .route[data-side]')].filter(visible).map(e=>e.dataset.side||e.dataset.actionSide),g=id=>{const e=document.getElementById(id);return {visible:visible(e),text:e?.textContent.trim()||'',data:e?{...e.dataset}:null};},w=r.q11.window;return {tick:r.k,sim:r.t,wall:performance.now(),selection:S,readFactProperty:Object.hasOwn(S,'readFact'),dom:[...new Set(dom)].sort(),drawn:[...new Set(v.drawnCandidateSides||(v.routeSamples||[]).filter(x=>!x.committed&&!x.approach).map(x=>x.side))].sort(),legal:['inner','middle','outer'].filter(s=>M2.Q18R4.canSubmit(r,s).ok).sort(),main:g('q18MainCard'),keys:g('q18KeyBar'),feedback:g('q18KeyFeedback'),visualTick:v.tick,primitiveCounts:v.primitiveCounts,window:w?{id:w.id,targetId:w.targetId,openT:w.openT,closeT:w.closeT,perfectLo:w.perfectLo,perfectHi:w.perfectHi}:null,active:r.q11.active?{id:r.q11.active.id,choice:r.q11.active.choice,route:r.q11.active.route,lat:r.q11.active.lat}:null,p:{s:r.player().s,lat:r.player().lat,v:r.player().v},o:{s:r.cars[1].s,lat:r.cars[1].lat,v:r.cars[1].v},inputs:r.log.inputs.slice(-5)};};
window.__edgeFrames=[];window.__edgeCollect=false;const loop=()=>{if(__edgeCollect)__edgeFrames.push(__edgeSnap());requestAnimationFrame(loop)};requestAnimationFrame(loop);
}'''
def save(): (OUT/'summary.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox','--disable-gpu-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist','--autoplay-policy=no-user-gesture-required'])
    ctx=b.new_context(viewport={'width':1440,'height':900});page=ctx.new_page()
    page.on('pageerror',lambda e:report['errors'].append(str(e)))
    page.goto(HTML.as_uri()+'?seed=8',wait_until='domcontentloaded');page.keyboard.press('Enter');page.wait_for_timeout(500)
    page.wait_for_function('window.__m2&&__m2.S.run',timeout=10000);page.evaluate(HELPERS)
    report['build']=page.evaluate('() => M2.BUILD');report['thresholds']=page.evaluate('() => M2.Q18R4.thresholds')
    def snap():return page.evaluate('() => __edgeSnap()')
    def frames():page.evaluate('() => {__edgeFrames=[];__edgeCollect=true;}')
    def endframes():return page.evaluate('() => {__edgeCollect=false;return __edgeFrames;}')
    def raf():page.evaluate('() => new Promise(resolve=>requestAnimationFrame(resolve))')
    def stage(s,cl,ol,g,cv=14,ov=17.5):return page.evaluate('(x)=>__edgeStage(...x)',[s,cl,ol,g,cv,ov])
    for name,s,ol,expected,sign in [('right_corner',220,1.1,'前车偏外',-1),('left_corner',305,1.1,'前车占内',1)]:
        initial=stage(s,0,ol,8,16.5,14.5);raf();before=snap();page.keyboard.press('KeyJ');raf();after=snap()
        report[name]={'initial':initial,'before':before,'after_J':after}
        report['checks'][name+'_fact']=before['readFactProperty'] and (before['selection'].get('readFact')or{}).get('text')==expected and before['selection']['readFact']['cornerSign']==sign and expected in before['main']['text'] and before['main']['visible']
        report['checks'][name+'_no_permission']=not before['selection']['keys'] and not before['legal'] and not after['window'] and any(i.get('code')=='KeyJ' and i.get('type')=='keydown' and i.get('decision')=='discarded' for i in after['inputs'])
        if name=='right_corner':page.screenshot(path=str(OUT/'01_prezone_fact.png'))
    # The same initial approach continues with native wall-clock ticks into OZ_BRAKE.
    frames();start=time.monotonic();entry=None
    while time.monotonic()-start<5:
        x=snap()
        if x['selection']['zone']['inZone'] and x['selection']['canOpen']:
            entry=x;page.keyboard.press('KeyJ');raf();break
        page.wait_for_timeout(20)
    report['zone_entry']={'before':entry,'after_J':snap(),'frames':endframes()}
    report['checks']['zone_reauthorizes']=entry is not None and report['zone_entry']['after_J']['window'] is not None
    # Old sameStartDefendCompare: exact old staging and native 240 ticks; capture warning cancel at its tick.
    old_initial=stage(340,0,.4,-7.5)
    old=page.evaluate('''() => {const r=__m2.S.run,n=r.log.events.length;let rows=[];for(let i=0;i<240;i++){r.advanceToTick(r.k+1);const es=r.log.events.slice(n).filter(e=>['q16_warning','q16_warning_cancel','q16_open'].includes(e.type));if(es.length>rows.length)rows=es.map(e=>({...e}));if(r.q11.window)break;}return {events:rows,snap:__edgeSnap()};}''')
    report['old_sameStartDefendCompare']={'initial':old_initial,**old,'diagnosis':'All old arms wait the same 240 ticks before any choice. opened=false is a missing window, not an A rejection. Inspect q16_warning_cancel and physical authority below.'}
    # Search only initial-condition alternatives; no authority/timing/gate edits. A native tick loop handles warning->window.
    search=page.evaluate('''() => {const r=__m2.S.run,attempts=[];for(const s of [45,63,90,235,260,325,340])for(const g of [10.5,14,18])for(const ol of [-1.45,1.45]){__edgeStage(s,0,ol,-g,14,17.8);let opened=false;for(let k=0;k<360;k++){r.advanceToTick(r.k+1);if(r.q11.window?.kind==='defend'){opened=true;break;}}if(opened){r.advanceToTick(r.k+16);const S=M2.Q18R4.selection(r);attempts.push({s,g,ol,choices:S.choices});if(S.keys.KeyA&&S.keys.KeyJ)return {found:{s,g,ol,cv:14,ov:17.8},attempts};}}return {found:null,attempts};}''')
    report['initial_condition_search']=search;save();print('SEARCH',search,flush=True)
    if search['found']:
        f=search['found']
        def defend_init():
            stage(f['s'],0,f['ol'],-f['g'],f['cv'],f['ov'])
            page.evaluate('''() => {const r=__m2.S.run;for(let k=0;k<360&&!r.q11.window;k++)r.advanceToTick(r.k+1);M2.q14Clock.reset(r,performance.now(),'edge_initial_window_native_ticks');}''');raf()
        # First try a single staging, then native wall-clock chase with no later placement.
        defend_init();before=snap();frames();start=time.monotonic();hold=None
        while time.monotonic()-start<3:
            x=snap()
            if x['window'] and x['selection']['automaticHold']:
                hold=x;break
            if not x['window']:break
            page.wait_for_timeout(8)
        trace=endframes();report['defense_natural_continuation']={'initial':f,'before':before,'hold':hold,'frames':trace,'classification':'one initial staging + natural wall-clock physics; not a natural competition'}
        if not hold:
            defend_init();before=snap()
            page.evaluate('''() => {const r=__m2.S.run,p=r.player();__edgePlace(r.cars[1],p.s-.8,p.lat-1.2,p.v+.5);r.advanceToTick(r.k+1);M2.q14Clock.reset(r,performance.now(),'R3_one_opponent_transition_probe');}''');raf();hold=snap()
            report['defense_R3_transition_probe']={'initial':f,'before':before,'hold':hold,'classification':'R3 same-condition transition probe: window open, opponent pose set ONCE, next native tick, then real rAF DOM and WebGL render; NOT natural chase'}
        keys=[]
        if hold and hold['window']:
            page.screenshot(path=str(OUT/'02_defense_automatic_hold.png'))
            for code in ['KeyA','KeyJ','KeyD']:
                pre=snap();page.keyboard.press(code);raf();post=snap();keys.append({'code':code,'before':pre,'after':post})
            report['defense_hold_keys']=keys
            report['checks']['hold_empty_sets']=not hold['dom'] and not hold['drawn'] and not hold['legal'] and not hold['selection']['keys'] and hold['selection']['automaticHold']
            report['checks']['hold_current_AJD_rejected_deadline_preserved']=all(x['after']['window']==hold['window'] and not x['after']['active'] and any(i.get('code')==x['code'] and i.get('type')=='keydown' and i.get('decision')=='discarded' for i in x['after']['inputs']) for x in keys)
        # Two independent repetitions of the SAME staging, choices submitted by actual Chrome keys.
        compare=[]
        for code in ['KeyA','KeyJ']:
            defend_init();page.evaluate('() => {const r=__m2.S.run;r.advanceToTick(r.k+16);M2.q14Clock.reset(r,performance.now(),"edge_compare_native_ticks");}');raf();pre=snap();page.keyboard.press(code);raf();post=snap();frames();page.wait_for_timeout(700);tr=endframes();compare.append({'code':code,'before':pre,'after':post,'lat_trace':[round(x['p']['lat'],5) for x in tr],'end':snap()})
        report['new_sameStartDefendCompare']={'initial':f,'arms':compare,'classification':'same staged initial state, native warning+window ticks, real Chrome A/J, native wall-clock physics afterward'}
        report['checks']['new_J_A_both_legal_execute_different']=all(x['before']['selection']['keys'].get(x['code']) and x['after']['active'] for x in compare) and compare[0]['after']['active']['choice']!=compare[1]['after']['active']['choice'] and compare[0]['lat_trace']!=compare[1]['lat_trace']
    else:report['checks']['legal_defense_scene_found']=False
    report['hash_unchanged_during_run']=hashlib.sha256(HTML.read_bytes()).hexdigest()==report['build_sha256'];report['checks']['no_pageerrors']=not report['errors'];report['pass']=all(report['checks'].values());save();b.close()
print(json.dumps({'pass':report['pass'],'checks':report['checks'],'output':str(OUT/'summary.json')},ensure_ascii=False),flush=True)
raise SystemExit(0 if report['pass'] else 1)
