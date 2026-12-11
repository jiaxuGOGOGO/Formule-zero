/* Q8 presentation only. No Run/spec/shadow/rules writes. */
(function(root){
  'use strict';
  const M2=root.M2;
  const state={compact_hud_q8:true,expanded:false};
  let noticeKey=null,noticeUntil=0,noticeText='';
  const esc=t=>M2.ui.esc(String(t)),on=()=>state.compact_hud_q8===true;
  function facts(p,chip){
    const pct=Math.round(100*(1-Math.max(0,Math.min(1,p.wear||0))));
    let h='<span class="q8main"><span class="q8fact">'+chip(p.tyre)+' 胎况 '+pct+'%</span>';
    if(p.age14&&Number.isFinite(p.age14.left))h+='<span class="q8fact'+(p.age14.left<=2?' warnc':'')+'">法定余 '+Math.max(0,p.age14.left).toFixed(1)+'圈</span>';
    h+='</span>';
    if(p.axle7){const x=p.axle7;h+='<span class="q8axle'+(x.frontBroken||x.rearBroken?' warnc':'')+'">'+(x.frontBroken?'前轴破绽':'前轴正常')+' · '+(x.rearBroken?'后轴破绽':'后轴正常')+'</span>';}
    return h;
  }
  function alert(s,p,run,now){
    if(run&&run.spec.q16===true){const el=document.getElementById('q8Alert');if(el)el.style.display='none';return;}
    const g=s.pitGuard15,a=p.age14,near=!!(p.pitReq&&run.T.pit&&run.T.fwd(p.s,run.T.pit.s_in)<70);
    // Persistent emergencies must not be timed away. Other changes receive a short cue.
    let urgent='';
    if(g&&g.status==='missed_entry')urgent='保底紧急：已错过入口，违规仍罚时';
    else if(a&&a.left<=0&&!p.pit&&!p.finished)urgent='法定到限：不可再完成下一圈';
    else if(s.floorWarn==='mand'&&!p.pit&&!p.pitReq)urgent='须进站，否则完赛罚 '+M2.PIT13.mand_pen_s+'秒';
    const parts=[];
    if(a&&a.left>0&&a.left<=2)parts.push('法定余 '+a.left.toFixed(1)+'圈');
    if(g&&g.rejected_lap!=null)parts.push('X已拒本圈抢停'+(g.active?' · 保底仍开':''));
    if(near)parts.push('即将进站');
    if(g&&g.exempt)parts.push('已豁免保底 · 违规仍罚时');
    if(g&&a&&a.left<=1&&!p.pit&&g.active)parts.push('最后入口保底优先');
    if(s.floorWarn==='wet'||s.floorWarn==='dry')parts.push(s.floorWarn==='wet'?'湿地干胎：抓地风险':'干地全雨胎：抓地风险');
    // Age counts only change at lap lines; key deliberately ignores continuously changing wear.
    const key=[a&&a.left<=2?a.left:null,g&&g.rejected_lap,g&&g.status,near,s.floorWarn].join('|');
    if(key!==noticeKey){noticeKey=key;noticeText=parts.join(' · ');noticeUntil=now+2600;}
    const el=document.getElementById('q8Alert');
    el.textContent=urgent||((now<noticeUntil)?noticeText:'');
    el.className='ov'+(urgent?' emergency':'');el.style.display=el.textContent?'block':'none';
  }
  function project(p,cam,use3d,W,H){
    const CB=M2.CAR_BODY,bx=CB.body_center?CB.body_center[0]:0.5,pts=[];
    const P=(lx,ly,z)=>{const w=M2.geomUtil.bodyToWorld(p.x,p.y,p.th,lx,ly);if(use3d){const q=cam.project(w[0],w[1],z);return q.w>0?[(q.x+1)/2*W,(1-q.y)/2*H]:null;}const q=cam.toScreen(w[0],w[1]);return [q[0]*W/1920,(q[1]-cam.heightPx(z))*H/1080];};
    for(const x of [bx-CB.length/2,bx+CB.length/2])for(const y of [-CB.width/2,CB.width/2])for(const z of [0,1.15]){const q=P(x,y,z);if(q)pts.push(q);}
    if(!pts.length)return null;
    const c=P(bx,0,0);if(!c)return null;return {cx:c[0],cy:c[1],left:Math.min(...pts.map(q=>q[0])),right:Math.max(...pts.map(q=>q[0])),top:Math.min(...pts.map(q=>q[1])),bot:Math.max(...pts.map(q=>q[1])),W,H};
  }
  const hit=(a,b)=>Math.max(0,Math.min(a[2],b[2])-Math.max(a[0],b[0]))*Math.max(0,Math.min(a[3],b[3])-Math.max(a[1],b[1]));
  function place(cs,stage){
    const el=document.getElementById('carHud'),w=el.offsetWidth,h=el.offsetHeight,m=8;
    const sr=stage.getBoundingClientRect(),obs=['wall','q8Panel','dash','hud','mini','windHud'].map(id=>{const e=document.getElementById(id);if(!e||!e.offsetWidth||e.style.display==='none')return null;const r=e.getBoundingClientRect();return [r.left-sr.left,r.top-sr.top,r.right-sr.left,r.bottom-sr.top];}).filter(Boolean);
    const car=[cs.left-5,cs.top-5,cs.right+5,cs.bot+5];
    // Keep the forward central corridor above the car empty. Prefer below; sides if near bottom.
    const front=[cs.cx-42,0,cs.cx+42,cs.top];
    const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
    const candidates=[[cs.cx-w/2,cs.bot+9],[cs.left-w-12,cs.cy],[cs.right+12,cs.cy],[m,cs.bot+12],[cs.W-w-m,cs.bot+12],[m,cs.H-h-m],[cs.W-w-m,cs.H-h-m]];
    let best=null,score=Infinity;
    for(const q of candidates){const x=clamp(q[0],m,cs.W-w-m),y=clamp(q[1],m,cs.H-h-m),b=[x,y,x+w,y+h];const z=hit(b,car)*100+hit(b,front)*100+obs.reduce((n,o)=>n+hit(b,o),0)+Math.hypot(x-q[0],y-q[1]);if(z<score){score=z;best=[x,y];}}
    el.style.left=Math.round(best[0])+'px';el.style.top=Math.round(best[1])+'px';
    el.dataset.q8PlacementScore=String(score);
  }
  function reset(){noticeKey=null;noticeText='';noticeUntil=0;}
  M2.compactHudQ8={state,on,facts,alert,project,place,reset};
})(typeof globalThis!=='undefined'?globalThis:this);
