/*  T-024 · 物理常数一律读真引擎运行时的位模式，不在 C# 里写十进制字面量。
 *
 *  数据：html/qa/expect/t024_consts.json —— 由 node html/qa/t024_const_audit.cjs --write 在真引擎 setup() 之后从运行时对象
 *        （player().P / M2.SLIDE / M2.SURFACE / M2.Q18R11 / M2.Q18R12 / M2.Q18L12.old / q13Tyre / en …）逐个取出，值 = IEEE double 的 16 位 hex。
 *  用法：static readonly double X = T024Consts.Get("X");
 *  找不到键 → 直接抛异常（不静默回退到某个默认值，否则等于又回到"十进制字面量"）。
 *  只在主线程、Run() 之后第一次访问时加载（Editor 批处理下 Application.dataPath 可用）。
 *
 *  T-025 第 5 条：加载前先自校验，不许静默用旧值。校验内容（json 里 `_` 前缀的元数据，由 t024_const_audit.cjs --write 写）：
 *    _schema / _count 与实际一致；
 *    _vals_sha256 = 排序后的 name=hex 行的 sha256（防手改值）；
 *    _src_manifest = 取值闭包里每个 JS 源文件（去 BOM、CRLF->LF 之后）的 sha256，C# 逐个重算，任何一个不同就失败
 *                    （防"改了 JS 常数却没重跑 --write"）。
 *  失败 = Debug.LogError + 批处理下 EditorApplication.Exit(1) + 抛 InvalidDataException。
 *  盲区（C# 看不到）：Q17_CANDIDATE 环境变量、Node 版本、引擎运行时值本身。这三个由
 *    node html/qa/t024_const_audit.cjs --check
 *  在真引擎里现算全部常数后逐项（位模式）比对；--check 才是"值是否仍与真引擎一致"的权威，两层缺一不可。
 */
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using UnityEditor;
using UnityEngine;

public static class T024Consts
{
    static Dictionary<string, long> bits;

    public static string PathOf()
    {
        return Path.GetFullPath(Path.Combine(Application.dataPath, "..", "..", "..", "html", "qa", "expect", "t024_consts.json"));
    }

    static string Sha256Hex(string text)
    {
        using (var h = SHA256.Create())
        {
            var b = h.ComputeHash(new UTF8Encoding(false).GetBytes(text));
            var sb = new StringBuilder();
            foreach (var x in b) sb.Append(x.ToString("x2"));
            return sb.ToString();
        }
    }

    // 去 BOM、\r\n / \r -> \n（与 t024_const_audit.cjs 的 normText 同一定义；工作区是 CRLF 还是 LF 都不影响指纹）
    static string NormText(string s)
    {
        if (s.Length > 0 && s[0] == '\uFEFF') s = s.Substring(1);
        return s.Replace("\r\n", "\n").Replace('\r', '\n');
    }

    static string Meta(string json, string key)
    {
        var m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*\"([^\"]*)\"");
        return m.Success ? m.Groups[1].Value : null;
    }

    static void Fail(string msg)
    {
        string full = "T024Consts 自校验失败（不许静默用旧值）: " + msg + "  -> 先跑 node html/qa/t024_const_audit.cjs --check 看哪项不一致；确认是预期改动后再 --write。";
        Debug.LogError(full);
        if (Application.isBatchMode) EditorApplication.Exit(1);
        throw new InvalidDataException(full);
    }

    static void Verify(string json, Dictionary<string, long> d)
    {
        string schema = Meta(json, "_schema");
        if (schema != "t024-consts/2") Fail("_schema=" + schema + "（期望 t024-consts/2；json 不是 T-025 之后的格式，需要 --write）");
        string cnt = Meta(json, "_count");
        if (cnt != d.Count.ToString()) Fail("_count=" + cnt + " 与实际常数个数 " + d.Count + " 不符");
        var lines = d.Keys.OrderBy(k => k, StringComparer.Ordinal).Select(k => k + "=" + unchecked((ulong)d[k]).ToString("x16")).ToArray();
        string vs = Sha256Hex(string.Join("\n", lines) + "\n");
        string want = Meta(json, "_vals_sha256");
        if (vs != want) Fail("_vals_sha256 不符：json 里的值被改过（算出 " + vs + "，记录 " + want + "）");
        string man = Meta(json, "_src_manifest");
        if (string.IsNullOrEmpty(man)) Fail("缺 _src_manifest");
        string root = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "..", ".."));
        foreach (var ent in man.Split(';'))
        {
            int i = ent.LastIndexOf(':');
            string rel = ent.Substring(0, i), hash = ent.Substring(i + 1);
            string fp = Path.Combine(root, rel);
            if (!File.Exists(fp)) { Fail("清单里的源文件不存在: " + rel); return; }
            string got = Sha256Hex(NormText(File.ReadAllText(fp, Encoding.UTF8)));
            if (got != hash) Fail("真引擎源文件已改动: " + rel + "（算出 " + got.Substring(0, 12) + "…，记录 " + hash.Substring(0, 12) + "…）");
        }
    }

    static void Load()
    {
        string p = PathOf();
        if (!File.Exists(p)) throw new FileNotFoundException("T024Consts: 缺 " + p + "（先跑 node html/qa/t024_const_audit.cjs --write）");
        string text = File.ReadAllText(p);
        var d = new Dictionary<string, long>();
        foreach (Match m in Regex.Matches(text, "\"([^\"]+)\"\\s*:\\s*\"([0-9a-fA-F]{16})\""))
            d[m.Groups[1].Value] = unchecked((long)Convert.ToUInt64(m.Groups[2].Value, 16));
        Verify(text, d);   // T-025：校验通过才让 bits 生效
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
