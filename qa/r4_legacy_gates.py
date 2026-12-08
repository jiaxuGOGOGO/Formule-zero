#!/usr/bin/env python3
"""Run after saving q18_r2_unit_verify.cjs and q18_r3_verify.cjs stdout beside this audit output."""
import json,sys
from pathlib import Path
p=Path(sys.argv[1]); r2,r3=[json.loads((p/f'{n}.json').read_text()) for n in ('r2','r3')];z=r2['zoneAndCrossing'];e=r2['energySeparation'];d=r2['rearAndDefense'];s=r2['sealedCorridor'];lr=r3['leftRightAndSwitchback'];h=r3['explicitCommitGuard'];a=r3['sameStartAttackCompare'];v=r3['sameStartDefendCompare'];pc=r3['pitCancelCrossEntry'];out={}
out['zone_only_open_and_commit']=not z['outZoneInZone'] and z['outJOutcome']=='discarded' and z['inZoneInZone'] and z['inJOutcome']=='accepted' and z['commitOutsideOutcome']=='discarded' and z['commitOutsideReason']=='outside_zone_commit'
out['no_stale_zone_latch']=z['latchBeforeExit'] and z['staleLatchOutcome']=='discarded'
out['accepted_action_crosses_boundary']=z['openCross']==z['commitCross']=='accepted' and z['activeBeforeExit'] and z['crossExitResult']=='in_progress'
out['no_battery_only_hard_gate']=z['lowEnergyOpen']=='accepted' and z['lowEnergyReady'] and a['innerLowE12']['commit'].startswith('accepted:')
out['independent_E']=z['outManualE']['decision']=='accepted' and e['manualPressDuringDuel']['decision']=='accepted' and e['manualPreserved'] and e['manualLeftAfterResolve']>0 and e['duelBoostDuring']>0 and e['useVsSave']['distGainM']>0
out['warn_not_attack_and_retreat_not_win']=d['jDuringWarnOutcome']=='discarded' and not d['naturalRetreatSuccess']
out['sealed_stays_selected_and_cuts_assist']=s['opened'] and s['active'] and s['choiceStayed'] and s['blockedObserved'] and s['blockedReason']=='opponent_sealed' and s['duelBoostAfterBlock']==0
out['left_right_turn_semantics']=lr['hasBothCorners'] and all(lr[f'{k}CornerCenterRival']['inner']['screenSide']==i and lr[f'{k}CornerCenterRival']['outer']['screenSide']==o for k,i,o in [('left','左内','右外'),('right','右内','左外')])
out['switchback_only_when_distinct']=all(not lr[f'{k}CornerCenterRival']['middle']['present'] and lr[f'{k}CornerOffCenterRival']['middle']['present'] and lr[f'{k}CornerOffCenterRival']['middle']['safe'] for k in ['left','right'])
out['no_keyrepeat_or_timeout_default']=h['openRes'].startswith('accepted') and h['heldRes'].startswith('discarded') and h['repeatRes'].startswith('discarded') and not h['afterTimeout']['active'] and h['afterTimeout']['lastReason']=='timeout'
out['same_start_physical_attack']=all(x['commit'].startswith('accepted') for x in a.values()) and a['innerHighE']['latAt1s']!=a['outerHighE']['latAt1s']
out['same_start_physical_defense']=v['holdInner']['opened'] and v['holdMiddle']['opened'] and v['noInput']['opened'] and v['holdInner']['commit'].startswith('accepted') and v['holdMiddle']['commit'].startswith('accepted') and v['holdInner']['latTrace']!=v['holdMiddle']['latTrace'] and v['noInput']['commit']=='no_input'
x,y=pc['cancelledBeforeEntry'],pc['keptBookedControl'];out['real_pit_entry_control']=x['bookDecision']==y['bookDecision']==x['cancelDecision']=='accepted' and x['reqBeforeEntry'] is None and not x['enteredPit'] and y['reqBeforeEntry'] is not None and y['enteredPit'] and x['endS']>x['pitEntryS'] and y['endS']>y['pitEntryS']
report={'gates':out,'allPass':all(out.values()),'note':'The raw R3 plan-only alongside check is a legacy diagnostic, not proof of live window/road/keys. Use r4_core_verify and browser evidence.'};(p/'legacy-gates.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n');print(report);sys.exit(0 if report['allPass'] else 1)
