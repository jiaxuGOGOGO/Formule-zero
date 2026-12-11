/* 构建：计算源码摘要（index.html 引用的全部脚本，含 vendor/three.min.js；外加 index.html 与 tools/replay.html；不含 build_info.js）
 * 写入 src/build_info.js，并内联生成 dist/M2_play.html（原型单文件版，不需要联网）与 dist/M2_replay.html（回放核查单文件版）。 */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const replayHtml = fs.readFileSync(path.join(ROOT, 'tools', 'replay.html'), 'utf8');
const TAG = /<script src="([^"]+)"><\/script>/g;
// 摘要覆盖的文件：index.html 中按顺序出现的全部脚本（去掉 build_info.js）
const FILES = [...indexHtml.matchAll(TAG)].map(m => m[1]).filter(f => f !== 'src/build_info.js');
if (!FILES.includes('vendor/three.min.js')) throw new Error('index.html 没有引用 vendor/three.min.js');
const h = crypto.createHash('sha256');
for (const f of FILES) h.update(fs.readFileSync(path.join(ROOT, f)));
h.update(indexHtml); h.update(replayHtml);
const id = h.digest('hex').slice(0, 12);
// Rebuilding an unmodified archive must yield byte-identical offline pages.
let builtUTC = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
try {
  const prior = fs.readFileSync(path.join(ROOT, 'src', 'build_info.js'),'utf8').match(/root\.M2\.BUILD = (\{[^\n]*?\});/);
  const meta = prior && JSON.parse(prior[1]);
  if (meta && meta.id === id && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(meta.built_at_utc)) builtUTC = meta.built_at_utc;
} catch (_) { /* initial clone without a previous generated build */ }
// source_rev: last commit that touched src/ (归因用，解决 "提交 dist 后 HEAD 又变")
let source_rev = '';
try { source_rev = require('child_process').execSync('git log -1 --format=%h -- src/', { cwd: ROOT }).toString().trim(); } catch (_) {}
const build = { id, built_at_utc: builtUTC, source_rev: source_rev || id.slice(0, 7), files: FILES.concat(['index.html', 'tools/replay.html']) };
fs.writeFileSync(path.join(ROOT, 'src', 'build_info.js'),
  "/* 由 tools/build.js 生成：源码摘要（不含本文件）。 */\n(function (root) { root.M2.BUILD = " + JSON.stringify(build) + "; })(typeof globalThis !== 'undefined' ? globalThis : this);\n");
fs.mkdirSync(path.join(ROOT, 'dist'), { recursive: true });
// 内联：函数式替换，避免源码中的 $ 被当作替换模式；</script 需转义
const ENG = new Set(['src/config.js','src/q17_tune.js','src/q13_tyres.js','src/q13_pit.js','src/q14_balance.js', 'src/track.js', 'src/sim.js', 'src/weather2.js', 'src/ai.js', 'src/shadow13.js', 'src/raceline.js', 'src/q11_duel.js','src/q18_r7.js','src/q18_r11.js', 'src/q18_r12.js', 'src/tunnel_setup.js', 'src/tunnel_engine.js']);   // Native tunnel Worker receives offline source; presentation excluded.
ENG.add('src/arbiter.js'); ENG.add('src/q18_modes.js');
ENG.add('src/q18_inputs.js');
const inline = (html, baseDir) => html.replace(TAG, (m, f) => {
  let src = fs.readFileSync(path.resolve(baseDir, f), 'utf8').replace(/<\/script/g, '<\\/script');
  if (/three\.min\.js$/.test(f)) src = '/* three.js r160 — MIT License, Copyright © 2010-2023 three.js authors（许可全文见 vendor/LICENSE） */\n' + src;
  return '<script' + (baseDir === ROOT && ENG.has(f) ? ' data-m2eng="1"' : '') + '>\n' + src + '\n</script>';
});
const play = inline(indexHtml, ROOT);
if (/<script src=/.test(play)) throw new Error('inline failed');
const injectVariant = (html, variant) => {
  const marker = '<head>';
  const tag = `<head>\n<script>window.M2_R5_VARIANT = ${JSON.stringify(variant)};</script>`;
  if (!html.includes(marker)) throw new Error('missing <head> for variant injection');
  return html.replace(marker, tag);
};
// Q18 R6：M2_play.html = R6（方案 B + R6 档位，缺省 p2a；地址栏 ?r6=p0|p1|p2a|off 切档）。
// M2_play_A.html 保持方案 A 对照（不注入 R6）。R5 基线另由 rollback/R5_b366b8c211a7 提供逐字节原件。
const injectR6 = (html, mode) => {
  const marker = '<script>window.M2_R5_VARIANT = "B";</script>';
  if (!html.includes(marker)) throw new Error('missing variant tag for R6 injection');
  return html.replace(marker, marker + `\n<script>window.M2_R6_MODE = ${JSON.stringify(mode)};</script>`);
};
const playB = injectR6(injectVariant(play, 'B'), 'p2a');
const playA = injectVariant(play, 'A');
fs.writeFileSync(path.join(ROOT, 'dist', 'M2_play.html'), playB);
fs.writeFileSync(path.join(ROOT, 'dist', 'M2_play_A.html'), playA);
const rep = inline(replayHtml, path.join(ROOT, 'tools'));
if (/<script src=/.test(rep)) throw new Error('inline failed (replay)');
fs.writeFileSync(path.join(ROOT, 'dist', 'M2_replay.html'), rep);
fs.writeFileSync(path.join(ROOT, 'dist', 'M2_replay_A.html'), rep);
console.log('build', build.id, 'playB bytes', Buffer.byteLength(playB), 'playA bytes', Buffer.byteLength(playA), 'replay bytes', Buffer.byteLength(rep));

// ARC contract assertion: must pass or build fails
const arcAssert = path.join(ROOT, 'qa', 'q18_arc_assert.cjs');
if (fs.existsSync(arcAssert)) {
  const { execSync } = require('child_process');
  try { execSync('node ' + JSON.stringify(arcAssert), { stdio: 'inherit', cwd: ROOT }); }
  catch (e) { console.error('ARC contract assertion FAILED — build aborted'); process.exit(1); }
}
