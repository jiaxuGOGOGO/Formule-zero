/*  T-024 · 物理常数一律读真引擎运行时的位模式，不在 C# 里写十进制字面量。
 *
 *  数据：html/qa/expect/t024_consts.json —— 由 node html/qa/t024_const_audit.cjs --write 在真引擎 setup() 之后从运行时对象
 *        （player().P / M2.SLIDE / M2.SURFACE / M2.Q18R11 / M2.Q18R12 / M2.Q18L12.old / q13Tyre / en …）逐个取出，值 = IEEE double 的 16 位 hex。
 *  用法：static readonly double X = T024Consts.Get("X");
 *  找不到键 → 直接抛异常（不静默回退到某个默认值，否则等于又回到"十进制字面量"）。
 *  只在主线程、Run() 之后第一次访问时加载（Editor 批处理下 Application.dataPath 可用）。
 */
using System;
using System.Collections.Generic;
using System.IO;
using System.Text.RegularExpressions;
using UnityEngine;

public static class T024Consts
{
    static Dictionary<string, long> bits;

    public static string PathOf()
    {
        return Path.GetFullPath(Path.Combine(Application.dataPath, "..", "..", "..", "html", "qa", "expect", "t024_consts.json"));
    }

    static void Load()
    {
        string p = PathOf();
        if (!File.Exists(p)) throw new FileNotFoundException("T024Consts: 缺 " + p + "（先跑 node html/qa/t024_const_audit.cjs --write）");
        var d = new Dictionary<string, long>();
        foreach (Match m in Regex.Matches(File.ReadAllText(p), "\"([^\"]+)\"\\s*:\\s*\"([0-9a-fA-F]{16})\""))
            d[m.Groups[1].Value] = unchecked((long)Convert.ToUInt64(m.Groups[2].Value, 16));
        bits = d;
    }

    public static double Get(string name)
    {
        if (bits == null) Load();
        long b;
        if (!bits.TryGetValue(name, out b)) throw new KeyNotFoundException("T024Consts: t024_consts.json 里没有 " + name);
        return BitConverter.Int64BitsToDouble(b);
    }

    public static int Count { get { if (bits == null) Load(); return bits.Count; } }
}
