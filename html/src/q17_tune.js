/* Q17 universal tune candidates. The same chosen spec applies to every car and
 * both active/idle arms. No seed, identity, rank or finishing-time branches.
 * Load after config.js. Browser uses DEFAULT; Node may select Q17_CANDIDATE. */
(function (root) {
  'use strict';
  const M2 = root.M2;
  const DEFAULT = 'D';
  const candidates = Object.freeze({
    A: Object.freeze({ id:'A', rangeM:9, gapS:.55, latchS:.60, groundDf:.004, driveEfficiency:.12, exitEfficiency:.025, perfectRhythmS:24, goodRhythmS:14, thermalEfficiencyC:3, treadEfficiency:.035, brakePreviewS:.10, brakeReleaseS:.10, throttleHeadroom:.11 }),
    B: Object.freeze({ id:'B', rangeM:10.5, gapS:.62, latchS:.70, groundDf:.006, driveEfficiency:.16, exitEfficiency:.03, perfectRhythmS:28, goodRhythmS:16, thermalEfficiencyC:4, treadEfficiency:.06, brakePreviewS:.09, brakeReleaseS:.13, throttleHeadroom:.14 }),
    C: Object.freeze({ id:'C', rangeM:12, gapS:.70, latchS:.80, groundDf:.008, driveEfficiency:.19, exitEfficiency:.035, perfectRhythmS:32, goodRhythmS:18, thermalEfficiencyC:5, treadEfficiency:.08, brakePreviewS:.08, brakeReleaseS:.16, throttleHeadroom:.17 }),
    D: Object.freeze({ id:'D', rangeM:11.5, gapS:.67, latchS:.75, groundDf:.007, driveEfficiency:.175, exitEfficiency:.032, perfectRhythmS:30, goodRhythmS:17, thermalEfficiencyC:4.5, treadEfficiency:.07, brakePreviewS:.085, brakeReleaseS:.145, throttleHeadroom:.155 })
  });
  const requested = typeof process !== 'undefined' && process.env ? process.env.Q17_CANDIDATE : null;
  const selected = Object.prototype.hasOwnProperty.call(candidates,requested) ? requested : DEFAULT;
  const clamp = (v,a,b) => Math.max(a,Math.min(b,v));
  const smooth = v => { const x=clamp(v,0,1);return x*x*(3-2*x); };
  function groundDownforce(base,v) {
    // Suspension/platform efficiency ramps into the medium-speed band. The
    // actual G1 force remains df(v)*v², paid for by real tyre loads/abrasion.
    const band=smooth((v-6)/5)*(1-.5*smooth((v-19)/6));
    return base+current().groundDf*band;
  }
  function current() { return candidates[selected]; }
  M2.q17Tune = Object.freeze({ model:'q17-medium-ground-rhythm-v1',DEFAULT,selected,candidates,current,groundDownforce });
})(typeof globalThis !== 'undefined' ? globalThis : this);
