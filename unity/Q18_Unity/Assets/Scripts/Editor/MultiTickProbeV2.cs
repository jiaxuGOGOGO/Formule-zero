/*  T-010 · MultiTickProbeV2
 *  读取 qa/expect/t010_snapshots.json（真引擎 600 tick 快照），
 *  每 tick 恢复 before 状态 + ctrl + P.P，跑一次 carStepG1（含 energy/q13Tyre 读取路径），
 *  比对 after 的 20 字段。
 *  报出第一处分歧。
 *  Usage: Unity -batchmode -executeMethod MultiTickProbeV2.Run -logFile -
 */
using UnityEngine;
using UnityEditor;
using System;
using System.IO;
using System.Text;
using System.Collections.Generic;

public static class MultiTickProbeV2
{
    // ══════════════════════════════════════════════════════════
    //  Constants — config.js
    // ══════════════════════════════════════════════════════════
    const double SL_gain = 1.2, SL_tau_up = 0.12, SL_tau_down = 0.35, SL_tau_cs = 0.14;
    const double SL_beta_ref = 0.5, SL_slide_drop = 0.08;
    const double SL_wear_rear = 0.15, SL_wear_from = 0.4;
    const double SL_lat_loss = 0.15, SL_drive_loss = 0.15, SL_ws_loss = 0.3, SL_drive_floor = 0.5;
    const double SL_scrub = 0.8, SL_k_wear = 1.5e-3;
    const double SL_steer_couple = 0.5, SL_cs_frac = 0.25, SL_lat_share = 0.5;
    const double SL_spin_at = 0.62, SL_spin_rate = 3.2, SL_spin_decel = 9.0;
    const double SL_spin_end_v = 1.5, SL_spin_max = 2.6, SL_fade_v = 3.0;
    const double S_grass_grip = 0.55, S_grass_roll = 3.0, S_grass_lin = 0.6, S_grass_ramp_v = 1.5;
    const double W_k_force = 8.2e-4, W_k_slip = 1.2e-2;
    const double T_lin = 0.06, T_cliff_at = 0.6, T_cliff = 0.3, T_cliff_pow = 1.6;
    const double G1_slip_cap = 1.0, G1_grip_use_cap = 1.5;
    const double DIRTY_loss = 0.4, DIRTY_wear = 0.35;
    const double DAMAGE_aero_loss = 0.6;
    const double DRAFT_max_reduction = 0.30;
    const double TRACTION_ur_cap = 1.03; // M2.TRACTION.ur_cap
    // ENERGY constants — config.js:376
    const double EN_power_k = 0.57;
    const double EN_v_min = 4.0;
    const double EN_k_brake = 0.42;
    const double EN_coast_v = 8.0;
    const double EN_k_coast = 0.12;
    // BATTLE
    const double BT_sd_df = 0.3, BT_sd_drag = 0.15;

    // ══════════════════════════════════════════════════════════
    //  Car params (from P.P, loaded from JSON)
    // ══════════════════════════════════════════════════════════
    struct CarParams
    {
        public double wheelbase, delta_max_rad, t_build_s;
        public double grip, wear_rate, downforce_k, drag_k;
        public double accel_max, power, gear, v_rev, rev_fade;
        public double brake_max, decel_coast, roll, scrub_k, v_eps;
        public double turbo, turbo_spool_s, turbo_min, turbo_drop_s, turbo_draft_k, turbo_over;
        public double ers_cap, ers_harvest, ers_power, ers_accel, ers_v_min;
        public double draft_gain;
        public double kerb_pen, grass_pen, brake_wear;
        public double rear_k, diff_k, kerb_rear, brake_rear;
        public double turbo_amin, turbo_kick;
    }

    // ══════════════════════════════════════════════════════════
    //  Car state
    // ══════════════════════════════════════════════════════════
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
        // Extended fields
        public double wearK, heatK;
        public double dmgG, dmgA;
        public double dirty_val; // c.dirty (NaN = use draft)
        public bool dirty_set;
        public double sdr;
        public double r12DraftK;
        public double r7Tow, r7HarvK;
        public bool q11Physics;
        // q13Tyre
        public bool hasQ13;
        public double q13_gripK, q13_driveK, q13_wearMul, q13_careK, q13_tempC, q13_thermalK, q13_wearGripK;
        // en
        public bool hasEn;
        public double en_E, en_cap, en_dW, en_dA;
        public bool en_lock;
        public double en_lapCap, en_lapH, en_hK;
        public double en_used, en_harvested;
        public bool en_q11Deploy, en_qs, en_q16Exit, en_q18Boost;
        // axle7
        public bool hasAxle7;
        // r9Taper
        public bool hasR9Taper;
        public double r9t_v_lo, r9t_v_hi;
    }

    struct Ctrl
    {
        public double r;
        public string pedal;
        public bool hasSa;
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

    // ══════════════════════════════════════════════════════════
    //  Pure functions
    // ══════════════════════════════════════════════════════════
    static double TyreFactor(double w)
    {
        double x = Math.Max(0.0, Math.Min(1.0, w));
        double fv = 1.0 - T_lin * x;
        if (x > T_cliff_at) fv -= T_cliff * Math.Pow((x - T_cliff_at) / (1.0 - T_cliff_at), T_cliff_pow);
        return fv;
    }
    static double TyreGrip(CarState c)
    {
        if (c.hasQ13) return c.q13_gripK;
        return TyreFactor(c.wear) * (double.IsNaN(c.heatK) ? 1.0 : c.heatK);
    }
    static double RearBudget(double rear_k, double wear)
    {
        double wr = Math.Max(0.0, (wear - SL_wear_from) / (1.0 - SL_wear_from));
        return rear_k * (1.0 - SL_wear_rear * wr);
    }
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
    static double Hypot(double a, double b) { return Math.Sqrt(a * a + b * b); }

    // ══════════════════════════════════════════════════════════
    //  carStepG1 — full path with energy/q13/sa/tc
    //  sim.js:290-473 逐行对应
    // ══════════════════════════════════════════════════════════
    static void CarStepG1(CarState c, ref CarParams P, Ctrl ctrl, double dt)
    {
        double beta0 = c.beta, spin = c.spin;
        double sb = Math.Min(1.0, Math.Abs(beta0) / SL_beta_ref);
        double ctrl_r = ctrl.r;
        string pedal = ctrl.pedal;
        if (spin != 0) { ctrl_r = 0; pedal = "coast"; }

        double dmax = P.delta_max_rad, rate = dmax / P.t_build_s;
        // sim.js:296-298 steering with sa
        double target, lim;
        if (ctrl.hasSa)
        {
            target = ctrl_r * Math.Min(dmax, ctrl.sa_cap);
            double dd0 = target - c.delta;
            bool building = Math.Abs(target) > Math.Abs(c.delta) && target * c.delta >= 0;
            lim = (building ? ctrl.sa_rin : ctrl.sa_rout) * dt;
        }
        else
        {
            target = ctrl_r * dmax;
            lim = rate * dt;
        }
        {
            double dd = target - c.delta;
            c.delta = Math.Abs(dd) <= lim ? target : c.delta + (dd > 0 ? lim : -lim);
        }

        double v = c.v;
        double kb = Math.Min(c.kerb, c.@out);
        double n4 = ((c.@out - kb) * P.grass_pen + kb * P.kerb_pen) / 4.0;
        bool thr = pedal == "throttle";
        double draft = c.draft;
        double dirty = c.dirty_set ? c.dirty_val : draft;
        double sdr = c.sdr;

        // sim.js:304-310 mu
        double tyreG = TyreGrip(c);
        double mu;
        if (sdr == 0 && !c.dirty_set) // errK check: not in snapshot means null
        {
            mu = P.grip * (1.0 - (1.0 - S_grass_grip) * n4) * tyreG * (1.0 - c.dmgG)
               + P.downforce_k * (1.0 - DAMAGE_aero_loss * c.dmgA) * v * v * (1.0 - DIRTY_loss * dirty);
        }
        else
        {
            double q = 1.0; // no wx in this config
            mu = (P.grip * (1.0 - (1.0 - S_grass_grip) * n4) * tyreG * (1.0 - c.dmgG)
               + P.downforce_k * (1.0 - DAMAGE_aero_loss * c.dmgA) * v * v * (1.0 - DIRTY_loss * dirty) * (1.0 - BT_sd_df * sdr)) * q;
        }
        // sim.js:312 r12GripK — not in snapshot before keys → 0
        // sim.js:315-317
        double A = P.accel_max * P.gear, Wp = P.power;

        // sim.js:320-335 energy
        bool hasEn = c.hasEn;
        bool eDep = false;
        double eW = 0;
        double baseW7 = Wp, baseA7 = A;
        if (hasEn)
        {
            Wp *= EN_power_k; baseW7 = Wp; baseA7 = A;
            eDep = thr && c.en_dW > 0 && c.en_E > 1e-9 && !c.en_lock && v >= EN_v_min;
            eW = c.en_dW;

            // sim.js:328-334 taper
            if (eDep && !c.en_q11Deploy && !c.en_q18Boost)
            {
                double tp_v_lo, tp_v_hi;
                if (c.hasR9Taper) { tp_v_lo = c.r9t_v_lo; tp_v_hi = c.r9t_v_hi; }
                else { tp_v_lo = 12.0; tp_v_hi = 28.0; } // EN.taper defaults
                double f_tp = v <= tp_v_lo ? 1.0 : v >= tp_v_hi ? 0.0 : (tp_v_hi - v) / (tp_v_hi - tp_v_lo);
                double ve = Math.Max(v, P.v_eps);
                double dW = eW * f_tp, dA = c.en_dA * f_tp;
                eW = Math.Max(0.0, Math.Min(A + dA, (Wp + dW) / ve) - Math.Min(A, Wp / ve)) * ve;
                eDep = eW > 1e-9;
                if (eDep) { Wp += dW; A += dA; }
            }
            else if (eDep)
            {
                Wp += eW; A += c.en_dA;
            }
        }
        // sim.js:336-337 old ers — P.ers_cap=0, skip
        bool dep = false;
        bool ot = false;
        // sim.js:344-345 vRev
        double vRev = P.v_rev;

        double tv = ctrl.hasTv ? ctrl.tv : double.NaN;
        double bv = ctrl.hasBv ? ctrl.bv : double.NaN;

        // sim.js:346
        double tanD = Math.Tan(c.delta + SL_steer_couple * beta0);
        double aD = v * v * tanD / P.wheelbase;
        double absD = Math.Abs(aD);

        // sim.js:347-348
        double rb = RearBudget(P.rear_k, c.wear) - P.kerb_rear * Math.Min(1.0, kb / 2.0);
        rb = Math.Max(0.3, rb * (1.0 - SL_slide_drop * sb));

        double dk = P.diff_k;

        // sim.js:350-356
        double aReq;
        if (thr)
        {
            aReq = Math.Min(A, Wp / Math.Max(v, P.v_eps)) * Math.Max(0.0, Math.Min(1.0, (vRev - v) / P.rev_fade));
            if (!double.IsNaN(tv) && tv < 1) aReq = tv * aReq - (1.0 - tv) * (v > 0 ? P.decel_coast : 0);
        }
        else if (pedal == "brake")
            aReq = v > 0 ? -(!double.IsNaN(bv) && bv < 1 ? Math.Max(P.decel_coast, P.brake_max * bv) : P.brake_max) : 0.0;
        else
            aReq = v > 0 ? -P.decel_coast : 0.0;

        // sim.js:357-361 TC
        if (ctrl.tc)
        {
            if (aReq > 0 && mu > 0)
            {
                double dm = TractionCap(mu, absD, rb, dk, TRACTION_ur_cap);
                if (aReq > dm) aReq = dm;
            }
        }

        // sim.js:362 q13Tyre driveK
        if (c.hasQ13 && aReq > 0) aReq *= c.q13_driveK;

        // sim.js:364
        double aTyre = Math.Max(-mu, Math.Min(mu, aReq));

        // sim.js:377 deploying7
        bool deploying7 = eDep || dep || ot;

        // sim.js:401-403 friction circle
        double latCap = Math.Sqrt(Math.Max(0.0, mu * mu - aTyre * aTyre));
        bool over = absD > latCap;
        double f = over ? latCap / absD : 1.0;
        double slipVal = over ? (absD - latCap) / mu : 0.0;
        double slipC = Math.Min(slipVal, G1_slip_cap);

        // sim.js:405-409
        double aLat0 = aD * f;
        double drive = Math.Max(0.0, aTyre);
        double brk = pedal == "brake" ? Math.Max(0.0, -aTyre) : 0.0;
        double ur = mu > 0 ? Hypot(aLat0, dk * drive + P.brake_rear * brk) / (mu * rb) : 0.0;
        double latShare = mu > 0 ? Math.Min(1.0, Math.Abs(aLat0) / (SL_lat_share * mu)) : 0.0;
        if (drive > 0) aTyre = drive * Math.Max(SL_drive_floor, 1.0 - SL_drive_loss * sb - SL_ws_loss * Math.Max(0.0, ur - 1.0));
        double aLat = aLat0 * (1.0 - SL_lat_loss * sb);

        // sim.js:410 resist
        double draftK = c.r12DraftK != 0 ? c.r12DraftK : 1.0;
        double r7Tow = c.r7Tow;
        double dragReduction;
        if (r7Tow != 0)
            dragReduction = Math.Min(0.6, Math.Min(0.6, DRAFT_max_reduction * P.draft_gain * draftK * draft) + r7Tow);
        else
            dragReduction = Math.Min(0.6, DRAFT_max_reduction * P.draft_gain * draftK * draft);

        double resist = v > 0 ?
            (c.q11Physics ? 1.10 : 1.0) * (P.drag_k * v * v * (1.0 - dragReduction) * (sdr != 0 ? 1.0 + BT_sd_drag * sdr : 1.0) + P.roll)
            + (S_grass_roll * Math.Min(1.0, v / S_grass_ramp_v) + S_grass_lin * v) * n4
            + P.scrub_k * slipC + SL_scrub * sb + (spin != 0 ? SL_spin_decel : 0.0)
            : 0.0;

        // sim.js:425-429
        double v1 = Math.Max(0.0, v + (aTyre - resist) * dt);
        c.v = v1;
        c.th = c.th + v1 / P.wheelbase * tanD * f * (1.0 - SL_lat_loss * sb) * dt;
        c.x = c.x + v1 * Math.Cos(c.th) * dt;
        c.y = c.y + v1 * Math.Sin(c.th) * dt;

        // sim.js:430-432 wear (q13Tyre path: skip — q13Tyres.integrate runs outside carStepG1 in the real engine,
        // but carStepG1 line 431 calls it. For per-tick restore mode we just run the old wear formula
        // since we restore before each tick. The 'wear' field in after comes from q13Tyres.integrate.)
        // Actually sim.js:431: if (c.q13Tyre) M2.q13Tyres.integrate(...) else old formula
        // We cannot call q13Tyres.integrate. Use old formula for now — will cause wear divergence.
        if (!c.hasQ13)
        {
            double dirtyW = dirty > 0 && mu > 0 ? 1.0 + DIRTY_wear * dirty * Math.Min(1.0, Math.Abs(aLat) / (0.5 * mu)) : 1.0;
            double bwear = pedal == "brake" && P.brake_wear != 0 ? P.brake_wear : 1.0;
            c.wear = Math.Min(1.0, c.wear + P.wear_rate * (double.IsNaN(c.wearK) ? 1.0 : c.wearK) * dirtyW
                * (bwear * (W_k_force * Hypot(aTyre, aLat) + W_k_slip * slipC) + SL_k_wear * sb) * dt);
        }
        // else: wear is updated by q13Tyres.integrate which we can't replicate; will diverge on 'wear'

        // sim.js:433-448 beta
        double beta1;
        if (spin != 0)
        {
            beta1 = beta0 + spin * SL_spin_rate * dt;
            if (v1 < SL_spin_end_v || Math.Abs(beta1) > SL_spin_max)
            { c.th = c.th + beta1; beta1 = 0; c.spin = 0; c.spinEnd++; }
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
            { c.spin = Math.Sign(beta1) >= 0 ? 1 : -1; c.spinN++; }
        }
        c.beta = beta1; c.ur = ur;

        // sim.js:461-464 old ers — skip (ers_cap=0)
        // sim.js:465 enAcct
        if (hasEn) EnAcct(c, pedal, eDep, thr, aTyre, v, dt, eW);

        // sim.js:466-468
        c.deploy = hasEn ? eDep : dep;
        c.aLat = aLat; c.aLon = dt > 0 ? (v1 - v) / dt : 0.0;
        c.slip = slipVal; c.mu = mu;
        c.gripUse = Math.Min(G1_grip_use_cap, Hypot(aReq, aD) / mu);
    }

    // sim.js:477-490
    static void EnAcct(CarState c, string pedal, bool eDep, bool thr, double aTyre, double v, double dt, double eW)
    {
        if (eDep)
        {
            double d = Math.Min(c.en_E, eW * dt);
            c.en_E -= d; c.en_used += d;
        }
        else if (aTyre < 0 && v > 0)
        {
            double h = 0;
            if (pedal == "brake") h = EN_k_brake * c.en_hK * (-aTyre) * v * dt;
            else if (!thr && v > EN_coast_v) h = EN_k_coast * c.en_hK * (-aTyre) * v * dt;
            if (c.r7HarvK != 0) h *= c.r7HarvK;
            h = Math.Min(h, Math.Max(0, c.en_lapCap - c.en_lapH));
            h = Math.Min(h, Math.Max(0, c.en_cap - c.en_E));
            if (h > 0) { c.en_E += h; c.en_lapH += h; c.en_harvested += h; }
        }
        c.ers = c.en_E;
    }

    // ══════════════════════════════════════════════════════════
    //  JSON parser (same as before)
    // ══════════════════════════════════════════════════════════
    static List<Dictionary<string, object>> ParseJsonArray(string json, ref int pos)
    {
        var list = new List<Dictionary<string, object>>();
        SkipWS(json, ref pos); Expect(json, ref pos, '['); SkipWS(json, ref pos);
        while (pos < json.Length && json[pos] != ']')
        {
            if (list.Count > 0) { Expect(json, ref pos, ','); SkipWS(json, ref pos); }
            list.Add(ParseObject(json, ref pos)); SkipWS(json, ref pos);
        }
        Expect(json, ref pos, ']'); return list;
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
        Expect(json, ref pos, '}'); return d;
    }
    static object ParseValue(string json, ref int pos)
    {
        SkipWS(json, ref pos);
        char ch = json[pos];
        if (ch == '"') return ParseString(json, ref pos);
        if (ch == '{') return ParseObject(json, ref pos);
        if (ch == '[') { var arr = new List<object>(); pos++; SkipWS(json, ref pos); while (json[pos] != ']') { if (arr.Count > 0) { Expect(json, ref pos, ','); SkipWS(json, ref pos); } arr.Add(ParseValue(json, ref pos)); SkipWS(json, ref pos); } Expect(json, ref pos, ']'); return arr; }
        if (ch == 't') { pos += 4; return true; }
        if (ch == 'f') { pos += 5; return false; }
        if (ch == 'n') { pos += 4; return null; }
        int start = pos;
        while (pos < json.Length && "0123456789eE+-.".IndexOf(json[pos]) >= 0) pos++;
        return double.Parse(json.Substring(start, pos - start), System.Globalization.CultureInfo.InvariantCulture);
    }
    static string ParseString(string json, ref int pos)
    {
        Expect(json, ref pos, '"');
        var sb2 = new StringBuilder();
        while (json[pos] != '"')
        { if (json[pos] == '\\') { pos++; sb2.Append(json[pos]); pos++; } else { sb2.Append(json[pos]); pos++; } }
        Expect(json, ref pos, '"'); return sb2.ToString();
    }
    static void SkipWS(string json, ref int pos) { while (pos < json.Length && char.IsWhiteSpace(json[pos])) pos++; }
    static void Expect(string json, ref int pos, char c)
    { if (pos >= json.Length || json[pos] != c) throw new Exception($"Expected '{c}' at {pos}"); pos++; }

    static double GetD(Dictionary<string, object> d, string key, double def = 0)
    { if (!d.ContainsKey(key)) return def; var v = d[key]; if (v == null) return def; return (double)v; }
    static bool GetB(Dictionary<string, object> d, string key, bool def = false)
    { if (!d.ContainsKey(key)) return def; return (bool)d[key]; }
    static string GetS(Dictionary<string, object> d, string key, string def = "")
    { if (!d.ContainsKey(key)) return def; return (string)d[key]; }
    static Dictionary<string, object> GetObj(Dictionary<string, object> d, string key)
    { if (!d.ContainsKey(key)) return null; return d[key] as Dictionary<string, object>; }

    static CarState RestoreBefore(Dictionary<string, object> b)
    {
        var c = new CarState();
        c.x = GetD(b, "x"); c.y = GetD(b, "y"); c.th = GetD(b, "th");
        c.delta = GetD(b, "delta"); c.v = GetD(b, "v");
        c.@out = GetD(b, "out"); c.kerb = GetD(b, "kerb");
        c.draft = GetD(b, "draft"); c.wear = GetD(b, "wear");
        c.boost = GetD(b, "boost"); c.ers = GetD(b, "ers");
        c.deploy = GetB(b, "deploy"); c.beta = GetD(b, "beta");
        c.spin = (int)GetD(b, "spin"); c.ur = GetD(b, "ur");
        c.aLat = GetD(b, "aLat"); c.aLon = GetD(b, "aLon");
        c.slip = GetD(b, "slip"); c.mu = GetD(b, "mu");
        c.gripUse = GetD(b, "gripUse");
        c.wearK = GetD(b, "wearK", double.NaN);
        c.heatK = GetD(b, "heatK", double.NaN);
        c.dmgG = GetD(b, "dmgG"); c.dmgA = GetD(b, "dmgA");
        if (b.ContainsKey("dirty")) { c.dirty_set = true; c.dirty_val = GetD(b, "dirty"); }
        c.sdr = GetD(b, "sdr");
        c.r12DraftK = GetD(b, "r12DraftK");
        c.r7Tow = GetD(b, "r7Tow"); c.r7HarvK = GetD(b, "r7HarvK");
        c.spinN = (int)GetD(b, "spinN"); c.spinEnd = (int)GetD(b, "spinEnd");
        c.q11Physics = GetB(b, "q11Physics");

        var q13 = GetObj(b, "q13Tyre");
        if (q13 != null)
        {
            c.hasQ13 = true;
            c.q13_gripK = GetD(q13, "gripK"); c.q13_driveK = GetD(q13, "driveK", 1);
            c.q13_wearMul = GetD(q13, "wearMul", 1); c.q13_careK = GetD(q13, "careK", 1);
            c.q13_tempC = GetD(q13, "tempC"); c.q13_thermalK = GetD(q13, "thermalK");
            c.q13_wearGripK = GetD(q13, "wearGripK");
        }

        var en = GetObj(b, "en");
        if (en != null)
        {
            c.hasEn = true;
            c.en_E = GetD(en, "E"); c.en_cap = GetD(en, "cap");
            c.en_dW = GetD(en, "dW"); c.en_dA = GetD(en, "dA");
            c.en_lock = GetB(en, "lock");
            c.en_lapCap = GetD(en, "lapCap"); c.en_lapH = GetD(en, "lapH");
            c.en_hK = GetD(en, "hK", 1);
            c.en_used = GetD(en, "used"); c.en_harvested = GetD(en, "harvested");
            c.en_q11Deploy = GetB(en, "q11Deploy");
            c.en_qs = GetB(en, "qs"); c.en_q16Exit = GetB(en, "q16Exit");
            c.en_q18Boost = GetB(en, "q18Boost");
        }

        var r9 = GetObj(b, "r9Taper");
        if (r9 != null) { c.hasR9Taper = true; c.r9t_v_lo = GetD(r9, "v_lo"); c.r9t_v_hi = GetD(r9, "v_hi"); }

        c.hasAxle7 = b.ContainsKey("axle7") && b["axle7"] != null;

        return c;
    }

    static Ctrl RestoreCtrl(Dictionary<string, object> ct)
    {
        var ctrl = new Ctrl();
        ctrl.r = GetD(ct, "r"); ctrl.pedal = GetS(ct, "pedal", "coast");
        var sa = GetObj(ct, "sa");
        if (sa != null) { ctrl.hasSa = true; ctrl.sa_cap = GetD(sa, "cap"); ctrl.sa_rin = GetD(sa, "rin"); ctrl.sa_rout = GetD(sa, "rout"); }
        ctrl.tc = GetB(ct, "tc");
        if (ct.ContainsKey("ers")) { ctrl.hasErs = true; ctrl.ersVal = GetB(ct, "ers"); }
        if (ct.ContainsKey("tv")) { ctrl.hasTv = true; ctrl.tv = GetD(ct, "tv"); }
        if (ct.ContainsKey("bv")) { ctrl.hasBv = true; ctrl.bv = GetD(ct, "bv"); }
        ctrl.q16 = GetB(ct, "q16");
        return ctrl;
    }

    // ══════════════════════════════════════════════════════════
    //  Main
    // ══════════════════════════════════════════════════════════
    static readonly string[] FIELDS = { "x", "y", "th", "delta", "v", "out", "kerb", "draft", "wear", "boost", "ers", "deploy", "beta", "spin", "ur", "aLat", "aLon", "slip", "mu", "gripUse" };

    [MenuItem("Q18/T010 MultiTickProbeV2")]
    public static void Run()
    {
        string root = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "..", "..", "html", "qa", "expect"));
        string json = File.ReadAllText(Path.Combine(root, "t010_snapshots.json"));
        int pos = 0;
        SkipWS(json, ref pos); Expect(json, ref pos, '{'); SkipWS(json, ref pos);

        // Parse top-level: { "params": {...}, "ticks": [...] }
        Dictionary<string, object> paramsDict = null;
        List<Dictionary<string, object>> ticksList = null;
        while (json[pos] != '}')
        {
            if (paramsDict != null || ticksList != null) { Expect(json, ref pos, ','); SkipWS(json, ref pos); }
            string key = ParseString(json, ref pos); SkipWS(json, ref pos);
            Expect(json, ref pos, ':'); SkipWS(json, ref pos);
            if (key == "params") { paramsDict = ParseObject(json, ref pos); }
            else if (key == "ticks") { ticksList = ParseJsonArray(json, ref pos); }
            SkipWS(json, ref pos);
        }

        Debug.Log($"[MultiTickV2] loaded {ticksList.Count} ticks");

        // Parse params
        var P = new CarParams();
        P.wheelbase = GetD(paramsDict, "wheelbase", 1); P.delta_max_rad = GetD(paramsDict, "delta_max_rad");
        P.t_build_s = GetD(paramsDict, "t_build_s", 0.15); P.grip = GetD(paramsDict, "grip", 10);
        P.wear_rate = GetD(paramsDict, "wear_rate", 1); P.downforce_k = GetD(paramsDict, "downforce_k");
        P.drag_k = GetD(paramsDict, "drag_k"); P.accel_max = GetD(paramsDict, "accel_max");
        P.power = GetD(paramsDict, "power"); P.gear = GetD(paramsDict, "gear", 1);
        P.v_rev = GetD(paramsDict, "v_rev"); P.rev_fade = GetD(paramsDict, "rev_fade", 1.5);
        P.brake_max = GetD(paramsDict, "brake_max"); P.decel_coast = GetD(paramsDict, "decel_coast");
        P.roll = GetD(paramsDict, "roll"); P.scrub_k = GetD(paramsDict, "scrub_k");
        P.v_eps = GetD(paramsDict, "v_eps", 1); P.turbo = GetD(paramsDict, "turbo");
        P.ers_cap = GetD(paramsDict, "ers_cap"); P.draft_gain = GetD(paramsDict, "draft_gain", 1);
        P.kerb_pen = GetD(paramsDict, "kerb_pen", 0.5); P.grass_pen = GetD(paramsDict, "grass_pen", 1);
        P.brake_wear = GetD(paramsDict, "brake_wear", 1);
        P.rear_k = GetD(paramsDict, "rear_k", 1.02); P.diff_k = GetD(paramsDict, "diff_k", 1.3);
        P.kerb_rear = GetD(paramsDict, "kerb_rear"); P.brake_rear = GetD(paramsDict, "brake_rear", 0.35);

        var sb = new StringBuilder();
        sb.AppendLine("=== T-010 MultiTickProbeV2 ===");
        const double TOL = 1e-12;
        const double dt = 1.0 / 120.0;

        var maxDiff = new Dictionary<string, double>();
        var maxIdx = new Dictionary<string, int>();
        foreach (var fld in FIELDS) { maxDiff[fld] = 0; maxIdx[fld] = -1; }

        int firstDivTick = -1;
        string firstDivField = "";
        double firstDivExp = 0, firstDivAct = 0, firstDivDiff = 0;
        int totalFails = 0;

        for (int tick = 0; tick < ticksList.Count; tick++)
        {
            var tickData = ticksList[tick];
            var before = (Dictionary<string, object>)tickData["before"];
            var ctrlData = (Dictionary<string, object>)tickData["ctrl"];
            var after = (Dictionary<string, object>)tickData["after"];

            var c = RestoreBefore(before);
            var ctrl = RestoreCtrl(ctrlData);

            CarStepG1(c, ref P, ctrl, dt);

            foreach (var fld in FIELDS)
            {
                double expected, actual;
                if (fld == "deploy")
                {
                    expected = GetB(after, "deploy") ? 1.0 : 0.0;
                    actual = c.deploy ? 1.0 : 0.0;
                }
                else if (fld == "spin")
                {
                    expected = GetD(after, "spin");
                    actual = c.spin;
                }
                else
                {
                    expected = GetD(after, fld);
                    actual = fld switch
                    {
                        "x" => c.x, "y" => c.y, "th" => c.th, "delta" => c.delta, "v" => c.v,
                        "out" => c.@out, "kerb" => c.kerb, "draft" => c.draft, "wear" => c.wear,
                        "boost" => c.boost, "ers" => c.ers, "beta" => c.beta,
                        "ur" => c.ur, "aLat" => c.aLat, "aLon" => c.aLon,
                        "slip" => c.slip, "mu" => c.mu, "gripUse" => c.gripUse,
                        _ => 0.0
                    };
                }

                double diff = Math.Abs(actual - expected);
                if (diff > maxDiff[fld]) { maxDiff[fld] = diff; maxIdx[fld] = tick; }

                if (diff > TOL)
                {
                    totalFails++;
                    if (firstDivTick < 0) { firstDivTick = tick; firstDivField = fld; firstDivExp = expected; firstDivAct = actual; firstDivDiff = diff; }
                }
            }
        }

        sb.AppendLine("--- FIRST DIVERGENCE ---");
        if (firstDivTick < 0)
            sb.AppendLine("600 ticks × 20 fields: NO divergence (all ≤ 1e-12)");
        else
        {
            sb.AppendLine($"tick={firstDivTick} field={firstDivField}");
            sb.AppendLine($"  JS:   {firstDivExp:R}");
            sb.AppendLine($"  C#:   {firstDivAct:R}");
            sb.AppendLine($"  diff: {firstDivDiff:E6}");
        }

        sb.AppendLine();
        sb.AppendLine("--- PER-FIELD MAX DIFF ---");
        foreach (var fld in FIELDS)
            sb.AppendLine($"{fld,10}: maxDiff={maxDiff[fld]:E6} @tick={maxIdx[fld]}");

        sb.AppendLine($"\nTOTAL: {ticksList.Count} ticks × {FIELDS.Length} fields, fails={totalFails}");

        string report = sb.ToString();
        Debug.Log(report);
        string reportPath = Path.Combine(root, "..", "t010_multitick_v2.txt");
        File.WriteAllText(reportPath, report);
        Debug.Log($"[MultiTickV2] report: {reportPath}");
        EditorApplication.Exit(firstDivTick >= 0 ? 1 : 0);
    }
}
