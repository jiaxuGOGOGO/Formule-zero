'use strict';
/* T-023 design aid: E-pulse candidates on top of the best W/S sequence (130/130/170/170). */
const fs = require('fs');
const d = process.argv[2];
const E = (t, type, code) => ({ tick: t, type, code });
const base = [E(0, 'keydown', 'KeyW'), E(130, 'keyup', 'KeyW'), E(130, 'keydown', 'KeyS'), E(170, 'keyup', 'KeyS'), E(170, 'keydown', 'KeyW')];
const list = [];
for (const t of [0, 30, 60, 170, 200, 260]) {
  for (const code of ['KeyE', 'ShiftLeft']) {
    const ev = base.concat([E(t, 'keydown', code), E(t + 40, 'keyup', code)]).sort((a, b) => a.tick - b.tick);
    const f = d + '/e_' + code + '_' + t + '.jsonl';
    fs.writeFileSync(f, ev.map(e => JSON.stringify(e)).join('\n') + '\n'); list.push(f);
  }
}
fs.writeFileSync(d + '/liste.txt', list.join('\n') + '\n');
console.log(list.length);
