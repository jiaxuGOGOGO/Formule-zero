#!/usr/bin/env python3
"""Offline: python3 qa/r4_formal_audit.py evidence/formal evidence/formal-audit.json [--strict]
Reads complete native run logs, not the HUD. R3 comparator accepts the original nested directory layout.
"""
import sys,json,gzip,hashlib,glob
from pathlib import Path
R=Path(sys.argv[1]);out=Path(sys.argv[2]); strict='--strict' in sys.argv[3:]
rows=[];windows=[];builds=set();timing={};tot_steps=tot_values=0
for file in sorted(R.rglob('*.summary.json')):
 s=json.loads(file.read_text());b=file.parent;c=s['cfg'];build=s['build'];builds.add(build);assert s['mode']=='formal' and s['candidate']=='default' and s['physicsH']==1/120
 path=b/s['f10']['name'];assert hashlib.sha256(path.read_bytes()).hexdigest()==s['f10']['sha256'];n=json.load(gzip.open(path));r=n['runs'][0];assert r['spec']['seed']==c['seed'];e=r['events'];keys=r['inputs'];del r['trace'];del n
 rr={v['windowId']:v for v in e if v['type']=='q17_result'};tot=won=opened=0;entries=[];outcomes=[]
 for v in e:
  if v['type']=='q16_open':
   k=v['kind'];timing.setdefault(k,set()).add(tuple(round(v[n]-v['openT'],8) for n in ('closeT','perfectLo','perfectHi'))+(v['scale'],));opened+=1
  if v['type']!='q17_commit' or v['kind'] not in ['attack','counter'] or v['grade']!='Perfect':continue
  side=v['choice'];route=v['routes'][side];
  if not route['safe'] or route['risk']=='high':continue
  end=rr.get(v['windowId'],{});assert not end or (end['targetId']==v['targetId'] and end['choice']==side and end['k']>=v['k']);ok=end.get('success') is True
  tot+=1;won+=ok;outcomes.append({'case':c['id'],'window':v['windowId'],'target':v['targetId'],'kind':v['kind'],'side':side,'commitK':v['k'],'risk':route['risk'],'safe':route['safe'],'resolveK':end.get('k'),'outcome':end.get('outcome'),'success':ok,'cause':end.get('causeText')})
 # A live authorization is consumed by pit_enter: rebook replaces it; cancel clears it.
 accepted={(round(i['t_eff'],8),i['reason']) for i in keys if i['type']=='keydown' and i['decision']=='accepted' and i['code'] in ('Digit1','Digit2','Digit3')};auth=None
 for v in e:
  if v.get('car')!='P':continue
  if v['type']=='pit_request':auth={'t':v['t'],'to':v['to'],'keyVerified':(round(v['t'],8),'pit_req_'+v['to']) in accepted and v.get('by')=='player'} if v.get('to') else None
  elif v['type'] in ('pit_cancel','pit_request_cancel'):auth=None
  elif v['type']=='pit_enter':
   entries.append({'k':v['k'],'to':v['to'],'request':auth,'verified':bool(auth and auth['to']==v['to'] and auth['keyVerified'])});auth=None
 windows+=outcomes
 P=s['player'];row={'id':c['id'],'driver':c['driver'],'arm':c['arm'],'seed':c['seed'],'tyres':c['route'],'build':build,'finishS':P['finishT'],'officialP':P['pos'],'penaltyS':P['penS'],'fourOut':sum(a['out4Steps'] for a in s['safety'].values()),'recoveries':s['recoveries'],'finishedCars':sum(x['finished'] for x in s['standings']),'keyEvents':len(keys),'pitEntries':entries,'unauthPit':sum(not a['verified'] for a in entries),'goodWins':won,'goodDen':tot,'readySegments':s['ready']['count'],'readySeconds':s['ready']['seconds'],'windowsOpened':opened,'f10Sha256':s['f10']['sha256']}
 if strict:
  z=json.loads((b/(c['id']+'.strict.json')).read_text());q=z['strict'][0];t=q['trace'];assert build==z['build']==z['recordedBuild'] and z['sameBuildPass'] and q['pass'];assert t['max_abs']==t['mismatches']==t['gapFailures']==t['shapeFailures']==q['input_fields']['mismatches']==q['event_payload']['mismatches']==q['end_full']['mismatches']==q['dt']['aboveH']==q['dt']['partial']==0 and t['fullEveryPhysicalTick'];row['f10']={'rows':t['rowsLog'],'values':t['comparedValues'],'max_abs':t['max_abs'],'mismatches':t['mismatches']};tot_steps+=t['rowsLog'];tot_values+=t['comparedValues']
 rows.append(row)
assert len(rows)==6 and len(builds)==1;by={(r['driver'],r['arm']):r for r in rows};pairs={d:by[d,'idle']['finishS']-by[d,'active']['finishS'] for d in ('D2','D3','D4')};a=[x for x in rows if x['arm']=='active'];den=sum(x['goodDen'] for x in a);num=sum(x['goodWins'] for x in a)
report={'build':next(iter(builds)),'definition':'D2/D3/D4 active attack + counter ONLY. For each q17_commit with grade=Perfect use the selected route in this pre-execution snapshot: safe=true and risk!=high. Denominator includes unresolved/failed. Numerator is the same window/target/choice with subsequent q17_result.success===true. No unsubmitted/defense/neutral in numerator.','rows':rows,'pairs':pairs,'wins':num,'den':den,'readySegments':sum(x['readySegments'] for x in a),'readySeconds':sum(x['readySeconds'] for x in a),'timeBandsFromOpen':{k:sorted(v) for k,v in timing.items()},'qualifyingWindows':windows,'strictExecuted':strict,'traceSteps':tot_steps,'comparedValues':tot_values,'gates':{'allPairsOver5':all(v>5 for v in pairs.values()),'zeroOut4RecoveryUnauth':all(x['fourOut']==x['recoveries']==x['unauthPit']==0 for x in rows),'wholeFieldFinished':all(x['finishedCars']==6 for x in rows),'zeroIdleKeys':all(x['keyEvents']==0 for x in rows if x['arm']=='idle'),'payoff60':den>0 and num*100>=den*60}}
out.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n');print(report['build'],pairs,num,den,report['gates'],tot_steps,tot_values)
