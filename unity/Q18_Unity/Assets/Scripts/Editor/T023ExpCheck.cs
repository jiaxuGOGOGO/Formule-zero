/*  T-023: LibmExp（V8 fdlibm exp 的移植）vs node(V8) Math.exp，逐位比。
 *  期望值 html/qa/expect/t023_exp.json = [[argHex, expHex], ...]（html/qa/t023_exp.cjs 生成，全部是 64 位十六进制，无十进制文本）。
 *  NaN 结果只比较“都是 NaN”。 */
using UnityEngine; using UnityEditor; using System; using System.IO; using System.Text; using System.Collections.Generic; using System.Globalization;
public static class T023ExpCheck
{
    static long Hex(string s) { return unchecked((long)ulong.Parse(s, NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture)); }
    static bool Same(double got, long wantBits)
    {
        double want = BitConverter.Int64BitsToDouble(wantBits);
        if (double.IsNaN(want)) return double.IsNaN(got);
        return BitConverter.DoubleToInt64Bits(got) == wantBits;
    }
    static string H(double d) { return BitConverter.DoubleToInt64Bits(d).ToString("x16"); }

    public static void Run()
    {
        string qaDir = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "..", "..", "html", "qa"));
        var rows = (List<object>)T022Json.Parse(File.ReadAllText(Path.Combine(qaDir, "expect", "t023_exp.json")));
        var sb = new StringBuilder();
        int bad = 0, mono = 0; var first = new List<string>();
        long fb0 = LibmExp.FallbackCount;
        double h = 1.0 / 120.0;
        double a015 = -h / 0.15, a09 = -h / 0.9;
        string line015 = "", line09 = "";
        for (int i = 0; i < rows.Count; i++)
        {
            var r = (List<object>)rows[i];
            long xb = Hex((string)r[0]), eb = Hex((string)r[1]);
            double x = BitConverter.Int64BitsToDouble(xb);
            double got = LibmExp.Exp(x);
            bool ok = Same(got, eb);
            if (!ok) { bad++; if (first.Count < 5) first.Add("arg=" + (string)r[0] + " C#=" + H(got) + " JS=" + (string)r[1]); }
            if (!Same(Math.Exp(x), eb)) mono++;
            if (xb == BitConverter.DoubleToInt64Bits(a015)) line015 = "-h/0.15: arg=" + H(a015) + " C#=" + H(got) + " JS=" + (string)r[1] + (ok ? " MATCH" : " MISMATCH");
            if (xb == BitConverter.DoubleToInt64Bits(a09)) line09 = "-h/0.9 : arg=" + H(a09) + " C#=" + H(got) + " JS=" + (string)r[1] + (ok ? " MATCH" : " MISMATCH");
        }
        if (line015 == "") line015 = "-h/0.15: arg=" + H(a015) + " NOT FOUND in expectation file";
        if (line09 == "") line09 = "-h/0.9 : arg=" + H(a09) + " NOT FOUND in expectation file";
        long fb = LibmExp.FallbackCount - fb0;
        sb.AppendLine("LibmExp enabled = " + LibmExp.Enabled);
        sb.AppendLine("arguments compared = " + rows.Count);
        sb.AppendLine("LibmExp.Exp vs node: mismatches " + bad);
        for (int i = 0; i < first.Count; i++) sb.AppendLine("  first mismatch " + (i + 1) + ": " + first[i]);
        sb.AppendLine("(reference: Mono Math.Exp mismatches " + mono + ")");
        sb.AppendLine("LibmExp.FallbackCount = " + fb);
        sb.AppendLine(line015);
        sb.AppendLine(line09);
        sb.AppendLine(bad == 0 && fb == 0 && rows.Count > 0 && line015.EndsWith(" MATCH") && !line015.EndsWith("MISMATCH") && line09.EndsWith(" MATCH") && !line09.EndsWith("MISMATCH") ? "RESULT: PASS" : "RESULT: FAIL");
        Debug.Log(sb.ToString());
        File.WriteAllText(Path.Combine(qaDir, "t023_exp.txt"), sb.ToString());
        EditorApplication.Exit(0);
    }
}
