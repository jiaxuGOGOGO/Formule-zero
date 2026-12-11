/* Compact facts for the written report. node qa/r6_report_facts.cjs <r6_verify.json> <r6_f10_branches.json> */
'use strict';
const fs = require('fs');
const V = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')), F = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
console.log('VERIFY ' + JSON.stringify({ build: V.build, node: V.node, quick: V.quick, subsetOnly: V.subsetOnly, total: V.total, passed: V.passed }));
console.log('RULES ' + JSON.stringify(V.rules));
for (const t of V.results) {
  const body = t.detail !== undefined ? t.detail : t.value !== undefined ? t.value : t.result !== undefined ? t.result : t;
  if (/^NATURAL/.test(t.name)) { for (const m of Object.keys(body || {})) console.log('NATURAL ' + m + ' ' + JSON.stringify(body[m])); continue; }
  console.log('TEST ' + (t.pass ? 'PASS ' : 'FAIL ') + t.name + ' ' + JSON.stringify(body).slice(0, 2600));
}
console.log('F10 ' + JSON.stringify({ build: F.build, pass: F.pass, quick: F.quick, simSecondsPerRace: F.simSecondsPerRace, totals: F.totals, failures: F.failures }));
const seen = new Set(), T = { distinctWindows: 0, optionsAtFork: { 0: 0, 1: 0, 2: 0 }, optionLabels: {}, pressedInLog: 0, pressTitles: {}, noPressTitles: {}, unsettledPressBranches: 0,
  noPressLetThroughButPressHeld: 0, anyForcedBrakeOrLift: 0, branchContactsWithPlayer: 0, prefixNonZero: 0, loggedBranchNotExact: 0 };
for (const r of F.races) {
  console.log('RACE ' + JSON.stringify({ driver: r.driver, seed: r.seed, strictReplayPass: r.strictReplayPass, traceMaxAbs: r.traceMaxAbs, defenseWindows: r.defenseWindows, f10: r.f10 || null }));
  for (const B of r.windows) {
    const k = [r.driver, B.targetId, B.forkT].join('|'); if (seen.has(k)) continue; seen.add(k);
    T.distinctWindows++; T.optionsAtFork[Math.min(2, B.options.length)]++;
    for (const o of B.options) T.optionLabels[o.label] = (T.optionLabels[o.label] || 0) + 1;
    if (B.loggedSide) T.pressedInLog++;
    if (B.prefixMaxAbs !== 0) T.prefixNonZero++;
    const none = B.branches.find(b => b.id === 'none'), pressed = B.branches.filter(b => b.id !== 'none' && !b.error);
    if (none && !none.error) T.noPressTitles[none.title || '(未结算)'] = (T.noPressTitles[none.title || '(未结算)'] || 0) + 1;
    for (const b of pressed) { const t = b.title || '(' + b.endedBy + ' 未结算)'; T.pressTitles[t] = (T.pressTitles[t] || 0) + 1; if (!b.title) T.unsettledPressBranches++;
      if ((b.rival.forcedBrakeS || 0) > 0 || (b.rival.forcedLiftS || 0) > 0) T.anyForcedBrakeOrLift++; }
    if (none && none.rivalAheadAtEnd && pressed.some(b => !b.rivalAheadAtEnd)) T.noPressLetThroughButPressHeld++;
    for (const b of B.branches) { if (!b.error) T.branchContactsWithPlayer += b.contactsWithPlayer || 0; if (b.isLogged && !(b.reproducesLog && b.reproducesLog.exact)) T.loggedBranchNotExact++; }
    console.log('  WIN ' + [r.driver + '/s' + r.seed, '#' + B.windowId, B.targetId, 't=' + B.forkT, B.forkBasis, 'logged=' + (B.loggedSide || 'none'), 'opts=' + B.options.map(o => o.side + ':' + o.label).join('+')].join(' ') + ' || ' +
      B.branches.map(b => b.error ? b.id + ':' + b.error : [b.id, b.title || '(' + b.endedBy + ')', b.rivalAheadAtEnd ? 'PASSED' : 'behind', 'gap ' + b.endGapM, 'lat ' + b.rival.maxAbsLatDeltaM, 'brk ' + b.rival.brakeS, 'lift ' + b.rival.liftS, 'forced ' + b.rival.forcedBrakeS + '/' + b.rival.forcedLiftS].join(' ')).join(' | '));
  }
}
console.log('F10_TALLY ' + JSON.stringify(T));
