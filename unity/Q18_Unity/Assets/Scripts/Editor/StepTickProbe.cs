/*  T-008 · StepTickProbe
 *  读取 qa/expect/step1tick.json，恢复初始状态、跑 1 tick carStepG1、逐字段比对。
 *  判据：200 组 × 20 字段全部 |diff| ≤ 1e-12。
 *  Usage: Unity -batchmode -executeMethod StepTickProbe.Run -logFile -
 */
using UnityEngine;
using UnityEditor;
using System;
using System.IO;
using System.Text;
using System.Collections.Generic;

public static class StepTickProbe
{
    // ══════════════════════════════════════════════════════════
    //  Constants — config.js 逐字复制
    // ══════════════════════════════════════════════════════════

    // SLIDE — config.js:97-99
    const double SL_gain = 1.2, SL_tau_up = 0.12, SL_tau_down = 0.35, SL_tau_cs = 0.14;
    const double SL_beta_ref = 0.5, SL_slide_drop = 0.08;
    const double SL_wear_rear = 0.15, SL_wear_from = 0.4;
    const double SL_lat_loss = 0.15, SL_drive_loss = 0.15, SL_ws_loss = 0.3, SL_drive_floor = 0.5;
    const double SL_scrub = 0.8, SL_k_wear = 1.5e-3;
    const double SL_steer_couple = 0.5, SL_cs_frac = 0.25, SL_lat_share = 0.5;
    const double SL_spin_at = 0.62, SL_spin_rate = 3.2, SL_spin_decel = 9.0;
    const double SL_spin_end_v = 1.5, SL_spin_max = 2.6, SL_fade_v = 3.0;

    // SURFACE — config.js:120-127
    const double S_grass_grip = 0.55, S_grass_roll = 3.0, S_grass_lin = 0.6, S_grass_ramp_v = 1.5;

    // WEAR — config.js:137
    const double W_k_force = 8.2e-4, W_k_slip = 1.2e-2;

    // TYRE — config.js:138-139
    const double T_lin = 0.06, T_cliff_at = 0.6, T_cliff = 0.3, T_cliff_pow = 1.6;

    // G1 — config.js:86
    const double G1_slip_cap = 1.0, G1_grip_use_cap = 1.5;

    // DIRTY — config.js:269
    const double DIRTY_loss = 0.4, DIRTY_wear = 0.35;

    // DAMAGE — config.js:303
    const double DAMAGE_aero_loss = 0.6;

    // DRAFT — config.js:265
    const double DRAFT_max_reduction = 0.30;

    // ══════════════════════════════════════════════════════════
    //  Pure functions — sim.js / config.js 逐行对应
    // ══════════════════════════════════════════════════════════

    // tyreFactor — config.js:249
    static double TyreFactor(double w)
    {
        double x = Math.Max(0.0, Math.Min(1.0, w));
        double f = 1.0 - T_lin * x;
        if (x > T_cliff_at)
            f -= T_cliff * Math.Pow((x - T_cliff_at) / (1.0 - T_cliff_at), T_cliff_pow);
        return f;
    }

    // tyreGrip — sim.js:22 (no q13Tyre)
    static double TyreGrip(double wear, double heatK)
    {
        return TyreFactor(wear) * (double.IsNaN(heatK) ? 1.0 : heatK);
    }

    // rearBudget — sim.js:168
    static double RearBudget(double rear_k, double wear)
    {
        double rk = double.IsNaN(rear_k) ? 1.02 : rear_k;
        double wr = Math.Max(0.0, (wear - SL_wear_from) / (1.0 - SL_wear_from));
        return rk * (1.0 - SL_wear_rear * wr);
    }

    // tractionCap — sim.js:173-180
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

    // ══════════════════════════════════════════════════════════
    //  Car state struct (mutable)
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
        // internal
        public int spinN, spinEnd;
    }

    // ══════════════════════════════════════════════════════════
    //  G1_CAR params struct
    // ══════════════════════════════════════════════════════════
    static readonly double P_wheelbase = 1.0;
    static readonly double P_delta_max_rad = Math.Atan(0.5);
    static readonly double P_t_build_s = 0.15;
    static readonly double P_grip = 10.0;
    static readonly double P_wear_rate = 1.0;
    static readonly double P_downforce_k = 0.012;
    static readonly double P_drag_k = 0.012;
    static readonly double P_accel_max = 6.0;
    static readonly double P_power = 75.0;
    static readonly double P_gear = 1.0;
    static readonly double P_v_rev = 21.0;
    static readonly double P_rev_fade = 1.5;
    static readonly double P_brake_max = 7.0;
    static readonly double P_decel_coast = 0.8;
    static readonly double P_roll = 0.3;
    static readonly double P_scrub_k = 1.5;
    static readonly double P_v_eps = 1.0;
    static readonly double P_rear_k = 1.02;
    static readonly double P_diff_k = 1.3;
    static readonly double P_kerb_rear = 0.18;
    static readonly double P_brake_rear = 0.35;
    static readonly double P_kerb_pen = 0.5;
    static readonly double P_grass_pen = 1.0;
    static readonly double P_brake_wear = 1.0;
    static readonly double P_draft_gain = 1.0;

    // ══════════════════════════════════════════════════════════
    //  carStepG1 — sim.js:290-473 核心路径
    // ══════════════════════════════════════════════════════════
    static void CarStepG1(CarState c, double ctrl_r, ref string ctrl_pedal, double dt)
    {
        double beta0 = c.beta, spin = c.spin;
        double sb = Math.Min(1.0, Math.Abs(beta0) / SL_beta_ref);
        // sim.js:293
        if (spin != 0) { ctrl_r = 0; ctrl_pedal = "coast"; }
        double dmax = P_delta_max_rad, rate = dmax / P_t_build_s;
        // sim.js:296-298 steering (no sa)
        double target = ctrl_r * dmax;
        double dd = target - c.delta;
        double lim = rate * dt;
        c.delta = Math.Abs(dd) <= lim ? target : c.delta + (dd > 0 ? lim : -lim);
        // sim.js:299
        double v = c.v;
        double kb = Math.Min(c.kerb, c.@out);
        double n4 = ((c.@out - kb) * P_grass_pen + kb * P_kerb_pen) / 4.0;
        bool thr = ctrl_pedal == "throttle";
        double draft = c.draft;
        double dirty = draft;  // c.dirty == null → draft
        // sim.js:304-310 mu
        double tyreG = TyreGrip(c.wear, double.NaN);
        double mu = P_grip * (1.0 - (1.0 - S_grass_grip) * n4) * tyreG
                   + P_downforce_k * v * v * (1.0 - DIRTY_loss * dirty);
        // sim.js:315
        double A = P_accel_max * P_gear, Wp = P_power;
        // sim.js:344-345
        double vRev = P_v_rev;
        // sim.js:346
        double tanD = Math.Tan(c.delta + SL_steer_couple * beta0);
        double aD = v * v * tanD / P_wheelbase;
        double absD = Math.Abs(aD);
        // sim.js:347-348
        double rb = RearBudget(P_rear_k, c.wear) - P_kerb_rear * Math.Min(1.0, kb / 2.0);
        rb = Math.Max(0.3, rb * (1.0 - SL_slide_drop * sb));
        // sim.js:349
        double dk = P_diff_k;
        // sim.js:350-356
        double aReq;
        if (thr)
        {
            aReq = Math.Min(A, Wp / Math.Max(v, P_v_eps)) * Math.Max(0.0, Math.Min(1.0, (vRev - v) / P_rev_fade));
        }
        else if (ctrl_pedal == "brake")
        {
            aReq = v > 0 ? -P_brake_max : 0.0;
        }
        else // coast
        {
            aReq = v > 0 ? -P_decel_coast : 0.0;
        }
        // sim.js:364
        double aTyre = Math.Max(-mu, Math.Min(mu, aReq));
        // sim.js:401-403
        double latCap = Math.Sqrt(Math.Max(0.0, mu * mu - aTyre * aTyre));
        bool over = absD > latCap;
        double f = over ? latCap / absD : 1.0;
        double slipVal = over ? (absD - latCap) / mu : 0.0;
        double slipC = Math.Min(slipVal, G1_slip_cap);
        // sim.js:405-409
        double aLat0 = aD * f;
        double drive = Math.Max(0.0, aTyre);
        double brk = ctrl_pedal == "brake" ? Math.Max(0.0, -aTyre) : 0.0;
        double ur = mu > 0 ? Hypot(aLat0, dk * drive + P_brake_rear * brk) / (mu * rb) : 0.0;
        double latShare = mu > 0 ? Math.Min(1.0, Math.Abs(aLat0) / (SL_lat_share * mu)) : 0.0;
        if (drive > 0) aTyre = drive * Math.Max(SL_drive_floor, 1.0 - SL_drive_loss * sb - SL_ws_loss * Math.Max(0.0, ur - 1.0));
        double aLat = aLat0 * (1.0 - SL_lat_loss * sb);
        // sim.js:410 resist
        double resist = v > 0 ? (P_drag_k * v * v * (1.0 - Math.Min(0.6, DRAFT_max_reduction * P_draft_gain * draft))) + P_roll
            + S_grass_roll * Math.Min(1.0, v / S_grass_ramp_v) * n4 + S_grass_lin * v * n4
            + P_scrub_k * slipC + SL_scrub * sb + (spin != 0 ? SL_spin_decel : 0.0) : 0.0;
        // sim.js:425-429
        double v1 = Math.Max(0.0, v + (aTyre - resist) * dt);
        c.v = v1;
        c.th = c.th + v1 / P_wheelbase * tanD * f * (1.0 - SL_lat_loss * sb) * dt;
        c.x = c.x + v1 * Math.Cos(c.th) * dt;
        c.y = c.y + v1 * Math.Sin(c.th) * dt;
        // sim.js:430-432 wear
        double dirtyW = dirty > 0 && mu > 0 ? 1.0 + DIRTY_wear * dirty * Math.Min(1.0, Math.Abs(aLat) / (0.5 * mu)) : 1.0;
        double bwear = ctrl_pedal == "brake" && P_brake_wear != 0 ? P_brake_wear : 1.0;
        c.wear = Math.Min(1.0, c.wear + P_wear_rate * 1.0 * dirtyW * 1.0
            * (bwear * (W_k_force * Hypot(aTyre, aLat) + W_k_slip * slipC) + SL_k_wear * sb) * dt);
        // sim.js:433-448 beta
        double beta1;
        if (spin != 0)
        {
            beta1 = beta0 + spin * SL_spin_rate * dt;
            if (v1 < SL_spin_end_v || Math.Abs(beta1) > SL_spin_max)
            {
                c.th = c.th + beta1; beta1 = 0; c.spin = 0;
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
        // sim.js:466-468
        c.deploy = false;
        c.aLat = aLat;
        c.aLon = dt > 0 ? (v1 - v) / dt : 0.0;
        c.slip = slipVal;
        c.mu = mu;
        c.gripUse = Math.Min(G1_grip_use_cap, Hypot(aReq, aD) / mu);
    }

    static double Hypot(double a, double b) { return Math.Sqrt(a * a + b * b); }

    // ══════════════════════════════════════════════════════════
    //  JSON parser (reuse from FnParityProbe pattern)
    // ══════════════════════════════════════════════════════════
    static List<Dictionary<string, object>> ParseJsonArray(string json)
    {
        var list = new List<Dictionary<string, object>>();
        int pos = 0; SkipWS(json, ref pos); Expect(json, ref pos, '['); SkipWS(json, ref pos);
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
            object val = ParseValue(json, ref pos); d[key] = val; SkipWS(json, ref pos);
        }
        Expect(json, ref pos, '}'); return d;
    }
    static object ParseValue(string json, ref int pos)
    {
        SkipWS(json, ref pos);
        if (pos >= json.Length) throw new Exception("Unexpected end");
        char ch = json[pos];
        if (ch == '"') return ParseString(json, ref pos);
        if (ch == '{') return ParseObject(json, ref pos);
        if (ch == '[') { var arr = new List<object>(); pos++; SkipWS(json, ref pos); while (pos < json.Length && json[pos] != ']') { if (arr.Count > 0) { Expect(json, ref pos, ','); SkipWS(json, ref pos); } arr.Add(ParseValue(json, ref pos)); SkipWS(json, ref pos); } Expect(json, ref pos, ']'); return arr; }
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
        while (pos < json.Length && json[pos] != '"')
        { if (json[pos] == '\\') { pos++; sb2.Append(json[pos]); pos++; } else { sb2.Append(json[pos]); pos++; } }
        Expect(json, ref pos, '"'); return sb2.ToString();
    }
    static void SkipWS(string json, ref int pos) { while (pos < json.Length && char.IsWhiteSpace(json[pos])) pos++; }
    static void Expect(string json, ref int pos, char c)
    { if (pos >= json.Length || json[pos] != c) throw new Exception($"Expected '{c}' at {pos}"); pos++; }

    static double GetD(Dictionary<string, object> d, string key)
    { object v = d[key]; if (v == null) return double.NaN; return (double)v; }
    static bool GetB(Dictionary<string, object> d, string key)
    { return (bool)d[key]; }
    static string GetS(Dictionary<string, object> d, string key)
    { return (string)d[key]; }

    // ══════════════════════════════════════════════════════════
    //  Main
    // ══════════════════════════════════════════════════════════
    static readonly string[] FIELDS = { "x", "y", "th", "delta", "v", "out", "kerb", "draft", "wear", "boost", "ers", "deploy", "beta", "spin", "ur", "aLat", "aLon", "slip", "mu", "gripUse" };

    [MenuItem("Q18/T008 StepTickProbe")]
    public static void Run()
    {
        string root = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "..", "..", "html", "qa", "expect"));
        string json = File.ReadAllText(Path.Combine(root, "step1tick.json"));
        var cases = ParseJsonArray(json);
        Debug.Log($"[StepTick] loaded {cases.Count} cases");

        var sb = new StringBuilder();
        sb.AppendLine("=== T-008 StepTickProbe ===");
        const double TOL = 1e-12;
        const double dt = 1.0 / 120.0;

        // Per-field tracking
        var maxDiff = new Dictionary<string, double>();
        var maxIdx = new Dictionary<string, int>();
        var failCount = new Dictionary<string, int>();
        foreach (var fld in FIELDS) { maxDiff[fld] = 0; maxIdx[fld] = -1; failCount[fld] = 0; }

        int totalFails = 0;
        var failDetails = new List<string>();

        foreach (var cas in cases)
        {
            int idx = (int)GetD(cas, "i");
            var ctrl = (Dictionary<string, object>)cas["ctrl"];
            var before = (Dictionary<string, object>)cas["before"];
            var after = (Dictionary<string, object>)cas["after"];

            double ctrl_r = GetD(ctrl, "r");
            string ctrl_pedal = GetS(ctrl, "pedal");

            // Restore initial state
            var c = new CarState();
            c.x = GetD(before, "x");
            c.y = GetD(before, "y");
            c.th = GetD(before, "th");
            c.delta = GetD(before, "delta");
            c.v = GetD(before, "v");
            c.@out = GetD(before, "out");
            c.kerb = GetD(before, "kerb");
            c.draft = GetD(before, "draft");
            c.wear = GetD(before, "wear");
            c.boost = GetD(before, "boost");
            c.ers = GetD(before, "ers");
            c.deploy = GetB(before, "deploy");
            c.beta = GetD(before, "beta");
            c.spin = (int)GetD(before, "spin");
            c.ur = GetD(before, "ur");
            c.aLat = GetD(before, "aLat");
            c.aLon = GetD(before, "aLon");
            c.slip = GetD(before, "slip");
            c.mu = GetD(before, "mu");
            c.gripUse = GetD(before, "gripUse");

            // Run 1 tick
            CarStepG1(c, ctrl_r, ref ctrl_pedal, dt);

            // Compare each field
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
                if (diff > maxDiff[fld]) { maxDiff[fld] = diff; maxIdx[fld] = idx; }
                if (diff > TOL)
                {
                    failCount[fld]++;
                    totalFails++;
                    if (failDetails.Count < 50) // cap details
                        failDetails.Add($"  FAIL i={idx} {fld}: expected={expected:R} actual={actual:R} diff={diff:E6}");
                }
            }
        }

        // Summary per field
        foreach (var fld in FIELDS)
            sb.AppendLine($"{fld,10}: maxDiff={maxDiff[fld]:E6} @i={maxIdx[fld],3} fails={failCount[fld]}");

        sb.AppendLine($"TOTAL: {cases.Count} cases × {FIELDS.Length} fields = {cases.Count * FIELDS.Length} checks, fails={totalFails}");
        sb.AppendLine(totalFails == 0 ? "VERDICT: ALL ≤ 1e-12" : "VERDICT: SOME EXCEED 1e-12");

        if (failDetails.Count > 0)
        {
            sb.AppendLine("--- fail details (first 50) ---");
            foreach (var d in failDetails) sb.AppendLine(d);
        }

        string report = sb.ToString();
        Debug.Log(report);

        string reportPath = Path.Combine(root, "..", "t008_step1tick.txt");
        File.WriteAllText(reportPath, report);
        Debug.Log($"[StepTick] report: {reportPath}");

        EditorApplication.Exit(totalFails > 0 ? 1 : 0);
    }
}
