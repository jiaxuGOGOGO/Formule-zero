/* Q18 screen-space presentation. Native state is read-only; wall timers never alter Run. */
(function(root){
 'use strict';
 const M2=root.M2,$=id=>document.getElementById(id),clamp=v=>Math.max(0,Math.min(1,v));
 const esc=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const TYRE_LABEL={T1:'红·软胎',T0:'黄·中胎',T2:'白·硬胎',I:'绿·半雨胎',W:'蓝·全雨胎'};
 const TYRE_COL={T1:'#ff5a5f',T0:'#ffd447',T2:'#f1f5f9',I:'#38d9a9',W:'#38b6ff'};
 let model=null,env=null,ref=null,cursor=0,feedback=null,warning=null,episode=null,history=[],heard=new Set(),feedbackSerial=null,outcome=null,rankPulse=null;
 let drivingPhase='facts',keyFb=null,keyFbLog=[],zoneBanner=null,pitWarnUntil=0,pitWarnText='';
 const selectors=Object.freeze({
  overlay:'#q14Overlay',card:'#q14Card',strategy:'#q16Strategy',lights:'#q16Lights',near:'#q16Near',energy:'#q16Energy',gap:'#q16Gap',
  timing:'#q14Timing',perfectBand:'#q14Band',cursor:'#q14Cursor',readout:'#q16TimingReadout',warning:'#q16Warning',feedback:'#q16Feedback',
  rank:'#q14Rank',highlight:'#q14Highlight',controls:'#q14Controls',routes:'#q17Routes',mainCard:'#q18MainCard',routeStatus:'#q17RouteStatus',outcome:'#q17Outcome',
  zoneBar:'#q18ZoneBar',pitBar:'#q18PitBar',boostBox:'#q18BoostBox',keyBar:'#q18KeyBar',beatBanner:'#q18BeatBanner',
  rearBar:'#q18RearBar',sideBadge:'#q18SideBadge',pitHint:'#q18PitHint',worldLayer:'#q18WorldLayer'
 });
 function text(id,v){const e=$(id);if(e&&e.textContent!==String(v))e.textContent=String(v);}

 function mount(){
  if($('q14Overlay')||!$('stage'))return;
  const style=document.createElement('style');style.id='q18-ui-style';style.textContent=`
  #stage.q14-focus #q13Card,#stage.q14-focus #q13Call,#stage.q14-focus #q12Fx,#stage.q14-focus #q12FeedbackOptions,#stage.q14-focus #q11Hud,#stage.q14-focus #q11Result,#stage.q14-focus #q12Feedback,#stage.q14-focus #carHud,#stage.q14-focus #dash,#stage.q14-focus #wall,#stage.q14-focus #board,#stage.q14-focus #rdq,#stage.q14-focus #hud,#stage.q14-focus #hudR,#stage.q14-focus #q8Panel,#stage.q14-focus #q8Alert,#stage.q14-focus #info,#stage.q14-focus #cinfo,#stage.q14-focus #windHud,#stage.q14-focus #pop,#stage.q14-focus #toast,#stage.q14-focus #wxBig,#stage.q14-focus #delta,#stage.q14-focus #dirTag,#stage.q14-focus #warn,#stage.q14-focus #lensP,#stage.q14-focus #notice,#stage.q14-focus #carTag,#stage.q14-focus #labels,#stage.q14-focus #radarL,#stage.q14-focus #diag,#stage.q14-focus #flash,#stage.q14-focus #focus{display:none!important}
  #q14Overlay{position:absolute;inset:0;z-index:20;pointer-events:none;color:#edf7f5;font:600 clamp(12px,.65em,18px)/1.45 system-ui,sans-serif;font-variant-numeric:tabular-nums;transition:filter .12s ease}
  #q14Overlay[hidden],#q14Overlay [hidden]{display:none!important}
  #q14Card{position:absolute;left:1.3%;top:1.5%;width:clamp(280px,26.5%,355px);box-sizing:border-box;background:#071218ee;border-left:3px solid #38b6ff;padding:.55em .8em;border-radius:0 6px 6px 0}
  #q14Meta{display:flex;justify-content:space-between;color:#a9c2c7;font-size:.85em;margin-bottom:.2em}
  #q16Strategy{margin:.3em 0}#q16Strategy div{white-space:nowrap;font-size:.88em}#q16Strategy b{color:#f7dc9f;display:inline-block;min-width:5.4em}
  #q16Lights{display:flex;gap:.9em;border-top:1px solid #315258;padding-top:.32em}#q16Lights span{color:#7c9191;font-size:.9em}#q16Lights i{width:.58em;height:.58em;display:inline-block;border-radius:50%;background:#425454;margin-right:.35em}#q16Lights [data-on=true]{color:#d9ffea}#q16Lights [data-on=true] i{background:#48f5a8;box-shadow:0 0 7px #48f5a899}
  #q14Resources{color:#c4d2cf;font-size:.85em;margin-top:.32em}#q16Ready{color:#9eefce;font-size:.88em;margin-top:.15em}#q16Feedback{color:#ffd0bd;min-height:1.35em;font-size:.9em;margin-top:.15em}
  #q18BoostBox{margin-top:.35em;padding:.3em .45em;background:#0b1e28;border:1px solid #2b4c5e;border-radius:4px;font-size:.84em}
  #q18BoostBox[data-state=active]{border-color:#ffd24c;background:#132b38;box-shadow:0 0 10px #38b6ff55}
  #q18BoostBox[data-state=cool]{border-color:#64748b}
  #q18BoostHead{display:flex;justify-content:space-between;align-items:center}
  #q18BoostTrack{height:6px;background:#1d303a;border-radius:3px;overflow:hidden;margin-top:4px}
  #q18BoostFill{height:100%;width:0%;background:linear-gradient(90deg,#38b6ff,#ffd24c);transition:width .06s linear}
  #q18BoostBox[data-state=cool] #q18BoostFill{background:#64748b}
  #q18ZoneBar{position:absolute;left:50%;top:1.6%;transform:translateX(-50%);padding:.38em 1.05em;background:#071520f2;border-bottom:3px solid #38b6ff;border-radius:0 0 8px 8px;text-align:center;min-width:250px;max-width:46%;box-shadow:0 4px 18px #00000066}
  #q18ZoneBar strong{display:block;font-size:1.02em;letter-spacing:.03em}#q18ZoneBar small{display:block;font-size:.84em;color:#cfe7ee}
  #q18ZoneBar[data-bg=true]{opacity:.36;padding:.18em .68em;min-width:160px;border-bottom-width:1px;box-shadow:none}
  #q18ZoneBar[data-bg=true] strong{font-size:.82em}#q18ZoneBar[data-bg=true] small{font-size:.74em}
  #q18PitBar{position:absolute;left:50%;top:9.5%;transform:translateX(-50%);padding:.35em .95em;background:#18242ef2;border:1px solid #ffd447;border-left:4px solid #ffd447;border-radius:4px;color:#fff6d6;font-size:.92em;text-align:center;max-width:52%;box-shadow:0 4px 16px #00000066}
  #q18PitBar[data-kind=warn]{background:#3a1014f5;border-color:#ff4d4f;color:#ffd8d8;animation:q18-pulse .7s ease-in-out infinite}
  #q18PitBar[data-kind=pit]{background:#0d2c26f5;border-color:#48f5a8;color:#d9ffef}
  #q18PitBar[data-kind=hint]{background:#0c2334f2;border-color:#38b6ff;color:#dff4ff}
  #q18KeyBar{position:absolute;left:1.3%;bottom:5.2%;padding:.35em .75em;background:#071822f0;border-left:4px solid #48f5a8;border-radius:4px;font-size:.9em;color:#e6fff5;max-width:34%;box-shadow:0 3px 12px #00000055}
  #q18KeyBar[data-ok=false]{background:#351214f2;border-color:#ff4d4f;color:#ffd0d0;animation:q18-reject .25s ease}
  #q18KeyBar[data-ok=true]{animation:q18-pop .18s ease}
  #q18BeatBanner{position:absolute;left:50%;bottom:30%;transform:translateX(-50%);padding:.38em 1.15em;border-radius:6px;background:#081620e8;border:2px solid #38b6ff;text-align:center;pointer-events:none;box-shadow:0 6px 24px #00000077}
  #q18BeatBanner[data-tier=mid]{border-color:#ffb84d;background:#1c160be8}
  #q18BeatBanner[data-tier=high]{border-color:#ffd24c;background:#241c05f2;box-shadow:0 0 26px #ffd24c66}
  #q18BeatBanner[data-fail=true]{border-color:#ff4d4f;background:#2f0e10f2;box-shadow:0 0 22px #ff4d4f66}
  #q18BeatBanner strong{display:block;font-size:1.25em;letter-spacing:.04em}#q18BeatBanner small{display:block;font-size:.86em;color:#e4f1f5}
  #q16Duel{position:absolute;left:50%;bottom:7.5%;transform:translateX(-50%);width:min(520px,49%);padding:.55em .85em;background:#08121af2;border-top:2px solid #ecc677;box-sizing:border-box;border-radius:6px}#q14Title{color:#f8e6ba;font-size:1.05em}#q14Keys{color:#e6f4f0;font-size:.89em}
  #q16Duel[data-compact=true]{padding:.28em .65em;width:min(360px,36%);bottom:4.8%;background:#071218cc;border-top-width:1px}
  #q16Duel[data-compact=true] #q14Title{font-size:.82em;color:#b8d0d6}
  #q16Duel[data-compact=true] #q14Timing{height:.48em;margin:.22em 0}
  #q16Duel[data-compact=true] #q14Band{color:transparent;font-size:0}
  #q16Duel[data-compact=true] #q16TimingReadout,#q16Duel[data-compact=true] #q14Keys{display:none}
  #q14Timing{position:relative;height:1.35em;background:#58383b;border:1px solid #b8b9a7;margin:.3em 0;overflow:hidden}#q14Band{position:absolute;top:0;bottom:0;background:repeating-linear-gradient(135deg,#ffdc65 0,#ffdc65 5px,#cca63b 5px,#cca63b 9px);color:#241b06;border-inline:2px solid #fff1b4;text-align:center;font-size:.77em}#q14Cursor{position:absolute;top:0;bottom:0;background:#fff;width:3px;box-shadow:0 0 5px #fff}#q16TimingReadout{color:#ffe3a4;font-size:.88em}
#q16Warning{position:absolute;left:50%;top:11.6%;transform:translateX(-50%);padding:.34em 1.05em;background:#290c12f2;color:#ffd8d0;border-bottom:2px solid #ff7766;border-radius:6px;font-size:.98em;text-align:center;max-width:44%;box-shadow:0 4px 16px #00000066}
  #q14Overlay.q16-threat{box-shadow:inset 0 0 60px #ff3e385f}#q14Overlay.q16-threat:after{content:'';position:absolute;inset:0;border:4px solid #ff695de0;animation:q16-red .65s ease-in-out infinite;pointer-events:none}
  #q14Overlay.q18-zone-glow{box-shadow:inset 0 0 36px var(--q18-glow,#38b6ff55)}
  #q14Overlay.q18-zone-glow:before{content:'';position:absolute;inset:0;border:3px solid var(--q18-border,#38b6ffaa);pointer-events:none}
  @keyframes q16-red{50%{opacity:.55}}@keyframes q18-pulse{50%{opacity:.72}}@keyframes q18-pop{0%{transform:scale(.95)}50%{transform:scale(1.03)}100%{transform:scale(1)}}@keyframes q18-reject{0%,100%{transform:translateX(0)}25%{transform:translateX(-4px)}75%{transform:translateX(4px)}}
  #q18RearBar{position:absolute;top:1.5%;right:16.5%;background:#071218f0;padding:.38em .72em;border-right:3px solid #38b6ff;border-radius:6px 0 0 6px;font-size:.86em;min-width:clamp(195px,18.5%,275px);max-width:26%;text-align:right;box-shadow:0 3px 12px #00000055}
  #q18RearBar[data-trend=closing]{border-right-color:#ff8a3d}#q18RearBar[data-trend=opening]{border-right-color:#48f5a8}#q18RearBar[data-trend=in_pit]{border-right-color:#94a3b8}
  #q18RearBar strong{display:block;color:#edf7f5;font-size:.98em}#q18RearBar small{display:block;color:#a9c2c7;font-size:.82em;margin-top:.1em}
  #q18SideBadge{position:absolute;top:52%;transform:translateY(-50%);padding:.42em .88em;background:#2e1114f2;border:2px solid #ff6b57;border-radius:6px;color:#ffe4df;font-size:1.02em;letter-spacing:.03em;box-shadow:0 4px 18px #00000077}
  #q18SideBadge[data-side=left]{left:3.2%;border-left:5px solid #ff4d4f}#q18SideBadge[data-side=right]{right:3.2%;border-right:5px solid #ff4d4f}#q18SideBadge[data-side=center]{left:50%;transform:translate(-50%,-50%)}
  #q18PitHint{color:#b7d9e3;font-size:.82em;margin-top:.25em;padding-top:.22em;border-top:1px dashed #2a4754}
  #q14Rank{position:absolute;top:17.5%;right:1.3%;background:#071218e8;padding:.4em .65em;border-right:2px solid #64867d;font-size:.85em;width:clamp(132px,14%,195px)}#q14Rank div{display:flex;gap:.5em;padding:.08em .2em}#q14Rank .mine{color:#fff4ce;background:#2b4441;border-left:3px solid #ffe096}#q14Rank .rank-change{background:#155d4e;outline:2px solid #9affda;color:white}#q14Rank i{height:.5em;width:.5em;border-radius:50%;display:inline-block;align-self:center}#q17RankReadout{color:#9df4d3;border-bottom:1px solid #365953;margin-bottom:.2em}
  #q14Highlight{position:absolute;left:35%;right:18%;bottom:2.8%;text-align:center;background:#071218d9;padding:.3em;color:#fae6bb;font-size:.98em}#q14Controls{position:absolute;left:1.3%;bottom:1.2%;font-size:.77em;color:#c1cece;background:#071218c8;padding:.24em .5em;border-radius:3px}
#q17Routes{position:absolute;left:50%;top:17.5%;transform:translateX(-50%);width:min(520px,42%);background:#06141af0;padding:.45em .65em;box-sizing:border-box;border:1px solid #4f746d;border-radius:6px}#q17Routes header{font-size:.82em;color:#b2c8c9;display:flex;justify-content:space-between}#q17Routes .route-grid{display:grid;grid-template-columns:1fr 1fr 1fr;gap:.45em;margin-top:.25em}#q17Routes .route{padding:.32em .5em;border-left:4px solid #ff4d4f;background:#142128;border-radius:3px}#q17Routes .route[data-side=middle]{border-color:#f8fafc}#q17Routes .route[data-side=outer]{border-color:#38b6ff}#q17Routes .route strong{display:block;color:#ff8587;font-size:.92em}#q17Routes .route[data-side=middle] strong{color:#f8fafc}#q17Routes .route[data-side=outer] strong{color:#66ccff}#q17Routes .route[data-risk=narrow]{border-color:#ff922b;background:#3a200d;color:#ffe0ba}#q17Routes .route[data-risk=blocked]{border-color:#8c96a0;background:#1b2025;color:#9aa4ae;opacity:.76}#q17Routes .route[data-risk=blocked] strong{color:#b0bac4}#q17Routes .route small{display:block;font-size:.79em}#q17Routes .route.selected{outline:2px solid #ffd24c;background:#1e313b}#q17RouteStatus{margin-top:.28em;color:#b9fced;font-size:.87em}#q17RouteStatus[data-risk=blocked]{color:#ff8587}#q17RouteStatus[data-risk=narrow]{color:#ffb967}
  #q17Routes[data-collapsed=true]{width:min(380px,35%);padding:.42em .72em;border-color:#ffd24c;background:#081822f4}
  #q17Routes[data-collapsed=true][data-blocked=true]{border-color:#ff6b57;background:#261012f4}
  #q17Routes .commit-head{display:flex;justify-content:space-between;align-items:baseline;gap:.6em}
  #q17Routes .commit-head strong{font-size:1.06em;color:#fff4ce}
  #q17Routes[data-blocked=true] .commit-head strong{color:#ffb4a8}
  #q17Routes .commit-prog{height:4px;background:#1d303a;border-radius:2px;overflow:hidden;margin:.3em 0 .22em}
  #q17Routes .commit-prog i{display:block;height:100%;background:#ffd24c;transition:width .06s linear}
  #q17Routes[data-blocked=true] .commit-prog i{background:#ff4d4f}
  #q17Outcome{position:absolute;left:50%;bottom:20%;transform:translateX(-50%);width:min(560px,52%);background:#082019f4;border-left:5px solid #ffd24c;padding:.55em .95em;text-align:center;box-sizing:border-box;border-radius:4px}#q17Outcome[data-success=false]{background:#351610f4;border-color:#ff4d4f;color:#ffd4c7}#q17Outcome[data-tone=neutral]{background:#10222cf4;border-color:#64b5f6;color:#d8eef7}#q17Outcome strong{font-size:1.22em;display:block}#q17Outcome small{display:block;color:inherit;font-size:.86em}
  @media(max-width:820px){#q14Card{width:248px;font-size:11px}#q14Rank{width:118px;font-size:10px}#q16Duel{width:min(440px,68%);bottom:8%;font-size:11px}#q17Routes{width:68%;top:22%;font-size:11px}#q14Controls{font-size:10px}#q17Outcome{font-size:11px;bottom:22%;width:64%}}
  /* R4: one driving decision surface; legacy timing and diagnostic cards stay off-road. */
  #q16Duel,#q17Outcome,#q16Feedback,#q16Ready,#q16Strategy,#q16Lights,#q16Warning,#q14Highlight,#q18BeatBanner,#q18SideBadge{display:none!important}
  #q14Card{width:clamp(260px,25%,345px)}
  #q17Routes,#q17Routes[data-collapsed=true]{width:min(520px,42%);top:17.5%;padding:.55em .75em}
  #q17Routes .commit-head small{color:#a9c2c7}#q17Routes .route strong{white-space:normal}
  #q17Routes kbd{display:inline-block;padding:0 .28em;border:1px solid #64867d;border-radius:3px;background:#23383e;color:#fff;font:inherit;margin-right:.22em}
  #q18TimingSignal{font-size:.82em;color:#ffe3a4;margin-top:.28em;border-top:1px solid #315258;padding-top:.2em}
  #q17Routes[data-phase=facts]{border-color:#4c6873;background:#07141be8}#q17Routes[data-phase=result]{border-color:#d6bb74}
  #q18ZoneBar{top:1.6%;min-width:0;max-width:37%;padding:.22em .6em;border-bottom-width:1px;box-shadow:none}#q18ZoneBar strong{font-size:.86em}#q18ZoneBar small{font-size:.78em}
  #q18RearBar{right:18.5%;width:24%;max-width:24%;min-width:0;box-sizing:border-box}#q14Rank{top:24%}
  #q18PitBar{top:auto;bottom:8%;max-width:45%;font-size:.84em}
  #q18KeyBar{max-width:29%;bottom:5.2%;font-size:.84em}
  #q14Controls{max-width:95%;font-size:.72em}
  @media(max-width:820px){#q14Card{width:32%;min-width:190px;font-size:10px}#q18RearBar{max-width:30%;font-size:10px}#q17Routes,#q17Routes[data-collapsed=true]{width:60%;top:23%;font-size:11px}#q14Rank{top:23%;width:105px;font-size:9px}#q18ZoneBar{top:14%;max-width:58%;font-size:10px}#q18PitBar{max-width:64%;bottom:10%}}
  @media(prefers-reduced-motion:reduce){#q14Overlay.q16-threat:after,#q18PitBar[data-kind=warn]{animation:none}}
  /* Q18 R5: World / Car-side / Screen-edge Projection & Decluttered Critical Chain */
  #q18WorldLayer{position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:22}
  .q18-wtag{position:absolute;transform:translate(-50%,-100%);padding:.24em .56em;border-radius:5px;background:#07141ce8;border:1.5px solid #598594;color:#edf7f5;font-size:.82em;line-height:1.28;white-space:nowrap;box-shadow:0 3px 12px #00000080;max-width:250px}
  .q18-wtag strong{display:block;font-size:1.02em;letter-spacing:.01em}
  .q18-wtag small{display:block;font-size:.86em;color:#b8d5dc}
  .q18-wtag[data-kind=rival_front]{border-color:#38e8c6;border-left-width:4px}
  .q18-wtag[data-kind=rival_rear]{border-color:#ff6b57;border-left-width:4px;background:#260f12ee;color:#ffe6e1}
  .q18-wtag[data-kind=alongside]{border-color:#ffb84d;border-width:2px;background:#2b1a09f2;color:#fff2d6}
  .q18-wtag[data-kind=exec]{border-color:#d5dedf;border-left-width:4px;background:#091a24ee;transform:translate(-50%,-120%)}
  .q18-wtag[data-kind=edge]{transform:translate(-50%,-50%);border-style:dashed;border-width:2px;padding:.28em .62em}
  .q18-wtag[data-edge=bottom]{transform:translate(-50%,-100%)}
  .q18-wtag[data-edge=top]{transform:translate(-50%,0)}
  .q18-wtag[data-edge=left]{transform:translate(0,-50%)}
  .q18-wtag[data-edge=right]{transform:translate(-100%,-50%)}
  .q18-wtag[data-dir=left]{border-left-style:solid;border-left-width:4px}
  .q18-wtag[data-dir=right]{border-right-style:solid;border-right-width:4px}
  #q14Overlay.q18-r5-a #q14Card,#q14Overlay.q18-r5-b #q14Card{width:clamp(210px,19%,265px);opacity:.78;padding:.38em .6em;font-size:.86em;border-left-width:2px}
  #q14Overlay.q18-r5-a #q18RearBar,#q14Overlay.q18-r5-b #q18RearBar{opacity:.74;font-size:.78em;right:15.5%;width:20%;max-width:225px;padding:.28em .52em}
  #q14Overlay.q18-r5-a #q14Rank,#q14Overlay.q18-r5-b #q14Rank{opacity:.74;font-size:.78em;width:clamp(112px,11.5%,160px);top:18%}
  #q14Overlay.q18-r5-a #q17Routes,#q14Overlay.q18-r5-b #q17Routes{top:auto;bottom:6.2%;width:min(540px,54%);padding:.46em .72em;background:#06131be8}
  #q14Overlay.q18-r5-b #q17Routes .route[data-dir=left]{border-left:5px solid #38e8c6;border-right:1px solid #245753;background:#0a2224}
  #q14Overlay.q18-r5-b #q17Routes .route[data-dir=left] strong{color:#7ff8e0}
  #q14Overlay.q18-r5-b #q17Routes .route[data-dir=right]{border-left:5px dashed #ff9f43;border-right:4px solid #ff9f43;background:#261a0c}
  #q14Overlay.q18-r5-b #q17Routes .route[data-dir=right] strong{color:#ffc482}
  #q14Overlay.q18-r5-b #q17Routes[data-phase=facts]{bottom:6.2%;width:min(390px,42%);padding:.34em .62em;opacity:.92}
  #q14Overlay.q18-r5-b #q17Routes[data-phase=result]{border-color:#d6bb74}
  #q14Overlay.q18-r5-b #q17Routes[data-tone=fail]{border-color:#ff6b57;background:#261012ee}
  #q14Overlay.q18-r5-b #q17Routes[data-tone=neutral]{border-color:#64b5f6;background:#0d1f2bee}
  #q14Overlay.q18-r5-b #q17Routes[data-tone=win]{border-color:#38e8c6;background:#08241fee}
  #q14Overlay.q18-r5-b #q18TimingSignal{display:none!important}
  #q14Overlay.q18-r5-a #q18KeyBar,#q14Overlay.q18-r5-b #q18KeyBar{bottom:17.5%;max-width:34%}
  #q14Overlay.q18-r5-b #q14Controls{font-size:.74em;opacity:.86}
  `;document.head.appendChild(style);
  const el=document.createElement('section');el.id='q14Overlay';el.hidden=true;el.setAttribute('aria-label','Q18 竞速策略与超车区间');
  el.innerHTML='<div id="q18WorldLayer" aria-hidden="true"></div><aside id="q14Card"><div id="q14Meta"></div><div id="q16Strategy"><div><b>↑ / ↓ 节奏</b>调速 · 看热态保胎</div><div><b>E 电推</b>独立手动电推 · 实时可视</div><div><b>J / 空格</b>区内发起进攻（提交可联动用电）</div></div><div id="q16Lights"><span id="q16Near"><i></i>区内车距</span><span id="q16Energy"><i></i>电推余量</span><span id="q16Gap"><i></i>可行路线</span></div><div id="q16Ready"></div><div id="q14Resources"></div><div id="q18BoostBox" data-state="ready"><div id="q18BoostHead"><span id="q18BoostLabel">[E] 电推就绪</span><span id="q18BoostSec"></span></div><div id="q18BoostTrack"><div id="q18BoostFill"></div></div></div><div id="q18PitHint" hidden></div><div id="q16Feedback" role="status" aria-live="polite" hidden></div></aside><aside id="q18RearBar" aria-label="后方态势"></aside><aside id="q14Rank" aria-label="实时名次"></aside><div id="q18SideBadge" role="alert" hidden></div><div id="q18ZoneBar" hidden></div><div id="q18PitBar" role="status" aria-live="polite" hidden></div><div id="q16Warning" role="alert" hidden></div><section id="q17Routes" aria-label="驾驶交锋主卡" role="status" aria-live="polite" hidden><div id="q18MainCard"></div></section><div id="q18BeatBanner" hidden></div><section id="q16Duel" hidden><strong id="q14Title"></strong><div id="q14Timing" role="progressbar" aria-label="实际可见墙钟，金带 Perfect"><span id="q14Band">Perfect</span><i id="q14Cursor"></i></div><div id="q16TimingReadout"></div><div id="q14Keys">A / ← 内线　J / 空格 中线　D / → 外线</div></section><div id="q17Outcome" role="status" aria-live="polite" hidden></div><div id="q14Highlight" role="status" hidden></div><div id="q18KeyBar" role="status" aria-live="polite" hidden></div><div id="q14Controls">↑↓ 节奏 · E 电推 · 1/2/3 换胎 · 0 取消 · V 视角 · H 反馈 · F10 复盘</div>';
  $('stage').appendChild(el);
 }

 // Q18 零沉默按键即时回执（按键后 < 10ms 内触发，确保 50–100ms 指标稳过）
 function describeKeyFeedback(info){
  const code=info.code, ok=info.outcome==='accepted', r=info.reason||'', run=env&&env.run, p=run&&run.player&&run.player();
  if(code==='KeyV')return {ok:true,text:'V 视角切换 → '+(info.viewName||'已切换')};
  if(code==='ArrowUp'||code==='ArrowDown'){
   if(ok){const nm=({pace_save:'保胎',pace_std:'标准',pace_push:'进攻'})[r]||r;return {ok:true,text:(code==='ArrowUp'?'↑':'↓')+' 节奏 → '+nm};}
   if(r==='pace_limit')return {ok:false,text:code==='ArrowUp'?'已在最激进档（进攻）':'已在最省胎档（保胎）'};
   return {ok:false,text:'当前无法调节节奏'};
  }
  const S12=run&&run.r11&&run.r11.r12?run.r11:null;
  if(S12&&(code==='KeyE'||code==='ShiftLeft'||code==='ShiftRight')){   // Q18 R12.2: R12 accepts every E edge ('r11'); the real outcome is S.lastE, set by this very keydown
   const e=S12.lastE&&S12.lastE.k===run.k?S12.lastE.kind:null,need=Math.round(100*((M2.Q18R12&&M2.Q18R12.eMinFrac)||0.15)),pc=p&&p.en&&p.en.cap>0?Math.round(100*p.en.E/p.en.cap):null;
   if(e==='on')return {ok:true,text:'⚡ 电推已激活 · 2.5 秒'};
   if(e==='ot')return {ok:true,text:'⚡ OVERTAKE 超车电推已激活 · 2.5 秒'};
   if(e==='hold')return {ok:true,text:'电推进行中（余 '+Math.max(0,S12.pulseUntil-run.t).toFixed(1)+'s，无需重按）'};
   if(e==='cancel')return {ok:true,text:'■ 电推已提前关断'};
   if(e==='deny')return {ok:false,text:'电量不足'+(pc!=null?' '+pc+'%':'')+'（需 ≥ '+need+'%）'};
   return {ok:false,text:'当前阶段不可用电推'};
  }
  if(code==='KeyE'){
    if(ok)return {ok:true,text:r==='en_ot_pause'?'E 电推已暂停':'⚡ E 电推已激活！加速推进中'};
   if(r==='ot_on'||r==='q18_boost_active')return {ok:false,text:'电推正在激活中'};
   if(r==='ot_cooldown'||r==='q18_boost_cool'){const left=p&&Number.isFinite(p.q18BoostCoolUntilT)?Math.max(0,p.q18BoostCoolUntilT-run.t):0;return {ok:false,text:'电推冷却中（余 '+left.toFixed(1)+'s）'};}
   if(r==='ot_low_energy'||r==='q18_boost_low_energy')return {ok:false,text:'电量不足（需 ≥ 20%）'};
   if(r==='en_ot_empty'||r==='ot_not_ready')return {ok:false,text:'电推不可用（电量不足或条件未满足）'};
   return {ok:false,text:'当前不可启用电推'};
  }
  if(['Digit1','Digit2','Digit3','Digit4','Digit5'].includes(code)){
   const map={Digit1:'红·软胎',Digit2:'黄·中胎',Digit3:'白·硬胎',Digit4:'绿·半雨胎',Digit5:'蓝·全雨胎'};
   const lap=run&&p?Math.max(1,run.lapOf(p)||1):null;
   if(ok)return {ok:true,text:'已预约'+(lap?'第 '+lap+' 圈':'本圈')+'进站 → 换 ['+map[code]+']（按 0 取消）'};
   return {ok:false,text:r==='in_pit'?'已在维修区内':'当前状态无法预约进站'};
  }
  if(code==='Digit0'){
   if(ok)return {ok:true,text:'已取消进站'};
   if(r==='pit_no_req')return {ok:false,text:'当前无待取消进站'};
   return {ok:false,text:'无法取消进站'};
  }
  if(code==='KeyJ'||code==='Space'){
   if(run&&run.spec&&run.spec.q18_r5==='B'){
    return {ok:false,text:'直接按 A/← 向左 或 D/→ 向右；不按保线；E 为电推'};
   }
   if(ok)return {ok:true,text:r==='q11_perfect'||r==='q11_good'||r==='q17_middle_commit'?'已选 · 中路路线，车体开始执行':'已开启选线 · 按 [A] / [J] / [D] 提交'};
   const why=run&&run.q11&&run.q11.q16&&run.q11.q16.ready&&run.q11.q16.ready.reasonText;
   return {ok:false,text:why||'条件未满足，暂不可发起进攻'};
  }
  if(['KeyA','ArrowLeft','KeyD','ArrowRight'].includes(code)){
   const isL=code==='KeyA'||code==='ArrowLeft';
   const act=run&&run.q11&&run.q11.active;
   if(run&&run.spec&&run.spec.q18_r5==='B'){
    if(ok){
     const lbl=(act&&act.q18r5Label)||(isL?'向左切线':'向右切线');
     return {ok:true,text:(isL?'◀ ':'▶ ')+'已提交 · '+lbl+'，车体开始变线'};
    }
    const why=run&&run.q11&&run.q11.q16&&run.q11.q16.feedback&&run.q11.q16.feedback.reasonText;
    return {ok:false,text:why||(isL?'左侧当前不可提交 · 未执行':'右侧当前不可提交 · 未执行')};
   }
   const rObj=act&&act.q15&&act.q15.routes&&act.q15.routes[act.choice];
   const lbl=rObj&&rObj.label?(rObj.label+(rObj.screenSide?'（'+rObj.screenSide+'）':'')):(isL?'内线':'外线');
   if(ok)return {ok:true,text:'已选 · '+lbl+'，车体开始执行'};
   const why=run&&run.q11&&run.q11.q16&&run.q11.q16.feedback&&run.q11.q16.feedback.reasonText;
   return {ok:false,text:why||'当前无激活选线窗'};
  }
  if(code==='KeyH'){
   return {ok:true,text:'H 强化反馈 → '+(info.enhanced?'已开启（三档视觉）':'已关闭（基础清晰模式）')};
  }
  return null;
 }

 function onKeyFeedback(info){
  if(!info)return;
  const now=typeof performance!=='undefined'?performance.now():Date.now();
  const parsed=info.text?{ok:!!info.ok,text:info.text}:describeKeyFeedback(info);
  if(!parsed)return;
  const latencyMs=Number.isFinite(info.wallMs)?Math.max(0,now-info.wallMs):0;
  keyFb={code:info.code,ok:parsed.ok,text:parsed.text,wallMs:now,untilWall:now+(parsed.ok?1600:1200),latencyMs};
  keyFbLog.push(Object.assign({},keyFb));if(keyFbLog.length>80)keyFbLog.shift();
  const bar=$('q18KeyBar');
  if(bar){
   const isR5B=!!(env&&env.run&&env.run.spec&&env.run.spec.q18_r5==='B');
   const routeSuccess=!isR5B&&parsed.ok&&['KeyJ','Space','KeyA','KeyD','ArrowLeft','ArrowRight'].includes(info.code);
   keyFb.suppressed=routeSuccess;bar.hidden=routeSuccess;bar.dataset.ok=String(parsed.ok);bar.dataset.code=String(info.code||'');
   bar.textContent=(parsed.ok?'✓ ':'✕ ')+parsed.text;
   bar.style.animation='none';void bar.offsetWidth;bar.style.animation='';
  }
  if(env&&env.extra&&env.extra.tone&&env.extra.tone.q18Key)env.extra.tone.q18Key(parsed.ok);
 }

 function timing(now){
  if(!env||!episode)return;
  const e=episode,paused=env.run.phase==='PAUSED',elapsed=e.firstVisibleWall==null?0:Math.max(0,(paused?e.pauseAt||now:now)-e.firstVisibleWall-e.pauseMs),left=Math.max(0,e.durationMs-elapsed),visible=e.status==='open'&&left>0&&!paused;
  const phase=elapsed<e.perfectLoMs?'before':elapsed<=e.perfectHiMs?'perfect':left>0?'after':'expired';
  e.elapsedMs=elapsed;e.remainingMs=left;e.phase=phase;e.visible=visible;
  if(e.status==='open'&&left<=0){e.status='expired_no_input';e.hiddenWall=now;feedback={text:e.kind==='defend'?'未切线 · 保持原路线继续行驶':'窗口过期 · 未输入，保持节奏',reason:'expired_no_input',startWall:now,untilWall:now+1400,source:'visible_wall_expiry'};}
  const card=$('q16Duel'),bar=$('q14Timing');card.hidden=true;bar.dataset.phase=phase;bar.dataset.windowId=String(e.id);bar.dataset.elapsedWallMs=elapsed.toFixed(1);bar.dataset.remainingWallMs=left.toFixed(1);bar.dataset.firstVisibleWallMs=e.firstVisibleWall==null?'':e.firstVisibleWall.toFixed(1);bar.dataset.presentationPending=String(e.firstVisibleWall==null);bar.dataset.durationWallMs=e.durationMs.toFixed(1);bar.dataset.status=e.status;bar.dataset.visible=String(visible);bar.dataset.perfectLoWallMs=e.perfectLoMs.toFixed(1);bar.dataset.perfectHiWallMs=e.perfectHiMs.toFixed(1);bar.setAttribute('aria-valuenow',(elapsed/1000).toFixed(2));bar.setAttribute('aria-valuemax',(e.durationMs/1000).toFixed(2));
  card.dataset.compact='true';
  const signal=$('q18TimingSignal');if(signal){signal.hidden=!visible||drivingPhase!=='options';signal.textContent=phase==='perfect'?'时机：金带内':phase==='before'?'时机：金带前':'时机：金带后';signal.dataset.phase=phase;}
  $('q14Cursor').style.left=clamp(elapsed/e.durationMs)*100+'%';
  text('q16TimingReadout','余 '+(left/1000).toFixed(2)+' 墙秒 · '+(phase==='perfect'?'Perfect 金带内':phase==='before'?'金带前 · 等时机':'金带后')+' · '+e.scale.toFixed(2)+'×');
 }

 function refresh(now){
  if(!env)return;timing(now);
  if(warning){warning.elapsedWallMs=warning.firstVisibleWall==null?0:Math.max(0,(warning.pauseAt||now)-warning.firstVisibleWall-(warning.pauseMs||0));warning.visible=!!(env.run.q11&&env.run.q11.q16&&env.run.q11.q16.warning);const node=$('q16Warning');node.dataset.elapsedWallMs=warning.elapsedWallMs.toFixed(1);node.dataset.remainingWallMs=Math.max(0,warning.durationMs-warning.elapsedWallMs).toFixed(1);node.dataset.durationWallMs=String(warning.durationMs);if(!warning.visible&&(!episode||episode.kind!=='defend'||!episode.visible)){node.hidden=true;$('q14Overlay').classList.remove('q16-threat');}}
  if(episode&&episode.kind==='defend'&&!episode.visible&&!(warning&&warning.visible)){$('q16Warning').hidden=true;$('q14Overlay').classList.remove('q16-threat');}
  const f=$('q16Feedback');f.hidden=true;if(!f.hidden)text('q16Feedback',feedback.text);
  const o=$('q17Outcome');o.hidden=true;if(!o.hidden){o.dataset.success=String(outcome.success);o.dataset.tone=outcome.tone||(outcome.success?'win':'fail');o.dataset.source=outcome.source;o.dataset.windowId=String(outcome.windowId);o.innerHTML='<strong>'+esc(outcome.title)+'</strong><small>'+esc(outcome.text)+'</small>';}
  const kb=$('q18KeyBar');if(kb)kb.hidden=!(keyFb&&!keyFb.suppressed&&now<keyFb.untilWall);
  const zb=$('q18ZoneBar');if(zb)zb.hidden=!(zoneBanner&&now<zoneBanner.untilWall);
  if(model){model.feedback=feedback&&now<feedback.untilWall?Object.assign({},feedback):null;model.outcome=outcome&&now<outcome.untilWall?Object.assign({},outcome):null;model.timing=episode?Object.assign({},episode):null;model.history=history.map(e=>Object.assign({},e));model.warning=warning?Object.assign({},warning):null;model.keyFeedback=keyFb&&now<keyFb.untilWall?Object.assign({},keyFb):null;model.keyFeedbackLog=keyFbLog.slice();}
 }

 function routeRisk(plan,side){
  const P=plan.q15||{},R=plan.routes&&plan.routes[side]||P.routes&&P.routes[side]||{},nativeRisk=R.risk||P.risk&&P.risk[side]||plan.q17&&plan.q17.risk||{},raw=typeof nativeRisk==='string'?{level:nativeRisk}:nativeRisk;
  const blocked=R.safe===false||R.previewStatus==='blocked'||plan.choice===side&&(P.blocked||plan.q15Blocked)||raw.blocked===true||raw.level==='blocked';
  const narrow=!blocked&&(raw.narrow===true||['narrow','high','medium'].includes(raw.level)||R.narrow===true),level=blocked?'blocked':narrow?'narrow':'clear';
  return {level,nativeLevel:raw.level||null,source:'native_route_fields',reason:R.riskLabel||raw.reasonText||raw.text||raw.reason||(R.riskReasons||[]).join(' / ')||P.blockedReason||'',clearanceM:Number.isFinite(raw.clearanceM)?raw.clearanceM:Number.isFinite(raw.gapM)?raw.gapM:null,raw};
 }

 function routes(plan,now,tone){
  const el=$('q17Routes'),q11=env.run.q11||{},ready=q11.q16&&q11.q16.ready||{};
  let card=$('q18MainCard');
  if(!card&&el){card=document.createElement('div');card.id='q18MainCard';el.appendChild(card);}
  const r5=env.r5, r5Var=env.run&&env.run.spec&&env.run.spec.q18_r5||null;
  const isR5A=r5Var==='A', isR5B=r5Var==='B';
  if(isR5B&&r5){
   const sit=r5.situation, cand=r5.candidates, mot=r5.motion;
   const active=!!q11.active, open=!!(q11.window&&q11.window.kind==='defend');
   const alongside=!!(r5.factSource&&r5.factSource.nearby&&r5.factSource.nearby.alongside);
   const warn=!!(q11.q16&&q11.q16.warning);
   // Immediate threat, alongside, open defend, or active execution ALWAYS preempts stale outcomes.
   if(active||open||warn||alongside){outcome=null;}
   const result=outcome&&now<outcome.untilWall&&!active&&!open&&!warn&&!alongside?outcome:null;
   const interrupted=!!(mot&&mot.blocked);
   el.dataset.windowId=active?String(q11.active.id):open?String(q11.window.id):'';
   el.dataset.committed=String(active);
   el.dataset.choice=mot?(mot.trackSide||mot.choice||''):'';
   el.dataset.availCount=String(cand.availCount||0);
   el.dataset.collapsed=String(active||alongside||!!result||!sit.canActNow);
   el.dataset.blocked=String(interrupted);
   el.dataset.tone=result?(result.tone||'neutral'):'';
   let phase='facts',html='',showCard=true,showsNearFact=false;
   if(active&&mot){
    phase=alongside?'holding':'selected';
    showsNearFact=alongside;
    const dirBadge=mot.trackSide==='left'?'◀ 赛道左':mot.trackSide==='right'?'▶ 赛道右':'执行';
    const latMove=Math.abs(mot.playerLatDeltaM)>=0.15?('横移 '+(mot.playerLatDeltaM>0?'左 ':'右 ')+Math.abs(mot.playerLatDeltaM).toFixed(1)+'m'):'开始切入';
    const gapMove=Number.isFinite(mot.gapDeltaM)&&Math.abs(mot.gapDeltaM)>=0.25?(' · 车距'+(mot.gapDeltaM<0?'缩进 ':'拉开 ')+Math.abs(mot.gapDeltaM).toFixed(1)+'m'):'';
    const sub=interrupted?(mot.blockedReason==='third_car'?'第三车占住走廊 · 安全中止':'走廊收窄 · 安全收手'):alongside?'已并排 · 系统自动保持线路，不再切线':mot.avoiding?'动态净空避让中':(latMove+gapMove+(mot.lateBrakeActive?' · 稍晚收油':''));
    html='<div class="commit-head"><strong>'+esc(dirBadge+' · '+mot.label)+'</strong><small>'+esc(interrupted?'安全收手':alongside?'并排保线':'执行中')+'</small></div><div id="q17RouteStatus" data-risk="'+(interrupted?'blocked':'clear')+'">'+esc(sub)+'</div>';
   }else if(alongside){
    phase='holding';showsNearFact=true;
    html='<div class="commit-head"><strong>'+esc(sit.headline)+'</strong><small>安全约束</small></div><div id="q17RouteStatus">'+esc(sit.subline)+'</div>';
   }else if(sit.canActNow&&cand.options.length){
    phase='options';
    const isDef=sit.kind==='defend';
    const headerLeft=isDef?'防守决策 · 选侧或保线':(sit.kind==='counter'?'反击路线 · 直接提交':'可选路线 · 直接提交');
    const headerRight=(sit.target?((sit.target.pos?'P'+sit.target.pos+' ':'')+sit.target.name+' · '+sit.target.actualDistanceM.toFixed(1)+'m'):(cand.options.length+' 条可行线'));
    html='<header><span>'+esc(headerLeft)+'</span><span>'+esc(headerRight)+'</span></header><div class="route-grid" style="grid-template-columns:repeat('+cand.options.length+',1fr)">';
    for(const opt of cand.options){
     const riskLvl=opt.risk==='high'||opt.risk==='medium'?'narrow':'clear';
     html+='<div class="route" data-dir="'+opt.trackSide+'" data-side="'+opt.underlyingSide+'" data-risk="'+riskLvl+'"><strong><kbd>'+esc(opt.keyHint)+'</kbd>'+esc(opt.shortLabel)+'</strong><small>'+esc(opt.tradeoff)+'</small></div>';
     if(riskLvl!=='clear'&&tone&&tone.q17Risk){const wid=q11.window?q11.window.id:('r5_'+sit.targetId);const k='risk:'+wid+':'+opt.trackSide+':'+riskLvl;if(!heard.has(k)){heard.add(k);tone.q17Risk({windowId:wid,side:opt.underlyingSide,level:riskLvl,reason:opt.tradeoff,source:'native_route_fields'});}}
    }
    html+='</div><div id="q17RouteStatus">'+esc(cand.doNothingMeaning)+'</div>';
   }else if(warn){
    phase='facts';showsNearFact=true;
    html='<div class="commit-head"><strong>'+esc(sit.headline)+'</strong><small>防守观察</small></div><div id="q17RouteStatus">'+esc(sit.subline)+'</div>';
   }else if(result){
    phase='result';
    html='<div class="commit-head"><strong>'+esc(result.title)+'</strong><small>结果</small></div><div id="q17RouteStatus">'+esc(result.diagnostic||result.text)+'</div>';
   }else if(sit.mode==='observe'&&sit.target){
    phase='facts';showsNearFact=true;
    html='<div class="commit-head"><strong>'+esc(sit.headline)+'</strong><small>观察</small></div><div id="q17RouteStatus">'+esc(sit.subline)+'</div>';
   }else{
    showCard=false;
   }
   if(M2.r7Juice&&M2.r7Juice.active()&&(phase==='facts'||phase==='options'))showCard=false;   // Q18 R7：情报卡由 R7 的三选一卡与定力环取代（不剧透空当）
   drivingPhase=phase;el.hidden=!showCard;el.dataset.phase=phase;
   if(card){card.hidden=!showCard;card.dataset.phase=phase;card.innerHTML=html;}
   return {windowId:active?q11.active.id:open?q11.window.id:null,active,choice:mot?mot.trackSide:null,progress:mot?mot.progress:0,availCount:cand.availCount||0,collapsed:active||alongside||!!result||!sit.canActNow,blocked:interrupted,validSides:cand.options.map(o=>o.trackSide),phase,holding:phase==='holding',showsNearFact,r5Variant:'B',keys:cand.keys,source:'q18_r5_authority'};
  }
  const authority=env.authority;
  const active=!!(plan&&plan===q11.active),P=plan&&plan.q15||{},rawRoutes=authority?authority.routes||{}:plan&&(plan.routes||P.routes)||{};
  const states=Object.fromEntries(['inner','middle','outer'].map(side=>[side,routeRisk({routes:rawRoutes},side)]));
  const validSides=authority?(authority.choices||[]).filter(side=>rawRoutes[side]&&rawRoutes[side].selectable===true):['inner','middle','outer'].filter(side=>rawRoutes[side]&&rawRoutes[side].present!==false&&rawRoutes[side].safe===true&&states[side].level!=='blocked');
  const open=!!(plan&&plan===q11.window),choice=active?plan.choice:null,isDefend=!!(plan&&plan.kind==='defend');
  const alongside=!!(authority&&(authority.automaticHold===true||authority.nearby&&authority.nearby.alongside===true));
  const aCars=authority&&authority.nearby&&authority.nearby.alongsideCars||[];
  const hasLeft=aCars.some(x=>x.side==='left'),hasRight=aCars.some(x=>x.side==='right');
  const alongsideTitle=hasLeft&&hasRight?'左右并排 · 保持线路':hasLeft?'左侧并排 · 保持线路':hasRight?'右侧并排 · 保持线路':'已并排 · 保持线路';
  const interrupted=!!(active&&(plan.q17&&plan.q17.phase==='blocked'||plan.q15Blocked));
  const warnNow=!!(q11.q16&&q11.q16.warning);
  if(isR5A&&(active||open||warnNow||alongside)){outcome=null;}
  const result=outcome&&now<outcome.untilWall&&!active&&!open&&(!isR5A||(!warnNow&&!alongside))?outcome:null;
  el.dataset.windowId=plan?String(plan.id):'';el.dataset.committed=String(active);el.dataset.choice=choice||'';
  el.dataset.availCount=String(validSides.length);el.dataset.collapsed=String(active||alongside||!!result);el.dataset.blocked=String(interrupted);
  let phase='facts',html='',status='',showCard=true,showsNearFact=false;
  if(active&&choice){
   phase=alongside?'holding':'selected';
   showsNearFact=alongside;
   const R=rawRoutes[choice]||{},label=R.label||({inner:'内线',middle:'中路',outer:'外线'})[choice];
   status=interrupted?'安全保护中止原路线':plan.q18Avoid&&env.run.t<plan.q18Avoid.untilT?'安全避让中':phase==='holding'?'系统自动保持线路 · 不再选线':isDefend?'正在执行占位':'正在执行原选路线';
   html='<div class="commit-head"><strong>'+esc('已选 · '+label)+'</strong><small>'+esc(interrupted?'执行中止':phase==='holding'?alongsideTitle:'执行中')+'</small></div><div id="q17RouteStatus" data-risk="'+(interrupted?'blocked':'clear')+'">'+esc(status)+'</div>';
  }else if(result){
   phase='result';
   const rText=isR5A&&result.diagnostic?(result.text+' · '+result.diagnostic):result.text;
   html='<div class="commit-head"><strong>'+esc(result.title)+'</strong><small>结算</small></div><div id="q17RouteStatus">'+esc(rText)+'</div>';
  }else if(alongside){
   phase='holding';showsNearFact=true;status='系统自动保持线路 · 不再选线';html='<div class="commit-head"><strong>'+esc(alongsideTitle)+'</strong></div><div id="q17RouteStatus">'+esc(status)+'</div>';
  }else if(open&&validSides.length){
   phase='options';html='<header><span>'+esc(isDefend?'防守可选':'进攻可选')+'</span><span>'+validSides.length+' 条可行路线</span></header><div class="route-grid" style="grid-template-columns:repeat('+validSides.length+',1fr)">';
   const keyNames={KeyA:'A',ArrowLeft:'←',KeyJ:'J',Space:'空格',KeyD:'D',ArrowRight:'→'};
   const actionable=authority?authority.keys||{}:{KeyA:'inner',ArrowLeft:'inner',KeyJ:'middle',Space:'middle',KeyD:'outer',ArrowRight:'outer'};
   const held=env.run.Cs||{},hs=env.run.Hs||{},opener=q11.window&&q11.window.openKeyHeld;
   const keyTag=Object.fromEntries(validSides.map(side=>[side,Object.keys(actionable).filter(key=>actionable[key]===side&&key!==opener&&!held[key]&&!hs[key]).map(key=>env.extra.keys&&env.extra.keys[key]||keyNames[key]||key).join(' / ')]));
   for(const side of validSides){const R=rawRoutes[side],risk=states[side],label=R.actionTitle||R.label||side,tradeoff=R.tradeoff||R.actionSub||risk.reason||'';
    html+='<div class="route" data-side="'+side+'" data-risk="'+risk.level+'"><strong>'+(keyTag[side]?'<kbd>'+esc(keyTag[side])+'</kbd>':'')+esc(label)+(R.screenSide&&side!=='middle'?' · '+esc(R.screenSide):'')+'</strong>'+(tradeoff?'<small>'+esc(tradeoff)+'</small>':'')+'</div>';
    if(risk.level!=='clear'&&tone&&tone.q17Risk){const k='risk:'+plan.id+':'+side+':'+risk.level;if(!heard.has(k)){heard.add(k);tone.q17Risk({windowId:plan.id,side,level:risk.level,reason:risk.reason,source:'native_route_fields'});}}
   }
   html+='</div><div id="q17RouteStatus">'+(Object.values(keyTag).some(Boolean)?(isDefend?'不输入则保持原线':'按对应键提交路线'):'先松开按键，再提交路线')+'</div><div id="q18TimingSignal" hidden></div>';
  }else if(authority?authority.canOpen===true:ready.ready===true&&validSides.length&&!(q11.q16&&q11.q16.warning)){
   phase='available';const openKeys=authority?Object.keys(authority.keys||{}).filter(k=>authority.keys[k]==='open'&&!(env.run.Cs||{})[k]&&!(env.run.Hs||{})[k]):['KeyJ','Space'];
   const keyText=openKeys.map(k=>env.extra.keys&&env.extra.keys[k]||({KeyJ:'J',Space:'空格'})[k]||k).join(' / ');
   const pot=authority&&authority.potentialAvailRoutes?(' · 预计 '+authority.potentialAvailRoutes+' 条可行线'):'';
   html='<div class="commit-head"><strong>进攻可开启</strong></div><div id="q17RouteStatus">'+(keyText?'<kbd>'+esc(keyText)+'</kbd>开启选线后选择路线'+esc(pot):'先松开按键再开启选线')+'</div>';
  }else{
   const warn=q11.q16&&q11.q16.warning;
   const readFact=authority&&authority.readFact;
   if(warn){
    showsNearFact=true;
    const wf=authority&&authority.nearby&&authority.nearby.cars.find(x=>x.id===warn.targetId);
    const dir=wf?(wf.side==='left'?'左后':wf.side==='right'?'右后':'正后'):'后方';
    const dist=wf&&Number.isFinite(wf.actualDistanceM)?' · '+wf.actualDistanceM.toFixed(1)+'m':'';
    html='<div class="commit-head"><strong>'+esc(dir+'逼近')+'</strong><small>后车态势</small></div><div id="q17RouteStatus">防守尚未开放'+esc(dist)+'</div>';
   }else if(readFact){
    showsNearFact=true;
    const nf=authority&&authority.nearby&&authority.nearby.cars.find(x=>x.id===readFact.targetId);
    const dist=nf&&Number.isFinite(nf.actualDistanceM)?' · '+nf.actualDistanceM.toFixed(1)+'m':'';
    html='<div class="commit-head"><strong>'+esc(readFact.text)+'</strong><small>区外观察</small></div><div id="q17RouteStatus">当前区外 · 选线未授权'+esc(dist)+'</div>';
   }else if(open&&!validSides.length){
    html='<div class="commit-head"><strong>暂无可行路线</strong></div><div id="q17RouteStatus">当前无可提交的安全路线</div>';
   }else{
    showCard=false;
   }
  }
  drivingPhase=phase;el.hidden=!showCard;el.dataset.phase=phase;
  if(card){card.hidden=!showCard;card.dataset.phase=phase;card.innerHTML=html;}
  return {windowId:plan&&plan.id||null,active,choice,progress:active?P.progress||0:0,availCount:validSides.length,collapsed:active||alongside||!!result,blocked:interrupted,validSides,states,phase,holding:phase==='holding',showsNearFact,authorityVersion:authority&&authority.version||null,keys:authority&&authority.keys||{},source:'native_q15_plan'};
 }

  function updateBoostBox(p){
  const box=$('q18BoostBox'),lbl=$('q18BoostLabel'),sec=$('q18BoostSec'),fill=$('q18BoostFill');
  if(!box||!p)return;
  const en=p.en||{},pct=Math.round(clamp(Number.isFinite(en.pct)?en.pct:(en.cap>0?en.E/en.cap:0))*100);
  const active=!!(en.boostOn||en.otNow||(en.cr&&en.cr.on)||p.otOn>0);
  const left=Number.isFinite(en.boostLeft)&&en.boostLeft>0?en.boostLeft:(en.cr&&en.cr.on?en.cr.left:p.otOn||0);
  const dur=Number.isFinite(en.boostDur)&&en.boostDur>0?en.boostDur:3.0;
   const cool=Number.isFinite(en.coolLeft)?en.coolLeft:0, coolDur=Number.isFinite(en.coolDur)&&en.coolDur>0?en.coolDur:6.0;
   const minPct=env&&env.run&&env.run.r11&&env.run.r11.r12&&M2.Q18R12?Math.round(100*M2.Q18R12.eMinFrac):20;   // Q18 R12.2: R12 threshold is 15 % (legacy q17 E stays 20 %)
  if(active){
   const src=en.boostSource||'manual';
   box.dataset.state='active';box.dataset.source=src;
    const S12b=env&&env.run&&env.run.r11&&env.run.r11.r12?env.run.r11:null;
    lbl.textContent=src==='duel'?'⚡ 对决联动电推（耗电）':S12b&&S12b.pulseOT?'⚡ [E] OVERTAKE 超车电推中':'⚡ [E] 手动电推中';
   sec.textContent=left.toFixed(1)+'s';
   fill.style.width=Math.round(clamp(left/dur)*100)+'%';
  }else if(cool>0.05){
   box.dataset.state='cool';box.dataset.source='';lbl.textContent='[E] 电推冷却中';sec.textContent='余 '+cool.toFixed(1)+'s';
   fill.style.width=Math.round(clamp(1-cool/coolDur)*100)+'%';
  }else if(pct>=minPct||(en.cr&&en.cr.left>0.1)||p.otReady){
    box.dataset.state='ready';box.dataset.source='';lbl.textContent='[E] 手动电推就绪';sec.textContent='电量 '+pct+'%';
    fill.style.width=pct+'%';
   }else{
    box.dataset.state='low';box.dataset.source='';lbl.textContent='[E] 电量不足 (<'+minPct+'%)';sec.textContent=pct+'%';
   fill.style.width=pct+'%';
  }
 }

  function updatePitBar(run,p,now){
  const bar=$('q18PitBar');if(!bar||!p)return;
  if(p.pit){
   const toName=TYRE_LABEL[p.pit.to]||p.pit.to, left=Math.max(0,Number(p.pit.left)||0);
   bar.hidden=false;bar.dataset.kind='pit';
   bar.innerHTML='🔧 正在维修区换胎 → 新换 <b style="color:'+(TYRE_COL[p.pit.to]||'#fff')+'">['+esc(toName)+']</b> · 出站倒计时 <b>'+left.toFixed(1)+'s</b>';
   return;
  }
  if(p.pitReq){
   const toName=TYRE_LABEL[p.pitReq]||p.pitReq;
   const reqLap=Number.isFinite(p.pitEntryLap)?p.pitEntryLap:Math.max(1,run.lapOf(run.player())||1);
   bar.hidden=false;bar.dataset.kind='req';
   bar.innerHTML='✓ 已预约第 <b>'+reqLap+'</b> 圈进站 → 换 <b style="color:'+(TYRE_COL[p.pitReq]||'#fff')+'">['+esc(toName)+']</b>（按 <b>0</b> 取消）';
   return;
  }
  if(now<pitWarnUntil&&pitWarnText){
   bar.hidden=false;bar.dataset.kind='warn';
   bar.innerHTML='⚠ '+esc(pitWarnText);
   return;
  }
  // Q18-R2 P1: Restrained single pit-strategy hint ONLY when NOT wheel-to-wheel and when grounded in real race data.
  const q11=run.q11||{}, busyDuel=!!(q11.window||q11.active||(q11.q16&&q11.q16.warning));
  const rs=env&&env.snap&&env.snap.rearSituation;
  const wheelToWheel=busyDuel||!!(rs&&rs.nearestPhysical&&rs.nearestPhysical.distM<12)||!!(env&&env.snap&&env.snap.gapAhead&&env.snap.gapAhead.dist<12);
  if(!wheelToWheel){
   const lapsLeft=Math.max(0,(env.snap.laps||12)-(env.snap.lap||1));
   const maxStint=M2.STINT&&M2.STINT.maxLaps&&M2.STINT.maxLaps[p.tyre]||10;
   const usedLaps=p.tyreLaps||0, stintLeft=maxStint-usedLaps;
   let hint=null;
   if(env.snap.sc&&lapsLeft>=2&&usedLaps>=2){
    hint='安全车窗口：进站时间成本可能降低（按 1软 / 2中 / 3硬 手动预约）';
   }else if(stintLeft<=2&&lapsLeft>stintLeft){
    hint='胎龄临近上限（已用 '+usedLaps+'/'+maxStint+' 圈）：建议尽快手动按 1/2/3 预约进站';
   }else if(p.wear>=0.65&&lapsLeft>=2){
    hint='轮胎磨损较高（余 '+Math.round((1-p.wear)*100)+'%）：可考虑寻找干净空间进站换胎（按 1/2/3）';
   }
   if(hint){
    bar.hidden=false;bar.dataset.kind='hint';
    bar.innerHTML='💡 '+esc(hint);
    return;
   }
  }
  bar.hidden=true;
 }

 function updateRearHud(snap,p,suppressNear){
  const bar=$('q18RearBar'),badge=$('q18SideBadge');
  if(!bar||!p)return null;
  const rs=snap.rearSituation;
  if(!rs||rs.pos==null){bar.hidden=true;if(badge)badge.hidden=true;return null;}
  bar.hidden=false;
  const rb=rs.rankBehind, near=env.authority&&env.authority.nearby, fact=near&&near.nearest, np=env.authority?(fact?{id:fact.id,distM:fact.actualDistanceM,lonM:fact.gapM,side:fact.side,sideBySide:fact.alongside,relation:fact.relation}:null):null;
  // Q18-R3: Always separate "rank-behind gap" (line 1) from "nearest physical car direction" (line 2).
  let line1='P'+rs.pos, line2='', trend='steady';
  if(rb){
   trend=rb.trend||'steady';
   if(rb.inPit){
    line1='P'+rs.pos+'｜排位后车 P'+rb.pos+' 进站中';
   }else if(rb.lapped){
    line1='P'+rs.pos+'｜领先 P'+rb.pos+' 超 1 圈';
   }else if(rb.dt!=null){
    const tMap={closing:'追近',opening:'拉开',steady:'持平',unknown:''};
    const tTxt=tMap[trend]||'';
    line1='P'+rs.pos+'｜领先 P'+rb.pos+' '+rb.dt.toFixed(1)+'s'+(tTxt?'（'+tTxt+'）':'');
   }else{
    line1='P'+rs.pos+'｜排位后车 P'+rb.pos+(rb.closingMps>0.25?'（追近）':'');
   }
  }else{
   line1='P'+rs.pos+'｜排位后方无车';
  }
  if(!suppressNear&&np&&np.distM<26){
   const rel=np.relation==='lapped'?'套圈车':np.relation==='lapping'?'领跑套圈':'物理近车';
   const dir=np.lonM>=0?'前':'后', sd=np.side==='left'?'左':np.side==='right'?'右':'正';
   line2=np.sideBySide?(rel+'：'+(np.side==='left'?'左侧并排':np.side==='right'?'右侧并排':'并排')+' '+np.distM.toFixed(1)+'m'):(rel+'：'+sd+dir+' '+np.distM.toFixed(1)+'m');
  }
  bar.dataset.trend=trend;bar.dataset.pos=String(rs.pos);
  bar.innerHTML='<strong>'+esc(line1)+'</strong>'+(line2?'<small>'+esc(line2)+'</small>':'');
  if(badge){
   if(np&&np.sideBySide){
    const relTag=np.relation==='lapped'?'（套圈）':np.relation==='lapping'?'（被套圈）':'';
    const txt=np.side==='left'?'左侧并排 · 保持线路'+relTag:np.side==='right'?'右侧并排 · 保持线路'+relTag:'并排 · 保持线路'+relTag;
    badge.hidden=false;badge.dataset.side=np.side;badge.dataset.targetId=String(np.id);
    badge.textContent=txt;
   }else{
    badge.hidden=true;
   }
  }
  return {line1,line2,trend,sideBySide:!!(np&&np.sideBySide),side:np&&np.sideBySide?np.side:null,rankBehind:rb,nearestPhysical:np};
 }

 function projectWorldPoint(cam,use3d,x,y,z){
  if(!cam)return null;
  if(use3d&&cam.pose&&typeof cam.project==='function'){
   const pr=cam.project(x,y,z||0.95);
   if(!pr||!Number.isFinite(pr.w))return null;
   if(pr.w<=0.05)return {inside:false,behind:true,px:50,py:92};
   const px=(pr.x+1)*50, py=(1-pr.y)*50;
   const inside=pr.inside&&px>=6&&px<=94&&py>=8&&py<=88;
   return {inside,behind:false,px,py};
  }
  if(typeof cam.toScreen==='function'){
   const pt=cam.toScreen(x,y), LW=(M2.CAMERA&&M2.CAMERA.logical_w)||960, LH=(M2.CAMERA&&M2.CAMERA.logical_h)||540;
   const px=pt[0]/LW*100, py=(pt[1]-(cam.heightPx?cam.heightPx(z||0.95):0))/LH*100;
   const inside=px>=6&&px<=94&&py>=8&&py<=88;
   return {inside,behind:false,px,py};
  }
  return null;
 }

 function updateWorldProjection(run,snap,r5,extra){
  const layer=$('q18WorldLayer');
  if(!layer)return [];
  const r5Var=run&&run.spec&&run.spec.q18_r5;
  if(!r5Var||!r5||!r5.factSource||!extra||!extra.cam){layer.innerHTML='';layer.hidden=true;return [];}
  layer.hidden=false;
  const cam=extra.cam, use3d=!!extra.use3d, facts=r5.factSource, sit=r5.situation, mot=r5.motion;
  const p=snap.cars[0], items=[];
  const chosenIds=new Set();
  // 1. All physically alongside cars (highest safety salience).
  for(const fc of facts.cars){
   if(fc.alongside&&items.length<2){chosenIds.add(fc.id);items.push({fc,role:'alongside'});}
  }
  // 2. Primary situation target (active duel target, defense threat, or nearest contesting rival).
  if(sit.targetId&&!chosenIds.has(sit.targetId)){
   const tc=facts.cars.find(x=>x.id===sit.targetId);
   if(tc&&items.length<2){chosenIds.add(tc.id);items.push({fc:tc,role:tc.gapM<0?'rival_rear':'rival_front'});}
  }
  // 3. If simultaneous front + rear conflict exists, project the opposing threat too (max 2 rival tags total).
  if(items.length<2){
   const hasRear=items.some(x=>x.fc.gapM<0), hasFront=items.some(x=>x.fc.gapM>=0);
   const extraCar=!hasRear?facts.cars.find(x=>!chosenIds.has(x.id)&&x.gapM<0&&x.actualDistanceM<=18&&x.closingMps>0.2)
    :!hasFront?facts.cars.find(x=>!chosenIds.has(x.id)&&x.gapM>0&&x.actualDistanceM<=22):null;
   if(extraCar){chosenIds.add(extraCar.id);items.push({fc:extraCar,role:extraCar.gapM<0?'rival_rear':'rival_front'});}
  }
  const outHtml=[], projected=[];
  for(const {fc,role} of items){
   const car=snap.cars.find(c=>c.id===fc.id);
   if(!car)continue;
   const pt=projectWorldPoint(cam,use3d,car.x,car.y,1.15);
   const idTxt=(fc.pos?'P'+fc.pos+' ':'')+fc.name;
   let mainTxt='', subTxt='', dirAttr=fc.side||'center';
   if(role==='alongside'){
    const arrow=fc.side==='left'?'◀':'▶';
    mainTxt=arrow+' '+idTxt+' · '+(fc.side==='left'?'左侧并排':'右侧并排');
    subTxt='保持线路 · 距 '+fc.actualDistanceM.toFixed(1)+'m';
   }else if(fc.gapM<0){
    const arrow=fc.side==='left'?'↙':fc.side==='right'?'↘':'▼';
    const dirW=fc.side==='left'?'左后':fc.side==='right'?'右后':'正后';
    mainTxt=arrow+' '+idTxt+' · '+dirW+(fc.closingMps>0.25?'迫近':'跟随');
    subTxt=fc.actualDistanceM.toFixed(1)+'m'+(fc.closingMps>0.25?' · +'+fc.closingMps.toFixed(1)+'m/s':'');
   }else{
    const occ=M2.r7Juice&&M2.r7Juice.active()?'':(fc.roadSide==='left'?'占左 · 右有空当':fc.roadSide==='right'?'占右 · 左有空当':'居中行驶');   // Q18 R7：不剧透空当，改看定力环与车身语言
    const trend=fc.latTrend==='moving_left'?' · 左收':fc.latTrend==='moving_right'?' · 右收':'';
    mainTxt='▲ '+idTxt+' · '+fc.actualDistanceM.toFixed(1)+'m';
    subTxt=(fc.engagement==='following'?'接近中 · ':'')+occ+trend;
   }
   if(pt&&pt.inside&&role!=='alongside'){
    const lx=Math.max(9,Math.min(91,pt.px)), ly=Math.max(12,Math.min(82,pt.py-3.5));
    outHtml.push('<div class="q18-wtag" data-kind="'+role+'" data-dir="'+dirAttr+'" data-car="'+esc(fc.id)+'" style="left:'+lx.toFixed(1)+'%;top:'+ly.toFixed(1)+'%"><strong>'+esc(mainTxt)+'</strong><small>'+esc(subTxt)+'</small></div>');
    projected.push({id:fc.id,placement:'car_side',role,xPct:+lx.toFixed(1),yPct:+ly.toFixed(1),text:mainTxt+' | '+subTxt});
   }else{
    // Screen-edge directional projection (rear cars behind camera, alongside cars, or leader leaving view).
    let edge='bottom', lx=50, ly=84;
    if(role==='alongside'){
     edge=fc.side==='left'?'left':'right'; lx=fc.side==='left'?2.2:97.8; ly=50;
    }else if(fc.gapM<0){
     edge='bottom'; lx=fc.side==='left'?22:fc.side==='right'?78:50; ly=83;
    }else{
     edge='top'; lx=pt&&!pt.behind?Math.max(14,Math.min(86,pt.px)):(fc.side==='left'?28:fc.side==='right'?72:50); ly=11;
     if(!pt||!pt.inside)subTxt='前车远离视野 · '+subTxt;
    }
    outHtml.push('<div class="q18-wtag" data-kind="'+(role==='alongside'?'alongside':'edge')+'" data-edge="'+edge+'" data-dir="'+dirAttr+'" data-car="'+esc(fc.id)+'" style="left:'+lx.toFixed(1)+'%;top:'+ly.toFixed(1)+'%"><strong>'+esc(mainTxt)+'</strong><small>'+esc(subTxt)+'</small></div>');
    projected.push({id:fc.id,placement:'screen_edge',edge,role,xPct:+lx.toFixed(1),yPct:+ly.toFixed(1),text:mainTxt+' | '+subTxt});
   }
  }
  // 4. Car-side execution state cue anchored right above the player's car when executing a committed move.
  if(mot){
   const ptP=projectWorldPoint(cam,use3d,p.x,p.y,1.35);
   const lx=ptP&&ptP.inside?Math.max(14,Math.min(86,ptP.px)):50;
   const ly=ptP&&ptP.inside?Math.max(16,Math.min(76,ptP.py-4)):64;
   const dirArrow=mot.trackSide==='left'?'◀ ':mot.trackSide==='right'?'▶ ':'';
   const zhLabel=mot.label==='inner'?'内线':mot.label==='outer'?'外线':mot.label==='middle'?'中线':mot.label;
   const title=mot.blocked?'✕ 走廊收窄 · 已收手':(dirArrow+'执行 · '+zhLabel);
   const sub=mot.blocked?'安全中止':(Math.abs(mot.playerLatDeltaM)>=0.15?('横移 '+(mot.playerLatDeltaM>0?'左':'右')+' '+Math.abs(mot.playerLatDeltaM).toFixed(1)+'m'):'切线推进中');
   outHtml.push('<div class="q18-wtag" data-kind="exec" data-car="P" style="left:'+lx.toFixed(1)+'%;top:'+ly.toFixed(1)+'%"><strong>'+esc(title)+'</strong><small>'+esc(sub)+'</small></div>');
   projected.push({id:'P',placement:'player_car_side',role:'exec',xPct:+lx.toFixed(1),yPct:+ly.toFixed(1),text:title+' | '+sub});
  }
  layer.innerHTML=outHtml.join('');
  return projected;
 }

 function tick(run,snap,now,extra){
  mount();const live=!!(run&&run.spec.q14===true&&snap&&snap.cars&&snap.cars[0]&&extra&&extra.live);
  $('stage').classList.toggle('q14-focus',live);$('q14Overlay').hidden=!live;
  if(!live){if(env&&run&&run.phase==='PAUSED'&&episode&&episode.status==='open'&&!episode.pauseAt)episode.pauseAt=now;if(env&&run&&run.phase==='PAUSED'&&warning&&!warning.pauseAt)warning.pauseAt=now;env=null;model=null;return;}
  if(ref!==run){ref=run;cursor=0;heard.clear();if(extra.tone&&extra.tone.q15Reset)extra.tone.q15Reset();feedback=warning=episode=outcome=rankPulse=keyFb=zoneBanner=null;pitWarnUntil=0;pitWarnText='';history=[];keyFbLog=[];feedbackSerial=null;}
  if(episode&&episode.pauseAt){episode.pauseMs+=now-episode.pauseAt;episode.pauseAt=null;}
  if(warning&&warning.pauseAt){warning.pauseMs=(warning.pauseMs||0)+now-warning.pauseAt;warning.pauseAt=null;}
  const authority=(M2.q14Visual&&M2.q14Visual.frameSelection?M2.q14Visual.frameSelection(run,snap):null)||(M2.Q18R4&&M2.Q18R4.selection?M2.Q18R4.selection(run):null);
  const r5Var=run&&run.spec&&(run.spec.q18_r5==='A'||run.spec.q18_r5==='B')?run.spec.q18_r5:null;
  const r5=r5Var?((M2.q14Visual&&M2.q14Visual.frameR5?M2.q14Visual.frameR5(run,snap):null)||(M2.Q18R5&&M2.Q18R5.snapshot?M2.Q18R5.snapshot(run):null)):null;
  $('q14Overlay').classList.toggle('q18-r5-a',r5Var==='A');
  $('q14Overlay').classList.toggle('q18-r5-b',r5Var==='B');
  { const arcTag = M2.ARC_MODE === 'parts' ? ' · [ARC:parts]' : M2.ARC_MODE === 'off' ? ' · [ARC:off]' : '';
    const buildTag = M2.BUILD ? ' · ' + (M2.BUILD.source_rev || M2.BUILD.id.slice(0, 7)) : '';
    if(r5Var==='B')text('q14Controls','A/← 赛道左 · D/→ 赛道右 · 不按保线 · E 电推 · ↑↓ 节奏 · 1/2/3 换胎 · V 视角 · H 简化 · F10 复盘' + arcTag + buildTag);
    else if(r5Var==='A')text('q14Controls','[方案A对照] J/空格 开窗 · A/D 选线 · E 电推 · ↑↓ 节奏 · 1/2/3 换胎 · V 视角 · H 简化 · F10 复盘' + arcTag + buildTag);
  }
  env={run,snap,now,extra,authority,r5};
  const p=snap.cars[0],q11=run.q11||{},q=q11.q16||{},w=q11.window,open=!!(w&&w.q14&&run.t>=w.openT&&run.t<w.closeT),ready=q.ready||{},lights=ready.lights||ready;
  for(const [id,v]of [['q16Near',lights.near??lights.range],['q16Energy',lights.energy],['q16Gap',lights.gap??lights.road]]){$(id).dataset.on=String(v===true);$(id).setAttribute('aria-label',$(id).textContent+' '+(v===true?'亮':'灭'));}
  const defendPriority=!!(q.warning||(open&&w.kind==='defend')||(q11.active&&q11.active.kind==='defend'));
  text('q16Ready',defendPriority?'防守优先 · 按主提示处理':ready.ready===true?'✓ [J / 空格] 开启选线 · 可用路线 '+(ready.availRoutes??ready.availCount??0)+' 条':(ready.reasonText||'进入超车区间并贴近前车后亮灯'));
   $('q14Meta').innerHTML='<span>Q18 · 实际 P'+p.pos+' / '+snap.cars.length+''+'</span><span>圈 '+Math.min(snap.laps||12,snap.lap||1)+' / '+(snap.laps||12)+'</span>'+(snap.q18_mode?'<span>'+ (snap.q18_mode.pilot==='player'?'A 玩家':'B 车手')+' · '+['保胎','中性','推进'][snap.q18_mode.pace]+(snap.q18_mode.takeover?' · 接管':'')+(snap.q18_mode.blocked?' · '+esc(snap.q18_mode.blocked):'')+'</span>':'');
  const tyre=p.q13Tyre||{},en=p.en||{},pct=Number.isFinite(en.pct)?en.pct:en.cap>0?en.E/en.cap:0,pace=({save:'保胎',std:'标准',push:'进攻'})[snap.agent&&snap.agent.pace]||'标准',band=({cold:'冷态',warm:'升温',optimal:'热窗',hot:'过热'})[tyre.band]||'温态';
  const curTyre=TYRE_LABEL[p.tyre]||p.tyre||'中胎';
  text('q14Resources',pace+' · '+curTyre+'('+band+(Number.isFinite(tyre.tempC)?' '+Math.round(tyre.tempC)+'°C':'')+') · 胎况 '+Math.round(clamp(1-p.wear)*100)+'% · 电量 '+Math.round(clamp(pct)*100)+'%');
  updateBoostBox(p);

  if(open&&(!episode||episode.id!==w.id)){
   const scale=q.slow&&q.slow.scale||(w.kind==='defend'?.24:.30),duration=(w.closeT-w.openT)/scale*1000;
   episode={id:w.id,kind:w.kind,status:'open',preparedWall:now,firstVisibleWall:run.spec.q16===true?null:now,logicalOpenT:w.openT,logicalCloseT:w.closeT,logicalFirstVisibleT:run.t,scale,durationMs:duration,perfectLoMs:(w.perfectLo-w.openT)/scale*1000,perfectHiMs:(w.perfectHi-w.openT)/scale*1000,pauseMs:0,pauseAt:null};history.push(episode);if(history.length>80)history.shift();
   $('q14Band').style.left=episode.perfectLoMs/duration*100+'%';$('q14Band').style.width=(episode.perfectHiMs-episode.perfectLoMs)/duration*100+'%';
   const defAlongside=!!(w.q15&&w.q15.defendAlongside);
   text('q14Title',w.kind==='defend'?(defAlongside?'已并排 · 保持线路':'防守选线'):w.kind==='counter'?'反击选线':'进攻选线');
  }else if(!open&&episode&&episode.status==='open'){episode.status=q11.active?'chosen_early_close':'expired_no_input';episode.hiddenWall=now;episode.logicalEndT=run.t;}

  const warn=q.warning,defense=!!(open&&w.kind==='defend');
  const threatRow=warn||(defense?w:null),rival=threatRow&&snap.cars.find(c=>c.id===threatRow.targetId);
  const threatFact=threatRow&&authority&&authority.nearby&&authority.nearby.cars.find(x=>x.id===threatRow.targetId);
  const lateral=threatFact?threatFact.lateralM:(rival?-(rival.x-p.x)*Math.sin(p.th)+(rival.y-p.y)*Math.cos(p.th):0);
  const rearDirection=threatFact?(threatFact.side==='left'?'左后':threatFact.side==='right'?'右后':'正后'):(lateral>.18?'左后':lateral<-.18?'右后':'正后');
  const pan=threatFact?(threatFact.side==='left'?-.8:threatFact.side==='right'?.8:0):(lateral>.18?-.8:lateral<-.18?.8:0);
  if(warn&&(!warning||warning.id!==warn.id)){const durationMs=Number.isFinite(warn.closeT)&&Number.isFinite(warn.openT)?(warn.closeT-warn.openT)*1000:(M2.q16Duel&&M2.q16Duel.rules.warningS||2)*1000;warning={id:warn.id,preparedWall:now,firstVisibleWall:run.spec.q16===true?null:now,logicalOpenT:warn.openT,durationMs,side:warn.side,targetId:warn.targetId,pauseMs:0,pauseAt:null,rearDirection,lateral,pan};if(extra.tone&&extra.tone.q16Threat)extra.tone.q16Threat(Object.assign({},warn,{pan,rearDirection}));}
  if(warning&&warning.visible&&!warn){warning.hiddenWall=now;warning.actualVisibleMs=warning.firstVisibleWall==null?null:now-warning.firstVisibleWall-(warning.pauseMs||0);}
  $('q14Overlay').classList.toggle('q16-threat',!!warn||defense);$('q16Warning').hidden=!warn&&!defense;
  if(warn||defense){
   const row=warn||w,side=row.side||row.q14&&row.q14.opponentLine||'unknown',defAlongside=!!(defense&&w.q15&&w.q15.defendAlongside);
   const sideWord=threatFact?(threatFact.side==='left'?'左侧':threatFact.side==='right'?'右侧':'并排'):(w&&w.q15&&w.q15.alongsideSide==='left'?'左侧':w&&w.q15&&w.q15.alongsideSide==='right'?'右侧':(lateral>0?'左侧':'右侧'));
   // Q18-R3: Separate facts ("右后逼近") from actions ("选线防守") from alongside lock ("右侧并排 · 保持线路").
   const stateTxt=warn?(rearDirection+'逼近'):defAlongside?(sideWord+'并排 · 保持线路'):(rearDirection+'进攻 · 选线防守');
   text('q16Warning',stateTxt);
   $('q16Warning').dataset.side=side;$('q16Warning').dataset.defensePhase=warn?'warning':defAlongside?'alongside':'open';$('q16Warning').dataset.rearDirection=rearDirection;$('q16Warning').dataset.lateralM=String(lateral);$('q16Warning').dataset.pan=String(pan);if(warning){warning.rearDirection=rearDirection;warning.lateral=lateral;warning.pan=pan;}$('q16Warning').dataset.firstVisibleWallMs=String(warning&&warning.firstVisibleWall||now);
  }

  // 读取新事件：超车区间预警/进入/离开、胎龄红线警告、交锋结果
  const rows=run.log&&run.log.events||[];if(cursor>rows.length)cursor=0;
  for(const e of rows.slice(cursor)){
   if(e.type==='q18_zone_warn'){
    zoneBanner={kind:'warn',color:e.color||'#38b6ff',title:'⚡ 超车区间前方 · '+e.name,sub:'距入口约 '+Math.round(e.distM||50)+'m · 准备贴近选线',untilWall:now+2600};
   }else if(e.type==='q18_zone_enter'){
    zoneBanner={kind:'enter',color:e.color||'#38b6ff',title:'🏁 进入超车区间 · '+e.name,sub:'可用路线 '+(e.availCount||0)+'/3 条'+(e.availCount>0?' · 按 [J/空格] 发动进攻':' · 贴近后解锁'),untilWall:now+3600};
   }else if(e.type==='q18_zone_exit'){
    const resTxt=({success:'本区间结果：超车成功！',in_progress:'交锋跨界延续中 · 等待自然完成',fail:'本区间结果：未能通过',none:'本区间结果：未尝试'})[e.result]||'本区间结束';
    zoneBanner={kind:'exit',color:e.result==='success'?'#ffd24c':e.result==='in_progress'?'#38b6ff':e.result==='fail'?'#ff4d4f':'#94a3b8',title:'离开超车区间 · '+e.name,sub:resTxt,untilWall:now+2200};
   }else if(e.type==='pit_age_warning'){
    pitWarnUntil=now+6500;
    pitWarnText='法定胎龄最后 1 圈红线（'+e.usedLaps+'/'+e.maxLaps+'圈）· 请手动按 1/2/3 进站（绝不自动拉进维修区）';
   }else if(e.type==='q16_reject'){
    feedback={text:e.reasonText||e.reason||'当前不能进攻',reason:e.reason,startWall:now,untilWall:now+1200,source:'q16_reject'};
   }else if(e.type==='q14_result'){
    const d=e.defendOutcome||null,from=e.q17&&e.q17.fromPos,to=e.q17&&e.q17.toPos;
    const posFact=Number.isFinite(from)&&Number.isFinite(to)?'名次 P'+from+' → P'+to:'当前 P'+p.pos;
    let title=e.r5Title||(e.kind==='defend'?(d==='held'?'守位确认':d==='alongside'?'仍在并排':d==='overtaken'?'被超越':d==='threat_cleared'?'威胁解除':'守位未确认'):(e.success===true?'超越确认':e.contact?'发生接触':e.outcome==='interrupted'?'交锋中断':'未确认超越'));
    const detail=e.kind==='defend'&&e.forcedRivalLift===true?' · 已确认对手受迫收油':'';
    const r5Neutral=e.r5Outcome==='still_alongside'||e.r5Outcome==='no_input_ended'||e.r5Outcome==='defend_unproven'||(e.r5Outcome==='target_lost'&&d==='threat_cleared');
    outcome={success:e.success===true,tone:e.success?'win':(r5Neutral||d==='alongside'||d==='threat_cleared')?'neutral':'fail',defendOutcome:d,r5Outcome:e.r5Outcome||null,grade:e.grade||null,title,text:e.r5Reason||(posFact+detail),diagnostic:e.r5Reason||e.causeText||e.reason||null,windowId:e.windowId||e.id,source:'q14_result',startWall:now,untilWall:now+2600};
    if(extra.tone&&extra.tone.q17Result)extra.tone.q17Result(Object.assign({},e,{actualPos:p.pos}));
   }else if(e.type==='q18r6_yield_result'){
    // Q18 R6 P1：不按 = 让。事后只报看得见的事实（他过去了 / 他没过来），不写成守住，也不写成失守。
    outcome={success:false,tone:'neutral',defendOutcome:null,r5Outcome:e.r5Outcome,grade:'Pass',title:e.r5Title,text:e.r5Reason,diagnostic:e.r5Reason,windowId:e.windowId,source:'q18r6_yield_result',startWall:now,untilWall:now+2600};
   }else if(e.type==='q11_abandon'&&r5Var==='B'){
    outcome={success:false,tone:'neutral',defendOutcome:null,r5Outcome:e.r5Outcome||'no_input_ended',grade:'Pass',title:e.r5Title||'未出手 · 保持原线',text:e.r5Reason||e.causeText||'未切线，自然保持原线',diagnostic:e.r5Reason||e.causeText||null,windowId:e.windowId||e.id,source:'q11_abandon',startWall:now,untilWall:now+2000};
   }else if(e.type==='q14_choice'&&episode&&e.windowId===episode.id){
    episode.status='chosen_early_close';episode.hiddenWall=now;episode.choice=e.choice;episode.grade=e.grade;episode.logicalEndT=run.t;
   }
  }cursor=rows.length;

  // 实时超车区间横幅渲染
  const zState=q11.q18Zone||{};
  const zAvail=zState.availCount??zState.availRoutes??0;
  if((zState.state==='inside'||zState.state==='in')&&zState.zone){
   zoneBanner={kind:'enter',color:zState.zone.color||'#38b6ff',title:'超车区 · '+zState.zone.name,sub:'',untilWall:now+400};
  }
  const zb=$('q18ZoneBar');
  if(zb&&zoneBanner&&now<zoneBanner.untilWall){
   zb.hidden=false;zb.style.borderBottomColor=zoneBanner.color;
   zb.dataset.bg=String(defendPriority);
   const bgSub=defendPriority?'防守优先 · 进攻预告已降为背景':zoneBanner.sub;
   zb.innerHTML='<strong style="color:'+esc(zoneBanner.color)+'">'+esc(zoneBanner.title)+'</strong><small>'+esc(zoneBanner.kind==='warn'?zoneBanner.sub.split(' · ')[0]:zoneBanner.kind==='exit'?'已离开区间':'')+'</small>';
  }
  updatePitBar(run,p,now);

  if(q.feedback&&q.feedback.serial!==feedbackSerial){feedbackSerial=q.feedback.serial;if(q.feedback.reason&&q.feedback.sourceKey)feedback={text:q.feedback.reasonText||q.feedback.reason,reason:q.feedback.reason,startWall:now,untilWall:now+1200,source:'native_feedback'};}
  const nativeSnapshot=M2.q17Duel&&M2.q17Duel.snapshot?M2.q17Duel.snapshot(run):null;
  const readyCornerDir=ready.routes&&(ready.routes.inner?.cornerDir||ready.routes.outer?.cornerDir)||'';
  const readyPlan=!defendPriority&&!open&&!q11.active&&ready.ready&&ready.routes?{id:'ready-'+ready.targetId,routes:ready.routes,q15:{routes:ready.routes,cornerDir:readyCornerDir}}:null;
  const routeModel=routes(q11.active&&q11.active.q15?q11.active:open&&w.q15?w:readyPlan,now,extra.tone);
  const rearModel=updateRearHud(snap,p,routeModel.showsNearFact);
  const worldTags=updateWorldProjection(run,snap,r5,extra);
  const vs=M2.q14Visual.snapshot(),q18v=vs.q18||{};
  $('q14Highlight').hidden=true;

  // Q18 统一三档爽感 × 5 节拍视觉表现（边框高亮 + 屏震 + 失败 0.2s 轻模糊 + 节拍横幅）
  const ov=$('q14Overlay');
  if(q18v.borderCol&&!warn&&!defense){
   ov.classList.add('q18-zone-glow');ov.style.setProperty('--q18-border',q18v.borderCol+'cc');ov.style.setProperty('--q18-glow',q18v.borderCol+'44');
  }else{ov.classList.remove('q18-zone-glow');}
  const reduced=root.matchMedia&&root.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const stEl=$('stage');
  if(stEl&&!reduced){
   if(q18v.shakePx>0.2){
    const sx=(Math.sin(now*0.09)*q18v.shakePx).toFixed(2), sy=(Math.cos(now*0.13)*q18v.shakePx*0.75).toFixed(2);
    ov.style.transform='translate('+sx+'px,'+sy+'px)';
   }else{ov.style.transform='';}
   ov.style.filter=q18v.blurPx>0.1?'blur('+q18v.blurPx.toFixed(1)+'px)':'';
  }
  const bb=$('q18BeatBanner');
  if(bb){
   // Q18-R3: No duplicate floating card during commit/side-by-side/outcome; committed state collapses in-place in #q17Routes and outcomes appear in #q17Outcome.
   bb.hidden=true;
  }

  for(const e of vs.events||[]){const k=[e.type,e.k,e.windowId,e.kind].join(':');if(heard.has(k))continue;heard.add(k);if(e.type==='q15_highlight'){rankPulse={from:e.fromPos,to:e.toPos,kind:e.kind,until:now+2400,source:'q15_highlight'};if(extra.tone&&extra.tone.q15Highlight)extra.tone.q15Highlight(e);}}
  const order=snap.cars.slice().sort((a,b)=>a.pos-b.pos),flash=rankPulse&&now<rankPulse.until;
  $('q14Rank').dataset.actualPosition=String(p.pos);$('q14Rank').innerHTML='<header id="q17RankReadout">实际 P'+p.pos+('')+'</header>'+order.map(c=>'<div class="'+(c.id===p.id?'mine'+(flash?' rank-change':''):'')+'"><b>P'+c.pos+'</b><i style="background:'+esc(c.color||'#ff6655')+'"></i><span>'+esc(c.id===p.id?'你':c.name)+'</span></div>').join('');
  model={enabled:true,q18:true,q17:run.spec.q17===true,q16:run.spec.q16===true,r5Variant:r5Var,r5,worldTags,view:extra.cam&&extra.cam.view,position:p.pos,rear:rearModel,overtakeWins:q11.overtakeWins||0,defendWins:q11.defendWins||0,zone:zState,beat:q18v,ready,selection:authority,drivingPhase,native:nativeSnapshot,warning:warning?Object.assign({},warning,{visible:!!warn}):null,windowId:open?w.id:null,kind:open?w.kind:null,slow:M2.q14Clock.snapshot(),timing:episode?Object.assign({},episode):null,history:history.map(e=>Object.assign({},e)),routes:routeModel,rankHighlight:flash?Object.assign({},rankPulse):null,resources:{wear:p.wear,tempC:tyre.tempC,energyPct:pct,pitReq:p.pitReq||null,inPit:!!p.pit},world:vs,selectors};
  refresh(now);
 }

 function presented(run,wall){
  if(!env||env.run!==run)return;
  const c=M2.q14Clock.snapshot(),p=c&&c.presentation;if(!p||p.pending)return;
  if(p.window&&episode&&episode.id===p.id&&episode.firstVisibleWall==null)episode.firstVisibleWall=wall;
  if(!p.window&&warning&&warning.id===p.id&&warning.firstVisibleWall==null)warning.firstVisibleWall=wall;
  refresh(wall);
 }

 if(typeof root.setInterval==='function')root.setInterval(()=>refresh(root.performance.now()),33);
 M2.q14UI=Object.freeze({tick,presented,onKeyFeedback,snapshot:()=>model,selectors,observable:()=>({model,history:history.map(e=>Object.assign({},e)),feedback,warning,outcome,keyFeedbackLog:keyFbLog.slice()})});
 root.__q14UI=M2.q14UI;root.__q16UI=M2.q14UI;root.__q17UI=M2.q14UI;root.__q18UI=M2.q14UI;mount();
})(typeof globalThis!=='undefined'?globalThis:this);
