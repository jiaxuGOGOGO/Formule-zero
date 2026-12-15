/*  Math.tan —— 与 V8 (ieee754::tan = fdlibm s_tan.c / k_tan.c) 逐位一致的移植。
 *  算法逐行取自 V8 13.6-lkgr src/base/ieee754.cc：tan()、__kernel_tan(x,y,iy)。
 *  argument reduction 复用 LibmSinCos 中已验证的 __ieee754_rem_pio2（LibmSinCos.RemPio2Public）。
 *  不用 FMA，全部是 C# double 的严格 IEEE 运算。
 *  非有限输入：V8 返回 x - x（NaN），不回退 System.Math；Enabled 时 FallbackCount 恒为 0。
 *  默认开启。要关（做对照）：环境变量 LIBM_TAN=0（此时走 Math.Tan 并累加 FallbackCount）。
 */
using System;

public static class LibmTan
{
    public static readonly bool Enabled = Environment.GetEnvironmentVariable("LIBM_TAN") != "0";
    public static long FallbackCount;

    static readonly double[] T = {
        3.33333333333334091986e-01,   /* 3FD55555, 55555563 */
        1.33333333333201242699e-01,   /* 3FC11111, 1110FE7A */
        5.39682539762260521377e-02,   /* 3FABA1BA, 1BB341FE */
        2.18694882948595424599e-02,   /* 3F9664F4, 8406D637 */
        8.86323982359930005737e-03,   /* 3F8226E3, E96E8493 */
        3.59207910759131235356e-03,   /* 3F6D6D22, C9560328 */
        1.45620945432529025516e-03,   /* 3F57DBC8, FEE08315 */
        5.88041240820264096874e-04,   /* 3F4344D8, F2F26501 */
        2.46463134818469906812e-04,   /* 3F3026F7, 1A8D1068 */
        7.81794442939557092300e-05,   /* 3F147E88, A03792A6 */
        7.14072491382608190305e-05,   /* 3F12B80F, 32F0A7E9 */
        -1.85586374855275456654e-05,  /* BEF375CB, DB605373 */
        2.59073051863633712884e-05    /* 3EFB2A70, 74BF7AD4 */
    };
    const double one = 1.00000000000000000000e+00;
    const double pio4 = 7.85398163397448278999e-01;    /* 3FE921FB, 54442D18 */
    const double pio4lo = 3.06161699786838301793e-17;  /* 3C81A626, 33145C07 */

    static int HighWord(double x) { return unchecked((int)(BitConverter.DoubleToInt64Bits(x) >> 32)); }
    static uint LowWord(double x) { return unchecked((uint)(BitConverter.DoubleToInt64Bits(x) & 0xFFFFFFFFL)); }
    static double SetLowWord(double d, uint v)
    {
        long bits = BitConverter.DoubleToInt64Bits(d);
        bits = (long)((ulong)bits & 0xFFFFFFFF00000000UL) | (long)v;
        return BitConverter.Int64BitsToDouble(bits);
    }

    // __kernel_tan(x, y, iy)
    static double KernelTan(double x, double y, int iy)
    {
        double z, r, v, w, s;
        int ix, hx;

        hx = HighWord(x);
        ix = hx & 0x7FFFFFFF;
        if (ix < 0x3E300000)
        {
            if ((int)x == 0)
            {
                uint low = LowWord(x);
                if ((((uint)ix | low) | (uint)(iy + 1)) == 0)
                {
                    return one / Math.Abs(x);
                }
                else
                {
                    if (iy == 1)
                    {
                        return x;
                    }
                    else
                    {
                        double a, t;
                        z = w = x + y;
                        z = SetLowWord(z, 0);
                        v = y - (z - x);
                        t = a = -one / w;
                        t = SetLowWord(t, 0);
                        s = one + t * z;
                        return t + a * (s + t * v);
                    }
                }
            }
        }
        if (ix >= 0x3FE59428)
        {
            if (hx < 0)
            {
                x = -x;
                y = -y;
            }
            z = pio4 - x;
            w = pio4lo - y;
            x = z + w;
            y = 0.0;
        }
        z = x * x;
        w = z * z;
        r = T[1] + w * (T[3] + w * (T[5] + w * (T[7] + w * (T[9] + w * T[11]))));
        v = z * (T[2] + w * (T[4] + w * (T[6] + w * (T[8] + w * (T[10] + w * T[12])))));
        s = z * x;
        r = y + z * (s * (r + v) + y);
        r += T[0] * s;
        w = x + r;
        if (ix >= 0x3FE59428)
        {
            v = (double)iy;
            return (double)(1 - ((hx >> 30) & 2)) * (v - 2.0 * (x - (w * w / (w + v) - r)));
        }
        if (iy == 1)
        {
            return w;
        }
        else
        {
            double a, t;
            z = w;
            z = SetLowWord(z, 0);
            v = r - (z - x);
            t = a = -1.0 / w;
            t = SetLowWord(t, 0);
            s = 1.0 + t * z;
            return t + a * (s + t * v);
        }
    }

    public static double Tan(double x)
    {
        if (!Enabled) { FallbackCount++; return Math.Tan(x); }
        int ix = HighWord(x) & 0x7FFFFFFF;
        if (ix <= 0x3FE921FB) return KernelTan(x, 0.0, 1);
        if (ix >= 0x7FF00000) return x - x;
        double[] y = new double[2];
        int n = LibmSinCos.RemPio2Public(x, y);
        return KernelTan(y[0], y[1], 1 - ((n & 1) << 1));
    }
}
