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
    public static readonly double cornerK0 = T024Consts.Get("cornerK0"), cornerK1 = T024Consts.Get("cornerK1"), cornerR0 = T024Consts.Get("cornerR0"), cornerR1 = T024Consts.Get("cornerR1");
    public static readonly double gripLo = T024Consts.Get("gripLo"), gripHi = T024Consts.Get("gripHi"), axleBrokenK = T024Consts.Get("axleBrokenK"), axleWearK = T024Consts.Get("axleWearK");
    public static readonly double laneFrac = T024Consts.Get("laneFrac"), relaxRate = T024Consts.Get("relaxRate"), hookU = T024Consts.Get("hookU"), kerbGripK = T024Consts.Get("kerbGripK");
    public static readonly double brakeUse = T024Consts.Get("brakeUse"), fastR = T024Consts.Get("fastR"), heatShedS = T024Consts.Get("heatShedS");
    public static readonly double wallM = T024Consts.Get("wallM"), wallDecel = T024Consts.Get("wallDecel"), wallVFloor = T024Consts.Get("wallVFloor"), wallYawK = T024Consts.Get("wallYawK");
    public static readonly double uMaxR12 = T024Consts.Get("uMaxR12");      // config.js:818（R12 表里的 uMax，覆盖 R11 的 0.92）
    public static readonly double R11_uMax = T024Consts.Get("R11_uMax");     // config.js:798  envelopes() 用 A().uMax（Q18R11）
    public static readonly double kapSmoothM = T024Consts.Get("kapSmoothM");
    public static readonly double towLoM = T024Consts.Get("towLoM"), towHiM = T024Consts.Get("towHiM"), towLatM = T024Consts.Get("towLatM");   // T-025: config.js:824, q18_r12.js:96 soft tow attraction
    public static readonly double besideM = T024Consts.Get("besideM"), besideGapM = T024Consts.Get("besideGapM"), besidePredS = T024Consts.Get("besidePredS");   // T-026: config.js:818, q18_r12.js:81 / :97 beside
    public static readonly double duRate = T024Consts.Get("duRate"), duEase = T024Consts.Get("duEase");   // config.js:798 Q18R11（q18_r12.js:92 的 C = A() = Q18R11）
    // Q18L12.old（config.js:836）：T-004 spec 没有 q18_ol13 键 -> legacy 'old'（真引擎实测 L12of = old，见 t023_probe_ol.cjs）
    public static readonly double olK0 = T024Consts.Get("olK0"), olSpan = T024Consts.Get("olSpan"), tauUp = T024Consts.Get("tauUp"), tauDn = T024Consts.Get("tauDn"), steerCut = T024Consts.Get("steerCut"), steerRampS = T024Consts.Get("steerRampS"), gripLock = T024Consts.Get("gripLock"), scrubMax = T024Consts.Get("scrubMax"), scrubVLo = T024Consts.Get("scrubVLo");
    // sim.js:191 AXLE7
    public static readonly double AX_frontBrake = T024Consts.Get("AX_frontBrake"), AX_frontCorner = T024Consts.Get("AX_frontCorner"), AX_warn = T024Consts.Get("AX_warn");
    // 车 / 车手（来自 t023_driver.json 的位模式）
    public static readonly double wearK = B(0x3ff08b2009ff3c80L);        // c.wearK = dp.tyre = (1.15 - 0.3*u(tyr)) * P.wear，tyr = 48
    public static readonly double careK15 = B(0x3ff1a403789facb1L);      // c.axleCare15.k （axle_care15 开）
    public static readonly double oldCareK = B(0x3ff08b2009ff3c80L);     // c.axleCare15.oldCareK
    public static readonly double wear_rate = T024Consts.Get("wear_rate");                                // P.P.wear_rate
    public static readonly double brake_max = T024Consts.Get("brake_max");
    public static readonly double halfW = T024Consts.Get("halfW");                              // M2.CAR_BODY.width / 2
    public static readonly double bodyCx = T024Consts.Get("bodyCx");                                    // CAR_BODY.body_center[0]
    public static readonly double P_grip = T024Consts.Get("P_grip"), P_downforce_k = T024Consts.Get("P_downforce_k"), P_v_rev = T024Consts.Get("P_v_rev");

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
        public double ins;              // T-025 诊断：q18_r12.js:76 ins = kap ? sign(kap) : 0（只记录，不参与计算）
        public int insKey;              // T-025 诊断：q18_r12.js:103 insKey（0/1，只记录，不参与计算）
        public int steerStart = -1, steerDir;   // q18_inputs.js:6  s.steerStart(null = -1) / s.steerDir
        public double axFront, axRear;  // c.axle7.front / rear
        public bool axFrontBroken;
        public double r12GripK, r11Lock, r12Scrub, r12ShedK = 1.0;   // 写进车体的系数
        public int wallN;
    }
    public static State NewState() { return new State(); }

    /// <summary>q18_r12.js:92-105：dir == 0 的 S.u 松弛 + hook。ins 由 kap 符号决定；本窗口没有 A / D（insKey = false）。</summary>
    /// <summary>T-024 诊断：hook / u 更新各分支被走到的 tick 数（只计数，不影响计算）。下标含义见 HookBrNames。</summary>
    public static readonly int[] HookBr = new int[16];
    public static readonly string[] HookBrNames = {
        "ins==0（直道，insKey=false）", "ins>0 且 A 未按", "ins>0 且 A 按住 且 u*ins<hookU", "ins>0 且 A 按住 且 u 够 且 v<=6", "ins>0 且 hook=1",
        "ins<0 且 D 未按", "ins<0 且 D 按住 且 u*ins<hookU", "ins<0 且 D 按住 且 u 够 且 v<=6", "ins<0 且 hook=1",
        "A 与 D 同时按住", "u 更新：dir==0 松弛分支", "u 更新：dir=+1（A）tiered 分支", "u 更新：dir=-1（D）tiered 分支",
        "steerTier=0.45", "steerTier=0.72", "steerTier=1" };

    /// <summary>T-025 诊断：tow 分支（q18_r12.js:96）被执行的 tick 数（只计数，不影响计算）。</summary>
    public static int TowBranchTicks;

    /// <summary>T-026：别的车（环境量）。q18_r12.js:80-81 只用 o.s / o.lat / o.latV（pit / crash 的车真引擎已跳过，导出时不含）。</summary>
    public struct Rival { public double s, lat, latV; }
    /// <summary>T-026 诊断：beside 分支（q18_r12.js:97）被执行的 tick 数；其中玩家在旁车左侧（sd=+1）/ 右侧（sd=-1）的 tick 数；旁车 latV 超过 ±4 被夹紧的 tick 数。只计数，不影响计算。</summary>
    public static int BesideTicks, BesideSdPos, BesideSdNeg, BesideClipTicks;
    /// <summary>T-026 诊断：C# 自己选出的 beside 车在 rivals 数组里的下标（-1 = 无），供和真引擎的 jsId 做校验。</summary>
    public static int LastBesideIdx = -1;
    /// <summary>T-026 负对照开关：环境变量 T026_NOBESIDE=1 时不执行 beside 分支（只用于证明这条分支在比对里"有牙齿"；默认关）。</summary>
    public static readonly bool NoBeside = Environment.GetEnvironmentVariable("T026_NOBESIDE") == "1";
    /// <summary>q18_r12.js sgap(T, a, b)：a→b 的有符号弧长，落在 (-L/2, L/2]。</summary>
    public static double SGap(double a, double b) { double L = T022Track.TOTAL, g = b - a; g = ((g % L) + L) % L; return g > L / 2 ? g - L : g; }

    /// <param name="hasAhead">q18_r12.js:80-82 的 `ahead`（最近的前车，0 &lt; g &lt; 60）是否存在。**环境量**：别的车的位置由真引擎导出（expect/t025_tow_win&lt;N&gt;.json），C# 没有对手车模型。</param>
    /// <param name="aheadG">ahead.g（前车与玩家的 s 间距）</param>
    /// <param name="aheadLat">ahead.o.lat（前车横向位置）</param>
    /// <param name="cLat">玩家自己的 c.lat（C# 自算）</param>
    /// <param name="rivals">T-026：别的车（pit / crash 的已由真引擎导出时剔除）的 s / lat / latV，**环境量**（expect/t026_beside_win&lt;N&gt;.json）。null = 没有别的车。
    /// beside 的选择（q18_r12.js:80-81）完全在 C# 里做：g = sgap(c.s, o.s)，|g| &lt; besideM 且 |o.lat - c.lat| &lt; 3.2，取 |g| 最小者；c.s / c.lat 是 C# 自己的状态。</param>
    public static void StepULaneAndHook(State S, double c_s, double v, double h, bool Ak, bool Dk, int rk, bool hasAhead = false, double aheadG = 0, double aheadLat = 0, double cLat = 0, Rival[] rivals = null)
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
            double tgt = ins * laneFrac * uE;                   // q18_r12.js:95 natural line
            // q18_r12.js:96 soft tow attraction：直道上前方 [towLoM, towHiM] 内有车且横向差 < towLatM 时，目标横向位置牵向前车。
            // T-025 起：ahead 是环境量（真引擎导出）。窗口 1 场上有 5 辆 AI（AI-5 在前方约 15 m、lat=1.6），tow 条件在 355/600 tick 成立；窗口 2~5 前方 60 m 内无车。
            if (ins == 0 && hasAhead && aheadG >= towLoM && aheadG <= towHiM && Math.Abs(aheadLat - cLat) < towLatM) { tgt = Clamp(aheadLat, -laneFrac * uE, laneFrac * uE); TowBranchTicks++; }
            // q18_r12.js:97 beside（T-026 移植；T-025 之前五个窗口全程 0 tick 触发所以没有移植）：旁车在 besideM 内、横向差 < 3.2 时，目标被推到旁车（含 latV 预测）的外侧一个车身 + besideGapM。
            // 选车（:80-81）：|g| 最小者，同值取先出现者（严格 < 才替换，与 JS 一致）。
            if (rivals != null && !NoBeside)   // NoBeside = 负对照开关（T026_NOBESIDE=1，默认关）：关掉 beside 分支，预期 beside 窗口的 u / 21 列出现差异
            {
                int bi = -1; double bg = 0;
                for (int i = 0; i < rivals.Length; i++)
                {
                    double g = SGap(c_s, rivals[i].s);
                    if (Math.Abs(g) < besideM && Math.Abs(rivals[i].lat - cLat) < 3.2 && (bi < 0 || Math.Abs(g) < Math.Abs(bg))) { bi = i; bg = g; }
                }
                LastBesideIdx = bi;
                if (bi >= 0)
                {
                    double oLat = rivals[bi].lat, oLatV = rivals[bi].latV;
                    double oL = oLat + Clamp(oLatV, -4.0, 4.0) * besidePredS;      // JS: o.lat + clamp(o.latV || 0, -4, 4) * D.besidePredS（latV 缺省 = 0，导出时已补 0）
                    double sd = cLat >= oLat ? 1.0 : -1.0, lim = oL + sd * (2 * halfW + besideGapM);
                    tgt = sd > 0 ? Math.Max(tgt, lim) : Math.Min(tgt, lim);
                    BesideTicks++; if (sd > 0) BesideSdPos++; else BesideSdNeg++; if (Math.Abs(oLatV) > 4.0) BesideClipTicks++;
                }
            }
            double tu = Clamp(tgt / uE, -uMaxR12, uMaxR12), step = relaxRate * h, du = tu - S.u;
            S.u = Math.Abs(du) <= step ? tu : S.u + Math.Sign(du) * step;
        }
        else S.u += (dir * uMaxR12 * steerTier - S.u) * k;       // q18_r12.js:100（tiered 分支；:101 的 clamp 分支只在 tiered=false 时走）
        bool insKey = ins > 0 ? Ak : ins < 0 ? Dk : false;      // q18_r12.js:103
        S.ins = ins; S.insKey = insKey ? 1 : 0;                  // T-025 诊断记录（不参与计算）
        S.hook = insKey && S.u * ins >= hookU && v > 6 ? 1 : 0;   // q18_r12.js:104
        S.r12GripK = S.hook != 0 ? kerbGripK : 0;                 // q18_r12.js:105
        // ---- T-024 分支计数（诊断）
        double uIns = S.u * ins;
        if (ins == 0) HookBr[0]++;
        else if (ins > 0) { if (!Ak) HookBr[1]++; else if (uIns < hookU) HookBr[2]++; else if (!(v > 6)) HookBr[3]++; else HookBr[4]++; }
        else { if (!Dk) HookBr[5]++; else if (uIns < hookU) HookBr[6]++; else if (!(v > 6)) HookBr[7]++; else HookBr[8]++; }
        if (Ak && Dk) HookBr[9]++;
        if (dir == 0) HookBr[10]++; else if (dir > 0) HookBr[11]++; else HookBr[12]++;
        if (dir != 0) { if (steerTier == 0.45) HookBr[13]++; else if (steerTier == 0.72) HookBr[14]++; else HookBr[15]++; }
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
