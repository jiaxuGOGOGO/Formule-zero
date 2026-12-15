/*  T-023: T022Track.KerbAt / T022Track.OnRoad (C# port of track.js kerbAt / onRoad, loopGP) vs the real JS engine, bit-exact inputs.
 *  Expected: html/qa/expect/t023_kerb_dump.json = [[qxHex, qyHex, onRoad(0/1), kerbAt(0/1)], ...] (made by html/qa/t023_kerb_dump.cjs).
 *  Coordinates are 16-hex-digit IEEE-754 patterns; decoded with BitConverter.Int64BitsToDouble. */
using UnityEngine; using UnityEditor; using System; using System.IO; using System.Text; using System.Collections.Generic;
public static class T023KerbCheck
{
    static string H(double d) { return BitConverter.DoubleToInt64Bits(d).ToString("x16"); }

    public static void Run()
    {
        string qaDir = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "..", "..", "html", "qa"));
        var rows = (List<object>)T022Json.Parse(File.ReadAllText(Path.Combine(qaDir, "expect", "t023_kerb_dump.json")));
        T022Track.Init();
        var sb = new StringBuilder();
        int badRoad = 0, badKerb = 0, expKerb = 0, expRoad = 0; var firsts = new List<string>();
        for (int i = 0; i < rows.Count; i++)
        {
            var r = (List<object>)rows[i];
            string xs = (string)r[0], ys = (string)r[1];
            double x = BitConverter.Int64BitsToDouble(Convert.ToInt64(xs, 16));
            double y = BitConverter.Int64BitsToDouble(Convert.ToInt64(ys, 16));
            bool wantRoad = Convert.ToInt32(r[2]) != 0, wantKerb = Convert.ToInt32(r[3]) != 0;
            if (wantKerb) expKerb++;
            if (wantRoad) expRoad++;
            bool gotRoad = T022Track.OnRoad(x, y), gotKerb = T022Track.KerbAt(x, y);
            bool bad = false;
            if (gotRoad != wantRoad) { badRoad++; bad = true; }
            if (gotKerb != wantKerb) { badKerb++; bad = true; }
            if (bad && firsts.Count < 5)
                firsts.Add("  #" + i + " qx=" + xs + " qy=" + ys + " onRoad C#=" + gotRoad + " JS=" + wantRoad + " kerbAt C#=" + gotKerb + " JS=" + wantKerb);
        }
        sb.AppendLine("points compared = " + rows.Count);
        sb.AppendLine("onRoad mismatches = " + badRoad);
        sb.AppendLine("kerbAt mismatches = " + badKerb);
        sb.AppendLine("expected kerbAt==true points = " + expKerb);
        sb.AppendLine("expected onRoad==true points = " + expRoad);
        sb.AppendLine("first mismatches (up to 5):");
        foreach (var f in firsts) sb.AppendLine(f);
        sb.AppendLine(badRoad == 0 && badKerb == 0 ? "RESULT: PASS" : "RESULT: FAIL");
        Debug.Log(sb.ToString());
        File.WriteAllText(Path.Combine(qaDir, "t023_kerb.txt"), sb.ToString());
        EditorApplication.Exit(0);
    }
}
