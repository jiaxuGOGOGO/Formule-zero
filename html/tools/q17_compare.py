#!/usr/bin/env python3
"""python3 tools/q17_compare.py <matrix-folder> <out-folder>. Input: summaries produced by q17_suite.py. No smoothing or synthetic races."""
import sys,pathlib,json,csv,statistics
src=pathlib.Path(sys.argv[1]);out=pathlib.Path(sys.argv[2]);out.mkdir(parents=True,exist_ok=True);full=[];table=[]
def calc(arm):
 def corner(c):
  vals=[lap['min'] for s in arm for lap in s['cornerLaps'].get(c,{}).values() if lap['steps']];return {'min':min(vals),'median':statistics.median(vals),'lapVisits':len(vals)} if vals else None
 segs=[x for a in arm for x in a['ready']['segments']];return {'corners':{k:corner(k) for k in ('T1','T2','T3','T4','T5','T6')},'readySegments':len(segs),'readySeconds':sum(x['durationS'] for x in segs),'readyMedianS':statistics.median(x['durationS'] for x in segs) if segs else None,'readyPlateauCount06':sum(x['durationS']>=.6-1e-9 for x in segs),'threeLightSegments':sum(len(s['ready']['all']) for s in arm),'threeLightSeconds':sum(g['durationS'] for s in arm for g in s['ready']['all']),'tyreCliffSeconds':sum(s['cliffS'] for s in arm)}
for branch in sorted(src.iterdir()):
 if not branch.is_dir():continue
 rs=[json.loads(p.read_text()) for p in sorted(branch.glob('*.summary.json'))];
 if not rs:continue
 assert len(rs)==6 and len({(s['cfg']['arm'],s['cfg']['driver']) for s in rs})==6
 ac=[s for s in rs if s['cfg']['arm']=='active'];idle=[s for s in rs if s['cfg']['arm']=='idle'];a=calc(ac);b=calc(idle)
 pairs={};
 for s in ac:
  name=s['cfg']['driver'];z=next(v for v in idle if v['cfg']['driver']==name);p=s['player'];q=z['player'];pairs[name]={'deltaS':q['finishT']-p['finishT'],'penalizedDeltaS':q['finishT']+q['penS']-p['finishT']-p['penS'],'activeTime':p['finishT'],'idleTime':q['finishT'],'activePos':p['pos'],'idlePos':q['pos'],'activeCliffS':s['cliffS'],'idleCliffS':z['cliffS']}
 r={'candidate':branch.name,'config':rs[0]['tuning'],'active':a,'idle':b,'all':calc(rs),'pairs':pairs,'fourWheelSteps':sum(v['out4Steps'] for s in rs for v in s['safety'].values()),'fourWheelEpisodes':sum(v['out4Episodes'] for s in rs for v in s['safety'].values()),'recoveries':sum(s['recoveries'] for s in rs),'allCarSteps':sum(s['carSteps'] for s in rs),'finishedCars':sum(v['finished'] for s in rs for v in s['standings']),'keysIdle':sum(len(s['inputs']) for s in idle)};full.append(r)
 row={'候选':branch.name};row.update({'门槛m':r['config']['rangeM'],'门槛s':r['config']['gapS'],'保持s':r['config']['latchS']});
 for col,arm in [('主动',a),('挂机',b),('六场',r['all'])]:
  for k,val in arm['corners'].items():row[col+k+'全程绝对最低']=val['min'];row[col+k+'逐圈最低中位数']=val['median']
  row[col+'可发动秒']=arm['readySeconds'];row[col+'可发动段']=arm['readySegments'];row[col+'三灯亮秒']=arm['threeLightSeconds'];row[col+'三灯亮段']=arm['threeLightSegments'];row[col+'轮胎悬崖秒']=arm['tyreCliffSeconds']
 for k,p in pairs.items():row[k+'领先秒']=p['deltaS'];row[k+'主动名次']=p['activePos'];row[k+'挂机名次']=p['idlePos'];
 row.update({'四轮全出步':r['fourWheelSteps'],'四轮全出段':r['fourWheelEpisodes'],'恢复':r['recoveries'],'全车物理步':r['allCarSteps'],'完赛车次':r['finishedCars']});table.append(row)
assert full
(out/'comparison.json').write_text(json.dumps(full,ensure_ascii=False,indent=2)+'\n');
with (out/'comparison.csv').open('w',encoding='utf-8-sig',newline='') as f:
 w=csv.DictWriter(f,fieldnames=list(table[0]));w.writeheader();w.writerows(table)
for r in full:print(r['candidate'],[round(r['pairs'][x]['deltaS'],3) for x in ['D2','D3','D4']],[r['pairs'][x]['activePos'] for x in ['D2','D3','D4']],r['fourWheelSteps'],r['recoveries'],'ready A/I',[(r[k]['readySegments'],round(r[k]['readySeconds'],2)) for k in ['active','idle']])
