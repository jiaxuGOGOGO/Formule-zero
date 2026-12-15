/*  T-023 · R12 控制器里"替物理准备好系数"的那一段（C# 自算，不喂入）。
 *
 *  边界规则（2026-12 用户裁定）：
 *    外部输入 = 驾驶员指令（踏板 / 转向 / bv / tv，来自 ctrl）+ 环境（路面、旁车）。
 *    必须自算 = 任何进入 carStepG1 的车体 / 轮胎 / 空气状态，包括控制器替物理准备好的系数：
 *               aero 三系数、ol、hook(r12GripK)、r12ShedK、launch、runoff、harvest。
 *    不许顺手把整个 playerCtl 搬进来：踏板、转向、刹车分配仍读 ctrl。
 *
 *  本文件搬的范围（JS 原式，逐行对照，文件:行）：
 *    q18_r11.js:26-46    envelopes()          vin / vopt / vout（float32）与 kap
 *    q18_r11.js:58-61    vSafeUi / kapAt
 *    q18_r12.js:50-55    gripK(c)             tyreGrip * axK * (1 - dmgG)，夹在 [gripLo, gripHi]
 *    q18_r12.js:81-82    uE / kap / ins
 *    q18_r12.js:92-101   S.u 松弛 (dir == 0)  （本窗口没有 A / D 键）
 *    q18_r12.js:103-105  hook / r12GripK
 *    q18_r12.js:120-127  gk / vsAt / vs / over / guard / scan(只用于 late，不进物理)
 *    q18_r12.js:193-212  ol / olT / r11Lock / r12Scrub（N12 路径，L12 = Q18L12.old；T-004 spec 无 q18_ol13 键）
 *    q18_r12.js:228      r12ShedK
 *    q18_r12.js:254-261  wall()               软墙（carStepG1 之后、setSurface 之前）
 *    sim.js:451-454      axle7 前轴累积 (actual_heavy_brake / actual_corner_load)，只为 gripK 的 axK
 *
 *  不搬（仍读 ctrl / 不进物理）：踏板状态机、rescue、risk / tB（只给 HUD）、follow / geo（场上只有玩家）、
 *  S.lock 分支（N12 路径不走）、pulse（无 E 键）、ShedK 对 q18_r7 的消费（无 c.r7s，见回执）。
 */
using System;

public static class T023R12
{
    // ───────────── 场景 / 车手常数（位模式取自真引擎 qa/expect/t023_driver.json；h 与 P 来自 V6 已有常数）─────────────
    static double B(long bits) { return BitConverter.Int64BitsToDouble(bits); }
    // config.js:816-822 Q18R12 表
    public const double cornerK0 = 1.12, cornerK1 = 0.18, cornerR0 = 28, cornerR1 = 9;
    public const double gripLo = 0.45, gripHi = 1.15, axleBrokenK = 0.80, axleWearK = 0.10;
    public const double laneFrac = 0.5, relaxRate = 0.90, hookU = 0.74, kerbGripK = 1.07;
    public const double brakeUse = 0.85, fastR = 16, heatShedS = 2.0;
    public const double wallM = 0.05, wallDecel = 24.0, wallVFloor = 5.0, wallYawK = 0.08;
    public const double uMaxR12 = 0.82;      // config.js:818（R12 表里的 uMax，覆盖 R11 的 0.92）
    public const double R11_uMax = 0.92;     // config.js:798  envelopes() 用 A().uMax（Q18R11）
    public const double kapSmoothM = 6.0;
    public const double duRate = 1.65, duEase = 0.08;   // config.js:798 Q18R11（q18_r12.js:92 的 C = A() = Q18R11）
    // Q18L12.old（config.js:836）：T-004 spec 没有 q18_ol13 键 -> legacy 'old'（真引擎实测 L12of = old，见 t023_probe_ol.cjs）
    public const double olK0 = 1.05, olSpan = 0.20, tauUp = 0.15, tauDn = 0.90, steerCut = 0.55, steerRampS = 0.0, gripLock = 0.30, scrubMax = 20.0, scrubVLo = 6.0;
    // sim.js:191 AXLE7
    public const double AX_frontBrake = 0.038, AX_frontCorner = 0.0021, AX_warn = 0.72;
    // 车 / 车手（来自 t023_driver.json 的位模式）
    public static readonly double wearK = B(0x3ff08b2009ff3c80L);        // c.wearK = dp.tyre = (1.15 - 0.3*u(tyr)) * P.wear，tyr = 48
    public static readonly double careK15 = B(0x3ff1a403789facb1L);      // c.axleCare15.k （axle_care15 开）
    public static readonly double oldCareK = B(0x3ff08b2009ff3c80L);     // c.axleCare15.oldCareK
    public const double wear_rate = 1.15;                                // P.P.wear_rate
    public const double brake_max = 7.0;
    public const double halfW = 0.75 / 2.0;                              // M2.CAR_BODY.width / 2
    public const double bodyCx = 0.5;                                    // CAR_BODY.body_center[0]
    public const double P_grip = 10.0, P_downforce_k = 0.030675, P_v_rev = 36.0;

    // ───────────── 包络线（q18_r11.js:26-46）─────────────
    public static float[] Vin, Vopt, Vout, EKap;
    public static int N;
    static bool inited;

    static double Clamp(double x, double a, double b) { return x < a ? a : x > b ? b : x; }

    public static void Init()
    {
        if (inited) return;
        T022Track.Init();
        N = T022Track.N;
        EKap = T022Track.Kap;                        // = E.kap（已含 R12 平滑，float32）
        double uE = R11_uMax * (T022Track.HW - halfW);                       // q18_r11.js:28
        double g0 = P_grip * 0.97, df = P_downforce_k, fL = 0.90, fB = 0.92;  // q18_r11.js:31（P.P.downforce_k = 基准值，非 groundDownforce(v)）
        double vMax = P_v_rev + 2.0;
        Vin = new float[N]; Vopt = new float[N]; Vout = new float[N];
        for (int w = 0; w < 3; w++)
        {
            float[] arr = w == 0 ? Vin : w == 1 ? Vopt : Vout;
            for (int i = 0; i < N; i++) arr[i] = (float)LaneV(i, w, uE, g0, df, fL, vMax);
            for (int pass = 0; pass < 2; pass++)
                for (int j = 2 * N - 1; j >= 0; j--)
                {
                    int i = j % N, n = (i + 1) % N; double vn = arr[n], aBr = fB * (g0 + df * vn * vn);
                    arr[i] = (float)Math.Min((double)arr[i], Math.Sqrt(vn * vn + 2 * aBr * T022Track.DS));
                }
        }
        inited = true;
    }

    static double CornerV(double Re, double g0, double df, double fL, double vMax)
    {
        double den = 1 - fL * df * Re;
        return den <= 0.05 ? vMax : Math.Min(vMax, Math.Sqrt(fL * g0 * Re / den));
    }
    // q18_r11.js:41-42 + q18_r12.js:44 cornerK
    static double LaneV(int i, int which, double uE, double g0, double df, double fL, double vMax)
    {
        double k = EKap[i]; if (k == 0) return vMax;
        double R = 1 / Math.Abs(k);
        double Re = which == 0 ? Math.Max(2.5, R - uE) : which == 2 ? R + uE : R + 0.62 * uE;
        double kf = cornerK0 + cornerK1 * Clamp((cornerR0 - R) / (cornerR0 - cornerR1), 0, 1);
        return Math.Min(vMax, CornerV(Re, g0, df, fL, vMax) * kf);
    }

    // q18_r11.js:58
    public static double VSafeUi(double s, double ui)
    {
        double x = s / 1.0, fl = Math.Floor(x);
        int i = (int)(((fl % N) + N) % N), j = (i + 1) % N; double f = x - fl;
        double vi = L(Vin[i], Vin[j], f), vo = L(Vopt[i], Vopt[j], f), vx = L(Vout[i], Vout[j], f);
        return ui >= 0 ? vo + (vi - vo) * ui : vo + (vx - vo) * (-ui);
    }
    static double L(double a, double b, double f) { return a + (b - a) * f; }

    // ───────────── 控制器状态（q18_r12.js 的 S.*）─────────────
    public class State
    {
        public double u, du;            // S.u / S.du
        public double ol, olT;          // S.ol / S.olT
        public double hook;             // S.hook
        public double gk, vAhead;       // S.gk / S.vAhead（仅诊断）
        public bool guard, late;        // S.guard / S.late（late 不进物理）
        public int dir;                 // q18_r12.js:90  dir = want === 0 ? 0 : -want
        public double steerTier;        // q18_inputs.js:7-13  steering(r, dir) 的返回（dir==0 时 = 0，不被使用）
        public int steerStart = -1, steerDir;   // q18_inputs.js:6  s.steerStart(null = -1) / s.steerDir
        public double axFront, axRear;  // c.axle7.front / rear
        public bool axFrontBroken;
        public double r12GripK, r11Lock, r12Scrub, r12ShedK = 1.0;   // 写进车体的系数
        public int wallN;
    }
    public static State NewState() { return new State(); }

    /// <summary>q18_r12.js:92-105：dir == 0 的 S.u 松弛 + hook。ins 由 kap 符号决定；本窗口没有 A / D（insKey = false）。</summary>
    public static void StepULaneAndHook(State S, double c_s, double v, double h, bool Ak, bool Dk, int rk)
    {
        double uE = T022Track.HW - halfW;                       // r12: uE = T.HW - half（注意：不乘 uMax）
        double kap = T022Track.KapAt(c_s), ins = kap != 0 ? Math.Sign(kap) : 0;
        // q18_r12.js:90  want = Ak && !Dk ? -1 : Dk && !Ak ? 1 : 0, dir = want === 0 ? 0 : -want   // A -> +lat (left)
        int want = Ak && !Dk ? -1 : Dk && !Ak ? 1 : 0; int dir = want == 0 ? 0 : -want;
        // q18_r12.js:91  tiered = channels.on(r,'steering')：q18.3.steering 默认 true（config.js:860；真引擎实测 q18f['q18.3.steering']=true）。
        // T-023 的注释写“tiered 分支不走”是错的：窗口 1/2 没有 A/D 键，dir==0 → 该分支没被执行过，所以没暴露。窗口 3 起按 ArrowLeft 才第一次走到。
        S.dir = dir; S.steerTier = Steering(S, rk, dir); double steerTier = S.steerTier;
        // q18_r12.js:92  k = 1 - exp(-h / C.duEase); S.du += (dir * C.duRate - S.du) * k   （C = Q18R11：duRate 1.65, duEase 0.08；steerTier = 1：q18Inputs 未启用）
        double k = 1 - LibmExp.Exp(-h / duEase); S.du += (dir * duRate - S.du) * k;
        if (dir == 0)
        {
            S.du = 0;                                           // q18_r12.js:94
            double tgt = ins * laneFrac * uE;                   // q18_r12.js:95 natural line（场上无旁车: ahead / beside = null）
            double tu = Clamp(tgt / uE, -uMaxR12, uMaxR12), step = relaxRate * h, du = tu - S.u;
            S.u = Math.Abs(du) <= step ? tu : S.u + Math.Sign(du) * step;
        }
        else S.u += (dir * uMaxR12 * steerTier - S.u) * k;       // q18_r12.js:100（tiered 分支；:101 的 clamp 分支只在 tiered=false 时走）
        bool insKey = ins > 0 ? Ak : ins < 0 ? Dk : false;      // q18_r12.js:103
        S.hook = insKey && S.u * ins >= hookU && v > 6 ? 1 : 0;   // q18_r12.js:104
        S.r12GripK = S.hook != 0 ? kerbGripK : 0;                 // q18_r12.js:105
    }

    /// <summary>q18_inputs.js:7-13 steering(r, dir)：松键清零；换方向 / 首次按下记 r.k；按住 &lt;18 tick = 0.45，≤48 = 0.72，其后 1。</summary>
    static double Steering(State S, int rk, int dir)
    {
        if (dir == 0) { S.steerStart = -1; S.steerDir = 0; return 0; }
        if (S.steerStart < 0 || S.steerDir != dir) { S.steerStart = rk; S.steerDir = dir; }
        int ticks = rk - S.steerStart;
        return ticks < 18 ? 0.45 : ticks <= 48 ? 0.72 : 1.0;
    }

    /// <summary>q18_r12.js:50-55：玩家车 gripK。tyreGrip = q13Tyre.gripK（外部：C# 自己的 q13 状态），axle7 前轴磨损自算，dmgG = 0。</summary>
    public static double GripK(double tyreGripK, State S)
    {
        double axK = S.axFrontBroken ? axleBrokenK : 1 - axleWearK * S.axFront;
        return Clamp(tyreGripK * axK * (1 - 0.0), gripLo, gripHi);
    }

    /// <summary>q18_r12.js:81-82 / 120-127 / 193-212：包络线、over、guard、ol、r11Lock、r12Scrub。W / Sk / pedal / bv 全部来自 ctrl 与键事件。</summary>
    public static void StepOverload(State S, double c_s, double c_v, double c_mu, double tyreGripK, double h, bool W, bool Sk, bool guardFlagOnly)
    {
        double v = c_v;
        double gk0 = GripK(tyreGripK, S), gk = gk0 * (S.hook != 0 ? kerbGripK : 1.0), sq0 = Math.Sqrt(gk0), sqH = Math.Sqrt(gk0 * kerbGripK); S.gk = gk;
        double uE = T022Track.HW - halfW;
        double uT = S.dir != 0 ? S.dir * uMaxR12 * S.steerTier : S.u;   // q18_r12.js:121  where the held key is taking the car
        double kap = T022Track.KapAt(c_s);
        Func<double, double> vsAt = s =>
        {
            double kk = T022Track.KapAt(s);
            if (kk == 0) return sq0 * VSafeUi(s, 0);
            if (S.dir == 0) return sq0 * VSafeUi(s, laneFrac);        // q18_r12.js:122
            double ui = Clamp(uT * Math.Sign(kk), -1, 1);             // q18_r12.js:123
            return ui >= hookU ? sqH * VSafeUi(s, laneFrac) : sq0 * VSafeUi(s, Math.Min(ui, laneFrac));
        };
        double vs = vsAt(c_s);
        double over = v / Math.Max(1.0, vs);
        // S.guard：cornerAhead(T, c.s, 160) 命中的弯在 fast 表里（loopGP: T2, T6）或 R >= fastR
        S.guard = GuardAhead(c_s);
        double nearArc = kap != 0 ? kap : T022Track.KapAt(c_s + 8);
        // N12 路径（q18_lock12 != 'old'，本 spec 未设 -> NEW12 = true）
        double olT = W && !Sk && !S.guard && nearArc != 0 && v > 8 ? Clamp((over - olK0) / olSpan, 0, 1) : 0, ol0 = S.ol;
        S.ol = ol0 + (olT - ol0) * (1 - LibmExp.Exp(-h / (olT > ol0 ? tauUp : tauDn))); if (S.ol < 1e-4) S.ol = 0;
        S.olT = S.ol > 0 ? S.olT + h : 0;
        S.r11Lock = S.ol > 0 ? gripLock * S.ol : 0;
        S.r12Scrub = S.ol > 0 ? scrubMax * S.ol * Clamp((v - scrubVLo) / 6, 0, 1) : 0;
        // q18_r12.js:123  { let va = vs; for (let dd = 6; dd <= 90; dd += 6) va = Math.min(va, vsAt(c.s + dd)); S.vAhead = va; }   （只给 HUD，不进物理；按边界规则仍对齐）
        { double va = vs; for (int dd = 6; dd <= 90; dd += 6) va = Math.Min(va, vsAt(c_s + dd)); S.vAhead = va; }
    }

    // q18_r12.js:62 cornerAhead + :121
    static bool GuardAhead(double s)
    {
        int found = -1; double bestD = 0; bool inside = false;
        for (int pi = 0; pi < T022Track.Prims.Length; pi++)
        {
            var p = T022Track.Prims[pi]; if (p.kind != 'A') continue;
            double u = T022Track.Fwd(p.s0, s);
            if (u >= 0 && u < p.length) { found = pi; inside = true; break; }
            double d = T022Track.Fwd(s, p.s0);
            if (d < 160 && (found < 0 || d < bestD)) { found = pi; bestD = d; }
        }
        if (found < 0) return false;
        var P = T022Track.Prims[found];
        bool fast = P.id == "T2" || P.id == "T6";    // config.js:819 fast: { loopGP: ['T2','T6'] }
        return fast; // fl 存在时只看表（q18_r12.js:121: fl ? fl.indexOf(K.p.id) >= 0 : R >= fastR）
    }

    /// <summary>q18_r12.js:228：S 键按住时散热加速（只被 q18_r7.js:276 消费；本 spec 无 c.r7s -> 不进物理，仍按定义写入）。</summary>
    public static void StepShed(State S, bool Sk) { S.r12ShedK = Sk ? heatShedS : 1.0; }

    /// <summary>sim.js:451-454：前轴累积。scale = P.wear_rate * wearK；care15 开 -> physical 乘数 = careK15 / oldCareK。</summary>
    public static void StepAxle(State S, double dt, double v, bool spin, bool braking, double brk, double mu, double aLat, double carStepV)
    {
        if (!(dt > 0) || !(v > 4) || spin) return;
        double scale = wear_rate * wearK;
        double lat = mu > 0 ? Math.Min(1.0, Math.Abs(aLat) / mu) : 0;
        double hard = braking ? Math.Max(0.0, Math.Min(1.0, (brk / brake_max - 0.55) / 0.45)) : 0;
        double mult = careK15 / oldCareK;           // axle7Add: physical && care -> amount *= care.k / care.oldCareK
        Add(S, scale * AX_frontBrake * hard * Math.Min(1.5, v / 14) * dt, mult);
        Add(S, scale * AX_frontCorner * lat * lat * dt, mult);
    }
    static void Add(State S, double amount, double mult)
    {
        if (!(amount > 0)) return;
        amount *= mult;
        double next = Math.Min(1.0, S.axFront + amount);
        S.axFront = next;
        if (next >= 1.0) S.axFrontBroken = true;
    }

    /// <summary>q18_r12.js:254-261：软墙，carStepG1 之后、setSurface 之前。改 x / y / th / v。</summary>
    public static bool Wall(ref double x, ref double y, ref double th, ref double v, double h)
    {
        double cth = LibmSinCos.Cos(th), sth = LibmSinCos.Sin(th);
        double bx = x + cth * bodyCx, by = y + sth * bodyCx;
        double ns, nl; T022Track.Nearest(bx, by, out ns, out nl);
        double lim = T022Track.HW + wallM;
        if (!(Math.Abs(nl) > lim)) return false;
        double sg = nl > 0 ? 1 : -1, d = Math.Abs(nl) - lim;
        double qx, qy, qth; T022Track.PoseAt(ns, out qx, out qy, out qth);
        x += sg * d * LibmSinCos.Sin(qth); y -= sg * d * LibmSinCos.Cos(qth);
        double rel = T022Track.WrapPi(th - qth); if (rel * sg > 0) th = qth + rel * (1 - wallYawK);
        if (v > wallVFloor) v = Math.Max(wallVFloor, v - wallDecel * h);
        return true;
    }
}
