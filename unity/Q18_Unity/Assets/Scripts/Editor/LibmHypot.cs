/*  Math.hypot(a, b) —— 与 V8 逐位一致的移植。
 *  算法（V8 src/builtins/math.tq MathHypot）：按 max|x| 缩放，Kahan 补偿求 Σ(x/max)^2，结果 sqrt(sum)*max。
 *  T-021 在 Node 里验证：随机 200000 对输入，与此算法 0 失配；对 Math.Sqrt(a*a+b*b) 则 73146/200000 失配。
 *  JS 调用点：sim.js:406 ur、sim.js:431 integrate 的 force、sim.js:468 gripUse、q13 的 Math.hypot(aTyre, aLat)。
 *  默认开启。要关（做对照）：环境变量 LIBM_HYPOT=0。
 */
using System;

public static class LibmHypot
{
    public static readonly bool Enabled = Environment.GetEnvironmentVariable("LIBM_HYPOT") != "0";

    public static double Hypot(double a, double b)
    {
        if (!Enabled) return Math.Sqrt(a * a + b * b);
        double x0 = Math.Abs(a), x1 = Math.Abs(b), max = Math.Max(x0, x1);
        if (max == 0.0) return 0.0;
        double sum = 0.0, comp = 0.0, n, sv, pv;
        n = x0 / max; sv = n * n - comp; pv = sum + sv; comp = (pv - sum) - sv; sum = pv;
        n = x1 / max; sv = n * n - comp; pv = sum + sv; comp = (pv - sum) - sv; sum = pv;
        return Math.Sqrt(sum) * max;
    }
}
