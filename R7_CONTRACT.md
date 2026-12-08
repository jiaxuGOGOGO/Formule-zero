# Q18 R7 implementation contract (dev-internal; binding for all implementers)

Full design: `D:\Q18_R5_完整交付包_b366b8c211a7\Q18_R5_完整交付包_b366b8c211a7\Q18_R6_完整交付包_80d6c928ac6d\docs\Q18_R7_架构勘察与实现规格书.md`
(sections 3, 5, 7 and **section 10, which overrides earlier sections**). Read it first.

Work tree: `C:/Users/WINDOWS/AppData/Local/Temp/gencode/r7` (copy of R6 source `80d6c928ac6d`).
Untouched baseline tree (NEVER edit): `C:/Users/WINDOWS/AppData/Local/Temp/gencode/base`.
Node: `export PATH="/c/Users/WINDOWS/AppData/Local/Temp/gencode/node/node-v24.18.1-win-x64:$PATH"` (no system node).
Shell is Git Bash on Windows. No `/tmp` (use `C:/Users/WINDOWS/AppData/Local/Temp/gencode/...`).

## 0. Non-negotiable rules

1. **Zero regression when off.** With `spec.q18_r7` absent, behaviour must be bit-identical to R6.
   Check after EVERY hook you add to an existing file:
   ```
   cd C:/Users/WINDOWS/AppData/Local/Temp/gencode/r7
   node qa/r6_r5_parity.cjs ../ev_r7/parity_r7_off.json && node qa/r6_report_tools.cjs parity ../ev_base/parity_local_base.json ../ev_r7/parity_r7_off.json
   ```
   Must print `PARITY_IDENTICAL (35 fields)`. (`../ev_base/parity_local_base.json` was produced on this machine from the
   untouched source; the fingerprint file shipped in the delivery package does NOT match on this machine because of
   cross-platform float differences - do not use it.) Takes a few minutes; run it, do not skip it.
2. Every hook in an existing file is an **explicit branch**: `cond ? newExpr : <original expression, character-identical>`
   or `if (r7thing) {...}` placed so the original statements still execute unchanged when the R7 object is absent.
   Never "multiply by 1 / add 0". Never reorder existing float operations.
3. R7 off => no `spec.q18_r7` key, no R7 fields on car objects, no `snap.r7`, no R7 events, no extra PRNG draws.
4. Randomness: sim layer may use ONLY `M2.fairU(seed, kind, a, b, n, slot)` with kinds 1701-1709 (grep first that they are
   unused). Never call existing sequential rngs. Presentation layer uses its own PRNG / Math.random, never touches `run`.
5. R7 constants live in a closure object `R7` inside `src/q18_r7.js`; expose as `M2.q18R7.rules` (lowercase path).
   Do NOT add new UPPERCASE tables on `M2` (replay.js auto-collects those into the rules snapshot).
6. Trace row stays 18 columns per car. R7 state never goes into the trace. R7 state changes go to events `q18r7_*`.
7. Sim layer (`q18_r7.js`, hooks) never references `THREE`, `document`, `window`, `performance`, `Date`, `Math.random`.
   Presentation layer reads only the snapshot (`snap.r7`, `snap.cars`), never holds `run`, never calls sim functions.
8. Never modify physics dt, never add time scaling, never write a car's position / velocity / heading directly.
   R7 influences cars ONLY through controller requests (route target, pedal, brake fraction, grip-use cap) and through
   the documented physical terms (far-tow drag reduction, harvest factor, surface-heat grip/wear factors, energy credit).
9. No virtual speed buff for the player. No scripted "success": pass/fail is whatever the native sim produces.
10. AI must not read player keys or R7 player-side enums. AI decisions read car physical state only, sampled with the
    AI's perception delay (keep a small ring buffer of the player's `(t, s, lat, latV, v)`).
11. Report honestly. If something does not work or was not tested, say so. Do not tune a test until it passes;
    do not weaken an assertion to get green. Do not claim results you have not observed.

## 1. Gating

- `src/app.js`: parse `?r7=p0|p1|p2|full` (anything else / absent / `off` => null). Only meaningful when `R6_MODE === 'p2a'`.
  `if (R7_MODE) spec.q18_r7 = R7_MODE;` next to the r6 line. Add `q18_r7` to the `respec()` whitelist loop
  (do NOT add q18_r5/q18_r6 there - leaving R6 behaviour as is). No build-time default injection for R7.
- `src/q11_duel.js`: `const R7_LEVELS=Object.freeze({p0:1,p1:2,p2:3,full:4}); const r7Level=r=>r6Level(r)>=3?(R7_LEVELS[r.spec.q18_r7]||0):0;`
  In `init`, after the r6Init line: `if(r7Level(r)>0&&M2.q18R7)M2.q18R7.init(r,r7Level(r));`
  Export the internals R7 needs as ONE frozen lowercase object, e.g.
  `M2.q11x=Object.freeze({trackGap,legal,resources,q15Gap,q18ZoneAt,r6Level,r7Level,r6OpponentPlan,r6Corner,abandon});`
- R7 run state: `r.q11.r7` (created by `M2.q18R7.init`). Callbacks installed on the run only by init:
  `r.q18R7Ctl = car => ...` (controller overrides, see 3), mirroring the existing `r.q18R6Room` pattern.
- New module `src/q18_r7.js` (sim, IIFE on globalThis like the others): add `<script src="src/q18_r7.js"></script>`
  to `index.html` right after `src/q11_duel.js`; add to `tools/build.js` ENG set; add to `tools/replay.html` after
  q11_duel; add to `tests/load.js` list after `q11_duel`.
- New module `src/r7_juice.js` (presentation): script tag in `index.html` right after `src/fx3d.js`. NOT in ENG,
  NOT in replay.html, NOT in tests/load.js. (The sim agent adds BOTH script tags; if `src/r7_juice.js` does not exist
  yet create a 3-line placeholder `M2.r7Juice` stub ONLY if the file is missing - the presentation agent owns it.)
- `src/replay.js` audit regex (line ~105): add `q18r7_`. `Run.snapshot()` events filter regex already matches `q18_`?
  NO - `q18r7_` does not match `q18_`; R7 provides its own recent-event tail in `snap.r7.events`.

## 2. File ownership (to avoid edit collisions)

- SIM agent: `src/q18_r7.js`, `src/sim.js`, `src/q13_tyres.js`, `src/ai.js`, `src/raceline.js`, `src/q11_duel.js`,
  `src/replay.js`, `src/app.js`, `index.html`, `tools/build.js`, `tools/replay.html`, `tests/load.js`, `qa/r7_*.cjs`.
- PRESENTATION agent: `src/r7_juice.js`, `src/render3d.js`, `src/audio.js`, `src/q14_ui.js`, `src/camera.js`,
  `src/fx3d.js` (avoid if possible). Must NOT edit app.js / index.html / build.js / sim files.
  app.js wiring needed by presentation is exactly ONE call that the SIM agent adds inside `frame()` right after
  `M2.q14UI.tick(...)`: `if (M2.r7Juice && snap && snap.r7) M2.r7Juice.frame(snap, dtWall, now, { tone, cam });`
  (use the real local variable names in frame()). Everything else presentation hooks from render3d / q14_ui itself.

## 3. Sim hooks (exact shape)

| Where | Hook |
| --- | --- |
| `sim.js` Run ctor, near `q11Enabled` | nothing needed (R7 lives under `this.q11.r7`) |
| `sim.js` `_drafts()` end | `if (this.q11 && this.q11.r7) M2.q18R7.air(this);` -> sets `c.r7Tow` (0..towMax) and `c.r7HarvK` only on cars when R7 on |
| `sim.js` carStepG1 drag (line ~402) AND `windPhysics.drag()` (Q18 uses wind physics!) | reduction: `c.r7Tow ? Math.min(0.6, <orig reduction> + c.r7Tow) : <orig reduction>` |
| `sim.js` `enAcct` harvest | `if (c.r7HarvK != null) h *= c.r7HarvK;` placed before the existing `Math.min` cap line |
| `q13_tyres.js` `publish` | after `q.gripK = ...`: `if (c.r7s) q.gripK *= c.r7s.gripK;` |
| `q13_tyres.js` `integrate` | `const dw0 = <orig>; const dw = c.r7s ? M2.q18R7.wear(c, dw0) : dw0;` (wear() applies heat multiplier with the hard 4% cumulative cap) |
| `ai.js` `decide()` right after the `env.q15RouteLat = ...` setup and before `policy(...)` | `const r7c = run.q18R7Ctl ? run.q18R7Ctl(c) : null; if (r7c) { env.r7 = r7c; if (r7c.route) env.q15RouteLat = r7c.route; }` then pass adjusted copies of `ctl14.ctl`/`ctl14.lv` to policy only when `r7c` has overrides (`brakeUseK`, `brakeMarginK`, `gripUseK`, `followK`) |
| `ai.js` after policy (next to the r6 lift block) | `if (r7c && r7c.pedal) {...}`: forced pedal for telegraph stab (`{pedal:'brake', bv}`), fluster (`throttle -> coast`) |
| `ai.js` policy `fMul` | `(env.r7 && env.r7.followK != null ? fMul0 * env.r7.followK : fMul0)` |
| `raceline.js` `safety15` | grip cap: where `.98` is the safe-use cap (`solve16(kap,.98,...)`, `clamp(lv.grip_use,.4,.98)`) use `opt && opt.r7Cap ? opt.r7Cap : .98`; ai.js passes `r7Cap` in the opt object only when `env.r7 && env.r7.gripCap` |
| `q11_duel.js` `q16Step` | after `if(q.r6)r6Step(r);` add `if(q.r7)M2.q18R7.step(r);`. At r7 level>=2 skip the R5 attack lock block; at level>=3 skip the R6 defence warning block (R7 owns defence). Level 1 (p0): R6 flow untouched. |
| `q11_duel.js` `q16Input` top | `if(q.r7){const d7=M2.q18R7.input(r,inp);if(d7)return d7;}` R7 returns a decision only for keys it owns at the current level (KeyB always; A/D/arrows/J/Space attack keys at level>=2 when no legacy defence window/warning is open; all duel keys at level>=3), else null |
| `q11_duel.js` `r6OpponentPlan` | optional 5th param `keyTag` used in the plan key instead of the zone id when provided (default path unchanged); concede threshold: `r.q11.r7 ? O.grip / M2.q18R7.gripBase(r) < R7.concedeRatio : O.grip < R6_RULES.concedeGrip`; at r7 level 4 a non-defending rival (AI-5) is routed to R7's opportunist logic instead of `concede` |
| `q11_duel.js` `contact()` | first line: `if(r.q11&&r.q11.r7)M2.q18R7.contact(r,a,b,tier);` |
| `q11_duel.js` `q17Control` | when R7 reports overlap > 35% for the player's active R7 engagement, do not apply the yield brake/coast branch |
| `sim.js` `_key` / key sets | `KeyB` accepted as a control key only when `this.q11 && this.q11.r7` |
| `sim.js` `snapshot()` | `if (this.q11 && this.q11.r7) snap.r7 = M2.q18R7.snapshot(this);` |
| `sim.js` `handle()` grid-snap regex | include `KeyB` only via an R7 branch |

## 4. `M2.q18R7` API (sim)

`init(r, level)`, `step(r)`, `air(run)`, `wear(c, dw0)`, `gripBase(r)`, `ctl(r, car)` (installed as `r.q18R7Ctl`),
`input(r, inp)`, `contact(r, a, b, tier)`, `snapshot(r)`, `state(r)` (deep copy for QA), `rules`,
`route(spec)` (pure geometry helper, exported for QA unit tests), `corners(T)` (window table per corner).

Events (all `physicalOnly:true`): `q18r7_init` (level, rules, corners), `q18r7_surge` (on/off),
`q18r7_tele` (car, type 'early'|'late', cornerId, t0, C, heat), `q18r7_peak` (car, sweetLo, sweetHi),
`q18r7_window` (id, kind 'attack'|'defend'|'melee', targetId, cornerId, sg, dOpen, dClose, options[]),
`q18r7_press` (windowId, key, route, tPress, buffered, coyote, armed), `q18r7_commit` (windowId, route, counter,
sweet, critical, shown, judge facts), `q18r7_outplay` (scene id, victimId, punish params), `q18r7_ai_move` (car, move,
perceivedAtT, basis), `q18r7_credit` (lostWork, eta, creditE), `q18r7_result` (windowId, kind, route, success,
positions, overlapMax, contacts:{target:n,third:n,thirdIds:[]}, critical, scene, columns{judge,exec,result}),
`q18r7_miss` (window closed without commit, reason).

## 5. Snapshot contract `snap.r7` (plain JSON-able, built fresh, cheap)

```
{ level, t, surge:bool, sg: next corner sign for the player (+1 left turn, -1 right turn) or 0,
  cars: { [id]: { zone:'clean'|'tow'|'turb', tow:0..1, h:0..1, C:0..1|null,
                  tele: null | { type:'early'|'late', t0, peakT|null, phase:'windup'|'peak'|'after' },
                  fluster:bool, punish:bool, headFlash:bool, pers:'predator'|'fortress'|'opportunist'|null } },
  win: null | { id, kind:'attack'|'defend'|'melee', targetId, cornerId, sg, openT, closeDist, dist,
                cards:[ {slot:'left'|'mid'|'right', key:'left'|'mid'|'right', route, name, sub, enabled} x3 ],
                sweet: null | { lo, hi }, armed: null | { slot, sinceT } },
  act: null | { id, kind, route, targetId, critical:bool, scene|null, sinceT },
  events: [ last ~6 s of q18r7_* events, oldest first ] }
```
Card slot rule (binding): cards are ordered by SCREEN side. Left turn (sg=+1): left card = inside option
(Divebomb / Block Inside), right card = outside option (Outside Sweep / Yield & Counter). Right turn: swapped.
Mid card is always Switchback / Hold Line. Keys: `KeyA`/`ArrowLeft` = left card, `KeyD`/`ArrowRight` = right card,
`KeyJ`/`Space` = mid card. `KeyB` = Surge toggle.
Scene ids: `cheeky_dive`, `ankle_breaker`, `feint`, `door_slam`, `nice_try`, `ole_matador`.

## 6. Levels

- p0: air zones + far tow, surface heat, Surge key, composure, telegraphs (real control inputs), relative concede.
- p1: + attack windows (two-anchor routes), sweet spot, buffer/coyote/hold-release, counter judgement, Critical
  Outplay (fluster, lock-up understeer on a late-telegraph rival), feint + credit, no-back-out when overlap > 35%.
- p2: + defence triple choice (always 3 cards), AI attack moves with perception delay, lock-up understeer on a
  mis-committed AI, melee window, contact attribution target vs third car.
- full: + AI 8-dim personalities (table in spec 5.4 with AI-1 con 58 / dfn 58), AI-5 opportunist (no `concede`).

## 7. Measured facts to design against (R6 p2a natural race, D2, 150 s)

Approach speeds (mean) at distance d before corner entry: T1 d=80..30: 15.3-15.7 (max 17.1), brakes from ~d=20;
T3 d=34..13: 15.9-16.3 (max 18.2); T5 d=80..30: 13.0 -> 17.4 (max 19.1), barely brakes (16.7 at d=8);
T6 d=34..13: 14.0-16.0. Track loopB: TOTAL 422.3, HW 3.2, car 1.5 x 0.75. Corners: T1 s0=150 R6 left; T2 s0=183.4 R20
left; T3 s0=250.8 R8 RIGHT; T4 s0=259.2 R8 left; T5 s0=351.7 R12 left; T6 s0=406.6 R10 left. `lat` > 0 = left.
Q18 uses `wind_physics` (drag goes through `windPhysics.drag`), `q13` tyres, `lines` (per-car racing line
`M2.lines.E(mem.lnB, s)`), q15/q16/q17 controller (`M2.q15Safety.control`, same-route friction envelope).
AI-5 has `lv.defend === false` (aggr 0.3 < 0.4).
