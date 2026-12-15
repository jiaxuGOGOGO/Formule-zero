/*  T-022 · 赛道曲率模块（loopGP）
 *
 *  只移植 kapAt 需要的那一段：
 *    track.js:88-111   loopGP 的 prims 构造（弧长/半径/转角，S3、S4 由闭合条件解出）
 *    track.js:244-257  buildTrack: s0/s1/length
 *    track.js:264-265  norm / primAt
 *    q18_r11.js:26-41  envelopes(): out.kap[i] = primAt(norm(i*DS)).kind==='A' ? sg/R : 0   +  R12 箱型平滑
 *    q18_r11.js:61     kapAt(E, s)
 *    config.js:816     kapSmoothM = 6
 *
 *  输入只有 loopGP 的原始常数（段长、半径、转角）。不读任何 JS 导出的 kap 数组。
 *  E.kap 在 JS 里是 Float32Array：每个元素舍入到 float32，插值用 double。这里用 float[] 复现。
 */
using System;

public static class T022Track
{
    public class Prim { public string id; public char kind; public double s0, s1, length, R, sg, ang, x0, y0, th0, tx, ty, cx, cy, alpha0, x1, y1, th1; }

    public static readonly double DS = T024Consts.Get("DS");
    public const double KAP_SMOOTH_M = 6.0;          // config.js:816  kapSmoothM

    public static Prim[] Prims;
    public static double TOTAL;
    public static readonly double HW = T024Consts.Get("HW");                    // track.js:100 half_width (loopGP)
    const double EPS = 1e-9, TAU = 2 * Math.PI;
    public static int N;
    public static float[] Kap;                        // = E.kap (Float32Array)

    static double D2R(double x) { return x * Math.PI / 180.0; }

    // track.js:88-111  loopGP 构造。S3/S4 由闭合条件解 2x2 线性方程（与 JS 同序同式）。
    static void Build()
    {
        double x = 0, y = 0, th = 0;
        Action<double> seg = l => { x += LibmSinCos.Cos(th) * l; y += LibmSinCos.Sin(th) * l; };
        Action<double, double> arc = (R, deg) =>
        {
            double an = D2R(deg), sg = an > 0 ? 1 : -1;
            double cx = x - LibmSinCos.Sin(th) * R * sg, cy = y + LibmSinCos.Cos(th) * R * sg;
            th += an;
            x = cx + LibmSinCos.Sin(th) * R * sg; y = cy - LibmSinCos.Cos(th) * R * sg;
        };
        seg(245); arc(9, 90); seg(85); arc(28, 105); seg(55); arc(14, -60); seg(16); arc(14, 60); arc(10.5, 100); arc(14, 65);
        double ha = D2R(195), hb = D2R(295);
        double det = LibmSinCos.Cos(ha) * LibmSinCos.Sin(hb) - LibmSinCos.Cos(hb) * LibmSinCos.Sin(ha);
        double S3 = (-x * LibmSinCos.Sin(hb) + y * LibmSinCos.Cos(hb)) / det, S4 = (-y * LibmSinCos.Cos(ha) + x * LibmSinCos.Sin(ha)) / det;

        // (id, kind, len | R, deg)
        object[][] def = {
            new object[] { "S0", 'S', 245.0, 0.0 },
            new object[] { "T1", 'A', 9.0, 90.0 },
            new object[] { "S1", 'S', 85.0, 0.0 },
            new object[] { "T2", 'A', 28.0, 105.0 },
            new object[] { "S2", 'S', 55.0, 0.0 },
            new object[] { "T3", 'A', 14.0, -60.0 },
            new object[] { "X34", 'S', 16.0, 0.0 },
            new object[] { "T4", 'A', 14.0, 60.0 },
            new object[] { "S3", 'S', S3, 0.0 },
            new object[] { "T5", 'A', 10.5, 100.0 },
            new object[] { "S4", 'S', S4, 0.0 },
            new object[] { "T6", 'A', 14.0, 65.0 },
        };
        Prims = new Prim[def.Length];
        double s = 0, bx = 0, by = 0, bth = 0;                       // track.js:242 buildTrack: x = 0, y = 0, th = 0, s = 0
        for (int i = 0; i < def.Length; i++)
        {
            var p = new Prim { id = (string)def[i][0], kind = (char)def[i][1], x0 = bx, y0 = by, th0 = bth, s0 = s };
            if (p.kind == 'S')
            {
                double len = (double)def[i][2];
                p.length = len; p.tx = LibmSinCos.Cos(bth); p.ty = LibmSinCos.Sin(bth);
                bx = p.x0 + len * p.tx; by = p.y0 + len * p.ty;
            }
            else
            {
                double R = (double)def[i][2], deg = (double)def[i][3];
                double ang = deg * Math.PI / 180.0, sg = ang > 0 ? 1 : -1;
                p.R = R; p.sg = sg; p.ang = Math.Abs(ang); p.length = R * p.ang;
                p.cx = bx - sg * R * LibmSinCos.Sin(bth); p.cy = by + sg * R * LibmSinCos.Cos(bth);
                p.alpha0 = bth - sg * Math.PI / 2;
                bth = bth + ang;
                bx = p.cx + sg * R * LibmSinCos.Sin(bth); by = p.cy - sg * R * LibmSinCos.Cos(bth);
            }
            s += p.length; p.s1 = s; p.x1 = bx; p.y1 = by; p.th1 = bth;
            Prims[i] = p;
        }
        TOTAL = s;
    }

    public static double Norm(double s) { return ((s % TOTAL) + TOTAL) % TOTAL; }        // track.js:264 (closed)
    static Prim PrimAt(double s) { foreach (var p in Prims) if (s <= p.s1) return p; return Prims[Prims.Length - 1]; }   // track.js:265

    // q18_r11.js:26-41  envelopes(): kap + R12 smoothing. 只取 kap 部分。
    static void BuildKap()
    {
        N = (int)Math.Ceiling(TOTAL / DS);
        var kap = new float[N];
        for (int i = 0; i < N; i++)
        {
            double s = i * DS; var p = PrimAt(Norm(s));
            kap[i] = (float)(p.kind == 'A' ? p.sg / p.R : 0.0);
        }
        // smoothM > 0: w = max(1, round(smoothM / (2*DS))), box mean over [-w, w] with wrap; src = Float32Array.from(kap)
        int w = Math.Max(1, (int)Math.Round(KAP_SMOOTH_M / (2 * DS), MidpointRounding.AwayFromZero));   // JS Math.round: .5 rounds up (positive)
        var src = (float[])kap.Clone();
        for (int i = 0; i < N; i++)
        {
            double a = 0;                                                    // JS: let a = 0 (double); a += src[...] (float32 -> double)
            for (int k = -w; k <= w; k++) a += src[(((i + k) % N) + N) % N];
            kap[i] = (float)(a / (2 * w + 1));                               // store into Float32Array: round to float32
        }
        Kap = kap;
    }

    // ---------- 几何（track.js:15 wrapPi, :266 poseAt, :272 relToPrim, :282 project, :287 onRoad, :289 nearest）----------
    public static double WrapPi(double a) { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; }

    public static void PoseAt(double s0, out double x, out double y, out double th)
    {
        double s = Norm(s0); var p = PrimAt(s);
        double u = Math.Max(0, Math.Min(p.length, s - p.s0));
        if (p.kind == 'S') { x = p.x0 + u * p.tx; y = p.y0 + u * p.ty; th = p.th0; return; }
        double phi = p.th0 + p.sg * u / p.R;
        x = p.cx + p.sg * p.R * LibmSinCos.Sin(phi); y = p.cy - p.sg * p.R * LibmSinCos.Cos(phi); th = phi;
    }

    struct Rel { public bool inRange; public double s, lat, u; }
    static Rel RelToPrim(Prim p, double qx, double qy)
    {
        var r = new Rel();
        if (p.kind == 'S')
        {
            double dx = qx - p.x0, dy = qy - p.y0, u = dx * p.tx + dy * p.ty, lat = -dx * p.ty + dy * p.tx;
            r.inRange = u >= -EPS && u <= p.length + EPS; r.s = p.s0 + u; r.lat = lat; r.u = u; return r;
        }
        double ddx = qx - p.cx, ddy = qy - p.cy, rr = LibmHypot.Hypot(ddx, ddy);
        double d = WrapPi((LibmAtan2.Atan2(ddy, ddx) - p.alpha0) * p.sg);   // T-023: V8 fdlibm atan2 移植（t023_atan2.txt 已验 120001 对 0 不一致）
        r.inRange = rr > 0 && d >= -EPS / p.R && d <= p.ang + EPS / p.R; r.s = p.s0 + d * p.R; r.lat = p.sg * (p.R - rr); r.u = d * p.R; return r;
    }

    public static void Nearest(double qx, double qy, out double s, out double lat)
    {
        double bestD = double.PositiveInfinity; s = 0; lat = 0; bool have = false;
        foreach (var p in Prims)
        {
            var r = RelToPrim(p, qx, qy);
            double u = Math.Max(0, Math.Min(p.length, r.u));
            double x, y, th; PoseAt(p.s0 + u, out x, out y, out th);
            double d = LibmHypot.Hypot(qx - x, qy - y);
            if (!have || d < bestD) { have = true; bestD = d; s = Norm(p.s0 + u); lat = -(qx - x) * LibmSinCos.Sin(th) + (qy - y) * LibmSinCos.Cos(th); }
        }
    }

    // track.js:282 project().dist <= HW （onRoad）
    public static bool OnRoad(double qx, double qy)
    {
        double best = double.PositiveInfinity;
        foreach (var p in Prims) { var r = RelToPrim(p, qx, qy); if (r.inRange && Math.Abs(r.lat) < best) best = Math.Abs(r.lat); }
        return best <= HW;
    }

    // track.js:300  fwd (closed form)
    public static double Fwd(double a, double b) { return ((b - a) % TOTAL + TOTAL) % TOTAL; }

    // track.js:348-349  kerbs (same prim order, same formulas)
    public static readonly double KERB_W = T024Consts.Get("KERB_W");
    public struct Kerb { public double s0, s1, sd; }
    public static System.Collections.Generic.List<Kerb> Kerbs;
    static void BuildKerbs()
    {
        Kerbs = new System.Collections.Generic.List<Kerb>();
        foreach (var p in Prims) if (p.kind == 'A')
        {
            Kerbs.Add(new Kerb { s0 = p.s0, s1 = p.s1, sd = p.sg });
            Kerbs.Add(new Kerb { s0 = p.s0 + p.length * 0.55, s1 = p.s1 + 3, sd = -p.sg });
        }
    }

    // track.js:350-355  kerbAt
    public static bool KerbAt(double qx, double qy)
    {
        Init();
        double s, lat; Nearest(qx, qy, out s, out lat);
        double a = Math.Abs(lat);
        if (a < HW - 1e-9 || a > HW + KERB_W + 1e-9) return false;
        foreach (var k in Kerbs)
        {
            if ((lat > 0 ? 1 : -1) != k.sd) continue;
            double d = Fwd(k.s0, s);
            if (d >= 0 && d <= k.s1 - k.s0) return true;
        }
        return false;
    }

    static bool inited;
    public static void Init() { if (inited) return; Build(); BuildKap(); BuildKerbs(); inited = true; }

    // q18_r11.js:61  kapAt(E, s)
    //   const x = s / E.ds, i = Math.floor(x) % E.n, j = (i + 1) % E.n, f = x - Math.floor(x);
    //   return E.kap[i] + (E.kap[j] - E.kap[i]) * f;
    // 注意 JS 的 % 对负数返回负值（符号随被除数），这里用 C# 的 % 也是同样语义；Math.floor 返回 double。
    public static double KapAt(double s)
    {
        Init();
        double x = s / DS, fl = Math.Floor(x);
        double iD = fl % N;                      // JS: Math.floor(x) % E.n  (double remainder, sign of dividend)
        int i = (int)iD;
        int j = (i + 1) % N;
        double f = x - fl;
        // JS 对负 i 会读 E.kap[负数] = undefined -> NaN；这里同样保留为 NaN 语义（见 CompareDense 的 NaN 处理）
        if (i < 0 || i >= N) return double.NaN;
        double a = Kap[i];
        if (j < 0 || j >= N) return double.NaN;
        double b = Kap[j];
        return a + (b - a) * f;
    }
}
