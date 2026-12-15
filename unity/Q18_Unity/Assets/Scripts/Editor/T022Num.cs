/*  十进制文本 → IEEE double，round-to-nearest-even，逐位正确。
 *  来由（T-021）：Unity 2022.3 的 Mono `double.Parse("6.892867533757705")` 得 0x401b924bdde4991c，
 *  正确值（Node / Python / IEEE）是 0x401b924bdde4991b，错 1 ulp。读 ref 文本时必须不用 double.Parse。
 *  做法：十进制 → 大整数比 N / 10^k，求 53 位商并按余数做最近偶数舍入，再乘 2^e（2 的幂缩放是精确的）。
 *  限制：只处理规格化数（|x| >= 2^-1022），ref 里的值满足；越界时退回 double.Parse 并通过 FallbackCount 计数。
 *  默认开启。要关（做对照）：环境变量 EXACT_PARSE=0。
 */
using System;
using System.Numerics;

public static class T022Num
{
    public static readonly bool Enabled = Environment.GetEnvironmentVariable("EXACT_PARSE") != "0";
    public static int FallbackCount;

    static int BitLen(BigInteger x) { int n = 0; while (!x.IsZero) { x >>= 1; n++; } return n; }
    static double ScaleP2(double m, int e)
    {
        while (e > 0) { int k = Math.Min(e, 500); m *= Math.Pow(2.0, k); e -= k; }
        while (e < 0) { int k = Math.Min(-e, 500); m /= Math.Pow(2.0, k); e += k; }
        return m;
    }

    public static double ExactParse(string txt)
    {
        if (!Enabled) return double.Parse(txt, System.Globalization.CultureInfo.InvariantCulture);
        int ei = txt.IndexOfAny(new[] { 'e', 'E' });
        int exp10 = 0; string mant = txt;
        if (ei >= 0) { exp10 = int.Parse(txt.Substring(ei + 1), System.Globalization.CultureInfo.InvariantCulture); mant = txt.Substring(0, ei); }
        bool neg = mant.StartsWith("-"); if (neg || mant.StartsWith("+")) mant = mant.Substring(1);
        int dot = mant.IndexOf('.');
        if (dot >= 0) { exp10 -= mant.Length - dot - 1; mant = mant.Remove(dot, 1); }
        var N = BigInteger.Parse(mant, System.Globalization.CultureInfo.InvariantCulture);
        if (N.IsZero) return neg ? -0.0 : 0.0;
        BigInteger num = N, den = BigInteger.One;
        if (exp10 >= 0) num *= BigInteger.Pow(10, exp10); else den = BigInteger.Pow(10, -exp10);
        int e = BitLen(num) - BitLen(den) - 53;
        for (int iter = 0; iter < 4; iter++)
        {
            BigInteger n2 = e >= 0 ? num : (num << -e), d2 = e >= 0 ? (den << e) : den, r;
            BigInteger q = BigInteger.DivRem(n2, d2, out r);
            if (q >= (BigInteger.One << 53)) { e++; continue; }
            if (q < (BigInteger.One << 52)) { e--; continue; }
            if (e < -1074 || e > 960) break;                       // 非规格化/溢出区：交给 fallback
            int cmp = (r * 2).CompareTo(d2);
            if (cmp > 0 || (cmp == 0 && !q.IsEven)) q += 1;
            if (q == (BigInteger.One << 53)) { q >>= 1; e++; }
            double val = ScaleP2((double)q, e);
            return neg ? -val : val;
        }
        FallbackCount++;
        return double.Parse(txt, System.Globalization.CultureInfo.InvariantCulture);
    }
}
