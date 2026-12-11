import json,pathlib,subprocess,math,collections
O=pathlib.Path(__file__).resolve().parents[1]/'evidence/browser';R=json.loads((O/'summary.json').read_text())
for s in R['scenes']:
 f=json.loads((O/pathlib.Path(s['trace_file']).name).read_text());counts=collections.Counter((x.get('selection')or{}).get('mode','missing') for x in f);s['mode_frames']=dict(counts)
 s['position_values']=sorted(set(x['model']['position'] for x in f if x.get('model') and x['model'].get('position') is not None))
 s['window_choices']=sorted(set(tuple(x['legal']) for x in f if (x.get('selection')or{}).get('mode')=='window'))
 s['hold_exposes_actions']=sum(bool(x['legal'] or x['dom'] or x['drawn']) for x in f if (x.get('selection')or{}).get('automaticHold'))
 s['active_confirmation_duplicate_frames']=sum(x['ui']['visible'] and ('已选' in x['ui']['text'] or '执行' in x['ui']['text']) and x['keybar']['visible'] and any(v in x['keybar']['text'] for v in ['已选','正在执行','车体变线']) for x in f if (x.get('selection')or{}).get('mode')=='active')
 s['first_relation_events']=[dict(x['firstRelation']) for i,x in enumerate(f) if x.get('firstRelation') and (i==0 or f[i-1].get('firstRelation')!=x['firstRelation'])]
 s['car_continuity_outliers']=[]
 for i,(a,b) in enumerate(zip(f,f[1:])):
  dt=b['sim']-a['sim'];travel=math.hypot(b['p']['x']-a['p']['x'],b['p']['y']-a['p']['y'])
  if dt>0 and travel>max(a['p']['v'],b['p']['v'])*dt+1:s['car_continuity_outliers'].append({'index':i,'dt':dt,'travel':travel,'a':a['p'],'b':b['p']})
 s['visible_player_projection_frames']=sum(x['p']['project'] is not None for x in f)
 s['native_audio_started']=sum(x.get('speechStarted',False) for x in s['audio'].get('events',[]))
 s['native_audio_errors']=[x for x in s['audio'].get('events',[]) if x.get('speechError')]
 s['keymap_boundary_mismatches']=[]
 for i,x in enumerate(f):
  sel=x.get('selection')or{};keys=sel.get('keys')or{}
  if sel.get('mode')=='window':
   for item in x['dom']:
    text=item['text'];sde=item['side'];wanted={'inner':['KeyA','ArrowLeft'],'outer':['KeyD','ArrowRight'],'middle':['KeyJ','Space']}.get(sde,[])
    if wanted and not any(keys.get(k)==sde for k in wanted):s['keymap_boundary_mismatches'].append({'index':i,'side':sde,'domText':text,'keys':keys})
 s['render_sample_hz']=(len(f)-1)*1000/(f[-1]['wall']-f[0]['wall']) if len(f)>1 else None
R['total_presented_sample_frames']=sum(s['frame_count'] for s in R['scenes'])
R['checks']={'zero_engine_errors':not R['errors'],'zero_external_requests':not R['external_requests'],'keys_zero_silence':len(R['keys'])==16 and all(x['added']>0 for x in R['keys']),'all_frame_set_consistent':all(not(s['set_mismatches'] or s['boundary_frames'] or s['keymap_boundary_mismatches']) for s in R['scenes']),'hold_zero_choices':all(s['hold_exposes_actions']==0 for s in R['scenes']),'active_no_duplicate_confirmation':all(s['active_confirmation_duplicate_frames']==0 for s in R['scenes']),'continuous_physical_car':all(not s['car_continuity_outliers'] for s in R['scenes'])}
# Cuts only: concatenated views preserve original wall-clock speed and game-authored slow-down. No audio.
parts=[O/(n+'.mp4') for n in ['attack_base','attack_low','attack_hug']]
if all(p.exists() for p in parts):
 lst=O/'attack_concat.txt';lst.write_text(''.join("file '"+str(p)+"'\n" for p in parts))
 out=O/'01_attack_views_original_wall_speed.mp4'
 subprocess.run(['ffmpeg','-y','-hide_banner','-loglevel','error','-f','concat','-safe','0','-i',str(lst),'-c','copy','-movflags','+faststart',str(out)],check=True)
 R['review_videos']=[{'file':str(out),'segments':['attack_base','attack_low','attack_hug'],'speed':'Native interaction wall-time; deliberate game decision slowdown retained; no setpts/retiming','audio':'silent (no captured audio stream)','capture':'Python Playwright record_video, system Chromium file:// offline; trim scene initialization and concatenate three independent same-initial-condition replays'}, {'file':str(O/'defense_clash_base.mp4'),'segments':['defense_clash_base'],'speed':'Native interaction wall-time, no retiming','audio':'silent (no captured audio stream)','capture':'Python Playwright record_video, system Chromium file:// offline'}]
 for v in R['review_videos']:
  v['ffprobe']=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_entries','stream=codec_name,width,height,r_frame_rate,codec_type:format=duration','-of','json',v['file']]))
(O/'summary.json').write_text(json.dumps(R,ensure_ascii=False,indent=2))
print(json.dumps({'checks':R['checks'],'scenes':[{'name':s['name'],'modes':s['mode_frames'],'choices':s['window_choices'],'pos':s['position_values'],'hold':s['auto_hold_frames'],'mismatch':len(s['set_mismatches']),'boundary':len(s['boundary_frames']),'audio_started':s['native_audio_started'],'first_relation':s['first_relation_events']} for s in R['scenes']]},ensure_ascii=False,indent=2))
