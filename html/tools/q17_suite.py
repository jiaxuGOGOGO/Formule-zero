#!/usr/bin/env python3
"""Offline only. From the source directory: python3 tools/q17_suite.py matrix OUT [A B C]; or formal OUT; or strict OUT. One process/case, no random rerolls or overwrites."""
import concurrent.futures as cf,subprocess as sp,sys,os,pathlib,json,time,hashlib
root=pathlib.Path(__file__).resolve().parents[1];mode=sys.argv[1];out=pathlib.Path(sys.argv[2]).resolve();out.mkdir(exist_ok=True,parents=True)
if mode not in ('matrix','formal','strict'):raise ValueError(mode)
plan=json.loads((root/'qa/q17/plan.json').read_text());jobs=[]
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
files=[root/'index.html',root/'tools/replay.html',*sorted((root/'src').glob('*.js')),root/'vendor/three.min.js',root/'tools/q17_race.cjs',root/'tests/load.js',root/'tests/driver.js',root/'qa/q17/plan.json',root/'qa/q17/policy.cjs',root/'qa/q17/common.cjs',root/'qa/compat/check_core.js',root/'qa/compat/strict_cli.cjs']; fingerprint={str(p.relative_to(root)):sha(p) for p in files};
for cand in (sys.argv[3:] or ['A','B','C']) if mode=='matrix' else ['default']:
 for c in plan['cases']:jobs.append((cand,c))
if mode=='strict' and not all((out/(c['id']+'.native.json.gz')).is_file() for _,c in jobs):raise FileNotFoundError('Require six original F10s in OUT')
logdir=out/('console-'+mode);logdir.mkdir(exist_ok=True);manifest=out/(mode+'-source.json');manifest.open('x').write(json.dumps(fingerprint,indent=2)+'\n');
def run(job):
 cand,c=job;path=(out/cand if mode=='matrix' else out);path.mkdir(parents=True,exist_ok=True); env=dict(os.environ);env.pop('Q17_CANDIDATE',None)
 if mode=='matrix':env['Q17_CANDIDATE']=cand
 name=cand+'_'+c['id'];f=(logdir/(name+'.log'));args=['node','--max-old-space-size=1800','tools/q17_race.cjs',c['driver'],c['arm'],str(path)]+(['--formal'] if mode=='formal' else []) if mode!='strict' else ['node','--max-old-space-size=1800','qa/compat/strict_cli.cjs',str(path/(c['id']+'.native.json.gz'))];start=time.monotonic()
 with f.open('x') as fp: proc=sp.run(args,cwd=root,env=env,stdout=fp,stderr=sp.STDOUT)
 if proc.returncode:raise RuntimeError(name+' FAILED: '+f.read_text()[-1800:]);
 if mode=='strict':
  value=json.loads(f.read_text());assert value['sameBuildPass'] and all(x.get('pass') and x['trace']['max_abs']==0 for x in value['strict']);(path/(c['id']+'.strict.json')).open('x').write(json.dumps(value,indent=2)+'\n');msg='strict PASS'
 else:
  value=json.loads((path/(c['id']+'.summary.json')).read_text());msg='P%d %.3fs, ready %d/%.2fs, recover %d'%(value['player']['pos'],value['player']['finishT'],value['ready']['count'],value['ready']['seconds'],value['recoveries'])
 print(name,msg,'wall',round(time.monotonic()-start,1),flush=True);return name
print('START',mode,len(jobs),'workers',os.environ.get('Q17_JOBS','4'),flush=True)
with cf.ThreadPoolExecutor(max_workers=int(os.environ.get('Q17_JOBS','4'))) as ex:
 for result in cf.as_completed([ex.submit(run,j) for j in jobs]):result.result()
assert fingerprint=={str(p.relative_to(root)):sha(p) for p in files},'Source changed during suite';print('DONE',mode,'source stable',flush=True)
