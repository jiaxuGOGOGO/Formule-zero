'use strict';
/* T-023 key-sequence search (design aid, NOT a reference). Writes candidate key files into <dir>.
 * Family: W down @0; W up @a (coast); S down @b, S up @c; W down again @d.  */
const fs = require('fs');
const d = process.argv[2];
const list = [];
const E = (t, type, code) => ({ tick: t, type, code });
for (const a of [40, 70, 100, 130]) for (const gap of [0, 20, 40]) for (const L of [40, 80, 120]) for (const re of [0, 30, 60, 120]) {
  const b = a + gap, c = b + L, dd = c + re;
  if (dd > 560) continue;
  const ev = [E(0, 'keydown', 'KeyW'), E(a, 'keyup', 'KeyW'), E(b, 'keydown', 'KeyS'), E(c, 'keyup', 'KeyS'), E(dd, 'keydown', 'KeyW')];
  const f = d + '/h_' + a + '_' + b + '_' + c + '_' + dd + '.jsonl';
  fs.writeFileSync(f, ev.map(e => JSON.stringify(e)).join('\n') + '\n'); list.push(f);
}
fs.writeFileSync(d + '/list2.txt', list.join('\n') + '\n');
console.log(list.length);
