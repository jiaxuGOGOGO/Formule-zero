/*  T-011 · MultiTickProbeV5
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
 *  Usage: Unity -batchmode -executeMethod MultiTickProbeV5.Run -logFile -
 */
using UnityEngine;
using UnityEditor;
using System;
using System.IO;
using System.Text;
using System.Collections.Generic;

public static class MultiTickProbeV5
{
    // ─── SLIDE constants ───
    const double SL_gain = 1.2, SL_tau_up = 0.12, SL_tau_down = 0.35, SL_tau_cs = 0.14;
    const double SL_beta_ref = 0.5, SL_slide_drop = 0.08;
    const double SL_wear_rear = 0.15, SL_wear_from = 0.4;
    const double SL_lat_loss = 0.15, SL_drive_loss = 0.15, SL_ws_loss = 0.3, SL_drive_floor = 0.5;
    const double SL_scrub = 0.8, SL_k_wear = 1.5e-3;
    const double SL_steer_couple = 0.5, SL_cs_frac = 0.25, SL_lat_share = 0.5;
    const double SL_spin_at = 0.62, SL_spin_rate = 3.2, SL_spin_decel = 9.0;
    const double SL_spin_end_v = 1.5, SL_spin_max = 2.6, SL_fade_v = 3.0;

    // ─── SURFACE ───
    const double S_grass_grip = 0.55, S_grass_roll = 3.0, S_grass_lin = 0.6, S_grass_ramp_v = 1.5;

    // ─── WEAR ───
    const double W_k_force = 8.2e-4, W_k_slip = 1.2e-2;

    // ─── TYRE (old fallback — not used when q13Tyre active) ───
    const double T_lin = 0.06, T_cliff_at = 0.6, T_cliff = 0.3, T_cliff_pow = 1.6;

    // ─── G1 ───
    const double G1_slip_cap = 1.0, G1_grip_use_cap = 1.5;

    // ─── DIRTY / DAMAGE / DRAFT ───
    const double DIRTY_loss = 0.4, DIRTY_wear = 0.35;
    const double DAMAGE_aero_loss = 0.6;
    const double DRAFT_max_reduction = 0.30;

    // ─── TRACTION ───
    const double TRACTION_ur_cap = 1.03;

    // ─── ENERGY ───
    const double EN_power_k = 0.85, EN_v_min = 3.0, EN_k_brake = 0.95, EN_k_coast = 0.22, EN_coast_v = 4.0;

    // ─── Car params (T-004 P.P) ───
    const double P_wheelbase = 1.0;
    static readonly double P_delta_max_rad = Math.Atan(0.5); // ≈ 0.4636476…
    const double P_t_build_s = 0.15;
    const double P_grip = 10.0;
    const double P_wear_rate = 1.15;
    const double P_downforce_k = 0.030675;
    const double P_drag_k = 0.003672;
    const double P_accel_max = 7.08;
    const double P_power = 149.205;
    const double P_gear = 1.0;
    const double P_v_rev = 36.0;
    const double P_rev_fade = 1.5;
    const double P_brake_max = 7.0;
    const double P_decel_coast = 0.8;
    const double P_roll = 0.3;
    const double P_scrub_k = 1.5;
    const double P_v_eps = 1.0;
    const double P_rear_k = 1.02;
    const double P_diff_k = 1.3;
    const double P_kerb_rear = 0.18;
    const double P_brake_rear = 0.35;
    const double P_kerb_pen = 0.5;
    const double P_grass_pen = 1.0;
    const double P_brake_wear = 1.0;
    const double P_draft_gain = 1.0;

    // ─── q13Tyre initial state (from snapshot) ───
    const double Q13_tempC_init = 61.64641245740552;
    const double Q13_totalM = 762.3429575151174;
    const double Q13_wearMul = 1.05;
    const double Q13_perLap_T0 = 0.164;
    const double Q13_lowC = 75.0;
    const double Q13_highC = 105.0;
    const double Q13_warmS = 3.8;
    const double Q13_coolS = 9.0;
    const double Q13_careK = 1.0625;

    // ─── r9Taper wearGrip9 params ───
    const double R9_plateauW = 0.72;
    const double R9_cliffW = 0.75;

    // ─── r9Taper energy taper ───
    const double R9_v_lo = 29.5;
    const double R9_v_hi = 33.0;

    // ─── Snapshot flags ───
    const double C_r12DraftK = 1.4;
    const double C_r7HarvK = 0.97;
    const bool C_q11Physics = true;

    // ─── Energy initial state ───
    const double EN_E_init = 277.5;
    const double EN_cap = 555.0;
    const double EN_dW = 0.0;
    const double EN_dA = 0.0;
    const bool EN_lock = false;
    const double EN_lapCap = 1000000000000.0;  // T-012 entry shows 1e12, not 636.585
    const double EN_lapH_init = 0.0;
    const double EN_hK = 1.0;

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
        public int spinN, spinEnd;
        public double r11Launch;  // Q18 R11 launch bite/jump multiplier
        // T-021: R12/R11 physics inputs, fed per tick from t021_entry.json (values the true engine's carStepG1 reads at tick entry)
        public double r12DfCut, r12DfAdd, r12DragK = 1.0, r11Runoff, r11Harvest = 1.0, r7Tow, r12HarvK;
        public bool hasR12DragK, hasR11Harvest, hasR7Tow, hasR12HarvK;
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
    static readonly bool USE_V8HYPOT = Environment.GetEnvironmentVariable("T021_HYPOT") == "1";
    // V8 Math.hypot(a,b): scale by max |x|, Kahan-compensated sum of (x/max)^2, sqrt(sum)*max (verified bit-exact vs node 200000/200000)
    static double V8Hypot(double a, double b)
    {
        double x0 = Math.Abs(a), x1 = Math.Abs(b), max = Math.Max(x0, x1);
        if (max == 0.0) return 0.0;
        double sum = 0.0, comp = 0.0, n, sv, pv;
        n = x0 / max; sv = n * n - comp; pv = sum + sv; comp = (pv - sum) - sv; sum = pv;
        n = x1 / max; sv = n * n - comp; pv = sum + sv; comp = (pv - sum) - sv; sum = pv;
        return Math.Sqrt(sum) * max;
    }
    static double Hypot(double a, double b) { return USE_V8HYPOT ? V8Hypot(a, b) : Math.Sqrt(a * a + b * b); }

    // q17Tune.groundDownforce — q17_tune.js:18-23, q14_balance.js:38
    // smooth(x) = clamp(x,0,1)² × (3 - 2×clamp(x,0,1))
    const double Q17_groundDf = 0.007;  // q17Tune.D.groundDf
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

    static readonly bool USE_EXPM1 = Environment.GetEnvironmentVariable("T021_EXPM1") == "1";
    static double Expm1(double x)
    {
        // fdlibm s_expm1.c, |x| < 0.5*ln2 branch (k = 0). Our args are -dt/tau (|x| ~ 1e-3), so only this branch runs.
        if (!(Math.Abs(x) < 0.34657359027997264)) return Math.Exp(x) - 1.0;
        if (Math.Abs(x) < 5.551115123125783e-17) return x;   // 2^-54
        const double Q1 = -3.33333333333331316428e-02, Q2 = 1.58730158725481460165e-03, Q3 = -7.93650757867487942473e-05,
                     Q4 = 4.00821782732936239552e-06, Q5 = -2.01099218183624371326e-07;
        double hfx = 0.5 * x, hxs = x * hfx;
        double r1 = 1.0 + hxs * (Q1 + hxs * (Q2 + hxs * (Q3 + hxs * (Q4 + hxs * Q5))));
        double t = 3.0 - r1 * hfx;
        double e = hxs * ((r1 - t) / (6.0 - x * t));
        return x - (x * e - hxs);
    }
    static readonly List<string> integLog = new List<string>();
    static readonly List<string> parseAudit = new List<string>();

    // ════════════════════════════════════════════════════════════════
    // q13Tyre integrate
    // ════════════════════════════════════════════════════════════════
    static void Q13Integrate(CarState c, Ctrl ctrl, double dt, double v, double force, double slip, double sb, bool deploying, double dirty, double lateral)
    {
        var q = c.q13;
        if (!(dt > 0)) return;
        integLog.Add("{\"dt\":" + dt.ToString("R") + ",\"v\":" + v.ToString("R") + ",\"force\":" + force.ToString("R") + ",\"slip\":" + slip.ToString("R") + ",\"sb\":" + sb.ToString("R") + ",\"deploying\":" + (deploying ? "true" : "false") + ",\"dirty\":" + dirty.ToString("R") + ",\"lateral\":" + lateral.ToString("R") + ",\"wear\":" + c.wear.ToString("R") + ",\"tempC\":" + q.tempC.ToString("R") + ",\"aLon\":" + c.aLon.ToString("R") + ",\"pedal\":\"" + ctrl.pedal + "\"}");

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
        q.tempC += (equilibrium - q.tempC) * (USE_EXPM1 ? -Expm1(-dt / tau) : (1.0 - Math.Exp(-dt / tau)));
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
            h *= C_r7HarvK;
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

        double tanD = Math.Tan(c.delta + SL_steer_couple * beta0);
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
            : 0.0;

        double v1 = Math.Max(0.0, v + (aTyre - resist) * dt);
        c.v = v1;
        c.th = c.th + v1 / P_wheelbase * tanD * f * (1.0 - SL_lat_loss * sb) * dt;
        c.x = c.x + v1 * Math.Cos(c.th) * dt;
        c.y = c.y + v1 * Math.Sin(c.th) * dt;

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

    // Exact decimal -> IEEE double (round-to-nearest-even) via BigInteger. Mono's double.Parse is off by 1 ulp for some shortest-roundtrip strings
    // (e.g. "6.892867533757705" -> ...991c, correct is ...991b), which made the *reference* values wrong, not the C# physics.
    static int BitLen(System.Numerics.BigInteger x) { int n = 0; while (!x.IsZero) { x >>= 1; n++; } return n; }
    static double ScaleP2(double m, int e) { while (e > 0) { int k = Math.Min(e, 500); m *= Math.Pow(2.0, k); e -= k; } while (e < 0) { int k = Math.Min(-e, 500); m /= Math.Pow(2.0, k); e += k; } return m; }
    static double ExactParse(string txt)
    {
        int ei = txt.IndexOfAny(new[] { 'e', 'E' });
        int exp10 = 0; string mant = txt;
        if (ei >= 0) { exp10 = int.Parse(txt.Substring(ei + 1), System.Globalization.CultureInfo.InvariantCulture); mant = txt.Substring(0, ei); }
        bool neg = mant.StartsWith("-"); if (neg || mant.StartsWith("+")) mant = mant.Substring(1);
        int dot = mant.IndexOf('.');
        if (dot >= 0) { exp10 -= mant.Length - dot - 1; mant = mant.Remove(dot, 1); }
        var N = System.Numerics.BigInteger.Parse(mant, System.Globalization.CultureInfo.InvariantCulture);
        if (N.IsZero) return neg ? -0.0 : 0.0;
        System.Numerics.BigInteger num = N, den = System.Numerics.BigInteger.One;
        if (exp10 >= 0) num *= System.Numerics.BigInteger.Pow(10, exp10); else den = System.Numerics.BigInteger.Pow(10, -exp10);
        // find e such that 2^52 <= num/den * 2^-e < 2^53
        int e = BitLen(num) - BitLen(den) - 53;
        System.Numerics.BigInteger q, r;
        for (int iter = 0; iter < 4; iter++)
        {
            System.Numerics.BigInteger n2 = e >= 0 ? num : (num << -e), d2 = e >= 0 ? (den << e) : den;
            q = System.Numerics.BigInteger.DivRem(n2, d2, out r);
            if (q >= (System.Numerics.BigInteger.One << 53)) { e++; continue; }
            if (q < (System.Numerics.BigInteger.One << 52)) { e--; continue; }
            // subnormals not needed here (|x| >= 2^-1022 for all reference values)
            var twice = r * 2; int cmp = twice.CompareTo(d2);
            if (cmp > 0 || (cmp == 0 && !q.IsEven)) q += 1;
            if (q == (System.Numerics.BigInteger.One << 53)) { q >>= 1; e++; }
            double m = (double)q;   // q < 2^53: exact
            double val = ScaleP2(m, e);
            return neg ? -val : val;
        }
        return double.Parse(txt, System.Globalization.CultureInfo.InvariantCulture);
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
        string numTxt = json.Substring(start, pos - start);
        double dv = ExactParse(numTxt);
        if (Environment.GetEnvironmentVariable("T021_PARSE_AUDIT") == "1")
        {
            // audit: does Mono's double.Parse round-trip its own "R" text back to the same bits? (exact-decimal check via decimal-free path)
            double dv2 = double.Parse(dv.ToString("R", System.Globalization.CultureInfo.InvariantCulture), System.Globalization.CultureInfo.InvariantCulture);
            if (BitConverter.DoubleToInt64Bits(dv) != BitConverter.DoubleToInt64Bits(dv2)) parseAudit.Add("roundtrip-mismatch " + numTxt);
        }
        if (numTxt == "6.892867533757705") parseAudit.Add("probe '6.892867533757705' -> bits " + BitConverter.DoubleToInt64Bits(dv).ToString("x16"));
        return dv;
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
    static readonly string[] FIELDS = {
        "x", "y", "th", "delta", "v", "out", "kerb", "draft", "wear",
        "boost", "ers", "deploy", "beta", "spin", "ur", "aLat", "aLon",
        "slip", "mu", "gripUse"
    };

    static double GetCarField(CarState c, string fld)
    {
        switch (fld)
        {
            case "x": return c.x;
            case "y": return c.y;
            case "th": return c.th;
            case "delta": return c.delta;
            case "v": return c.v;
            case "out": return c.@out;
            case "kerb": return c.kerb;
            case "draft": return c.draft;
            case "wear": return c.wear;
            case "boost": return c.boost;
            case "ers": return c.ers;
            case "deploy": return c.deploy ? 1.0 : 0.0;
            case "beta": return c.beta;
            case "spin": return c.spin;
            case "ur": return c.ur;
            case "aLat": return c.aLat;
            case "aLon": return c.aLon;
            case "slip": return c.slip;
            case "mu": return c.mu;
            case "gripUse": return c.gripUse;
            default: return 0.0;
        }
    }

    // ════════════════════════════════════════════════════════════════
    // Entry point
    // ════════════════════════════════════════════════════════════════
    [MenuItem("Q18/T021 MultiTickProbeV5")]
    public static void Run()
    {
        string qaDir = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "..", "..", "html", "qa"));
        string refPath = Path.Combine(qaDir, "t004_state_run1.jsonl");
        string ctrlPath = Path.Combine(qaDir, "expect", "t011_ctrls.json");
        string entryPath = Path.Combine(qaDir, "expect", "t012_entry.json");
        string sfx = (Environment.GetEnvironmentVariable("T021_FEED_DRAFT") == "1" ? "_draft" : "") + (USE_EXPM1 ? "_expm1" : "") + (USE_V8HYPOT ? "_hypot" : "");
        string reportPath = Path.Combine(qaDir, "t021_v5" + sfx + ".txt");
        string integPath = Path.Combine(qaDir, "expect", "t021_cs_integrate" + sfx + ".json");

        var refLines = ReadJSONL(refPath);
        Debug.Log($"[V4] loaded {refLines.Count} reference ticks from {refPath}");

        var ctrlList = ParseJsonArray(ctrlPath);
        Debug.Log($"[V4] loaded {ctrlList.Count} ctrls from {ctrlPath}");

        // Load t012_entry.json for per-tick r11Launch values
        var entryList = ParseJsonArray(entryPath);
        var r12List = ParseJsonArray(Path.Combine(qaDir, "expect", "t021_entry.json"));
        Debug.Log($"[V5] loaded {r12List.Count} t021 R12 entries");
        var extraList = ParseJsonArray(Path.Combine(qaDir, "expect", "t021_extra_out.json"));
        Debug.Log($"[V4] loaded {entryList.Count} entries from {entryPath}");

        var ctrls = new List<Ctrl>();
        for (int i = 0; i < ctrlList.Count; i++)
            ctrls.Add(ParseCtrl(ctrlList[i]));

        int tickCount = Math.Min(refLines.Count, ctrls.Count);

        var sb = new StringBuilder();
        sb.AppendLine("=== T-011 MultiTickProbeV5 (true engine ref, full subsystems) ===");
        sb.AppendLine("C# carStepG1 + q13Tyre + energy(power_k) + sa + tc + q11Physics + r12DraftK vs T-004 true engine");
        sb.AppendLine($"True P.P: grip={P_grip} power={P_power} accel_max={P_accel_max} v_rev={P_v_rev} downforce_k={P_downforce_k} drag_k={P_drag_k} wear_rate={P_wear_rate}");
        sb.AppendLine($"q13Tyre: tempC_init={Q13_tempC_init} totalM={Q13_totalM} wearMul={Q13_wearMul} perLap_T0={Q13_perLap_T0} careK={Q13_careK}");
        sb.AppendLine($"Energy: power_k={EN_power_k} E_init={EN_E_init} cap={EN_cap} dW={EN_dW} hK={EN_hK} lapCap={EN_lapCap}");
        sb.AppendLine("T021_FEED_DRAFT=" + (Environment.GetEnvironmentVariable("T021_FEED_DRAFT") ?? "(unset)"));
        sb.AppendLine($"Flags: q11Physics={C_q11Physics} r12DraftK={C_r12DraftK} r7HarvK={C_r7HarvK} r9Taper(plateauW={R9_plateauW},cliffW={R9_cliffW})");
        sb.AppendLine();

        const double dt = 1.0 / 120.0;

        // ─── Initial state ───
        var c = new CarState
        {
            x = 15, y = 0, th = 0, delta = 0, v = 0,
            @out = 0, kerb = 0, draft = 0, wear = 0,
            boost = 0, ers = EN_E_init,
            deploy = false, beta = 0, spin = 0,
            ur = 0, aLat = 0, aLon = 0, slip = 0, mu = 0, gripUse = 0,
            q13 = new Q13State { tempC = Q13_tempC_init },
            en = new EnState
            {
                E = EN_E_init, cap = EN_cap, dW = EN_dW, dA = EN_dA,
                lockFlag = EN_lock, lapCap = EN_lapCap, lapH = EN_lapH_init, hK = EN_hK,
                used = 0, harvested = 0
            }
        };

        // Publish initial q13 state
        Q13Publish(c);

        // ─── Tracking ───
        var maxDiff = new Dictionary<string, double>();
        var maxIdx = new Dictionary<string, int>();
        foreach (var fld in FIELDS) { maxDiff[fld] = 0; maxIdx[fld] = -1; }

        var bitDiffCount = new Dictionary<string, int>(); var bitFirst = new Dictionary<string, string>();
        int firstDivTick = -1;
        string firstDivField = "";
        double firstDivExp = 0, firstDivAct = 0, firstDivDiff = 0;
        int totalFails = 0;
        bool FEED_DRAFT = Environment.GetEnvironmentVariable("T021_FEED_DRAFT") == "1";
        const double TOL = 0.0;   // T-021: bit-exact (diff > 0 counts)

        bool muAllClean = true;

        // Segmented maxDiff: 6 segments of 100 ticks each
        const int SEG_SIZE = 100;
        const int NUM_SEGS = 6;
        var segMaxDiff = new double[NUM_SEGS, FIELDS.Length];
        var segMaxAbs = new double[NUM_SEGS]; // max across all fields per segment

        // First 10 ticks table
        var table = new List<string>();

        for (int tick = 0; tick < tickCount; tick++)
        {
            var refState = ParseObj(refLines[tick]);
            Ctrl ctrl = ctrls[tick];

            // Read r11Launch from entry snapshot for this tick
            if (tick < entryList.Count)
                c.r11Launch = GetD(entryList[tick], "r11Launch");
            // T-021: R12/R11 inputs that the true engine's carStepG1 reads at this tick's entry (t021_entry.json, recorded by harmless wrapper)
            if (tick < r12List.Count)
            {
                var e21 = r12List[tick];
                c.r12DfCut = GetD(e21, "r12DfCut");
                c.r12DfAdd = GetD(e21, "r12DfAdd");
                c.r12DragK = e21.ContainsKey("r12DragK") ? GetD(e21, "r12DragK") : 1.0;
                c.r11Runoff = GetD(e21, "r11Runoff");
                c.r11Harvest = e21.ContainsKey("r11Harvest") ? GetD(e21, "r11Harvest") : 1.0;
                c.r7Tow = GetD(e21, "r7Tow");
                c.hasR12HarvK = e21.ContainsKey("r12HarvK");
                c.r12HarvK = GetD(e21, "r12HarvK");
            }

            // T-013 diagnostic: dump tick 8 entry values before carStepG1
            if (tick == 8)
            {
                var q = c.q13;
                double thermalK_diag = q.tempC < 75 ? Math.Max(0.86, Math.Min(1.0, 1.0 - (75.0 - q.tempC) * 0.005))
                    : q.tempC > 105 ? Math.Max(0.78, Math.Min(1.0, 1.0 - (q.tempC - 105.0) * 0.007)) : 1.0;
                double w = c.wear;
                double wgk = w <= 0.72 ? 1.0 - 0.06 * w
                    : w <= 0.75 ? (1.0 - 0.06 * 0.72) - 0.03 * (w - 0.72) / (0.75 - 0.72)
                    : (1.0 - 0.06 * 0.72 - 0.03) - 0.36 * Math.Pow((w - 0.75) / (1.0 - 0.75), 1.1);
                double gk = thermalK_diag * wgk;
                sb.AppendLine();
                sb.AppendLine("--- T-013 TICK 8 ENTRY (C# side, 17 digits) ---");
                sb.AppendLine($"tempC:      {q.tempC:R}");
                sb.AppendLine($"thermalK:   {thermalK_diag:R}");
                sb.AppendLine($"wearGripK:  {wgk:R}");
                sb.AppendLine($"gripK:      {gk:R}");
                sb.AppendLine($"wear:       {c.wear:R}");
                sb.AppendLine($"v:          {c.v:R}");
                sb.AppendLine($"grip*gripK: {10.0 * gk:R}");
                sb.AppendLine($"df*v2:      {P_downforce_k * c.v * c.v:R}");
                sb.AppendLine($"mu:         {10.0 * gk + P_downforce_k * c.v * c.v:R}");
            }

            // Run carStepG1
            CarStepG1(c, ctrl, dt);
            // T-021: c.draft is written by the other cars' slipstream system (sim.js _drafts, after the grid step) which C# does not implement.
            // With T021_FEED_DRAFT=1 its post-tick value is injected from the true engine so that the NEXT tick's physics sees the same input.
            if (FEED_DRAFT && tick < extraList.Count) c.draft = GetD(extraList[tick], "draft");

            // Compare with reference (after values)
            foreach (var fld in FIELDS)
            {
                double expected, actual;
                if (fld == "deploy")
                {
                    expected = GetD(refState, "deploy");
                    actual = c.deploy ? 1.0 : 0.0;
                }
                else
                {
                    // T-004 reference has "enE" instead of "ers"
                    string refKey = fld == "ers" ? "enE" : fld;
                    // T-021: ref (t004_state_run1.jsonl) has no kerb/draft/boost columns -> take those three from the true engine's per-tick output (t021_extra_out.json)
                    if ((fld == "kerb" || fld == "draft" || fld == "boost") && tick < extraList.Count) expected = GetD(extraList[tick], fld);
                    else expected = GetD(refState, refKey);
                    actual = GetCarField(c, fld);
                }

                double diff = Math.Abs(actual - expected);
                if (BitConverter.DoubleToInt64Bits(actual) != BitConverter.DoubleToInt64Bits(expected)) { bitDiffCount[fld] = bitDiffCount.ContainsKey(fld) ? bitDiffCount[fld] + 1 : 1; if (!bitFirst.ContainsKey(fld)) bitFirst[fld] = $"tick {tick} act={actual:R} [{BitConverter.DoubleToInt64Bits(actual):x16}] exp={expected:R} [{BitConverter.DoubleToInt64Bits(expected):x16}]"; }
                if (diff > maxDiff[fld]) { maxDiff[fld] = diff; maxIdx[fld] = tick; }
                if (diff > TOL)
                {
                    totalFails++;
                    if (firstDivTick < 0)
                    {
                        firstDivTick = tick;
                        firstDivField = fld;
                        firstDivExp = expected;
                        firstDivAct = actual;
                        firstDivDiff = diff;
                    }
                    if (fld == "mu") muAllClean = false;
                }

                // Segmented tracking
                int seg = tick / SEG_SIZE;
                if (seg < NUM_SEGS)
                {
                    int fi = Array.IndexOf(FIELDS, fld);
                    if (fi >= 0 && diff > segMaxDiff[seg, fi]) segMaxDiff[seg, fi] = diff;
                    if (diff > segMaxAbs[seg]) segMaxAbs[seg] = diff;
                }

                if (tick < 10)
                    table.Add($"{tick,5} {fld,10} {expected,22:R} {actual,22:R} {diff,12:E4}");
            }
        }

        // ─── Report ───
        sb.AppendLine("--- FIRST DIVERGENCE ---");
        if (firstDivTick < 0)
            sb.AppendLine($"{tickCount} ticks: NO divergence (bit-exact, diff == 0 on all fields)");
        else
        {
            sb.AppendLine($"tick={firstDivTick} field={firstDivField}");
            sb.AppendLine($"  TRUE:  {firstDivExp:R}");
            sb.AppendLine($"  C#:    {firstDivAct:R}");
            sb.AppendLine($"  diff:  {firstDivDiff:E6}");
        }

        sb.AppendLine();
        sb.AppendLine("--- PER-FIELD MAX DIFF ---");
        foreach (var fld in FIELDS)
            sb.AppendLine($"{fld,10}: maxDiff={maxDiff[fld]:E6} @tick={maxIdx[fld]}");

        sb.AppendLine($"\nTOTAL: {tickCount} ticks x {FIELDS.Length} fields, fails={totalFails}");

        sb.AppendLine();
        sb.AppendLine("--- BIT-EXACT (17-digit hex) per field: ticks that differ, and first one ---");
        foreach (var fld in FIELDS) sb.AppendLine($"{fld,8}: {(bitDiffCount.ContainsKey(fld) ? bitDiffCount[fld] : 0),4} / {tickCount} ticks differ  {(bitFirst.ContainsKey(fld) ? "first: " + bitFirst[fld] : "")}");

        // Segmented maxDiff table
        sb.AppendLine();
        sb.AppendLine("--- SEGMENTED MAX DIFF (per 100 ticks) ---");
        sb.Append($"{"field",10}");
        for (int s = 0; s < NUM_SEGS; s++) sb.Append($" {s * SEG_SIZE,4}-{(s + 1) * SEG_SIZE - 1,3}");
        sb.AppendLine();
        sb.AppendLine(new string('-', 10 + NUM_SEGS * 9));
        for (int fi = 0; fi < FIELDS.Length; fi++)
        {
            sb.Append($"{FIELDS[fi],10}");
            for (int s = 0; s < NUM_SEGS; s++)
                sb.Append($" {segMaxDiff[s, fi],8:E1}");
            sb.AppendLine();
        }
        sb.Append($"{"ALL",10}");
        for (int s = 0; s < NUM_SEGS; s++) sb.Append($" {segMaxAbs[s],8:E1}");
        sb.AppendLine();

        // Range three numbers
        sb.AppendLine();
        sb.AppendLine("--- RANGE THREE NUMBERS ---");
        sb.AppendLine($"First divergence tick: {firstDivTick}");
        int divFieldCount = 0;
        foreach (var fld in FIELDS) if (maxDiff[fld] > TOL) divFieldCount++;
        sb.AppendLine($"Divergent field count: {divFieldCount} / {FIELDS.Length}");
        sb.Append("Max abs diff per 100-tick segment:");
        for (int s = 0; s < NUM_SEGS; s++) sb.Append($" [{s * SEG_SIZE}-{(s + 1) * SEG_SIZE - 1}]={segMaxAbs[s]:E2}");
        sb.AppendLine();

        sb.AppendLine();
        sb.AppendLine("--- FIRST 10 TICKS ---");
        sb.AppendLine($"{"tick",5} {"field",10} {"TRUE",22} {"C#",22} {"diff",12}");
        sb.AppendLine(new string('-', 75));
        foreach (var l in table) sb.AppendLine(l);

        sb.AppendLine();
        sb.AppendLine($"mu 600 tick all <= 1e-12: {(muAllClean ? "YES" : "NO")}");

        string report = sb.ToString();
        Debug.Log(report);
        File.WriteAllText(reportPath, report + Environment.NewLine + "--- PARSE AUDIT ---" + Environment.NewLine + string.Join(Environment.NewLine, parseAudit) + Environment.NewLine);
        File.WriteAllText(integPath, "[" + string.Join(",", integLog) + "]");
        Debug.Log($"[V4] report: {reportPath}");
        EditorApplication.Exit(0);
    }
}
