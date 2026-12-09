/* Q18 order 3: tick-based input channels; no wall clock or physics table changes. */
(function(root) {
  'use strict';
  const M2=root.M2||(root.M2={});
  const on=(r,name)=>!!(r.q18f&&r.q18f['q18.3.'+name]);
  function state(r) { return r.q18Input||(r.q18Input={steerStart:null,steerDir:0,steerTier:0,brakeStart:null,brakeTier:0,rescueLap:null,rescueCount:0,rescueCapped:false,steerHistogram:{},brakeHistogram:{}}); }
  function steering(r,dir) {
    const s=state(r);
    if(!dir){s.steerStart=null;s.steerDir=0;s.steerTier=0;return 0;}
    if(s.steerStart==null||s.steerDir!==dir){s.steerStart=r.k;s.steerDir=dir;}
    const ticks=r.k-s.steerStart,tier=ticks<18?.45:ticks<=48?.72:1;
    s.steerTier=tier;s.steerHistogram[tier]=(s.steerHistogram[tier]||0)+1;return tier;
  }
  function brake(r,held) {
    const s=state(r);if(!held){s.brakeStart=null;s.brakeTier=0;return 0;}
    if(s.brakeStart==null)s.brakeStart=r.k;
    const tier=r.k-s.brakeStart>30?1:.55;s.brakeTier=tier;s.brakeHistogram[tier]=(s.brakeHistogram[tier]||0)+1;return tier;
  }
  function rescue(r,want,active) {
    const s=state(r),lap=r.lapOf(r.player());
    if(s.rescueLap!==lap){s.rescueLap=lap;s.rescueCount=0;s.rescueCapped=false;}
    if(!want)return false;
    if(active&&!s.rescueCapped)return true;
    if(s.rescueCount>=2){if(!s.rescueCapped)r._ev('rescue_capped',{lap,k:r.k,count:s.rescueCount});s.rescueCapped=true;return false;}
    s.rescueCount++;r._ev('q18_rescue_episode',{lap,k:r.k,count:s.rescueCount});return true;
  }
  function damage(r,c,requested) {
    const before=c.dmgA||0,increment=Math.min(.35,Math.max(0,requested-before)),uncapped=before+increment;
    c.dmgA=Math.min(.60,uncapped);
    if(uncapped>.60){c.q18RepairRequired=true;c.pitReq=c.pitReq||c.tyre||'T0';c.pitBy='q18_damage';r._ev('q18_damage_pit_required',{car:c.id,k:r.k,dmgA:c.dmgA});}
    r._ev('q18_damage',{car:c.id,k:r.k,before,after:c.dmgA,increment:c.dmgA-before});
    return c.dmgA;
  }
  function enforce(r,c) { if(c.q18RepairRequired&&!c.pit){c.pitReq=c.pitReq||c.tyre||'T0';c.pitBy='q18_damage';} }
  function repair(r,c) { c.dmgA=Math.max(0,(c.dmgA||0)-.30);c.q18RepairRequired=false;r._ev('q18_damage_repaired',{car:c.id,k:r.k,dmgA:c.dmgA}); }
  M2.q18Inputs={on,state,steering,brake,rescue,damage,repair,enforce};
})(typeof globalThis!=='undefined'?globalThis:this);
