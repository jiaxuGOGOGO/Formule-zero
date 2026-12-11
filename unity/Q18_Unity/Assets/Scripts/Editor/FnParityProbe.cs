/*  T-007 · FnParityProbe
 *  读取 qa/expect/*.json，在 C# 侧重跑同样输入，逐字段比对。
 *  判据：|diff| ≤ 1e-12，有一个超就报出来。
 *  Usage: Unity -batchmode -executeMethod FnParityProbe.Run -logFile -
 */
using UnityEngine;
using UnityEditor;
using System;
using System.IO;
using System.Text;
using System.Collections.Generic;

public static class FnParityProbe
{
    // ── 四个纯函数（逐行对应 HTML）──

    // 1. rearBudget — sim.js:168
    //    SLIDE: wear_rear=0.15, wear_from=0.4; TYRE_CUR.wear_rear=undefined → 用 SLIDE 值
    const double SL_wear_rear = 0.15;
    const double SL_wear_from = 0.4;
    static double RearBudget(double rear_k_or_nan, double wear)
    {
        double rear_k = double.IsNaN(rear_k_or_nan) ? 1.02 : rear_k_or_nan;
        double wr = Math.Max(0.0, ((wear > 0 ? wear : 0.0) - SL_wear_from) / (1.0 - SL_wear_from));
        // TYRE_CUR.wear_rear is undefined in default config → use SLIDE value
        return rear_k * (1.0 - SL_wear_rear * wr);
    }

    // 2. tractionCap — sim.js:173-180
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

    // 3. frictionCircle — sim.js:401-403
    static void FrictionCircle(double mu, double aTyre, double absD,
        out double latCap, out double f, out double slip, out bool over)
    {
        latCap = Math.Sqrt(Math.Max(0.0, mu * mu - aTyre * aTyre));
        over = absD > latCap;
        f = over ? latCap / absD : 1.0;
        slip = over ? (absD - latCap) / mu : 0.0;
    }

    // 4. tyreFactor — config.js:249（默认 TYRE 曲线，无 pts）
    //    lin=0.06, cliff_at=0.6, cliff=0.3, cliff_pow=1.6
    const double T_lin = 0.06;
    const double T_cliff_at = 0.6;
    const double T_cliff = 0.3;
    const double T_cliff_pow = 1.6;
    static double TyreFactor(double w)
    {
        double x = Math.Max(0.0, Math.Min(1.0, w));
        double fv = 1.0 - T_lin * x;
        if (x > T_cliff_at)
            fv -= T_cliff * Math.Pow((x - T_cliff_at) / (1.0 - T_cliff_at), T_cliff_pow);
        return fv;
    }

    // ── Minimal JSON parser (no external dependency) ──

    // Parse a JSON array of objects; returns list of raw dictionaries
    static List<Dictionary<string, object>> ParseJsonArray(string json)
    {
        var list = new List<Dictionary<string, object>>();
        int pos = 0;
        SkipWS(json, ref pos);
        Expect(json, ref pos, '[');
        SkipWS(json, ref pos);
        while (pos < json.Length && json[pos] != ']')
        {
            if (list.Count > 0) { Expect(json, ref pos, ','); SkipWS(json, ref pos); }
            list.Add(ParseObject(json, ref pos));
            SkipWS(json, ref pos);
        }
        Expect(json, ref pos, ']');
        return list;
    }

    static Dictionary<string, object> ParseObject(string json, ref int pos)
    {
        var d = new Dictionary<string, object>();
        SkipWS(json, ref pos);
        Expect(json, ref pos, '{');
        SkipWS(json, ref pos);
        bool first = true;
        while (pos < json.Length && json[pos] != '}')
        {
            if (!first) { Expect(json, ref pos, ','); SkipWS(json, ref pos); }
            first = false;
            string key = ParseString(json, ref pos);
            SkipWS(json, ref pos);
            Expect(json, ref pos, ':');
            SkipWS(json, ref pos);
            object val = ParseValue(json, ref pos);
            d[key] = val;
            SkipWS(json, ref pos);
        }
        Expect(json, ref pos, '}');
        return d;
    }

    static object ParseValue(string json, ref int pos)
    {
        SkipWS(json, ref pos);
        if (pos >= json.Length) throw new Exception("Unexpected end");
        char c = json[pos];
        if (c == '"') return ParseString(json, ref pos);
        if (c == '{') return ParseObject(json, ref pos);
        if (c == '[')
        {
            var arr = new List<object>();
            pos++;
            SkipWS(json, ref pos);
            while (pos < json.Length && json[pos] != ']')
            {
                if (arr.Count > 0) { Expect(json, ref pos, ','); SkipWS(json, ref pos); }
                arr.Add(ParseValue(json, ref pos));
                SkipWS(json, ref pos);
            }
            Expect(json, ref pos, ']');
            return arr;
        }
        if (c == 't') { pos += 4; return true; }
        if (c == 'f') { pos += 5; return false; }
        if (c == 'n') { pos += 4; return null; }
        // number
        int start = pos;
        while (pos < json.Length && "0123456789eE+-.".IndexOf(json[pos]) >= 0) pos++;
        string s = json.Substring(start, pos - start);
        return double.Parse(s, System.Globalization.CultureInfo.InvariantCulture);
    }

    static string ParseString(string json, ref int pos)
    {
        Expect(json, ref pos, '"');
        var sb = new StringBuilder();
        while (pos < json.Length && json[pos] != '"')
        {
            if (json[pos] == '\\') { pos++; sb.Append(json[pos]); pos++; }
            else { sb.Append(json[pos]); pos++; }
        }
        Expect(json, ref pos, '"');
        return sb.ToString();
    }

    static void SkipWS(string json, ref int pos) { while (pos < json.Length && char.IsWhiteSpace(json[pos])) pos++; }
    static void Expect(string json, ref int pos, char c)
    {
        if (pos >= json.Length || json[pos] != c) throw new Exception($"Expected '{c}' at {pos}, got '{(pos < json.Length ? json[pos].ToString() : "EOF")}'");
        pos++;
    }

    static double GetDouble(Dictionary<string, object> d, string key)
    {
        object v = d[key];
        if (v == null) return double.NaN;
        return (double)v;
    }

    static bool GetBool(Dictionary<string, object> d, string key)
    {
        return (bool)d[key];
    }

    // ── Main ──
    [MenuItem("Q18/T007 FnParityProbe")]
    public static void Run()
    {
        string root = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "..", "..", "html", "qa", "expect"));
        Debug.Log($"[FnParity] expect dir: {root}");
        var sb = new StringBuilder();
        sb.AppendLine("=== T-007 FnParityProbe ===");
        int totalFail = 0;
        const double TOL = 1e-12;

        // 1. rearBudget
        {
            string json = File.ReadAllText(Path.Combine(root, "rearBudget.json"));
            var cases = ParseJsonArray(json);
            double maxDiff = 0; int maxIdx = -1; int fails = 0;
            foreach (var c in cases)
            {
                int idx = (int)GetDouble(c, "i");
                var inp = (Dictionary<string, object>)c["input"];
                double rear_k_or_nan = GetDouble(inp, "rear_k");
                double wear = GetDouble(inp, "wear");
                double expected = GetDouble(c, "output");
                double actual = RearBudget(rear_k_or_nan, wear);
                double diff = Math.Abs(actual - expected);
                if (diff > maxDiff) { maxDiff = diff; maxIdx = idx; }
                if (diff > TOL) fails++;
            }
            sb.AppendLine($"rearBudget: n={cases.Count} maxDiff={maxDiff:E6} @i={maxIdx} fails={fails}");
            totalFail += fails;
        }

        // 2. tractionCap
        {
            string json = File.ReadAllText(Path.Combine(root, "tractionCap.json"));
            var cases = ParseJsonArray(json);
            double maxDiff = 0; int maxIdx = -1; int fails = 0;
            foreach (var c in cases)
            {
                int idx = (int)GetDouble(c, "i");
                var inp = (Dictionary<string, object>)c["input"];
                double mu = GetDouble(inp, "mu");
                double absD = GetDouble(inp, "absD");
                double rb = GetDouble(inp, "rb");
                double dk = GetDouble(inp, "dk");
                double urCap = GetDouble(inp, "urCap");
                double expected = GetDouble(c, "output");
                double actual = TractionCap(mu, absD, rb, dk, urCap);
                double diff = Math.Abs(actual - expected);
                // Handle Infinity: if both are Infinity, diff is NaN → treat as 0
                if (double.IsPositiveInfinity(expected) && double.IsPositiveInfinity(actual)) diff = 0;
                if (diff > maxDiff) { maxDiff = diff; maxIdx = idx; }
                if (diff > TOL) fails++;
            }
            sb.AppendLine($"tractionCap: n={cases.Count} maxDiff={maxDiff:E6} @i={maxIdx} fails={fails}");
            totalFail += fails;
        }

        // 3. frictionCircle
        {
            string json = File.ReadAllText(Path.Combine(root, "frictionCircle.json"));
            var cases = ParseJsonArray(json);
            double maxDiffAll = 0; int maxIdx = -1; int fails = 0;
            string worstField = "";
            foreach (var c in cases)
            {
                int idx = (int)GetDouble(c, "i");
                var inp = (Dictionary<string, object>)c["input"];
                double mu = GetDouble(inp, "mu");
                double aTyre = GetDouble(inp, "aTyre");
                double absD = GetDouble(inp, "absD");
                var exp = (Dictionary<string, object>)c["output"];
                double eLatCap = GetDouble(exp, "latCap");
                double eF = GetDouble(exp, "f");
                double eSlip = GetDouble(exp, "slip");
                bool eOver = GetBool(exp, "over");

                FrictionCircle(mu, aTyre, absD, out double aLatCap, out double aF, out double aSlip, out bool aOver);

                double d1 = Math.Abs(aLatCap - eLatCap);
                double d2 = Math.Abs(aF - eF);
                double d3 = Math.Abs(aSlip - eSlip);
                double d4 = (aOver == eOver) ? 0 : 1;

                double[] diffs = { d1, d2, d3, d4 };
                string[] names = { "latCap", "f", "slip", "over" };
                for (int j = 0; j < 4; j++)
                {
                    if (diffs[j] > maxDiffAll) { maxDiffAll = diffs[j]; maxIdx = idx; worstField = names[j]; }
                    if (diffs[j] > TOL) fails++;
                }
            }
            sb.AppendLine($"frictionCircle: n={cases.Count} maxDiff={maxDiffAll:E6} field={worstField} @i={maxIdx} fails={fails}");
            totalFail += fails;
        }

        // 4. tyreFactor
        {
            string json = File.ReadAllText(Path.Combine(root, "tyreFactor.json"));
            var cases = ParseJsonArray(json);
            double maxDiff = 0; int maxIdx = -1; int fails = 0;
            foreach (var c in cases)
            {
                int idx = (int)GetDouble(c, "i");
                var inp = (Dictionary<string, object>)c["input"];
                double w = GetDouble(inp, "w");
                double expected = GetDouble(c, "output");
                double actual = TyreFactor(w);
                double diff = Math.Abs(actual - expected);
                if (diff > maxDiff) { maxDiff = diff; maxIdx = idx; }
                if (diff > TOL) fails++;
            }
            sb.AppendLine($"tyreFactor: n={cases.Count} maxDiff={maxDiff:E6} @i={maxIdx} fails={fails}");
            totalFail += fails;
        }

        sb.AppendLine($"TOTAL: 4 functions × 200 cases = 800 checks, fails={totalFail}");
        sb.AppendLine(totalFail == 0 ? "VERDICT: ALL ≤ 1e-12" : "VERDICT: SOME EXCEED 1e-12");

        string report = sb.ToString();
        Debug.Log(report);

        // Write report to file
        string reportPath = Path.Combine(root, "..", "t007_parity.txt");
        File.WriteAllText(reportPath, report);
        Debug.Log($"[FnParity] report written to {reportPath}");

        EditorApplication.Exit(totalFail > 0 ? 1 : 0);
    }
}
