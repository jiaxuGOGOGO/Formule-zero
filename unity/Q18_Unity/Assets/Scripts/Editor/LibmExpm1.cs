/*  Math.expm1 —— 与 V8 (ieee754::expm1 = fdlibm s_expm1.c) 逐位一致的移植。
 *  来由（T-021）：JS q13_tyres.js 写的是  q.tempC += (eq - q.tempC) * (-Math.expm1(-dt / tau));
 *  C# 默认没有 expm1，写成 1 - Math.Exp(x) 会在 tempC 上差 1 ulp（tick 13 起）。
 *  本文件只实现 |x| < 0.5*ln2 的 k=0 分支；调用方的实参是 -dt/tau（|x| ≈ 1e-3），不会进别的分支。
 *  超出该分支时退回 Math.Exp(x) - 1，并通过 FallbackCount 计数，不静默。
 *  默认开启。要关（做对照）：环境变量 LIBM_EXPM1=0。
 */
using System;

public static class LibmExpm1
{
    public static readonly bool Enabled = Environment.GetEnvironmentVariable("LIBM_EXPM1") != "0";
    public static int FallbackCount;

    // -Math.expm1(x) 的 JS 写法在调用处：-Expm1(x)
    public static double Expm1(double x)
    {
        if (!(Math.Abs(x) < 0.34657359027997264)) { FallbackCount++; return Math.Exp(x) - 1.0; }
        if (Math.Abs(x) < 5.551115123125783e-17) return x;   // 2^-54
        const double Q1 = -3.33333333333331316428e-02, Q2 = 1.58730158725481460165e-03, Q3 = -7.93650757867487942473e-05,
                     Q4 = 4.00821782732936239552e-06, Q5 = -2.01099218183624371326e-07;
        double hfx = 0.5 * x, hxs = x * hfx;
        double r1 = 1.0 + hxs * (Q1 + hxs * (Q2 + hxs * (Q3 + hxs * (Q4 + hxs * Q5))));
        double t = 3.0 - r1 * hfx;
        double e = hxs * ((r1 - t) / (6.0 - x * t));
        return x - (x * e - hxs);
    }

    // q13_tyres.js:  1 - exp(-dt/tau)  的 JS 写法 = -Math.expm1(-dt/tau)
    public static double OneMinusExpNeg(double dtOverTau)
    {
        return Enabled ? -Expm1(-dtOverTau) : (1.0 - Math.Exp(-dtOverTau));
    }
}
