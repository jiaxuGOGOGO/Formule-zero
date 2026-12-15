/*  Math.sin / Math.cos —— 与 V8 (ieee754::sin / ieee754::cos = fdlibm s_sin.c / s_cos.c) 逐位一致的移植。
 *  来由（T-022）：Mono 的 Math.Sin(0.05425151283864988) = 0x3fabc35ddd8616c1，V8 = 0x3fabc35ddd8616c2（差 1 ulp）。
 *  ref 的 600 个 th 里 Math.Sin 有 3 个、Math.Cos 有 2 个与 V8 不同（html/qa/t022_sincos.txt）。
 *  它们落在 lat 列上（tick 86）：lat = bodyCenter.y = y + 0.5*sin(th)。
 *
 *  范围：本文件实现 |x| <= pi/4 的 kernel 路径（__kernel_sin / __kernel_cos，ix <= 0x3fe921fb）。
 *  |x| > pi/4 需要 __ieee754_rem_pio2；这里不实现，退回 Math.Sin/Math.Cos 并累计 FallbackCount，不静默。
 *  本场景（loopGP 前 600 tick）|th| <= 0.14，FallbackCount 必须为 0，否则报告里会显示。
 *  默认开启。要关（做对照）：环境变量 LIBM_SINCOS=0。
 */
using System;

public static class LibmSinCos
{
    public static readonly bool Enabled = Environment.GetEnvironmentVariable("LIBM_SINCOS") != "0";
    public static int FallbackCount;

    const double S1 = -1.66666666666666324348e-01, S2 = 8.33333333332248946124e-03, S3 = -1.98412698298579493134e-04,
                 S4 = 2.75573137070700676789e-06, S5 = -2.50507602534068634195e-08, S6 = 1.58969099521155010221e-10;
    const double C1 = 4.16666666666666019037e-02, C2 = -1.38888888888741095749e-03, C3 = 2.48015872894767294178e-05,
                 C4 = -2.75573143513906633035e-07, C5 = 2.08757232129817482790e-09, C6 = -1.13596475577881948265e-11;

    static int HighWord(double x) { return (int)(BitConverter.DoubleToInt64Bits(x) >> 32); }
    static uint LowWord(double x) { return (uint)(BitConverter.DoubleToInt64Bits(x) & 0xFFFFFFFFL); }
    static double WithLow0(double x) { return BitConverter.Int64BitsToDouble(BitConverter.DoubleToInt64Bits(x) & unchecked((long)0xFFFFFFFF00000000UL)); }

    // __kernel_sin(x, y, iy) with y = 0, iy = 0
    static double KernelSin(double x)
    {
        int ix = HighWord(x) & 0x7fffffff;
        if (ix < 0x3e400000) { if ((int)x == 0) return x; }          // |x| < 2^-27
        double z = x * x, v = z * x;
        double r = S2 + z * (S3 + z * (S4 + z * (S5 + z * S6)));
        return x + v * (S1 + z * r);                                  // iy == 0
    }

    // __kernel_cos(x, y) with y = 0   (fdlibm k_cos.c)
    static double KernelCos(double x)
    {
        int ix = HighWord(x) & 0x7fffffff;
        if (ix < 0x3e400000) { if ((int)x == 0) return 1.0; }
        double z = x * x;
        double r = z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * C6)))));
        if (ix < 0x3FD33333) return 1.0 - (0.5 * z - (z * r));         // |x| < 0.3
        double qx;
        if (ix > 0x3fe90000) qx = 0.28125;                              // x > 0.78125
        else qx = BitConverter.Int64BitsToDouble((long)(ix - 0x00200000) << 32);   // x/4
        double hz = 0.5 * z - qx, a = 1.0 - qx;
        return a - (hz - (z * r));
    }

    public static double Sin(double x)
    {
        if (!Enabled) return Math.Sin(x);
        int ix = HighWord(x) & 0x7fffffff;
        if (ix <= 0x3fe921fb) return KernelSin(x);                      // |x| <= ~pi/4
        FallbackCount++; return Math.Sin(x);
    }

    public static double Cos(double x)
    {
        if (!Enabled) return Math.Cos(x);
        int ix = HighWord(x) & 0x7fffffff;
        if (ix <= 0x3fe921fb) return KernelCos(x);
        FallbackCount++; return Math.Cos(x);
    }
}
