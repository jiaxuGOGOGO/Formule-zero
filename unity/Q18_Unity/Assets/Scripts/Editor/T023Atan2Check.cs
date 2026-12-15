/*  T-023: LibmAtan2（V8 fdlibm atan / atan2 的移植）vs node(V8) Math.atan / Math.atan2，逐位比。
 *  期望值 html/qa/expect/t023_atan2.json = { atan: [[xHex, atanHex],...], atan2: [[yHex, xHex, atan2Hex],...] }
 *  （html/qa/t023_atan2.cjs 生成，全部是 64 位十六进制，无十进制文本）。NaN 结果只比较“都是 NaN”。 */
using UnityEngine; using UnityEditor; using System; using System.IO; using System.Text; using System.Collections.Generic; using System.Globalization;
public static class T023Atan2Check
{
    static long Hex(string s) { return Convert.ToInt64(s, 16); }
    static bool Same(double got, long wantBits)
    {
        double want = BitConverter.Int64BitsToDouble(wantBits);
        if (double.IsNaN(want)) return double.IsNaN(got);
        return BitConverter.DoubleToInt64Bits(got) == wantBits;
    }
    static string H(double d) { return BitConverter.DoubleToInt64Bits(d).ToString("x16"); }
    static double D(string hex) { return BitConverter.Int64BitsToDouble(Hex(hex)); }

    public static void Run()
    {
        var sb = new StringBuilder();
        try
        {
            string qaDir = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "..", "..", "html", "qa"));
            var root = (Dictionary<string, object>)T022Json.Parse(File.ReadAllText(Path.Combine(qaDir, "expect", "t023_atan2.json")));
            var atanRows = (List<object>)root["atan"];
            var atan2Rows = (List<object>)root["atan2"];
            long fb0 = LibmAtan2.FallbackCount;

            int badA = 0, monoA = 0; var firstA = new List<string>();
            for (int i = 0; i < atanRows.Count; i++)
            {
                var r = (List<object>)atanRows[i];
                long wb = Hex((string)r[1]);
                double x = D((string)r[0]);
                double got = LibmAtan2.Atan(x);
                if (!Same(got, wb)) { badA++; if (firstA.Count < 5) firstA.Add("x=" + (string)r[0] + " C#=" + H(got) + " JS=" + (string)r[1]); }
                if (!Same(Math.Atan(x), wb)) monoA++;
            }
            int bad2 = 0, mono2 = 0; var first2 = new List<string>();
            for (int i = 0; i < atan2Rows.Count; i++)
            {
                var r = (List<object>)atan2Rows[i];
                long wb = Hex((string)r[2]);
                double y = D((string)r[0]), x = D((string)r[1]);
                double got = LibmAtan2.Atan2(y, x);
                if (!Same(got, wb)) { bad2++; if (first2.Count < 5) first2.Add("y=" + (string)r[0] + " x=" + (string)r[1] + " C#=" + H(got) + " JS=" + (string)r[2]); }
                if (!Same(Math.Atan2(y, x), wb)) mono2++;
            }
            long fb = LibmAtan2.FallbackCount - fb0;
            // sanity: Math.Atan(0.5)-equivalent
            double a05 = LibmAtan2.Atan(0.5);
            fb = LibmAtan2.FallbackCount - fb0;

            sb.AppendLine("LibmAtan2 enabled = " + LibmAtan2.Enabled);
            sb.AppendLine("atan arguments compared = " + atanRows.Count);
            sb.AppendLine("atan2 pairs compared = " + atan2Rows.Count);
            sb.AppendLine("LibmAtan2.Atan vs node: mismatches " + badA);
            for (int i = 0; i < firstA.Count; i++) sb.AppendLine("  first atan mismatch " + (i + 1) + ": " + firstA[i]);
            sb.AppendLine("LibmAtan2.Atan2 vs node: mismatches " + bad2);
            for (int i = 0; i < first2.Count; i++) sb.AppendLine("  first atan2 mismatch " + (i + 1) + ": " + first2[i]);
            sb.AppendLine("(reference: Mono Math.Atan mismatches " + monoA + ", Math.Atan2 mismatches " + mono2 + ")");
            sb.AppendLine("Atan(0.5) = " + H(a05));
            sb.AppendLine("LibmAtan2.FallbackCount = " + fb);
            sb.AppendLine(badA == 0 && bad2 == 0 && fb == 0 && atanRows.Count > 0 && atan2Rows.Count > 0 ? "RESULT: PASS" : "RESULT: FAIL");
            Debug.Log(sb.ToString());
            File.WriteAllText(Path.Combine(qaDir, "t023_atan2.txt"), sb.ToString());
        }
        catch (Exception e)
        {
            Debug.LogError("T023Atan2Check exception: " + e);
            EditorApplication.Exit(1);
            return;
        }
        EditorApplication.Exit(0);
    }
}
