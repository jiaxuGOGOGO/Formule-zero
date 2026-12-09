'use strict';
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
require(path.join(ROOT, 'src', 'arbiter.js'));
require(path.join(ROOT, 'src', 'q18_modes.js'));
require(path.join(ROOT, 'src', 'q18_inputs.js'));
for (const f of ['config', 'q17_tune', 'q13_tyres', 'q13_pit', 'q14_balance', 'track', 'sim', 'weather2', 'ai', 'shadow13', 'raceline', 'q11_duel','q18_r7','q18_r11', 'q18_r12', 'replay', 'camera', 'insight', 'build_info']) { try { require(path.join(ROOT, 'src', f + '.js')); } catch (e) { if (f !== 'build_info') throw e; } }
module.exports = { M2: globalThis.M2, ROOT };
