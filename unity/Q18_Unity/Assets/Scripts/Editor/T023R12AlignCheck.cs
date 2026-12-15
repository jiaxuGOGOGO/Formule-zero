/*  T-023 step A（诊断，不接物理）：T023R12 的 u / hook / gk / vAhead / guard / ol / olT / r11Lock / r12Scrub / r12ShedK
 *  与真引擎每 tick 的值逐位比（t023_r12trace.jsonl，16 位十六进制）。
 *
 *  喂入说明（只在本诊断里，交付配置不喂）：每 tick 的输入 s、v、tyreGripK、axle7.front 取自 JS 记录。
 *  状态量 S.u / S.ol / S.olT 由 C# 自己逐 tick 推进（不被 JS 覆盖）。
 *  W / S 键由 t023_input.jsonl 的键事件在 C# 里重建（与 V6 相同：tick N 的事件在第 N+1 次 advance 之前生效）。
 *  playerCtl(N) 在第 N+1 次 advance 的 _onGrid 里调用；FIRST_PLAYERCTL_TICK = 6（tick 0-5 未调用，系数取默认）。 */
using UnityEngine; using UnityEditor; using System; using System.IO; using System.Text; using System.Collections.Generic; using System.Globalization;
public static class T023R12AlignCheck
{
    static long Hex64(string s) { return unchecked((long)ulong.Parse(s, NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture)); }
    static double D(Dictionary<string, object> r, string k) { return BitConverter.Int64BitsToDouble(Hex64((string)r[k])); }
    static double HexOf(string h) { return BitConverter.Int64BitsToDouble(Hex64(h)); }
    static string H(double d) { return BitConverter.DoubleToInt64Bits(d).ToString("x16"); }
    static string R17(double d) { return d.ToString("R", CultureInfo.InvariantCulture); }

    public static void Run()
    {
        string qaDir = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "..", "..", "html", "qa"));
        string tracePath = Path.Combine(qaDir, "expect", Environment.GetEnvironmentVariable("T023_TRACE") ?? "t023_r12trace.jsonl");
        string inputPath = Path.Combine(qaDir, Environment.GetEnvironmentVariable("T023_INPUT") ?? "t023_input.jsonl");
        string reportPath = Path.Combine(qaDir, Environment.GetEnvironmentVariable("T023_ALIGN_OUT") ?? "t023_r12align.txt");
        var trace = new List<Dictionary<string, object>>();
        foreach (var ln in File.ReadAllLines(tracePath)) if (!string.IsNullOrWhiteSpace(ln)) trace.Add((Dictionary<string, object>)T022Json.Parse(ln));
        // T-025: tow 环境量（可选）：T023_TOW=<expect 下的文件名>，缺省 = 无前车。
        string towName = Environment.GetEnvironmentVariable("T023_TOW");
        List<Dictionary<string, object>> tow = null;
        if (!string.IsNullOrEmpty(towName)) { tow = new List<Dictionary<string, object>>(); var tt = (List<object>)T022Json.Parse(File.ReadAllText(Path.Combine(qaDir, "expect", towName))); foreach (var o in tt) tow.Add((Dictionary<string, object>)o); }
        var keys = new List<Dictionary<string, object>>();
        foreach (var ln in File.ReadAllLines(inputPath)) if (!string.IsNullOrWhiteSpace(ln)) keys.Add((Dictionary<string, object>)T022Json.Parse(ln));

        T023R12.Init();
        var S = T023R12.NewState();
        const double h = 1.0 / 120.0;
        const int FIRST_PLAYERCTL_TICK = 6;
        int t45 = 0, t72 = 0, t1 = 0, dirA = 0, dirD = 0, dir0 = 0;   // T-025: steerTier / dir 覆盖（让这个检查自己证明 tiered 分支被走到）
        string[] F = { "u", "hook", "gk", "vAhead", "guard", "ol", "olT", "r11Lock", "r12Scrub", "r12GripK", "r12ShedK" };
        var bad = new Dictionary<string, int>(); var first = new Dictionary<string, string>();
        foreach (var f in F) bad[f] = 0;
        int held = 0, ev = 0, olNZ = 0, hookNZ = 0, guardT = 0, ticks = trace.Count;
        for (int tick = 0; tick < ticks; tick++)
        {
            while (ev < keys.Count && (int)(double)keys[ev]["tick"] == tick)
            {
                string type = (string)keys[ev]["type"], code = (string)keys[ev]["code"];
                int bit = (code == "KeyW" || code == "ArrowUp") ? 1 : (code == "KeyS" || code == "ArrowDown") ? 2 : (code == "KeyA" || code == "ArrowLeft") ? 4 : (code == "KeyD" || code == "ArrowRight") ? 8 : 0;
                if (type == "keydown") held |= bit; else held &= ~bit;
                ev++;
            }
            if (tick < FIRST_PLAYERCTL_TICK) continue;
            var t = trace[tick];
            double s = D(t, "cs"), v = D(t, "cv"), tyreGripK = D(t, "tyreGripK");
            S.axFront = D(t, "axF");                                     // 诊断喂入（step B 改为 C# 自算）
            bool W = (held & 1) != 0, Sk = (held & 2) != 0;
            // T-025: tow 环境量（q18_r12.js:80-82 的 ahead，真引擎导出）；T023_TOW 缺省 = 无前车（窗口 2..5 的 trace 前方 60 m 内本来就没有车）。c.lat 取 trace 的 cs 无关，这里用 trace 的 lat 字段（若无则 0）。
            bool hasAhead = tow != null && (double)tow[tick]["has"] != 0; double aG = hasAhead ? HexOf((string)tow[tick]["g"]) : 0, aL = hasAhead ? HexOf((string)tow[tick]["lat"]) : 0;
            T023R12.StepULaneAndHook(S, s, v, h, (held & 4) != 0, (held & 8) != 0, 372 + tick + 1, hasAhead, aG, aL, D(t, "clat"));   // T-024：rk = k0 + N + 1（steering 档位用）
            T023R12.StepOverload(S, s, v, 0.0, tyreGripK, h, W, Sk, false);
            T023R12.StepShed(S, Sk);
            double[] got = { S.u, S.hook, S.gk, S.vAhead, S.guard ? 1.0 : 0.0, S.ol, S.olT, S.r11Lock, S.r12Scrub, S.r12GripK, S.r12ShedK };
            for (int i = 0; i < F.Length; i++)
            {
                double exp = D(t, F[i]);
                if (BitConverter.DoubleToInt64Bits(got[i]) != BitConverter.DoubleToInt64Bits(exp))
                {
                    bad[F[i]]++;
                    if (!first.ContainsKey(F[i])) first[F[i]] = "tick " + tick + " " + F[i] + ": C#=" + R17(got[i]) + " [" + H(got[i]) + "]  JS=" + R17(exp) + " [" + H(exp) + "]  diff=" + (got[i] - exp).ToString("E3");
                }
            }
            if (S.dir > 0) dirA++; else if (S.dir < 0) dirD++; else dir0++;
            if (S.dir != 0) { if (S.steerTier == 0.45) t45++; else if (S.steerTier == 0.72) t72++; else t1++; }
            if (S.ol != 0) olNZ++; if (S.hook != 0) hookNZ++; if (S.guard) guardT++;
        }
        var sb = new StringBuilder();
        sb.AppendLine("=== T-023 step A: R12 envelope-derived coefficients, C# self-computed vs real engine (per tick, bit-exact) ===");
        sb.AppendLine("Numbering: trace row tick=N = state after the (N+1)-th advanceToTick; playerCtl(N) runs inside it (first call at N=" + FIRST_PLAYERCTL_TICK + ").");
        sb.AppendLine("Diagnostic inputs fed per tick (NOT in the delivery config): s, v, q13 tyreGripK, axle7.front.  Self-evolving state: S.u, S.ol, S.olT.");
        sb.AppendLine("trace=" + Path.GetFileName(tracePath) + "  input=" + Path.GetFileName(inputPath) + "  ticks=" + ticks + "  compared ticks=" + (ticks - FIRST_PLAYERCTL_TICK));
        int total = 0;
        foreach (var f in F) { total += bad[f]; sb.AppendLine(f.PadLeft(9) + ": mismatches " + bad[f].ToString().PadLeft(4) + (first.ContainsKey(f) ? "   first: " + first[f] : "")); }
        sb.AppendLine("coverage in this window: ol != 0 ticks=" + olNZ + "  hook != 0 ticks=" + hookNZ + "  guard ticks=" + guardT);
        sb.AppendLine("T-025 coverage: dir ticks 0=" + dir0 + "  +1(A)=" + dirA + "  -1(D)=" + dirD + "   steerTier ticks 0.45=" + t45 + "  0.72=" + t72 + "  1=" + t1 + "   tow branch ticks=" + T023R12.TowBranchTicks);
        sb.AppendLine("libm fallback: sincos=" + LibmSinCos.FallbackCount + " exp=" + LibmExp.FallbackCount);
        sb.AppendLine(total == 0 ? "RESULT: PASS (all fields bit-identical)" : "RESULT: FAIL (total mismatches " + total + ")");
        Debug.Log(sb.ToString());
        File.WriteAllText(reportPath, sb.ToString());
        EditorApplication.Exit(0);
    }
}
