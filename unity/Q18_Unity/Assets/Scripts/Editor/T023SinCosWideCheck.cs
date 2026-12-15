/*  T-023: LibmSinCos（完整移植，含 |x|>pi/4 的 rem_pio2 路径）vs node(V8) Math.sin/Math.cos，逐位比。
 *  期望值 html/qa/expect/t023_sincos_wide.json = [[argHex, sinHex, cosHex], ...]（html/qa/t023_sincos_wide.cjs 生成，全部是 64 位十六进制，无十进制文本）。
 *  NaN 结果只比较“都是 NaN”（NaN 的符号/载荷不属于数值结果）。 */
using UnityEngine; using UnityEditor; using System; using System.IO; using System.Text; using System.Collections.Generic; using System.Globalization;
public static class T023SinCosWideCheck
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
        var rows = (List<object>)T022Json.Parse(File.ReadAllText(Path.Combine(qaDir, "expect", "t023_sincos_wide.json")));
        var sb = new StringBuilder();
        int badS = 0, badC = 0, monoS = 0, monoC = 0; string firstS = "", firstC = "";
        int fb0 = LibmSinCos.FallbackCount;
        for (int i = 0; i < rows.Count; i++)
        {
            var r = (List<object>)rows[i];
            long xb = Hex((string)r[0]), sb_ = Hex((string)r[1]), cb = Hex((string)r[2]);
            double x = BitConverter.Int64BitsToDouble(xb);
            double ps = LibmSinCos.Sin(x), pc = LibmSinCos.Cos(x);
            if (!Same(ps, sb_)) { badS++; if (firstS == "") firstS = "arg=" + (string)r[0] + " C#=" + H(ps) + " JS=" + (string)r[1]; }
            if (!Same(pc, cb)) { badC++; if (firstC == "") firstC = "arg=" + (string)r[0] + " C#=" + H(pc) + " JS=" + (string)r[2]; }
            if (!Same(Math.Sin(x), sb_)) monoS++;
            if (!Same(Math.Cos(x), cb)) monoC++;
        }
        sb.AppendLine("LibmSinCos enabled = " + LibmSinCos.Enabled);
        sb.AppendLine("arguments compared = " + rows.Count + " (each for sin and cos => " + (2 * rows.Count) + " results)");
        sb.AppendLine("LibmSinCos.Sin vs node: mismatches " + badS + "  " + firstS);
        sb.AppendLine("LibmSinCos.Cos vs node: mismatches " + badC + "  " + firstC);
        sb.AppendLine("(reference: Mono Math.Sin mismatches " + monoS + ", Math.Cos mismatches " + monoC + ")");
        sb.AppendLine("LibmSinCos.FallbackCount = " + (LibmSinCos.FallbackCount - fb0));
        sb.AppendLine(badS == 0 && badC == 0 && LibmSinCos.FallbackCount == 0 ? "RESULT: PASS" : "RESULT: FAIL");
        Debug.Log(sb.ToString());
        File.WriteAllText(Path.Combine(qaDir, "t023_sincos_wide.txt"), sb.ToString());
        EditorApplication.Exit(0);
    }
}
