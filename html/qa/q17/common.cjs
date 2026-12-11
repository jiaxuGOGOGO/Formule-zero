'use strict';
// Copied read-only from q12/qa/matches/telemetry.cjs copy/csv, 2026-12-02.
// No dependency on Q12 runtime, game or previous result files.
const copy = x => x == null ? null : JSON.parse(JSON.stringify(x));
function csv(rows,columns) {
  const cell=v=>{if(v==null)return '';const s=typeof v==='object'?JSON.stringify(v):String(v);return /[",\n\r]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;};
  return columns.join(',')+'\n'+rows.map(r=>columns.map(k=>cell(r[k])).join(',')).join('\n')+'\n';
}
module.exports={copy,csv};
