/*  T-022 ① kapAt 对齐检查（C# 自建赛道 → E.kap → kapAt，对 JS 基准逐位比）
 *  基准文件 html/qa/expect/t022_kap_dense.json 只作"期望值"，不作输入：
 *    - kap[]  : JS 的 E.kap(Float32Array) 逐元素
 *    - pts[]  : [s, kapAt(E,s)] 3734 个点（全圈 0.37 m 网格 + prim 边界 ±1e-9/±0.5 + 整数/半整数样本点）
 *  比对口径：Int64 位比较（NaN 与 NaN 视为同位）。
 *  Usage: Unity -batchmode -executeMethod T022KapCheck.Run
 */
using UnityEngine;
using UnityEditor;
using System;
using System.IO;
using System.Text;
using System.Collections.Generic;

public static class T022KapCheck
{
    static string Hex(double v) { return BitConverter.DoubleToInt64Bits(v).ToString("x16"); }
    static string Hex(float v) { return BitConverter.ToInt32(BitConverter.GetBytes(v), 0).ToString("x8"); }

    public static void Run()
    {
        string qaDir = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "..", "..", "html", "qa"));
        string text = File.ReadAllText(Path.Combine(qaDir, "expect", "t022_kap_dense.json"));
        var root = T022Json.Parse(text) as Dictionary<string, object>;
        var sb = new StringBuilder();
        sb.AppendLine("=== T-022 ① kapAt 对齐（C# 自建 loopGP → E.kap → kapAt  vs  JS 引擎真实 S.env）===");
        sb.AppendLine("编号说明：本表不涉及 tick；s 为沿赛道弧长(m)。");

        T022Track.Init();
        sb.AppendLine($"C# TOTAL = {T022Track.TOTAL:R}  N = {T022Track.N}  prims = {T022Track.Prims.Length}");
        foreach (var p in T022Track.Prims) sb.AppendLine($"  {p.id,-4} {p.kind} s0={p.s0:R} s1={p.s1:R} len={p.length:R}");

        // 0) prim 几何量逐位（x0 y0 th0 s0 s1 length x1 y1 th1 tx ty cx cy alpha0 R sg ang）
        {
            var pr = T022Json.Parse(File.ReadAllText(Path.Combine(qaDir, "expect", "t022_prims.json"))) as Dictionary<string, object>;
            var rows = (List<object>)pr["prims"];
            int badP = 0; string firstP = ""; int cmp = 0;
            for (int i = 0; i < rows.Count; i++)
            {
                var d = (Dictionary<string, object>)rows[i]; var p = T022Track.Prims[i];
                string[] names = { "x0", "y0", "th0", "s0", "s1", "length", "x1", "y1", "th1", "tx", "ty", "cx", "cy", "alpha0", "R", "sg", "ang" };
                double[] cs = { p.x0, p.y0, p.th0, p.s0, p.s1, p.length, p.x1, p.y1, p.th1, p.tx, p.ty, p.cx, p.cy, p.alpha0, p.R, p.sg, p.ang };
                for (int k = 0; k < names.Length; k++)
                {
                    if (d[names[k]] == null) continue;           // JS 里该 prim 没有这个量（S 无 R/cx..., A 无 tx/ty）
                    cmp++;
                    double js = (double)d[names[k]];
                    if (BitConverter.DoubleToInt64Bits(cs[k]) != BitConverter.DoubleToInt64Bits(js)) { badP++; if (firstP == "") firstP = p.id + "." + names[k] + " C#=" + cs[k].ToString("R") + " [" + Hex(cs[k]) + "] JS=" + js.ToString("R") + " [" + Hex(js) + "]"; }
                }
            }
            sb.AppendLine("[prim 几何量逐位] 比较 " + cmp + " 个量, 不同 " + badP + " " + (badP > 0 ? "首个: " + firstP : "") + "   LibmSinCos.FallbackCount=" + LibmSinCos.FallbackCount);
        }
        // 1) E.kap 逐元素
        var kapJs = (List<object>)root["kap"];
        int n = (int)(double)root["n"];
        int badK = 0; string firstBadK = "";
        if (n != T022Track.N) { sb.AppendLine($"!! N 不同: JS={n} C#={T022Track.N}"); badK = -1; }
        else
        {
            for (int i = 0; i < n; i++)
            {
                float jsv = (float)(double)kapJs[i];          // JS Float32 值 -> 经 double 无损回到 float
                float csv = T022Track.Kap[i];
                if (BitConverter.ToInt32(BitConverter.GetBytes(jsv), 0) != BitConverter.ToInt32(BitConverter.GetBytes(csv), 0))
                {
                    badK++;
                    if (firstBadK == "") firstBadK = $"i={i} C#={csv:R} [{Hex(csv)}] JS={jsv:R} [{Hex(jsv)}]";
                }
            }
        }
        sb.AppendLine($"[E.kap 逐元素 float32 位比] 不同 {badK} / {n} {(badK > 0 ? "首个: " + firstBadK : "")}");

        // 2) kapAt 逐点
        var pts = (List<object>)root["pts"];
        int bad = 0, nz = 0, nanJs = 0; string firstBad = "";
        double maxUlp = 0;
        for (int q = 0; q < pts.Count; q++)
        {
            var pr = (List<object>)pts[q];
            double s = (double)pr[0];
            double jsv = pr[1] == null ? double.NaN : (double)pr[1];
            double cs = T022Track.KapAt(s);
            if (jsv != 0) nz++;
            if (double.IsNaN(jsv)) nanJs++;
            long a = BitConverter.DoubleToInt64Bits(cs), b = BitConverter.DoubleToInt64Bits(jsv);
            bool same = a == b || (double.IsNaN(cs) && double.IsNaN(jsv));
            if (!same)
            {
                bad++;
                if (firstBad == "") firstBad = $"s={s:R} C#={cs:R} [{Hex(cs)}] JS={jsv:R} [{Hex(jsv)}] ulp={Math.Abs(a - b)}";
                maxUlp = Math.Max(maxUlp, Math.Abs((double)(a - b)));
            }
        }
        sb.AppendLine($"[kapAt 逐点位比] 点数 {pts.Count}（JS 非零 {nz}，JS 为 NaN/undefined {nanJs}）  不同 {bad}  最大 ulp 距离 {maxUlp} {(bad > 0 ? "首个: " + firstBad : "")}");
        sb.AppendLine(bad == 0 && badK == 0 ? "RESULT: kapAt 全部逐位同" : "RESULT: kapAt 不全同");
        string report = sb.ToString();
        Debug.Log(report);
        File.WriteAllText(Path.Combine(qaDir, "t022_kap.txt"), report);
        EditorApplication.Exit(0);
    }
}

// 极简 JSON（只需 数组/对象/数字/字符串/null）。数字用 T022Num.ExactParse，不用 double.Parse。
public static class T022Json
{
    public static object Parse(string s) { int p = 0; return Val(s, ref p); }
    static void WS(string s, ref int p) { while (p < s.Length && char.IsWhiteSpace(s[p])) p++; }
    static object Val(string s, ref int p)
    {
        WS(s, ref p);
        char c = s[p];
        if (c == '{') { p++; var d = new Dictionary<string, object>(); WS(s, ref p);
            while (s[p] != '}') { WS(s, ref p); string k = Str(s, ref p); WS(s, ref p); p++; d[k] = Val(s, ref p); WS(s, ref p); if (s[p] == ',') p++; WS(s, ref p); }
            p++; return d; }
        if (c == '[') { p++; var l = new List<object>(); WS(s, ref p);
            while (s[p] != ']') { l.Add(Val(s, ref p)); WS(s, ref p); if (s[p] == ',') p++; WS(s, ref p); }
            p++; return l; }
        if (c == '"') return Str(s, ref p);
        if (c == 't') { p += 4; return true; }
        if (c == 'f') { p += 5; return false; }
        if (c == 'n') { p += 4; return null; }
        int st = p; while (p < s.Length && "0123456789eE+-.".IndexOf(s[p]) >= 0) p++;
        return T022Num.ExactParse(s.Substring(st, p - st));
    }
    static string Str(string s, ref int p)
    {
        p++; var sb = new StringBuilder();
        while (s[p] != '"') { if (s[p] == '\\') { p++; sb.Append(s[p]); p++; } else { sb.Append(s[p]); p++; } }
        p++; return sb.ToString();
    }
}
