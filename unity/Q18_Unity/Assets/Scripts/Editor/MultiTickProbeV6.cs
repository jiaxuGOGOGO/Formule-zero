/*  T-011 · MultiTickProbeV6
 *  Reference: T-004 t004_state_run1.jsonl (600 ticks).
 *  Controls:  t011_ctrls.json (600-entry array with r, pedal, and optional sa, tc, q16, tv, bv, ers).
 *  C# side runs carStepG1 for 600 ticks from initial state, using ctrl from t011_ctrls.json.
 *
 *  Enabled subsystems (beyond V3):
 *    - q13Tyre temperature model (integrate + publish) → tyreGrip = gripK
 *    - Energy layer: power_k = 0.85 always; enAcct (harvest on brake/coast); en.dW=0 → no deploy
 *    - ctrl.sa (speed-sensitive steering: separate cap/rin/rout)
 *    - ctrl.tc (traction control via TractionCap)
 *    - q11Physics = true → resist × 1.10
 *    - r12DraftK = 1.4 in draft reduction
 *    - r7HarvK = 0.97 in harvest
 *    - r9Taper active: wearGrip9 for tyre grip degradation
 *    - q16 path: would apply if eDep, but en.dW=0 → eDep=false → no-op
 *
 *  Usage: Unity -batchmode -executeMethod MultiTickProbeV6.Run -logFile -
 */
using UnityEngine;
using UnityEditor;
using System;
using System.IO;
using System.Text;
using System.Collections.Generic;

public static class MultiTickProbeV6
{
    // ─── SLIDE constants ───
    static readonly double SL_gain = T024Consts.Get("SL_gain"), SL_tau_up = T024Consts.Get("SL_tau_up"), SL_tau_down = T024Consts.Get("SL_tau_down"), SL_tau_cs = T024Consts.Get("SL_tau_cs");
    static readonly double SL_beta_ref = T024Consts.Get("SL_beta_ref"), SL_slide_drop = T024Consts.Get("SL_slide_drop");
    static readonly double SL_wear_rear = T024Consts.Get("SL_wear_rear"), SL_wear_from = T024Consts.Get("SL_wear_from");
    static readonly double SL_lat_loss = T024Consts.Get("SL_lat_loss"), SL_drive_loss = T024Consts.Get("SL_drive_loss"), SL_ws_loss = T024Consts.Get("SL_ws_loss"), SL_drive_floor = T024Consts.Get("SL_drive_floor");
    static readonly double SL_scrub = T024Consts.Get("SL_scrub"), SL_k_wear = T024Consts.Get("SL_k_wear");
    static readonly double SL_steer_couple = T024Consts.Get("SL_steer_couple"), SL_cs_frac = T024Consts.Get("SL_cs_frac"), SL_lat_share = T024Consts.Get("SL_lat_share");
    static readonly double SL_spin_at = T024Consts.Get("SL_spin_at"), SL_spin_rate = T024Consts.Get("SL_spin_rate"), SL_spin_decel = T024Consts.Get("SL_spin_decel");
    static readonly double SL_spin_end_v = T024Consts.Get("SL_spin_end_v"), SL_spin_max = T024Consts.Get("SL_spin_max"), SL_fade_v = T024Consts.Get("SL_fade_v");

    // ─── SURFACE ───
    static readonly double S_grass_grip = T024Consts.Get("S_grass_grip"), S_grass_roll = T024Consts.Get("S_grass_roll"), S_grass_lin = T024Consts.Get("S_grass_lin"), S_grass_ramp_v = T024Consts.Get("S_grass_ramp_v");

    // ─── WEAR ───
    static readonly double W_k_force = T024Consts.Get("W_k_force"), W_k_slip = T024Consts.Get("W_k_slip");

    // ─── TYRE (old fallback — not used when q13Tyre active) ───
    static readonly double T_lin = T024Consts.Get("T_lin"), T_cliff_at = T024Consts.Get("T_cliff_at"), T_cliff = T024Consts.Get("T_cliff"), T_cliff_pow = T024Consts.Get("T_cliff_pow");

    // ─── G1 ───
    static readonly double G1_slip_cap = T024Consts.Get("G1_slip_cap"), G1_grip_use_cap = T024Consts.Get("G1_grip_use_cap");

    // ─── DIRTY / DAMAGE / DRAFT ───
    static readonly double DIRTY_loss = T024Consts.Get("DIRTY_loss"), DIRTY_wear = T024Consts.Get("DIRTY_wear");
    static readonly double DAMAGE_aero_loss = T024Consts.Get("DAMAGE_aero_loss");
    static readonly double DRAFT_max_reduction = T024Consts.Get("DRAFT_max_reduction");

    // ─── TRACTION ───
    static readonly double TRACTION_ur_cap = T024Consts.Get("TRACTION_ur_cap");

    // ─── ENERGY ───
    static readonly double EN_power_k = T024Consts.Get("EN_power_k"), EN_v_min = T024Consts.Get("EN_v_min"), EN_k_brake = T024Consts.Get("EN_k_brake"), EN_k_coast = T024Consts.Get("EN_k_coast"), EN_coast_v = T024Consts.Get("EN_coast_v");

    // ─── Car params (T-004 P.P) ───
    static readonly double P_wheelbase = T024Consts.Get("P_wheelbase");
    static readonly double P_delta_max_rad = T024Consts.Get("P_delta_max_rad");   // T-024：读真引擎位模式（= atan(0.5)，3fddac670561bb4f）；LibmAtan2 仍用于 T023R12 的 atan2 / 运行时 atan
    // // ≈ 0.4636476…  T-023: V8 fdlibm atan 移植（位模式 3fddac670561bb4f，t023_atan2.txt 已验）
    static readonly double P_t_build_s = T024Consts.Get("P_t_build_s");
    static readonly double P_grip = T024Consts.Get("P_grip");
    static readonly double P_wear_rate = T024Consts.Get("P_wear_rate");
    static readonly double P_downforce_k = T024Consts.Get("P_downforce_k");
    // T-023: 真引擎的 P.P.drag_k 是 config 基准 0.012 逐级相乘出来的（R11 dragK 0.45 × R12 dragK 0.85 ...），位模式 3f6e14bdfd2630ee = 0.003672000000000001；
    //        T-004 起 V6 抄成十进制字面量 0.003672（位模式 …30ec，差 2 ulp）。窗口 1 的阻力项小到吸收了它，窗口 2 在 v=16..26 才露出（见 t023_pconst_check.cjs）。
    static readonly double P_drag_k = BitConverter.Int64BitsToDouble(0x3f6e14bdfd2630eeL);
    static readonly double P_accel_max = T024Consts.Get("P_accel_max");
    static readonly double P_power = T024Consts.Get("P_power");
    static readonly double P_gear = T024Consts.Get("P_gear");
    static readonly double P_v_rev = T024Consts.Get("P_v_rev");
    static readonly double P_rev_fade = T024Consts.Get("P_rev_fade");
    static readonly double P_brake_max = T024Consts.Get("P_brake_max");
    static readonly double P_decel_coast = T024Consts.Get("P_decel_coast");
    static readonly double P_roll = T024Consts.Get("P_roll");
    static readonly double P_scrub_k = T024Consts.Get("P_scrub_k");
    static readonly double P_v_eps = T024Consts.Get("P_v_eps");
    static readonly double P_rear_k = T024Consts.Get("P_rear_k");
    static readonly double P_diff_k = T024Consts.Get("P_diff_k");
    static readonly double P_kerb_rear = T024Consts.Get("P_kerb_rear");
    static readonly double P_brake_rear = T024Consts.Get("P_brake_rear");
    static readonly double P_kerb_pen = T024Consts.Get("P_kerb_pen");
    static readonly double P_grass_pen = T024Consts.Get("P_grass_pen");
    static readonly double P_brake_wear = T024Consts.Get("P_brake_wear");
    static readonly double P_draft_gain = T024Consts.Get("P_draft_gain");

    // ─── q13Tyre initial state (from snapshot) ───
    static readonly double Q13_tempC_init = T024Consts.Get("Q13_tempC_init");
    static readonly double Q13_totalM = T024Consts.Get("Q13_totalM");
    static readonly double Q13_wearMul = T024Consts.Get("Q13_wearMul");
    static readonly double Q13_perLap_T0 = T024Consts.Get("Q13_perLap_T0");
    static readonly double Q13_lowC = T024Consts.Get("Q13_lowC");
    static readonly double Q13_highC = T024Consts.Get("Q13_highC");
    static readonly double Q13_warmS = T024Consts.Get("Q13_warmS");
    static readonly double Q13_coolS = T024Consts.Get("Q13_coolS");
    // care(c) = clamp(1 - (rt.tyr - 73) * 0.0025, 0.93, 1.07) with rt.tyr = M2.DRIVERS.D2.tyr = 48  (q13_tyres.js:18-24)  -> 1.0625
    static readonly double Q13_careK = Environment.GetEnvironmentVariable("T022_CAREK") != null ? double.Parse(Environment.GetEnvironmentVariable("T022_CAREK"), System.Globalization.CultureInfo.InvariantCulture) : T024Consts.Get("Q13_careK");   // T-024：读真引擎位模式（q13Tyre.careK = clamp(1-(tyr-73)*0.0025, 0.93, 1.07)，tyr=48）；T022_CAREK 只给烧蚀用

    // ─── r9Taper wearGrip9 params ───
    static readonly double R9_plateauW = T024Consts.Get("R9_plateauW");
    static readonly double R9_cliffW = T024Consts.Get("R9_cliffW");

    // ─── r9Taper energy taper ───
    static readonly double R9_v_lo = T024Consts.Get("R9_v_lo");
    static readonly double R9_v_hi = T024Consts.Get("R9_v_hi");

    // ─── Snapshot flags ───
    static readonly double C_r12DraftK = T024Consts.Get("C_r12DraftK");
    static readonly double C_r7HarvK = T024Consts.Get("C_r7HarvK");
    const bool C_q11Physics = true;

    // ─── Energy initial state ───
    static readonly double EN_E_init = T024Consts.Get("EN_E_init");
    static readonly double EN_cap = T024Consts.Get("EN_cap");
    static readonly double EN_dW = T024Consts.Get("EN_dW");
    static readonly double EN_dA = T024Consts.Get("EN_dA");
    const bool EN_lock = false;
    const double EN_lapCap = 1000000000000.0;  // T-012 entry shows 1e12, not 636.585
    const double EN_lapH_init = 0.0;
    static readonly double EN_hK = T024Consts.Get("EN_hK");

    // ════════════════════════════════════════════════════════════════
    // State types
    // ════════════════════════════════════════════════════════════════
    class Q13State
    {
        public double tempC;
        public double thermalK, wearGripK, gripK, driveK;
    }

    class EnState
    {
        public double E, cap, dW, dA;
        public bool lockFlag;
        public double lapCap, lapH, hK;
        public double used, harvested;
    }

    class CarState
    {
        public double x, y, th, delta, v;
        public double @out, kerb, draft, wear;
        public double boost, ers;
        public bool deploy;
        public double beta;
        public int spin;
        public double ur, aLat, aLon, slip, mu, gripUse;
        public double s, lat, ctrlR; public string pedalOut = "coast";   // T-022: s/lat 自算(赛道模块); ctrlR/pedalOut 为 ctrl 回显
        public int spinN, spinEnd;
        public double r11Launch = 1.0;  // T-022: 由 C# 发车状态机自算（q18_r12.js:236-241）；tick 0-5 playerCtl 未调用，值为 1（JS 里 undefined，等价）
        public bool lArmed = true, lJump; public bool lBite; public double lBoostUntil; public bool lPressKSet;   // S.launch 的 armed/jump/bite/boostUntil/pressK!=null
        // T-021: R12/R11 physics inputs, fed per tick from t021_entry.json (values the true engine's carStepG1 reads at tick entry)
        // T-022: 玩家车自己的 R12 状态，全部由 C# 自算（q18_r12.js playerCtl），不再逐 tick 喂入
        public double aero;                          // S.aero (q18_r12.js:233)
        public double r12DfCut, r12DfAdd, r12DragK = 1.0, r11Runoff, r11Harvest = 1.0, r12HarvK;
        public bool hasR12HarvK;                     // c.r12HarvK != null（tick 6 起，playerCtl 首调之后）
        public bool hasR7HarvK;                      // c.r7HarvK != null：玩家是领跑者（环境事实，场上只有它领先）；第一个 tick 入口为 false，之后 true
        public double r7Tow;                         // 环境输入（旁车尾流），不进比对集
        // T-023: 控制器替物理准备好的四个入参（T023R12 自算，不喂入）。JS 写入处 q18_r12.js:105 / 209-210 / 228；读取处 sim.js:312 / 363 / 410。
        public double r12GripK, r11Lock, r12Scrub, r12ShedK = 1.0;
        public T023R12.State r12 = T023R12.NewState();
        public Q13State q13;
        public EnState en;
    }

    // ════════════════════════════════════════════════════════════════
    // Ctrl struct (parsed from t011_ctrls.json)
    // ════════════════════════════════════════════════════════════════
    class Ctrl
    {
        public double r;
        public string pedal;
        public bool hasSA;
        public double sa_cap, sa_rin, sa_rout;
        public bool tc;
        public bool hasErs;
        public bool ersVal;
        public bool hasTv;
        public double tv;
        public bool hasBv;
        public double bv;
        public bool q16;
    }

    // ════════════════════════════════════════════════════════════════
    // Helper math
    // ════════════════════════════════════════════════════════════════
    static double Clamp(double x, double a, double b) { return Math.Max(a, Math.Min(b, x)); }
    static double Hypot(double a, double b) { return LibmHypot.Hypot(a, b); }   // 独立文件 LibmHypot.cs，默认开启

    // q17Tune.groundDownforce — q17_tune.js:18-23, q14_balance.js:38
    // smooth(x) = clamp(x,0,1)² × (3 - 2×clamp(x,0,1))
    static readonly double Q17_groundDf = T024Consts.Get("Q17_groundDf");  // q17Tune.D.groundDf
    static double SmoothStep(double v) { double x = Clamp(v, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }
    static double GroundDownforce(double v)
    {
        double band = SmoothStep((v - 6.0) / 5.0) * (1.0 - 0.5 * SmoothStep((v - 19.0) / 6.0));
        return P_downforce_k + Q17_groundDf * band;
    }

    // ════════════════════════════════════════════════════════════════
    // wearGrip9 (r9Taper active)
    // ════════════════════════════════════════════════════════════════
    static double WearGrip9(double w)
    {
        w = Clamp(w, 0.0, 1.0);
        if (w <= R9_plateauW) return 1.0 - 0.06 * w;
        double a = 1.0 - 0.06 * R9_plateauW;
        if (w <= R9_cliffW) return a - 0.03 * (w - R9_plateauW) / (R9_cliffW - R9_plateauW);
        return (a - 0.03) - 0.36 * Math.Pow((w - R9_cliffW) / (1.0 - R9_cliffW), 1.1);
    }

    // ════════════════════════════════════════════════════════════════
    // q13Tyre publish
    // ════════════════════════════════════════════════════════════════
    static void Q13Publish(CarState c)
    {
        var q = c.q13;
        double t = q.tempC;
        q.thermalK = t < Q13_lowC ? Clamp(1.0 - (Q13_lowC - t) * 0.005, 0.86, 1.0)
                   : t > Q13_highC ? Clamp(1.0 - (t - Q13_highC) * 0.007, 0.78, 1.0)
                   : 1.0;
        q.wearGripK = WearGrip9(c.wear);
        q.gripK = q.thermalK * q.wearGripK;
        q.driveK = c.wear > 0.85 ? 1.0 - 0.24 * (c.wear - 0.85) / 0.15 : 1.0;
    }


    // ════════════════════════════════════════════════════════════════
    // q13Tyre integrate
    // ════════════════════════════════════════════════════════════════
    static void Q13Integrate(CarState c, Ctrl ctrl, double dt, double v, double force, double slip, double sb, bool deploying, double dirty, double lateral)
    {
        var q = c.q13;
        if (!(dt > 0)) return;

        double moving = Clamp(v / 5.0, 0.0, 1.0);
        double load = Clamp(force / Math.Max(1.0, P_grip), 0.0, 1.7);
        double sl = Clamp(slip, 0.0, 1.0) + 0.4 * sb;
        double lat = Clamp(Math.Abs(lateral) / Math.Max(1.0, P_grip), 0.0, 1.4);
        double dep = deploying && ctrl.pedal == "throttle" ? Clamp(Math.Max(0.0, c.aLon) / 4.0, 0.25, 1.0) : 0.0;
        double traffic = Clamp(dirty, 0.0, 1.0) * lat;
        double target = 88.0 + 7.0 * load + 13.0 * sl + 5.0 * dep + 10.0 * traffic + 0.0 + 4.0 * c.wear;
        // No efficient17, no cleanLineCooling (q14Balance.rhythmActive=false), no cleanDuty17
        double equilibrium = 30.0 + (target - 30.0) * moving;
        double tau = equilibrium > q.tempC ? Q13_warmS : Q13_coolS;
        // JS: (-Math.expm1(-dt/tau)) = -(e^(-dt/tau) - 1) = 1 - e^(-dt/tau)
        q.tempC += (equilibrium - q.tempC) * LibmExpm1.OneMinusExpNeg(dt / tau);
        q.tempC = Clamp(q.tempC, 30.0, 145.0);

        // Wear update
        double ds = Math.Max(0.0, v) * dt;
        double heatWear = 1.0 + Math.Max(0.0, q.tempC - Q13_highC) * 0.012;
        double abrasion = 0.72 + (0.28 * load + 0.2 * sl + 0.07 * dep + 0.09 * traffic);
        // pace is always 'std' → paceWear = 1.0; no r9Taper save override for std
        double pw = 1.0;
        double dw = ds / Q13_totalM * Q13_perLap_T0 * abrasion * pw * Q13_careK * Q13_wearMul * heatWear;
        c.wear = Math.Min(1.0, c.wear + dw);

        Q13Publish(c);
    }

    // ════════════════════════════════════════════════════════════════
    // RearBudget
    // ════════════════════════════════════════════════════════════════
    static double RearBudget(double wear)
    {
        double wr = Math.Max(0.0, (wear - SL_wear_from) / (1.0 - SL_wear_from));
        return P_rear_k * (1.0 - SL_wear_rear * wr);
    }

    // ════════════════════════════════════════════════════════════════
    // TractionCap (from sim.js:173-180)
    // ════════════════════════════════════════════════════════════════
    static double TractionCap(double mu, double absD, double rb, double dk, double urCap)
    {
        double R = urCap * mu * rb;
        double a0 = Math.Min(absD, mu);
        if (!(R > a0)) return 0.0;
        double d2 = dk > 1.0001 ? Math.Sqrt(Math.Max(0.0, (R * R - mu * mu) / (dk * dk - 1.0))) : double.PositiveInfinity;
        if (absD >= mu) return d2;
        double dc = Math.Sqrt(mu * mu - absD * absD);
        double d1 = Math.Sqrt(Math.Max(0.0, R * R - absD * absD)) / dk;
        return d1 <= dc ? d1 : (R <= mu ? dc : d2);
    }

    // ════════════════════════════════════════════════════════════════
    // enAcct (from sim.js:477-490)
    // ════════════════════════════════════════════════════════════════
    static void EnAcct(CarState c, EnState en, Ctrl ctrl, bool eDep, bool thr, double aTyre, double v, double dt, double eW)
    {
        if (eDep)
        {
            double d = Math.Min(en.E, eW * dt);
            en.E -= d;
            en.used += d;
        }
        else if (aTyre < 0.0 && v > 0.0)
        {
            double h = 0.0;
            if (ctrl.pedal == "brake")
                h = EN_k_brake * en.hK * (c.r11Harvest != 0 ? c.r11Harvest : 1.0) * (-aTyre) * v * dt;   // sim.js:482 R11: S = 2x harvest
            else if (!thr && v > EN_coast_v)
                h = EN_k_coast * en.hK * (-aTyre) * v * dt;
            // r7HarvK
            if (c.hasR7HarvK) h *= C_r7HarvK;   // T-023: sim.js:484 `c.r7HarvK != null`。q18_r7.js:228 air() 在每 tick 的 _postGrid 里把领跑者的 r7HarvK 置 0.97；传送到起点后的第一个 advance 入口仍是 null（实测 t023_r12trace.r7hEntry: tick0 = -1, tick1.. = 0.97，两个窗口都是）
            if (c.hasR12HarvK) h *= c.r12HarvK;   // sim.js:484 Q18 R12.1
            // lap cap and battery cap
            h = Math.Min(h, Math.Max(0.0, en.lapCap - en.lapH));
            h = Math.Min(h, Math.Max(0.0, en.cap - en.E));
            if (h > 0.0)
            {
                en.E += h;
                en.lapH += h;
                en.harvested += h;
            }
        }
        c.ers = en.E;
    }

    // ════════════════════════════════════════════════════════════════
    // carStepG1 (with q13Tyre, energy, sa, tc, q11Physics, r12DraftK)
    // ════════════════════════════════════════════════════════════════
    static void CarStepG1(CarState c, Ctrl ctrl, double dt)
    {
        double beta0 = c.beta, spin = c.spin;
        double sb = Math.Min(1.0, Math.Abs(beta0) / SL_beta_ref);

        // During spin: ctrl overridden
        double ctrl_r = ctrl.r;
        string pedal = ctrl.pedal;
        if (spin != 0) { ctrl_r = 0; pedal = "coast"; }

        // ─── Steering with ctrl.sa ───
        double dmax = P_delta_max_rad, rate = dmax / P_t_build_s;
        double target, lim;
        if (ctrl.hasSA)
        {
            target = ctrl_r * Math.Min(dmax, ctrl.sa_cap);
            double dd_sa = target - c.delta;
            bool building = Math.Abs(target) > Math.Abs(c.delta) && target * c.delta >= 0;
            lim = (building ? ctrl.sa_rin : ctrl.sa_rout) * dt;
        }
        else
        {
            target = ctrl_r * dmax;
            lim = rate * dt;
        }
        double dd_steer = target - c.delta;
        c.delta = Math.Abs(dd_steer) <= lim ? target : c.delta + (dd_steer > 0 ? lim : -lim);

        double v = c.v;
        double kb = Math.Min(c.kerb, c.@out);
        double n4 = ((c.@out - kb) * P_grass_pen + kb * P_kerb_pen) / 4.0;
        bool thr = pedal == "throttle";
        double draft = c.draft;
        double dirty = draft;

        // ─── tyreGrip via q13Tyre.gripK ───
        double tyreG = c.q13.gripK;

        // ─── q17Tune.groundDownforce (q17_tune.js:18-23, q14_balance.js:38) ───
        // downforce_k = base + groundDf × smooth((v-6)/5) × (1 - 0.5×smooth((v-19)/6))
        // smooth(x) = clamp(x,0,1)² × (3 - 2×clamp(x,0,1))
        double dfK = GroundDownforce(v);

        // ─── mu ───
        double mu = P_grip * (1.0 - (1.0 - S_grass_grip) * n4) * tyreG
                   + dfK * v * v * (1.0 - DIRTY_loss * dirty);
        // sim.js:312 — T-023: Q18 R12 kerb hook (inside wheels on the apex kerb)；T023R12.StepULaneAndHook 自算
        if (c.r12GripK != 0) mu *= c.r12GripK;
        // sim.js:313-314 — Q18 R12 X-mode wing: flat wing sheds downforce / air brake adds it (P.downforce_k = groundDownforce(v))
        if (c.r12DfCut != 0) mu = Math.Max(0.0, mu - dfK * v * v * c.r12DfCut);
        if (c.r12DfAdd != 0) mu += dfK * v * v * c.r12DfAdd;

        // ─── Engine ───
        double A = P_accel_max * P_gear, Wp = P_power;
        // sim.js:316 — R11 launch bite/jump: multiply A and Wp
        if (c.r11Launch != 0 && c.r11Launch != 1.0) { A *= c.r11Launch; Wp *= c.r11Launch; }
        double vRev = P_v_rev;

        // ─── Energy: Wp *= power_k always when en exists ───
        EnState en = c.en;
        double baseW7 = 0, baseA7 = 0;
        bool eDep = false;
        double eW = 0;
        if (en != null)
        {
            Wp *= EN_power_k;
            baseW7 = Wp;
            baseA7 = A;
            eDep = thr && en.dW > 0 && en.E > 1e-9 && !en.lockFlag && v >= EN_v_min;
            eW = en.dW;
            // paid16: since en.dW=0, paid16=1, enW=0, enA=0
            // ctrl.q16 && en.dW > 0 → false since dW=0
            // eDep is false since dW=0
            // taper block: eDep=false, skip
        }

        double tanD = LibmTan.Tan(c.delta + SL_steer_couple * beta0);   // T-023: V8 fdlibm tan 移植（Mono Math.Tan 与 node 在 5740/147467 点上差 1ulp，见 t023_tan.txt）
        double aD = v * v * tanD / P_wheelbase;
        double absD = Math.Abs(aD);

        double rb = RearBudget(c.wear) - P_kerb_rear * Math.Min(1.0, kb / 2.0);
        rb = Math.Max(0.3, rb * (1.0 - SL_slide_drop * sb));
        double dk = P_diff_k;

        // ─── tv / bv from ctrl ───
        bool hasTv = ctrl.hasTv;
        double tv = ctrl.tv;
        bool hasBv = ctrl.hasBv;
        double bv = ctrl.bv;

        // ─── aReq ───
        double aReq;
        if (thr)
        {
            aReq = Math.Min(A, Wp / Math.Max(v, P_v_eps)) * Math.Max(0.0, Math.Min(1.0, (vRev - v) / P_rev_fade));
            if (hasTv && tv < 1.0) aReq = tv * aReq - (1.0 - tv) * (v > 0 ? P_decel_coast : 0.0);
        }
        else if (pedal == "brake")
        {
            aReq = v > 0 ? -(hasBv && bv < 1.0 ? Math.Max(P_decel_coast, P_brake_max * bv) : P_brake_max) : 0.0;
        }
        else
        {
            aReq = v > 0 ? -P_decel_coast : 0.0;
        }

        // ─── ctrl.tc: traction control ───
        if (ctrl.tc)
        {
            if (aReq > 0 && mu > 0)
            {
                double dm = TractionCap(mu, absD, rb, dk, TRACTION_ur_cap);
                if (aReq > dm) aReq = dm;
            }
        }

        // ─── q13Tyre driveK ───
        if (aReq > 0) aReq *= c.q13.driveK;

        // sim.js:363 — T-023: Q18 R11/R12 locked fronts (ploughing)；T023R12.StepOverload 自算
        if (c.r11Lock != 0) mu *= (1.0 - c.r11Lock * 0.45);

        // ─── Friction circle ───
        double aTyre = Math.Max(-mu, Math.Min(mu, aReq));

        // ─── q16 block: would only run if eDep && ctrl.q16, but eDep=false since dW=0 ───
        // (included for correctness — will not execute)
        bool deploying7 = eDep; // no dep (old ers), no ot, no QS
        if (ctrl.q16 && en != null && eDep)
        {
            double baseQ = Math.Min(baseA7, baseW7 / Math.Max(v, P_v_eps)) * Math.Max(0.0, Math.Min(1.0, (P_v_rev - v) / P_rev_fade));
            if (hasTv && tv < 1.0) baseQ = tv * baseQ - (1.0 - tv) * (v > 0 ? P_decel_coast : 0.0);
            if (ctrl.tc && baseQ > 0 && mu > 0) baseQ = Math.Min(baseQ, TractionCap(mu, absD, rb, dk, TRACTION_ur_cap));
            if (baseQ > 0) baseQ *= c.q13.driveK;
            baseQ = Math.Max(-mu, Math.Min(mu, baseQ));
            double usefulDeploy16 = Math.Max(0.0, aTyre - baseQ);
            eW = Math.Min(eW, usefulDeploy16 * Math.Max(v, P_v_eps));
            eDep = eW > 1e-9;
            deploying7 = eDep;
        }

        double latCap = Math.Sqrt(Math.Max(0.0, mu * mu - aTyre * aTyre));
        bool over = absD > latCap;
        double f = over ? latCap / absD : 1.0;
        double slipVal = over ? (absD - latCap) / mu : 0.0;
        double slipC = Math.Min(slipVal, G1_slip_cap);

        double aLat0 = aD * f;
        double drive = Math.Max(0.0, aTyre);
        double brk = pedal == "brake" ? Math.Max(0.0, -aTyre) : 0.0;
        double ur = mu > 0 ? Hypot(aLat0, dk * drive + P_brake_rear * brk) / (mu * rb) : 0.0;
        double latShare = mu > 0 ? Math.Min(1.0, Math.Abs(aLat0) / (SL_lat_share * mu)) : 0.0;
        if (drive > 0) aTyre = drive * Math.Max(SL_drive_floor, 1.0 - SL_drive_loss * sb - SL_ws_loss * Math.Max(0.0, ur - 1.0));
        double aLat = aLat0 * (1.0 - SL_lat_loss * sb);

        // ─── Resist with q11Physics × 1.10 and r12DraftK ───
        double resist = v > 0
            ? (C_q11Physics ? 1.10 : 1.0)
              * ((c.r12DragK != 0 ? c.r12DragK : 1.0) * (P_drag_k * v * v * (1.0 - (c.r7Tow != 0
                    ? Math.Min(0.6, Math.Min(0.6, DRAFT_max_reduction * P_draft_gain * draft) + c.r7Tow)
                    : Math.Min(0.6, DRAFT_max_reduction * P_draft_gain * C_r12DraftK * draft)))) + P_roll)
              + (S_grass_roll * Math.Min(1.0, v / S_grass_ramp_v) + S_grass_lin * v) * n4
              + P_scrub_k * slipC + SL_scrub * sb + (spin != 0 ? SL_spin_decel : 0.0)
              + (c.r11Runoff != 0 && c.@out > 0.5 ? (c.@out - 0.5) / 3.5 * c.r11Runoff : 0.0)
              + c.r12Scrub   // sim.js:410 — T-023: R12 front-tyre overload scrub drag（c.r12Scrub || 0）；T023R12.StepOverload 自算
            : 0.0;

        if (StepTrace != null) StepTrace.Add(string.Join("\t", new[] { "mu", H17(mu), "aReq", H17(aReq), "aTyre", H17(aTyre), "resist", H17(resist), "aD", H17(aD), "absD", H17(absD), "latCap", H17(latCap), "f", H17(f), "slipC", H17(slipC), "ur", H17(ur), "rb", H17(rb), "tanD", H17(tanD), "dfK", H17(dfK), "v", H17(v) }));   // 诊断：T023_STEP=1 时按 tick 记录中间量，不影响计算
        double v1 = Math.Max(0.0, v + (aTyre - resist) * dt);
        c.v = v1;
        c.th = c.th + v1 / P_wheelbase * tanD * f * (1.0 - SL_lat_loss * sb) * dt;
        c.x = c.x + v1 * LibmSinCos.Cos(c.th) * dt;
        c.y = c.y + v1 * LibmSinCos.Sin(c.th) * dt;

        // ─── q13Tyre integrate (uses midpoint velocity) ───
        double vMid = (v + v1) * 0.5;
        Q13Integrate(c, ctrl, dt, vMid, Hypot(aTyre, aLat), slipC, sb, deploying7, dirty, aLat);

        // ─── Beta update ───
        double beta1;
        if (spin != 0)
        {
            beta1 = beta0 + spin * SL_spin_rate * dt;
            if (v1 < SL_spin_end_v || Math.Abs(beta1) > SL_spin_max)
            {
                c.th = c.th + beta1;
                beta1 = 0;
                c.spin = 0;
                c.spinEnd++;
            }
        }
        else
        {
            double dir = absD > 1e-6 ? Math.Sign(aD) : (beta0 != 0 ? Math.Sign(beta0) : 0);
            double bt = dir * SL_gain * Math.Max(0.0, ur - 1.0) * latShare * Math.Min(1.0, v / SL_fade_v);
            bool cs = beta0 != 0 && c.delta * beta0 < 0 && Math.Abs(c.delta) > SL_cs_frac * dmax;
            if (cs) bt = 0;
            bool grow = Math.Abs(bt) > Math.Abs(beta0) && bt * beta0 >= 0;
            double tau = grow ? SL_tau_up : (cs ? SL_tau_cs : SL_tau_down);
            beta1 = beta0 + (bt - beta0) * Math.Min(1.0, dt / tau);
            if (Math.Abs(beta1) > SL_spin_at && v1 > SL_spin_end_v)
            {
                c.spin = Math.Sign(beta1) >= 0 ? 1 : -1;
                c.spinN++;
            }
        }
        c.beta = beta1;
        c.ur = ur;
        // sim.js:449-455 — T-023: axle7 前轴累积（只为 q18_r12.js:51 gripK 的 axK 服务，进 R12 包络线；不直接进 mu）
        if (T023NEG != "axle") T023R12.StepAxle(c.r12, dt, v, spin != 0, pedal == "brake", brk, mu, aLat, v1);   // T023_NEG=axle：前轴累积恒 0（gripK 的 axK 恒 1）

        // ─── Energy accounting ───
        if (en != null) EnAcct(c, en, ctrl, eDep, thr, aTyre, v, dt, eW);

        c.deploy = en != null ? eDep : false;
        c.aLat = aLat;
        c.aLon = dt > 0 ? (v1 - v) / dt : 0.0;
        c.slip = slipVal;
        c.mu = mu;
        c.gripUse = mu > 0 ? Math.Min(G1_grip_use_cap, Hypot(aReq, aD) / mu) : 0.0;
    }

    // ════════════════════════════════════════════════════════════════
    // JSON parser (minimal, same pattern as V3)
    // ════════════════════════════════════════════════════════════════
    static Dictionary<string, object> ParseObj(string json)
    {
        int pos = 0;
        return ParseObject(json, ref pos);
    }
    static Dictionary<string, object> ParseObject(string json, ref int pos)
    {
        var d = new Dictionary<string, object>();
        SkipWS(json, ref pos); Expect(json, ref pos, '{'); SkipWS(json, ref pos);
        bool first = true;
        while (pos < json.Length && json[pos] != '}')
        {
            if (!first) { Expect(json, ref pos, ','); SkipWS(json, ref pos); }
            first = false;
            string key = ParseString(json, ref pos); SkipWS(json, ref pos);
            Expect(json, ref pos, ':'); SkipWS(json, ref pos);
            d[key] = ParseValue(json, ref pos); SkipWS(json, ref pos);
        }
        Expect(json, ref pos, '}');
        return d;
    }

    static object ParseValue(string json, ref int pos)
    {
        SkipWS(json, ref pos);
        char ch = json[pos];
        if (ch == '"') return ParseString(json, ref pos);
        if (ch == '{') return ParseObject(json, ref pos);
        if (ch == '[')
        {
            var arr = new List<object>();
            pos++; SkipWS(json, ref pos);
            while (pos < json.Length && json[pos] != ']')
            {
                if (arr.Count > 0) { Expect(json, ref pos, ','); SkipWS(json, ref pos); }
                arr.Add(ParseValue(json, ref pos));
                SkipWS(json, ref pos);
            }
            Expect(json, ref pos, ']');
            return arr;
        }
        if (ch == 't') { pos += 4; return true; }
        if (ch == 'f') { pos += 5; return false; }
        if (ch == 'n') { pos += 4; return null; }
        int start = pos;
        while (pos < json.Length && "0123456789eE+-.".IndexOf(json[pos]) >= 0) pos++;
        return T022Num.ExactParse(json.Substring(start, pos - start));
    }
    static string ParseString(string json, ref int pos)
    {
        Expect(json, ref pos, '"');
        var sb2 = new StringBuilder();
        while (pos < json.Length && json[pos] != '"')
        {
            if (json[pos] == '\\') { pos++; sb2.Append(json[pos]); pos++; }
            else { sb2.Append(json[pos]); pos++; }
        }
        Expect(json, ref pos, '"');
        return sb2.ToString();
    }
    static void SkipWS(string json, ref int pos) { while (pos < json.Length && char.IsWhiteSpace(json[pos])) pos++; }
    static void Expect(string json, ref int pos, char c) { if (pos >= json.Length || json[pos] != c) throw new Exception($"Expected '{c}' at {pos}"); pos++; }
    static double GetD(Dictionary<string, object> d, string key, double def = 0)
    {
        if (!d.ContainsKey(key)) return def;
        var v = d[key];
        if (v == null) return def;
        return (double)v;
    }
    static double HexD(string h) { return BitConverter.Int64BitsToDouble(Convert.ToInt64(h, 16)); }   // 16 位 hex -> IEEE-754 double（位模式）
    static string GetS(Dictionary<string, object> d, string key)
    {
        if (!d.ContainsKey(key)) return "";
        return (string)d[key];
    }
    static bool GetB(Dictionary<string, object> d, string key, bool def = false)
    {
        if (!d.ContainsKey(key)) return def;
        var v = d[key];
        if (v is bool b) return b;
        return def;
    }

    // ════════════════════════════════════════════════════════════════
    // Parse JSON array file (single-line JSON array → list of dicts)
    // ════════════════════════════════════════════════════════════════
    static List<Dictionary<string, object>> ParseJsonArray(string path)
    {
        string text = File.ReadAllText(path);
        int pos = 0;
        SkipWS(text, ref pos);
        Expect(text, ref pos, '[');
        SkipWS(text, ref pos);
        var list = new List<Dictionary<string, object>>();
        while (pos < text.Length && text[pos] != ']')
        {
            if (list.Count > 0) { Expect(text, ref pos, ','); SkipWS(text, ref pos); }
            list.Add(ParseObject(text, ref pos));
            SkipWS(text, ref pos);
        }
        Expect(text, ref pos, ']');
        return list;
    }

    // ════════════════════════════════════════════════════════════════
    // Parse JSONL file → list of raw lines
    // ════════════════════════════════════════════════════════════════
    static List<string> ReadJSONL(string path)
    {
        var lines = new List<string>();
        foreach (var line in File.ReadAllLines(path))
            if (!string.IsNullOrWhiteSpace(line)) lines.Add(line);
        return lines;
    }

    // ════════════════════════════════════════════════════════════════
    // Parse a Ctrl from a dict
    // ════════════════════════════════════════════════════════════════
    static Ctrl ParseCtrl(Dictionary<string, object> d)
    {
        var c = new Ctrl();
        c.r = GetD(d, "r");
        c.pedal = GetS(d, "pedal");
        c.tc = GetB(d, "tc");
        c.q16 = GetB(d, "q16");

        if (d.ContainsKey("sa") && d["sa"] is Dictionary<string, object> sa)
        {
            c.hasSA = true;
            c.sa_cap = GetD(sa, "cap");
            c.sa_rin = GetD(sa, "rin");
            c.sa_rout = GetD(sa, "rout");
        }

        if (d.ContainsKey("ers"))
        {
            c.hasErs = true;
            var ev = d["ers"];
            c.ersVal = ev is bool b ? b : false;
        }

        if (d.ContainsKey("tv"))
        {
            c.hasTv = true;
            c.tv = GetD(d, "tv");
        }

        if (d.ContainsKey("bv"))
        {
            c.hasBv = true;
            c.bv = GetD(d, "bv");
        }

        return c;
    }

    // ════════════════════════════════════════════════════════════════
    // Field comparison
    // ════════════════════════════════════════════════════════════════
    // ref (t004_state_run1.jsonl) 的 21 列，顺序同文件；tick 列不比。ers 在 ref 里叫 enE。
    static readonly string[] FIELDS = {
        "x", "y", "th", "delta", "v", "s", "lat", "out", "wear", "beta", "slip", "mu",
        "aLat", "aLon", "gripUse", "ur", "deploy", "pedal", "ctrlR", "enE", "spin"
    };

    // 两个 double 之间的 ulp 距离（把位模式映射到单调有序整数再做差；符号不同则越过 0，距离 = 各自到 0 的 ulp 之和；NaN/Inf 返回 long.MaxValue）
    static string H17(double d) { return BitConverter.DoubleToInt64Bits(d).ToString("x16"); }
    static readonly string T023NEG = Environment.GetEnvironmentVariable("T023_NEG") ?? "";   // 窗口 2 负对照（默认空 = 关）
    static List<string> StepTrace;   // T023_STEP=1 诊断：CarStepG1 中间量（只写文件）
    static long OrderedBits(double v) { long b = BitConverter.DoubleToInt64Bits(v); return b < 0 ? long.MinValue - b : b; }
    static long UlpDistance(double a, double b)
    {
        if (double.IsNaN(a) || double.IsNaN(b) || double.IsInfinity(a) || double.IsInfinity(b)) return long.MaxValue;
        long oa = OrderedBits(a), ob = OrderedBits(b);
        decimal d = Math.Abs((decimal)oa - (decimal)ob);
        return d > long.MaxValue ? long.MaxValue : (long)d;
    }

    // 21 列取值。s/lat/out 由 C# 自己的赛道模块算；pedal/ctrlR 是 carStepG1 用的 ctrl 的回显（外部输入）。
    static double GetCarField(CarState c, string fld)
    {
        switch (fld)
        {
            case "x": return c.x;
            case "y": return c.y;
            case "th": return c.th;
            case "delta": return c.delta;
            case "v": return c.v;
            case "s": return c.s;
            case "lat": return c.lat;
            case "out": return c.@out;
            case "wear": return c.wear;
            case "beta": return c.beta;
            case "slip": return c.slip;
            case "mu": return c.mu;
            case "aLat": return c.aLat;
            case "aLon": return c.aLon;
            case "gripUse": return c.gripUse;
            case "ur": return c.ur;
            case "deploy": return c.deploy ? 1.0 : 0.0;
            case "ctrlR": return c.ctrlR;
            case "enE": return c.ers;
            case "spin": return c.spin;
            default: return 0.0;
        }
    }

    // ════════════════════════════════════════════════════════════════
    // Entry point
    // ════════════════════════════════════════════════════════════════
    [MenuItem("Q18/T022 MultiTickProbeV6")]
    public static void Run()
    {
        string qaDir = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "..", "..", "html", "qa"));
        // T-023: 窗口选择。默认 = 窗口 1（T-004: s=norm(15), v=0）；T023_WINDOW=2 = 窗口 2（T-023: s=norm(210), v=22）。
        // 两个窗口只在"输入文件"和"起点参数"上不同（外部输入 / 场景常数），物理代码是同一份。
        // T-024: T023_WINDOW=3 = 窗口 3（s=norm(200), v=30, t024_*）。WIN2 保留为"非窗口 1"（窗口 2 或 3），用于选 t023_ / t024_ 前缀的文件。
        string WINV = Environment.GetEnvironmentVariable("T023_WINDOW") ?? "";
        // T-025: 窗口 4 = s=norm(405) v=25 右弯 T3 (t025_*)；窗口 5 = s=norm(447) v=5 (t025w5_*，上一轮误占 t025_ 的序列，改名保留)。WIN2 仍 = "非窗口 1"。
        // T-025 第 6 条：所有输出文件统一 <TAG>_<种类>_win<N>，TAG = 本轮 T 号；窗口 1 也带 win1，不再有无窗口号的文件（t022_cs_aero.tsv 式覆盖事故的根源）。
        const string TAG = "t025";
        // T-026: 窗口 6 = beside（T-004 场景 s=norm(15) v=0 完整 6 车，t026w6_*）；窗口 7 = 弯内 A+D（s=norm(210) v=22，t026w7_*）。
        bool WIN7 = WINV == "7", WIN6 = WINV == "6", WIN5 = WINV == "5", WIN4 = WINV == "4", WIN3 = WINV == "3", WIN2 = WINV == "2" || WIN3 || WIN4 || WIN5 || WIN6 || WIN7;
        string WP = WIN7 ? "t026w7_" : WIN6 ? "t026w6_" : WIN5 ? "t025w5_" : WIN4 ? "t025_" : WIN3 ? "t024_" : "t023_";   // 窗口 2..7 的输入文件前缀（窗口 6 的起点与窗口 1 相同，但参考文件按窗口 2..7 的规则命名）
        string WT = WIN7 ? "win7" : WIN6 ? "win6" : WIN5 ? "win5" : WIN4 ? "win4" : WIN3 ? "win3" : WIN2 ? "win2" : "win1";   // 输出文件的窗口标记
        string refPath = Path.Combine(qaDir, WIN2 ? WP + "state_run1.jsonl" : "t004_state_run1.jsonl");
        string ctrlPath = Path.Combine(qaDir, "expect", WIN2 ? WP + "ctrls.json" : "t011_ctrls.json");
        string inputPath = Path.Combine(qaDir, WIN2 ? WP + "input.jsonl" : "t004_input.jsonl");
        string envPath = Path.Combine(qaDir, "expect", WIN2 ? WP + "env.json" : "t022_env.json");
        string tailPath = Path.Combine(qaDir, "expect", WIN2 ? WP + "ctrl_tail.json" : "t022_ctrl_tail.json");
        // 起点参数（场景常数，与 JS 导出脚本里的 setup() 一一对应：Object.assign(P, { s: norm(START_S), v: START_V, lat: 0, th: poseAt(s).th, ... })）
        double START_S = WIN7 ? 210.0 : WIN6 ? 15.0 : WIN5 ? 447.0 : WIN4 ? 405.0 : WIN3 ? 200.0 : WIN2 ? 210.0 : 15.0, START_V = WIN7 ? 22.0 : WIN6 ? 0.0 : WIN5 ? 5.0 : WIN4 ? 25.0 : WIN3 ? 30.0 : WIN2 ? 22.0 : 0.0;
        string negTag = Environment.GetEnvironmentVariable("T022_NEG") ?? "";
        string diagTag = Environment.GetEnvironmentVariable("T022_DIAG_LAUNCH") == "1" ? "_diaglaunch" : "";
        string reportPath = Path.Combine(qaDir, TAG + "_v6_" + WT + (negTag != "" ? "_neg" + negTag : "") + diagTag + ".txt");
        string winTag = WIN7 ? "T023_WINDOW=7 (s=norm(210), v=22, in-corner A+D; t026w7_*)" : WIN6 ? "T023_WINDOW=6 (s=norm(15), v=0, 6 cars, beside; t026w6_*)" : WIN5 ? "T023_WINDOW=5 (s=norm(447), v=5; t025w5_*)" : WIN4 ? "T023_WINDOW=4 (s=norm(405), v=25; t025_*)" : WIN3 ? "T023_WINDOW=3 (s=norm(200), v=30; t024_*)" : WIN2 ? "T023_WINDOW=2 (s=norm(210), v=22; t023_*)" : "window 1 (T-004: s=norm(15), v=0)";

        var refLines = ReadJSONL(refPath);
        var ctrlList = ParseJsonArray(ctrlPath);
        var envList = ParseJsonArray(envPath);
        // T-025: q18_r12.js:80-82 的 `ahead`（最近的前车）是环境量，真引擎导出（t025_tow_dump.cjs）；C# 没有对手车模型。has / g(hex) / lat(hex)
        var towList = ParseJsonArray(Path.Combine(qaDir, "expect", "t025_tow_win" + WT.Substring(3) + ".json"));
        // T-026: q18_r12.js:79-83 / :97 beside 用的"别的车"（真引擎在 playerCtl 执行瞬间导出的 s / lat / latV，hex）。C# 自己用 c.s / c.lat 算 g、筛选、选最近的车。
        //        jsId = 真引擎选出的 beside 车 id，**只用于校验 C# 的选择**，不进计算。
        var besideList = ParseJsonArray(Path.Combine(qaDir, "expect", "t026_beside_win" + WT.Substring(3) + ".json"));
        int besideIdMismatch = 0, besideIdChecked = 0;
        var ctrls = new List<Ctrl>();
        for (int i = 0; i < ctrlList.Count; i++) ctrls.Add(ParseCtrl(ctrlList[i]));
        int tickCount = Math.Min(refLines.Count, ctrls.Count);

        // 键事件（t004_input.jsonl: tick/type/code）-> 在 C# 里重建 held（W=1,S=2,A=4,D=8；q18_r11.js BIT）
        var keyEv = new List<Dictionary<string, object>>();
        foreach (var ln in ReadJSONL(inputPath)) keyEv.Add(ParseObj(ln));

        T022Track.Init();
        T023R12.Init();
        string tailPedal = GetS((Dictionary<string, object>)T022Json.Parse(File.ReadAllText(tailPath)), "pedal");
        double[] DIAG_LAUNCH = null;
        if (Environment.GetEnvironmentVariable("T022_DIAG_LAUNCH") == "1")
        {
            var el = ParseJsonArray(Path.Combine(qaDir, "expect", "t012_entry.json"));
            DIAG_LAUNCH = new double[el.Count]; for (int i = 0; i < el.Count; i++) DIAG_LAUNCH[i] = GetD(el[i], "r11Launch", 1.0);
        }
        var sb = new StringBuilder();
        sb.AppendLine("=== T-022 MultiTickProbeV6: aero self-computed, no per-tick feeding ===");
        sb.AppendLine("Numbering: ref tick=N row = output of the (N+1)-th advanceToTick. Every tick below is ref's N.");
        sb.AppendLine("Compare set = ref 21 columns: " + string.Join(" ", FIELDS) + "   TOL=0 (Int64 bit compare)");
        sb.AppendLine("External inputs = ctrl(t011_ctrls.json) + environment(draft, r7Tow: t022_env.json) + key events(t004_input.jsonl). Everything else computed in C#.");
        sb.AppendLine("libm: expm1=" + LibmExpm1.Enabled + " v8hypot=" + LibmHypot.Enabled + " sincos=" + LibmSinCos.Enabled + " exactParse=" + T022Num.Enabled);
        sb.AppendLine("NEG control: " + (Environment.GetEnvironmentVariable("T022_NEG") ?? "(off)"));
        sb.AppendLine("DIAG r11Launch fed from JS record: " + (DIAG_LAUNCH != null) + "   (default config = false; r11Launch is computed by the C# launch state machine)");
        sb.AppendLine("track: TOTAL=" + T022Track.TOTAL.ToString("R") + " N=" + T022Track.N);
        sb.AppendLine("WINDOW: " + winTag + "   ref=" + Path.GetFileName(refPath) + " ctrl=" + Path.GetFileName(ctrlPath) + " input=" + Path.GetFileName(inputPath) + " env=" + Path.GetFileName(envPath));
        sb.AppendLine("T-023: ol / hook / r12GripK / r11Lock / r12Scrub / r12ShedK / axle7.front SELF-COMPUTED by T023R12 (no per-tick feeding); soft wall + kerb count self-computed. pedal / ctrlR columns are ECHOES of ctrl[N+1] (pedal state machine still follows ctrl).");
        sb.AppendLine();

        const double dt = 1.0 / 120.0;
        // q18_r12.js / config.js:821 constants (verbatim)
        string NEG = Environment.GetEnvironmentVariable("T022_NEG") ?? "";   // 负对照(默认空=关): 1=xDfCut*(1+2^-52), 2=aero恒0, 3=xOpenS+1ulp, 4=关 LibmSinCos 的影响由 LIBM_SINCOS=0 另测
        double xDragK = T024Consts.Get("xDragK"), xDfCutBase = T024Consts.Get("xDfCutBase"), xLatOnK = T024Consts.Get("xLatOnK"), xLatOffK = T024Consts.Get("xLatOffK"), xKapMin = T024Consts.Get("xKapMin"), xOpenS = T024Consts.Get("xOpenS"), xCloseS = T024Consts.Get("xCloseS"), xAheadS = T024Consts.Get("xAheadS"), brakeDfK = T024Consts.Get("brakeDfK");
        double xDfCut = NEG == "1" ? xDfCutBase * (1.0 + 2.220446049250313e-16) : xDfCutBase;
        double harvestS = T024Consts.Get("harvestS"), harvestK = T024Consts.Get("harvestK"), runoffDecel = T024Consts.Get("runoffDecel");
        // config.js:800 (verbatim) + scene constants (external facts, written into the acceptance definition)
        double launchWinS = T024Consts.Get("launchWinS"), launchBoostS = T024Consts.Get("launchBoostS"), launchBoostK = T024Consts.Get("launchBoostK"), jumpPenS = T024Consts.Get("jumpPenS");
        const int K0_SETUP_END = 372, K_GO = 360;     // setup() ends at k=372; countdown ends at kGo=360 (JS: r.kGo)
        const int FIRST_PLAYERCTL_TICK = 6;   // external fact: in JS the first playerCtl call happens in the 7th advance (after the countdown)

        // T-023: 起点 = 赛道上 s = norm(START_S) 处的位姿（JS: p = T.poseAt(sn); x = p.x; y = p.y; th = p.th）。窗口 1: poseAt(15) = (15, 0, 0)，与原硬编码逐位相同。
        double sn0 = T022Track.Norm(START_S), px0, py0, pth0; T022Track.PoseAt(sn0, out px0, out py0, out pth0);
        var c = new CarState
        {
            x = px0, y = py0, th = pth0, delta = 0, v = START_V,
            @out = 0, kerb = 0, draft = 0, wear = 0, boost = 0, ers = EN_E_init,
            deploy = false, beta = 0, spin = 0, ur = 0, aLat = 0, aLon = 0, slip = 0, mu = 0, gripUse = 0,
            q13 = new Q13State { tempC = Q13_tempC_init },
            en = new EnState { E = EN_E_init, cap = EN_cap, dW = EN_dW, dA = EN_dA, lockFlag = EN_lock, lapCap = EN_lapCap, lapH = EN_lapH_init, hK = EN_hK, used = 0, harvested = 0 }
        };
        Q13Publish(c);
        c.s = START_S + 0.5; c.lat = 0;   // scenario initial values (JS setup() places the car at norm(START_S); _postGrid s = nearest(bodyCenter) = START_S + 0.5 on a straight)

        var bitDiffCount = new Dictionary<string, int>(); var bitFirst = new Dictionary<string, string>();
        var maxUlp = new Dictionary<string, long>();
        foreach (var f in FIELDS) { bitDiffCount[f] = 0; maxUlp[f] = 0; }
        int firstDivTick = -1; string firstDivLine = "";
        int totalFails = 0;
        int held = 0;
        int evIdx = 0;
        var aeroOut = new List<string>();
        var ctl7 = new List<string>();   // T-025：控制器七量（u du dir steerTier ins insKey hook），每个 tick 一行，只写文件
        var r12Dump = Environment.GetEnvironmentVariable("T023_DUMP") == "1" ? new List<string>() : null;   // 诊断输出（只写文件，不影响计算）
        StepTrace = Environment.GetEnvironmentVariable("T023_STEP") == "1" ? new List<string>() : null;

        for (int tick = 0; tick < tickCount; tick++)
        {
            var refState = ParseObj(refLines[tick]);
            while (evIdx < keyEv.Count && (int)GetD(keyEv[evIdx], "tick") == tick)
            {
                string type = GetS(keyEv[evIdx], "type"), code = GetS(keyEv[evIdx], "code");
                int bit = (code == "KeyW" || code == "ArrowUp") ? 1 : (code == "KeyS" || code == "ArrowDown") ? 2 : (code == "KeyA" || code == "ArrowLeft") ? 4 : (code == "KeyD" || code == "ArrowRight") ? 8 : 0;
                if (type == "keydown") held |= bit; else held &= ~bit;
                evIdx++;
            }
            Ctrl ctrl = ctrls[tick];
            c.draft = GetD(envList[tick], "draft");
            if (DIAG_LAUNCH != null) c.r11Launch = DIAG_LAUNCH[tick];   // 诊断用: T022_DIAG_LAUNCH=1 时按 JS 记录值灌入 r11Launch，仅为量化 r11Launch 未实现的影响
            c.r7Tow = GetD(envList[tick], "r7Tow");
            // ref 的 pedal/ctrlR 列 = advance 结束时玩家车的 c.ctrl（即本 tick 的 playerCtl 输出 = ctrl[N+1]），不是 carStepG1 入口的 ctrl[N]
            { Ctrl outCtrl = tick + 1 < ctrls.Count ? ctrls[tick + 1] : ctrl; c.pedalOut = outCtrl.pedal; c.ctrlR = outCtrl.r;
              if (tick + 1 >= ctrls.Count) c.pedalOut = tailPedal; }   // tick 599: playerCtl(599) 输出不在 t011_ctrls.json 的 600 行里，取自 t022_ctrl_tail.json

            // _substep: carStepG1 (uses the r12*/r11* left by the previous playerCtl)
            CarStepG1(c, ctrl, dt);
            // sim.js:1441 — T-023: R12 soft wall, right after carStepG1 and BEFORE _postGrid / setSurface (q18_r12.js:254-261; moves x / y / th / v only when |lat| > HW + wallM)
            if (T023NEG != "wall" && T023R12.Wall(ref c.x, ref c.y, ref c.th, ref c.v, dt)) c.r12.wallN++;   // T023_NEG=wall：关软墙

            c.hasR7HarvK = true;   // q18_r7.js:228 air() 在 _postGrid 里把领跑者（玩家）的 r7HarvK 置 0.97；下一 tick 的入口起生效
            // _postGrid: s / lat = nearest(bodyCenter)
            {
                double cth = LibmSinCos.Cos(c.th), sth = LibmSinCos.Sin(c.th);
                double bcx = c.x + 0.5 * cth - 0.0 * sth, bcy = c.y + 0.5 * sth + 0.0 * cth;
                double ns, nl; T022Track.Nearest(bcx, bcy, out ns, out nl); c.s = ns; c.lat = nl;
            }
            // setSurface: out = number of wheels not on the road
            {
                int outN = 0; double cth = LibmSinCos.Cos(c.th), sth = LibmSinCos.Sin(c.th);
                double[][] wh = { new[] { 0.0, 0.3 }, new[] { 0.0, -0.3 }, new[] { 1.0, 0.3 }, new[] { 1.0, -0.3 } };
                int kerbN = 0;   // sim.js:504 — T-023: 路外车轮里压在路肩带上的个数（kerbAt）；窗口 1 里恒为 0（实测）
                foreach (var w in wh) { double wx = c.x + w[0] * cth - w[1] * sth, wy = c.y + w[0] * sth + w[1] * cth; if (!T022Track.OnRoad(wx, wy)) { outN++; if (T022Track.KerbAt(wx, wy)) kerbN++; } }
                c.@out = outN; c.kerb = kerbN;
            }

            // _onGrid -> _aiDecide -> playerCtl(N): updates aero etc.; consumed by carStepG1 of tick N+1
            if (tick >= FIRST_PLAYERCTL_TICK)
            {
                bool W = (held & 1) != 0, Sk = (held & 2) != 0;
                Ctrl nxt = tick + 1 < ctrls.Count ? ctrls[tick + 1] : ctrl;   // playerCtl(N)'s output pedal == ctrl[N+1] (593/593 verified)
                string pedalN = nxt.pedal;
                double v = c.v;
                // q18_r12.js:231
                double latK = Math.Abs(c.aLat) / Math.Max(1.0, c.mu > 0 ? c.mu : P_grip);
                double kap = T022Track.KapAt(c.s), kapLA = T022Track.KapAt(c.s + xAheadS * v);
                bool soon = Math.Abs(kapLA) > xKapMin || Math.Abs(kap) > xKapMin;
                // q18_r12.js:232-234
                bool open = W && !Sk && pedalN == "throttle" && !soon && (c.aero > 0.01 ? latK < xLatOffK : latK < xLatOnK);
                c.aero = open ? Math.Min(1.0, c.aero + dt / (NEG == "3" ? xOpenS * (1.0 + 2.220446049250313e-16) : xOpenS)) : Math.Max(0.0, c.aero - dt / xCloseS);
                if (NEG == "2") c.aero = 0.0;
                c.r12DragK = 1.0 - (1.0 - xDragK) * c.aero;
                c.r12DfCut = xDfCut * c.aero;
                c.r12DfAdd = Sk ? brakeDfK : 0.0;                                // q18_r12.js:234 (player path)
                c.r11Harvest = Sk ? harvestS : 1.0;                              // q18_r12.js:228
                c.r11Runoff = runoffDecel * Clamp((v - 3.0) / 6.0, 0.0, 1.0);    // q18_r12.js:240
                // ---- T-023: R12 控制器替物理准备好的系数（边界规则：必须自算）。顺序同 q18_r12.js：hook(:103-105) -> envelope/over/ol(:120-212) -> ShedK(:228)
                //      输入全部是 C# 自己的状态 + 键 + 场景常数；踏板 / 转向仍读 ctrl。
                var bl = (List<object>)besideList[tick]["cars"]; var rivals = new T023R12.Rival[bl.Count];
                for (int bi = 0; bi < bl.Count; bi++) { var bo = (Dictionary<string, object>)bl[bi]; rivals[bi] = new T023R12.Rival { s = HexD(GetS(bo, "s")), lat = HexD(GetS(bo, "lat")), latV = HexD(GetS(bo, "latV")) }; }
                T023R12.StepULaneAndHook(c.r12, c.s, v, dt, (held & 4) != 0, (held & 8) != 0, K0_SETUP_END + tick + 1,
                    GetD(towList[tick], "has") != 0, HexD(GetS(towList[tick], "g")), HexD(GetS(towList[tick], "lat")), c.lat, rivals);   // rk = r.k 在 playerCtl(N) 时 = k0 + N + 1
                { string jsId = GetS(besideList[tick], "jsId"); string csId = T023R12.LastBesideIdx >= 0 ? GetS((Dictionary<string, object>)bl[T023R12.LastBesideIdx], "id") : "";
                  besideIdChecked++; if (jsId != csId) { besideIdMismatch++; if (besideIdMismatch <= 3) Debug.LogWarning("beside id mismatch @tick " + tick + ": js='" + jsId + "' cs='" + csId + "'"); } }
                T023R12.StepOverload(c.r12, c.s, v, c.mu, c.q13.gripK, dt, W, Sk, false);
                T023R12.StepShed(c.r12, Sk);
                c.r12GripK = c.r12.r12GripK; c.r11Lock = c.r12.r11Lock; c.r12Scrub = c.r12.r12Scrub; c.r12ShedK = c.r12.r12ShedK;
                // T-023 负对照（默认全关；T023_NEG=<name>）：每次只关掉一个新接入的量，证明窗口 2 的比对确实检验到它
                if (T023NEG == "scrub") c.r12Scrub = 0.0;
                else if (T023NEG == "lock") c.r11Lock = 0.0;
                else if (T023NEG == "scrub1ulp") c.r12Scrub = BitConverter.Int64BitsToDouble(BitConverter.DoubleToInt64Bits(c.r12Scrub) + (c.r12Scrub != 0 ? 1 : 0));
                else if (T023NEG == "lock1ulp") c.r11Lock = BitConverter.Int64BitsToDouble(BitConverter.DoubleToInt64Bits(c.r11Lock) + (c.r11Lock != 0 ? 1 : 0));
                ctl7.Add(tick + "	" + H17(c.r12.u) + "	" + H17(c.r12.du) + "	" + c.r12.dir + "	" + H17(c.r12.steerTier) + "	" + H17(c.r12.ins) + "	" + c.r12.insKey + "	" + H17(c.r12.hook));
                if (r12Dump != null) r12Dump.Add(tick + "\t" + H17(c.r12.u) + "\t" + H17(c.r12.hook) + "\t" + H17(c.r12.gk) + "\t" + H17(c.r12.vAhead) + "\t" + (c.r12.guard ? 1 : 0) + "\t" + H17(c.r12.ol) + "\t" + H17(c.r12.olT) + "\t" + H17(c.r11Lock) + "\t" + H17(c.r12Scrub) + "\t" + H17(c.r12GripK) + "\t" + H17(c.r12ShedK) + "\t" + H17(c.r12.axFront) + "\t" + c.r12.wallN + "\t" + c.@out + "\t" + c.kerb + "\t" + H17(c.q13.tempC) + "\t" + H17(c.q13.gripK) + "\t" + H17(c.en.E) + "\t" + H17(c.en.lapH) + "\t" + H17(c.wear) + "\t" + H17(c.v) + "\t" + H17(c.aLon));
                c.r12HarvK = harvestK; c.hasR12HarvK = true;                     // q18_r12.js:77
                // ---- launch (q18_r12.js:236-241, verbatim logic). r.k / r.t at the time of playerCtl(N): k = k0 + N + 1, t = k*h (bit-exact, verified 600/600)
                {
                    int rk = K0_SETUP_END + tick + 1; double rt = rk * dt;      // dt == h
                    if (c.lArmed)   // L.armed && r.phase==='RUNNING' (phase is RUNNING for the whole window)
                    {
                        c.lArmed = false; double ldt = (rk - K_GO) * dt;
                        if (c.lPressKSet) { /* pressK != null: not reachable in this scene (W goes down after RUNNING) */ }
                        else if (W && ldt <= launchWinS) { c.lBoostUntil = rt + launchBoostS; }
                    }
                    if (!c.lArmed && !c.lPressKSet && W && !c.lBite && rt - (K_GO * dt) <= launchWinS) { c.lBite = true; c.lBoostUntil = rt + launchBoostS; }
                    c.r11Launch = rt < c.lBoostUntil ? launchBoostK : (c.lJump && rt < K_GO * dt + jumpPenS + 0.6 ? 0.72 : 1.0);
                }
                aeroOut.Add(tick + "\t" + latK.ToString("R") + "\t" + (soon ? 1 : 0) + "\t" + (open ? 1 : 0) + "\t" + c.aero.ToString("R") + "\t" + c.r12DragK.ToString("R") + "\t" + c.r12DfCut.ToString("R") + "\t" + c.r12DfAdd.ToString("R"));
            }

            // compare 21 columns (TOL=0)
            foreach (var fld in FIELDS)
            {
                if (fld == "pedal") continue;
                double expected = GetD(refState, fld);
                double actual = GetCarField(c, fld);
                long ba = BitConverter.DoubleToInt64Bits(actual), be = BitConverter.DoubleToInt64Bits(expected);
                if (ba != be)
                {
                    totalFails++; bitDiffCount[fld]++;
                    long ulp = UlpDistance(actual, expected); if (ulp > maxUlp[fld]) maxUlp[fld] = ulp;
                    string line = "tick " + tick + " field " + fld + ": C#=" + actual.ToString("R") + " [" + ba.ToString("x16") + "]  ref=" + expected.ToString("R") + " [" + be.ToString("x16") + "]  diff=" + (actual - expected).ToString("E3") + "  ulp=" + ulp;
                    if (!bitFirst.ContainsKey(fld)) bitFirst[fld] = line;
                    if (firstDivTick < 0) { firstDivTick = tick; firstDivLine = line; }
                }
            }
            {
                string rp = GetS(refState, "pedal");
                if (rp != c.pedalOut)
                {
                    totalFails++; bitDiffCount["pedal"]++;
                    if (!bitFirst.ContainsKey("pedal")) bitFirst["pedal"] = "tick " + tick + " pedal: C#=" + c.pedalOut + " ref=" + rp;
                    if (firstDivTick < 0) { firstDivTick = tick; firstDivLine = bitFirst["pedal"]; }
                }
            }
        }

        sb.AppendLine("--- FIRST DIVERGENCE (ref tick N = (N+1)-th advanceToTick) ---");
        sb.AppendLine(firstDivTick < 0 ? tickCount + " ticks x " + FIELDS.Length + " columns: NO divergence (bit-exact)" : firstDivLine);
        sb.AppendLine();
        sb.AppendLine("TOTAL: " + tickCount + " ticks x " + FIELDS.Length + " columns, fails=" + totalFails);
        sb.AppendLine("--- BIT-EXACT per column (ref tick N numbering): ticks differing / first ---");
        foreach (var f in FIELDS) sb.AppendLine(f.PadLeft(8) + ": " + bitDiffCount[f].ToString().PadLeft(4) + " / " + tickCount + "  maxUlp=" + maxUlp[f] + "  " + (bitFirst.ContainsKey(f) ? bitFirst[f] : ""));
        sb.AppendLine();
        for (int hb = 0; hb < T023R12.HookBr.Length; hb++) sb.AppendLine("hook-branch[" + hb.ToString("00") + "] " + T023R12.HookBrNames[hb] + ": " + T023R12.HookBr[hb] + " tick");
        sb.AppendLine("tow branch (q18_r12.js:96) executed: " + T023R12.TowBranchTicks + " tick   (ahead = environment input, t025_tow_win" + WT.Substring(3) + ".json)");
        sb.AppendLine("beside branch (q18_r12.js:97) executed: " + T023R12.BesideTicks + " tick   (sd=+1 player left of rival: " + T023R12.BesideSdPos + ", sd=-1: " + T023R12.BesideSdNeg + ", rival latV clamped at +-4: " + T023R12.BesideClipTicks + "; rivals = environment input, t026_beside_win" + WT.Substring(3) + ".json)");
        sb.AppendLine("beside car chosen by C# vs real engine id: checked " + besideIdChecked + " tick, mismatch " + besideIdMismatch);
        sb.AppendLine("libm fallback counters: expm1=" + LibmExpm1.FallbackCount + " sincos=" + LibmSinCos.FallbackCount + " exactParse=" + T022Num.FallbackCount);
        string report = sb.ToString();
        Debug.Log(report);
        File.WriteAllText(reportPath, report);
        if (StepTrace != null) File.WriteAllLines(Path.Combine(qaDir, TAG + "_cs_step_" + WT + ".tsv"), StepTrace.ToArray());
        if (r12Dump != null) File.WriteAllText(Path.Combine(qaDir, TAG + "_cs_r12dump_" + WT + ".tsv"), "tick\tu\thook\tgk\tvAhead\tguard\tol\tolT\tr11Lock\tr12Scrub\tr12GripK\tr12ShedK\taxFront\twallN\tout\tkerb\ttempC\tq13gripK\tenE\tlapH\twear\tv\taLon" + Environment.NewLine + string.Join(Environment.NewLine, r12Dump) + Environment.NewLine);
        File.WriteAllText(Path.Combine(qaDir, "expect", TAG + "_cs_aero_" + WT + ".tsv"), "tick\tlatK\tsoon\topen\taero\tdragK\tdfCut\tdfAdd" + Environment.NewLine + string.Join(Environment.NewLine, aeroOut) + Environment.NewLine);
        File.WriteAllText(Path.Combine(qaDir, "expect", TAG + "_cs_ctl7_" + WT + ".tsv"), "tick	u	du	dir	steerTier	ins	insKey	hook" + Environment.NewLine + string.Join(Environment.NewLine, ctl7) + Environment.NewLine);
        EditorApplication.Exit(0);
    }
}
