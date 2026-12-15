/*  T-022: Mono Math.Sin/Cos vs V8 Math.sin/cos（fdlibm）逐位比，输入 = ref 里 600 个 th。
 *  基准 html/qa/expect/t022_sincos.json（V8 的 sin/cos 结果，只作期望值）。 */
using UnityEngine; using UnityEditor; using System; using System.IO; using System.Text; using System.Collections.Generic;
public static class T022SinCosCheck
{
    public static void Run()
    {
        string qaDir = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "..", "..", "html", "qa"));
        var rows = (List<object>)T022Json.Parse(File.ReadAllText(Path.Combine(qaDir, "expect", "t022_sincos.json")));
        int badS = 0, badC = 0; string firstS = "", firstC = ""; var sb = new StringBuilder();
        for (int i = 0; i < rows.Count; i++)
        {
            var d = (Dictionary<string, object>)rows[i];
            double th = (double)d["th"], js = (double)d["sin"], jc = (double)d["cos"];
            double cs = Math.Sin(th), cc = Math.Cos(th);
            if (BitConverter.DoubleToInt64Bits(cs) != BitConverter.DoubleToInt64Bits(js)) { badS++; if (firstS == "") firstS = "tick " + i + " th=" + th.ToString("R") + " C#=" + cs.ToString("R") + " [" + BitConverter.DoubleToInt64Bits(cs).ToString("x16") + "] V8=" + js.ToString("R") + " [" + BitConverter.DoubleToInt64Bits(js).ToString("x16") + "]"; }
            if (BitConverter.DoubleToInt64Bits(cc) != BitConverter.DoubleToInt64Bits(jc)) { badC++; if (firstC == "") firstC = "tick " + i + " th=" + th.ToString("R") + " C#=" + cc.ToString("R") + " V8=" + jc.ToString("R"); }
        }
        sb.AppendLine("Math.Sin  C# vs V8: differ " + badS + " / " + rows.Count + "  first: " + firstS);
        sb.AppendLine("Math.Cos  C# vs V8: differ " + badC + " / " + rows.Count + "  first: " + firstC);
        // 第二部分: LibmSinCos(移植) vs V8，20 万随机 |x|<=pi/4 点 + 600 个 ref th + 边界点
        var wide = (List<object>)T022Json.Parse(File.ReadAllText(Path.Combine(qaDir, "expect", "t022_sincos_wide.json")));
        int wS = 0, wC = 0, mS = 0, mC = 0; string fS = "", fC = "";
        for (int i = 0; i < wide.Count; i++)
        {
            var r = (List<object>)wide[i]; double x = (double)r[0], js = (double)r[1], jc = (double)r[2];
            if (BitConverter.DoubleToInt64Bits(LibmSinCos.Sin(x)) != BitConverter.DoubleToInt64Bits(js)) { wS++; if (fS == "") fS = "x=" + x.ToString("R"); }
            if (BitConverter.DoubleToInt64Bits(LibmSinCos.Cos(x)) != BitConverter.DoubleToInt64Bits(jc)) { wC++; if (fC == "") fC = "x=" + x.ToString("R"); }
            if (BitConverter.DoubleToInt64Bits(Math.Sin(x)) != BitConverter.DoubleToInt64Bits(js)) mS++;
            if (BitConverter.DoubleToInt64Bits(Math.Cos(x)) != BitConverter.DoubleToInt64Bits(jc)) mC++;
        }
        sb.AppendLine("LibmSinCos.Sin vs V8 on " + wide.Count + " points: differ " + wS + "  " + fS + "   (Mono Math.Sin differs " + mS + ")");
        sb.AppendLine("LibmSinCos.Cos vs V8 on " + wide.Count + " points: differ " + wC + "  " + fC + "   (Mono Math.Cos differs " + mC + ")");
        sb.AppendLine("LibmSinCos.FallbackCount = " + LibmSinCos.FallbackCount);
        Debug.Log(sb.ToString()); File.WriteAllText(Path.Combine(qaDir, "t022_sincos.txt"), sb.ToString());
        EditorApplication.Exit(0);
    }
}
