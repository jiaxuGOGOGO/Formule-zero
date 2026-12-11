/* M2 car3d — presentation-only procedural FIA-2026-style Formula 1 car (active aero) for render3d.js.
 * Never reads or writes simulation state. No external assets, no textures.
 * Car-local axes: x forward, y left, z up. Rear axle x = 0, front axle x = 1. Ground z = 0, nothing below z = 0.03.
 * Static bodywork = ONE merged vertex-colour mesh (built with render3d's GB). Separate meshes only for:
 *   rear-wing upper flap (rwFlap), front-wing flap (fwFlap), rain lights (lamps), wheels (+ their band / brake disc children).
 * THREE is only touched inside functions, so the file loads in plain Node.
 */
(function (root) {
  'use strict';
  const M2 = root.M2 || (root.M2 = {});

  const CARBON = 0x171a20, CARBON2 = 0x22252b, INLET = 0x101318, CYAN = 0x35d7e6, WHITE = 0xf2f2f2, WR = 0.18, SEG = 20;
  /* flap angles (rotation.y, radians). closed = Z-mode (trailing edge pitched up), open = X-mode (flat). */
  const AERO = Object.freeze({ rwClosed: 1.1, rwOpen: 0.0, fwClosed: 0.95, fwOpen: 0.0, tau: 0.07 });
  const BASE_L = { wingW: 0.72, wingChord: 0.2, wingZ: 0.54, fwW: 0.72, fwChord: 0.14, tyreBand: 0xe6c21f, tyreW: 0.15, intake: 0, exhaust: 0.035, pod: 0, disc: 0.095, glow: 0.8, gearDot: 0x7b8088, steerDot: 0x7b8088, ers: 0 };
  const PARTS = Object.freeze([
    'floor + tea-tray splitter + finned diffuser',
    'two-stage drooping nose + monocoque (stripe, number plate)',
    'swept three-element front wing + curved endplates + movable fwFlap',
    'in-washing bargeboards',
    'undercut coke-bottle sidepods (inlet, ERS strip)',
    'open cockpit + helmet + Halo',
    'roll-hoop airbox + engine cover + shark fin + T-cam',
    'double-wishbone suspension + push rods',
    'swan-neck twin-pylon rear wing + endplates + beam wing + movable rwFlap',
    'wheels (compound ring, ribbed covers, lock nut, brake disc)',
    'central rain light + endplate lights + central exhaust',
    'gearDot / steerDot accents'
  ]);

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, k) => a + (b - a) * k;

  // ---------- ARC (Active Replaceable Component) part table ----------
  // Seven drivers: aero, steer, speed, brake, boost, brakeHeat, lampState. No others allowed.
  // mode: 'rotate' (default, uses pivot/axis/range), 'emissive', 'vertexColor', 'lampState'.
  const ARC_PARTS = Object.freeze([
    { name: 'RW_FLAP',       pivot: [-0.180, 0, 0.500],   axis: 'y', range: [0, 0.6981317], driver: 'aero' },
    { name: 'FW_FLAP',       pivot: [1.190, 0, 0.050],    axis: 'y', range: [0, 0.30],     driver: 'aero' },
    { name: 'FENDER_FL',     pivot: [1.000, 0.300, 0.280], axis: 'z', range: [-0.35, 0.35], driver: 'steer' },
    { name: 'FENDER_FR',     pivot: [1.000, -0.300, 0.280],axis: 'z', range: [-0.35, 0.35], driver: 'steer' },
    { name: 'POD_LOUVER_L',  pivot: [0.500, 0.330, 0.240], axis: 'x', range: [0, 0.45],     driver: 'speed' },
    { name: 'POD_LOUVER_R',  pivot: [0.500, -0.330, 0.240],axis: 'x', range: [0, 0.45],     driver: 'speed' },
    { name: 'DIFF_FLAP',     pivot: [-0.200, 0, 0.090],   axis: 'y', range: [0, 0.25],     driver: 'brake' },
    { name: 'SPINE',         pivot: null,                  axis: null,range: [0.35, 1.0],   driver: 'boost',     mode: 'emissive' },
    { name: 'DISC_FR',       pivot: null,                  axis: null,range: null,           driver: 'brakeHeat', mode: 'vertexColor', colors: [0xFF6A1A, 0xFFE08A] },
    { name: 'TAIL_BAR',      pivot: null,                  axis: null,range: [0, 3],         driver: 'lampState', mode: 'lampState' },
  ]);

  // ---------- oriented-quad helpers (work on anything with quad(a, b, c, d, col, col2)) ----------
  /* emit the quad so that its normal has a positive component along (nx, ny, nz); col2 stays on c, d. Degenerate quads are dropped. */
  function qdir(gb, a, b, c, d, nx, ny, nz, col, col2) {
    const ux = c[0] - a[0], uy = c[1] - a[1], uz = c[2] - a[2], vx = d[0] - b[0], vy = d[1] - b[1], vz = d[2] - b[2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    if (x * x + y * y + z * z < 1e-18) return;
    if (x * nx + y * ny + z * nz >= 0) gb.quad(a, b, c, d, col, col2); else gb.quad(b, a, d, c, col, col2);
  }
  /* emit the quad facing away from the reference point (a point inside the convex solid it belongs to) */
  function qout(gb, a, b, c, d, ref, col, col2) {
    qdir(gb, a, b, c, d, (a[0] + b[0] + c[0] + d[0]) / 4 - ref[0], (a[1] + b[1] + c[1] + d[1]) / 4 - ref[1], (a[2] + b[2] + c[2] + d[2]) / 4 - ref[2], col, col2);
  }
  function centroid(pts) { let x = 0, y = 0, z = 0; for (const p of pts) { x += p[0]; y += p[1]; z += p[2]; } const n = pts.length; return [x / n, y / n, z / n]; }
  /* convex polygon cap facing away from ref */
  function cap(gb, pts, ref, col) {
    const n = pts.length;
    for (let k = 1; k < n - 1; k += 2) { const c = pts[k + 1], d = pts[Math.min(k + 2, n - 1)]; qout(gb, pts[0], pts[k], c, k + 2 <= n - 1 ? d : c, ref, col); }
  }
  /* closed 8-corner solid: p[0..3] one ring, p[4..7] the matching ring ("top"); colTop only on the top ring face */
  function hex8(gb, p, col, colTop, colBottom) {
    const ref = centroid(p);
    qout(gb, p[0], p[1], p[2], p[3], ref, colBottom == null ? col : colBottom);
    qout(gb, p[4], p[5], p[6], p[7], ref, colTop == null ? col : colTop);
    for (let i = 0; i < 4; i++) { const j = (i + 1) & 3; qout(gb, p[i], p[j], p[j + 4], p[i + 4], ref, col); }
  }
  /* loft through sections (each an array of N 3-D points, same N). colFn(edgeIndex, segmentIndex) → colour (or a number for all); null = skip.
   * capA / capB: colour of the first / last section cap (null = open). */
  function loft(gb, secs, colFn, capA, capB) {
    const n = secs[0].length, cs = secs.map(centroid), f = typeof colFn === 'function' ? colFn : () => colFn;
    for (let s = 0; s + 1 < secs.length; s++) {
      const A = secs[s], B = secs[s + 1], ref = [(cs[s][0] + cs[s + 1][0]) / 2, (cs[s][1] + cs[s + 1][1]) / 2, (cs[s][2] + cs[s + 1][2]) / 2];
      for (let j = 0; j < n; j++) { const j2 = (j + 1) % n, col = f(j, s); if (col == null) continue; qout(gb, A[j], A[j2], B[j2], B[j], ref, col); }
    }
    if (capA != null) cap(gb, secs[0], cs[1], capA);
    if (capB != null) cap(gb, secs[secs.length - 1], cs[secs.length - 2], capB);
  }
  /* n-sided prism between two points (closed). colA / colB: end cap colours (default col). */
  function cyl(gb, ax, ay, az, bx, by, bz, r, n, col, colA, colB, phase) {
    let dx = bx - ax, dy = by - ay, dz = bz - az; const l = Math.hypot(dx, dy, dz); if (l < 1e-9) return; dx /= l; dy /= l; dz /= l;
    const rx = Math.abs(dz) > 0.9 ? 1 : 0, rz = Math.abs(dz) > 0.9 ? 0 : 1;
    let ux = dy * rz - dz * 0, uy = dz * rx - dx * rz, uz = dx * 0 - dy * rx; const ul = Math.hypot(ux, uy, uz); ux /= ul; uy /= ul; uz /= ul;
    const vx = dy * uz - dz * uy, vy = dz * ux - dx * uz, vz = dx * uy - dy * ux, A = [], B = [];
    for (let k = 0; k < n; k++) { const t = (phase || 0) + k * 2 * Math.PI / n, c = Math.cos(t) * r, s = Math.sin(t) * r, ox = ux * c + vx * s, oy = uy * c + vy * s, oz = uz * c + vz * s;
      A.push([ax + ox, ay + oy, az + oz]); B.push([bx + ox, by + oy, bz + oz]); }
    loft(gb, [A, B], col, colA == null ? col : colA, colB == null ? col : colB);
  }
  function tube(gb, ax, ay, az, bx, by, bz, r, col) { cyl(gb, ax, ay, az, bx, by, bz, r * Math.SQRT2, 4, col, col, col, Math.PI / 4); }
  function wedge(gb, cx, cy, cz, sx, sy, sz, tXY, tZ, rz, col, colTop) {
    const co = Math.cos(rz || 0), si = Math.sin(rz || 0), hx = sx / 2, hy = sy / 2, hz = sz / 2, ty = tXY == null ? 1 : tXY, tz = (tZ || 0) * sz;
    const P = (a, b, c) => { const y = b * hy * (a > 0 ? ty : 1), z = c * hz - (a > 0 && c > 0 ? tz : 0); return [cx + a * hx * co - y * si, cy + a * hx * si + y * co, cz + z]; };
    hex8(gb, [P(-1, -1, -1), P(1, -1, -1), P(1, 1, -1), P(-1, 1, -1), P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1)], col, colTop);
  }
  /* Halo: horseshoe ring from the front point (x1, 0, z1) round both sides to the rear mounts (x0, ±halfW, z0) with `segs` segments per side,
   * short rear legs down to the cockpit rim, and (if px is given) a centre pillar from (px, 0, pz) up to the front point. */
  function prismRing(gb, x0, x1, halfW, z0, z1, r, col, segs, px, pz) {
    const n = segs || 5, e = 0.55;
    for (const sd of [1, -1]) {
      let q = [x1, 0, z1];
      for (let k = 1; k <= n; k++) { const ph = k / n * Math.PI / 2, c = Math.pow(Math.cos(ph), e), s = Math.pow(Math.sin(ph), e), p = [x0 + (x1 - x0) * c, sd * halfW * s, z0 + (z1 - z0) * c];
        tube(gb, q[0], q[1], q[2], p[0], p[1], p[2], r, col); q = p; }
      tube(gb, q[0], q[1], q[2], q[0] - 0.012, q[1], q[2] - 0.04, r, col);
    }
    if (px != null) tube(gb, px, 0, pz, x1 - r, 0, z1, r * 1.15, col);
  }
  /* low-poly dome / ball: rings about the z axis at the given latitudes (degrees, ascending; last may be 90 = pole). colFn(stack, seg): seg 0 is centred on +x. */
  function ball(gb, cx, cy, cz, r, lats, nSeg, colFn) {
    const ref = [cx, cy, cz], P = (la, k) => { const a = (k - 0.5) * 2 * Math.PI / nSeg, cl = Math.cos(la * Math.PI / 180), sl = Math.sin(la * Math.PI / 180); return [cx + r * cl * Math.cos(a), cy + r * cl * Math.sin(a), cz + r * sl]; };
    for (let s = 0; s + 1 < lats.length; s++) for (let k = 0; k < nSeg; k++) qout(gb, P(lats[s], k), P(lats[s], k + 1), P(lats[s + 1], k + 1), P(lats[s + 1], k), ref, colFn(s, k));
  }
  /* a view of a builder whose points are first pitched by `ang` about the y axis and then moved to (hx, 0, hz): bakes a flap into a static mesh */
  function pitched(gb, hx, hz, ang) {
    const c = Math.cos(ang), s = Math.sin(ang), T = p => [hx + p[0] * c + p[2] * s, p[1], hz - p[0] * s + p[2] * c];
    return { quad: (a, b, cc, d, col, col2) => gb.quad(T(a), T(b), T(cc), T(d), col, col2) };
  }

  function extendGB(GB) {
    if (!GB || !GB.prototype || GB.prototype.__car3d) return GB;
    const P = GB.prototype;
    P.wedge = function (cx, cy, cz, sx, sy, sz, taperFrontXY, taperTopZ, rz, col, colTop) { wedge(this, cx, cy, cz, sx, sy, sz, taperFrontXY, taperTopZ, rz, col, colTop); };
    P.tube = function (ax, ay, az, bx, by, bz, r, col) { tube(this, ax, ay, az, bx, by, bz, r, col); };
    P.prismRing = function (x0, x1, halfW, z0, z1, r, col, segs, px, pz) { prismRing(this, x0, x1, halfW, z0, z1, r, col, segs, px, pz); };
    P.hex8 = function (p, col, colTop, colBottom) { hex8(this, p, col, colTop, colBottom); };
    P.loft = function (secs, colFn, capA, capB) { loft(this, secs, colFn, capA, capB); };
    P.cyl = function (ax, ay, az, bx, by, bz, r, n, col, colA, colB) { cyl(this, ax, ay, az, bx, by, bz, r, n, col, colA, colB); };
    P.__car3d = true;
    return GB;
  }

  /* position-only builder (same quad() interface) for the plain-material meshes: lamps, tyre band, ghost */
  function Lite() { this.p = []; this.i = []; }
  Lite.prototype.quad = function (a, b, c, d) { const n = this.p.length / 3; this.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2]); this.i.push(n, n + 1, n + 2, n, n + 2, n + 3); };
  Lite.prototype.box = function (cx, cy, cz, sx, sy, sz, rz) { wedge(this, cx, cy, cz, sx, sy, sz, 1, 0, rz || 0, 0); };
  Lite.prototype.geometry = function (THREE) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setIndex(this.i); g.computeVertexNormals(); return g; };

  // ---------- shared shape tables ----------
  function fillL(L) { const o = {}; for (const k in BASE_L) o[k] = (L && L[k] != null) ? L[k] : BASE_L[k]; return o; }
  /* nose + monocoque + gearbox: [x, half-width, top half-width, z bottom, z waist, z top] */
  const CORE = [
    [1.352, 0.018, 0.011, 0.106, 0.114, 0.124],
    [1.30, 0.030, 0.020, 0.100, 0.117, 0.140],
    [1.18, 0.042, 0.028, 0.100, 0.130, 0.163],
    [1.00, 0.058, 0.040, 0.105, 0.150, 0.195],
    [0.80, 0.085, 0.060, 0.075, 0.160, 0.270],
    [0.62, 0.120, 0.085, 0.055, 0.170, 0.305],
    [0.56, 0.125, 0.090, 0.055, 0.170, 0.310],
    [0.30, 0.130, 0.095, 0.055, 0.170, 0.315],
    [0.10, 0.110, 0.070, 0.055, 0.170, 0.290],
    [-0.06, 0.070, 0.045, 0.080, 0.160, 0.240],
    [-0.20, 0.040, 0.030, 0.120, 0.175, 0.240],
    [-0.275, 0.030, 0.024, 0.160, 0.200, 0.258]
  ];
  function coreSec(r) { const x = r[0], w = r[1], wt = r[2], wb = w * 0.8, ws = wt * 0.5, zc = r[5] + 0.006;
    return [[x, -wb, r[3]], [x, wb, r[3]], [x, w, r[4]], [x, wt, r[5]], [x, ws, zc], [x, -ws, zc], [x, -wt, r[5]], [x, -w, r[4]]]; }
  const FLOOR = [[0.92, 0.05], [0.80, 0.075], [0.74, 0.26], [0.66, 0.36], [0.20, 0.36], [0.15, 0.20], [-0.02, 0.195]];
  function podStations(p) {
    return [[0.62 + 0.04 * p, 0.275 + 0.07 * p, 0.13, 0.25 + 0.04 * p], [0.54, 0.31 + 0.075 * p, 0.12, 0.265 + 0.05 * p], [0.40, 0.305 + 0.08 * p, 0.11, 0.255 + 0.05 * p],
            [0.25, 0.215 + 0.06 * p, 0.09, 0.215 + 0.03 * p], [0.09, 0.14, 0.08, 0.17], [-0.05, 0.085, 0.08, 0.13]];
  }
  function podSec(r, sd) { const x = r[0], yo = r[1], zb = r[2], zt = r[3], yi = 0.04, u = Math.min(0.06, (yo - yi) * 0.3), zm = zb + 0.45 * (zt - zb);
    return [[x, sd * yi, zb], [x, sd * (yo - u), zb], [x, sd * yo, zm], [x, sd * (yo - 0.012), zt - 0.025], [x, sd * Math.max(yi + 0.01, yo - 0.06), zt], [x, sd * yi, zt + 0.005]]; }
  /* front wing planform numbers */
  function fwDims(L) {
    const ct = 0.06 + 0.5 * L.fwChord, half = Math.max(0.2, L.fwW / 2), xTE = 1.19, xTipLE = xTE + 0.8 * ct, xC = 1.36, xh = xTE + 0.36 * ct;
    return { ct, half, xTE, xTipLE, xC, xh, zh: 0.09, le: t => xC - (xC - xTipLE) * Math.pow(t, 1.6), ci: 0.61 * ct, co: 0.36 * ct, yIn: 0.05, yOut: half - 0.012 };
  }
  function rwDims(L) {
    const c = L.wingChord, W = L.wingW, z0 = L.wingZ, xLE = -0.18 + c / 2, cm = 0.5 * c, xm = xLE - cm, cf = 0.6 * c;
    return { c, W, z0, xLE, cm, xm, cf, hx: xm + 0.012, hz: z0 + 0.016 };
  }

  // ---------- movable flaps (geometry local to the hinge: leading edge at x = 0, chord toward -x) ----------
  function rwFlapGeom(gb, L, col) {
    const d = rwDims(L), hw = d.W / 2 - 0.009, th = 0.014;
    hex8(gb, [[0, -hw, 0], [0, hw, 0], [-d.cf, hw, 0], [-d.cf, -hw, 0], [0, -hw, th], [0, hw, th], [-d.cf, hw, th], [-d.cf, -hw, th]], col.dark, 0x3dffb0, col.hex);   // R12.1: open (flat) flap shows a bright DRS-green face
    hex8(gb, [[-d.cf + 0.012, -hw, th - 0.002], [-d.cf + 0.012, hw, th - 0.002], [-d.cf, hw, th - 0.002], [-d.cf, -hw, th - 0.002],
              [-d.cf + 0.012, -hw, th + 0.012], [-d.cf + 0.012, hw, th + 0.012], [-d.cf, hw, th + 0.012], [-d.cf, -hw, th + 0.012]], col.hex);   // Gurney strip in the body colour
  }
  function fwFlapGeom(gb, L, col) {
    const d = fwDims(L), th = 0.01;
    for (const sd of [1, -1]) { const a = sd * d.yIn, b = sd * d.yOut;
      hex8(gb, [[0, a, 0], [0, b, 0], [-d.co, b, 0], [-d.ci, a, 0], [0, a, th], [0, b, th], [-d.co, b, th], [-d.ci, a, th]], col.dark, col.lite, col.hex); }
  }

  // ---------- static bodywork ----------
  function bodywork(gb, L, col, simple) {
    const hex = col.hex, dark = col.dark, lite = col.lite, p = clamp(L.pod, 0, 1), it = clamp(L.intake, 0, 1);

    // 1 floor + tea-tray splitter + diffuser ramp with fins
    loft(gb, FLOOR.map(r => [[r[0], -r[1], 0.035], [r[0], r[1], 0.035], [r[0], r[1], 0.06], [r[0], -r[1], 0.06]]), j => (j === 2 ? 0x24282f : CARBON), CARBON, null);
    const DF = [[-0.02, 0.195, 0.035, 0.06], [-0.15, 0.198, 0.07, 0.10], [-0.28, 0.2, 0.125, 0.15]];
    loft(gb, DF.map(r => [[r[0], -r[1], r[2]], [r[0], r[1], r[2]], [r[0], r[1], r[3]], [r[0], -r[1], r[3]]]), j => (j === 2 ? 0x24282f : CARBON), null, CARBON);
    if (!simple) for (const y of [-0.195, -0.13, -0.065, 0, 0.065, 0.13, 0.195]) { const t = 0.005;
      hex8(gb, [[-0.03, y - t, 0.035], [-0.28, y - t, 0.035], [-0.28, y + t, 0.035], [-0.03, y + t, 0.035], [-0.03, y - t, 0.042], [-0.28, y - t, 0.128], [-0.28, y + t, 0.128], [-0.03, y + t, 0.042]], CARBON2); }

    // 2 two-stage drooping nose + monocoque (stripe + number plate), 6 cockpit opening (dark faces)
    loft(gb, CORE.map(coreSec), (j, s) => {
      if (j === 0) return CARBON;
      if (s === 10) return CARBON2;                                   // rear crash structure
      if (j === 1 || j === 7) return dark;
      if (s === 6 && j >= 3 && j <= 5) return 0x0b0d11;               // cockpit opening
      if (s === 1 && j >= 3 && j <= 5) return 0xf6f6f6;               // number plate
      if (j === 4 && s >= 2 && s <= 5) return lite;                   // contrasting stripe
      return hex;
    }, hex, CARBON2);
    if (!simple) gb.box(1.24, 0, 0.1605, 0.05, 0.022, 0.008, 0, 0x14161a);                       // the "number"

    // 5 undercut coke-bottle sidepods
    const PS = podStations(p), shoulder = L.ers ? CYAN : (p > 0.3 ? lite : hex);
    for (const sd of [1, -1]) loft(gb, PS.map(r => podSec(r, sd)), j => (j === 0 ? CARBON : j === 1 ? dark : j === 3 ? shoulder : hex), INLET, dark);
    if (!simple) for (const sd of [1, -1]) {                                                    // inlet lip so the dark mouth reads as a duct
      const r = PS[0]; gb.box(r[0] + 0.004, sd * (r[1] + 0.04) / 2, r[3] + 0.002, 0.024, r[1] - 0.04, 0.012, 0, hex);
    }

    // 7 roll-hoop airbox + engine cover (+ shark fin, T-cam below)
    const ztA = 0.455 + 0.07 * it;
    const SP = [[0.30, 0.042 + 0.02 * it, 0.34, ztA - 0.01], [0.20, 0.048 + 0.022 * it, 0.30, ztA], [0.04, 0.034 + 0.008 * it, 0.28, 0.36 + 0.04 * it], [-0.13, 0.018, 0.20, 0.25]];
    loft(gb, SP.map(r => [[r[0], -r[1], r[2]], [r[0], r[1], r[2]], [r[0], r[1], r[3] - 0.03], [r[0], r[1] * 0.5, r[3]], [r[0], -r[1] * 0.5, r[3]], [r[0], -r[1], r[3] - 0.03]]),
      (j, s) => (j === 3 ? (s === 0 && it > 0.2 ? WHITE : lite) : (j === 0 ? CARBON : hex)), INLET, hex);
    gb.box(0.30, 0, 0.3425, 0.06, 0.17, 0.085, 0, hex, CARBON2);                                  // headrest block (covers the lower airbox face)

    // 9 rear wing main plane + endplates
    const d = rwDims(L), th = 0.016, zL = d.z0 - 0.008, zT = d.z0 + 0.006, hw = d.W / 2;
    hex8(gb, [[d.xLE, -hw, zL - th / 2], [d.xLE, hw, zL - th / 2], [d.xm, hw, zT - th / 2], [d.xm, -hw, zT - th / 2],
              [d.xLE, -hw, zL + th / 2], [d.xLE, hw, zL + th / 2], [d.xm, hw, zT + th / 2], [d.xm, -hw, zT + th / 2]], dark, hex);
    const epX1 = d.xLE + 0.02, epX0 = d.xLE - 1.12 * d.c - 0.012, epZ0 = d.z0 - 0.11, epZ1 = d.z0 + 0.03 + 0.5 * d.c;
    for (const sd of [1, -1]) wedge(gb, (epX0 + epX1) / 2, sd * hw, (epZ0 + epZ1) / 2, epX1 - epX0, 0.014, epZ1 - epZ0, 1, 0.35, 0, dark, hex);

    // 3 front wing: swept main plane + second element, curved endplates
    const f = fwDims(L), slab = (ts, f0, f1, z0, z1, thk, cTop) => {
      for (const sd of [1, -1]) for (let k = 0; k + 1 < ts.length; k++) {
        const ta = ts[k], tb = ts[k + 1], ya = sd * ta * (f.half - 0.006), yb = sd * tb * (f.half - 0.006), la = f.le(ta), lb = f.le(tb);
        const xa0 = lerp(la, f.xh, f0), xa1 = lerp(la, f.xh, f1), xb0 = lerp(lb, f.xh, f0), xb1 = lerp(lb, f.xh, f1);
        hex8(gb, [[xa0, ya, z0 - thk / 2], [xb0, yb, z0 - thk / 2], [xb1, yb, z1 - thk / 2], [xa1, ya, z1 - thk / 2],
                  [xa0, ya, z0 + thk / 2], [xb0, yb, z0 + thk / 2], [xb1, yb, z1 + thk / 2], [xa1, ya, z1 + thk / 2]], dark, cTop);
      }
    };
    slab([0, 0.35, 0.7, 1], 0, 0.58, 0.05, 0.062, 0.012, WHITE);
    slab(simple ? [0.12, 1] : [0.12, 0.35, 0.7, 1], 0.48, 1.0, 0.068, 0.084, 0.01, hex);
    for (const sd of [1, -1]) {
      const xr = f.xTE - 0.012, xf = f.xTipLE + 0.016, xm = lerp(xr, xf, 0.5), y = sd * f.half;
      wedge(gb, (xr + xm) / 2, y, 0.0975, xm - xr + 0.004, 0.012, 0.125, 1, 0, 0, dark, hex);
      wedge(gb, (xm + xf) / 2, y - sd * 0.011, 0.0975, xf - xm + 0.006, 0.012, 0.125, 1, 0.55, -sd * 0.34, dark, hex);   // front half curls inward and drops
      if (!simple) gb.box((xr + xm) / 2, y, 0.164, (xm - xr) * 0.8, 0.018, 0.012, 0, L.steerDot);                          // 12 steerDot accent on the endplate
    }

    // exhaust radius decides how far apart the pylons / beam-wing halves sit
    const er = clamp(L.exhaust, 0.02, 0.08), ezc = 0.275 + er;
    if (simple) return;

    for (const sd of [1, -1]) tube(gb, 1.27, sd * 0.018, 0.108, 1.275, sd * 0.03, 0.058, 0.007, CARBON2);           // nose → wing pylons

    // 4 in-washing bargeboards
    for (const sd of [1, -1]) {
      gb.box(0.74, sd * 0.245, 0.15, 0.12, 0.012, 0.18, sd * 0.28, hex, lite);
      gb.box(0.765, sd * 0.305, 0.115, 0.075, 0.01, 0.11, sd * 0.28, dark);
    }

    // 6 cockpit rim, helmet + visor, Halo, mirrors
    for (const sd of [1, -1]) wedge(gb, 0.40, sd * 0.098, 0.295, 0.26, 0.028, 0.10, 1, 0.3, 0, hex);
    const hb = col.helmet, hs = col.helmetStripe;
    ball(gb, 0.405, 0, 0.335, 0.046, [-30, 4, 36, 66, 90], 8, (s, k) => {
      if (s === 1 && (k === 0 || k === 7)) return 0x10151c;            // visor
      if (s === 1 && k === 1) return 0xa9dcff;                          // visor highlight
      if (s >= 2 && (k === 0 || k === 4)) return hs;                    // stripe over the crown
      return hb;
    });
    prismRing(gb, 0.29, 0.555, 0.105, 0.372, 0.405, 0.012, CARBON2, 5, 0.59, 0.30);
    for (const sd of [1, -1]) { tube(gb, 0.56, sd * 0.11, 0.285, 0.585, sd * 0.185, 0.322, 0.006, CARBON2); gb.box(0.587, sd * 0.2, 0.328, 0.02, 0.05, 0.03, 0, hex, lite); }

    // 7 shark fin (size by intake, kept under the rear wing) + T-cam; 12 gearDot on the fin trailing edge
    const zf = Math.max(0.27, Math.min(0.37 + 0.12 * it, L.wingZ - 0.045)), finP = y => [[0.17, y, ztA - 0.012], [-0.085, y, zf], [-0.115, y, zf - 0.035], [-0.115, y, 0.23], [0.17, y, 0.30]];
    loft(gb, [finP(-0.006), finP(0.006)], j => (j === 0 ? lite : hex), hex, hex);
    gb.box(-0.119, 0, (0.235 + zf - 0.03) / 2, 0.018, 0.022, zf - 0.03 - 0.235, 0, L.gearDot);
    gb.box(0.21, 0, ztA + 0.006, 0.02, 0.014, 0.02, 0, CARBON2);
    gb.box(0.21, 0, ztA + 0.022, 0.03, 0.05, 0.014, 0, 0xf2c81e);
    for (const sd of [1, -1]) gb.box(0.21, sd * 0.04, ztA + 0.022, 0.03, 0.03, 0.014, 0, 0x111316);

    // 8 double wishbones + push rods (+ steerDot-coloured track rods at the front, drive shafts at the rear)
    const yo = 0.3 - L.tyreW / 2 + 0.004, R = 0.0105;
    for (const sd of [1, -1]) {
      tube(gb, 1.0, sd * yo, 0.245, 1.05, sd * 0.045, 0.172, R, CARBON2); tube(gb, 1.0, sd * yo, 0.245, 0.86, sd * 0.07, 0.225, R, CARBON2);     // front upper
      tube(gb, 1.0, sd * yo, 0.105, 1.07, sd * 0.04, 0.115, R, CARBON2); tube(gb, 1.0, sd * yo, 0.105, 0.84, sd * 0.065, 0.10, R, CARBON2);      // front lower
      tube(gb, 1.0, sd * yo, 0.115, 0.95, sd * 0.05, 0.215, R * 0.9, 0x3a3e46);                                                                   // push rod
      tube(gb, 0.93, sd * yo, 0.18, 0.92, sd * 0.06, 0.175, R * 1.1, L.steerDot);                                                                 // track rod
      tube(gb, 0.0, sd * yo, 0.245, 0.11, sd * 0.06, 0.235, R, CARBON2); tube(gb, 0.0, sd * yo, 0.245, -0.11, sd * 0.035, 0.215, R, CARBON2);    // rear upper
      tube(gb, 0.0, sd * yo, 0.105, 0.13, sd * 0.08, 0.095, R, CARBON2); tube(gb, 0.0, sd * yo, 0.105, -0.11, sd * 0.04, 0.125, R, CARBON2);     // rear lower
      tube(gb, 0.0, sd * yo, 0.235, 0.07, sd * 0.06, 0.105, R * 0.9, 0x3a3e46);                                                                   // pull rod
      tube(gb, 0.0, sd * yo, 0.18, 0.0, sd * 0.03, 0.18, 0.014, 0x4a4f58);                                                                        // drive shaft
    }

    // 9 swan-neck pylons + beam wing
    const py = clamp(Math.max(0.05, er + 0.016), 0.03, Math.max(0.03, hw - 0.03));
    for (const sd of [1, -1]) {
      const y = sd * py, pts = [[-0.05, 0.215], [d.xLE + 0.05, d.z0 + 0.03], [d.xLE - 0.01, d.z0 + 0.045], [d.xLE - 0.35 * d.cm, d.z0 + 0.006]];
      for (let k = 0; k < 3; k++) tube(gb, pts[k][0], y, pts[k][1], pts[k + 1][0], y, pts[k + 1][1], 0.009, CARBON2);
    }
    const bz = clamp(d.z0 - 0.17, 0.2, 0.31), bIn = (bz > 0.255 && bz < ezc + er + 0.01) ? er + 0.006 : 0.02, bOut = Math.min(0.21, hw - 0.012);
    if (bOut > bIn + 0.02) for (const sd of [1, -1]) {
      hex8(gb, [[-0.20, sd * bIn, bz - 0.012], [-0.20, sd * bOut, bz - 0.012], [-0.27, sd * bOut, bz + 0.006], [-0.27, sd * bIn, bz + 0.006],
                [-0.20, sd * bIn, bz], [-0.20, sd * bOut, bz], [-0.27, sd * bOut, bz + 0.018], [-0.27, sd * bIn, bz + 0.018]], CARBON, CARBON2);
    }

    // 11 central exhaust pipe (the rain light is a separate mesh)
    cyl(gb, -0.15, 0, ezc, -0.272, 0, ezc, er, 8, 0x9aa0a8, 0x9aa0a8, 0x0b0c0e, Math.PI / 8);
    cyl(gb, -0.268, 0, ezc, -0.274, 0, ezc, er + 0.006, 8, 0xc9ced6, 0xc9ced6, 0x0b0c0e, Math.PI / 8);   // tail-pipe lip
  }

  // ---------- wheels ----------
  function wheelSolid(gb, sd, h, colTyre, colHub, colNut) {
    const prof = [[0.105, h], [0.165, h], [WR, h - 0.025], [WR, -h + 0.025], [0.165, -h], [0.105, -h]], O = [0, 0, 0];
    const P = (r, y, a) => [r * Math.cos(a), sd * y, r * Math.sin(a)];
    for (let k = 0; k < SEG; k++) {
      const a0 = k * 2 * Math.PI / SEG, a1 = (k + 1) * 2 * Math.PI / SEG;
      for (let j = 0; j < 5; j++) qout(gb, P(prof[j][0], prof[j][1], a0), P(prof[j][0], prof[j][1], a1), P(prof[j + 1][0], prof[j + 1][1], a1), P(prof[j + 1][0], prof[j + 1][1], a0), O, j === 2 ? colTyre : 0x1d1e23);
      const c = P(0, h, 0), e0 = P(0.105, h, a0), e1 = P(0.105, h, a1); qdir(gb, c, e0, e1, e1, 0, sd, 0, colHub);                       // outboard wheel cover
      const ci = P(0, -h, 0), i0 = P(0.105, -h, a0), i1 = P(0.105, -h, a1); qdir(gb, ci, i0, i1, i1, 0, -sd, 0, 0x0c0d10);               // inboard face
    }
    for (let k = 0; k < 5; k++) {                                                                                                          // radial ribs
      const a = k * 2 * Math.PI / 5 + 0.3, cx = Math.cos(a), sz = Math.sin(a), t = 0.008, y0 = sd * (h - 0.002), y1 = sd * (h + 0.008);
      const Q = (r, s, y) => [r * cx - s * sz, y, r * sz + s * cx];
      hex8(gb, [Q(0.03, -t, y0), Q(0.1, -t, y0), Q(0.1, t, y0), Q(0.03, t, y0), Q(0.03, -t, y1), Q(0.1, -t, y1), Q(0.1, t, y1), Q(0.03, t, y1)], 0x2c2f36, 0x3b3f47);
    }
    cyl(gb, 0, sd * (h - 0.002), 0, 0, sd * (h + 0.018), 0, 0.026, 6, colNut);                                                             // centre lock nut
  }
  /* compound ring (outboard side = +y): sidewall annulus + the outboard shoulder, floated 3 mm off the tyre */
  function bandGeom(THREE, h) {
    const g = new Lite(), P = (r, y, a) => [r * Math.cos(a), y, r * Math.sin(a)];
    for (let k = 0; k < SEG; k++) { const a0 = k * 2 * Math.PI / SEG, a1 = (k + 1) * 2 * Math.PI / SEG;
      g.quad(P(0.148, h + 0.003, a0), P(0.148, h + 0.003, a1), P(0.163, h + 0.003, a1), P(0.163, h + 0.003, a0));
      g.quad(P(0.168, h + 0.002, a0), P(0.168, h + 0.002, a1), P(WR + 0.003, h - 0.024, a1), P(WR + 0.003, h - 0.024, a0)); }
    return g.geometry(THREE);
  }
  function lampGeom(THREE, sx, sy, sz, ch) {
    const g = new Lite(), hy = sy / 2, hz = sz / 2, o = y => [[y, -hy + ch, -hz], [y, hy - ch, -hz], [y, hy, -hz + ch], [y, hy, hz - ch], [y, hy - ch, hz], [y, -hy + ch, hz], [y, -hy, hz - ch], [y, -hy, -hz + ch]];
    loft(g, [o(-sx / 2), o(sx / 2)], 0, 0, 0);
    return g.geometry(THREE);
  }

  // ---------- ARC helpers ----------
  /* small XYZ axis indicator (red = x, green = y, blue = z), length L metres. Used for opt.arc === 'parts'. */
  function makeAxisHelper(THREE, L) {
    const g = new THREE.Group();
    const axes = [
      { dir: [1, 0, 0], col: 0xff0000 },
      { dir: [0, 1, 0], col: 0x00ff00 },
      { dir: [0, 0, 1], col: 0x0000ff },
    ];
    for (const a of axes) {
      const pts = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(a.dir[0] * L, a.dir[1] * L, a.dir[2] * L)];
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({ color: a.col, depthTest: false });
      const line = new THREE.Line(geo, mat);
      line.renderOrder = 999;
      g.add(line);
    }
    return g;
  }

  // ---------- public: build ----------
  function build(THREE, GB, opt) {
    extendGB(GB);
    opt = opt || {};
    const L = fillL(opt.L), hex = opt.hex == null ? 0xe53935 : opt.hex, cc = opt.colors || {};
    const kc = new THREE.Color(hex), white = new THREE.Color(0xffffff);
    const col = { hex, dark: kc.clone().multiplyScalar(0.55).getHex(), lite: kc.clone().lerp(white, 0.75).getHex(),
                  helmet: opt.isPlayer ? 0xf2c230 : kc.clone().lerp(white, 0.5).getHex(), helmetStripe: opt.isPlayer ? 0x1f6fd6 : kc.clone().multiplyScalar(0.45).getHex() };
    const body = new THREE.Group(), gb = new GB();
    bodywork(gb, L, col, false);
    const bm = gb.mesh({ cast: true }); body.add(bm);

    const rd = rwDims(L), gr = new GB(); rwFlapGeom(gr, L, col);
    const rwFlap = gr.mesh({ cast: true }); rwFlap.position.set(rd.hx, 0, rd.hz); rwFlap.rotation.y = AERO.rwClosed; body.add(rwFlap);
    const fd = fwDims(L), gf = new GB(); fwFlapGeom(gf, L, col);
    const fwFlap = gf.mesh({ cast: true }); fwFlap.position.set(fd.xh, 0, fd.zh); fwFlap.rotation.y = AERO.fwClosed; body.add(fwFlap);

    // rain lights: lamps[0] = central rounded rectangle on the crash structure, lamps[1], lamps[2] = rear-wing endplate strips
    const lightMat = new THREE.MeshBasicMaterial({ color: 0x5a1010 }), lamps = [];
    const lc = new THREE.Mesh(lampGeom(THREE, 0.022, 0.056, 0.085, 0.014), lightMat); lc.position.set(-0.283, 0, 0.212); body.add(lc); lamps.push(lc);
    const eg = new THREE.BoxGeometry(0.014, 0.02, 0.07), epx = rd.xLE - 1.12 * rd.c - 0.014;
    for (const sd of [1, -1]) { const l = new THREE.Mesh(eg, lightMat); l.position.set(epx, sd * rd.W / 2, rd.z0 + 0.035); body.add(l); lamps.push(l); }

    // wheels: [rear-left, rear-right, front-left, front-right]; spin = wheel.rotation.y, steer = front pivot.rotation.z
    const h = L.tyreW / 2, wl = opt.wheels || [[0, 0.3], [0, -0.3], [1, 0.3], [1, -0.3]];
    const cT = cc.wheel == null ? 0x17181c : cc.wheel, cH = cc.hub == null ? 0x8a8f98 : cc.hub;
    const gL = new GB(), gR = new GB(); wheelSolid(gL, 1, h, cT, cH, 0xe5322b); wheelSolid(gR, -1, h, cT, cH, 0x2a7bd6);
    const mL = gL.mesh({ cast: true }), mR = gR.mesh({ cast: true }), wheelMat = mL.material, geoL = mL.geometry, geoR = mR.geometry;
    mR.material.dispose();
    const bandG = bandGeom(THREE, h), bandM = new THREE.MeshBasicMaterial({ color: L.tyreBand, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
    const discG = new THREE.CylinderGeometry(L.disc, L.disc, 0.018, SEG), discMat = new THREE.MeshBasicMaterial({ color: 0x8d939c });
    const wheels = [], wheelPivots = [], pivots = [];
    wl.forEach((q, i) => {
      const sd = q[1] > 0 ? 1 : -1, pv = new THREE.Group(); pv.position.set(q[0], q[1], WR);
      const w = new THREE.Mesh(sd > 0 ? geoL : geoR, wheelMat); w.castShadow = true;
      const band = new THREE.Mesh(bandG, bandM); if (sd < 0) band.rotation.x = Math.PI; w.add(band);
      const disc = new THREE.Mesh(discG, discMat); disc.position.y = -sd * (h + 0.011); w.add(disc);
      pv.add(w); wheels.push(w); wheelPivots.push(pv); if (i >= 2) pivots.push(pv);
    });
    // ---------- ARC parts skeleton ----------
    var parts = undefined;
    if (opt.arc !== 'off') {
      const showAxes = opt.arc === 'parts';
      parts = {};
      // shared material for all procedural ARC pieces (merge-friendly)
      var arcMat = bm.material;   // reuse body material so GPU can batch
      for (const def of ARC_PARTS) {
        var obj;
        if (def.name === 'RW_FLAP') { obj = rwFlap; }
        else if (def.name === 'FW_FLAP') { obj = fwFlap; }
        else {
          obj = new THREE.Group();
          if (def.pivot) obj.position.set(def.pivot[0], def.pivot[1], def.pivot[2]);
          // Real geometry: at least 24 triangles per piece
          if (def.name === 'FENDER_FL' || def.name === 'FENDER_FR') {
            // Thin curved fender plate (8 quads = 16 tri + 4 caps = 8 tri ≈ 24 tri)
            var fg = new THREE.BoxGeometry(0.08, 0.005, 0.06, 4, 1, 1);
            var fm = new THREE.Mesh(fg, arcMat); obj.add(fm);
          } else if (def.name === 'POD_LOUVER_L' || def.name === 'POD_LOUVER_R') {
            // Louver: 3 thin slats merged into one mesh (saves 2 draw calls per car)
            var lGB = new GB();
            for (var sl = 0; sl < 3; sl++) {
              var oz = (sl - 1) * 0.035, hx = 0.03, hy = 0.0015, hz = 0.015;
              lGB.quad([hx,hy,oz+hz],[-hx,hy,oz+hz],[-hx,hy,oz-hz],[hx,hy,oz-hz], CARBON);
              lGB.quad([-hx,-hy,oz+hz],[hx,-hy,oz+hz],[hx,-hy,oz-hz],[-hx,-hy,oz-hz], CARBON);
              lGB.quad([hx,-hy,oz-hz],[hx,hy,oz-hz],[-hx,hy,oz-hz],[-hx,-hy,oz-hz], CARBON);
              lGB.quad([hx,hy,oz+hz],[-hx,hy,oz+hz],[-hx,-hy,oz+hz],[hx,-hy,oz+hz], CARBON);
              lGB.quad([hx,hy,oz-hz],[hx,hy,oz+hz],[hx,-hy,oz+hz],[hx,-hy,oz-hz], CARBON);
              lGB.quad([-hx,hy,oz+hz],[-hx,hy,oz-hz],[-hx,-hy,oz-hz],[-hx,-hy,oz+hz], CARBON);
            }
            var lm = lGB.mesh({ cast: true }); obj.add(lm);
          } else if (def.name === 'DIFF_FLAP') {
            // Small flap plate
            var dg = new THREE.BoxGeometry(0.10, 0.004, 0.08, 2, 1, 2);
            var dm = new THREE.Mesh(dg, arcMat); obj.add(dm);
          } else if (def.name === 'SPINE') {
            // Energy spine strip along the back — contract: emissiveIntensity lerp(0.35, 1.0, boost)
            var spg = new THREE.BoxGeometry(0.30, 0.012, 0.008, 4, 1, 1);
            var spMat = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: CYAN, emissiveIntensity: 0.35, toneMapped: false });
            var spm = new THREE.Mesh(spg, spMat); spm.position.set(0.1, 0, 0.32); obj.add(spm);
            obj.userData.arcMat = spMat;
          } else if (def.name === 'DISC_FR') {
            // Placeholder — actual discs are on wheel pivots; this is a marker group
            // We store references to the existing disc meshes for color animation
            obj.userData.discs = wheels.map(function(w) {
              return w.children.find(function(c) { return c.geometry && c.geometry.type === 'CylinderGeometry'; });
            }).filter(Boolean);
          } else if (def.name === 'TAIL_BAR') {
            // Tail light bar — reuse lamps[0]
            obj = lamps[0];
            obj.userData.arcLightMat = lightMat;
          }
          if (def.name !== 'TAIL_BAR') {
            // Parent assignment per contract
            if (def.name === 'FENDER_FL') pivots[0].add(obj);
            else if (def.name === 'FENDER_FR') pivots[1].add(obj);
            else body.add(obj);
          }
        }
        if (showAxes) obj.add(makeAxisHelper(THREE, 0.05));
        obj.name = def.name;
        parts[def.name] = obj;
      }
    }
    return { body, wheels, wheelPivots, pivots, lamps, lightMat, discMat, bandM, rwFlap, fwFlap, flapOpen: 0, bodyMesh: bm, wheelMat, parts };
  }

  // ---------- public: active aero ----------
  function setAero(o, open01, dt) {
    if (!o) return 0;
    const t = open01 > 1 ? 1 : (open01 > 0 ? +open01 : 0);
    let f = o.flapOpen || 0;
    if (dt > 0) f += (t - f) * (1 - Math.exp(-dt / AERO.tau)); else f = t;
    o.flapOpen = f;
    if (o.rwFlap) o.rwFlap.rotation.y = AERO.rwClosed + (AERO.rwOpen - AERO.rwClosed) * f;
    if (o.fwFlap) o.fwFlap.rotation.y = AERO.fwClosed + (AERO.fwOpen - AERO.fwClosed) * f;
    return f;
  }

  // ---------- public: animateParts (table-driven, seven drivers) ----------
  /* drivers = { aero: 0..1, steer: rad (±0.35), speed: m/s (0..80), brake: 0..1, boost: 0..1, brakeHeat: 0..1, lampState: 0|1|2|3 }
   * Curves:
   *   aero 1→0: flaps flatten (open); 0→1: flaps up (closed). range maps t directly.
   *   speed 25→45 m/s: louvers 0→full open. Mapped: t = clamp((speed-25)/20, 0, 1).
   *   steer: fenders 1:1 from steering angle. t = raw rad, range = [-0.35, 0.35].
   *   brake > 0.6: diffuser depresses. t = clamp((brake-0.6)/0.4, 0, 1).
   *   boost: spine emissive intensity lerp(0.35, 1.0, boost).
   *   brakeHeat: disc vertex color lerp(#FF6A1A, #FFE08A, brakeHeat).
   *   lampState: tail light 0=dark red, 1=brake red, 2=energy cyan, 3=low-energy flash. */
  function animateParts(car, drivers) {
    if (!car || !car.parts) return;
    const p = car.parts, d = drivers || {};
    for (const def of ARC_PARTS) {
      const obj = p[def.name]; if (!obj) continue;
      const raw = d[def.driver];
      if (raw == null) continue;

      if (def.mode === 'emissive') {
        // SPINE: boost drives emissiveIntensity (contract range 0.35–1.0)
        var mat = obj.userData && obj.userData.arcMat;
        if (mat) { mat.emissiveIntensity = lerp(def.range[0], def.range[1], clamp(raw, 0, 1)); }
      } else if (def.mode === 'vertexColor') {
        // DISC_FR: brakeHeat drives disc color
        var discs = obj.userData && obj.userData.discs;
        if (discs) {
          var t = clamp(raw, 0, 1);
          var r1 = 0xFF, g1 = 0x6A, b1 = 0x1A, r2 = 0xFF, g2 = 0xE0, b2 = 0x8A;
          var cr = Math.round(r1 + (r2 - r1) * t), cg = Math.round(g1 + (g2 - g1) * t), cb = Math.round(b1 + (b2 - b1) * t);
          var hx = (cr << 16) | (cg << 8) | cb;
          for (var di = 0; di < discs.length; di++) if (discs[di] && discs[di].material) discs[di].material.color.setHex(raw > 0.01 ? hx : 0x8d939c);
        }
      } else if (def.mode === 'lampState') {
        // TAIL_BAR: lampState 0=dark red, 1=brake red, 2=energy cyan, 3=low-energy flash
        var lm = obj.userData && obj.userData.arcLightMat;
        if (lm) {
          var state = Math.round(clamp(raw, 0, 3));
          if (state === 0) lm.color.setHex(0x5a1010);
          else if (state === 1) lm.color.setHex(0xff2020);
          else if (state === 2) lm.color.setHex(0x35d7e6);
          else { var phase = (typeof raw === 'number' && raw > 3) ? raw : 3; lm.color.setHex(Math.floor(phase * 4) % 2 === 0 ? 0xff2020 : 0x5a1010); }   // deterministic flash driven by fractional lampState (3.xxx = tick phase)
        }
      } else {
        // Rotation-driven parts
        var t;
        if (def.driver === 'speed') t = clamp((raw - 25) / 20, 0, 1);           // 25→45 m/s → 0→1
        else if (def.driver === 'brake') t = clamp((raw - 0.6) / 0.4, 0, 1);    // >0.6 to depress
        else if (def.driver === 'steer') t = clamp(raw / 0.35, -1, 1) * 0.5 + 0.5; // ±0.35 rad → 0..1
        else t = clamp(raw, 0, 1);                                               // aero: 0..1 direct
        obj.rotation[def.axis] = lerp(def.range[0], def.range[1], t);
      }
    }
  }

  // ---------- public: attach GLB scene to ARC parts ----------
  /* gltf = THREE.Group (GLTFLoader's scene). For each ARC part, look for a node whose name matches
   * (case-insensitive). Found → replace that part's children with the GLB node's children.
   * Not found → keep the procedural / placeholder geometry. */
  function attach(car, gltf) {
    if (!car || !car.parts || !gltf) return;
    var nameMap = {};
    gltf.traverse(function (child) { if (child.name) nameMap[child.name.toUpperCase()] = child; });
    for (const def of ARC_PARTS) {
      var src = nameMap[def.name];
      if (!src) { console.warn('ARC: missing ' + def.name + ', keeping procedural'); continue; }
      var obj = car.parts[def.name];
      // clear old children (keep axis helpers if any by checking for Line type — but simpler: clear all)
      while (obj.children.length) obj.remove(obj.children[0]);
      // adopt the GLB node's children
      while (src.children.length) obj.add(src.children[0]);
      // also copy the mesh data if src itself is a Mesh
      if (src.isMesh) obj.add(src.clone());
    }
  }

  // ---------- public: ghost silhouette ----------
  function ghost(THREE, material) {
    const g = new THREE.Group(), L = fillL(null), lb = new Lite(), col = { hex: 0, dark: 0, lite: 0, helmet: 0, helmetStripe: 0 };
    bodywork(lb, L, col, true);
    const rd = rwDims(L), fd = fwDims(L);
    rwFlapGeom(pitched(lb, rd.hx, rd.hz, AERO.rwClosed), L, col);
    fwFlapGeom(pitched(lb, fd.xh, fd.zh, AERO.fwClosed), L, col);
    const bm = new THREE.Mesh(lb.geometry(THREE), material); bm.renderOrder = 6; g.add(bm);
    const wg = new THREE.CylinderGeometry(WR, WR, L.tyreW, 14);
    for (const q of [[0, 0.3], [0, -0.3], [1, 0.3], [1, -0.3]]) { const w = new THREE.Mesh(wg, material); w.position.set(q[0], q[1], WR); w.renderOrder = 6; g.add(w); }
    return g;
  }

  M2.car3d = { extendGB, build, setAero, ghost, PARTS, AERO, ARC_PARTS, animateParts, attach };
})(typeof globalThis !== 'undefined' ? globalThis : this);
