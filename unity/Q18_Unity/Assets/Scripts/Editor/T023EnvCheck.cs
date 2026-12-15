/*  T-023 step A：C# 自算的 R12 包络线（T023R12.Init）与真引擎导出（qa/expect/t023_env_dump.json）逐位比。
 *  比对内容：vin / vopt / vout / kap 四个 float32 数组（8 位十六进制），以及 15606 个 (s, ui) 采样上的 vSafeUi 与 kapAt（16 位十六进制 double）。
 *  只读 JS 导出的"期望"，T023R12 的所有输入都是 loopGP 原始常数 + 车参数；不读任何 JS 导出的数组作输入。 */
using UnityEngine; using UnityEditor; using System; using System.IO; using System.Text; using System.Collections.Generic; using System.Globalization;
public static class T023EnvCheck
{
    static long Hex64(string s) { return unchecked((long)ulong.Parse(s, NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture)); }
    static int Hex32(string s) { return unchecked((int)uint.Parse(s, NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture)); }
    static string H(double d) { return BitConverter.DoubleToInt64Bits(d).ToString("x16"); }
    static string H32(float f) { return BitConverter.ToInt32(BitConverter.GetBytes(f), 0).ToString("x8"); }

    public static void Run()
    {
        string qaDir = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "..", "..", "html", "qa"));
        var root = (Dictionary<string, object>)T022Json.Parse(File.ReadAllText(Path.Combine(qaDir, "expect", "t023_env_dump.json")));
        T023R12.Init();
        var sb = new StringBuilder();
        int n = (int)(double)root["n"];
        sb.AppendLine("n: C#=" + T023R12.N + " JS=" + n + (T023R12.N == n ? " MATCH" : " MISMATCH"));
        string[] names = { "vin", "vopt", "vout", "kap" };
        float[][] mine = { T023R12.Vin, T023R12.Vopt, T023R12.Vout, T023R12.EKap };
        int totalBad = 0;
        for (int a = 0; a < 4; a++)
        {
            var exp = (List<object>)root[names[a]]; int bad = 0; string first = "";
            for (int i = 0; i < exp.Count; i++)
            {
                int eb = Hex32((string)exp[i]); int mb = BitConverter.ToInt32(BitConverter.GetBytes(mine[a][i]), 0);
                if (eb != mb) { bad++; if (first == "") first = names[a] + "[" + i + "] C#=" + H32(mine[a][i]) + " JS=" + (string)exp[i]; }
            }
            totalBad += bad;
            sb.AppendLine(names[a] + " (float32) compared=" + exp.Count + " mismatches=" + bad + (first != "" ? "  first: " + first : ""));
        }
        var smp = (List<object>)root["samples"]; int sBad = 0, kBad = 0; string sFirst = "", kFirst = "";
        for (int i = 0; i < smp.Count; i++)
        {
            var r = (List<object>)smp[i];
            double s = BitConverter.Int64BitsToDouble(Hex64((string)r[0])), ui = BitConverter.Int64BitsToDouble(Hex64((string)r[1]));
            long evs = Hex64((string)r[2]), ekap = Hex64((string)r[3]);
            double vs = T023R12.VSafeUi(s, ui), kp = T022Track.KapAt(s);
            if (BitConverter.DoubleToInt64Bits(vs) != evs) { sBad++; if (sFirst == "") sFirst = "s=" + (string)r[0] + " ui=" + (string)r[1] + " C#=" + H(vs) + " JS=" + (string)r[2]; }
            if (BitConverter.DoubleToInt64Bits(kp) != ekap) { kBad++; if (kFirst == "") kFirst = "s=" + (string)r[0] + " C#=" + H(kp) + " JS=" + (string)r[3]; }
        }
        sb.AppendLine("vSafeUi samples compared=" + smp.Count + " mismatches=" + sBad + (sFirst != "" ? "  first: " + sFirst : ""));
        sb.AppendLine("kapAt   samples compared=" + smp.Count + " mismatches=" + kBad + (kFirst != "" ? "  first: " + kFirst : ""));
        totalBad += sBad + kBad;
        sb.AppendLine("sincos fallback=" + LibmSinCos.FallbackCount + "  exp fallback=" + LibmExp.FallbackCount);
        sb.AppendLine(totalBad == 0 ? "RESULT: PASS" : "RESULT: FAIL");
        Debug.Log(sb.ToString());
        File.WriteAllText(Path.Combine(qaDir, "t023_env.txt"), sb.ToString());
        EditorApplication.Exit(0);
    }
}
