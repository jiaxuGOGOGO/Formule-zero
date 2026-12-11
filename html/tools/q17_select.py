from pathlib import Path
import json,sys,math
D=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else (Path.cwd()/'results');rows=json.loads((D/'comparison.json').read_text());opts=[];scores=[]
for c in rows:
 safe=complete=contacts=attacks=engaged=movies=0;sides=set();deadline=0
 for f in (D/'matrix'/c['candidate']).glob('*.summary.json'):
  r=json.loads(f.read_text());es=r['events'];movies+=sum(e['type']=='q15_highlight' for e in es)
  for w in [e for e in es if e['type']=='q11_open']:
   a=next((e for e in es if e['type']=='q11_press' and e['id']==w['id']),None);z=next((e for e in es if e['type']=='q11_resolve' and e['id']==w['id']),None)
   if not a or not z or a['grade']!='Perfect':continue
   R=w['q15']['routes'][a['choice']];
   if not R['safe'] or R.get('risk')=='high':continue
   safe+=1;q=z.get('q17',{});engaged+=int(q.get('engagedT') is not None);ok=q.get('completion',{}).get('complete',False);complete+=int(ok);attacks+=int(ok and w['kind']!='defend');
   if ok:sides.add(a['choice']);
   contacts+=sum(e['type']=='contact' and 'P' in [e.get('a'),e.get('b')] and a['k']<=e['k']<=z['k'] for e in es)
 delta=min(p['deltaS'] for p in c['pairs'].values());podiums=sum(p['activePos']<=3 for p in c['pairs'].values());rankS=sum(p['activePos'] for p in c['pairs'].values());idleSec=c['idle']['readySeconds'];ad=c['active']['readySeconds'];corners=c['active']['corners'];vals=[corners[k]['median'] for k in ['T3','T5','T6']];gate=delta>5 and podiums==3 and c['fourWheelSteps']==0 and c['recoveries']==0 and c['finishedCars']==36 and safe>0 and contacts==0;score={'id':c['candidate'],'gate':gate,'podiums':podiums,'minDelta':delta,'safe':safe,'engaged':engaged,'complete':complete,'attackComplete':attacks,'sides':sorted(sides),'contacts':contacts,'movies':movies,'naturalReadyS':idleSec,'activeReadyS':ad,'cornerMedians':vals};scores.append(score)
 # Prefer non-vacuous route delivery, both sides, actual high points, more open windows,
 # then the weakest driver/tyre pair. Never rank a failed safety/competition gate as a pass.
 if gate:opts.append(((complete>0,len(sides),movies>0, min(idleSec,40)/40+min(ad,12)/12+min(delta,18)/18+sum(vals)/36, -rankS),c['candidate']))
(D/'candidate-gates.json').write_text(json.dumps(scores,ensure_ascii=False,indent=2)+'\n');print(json.dumps(scores,ensure_ascii=False),file=sys.stderr)
if not opts:sys.exit(3)
print(max(opts)[1]);
