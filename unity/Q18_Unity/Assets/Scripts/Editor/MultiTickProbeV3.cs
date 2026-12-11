/*  T-010 · MultiTickProbeV3
 *  参考来自真引擎：T-004 的 t004_state_run1.jsonl (600 tick)。
 *  C# 侧从同一初始状态连续跑 600 tick carStepG1（核心路径 + 真引擎 P.P 参数），
 *  每 tick 读取 T-004 的 pedal/ctrlR 作为输入，逐 tick 比对 20 字段。
 *  报出第一处分歧。
 *
 *  已启用的子系统：（通过真引擎 P.P 参数反映）
 *    - 参数值与默认 G1_CAR 不同（power=149.2, v_rev=36, etc）
 *    - q13Tyre: 无法在 C# 侧复现温度模型 → tyreGrip 仍走 tyreFactor(wear)
 *    - energy: en 层的 power_k/deploy/harvest → 不实现（dW=0 for most ticks）
 *    - turbo: P.turbo=0, 跳过
 *    - ers: P.ers_cap=0, 跳过
 *
 *  Usage: Unity -batchmode -executeMethod MultiTickProbeV3.Run -logFile -
 */
using UnityEngine;
using UnityEditor;
using System;
using System.IO;
using System.Text;
using System.Collections.Generic;

public static class MultiTickProbeV3
{
    // Constants (same as MultiTickProbe)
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

    // True engine P.P params (from t010 snapshot)
    const double P_wheelbase = 1.0;
    static readonly double P_delta_max_rad = Math.Atan(0.5); // 0.4636...
    const double P_t_build_s = 0.15;
    const double P_grip = 10.0;
    const double P_wear_rate = 1.15;
    const double P_downforce_k = 0.030675;
    const double P_drag_k = 0.003672000000000001;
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
    }

    static double TyreFactor(double w)
    {
        double x = Math.Max(0.0, Math.Min(1.0, w));
        double fv = 1.0 - T_lin * x;
        if (x > T_cliff_at) fv -= T_cliff * Math.Pow((x - T_cliff_at) / (1.0 - T_cliff_at), T_cliff_pow);
        return fv;
    }
    static double RearBudget(double wear)
    {
        double wr = Math.Max(0.0, (wear - SL_wear_from) / (1.0 - SL_wear_from));
        return P_rear_k * (1.0 - SL_wear_rear * wr);
    }
    static double Hypot(double a, double b) { return Math.Sqrt(a * a + b * b); }

    static void CarStepG1(CarState c, double ctrl_r, ref string pedal, double dt)
    {
        double beta0 = c.beta, spin = c.spin;
        double sb = Math.Min(1.0, Math.Abs(beta0) / SL_beta_ref);
        if (spin != 0) { ctrl_r = 0; pedal = "coast"; }
        double dmax = P_delta_max_rad, rate = dmax / P_t_build_s;
        double target = ctrl_r * dmax;
        double dd = target - c.delta;
        double lim = rate * dt;
        c.delta = Math.Abs(dd) <= lim ? target : c.delta + (dd > 0 ? lim : -lim);

        double v = c.v;
        double kb = Math.Min(c.kerb, c.@out);
        double n4 = ((c.@out - kb) * P_grass_pen + kb * P_kerb_pen) / 4.0;
        bool thr = pedal == "throttle";
        double draft = c.draft;
        double dirty = draft;

        double tyreG = TyreFactor(c.wear);
        double mu = P_grip * (1.0 - (1.0 - S_grass_grip) * n4) * tyreG
                   + P_downforce_k * v * v * (1.0 - DIRTY_loss * dirty);

        double A = P_accel_max * P_gear, Wp = P_power;
        double vRev = P_v_rev;
        double tanD = Math.Tan(c.delta + SL_steer_couple * beta0);
        double aD = v * v * tanD / P_wheelbase;
        double absD = Math.Abs(aD);

        double rb = RearBudget(c.wear) - P_kerb_rear * Math.Min(1.0, kb / 2.0);
        rb = Math.Max(0.3, rb * (1.0 - SL_slide_drop * sb));
        double dk = P_diff_k;

        double aReq;
        if (thr)
            aReq = Math.Min(A, Wp / Math.Max(v, P_v_eps)) * Math.Max(0.0, Math.Min(1.0, (vRev - v) / P_rev_fade));
        else if (pedal == "brake")
            aReq = v > 0 ? -P_brake_max : 0.0;
        else
            aReq = v > 0 ? -P_decel_coast : 0.0;

        double aTyre = Math.Max(-mu, Math.Min(mu, aReq));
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

        double resist = v > 0 ? (P_drag_k * v * v * (1.0 - Math.Min(0.6, DRAFT_max_reduction * P_draft_gain * draft))) + P_roll
            + S_grass_roll * Math.Min(1.0, v / S_grass_ramp_v) * n4 + S_grass_lin * v * n4
            + P_scrub_k * slipC + SL_scrub * sb + (spin != 0 ? SL_spin_decel : 0.0) : 0.0;

        double v1 = Math.Max(0.0, v + (aTyre - resist) * dt);
        c.v = v1;
        c.th = c.th + v1 / P_wheelbase * tanD * f * (1.0 - SL_lat_loss * sb) * dt;
        c.x = c.x + v1 * Math.Cos(c.th) * dt;
        c.y = c.y + v1 * Math.Sin(c.th) * dt;

        double dirtyW = dirty > 0 && mu > 0 ? 1.0 + DIRTY_wear * dirty * Math.Min(1.0, Math.Abs(aLat) / (0.5 * mu)) : 1.0;
        double bwear = pedal == "brake" && P_brake_wear != 0 ? P_brake_wear : 1.0;
        c.wear = Math.Min(1.0, c.wear + P_wear_rate * dirtyW
            * (bwear * (W_k_force * Hypot(aTyre, aLat) + W_k_slip * slipC) + SL_k_wear * sb) * dt);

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
        c.deploy = false;
        c.aLat = aLat; c.aLon = dt > 0 ? (v1 - v) / dt : 0.0;
        c.slip = slipVal; c.mu = mu;
        c.gripUse = mu > 0 ? Math.Min(G1_grip_use_cap, Hypot(aReq, aD) / mu) : 0;
    }

    // JSON helpers
    static List<string> ReadJSONL(string path)
    {
        var lines = new List<string>();
        foreach (var line in File.ReadAllLines(path))
            if (!string.IsNullOrWhiteSpace(line)) lines.Add(line);
        return lines;
    }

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
        while (json[pos] != '}')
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
        SkipWS(json, ref pos); char ch = json[pos];
        if (ch == '"') return ParseString(json, ref pos);
        if (ch == '{') return ParseObject(json, ref pos);
        if (ch == '[') { var arr = new List<object>(); pos++; SkipWS(json, ref pos); while (json[pos] != ']') { if (arr.Count > 0) { Expect(json, ref pos, ','); SkipWS(json, ref pos); } arr.Add(ParseValue(json, ref pos)); SkipWS(json, ref pos); } Expect(json, ref pos, ']'); return arr; }
        if (ch == 't') { pos += 4; return true; } if (ch == 'f') { pos += 5; return false; } if (ch == 'n') { pos += 4; return null; }
        int start = pos; while (pos < json.Length && "0123456789eE+-.".IndexOf(json[pos]) >= 0) pos++;
        return double.Parse(json.Substring(start, pos - start), System.Globalization.CultureInfo.InvariantCulture);
    }
    static string ParseString(string json, ref int pos)
    {
        Expect(json, ref pos, '"'); var sb2 = new StringBuilder();
        while (json[pos] != '"') { if (json[pos] == '\\') { pos++; sb2.Append(json[pos]); pos++; } else { sb2.Append(json[pos]); pos++; } }
        Expect(json, ref pos, '"'); return sb2.ToString();
    }
    static void SkipWS(string json, ref int pos) { while (pos < json.Length && char.IsWhiteSpace(json[pos])) pos++; }
    static void Expect(string json, ref int pos, char c) { if (json[pos] != c) throw new Exception($"Expected '{c}' at {pos}"); pos++; }
    static double GetD(Dictionary<string, object> d, string key, double def = 0)
    { if (!d.ContainsKey(key)) return def; var v = d[key]; if (v == null) return def; return (double)v; }
    static string GetS(Dictionary<string, object> d, string key) { return (string)d[key]; }

    static readonly string[] FIELDS = { "x", "y", "th", "delta", "v", "out", "kerb", "draft", "wear", "boost", "ers", "deploy", "beta", "spin", "ur", "aLat", "aLon", "slip", "mu", "gripUse" };

    [MenuItem("Q18/T010 MultiTickProbeV3")]
    public static void Run()
    {
        string qaDir = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "..", "..", "html", "qa"));
        var refLines = ReadJSONL(Path.Combine(qaDir, "t004_state_run1.jsonl"));
        Debug.Log($"[V3] loaded {refLines.Count} reference ticks");

        var sb = new StringBuilder();
        sb.AppendLine("=== T-010 MultiTickProbeV3 (true engine ref) ===");
        sb.AppendLine("C# core path (no q13Tyre, no energy, no sa, no tc) vs T-004 true engine");
        sb.AppendLine($"True P.P: grip={P_grip} power={P_power} accel_max={P_accel_max} v_rev={P_v_rev} downforce_k={P_downforce_k} drag_k={P_drag_k} wear_rate={P_wear_rate}");
        sb.AppendLine("Not enabled: q13Tyre (temperature model), energy (deploy/harvest), ctrl.sa (speed-sensitive steering), ctrl.tc (traction control)");
        sb.AppendLine();
        const double dt = 1.0 / 120.0;

        // Initial state from T-004 tick 0 reference (before carStepG1)
        // T-004 tick 0 output: x=15, y=0, th=0, delta=0, v=0, all 0
        var c = new CarState { x = 15, y = 0, th = 0, delta = 0, v = 0,
            @out = 0, kerb = 0, draft = 0, wear = 0, boost = 0, ers = 0,
            deploy = false, beta = 0, spin = 0,
            ur = 0, aLat = 0, aLon = 0, slip = 0, mu = 0, gripUse = 0 };

        var maxDiff = new Dictionary<string, double>();
        var maxIdx = new Dictionary<string, int>();
        foreach (var fld in FIELDS) { maxDiff[fld] = 0; maxIdx[fld] = -1; }

        int firstDivTick = -1;
        string firstDivField = "";
        double firstDivExp = 0, firstDivAct = 0, firstDivDiff = 0;
        int totalFails = 0;
        const double TOL = 1e-12;

        // First 10 tick table
        var table = new List<string>();

        for (int tick = 0; tick < refLines.Count; tick++)
        {
            var refState = ParseObj(refLines[tick]);
            string pedal = GetS(refState, "pedal");
            double ctrlR = GetD(refState, "ctrlR");

            // Run carStepG1
            CarStepG1(c, ctrlR, ref pedal, dt);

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
                    expected = GetD(refState, fld);
                    actual = fld switch
                    {
                        "x" => c.x, "y" => c.y, "th" => c.th, "delta" => c.delta, "v" => c.v,
                        "out" => c.@out, "kerb" => c.kerb, "draft" => c.draft, "wear" => c.wear,
                        "boost" => c.boost, "ers" => c.ers, "beta" => c.beta, "spin" => c.spin,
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

                if (tick < 10)
                    table.Add($"{tick,5} {fld,10} {expected,22:R} {actual,22:R} {diff,12:E4}");
            }
        }

        sb.AppendLine("--- FIRST DIVERGENCE ---");
        if (firstDivTick < 0)
            sb.AppendLine("600 ticks: NO divergence (all ≤ 1e-12)");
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

        sb.AppendLine($"\nTOTAL: {refLines.Count} ticks × {FIELDS.Length} fields, fails={totalFails}");

        sb.AppendLine();
        sb.AppendLine("--- FIRST 10 TICKS ---");
        sb.AppendLine($"{"tick",5} {"field",10} {"TRUE",22} {"C#",22} {"diff",12}");
        sb.AppendLine(new string('-', 75));
        foreach (var l in table) sb.AppendLine(l);

        string report = sb.ToString();
        Debug.Log(report);
        string reportPath = Path.Combine(qaDir, "t010_v3.txt");
        File.WriteAllText(reportPath, report);
        Debug.Log($"[V3] report: {reportPath}");
        EditorApplication.Exit(0); // always exit 0, we just report
    }
}
