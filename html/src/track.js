/* M2 道路几何：直线/圆弧基元（沿用 M1 geometry.js 的构造与判定方法），扩展为可闭合的环形赛道。
 * 路面定义 [继承 M1]：点在某个基元的“带”内，即垂足落在基元区间内，且横向距离 ≤ 半宽。
 * 两条道路：
 *   roadV1 —— M1 道路 v1，基元与门的定义逐项照抄 M1（半宽 1.5、门半长 3.0），开放道路，作为诊断场地；
 *   loopA  —— impl-1/2 的闭环赛道（几何未改，保留作对照）；
 *   loopB  —— impl-3 的默认练习/短赛赛道，按车辆模型 G1 的速度范围设计（长直道 + 重刹慢弯 + 高速长弯 + 左右连续弯 + 回主直道的中速弯）。
 * 每条道路带 zones（直道 / 制动区 / 弯道，覆盖整圈，用于给超车分类）与 speed_trap_s（测速点）。
 *   制动区 = 弯道前的一段直道，长度写在该弯基元的 brake 字段里（按默认车需要减速的距离粗略取值，只用于分类，不影响物理）。
 */
(function (root) {
  'use strict';
  const M2 = root.M2;
  const TAU = 2 * Math.PI, EPS = 1e-9;

  function wrapPi(a) { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; }
  function bodyToWorld(x, y, th, bx, by) { const c = Math.cos(th), s = Math.sin(th); return [x + bx * c - by * s, y + bx * s + by * c]; }

  const DEFS = {
    roadV1: {
      id: 'roadV1', name: '道路 v1（M1 诊断场地）', closed: false, half_width: 1.5, gate_half_span: 3.0,
      prims: [
        { id: 'S0', name: '起步直道', kind: 'S', len: 14 },
        { id: 'T1', name: '第一弯（左 90°）', kind: 'A', R: 6, deg: 90 },
        { id: 'S1', name: '第一弯出口直道', kind: 'S', len: 3 },
        { id: 'T2', name: '相连弯一（右 90°）', kind: 'A', R: 3.5, deg: -90 },
        { id: 'S2', name: '相连弯连接段', kind: 'S', len: 1.5 },
        { id: 'T3', name: '相连弯二（左 90°）', kind: 'A', R: 3.5, deg: 90 },
        { id: 'S3', name: '衔接区直道', kind: 'S', len: 3 },
        { id: 'T4', name: '衔接区缓弯（右 90°）', kind: 'A', R: 8, deg: -90 },
        { id: 'S4', name: '终点直道（含越线后缓冲）', kind: 'S', len: 16 },
      ],
      gates: [ // [id, 基元, 基元内偏移（'mid' = 中点）, 说明]
        ['CP1', 'S1', 1.5, 'T1 出口后'], ['CP2', 'S2', 0.75, '相连弯连接段中点'], ['CP3', 'S3', 1.5, '相连弯后'],
        ['CP4', 'T4', 'mid', 'T4 中点'], ['FINISH', 'S4', 10, '终点门'],
      ],
      start_s: 2.0,
    },
    loopA: {
      id: 'loopA', name: '闭环赛道 A（M2 暂定）', closed: true, half_width: 2.2, gate_half_span: null,
      prims: [
        { id: 'S0', name: '主直道：起步与建立速度（可争夺空间）', kind: 'S', len: 26 },
        { id: 'T1', name: '单独左弯 90°（R7）', kind: 'A', R: 7, deg: 90, brake: 8 },
        { id: 'S1', name: '缓冲直道', kind: 'S', len: 6 },
        { id: 'T2', name: '左弯 90°（R5）', kind: 'A', R: 5, deg: 90 },
        { id: 'S2', name: '短直道', kind: 'S', len: 4 },
        { id: 'T3', name: '相连弯一：右 90°（R4）', kind: 'A', R: 4, deg: -90, brake: 4 },
        { id: 'T4', name: '相连弯二：左 90°（R4）', kind: 'A', R: 4, deg: 90 },
        { id: 'S3', name: '后直道：可恢复、可观察（可争夺空间）', kind: 'S', len: 18 },
        { id: 'T5', name: '左弯 90°（R6）', kind: 'A', R: 6, deg: 90, brake: 8 },
        { id: 'S4', name: '回程直道', kind: 'S', len: 12 },
        { id: 'T6', name: '回主直道左弯 90°（R8）', kind: 'A', R: 8, deg: 90 },
      ],
      gates: [ // 每圈顺序：SF → CP1 → CP2 → CP3 → CP4 → SF ...
        ['SF', 'S0', 14, '起终点线'], ['CP1', 'S1', 'mid', '单独弯后'], ['CP2', 'T4', 0, '相连弯之间'],
        ['CP3', 'S3', 'mid', '后直道中点'], ['CP4', 'S4', 'mid', '回程直道中点'],
      ],
      start_s: 10.0,   // 练习起点（SF 前 4）
      speed_trap: ['S0', 17],
    },
    // 赛道 B：逆时针。尺寸按 G1 默认车（极速约 18，R6 弯约 8，R20 弯约 16）选取。半宽 3.2（车宽 0.75）。
    loopB: {
      id: 'loopB', name: '闭环赛道 B（impl-3）', closed: true, half_width: 3.2, gate_half_span: null,
      prims: [
        { id: 'S0', name: '主直道', kind: 'S', len: 150 },
        { id: 'T1', name: '1 号弯：重刹慢弯（左 90°，R6）', kind: 'A', R: 6, deg: 90, brake: 22 },
        { id: 'S1', name: '短直道', kind: 'S', len: 24 },
        { id: 'T2', name: '2 号弯：高速长弯（左 90°，R20）', kind: 'A', R: 20, deg: 90, brake: 6 },
        { id: 'S2', name: '连接直道', kind: 'S', len: 36 },
        { id: 'T3', name: '3 号弯：连续弯一（右 60°，R8）', kind: 'A', R: 8, deg: -60, brake: 12 },
        { id: 'T4', name: '4 号弯：连续弯二（左 60°，R8）', kind: 'A', R: 8, deg: 60 },
        { id: 'S3', name: '后直道', kind: 'S', len: 134 - 36 - 16 * Math.sin(Math.PI / 3) },   // 由闭合条件算出（≈ 84.14）
        { id: 'T5', name: '5 号弯：中速弯（左 90°，R12）', kind: 'A', R: 12, deg: 90, brake: 14 },
        { id: 'S4', name: '回程直道', kind: 'S', len: 36 },
        { id: 'T6', name: '6 号弯：回主直道（左 90°，R10）', kind: 'A', R: 10, deg: 90, brake: 10 },
      ],
      gates: [ // 每圈顺序：SF → CP1 → CP2 → CP3 → CP4 → CP5 → SF ...
        ['SF', 'S0', 30, '起终点线'], ['CP1', 'S1', 'mid', '1 号弯后'], ['CP2', 'S2', 'mid', '高速长弯后'],
        ['CP3', 'T4', 0, '连续弯之间'], ['CP4', 'S3', 'mid', '后直道中点'], ['CP5', 'S4', 'mid', '回程直道中点'],
      ],
      start_s: 24.0,   // 练习起点（SF 前 6）
      speed_trap: ['S0', 122],   // 主直道末端、制动区之前
      // impl-5 维修道：主直道右侧（赛道外侧）。lat = 维修道中心到中心线的距离，half = 维修道半宽；起终点线横跨维修道。
      pit: { side: -1, s_in: 6, s_box: 40, s_out: 80, lat: 5.9, half: 1.1, taper: 12, wall_lat: 4.0 },
    },
    /* Q18 R11 grand-prix loop (spec.q18_r11 default; ?track=loopB / ?r7=off keep loopB). Same corner ids T1..T6 / S0..S4 as
     * loopB so every corner statistic, sound and HUD keeps working. 8.4 m wide (HW 4.2). Straights S3 / S4 are solved from
     * the closure condition (Newton, |err| < 1e-3 m): S3 166.619, S4 65.744, total 762.34 m. */
    loopGP: (() => {
      // closed form for the two free straights: integrate the fixed primitives from the origin (same arc math as buildTrack),
      // then solve the 2x2 linear system S3*e(195 deg) + S4*e(295 deg) = -(x0, y0). Residual < 1e-12 m.
      const d2r = x => x * Math.PI / 180; let x = 0, y = 0, th = 0;
      const seg = l => { x += Math.cos(th) * l; y += Math.sin(th) * l; };
      const arc = (R, deg) => { const an = d2r(deg), sg = an > 0 ? 1 : -1, cx = x - Math.sin(th) * R * sg, cy = y + Math.cos(th) * R * sg; th += an; x = cx + Math.sin(th) * R * sg; y = cy - Math.cos(th) * R * sg; };
      seg(245); arc(9, 90); seg(85); arc(28, 105); seg(55); arc(14, -60); seg(16); arc(14, 60); arc(10.5, 100); arc(14, 65);
      // (S3 and S4 contribute linearly along the headings after T4 and after T5; the arcs T5 / T6 were integrated above with S3 = S4 = 0,
      //  which is exact because translation commutes with the remaining chain)
      const ha = d2r(195), hb = d2r(295), det = Math.cos(ha) * Math.sin(hb) - Math.cos(hb) * Math.sin(ha);
      const S3 = (-x * Math.sin(hb) + y * Math.cos(hb)) / det, S4 = (-y * Math.cos(ha) + x * Math.sin(ha)) / det;
      return {
      id: 'loopGP', name: '大奖赛赛道 GP（Q18 R11）', closed: true, half_width: 4.2, gate_half_span: null,
      prims: [
        { id: 'S0', name: '主发车大直道', kind: 'S', len: 245 },
        { id: 'T1', name: '1 号弯：重刹左发卡（左 90°，R9）', kind: 'A', R: 9, deg: 90, brake: 40 },
        { id: 'S1', name: '反击次直道', kind: 'S', len: 85 },
        { id: 'T2', name: '2 号弯：高速微弧长弯（左 105°，R28）', kind: 'A', R: 28, deg: 105, brake: 8 },
        { id: 'S2', name: '连接直道', kind: 'S', len: 55 },
        { id: 'T3', name: '3 号弯：高速 S 弯一（右 60°，R14）', kind: 'A', R: 14, deg: -60, brake: 18 },
        { id: 'X34', name: 'S 弯过渡', kind: 'S', len: 16 },
        { id: 'T4', name: '4 号弯：高速 S 弯二（左 60°，R14）', kind: 'A', R: 14, deg: 60 },
        { id: 'S3', name: '后直道', kind: 'S', len: S3 },   // ≈ 166.619
        { id: 'T5', name: '5 号弯：左重刹决胜弯（左 100°，R10.5）', kind: 'A', R: 10.5, deg: 100, brake: 34 },
        { id: 'S4', name: '回程直道', kind: 'S', len: S4 },   // ≈ 65.744
        { id: 'T6', name: '6 号弯：高速冲线弯（左 65°，R14）', kind: 'A', R: 14, deg: 65, brake: 14 },
      ],
      gates: [
        ['SF', 'S0', 60, '起终点线'], ['CP1', 'S1', 'mid', '1 号弯后'], ['CP2', 'S2', 'mid', '高速长弯后'],
        ['CP3', 'X34', 'mid', 'S 弯之间'], ['CP4', 'S3', 'mid', '后直道中点'], ['CP5', 'S4', 'mid', '回程直道中点'],
      ],
      start_s: 54.0,
      speed_trap: ['S0', 200],
      // pit lane on the right of the main straight; in -> box -> out sized for a 4.2 s total loss at limit_v 10 with the R11 stop
      pit: { side: -1, s_in: 10, s_box: 36, s_out: 62, lat: 6.9, half: 1.1, taper: 14, wall_lat: 5.0 },
      }; })(),
    /* Q18 R12 F1-2026-style circuits (spec.q18_r12 default gpSpielberg; ?track=...). Counter-clockwise, no planar crossing, T1..T6 (+T7 / T8),
     * SF + CP1..CP5, pit lane on the outside of S0. The two straights written with len: null are solved by gpDef from the closure condition. */
    gpSpielberg: gpDef({
      id: 'gpSpielberg', name: '施皮尔伯格 · 红牛环风格（Q18 R12）', closed: true, half_width: 4.3, gate_half_span: null,
      info: '三段超车直道 + 两个重刹弯：T2 发卡是外线晚刹对内线剪刀交叉的主战场。布局为真实赛道的镜像（逆时针）。',
      prims: [
        { id: 'S0', name: '主发车直道', kind: 'S', len: 205 },
        { id: 'T1', name: '1 号弯：中重刹左弯（左 90°，R10）', kind: 'A', R: 10, deg: 90, brake: 38 },
        { id: 'S1', name: '反击长直道', kind: 'S', len: 125 },
        { id: 'T2', name: '2 号弯：最重刹发卡（左 115°，R8.5）', kind: 'A', R: 8.5, deg: 115, brake: 42 },
        { id: 'S2', name: '第三直道', kind: 'S', len: 112 },
        { id: 'T3', name: '3 号弯：内场右弯（右 55°，R18）', kind: 'A', R: 18, deg: -55, brake: 14 },
        { id: 'X34', name: '内场过渡', kind: 'S', len: 22 },
        { id: 'T4', name: '4 号弯：流畅左弯（左 30°，R26）', kind: 'A', R: 26, deg: 30 },
        { id: 'S3', name: '回程下坡直道', kind: 'S', len: null },
        { id: 'T5', name: '5 号弯：决胜双 90° 之一（左 90°，R12）', kind: 'A', R: 12, deg: 90, brake: 26 },
        { id: 'S4', name: '末段直道', kind: 'S', len: null },
        { id: 'T6', name: '6 号弯：冲线弯（左 90°，R14）', kind: 'A', R: 14, deg: 90, brake: 16 },
      ],
      gates: [ ['SF', 'S0', 60, '起终点线'], ['CP1', 'S1', 'mid', '1 号弯后'], ['CP2', 'S2', 'mid', '发卡后'], ['CP3', 'X34', 'mid', '内场'], ['CP4', 'S3', 'mid', '回程直道中点'], ['CP5', 'S4', 'mid', '末段直道中点'] ],
      start_s: 54.0,
      speed_trap: ['S0', 160],
      pit: { side: -1, s_in: 10, s_box: 36, s_out: 62, lat: 7, half: 1.1, taper: 14, wall_lat: 5.1 },
    }),
    gpMonza: gpDef({
      id: 'gpMonza', name: '蒙扎风格 · 速度殿堂（Q18 R12）', closed: true, half_width: 4.5, gate_half_span: null,
      info: '全场约七成全油门：超长直道尾流弹弓 + 第一减速弯重刹。布局为真实赛道的镜像（逆时针），帕拉波利卡为 150°。',
      prims: [
        { id: 'S0', name: '主发车大直道', kind: 'S', len: 215 },
        { id: 'T1', name: '1 号弯：第一减速弯入口（左 70°，R8）', kind: 'A', R: 8, deg: 70, brake: 44 },
        { id: 'X12', name: '减速弯过渡', kind: 'S', len: 8 },
        { id: 'T2', name: '2 号弯：第一减速弯出口（右 70°，R8）', kind: 'A', R: 8, deg: -70 },
        { id: 'S1', name: '加速段', kind: 'S', len: 34 },
        { id: 'T3', name: '3 号弯：大弯（左 100°，R30）', kind: 'A', R: 30, deg: 100, brake: 6 },
        { id: 'S2', name: '次直道', kind: 'S', len: null },
        { id: 'T7', name: '7 号弯：莱斯莫（左 110°，R13）', kind: 'A', R: 13, deg: 110, brake: 24 },
        { id: 'S3', name: '后直道前段', kind: 'S', len: 105 },
        { id: 'T4', name: '4 号弯：阿斯卡里一（右 48°，R17）', kind: 'A', R: 17, deg: -48, brake: 16 },
        { id: 'X45', name: '阿斯卡里过渡', kind: 'S', len: 12 },
        { id: 'T5', name: '5 号弯：阿斯卡里二（左 48°，R17）', kind: 'A', R: 17, deg: 48 },
        { id: 'S4', name: '超长后直道', kind: 'S', len: null },
        { id: 'T6', name: '6 号弯：帕拉波利卡（左 150°，R18）', kind: 'A', R: 18, deg: 150, brake: 30 },
      ],
      gates: [ ['SF', 'S0', 60, '起终点线'], ['CP1', 'S1', 'mid', '减速弯后'], ['CP2', 'S2', 'mid', '次直道中点'], ['CP3', 'S3', 'mid', '后直道前段'], ['CP4', 'X45', 'mid', '阿斯卡里'], ['CP5', 'S4', 'mid', '后直道中点'] ],
      start_s: 54.0,
      speed_trap: ['S0', 170],
      pit: { side: -1, s_in: 10, s_box: 36, s_out: 62, lat: 7.2, half: 1.1, taper: 14, wall_lat: 5.3 },
    }),
    gpSilverstone: gpDef({
      id: 'gpSilverstone', name: '银石风格 · 高速 S 弯（Q18 R12）', closed: true, half_width: 4.3, gate_half_span: null,
      info: '麦戈茨-贝克特式三连变向 S 弯接汉格长直道：考验闭翼高下压抓地与压路肩节奏。',
      prims: [
        { id: 'S0', name: '发车直道', kind: 'S', len: 165 },
        { id: 'T1', name: '1 号弯：高速入弯（左 45°，R26）', kind: 'A', R: 26, deg: 45, brake: 8 },
        { id: 'X12', name: '过渡', kind: 'S', len: 16 },
        { id: 'T2', name: '2 号弯：慢速左弯（左 45°，R10）', kind: 'A', R: 10, deg: 45, brake: 22 },
        { id: 'S1', name: '惠灵顿直道', kind: 'S', len: 55 },
        { id: 'T3', name: '3 号弯：S 弯一（右 40°，R16）', kind: 'A', R: 16, deg: -40, brake: 12 },
        { id: 'X34', name: 'S 弯过渡一', kind: 'S', len: 10 },
        { id: 'T4', name: '4 号弯：S 弯二（左 80°，R16）', kind: 'A', R: 16, deg: 80 },
        { id: 'X45', name: 'S 弯过渡二', kind: 'S', len: 10 },
        { id: 'T7', name: '7 号弯：S 弯三（右 40°，R18）', kind: 'A', R: 18, deg: -40 },
        { id: 'S2', name: '教堂弯前', kind: 'S', len: 22 },
        { id: 'T8', name: '8 号弯：教堂弯（左 90°，R22）', kind: 'A', R: 22, deg: 90, brake: 8 },
        { id: 'S3', name: '汉格长直道', kind: 'S', len: null },
        { id: 'T5', name: '5 号弯：斯托弯（左 90°，R14）', kind: 'A', R: 14, deg: 90, brake: 28 },
        { id: 'S4', name: '回程长直道', kind: 'S', len: null },
        { id: 'T6', name: '6 号弯：冲线重刹弯（左 90°，R10）', kind: 'A', R: 10, deg: 90, brake: 30 },
      ],
      gates: [ ['SF', 'S0', 60, '起终点线'], ['CP1', 'S1', 'mid', '惠灵顿直道'], ['CP2', 'X45', 'mid', 'S 弯之间'], ['CP3', 'S2', 'mid', 'S 弯后'], ['CP4', 'S3', 'mid', '汉格直道中点'], ['CP5', 'S4', 'mid', '回程直道中点'] ],
      start_s: 54.0,
      speed_trap: ['S0', 120],
      pit: { side: -1, s_in: 10, s_box: 36, s_out: 62, lat: 7, half: 1.1, taper: 14, wall_lat: 5.1 },
    }),
    gpInterlagos: gpDef({
      id: 'gpInterlagos', name: '英特拉格斯风格 · 双扇区反差（Q18 R12）', closed: true, half_width: 4.3, gate_half_span: null,
      info: '塞纳 S 弯重刹 + 太阳弯长弧 + 后直道，接内场连续回头弯，最后全油门大弧冲线：外场极速与内场机械抓地的取舍。',
      prims: [
        { id: 'S0', name: '发车直道', kind: 'S', len: 150 },
        { id: 'T1', name: '1 号弯：塞纳 S 一（左 65°，R9）', kind: 'A', R: 9, deg: 65, brake: 40 },
        { id: 'X12', name: '塞纳 S 过渡', kind: 'S', len: 8 },
        { id: 'T2', name: '2 号弯：塞纳 S 二（右 65°，R10）', kind: 'A', R: 10, deg: -65 },
        { id: 'S1', name: '加速段', kind: 'S', len: 14 },
        { id: 'T3', name: '3 号弯：太阳弯（左 150°，R26）', kind: 'A', R: 26, deg: 150, brake: 6 },
        { id: 'S2', name: '后直道', kind: 'S', len: null },
        { id: 'T4', name: '4 号弯：湖边重刹（左 90°，R10）', kind: 'A', R: 10, deg: 90, brake: 34 },
        { id: 'S3', name: '内场直道', kind: 'S', len: 55 },
        { id: 'T7', name: '7 号弯：内场右回头（右 110°，R9）', kind: 'A', R: 9, deg: -110, brake: 20 },
        { id: 'X78', name: '内场过渡', kind: 'S', len: 18 },
        { id: 'T8', name: '8 号弯：内场左回头（左 140°，R9）', kind: 'A', R: 9, deg: 140, brake: 14 },
        { id: 'S4', name: '上坡直道', kind: 'S', len: null },
        { id: 'T5', name: '5 号弯：交汇弯（左 50°，R12）', kind: 'A', R: 12, deg: 50, brake: 16 },
        { id: 'X56', name: '出弯加速', kind: 'S', len: 18 },
        { id: 'T6', name: '6 号弯：全油门冲线大弧（左 40°，R60）', kind: 'A', R: 60, deg: 40 },
      ],
      gates: [ ['SF', 'S0', 60, '起终点线'], ['CP1', 'S1', 'mid', '塞纳 S 后'], ['CP2', 'S2', 'mid', '后直道中点'], ['CP3', 'S3', 'mid', '内场直道'], ['CP4', 'X78', 'mid', '回头弯之间'], ['CP5', 'S4', 'mid', '上坡直道中点'] ],
      start_s: 54.0,
      speed_trap: ['S0', 105],
      pit: { side: -1, s_in: 10, s_box: 36, s_out: 62, lat: 7, half: 1.1, taper: 14, wall_lat: 5.1 },
    }),
  };

  /* Closed form for two free straights (len: null): integrate the fixed primitives from the origin with the same arc math as buildTrack,
   * then solve La * e(ha) + Lb * e(hb) = -(x, y) (translation commutes with the rest of the chain). Residual ~1e-14. */
  function gpDef(o) {
    let x = 0, y = 0, th = 0; const free = [];
    for (const p of o.prims) {
      if (p.kind === 'S') { if (p.len == null) free.push({ p, th }); else { x += Math.cos(th) * p.len; y += Math.sin(th) * p.len; } }
      else { const an = p.deg * Math.PI / 180, sg = an > 0 ? 1 : -1, cx = x - Math.sin(th) * p.R * sg, cy = y + Math.cos(th) * p.R * sg; th += an; x = cx + Math.sin(th) * p.R * sg; y = cy - Math.cos(th) * p.R * sg; }
    }
    if (free.length !== 2) throw new Error('gpDef: need exactly two free straights in ' + o.id);
    const ha = free[0].th, hb = free[1].th, det = Math.cos(ha) * Math.sin(hb) - Math.cos(hb) * Math.sin(ha);
    free[0].p.len = (-x * Math.sin(hb) + y * Math.cos(hb)) / det; free[1].p.len = (-y * Math.cos(ha) + x * Math.sin(ha)) / det;
    if (!(free[0].p.len > 20 && free[1].p.len > 20)) throw new Error('gpDef: bad free straights in ' + o.id);
    return o;
  }
  function buildTrack(def) {
    let x = 0, y = 0, th = 0, s = 0;
    const prims = [];
    for (const d of def.prims) {
      const p = { id: d.id, name: d.name, kind: d.kind, x0: x, y0: y, th0: th, s0: s };
      if (d.kind === 'S') {
        p.length = d.len; p.tx = Math.cos(th); p.ty = Math.sin(th);
        x = p.x0 + d.len * p.tx; y = p.y0 + d.len * p.ty;
      } else {
        const ang = d.deg * Math.PI / 180, sg = ang > 0 ? 1 : -1;
        p.R = d.R; p.sg = sg; p.ang = Math.abs(ang); p.deg = d.deg; p.length = d.R * p.ang;
        p.cx = x - sg * d.R * Math.sin(th); p.cy = y + sg * d.R * Math.cos(th);
        p.alpha0 = th - sg * Math.PI / 2;
        th = th + ang;
        x = p.cx + sg * d.R * Math.sin(th); y = p.cy - sg * d.R * Math.cos(th);
      }
      s += p.length; p.s1 = s; p.x1 = x; p.y1 = y; p.th1 = th;
      prims.push(p);
    }
    const TOTAL = s, HW = def.half_width, closed = !!def.closed;
    const closure = { dx: x - prims[0].x0, dy: y - prims[0].y0, dth: wrapPi(th - prims[0].th0) };
    if (closed && (Math.abs(closure.dx) > 1e-9 || Math.abs(closure.dy) > 1e-9 || Math.abs(closure.dth) > 1e-9)) throw new Error('track not closed ' + JSON.stringify(closure));
    const byId = {}; prims.forEach(p => { byId[p.id] = p; });

    const norm = s => closed ? ((s % TOTAL) + TOTAL) % TOTAL : Math.max(0, Math.min(TOTAL, s));
    function primAt(s) { for (const p of prims) if (s <= p.s1) return p; return prims[prims.length - 1]; }
    function poseAt(s0) {
      const s = norm(s0), p = primAt(s), u = Math.max(0, Math.min(p.length, s - p.s0));
      if (p.kind === 'S') return { x: p.x0 + u * p.tx, y: p.y0 + u * p.ty, th: p.th0, prim: p.id };
      const phi = p.th0 + p.sg * u / p.R;
      return { x: p.cx + p.sg * p.R * Math.sin(phi), y: p.cy - p.sg * p.R * Math.cos(phi), th: phi, prim: p.id };
    }
    function relToPrim(p, qx, qy) {
      if (p.kind === 'S') {
        const dx = qx - p.x0, dy = qy - p.y0, u = dx * p.tx + dy * p.ty, lat = -dx * p.ty + dy * p.tx;
        return { inRange: u >= -EPS && u <= p.length + EPS, s: p.s0 + u, lat, u };
      }
      const dx = qx - p.cx, dy = qy - p.cy, r = Math.hypot(dx, dy);
      const d = wrapPi((Math.atan2(dy, dx) - p.alpha0) * p.sg);
      return { inRange: r > 0 && d >= -EPS / p.R && d <= p.ang + EPS / p.R, s: p.s0 + d * p.R, lat: p.sg * (p.R - r), u: d * p.R };
    }
    // [继承 M1] 统一几何距离（只考虑垂足在区间内的基元）
    function project(qx, qy) {
      let best = { dist: Infinity, s: null, lat: null, prim: null };
      for (const p of prims) { const r = relToPrim(p, qx, qy); if (r.inRange && Math.abs(r.lat) < best.dist) best = { dist: Math.abs(r.lat), s: norm(r.s), lat: r.lat, prim: p.id }; }
      return best;
    }
    function onRoad(qx, qy) { return project(qx, qy).dist <= HW; }
    // [M2] 最近点（基元区间截断），用于恢复与进度距离；道路外远处的点也能得到结果
    function nearest(qx, qy) {
      let best = null;
      for (const p of prims) {
        const r = relToPrim(p, qx, qy);
        const u = Math.max(0, Math.min(p.length, r.u));
        const q = poseAt(p.s0 + u);
        const d = Math.hypot(qx - q.x, qy - q.y);
        if (!best || d < best.dist) best = { dist: d, s: norm(p.s0 + u), prim: p.id, lat: -(qx - q.x) * Math.sin(q.th) + (qy - q.y) * Math.cos(q.th) };   // lat：相对中心线的横向偏移（左为正）
      }
      return best;
    }
    const fwd = (a, b) => closed ? ((b - a) % TOTAL + TOTAL) % TOTAL : b - a;

    const ghs = def.gate_half_span != null ? def.gate_half_span : HW + M2.SURFACE.gate_margin;
    const pit = def.pit ? Object.freeze(Object.assign({}, def.pit)) : null;
    const gates = def.gates.map(([id, pid, off, note], idx) => {
      const p = byId[pid], s = p.s0 + (off === 'mid' ? p.length / 2 : off), q = poseAt(s), hs = (pit && idx === 0) ? Math.max(ghs, pit.lat + pit.half + 0.3) : ghs;   // impl-5：起终点线横跨维修道
      const tx = Math.cos(q.th), ty = Math.sin(q.th), nx = -ty, ny = tx;
      return { idx, id, s: norm(s), note, cx: q.x, cy: q.y, th: q.th, tx, ty, nx, ny, half_span: hs,
               p1: [q.x + nx * hs, q.y + ny * hs], p2: [q.x - nx * hs, q.y - ny * hs] };
    });
    // [继承 M1] 线段 a→b 与门的交叉；半开约定 side<0 门前，side≥0 门后
    function gateCrossing(g, ax, ay, bx, by) {
      const sa = (ax - g.cx) * g.tx + (ay - g.cy) * g.ty, sb = (bx - g.cx) * g.tx + (by - g.cy) * g.ty;
      let dir = 0;
      if (sa < 0 && sb >= 0) dir = 1; else if (sa >= 0 && sb < 0) dir = -1; else return null;
      const u = sa / (sa - sb), px = ax + u * (bx - ax), py = ay + u * (by - ay);
      const lat = (px - g.cx) * g.nx + (py - g.cy) * g.ny;
      if (Math.abs(Math.abs(lat) - g.half_span) <= 1e-9) return { gate: g.id, idx: g.idx, dir, u, lat, ambiguous: 'gate_endpoint' };
      if (Math.abs(lat) > g.half_span) return null;
      return { gate: g.id, idx: g.idx, dir, u, lat, ambiguous: null };
    }
    function sampleCenterline(ds) {
      const out = [];
      prims.forEach((p, k) => {
        const n = Math.max(1, Math.ceil(p.length / ds));
        for (let i = (k === 0 ? 0 : 1); i <= n; i++) { const q = poseAt(p.s0 + p.length * i / n); out.push([p.s0 + p.length * i / n, q.x, q.y, q.th]); }
      });
      return out;
    }
    // 包围盒（含路宽）
    const pts = sampleCenterline(0.5);
    const bounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
    for (const r of pts) { bounds.minX = Math.min(bounds.minX, r[1] - HW); bounds.maxX = Math.max(bounds.maxX, r[1] + HW); bounds.minY = Math.min(bounds.minY, r[2] - HW); bounds.maxY = Math.max(bounds.maxY, r[2] + HW); }

    // 分区：弯道基元 = corner；弯道前直道的最后 brake 长度 = brake；其余直道 = straight。覆盖 [0, TOTAL)。
    const zones = [];
    prims.forEach((p, i) => {
      if (p.kind === 'A') { zones.push({ s0: p.s0, s1: p.s1, type: 'corner', name: p.name, prim: p.id }); return; }
      const nx = def.prims[(i + 1) % prims.length], hasNext = closed || i + 1 < prims.length;
      const b = hasNext && nx.kind === 'A' && nx.brake ? Math.min(nx.brake, p.length) : 0;
      if (p.length - b > 1e-9) zones.push({ s0: p.s0, s1: p.s1 - b, type: 'straight', name: p.name, prim: p.id });
      if (b > 0) zones.push({ s0: p.s1 - b, s1: p.s1, type: 'brake', name: '制动区：' + nx.name, prim: p.id });
    });
    function zoneAt(s0) { const s = norm(s0); for (const z of zones) if (s < z.s1) return z; return zones[zones.length - 1]; }
    function radiusAt(s0) { const p = primAt(norm(s0)); return p.kind === 'A' ? p.R : Infinity; }
    const speed_trap_s = def.speed_trap ? norm(byId[def.speed_trap[0]].s0 + def.speed_trap[1]) : null;
    /* impl-5 路肩带（与渲染画出的红白路肩一致）：每个弯的内侧全程 + 外侧从弯的 55% 处到出弯后 3 单位，宽 KERB_W，紧贴路缘外。
     * kerbAt(x, y)：该点是否在路肩带上（只对路面外的点有意义）。 */
    const KERB_W = 0.5, kerbs = [];
    for (const p of prims) if (p.kind === 'A') { kerbs.push({ s0: p.s0, s1: p.s1, sd: p.sg }); kerbs.push({ s0: p.s0 + p.length * 0.55, s1: p.s1 + 3, sd: -p.sg }); }
    function kerbAt(qx, qy) {
      const n = nearest(qx, qy), a = Math.abs(n.lat);
      if (a < HW - 1e-9 || a > HW + KERB_W + 1e-9) return false;
      for (const k of kerbs) { if ((n.lat > 0 ? 1 : -1) !== k.sd) continue; const d = closed ? fwd(k.s0, n.s) : n.s - k.s0; if (d >= 0 && d <= k.s1 - k.s0) return true; }
      return false;
    }

    const T = { id: def.id, name: def.name, closed, HW, TOTAL, prims, byId, gates, start_s: def.start_s, closure, bounds, zones, speed_trap_s, pit, kerbs, KERB_W,
                norm, fwd, poseAt, project, onRoad, nearest, relToPrim, gateCrossing, sampleCenterline, zoneAt, radiusAt, primAt, kerbAt };
    // 用于日志一致性检查的道路摘要
    T.descriptor = { id: def.id, closed, half_width: HW, total: TOTAL, gate_half_span: ghs, pit, kerbs,
                     prims: def.prims, gates: gates.map(g => ({ id: g.id, s: g.s, cx: g.cx, cy: g.cy, th: g.th, half_span: g.half_span })), start_s: def.start_s,
                     zones: zones.map(z => ({ s0: z.s0, s1: z.s1, type: z.type, name: z.name })), speed_trap_s };
    T.hash = M2.hash32(JSON.stringify(T.descriptor));
    return T;
  }

  M2.tracks = { roadV1: buildTrack(DEFS.roadV1), loopA: buildTrack(DEFS.loopA), loopB: buildTrack(DEFS.loopB), loopGP: buildTrack(DEFS.loopGP),
    gpSpielberg: buildTrack(DEFS.gpSpielberg), gpMonza: buildTrack(DEFS.gpMonza), gpSilverstone: buildTrack(DEFS.gpSilverstone), gpInterlagos: buildTrack(DEFS.gpInterlagos) };
  M2.trackDefs = DEFS;
  M2.geomUtil = { wrapPi, bodyToWorld };
})(typeof globalThis !== 'undefined' ? globalThis : this);
