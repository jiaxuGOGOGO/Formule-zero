/*  Math.exp —— 与 V8 (ieee754::exp = fdlibm e_exp.c，v8 13.6-lkgr src/base/ieee754.cc) 逐位一致的移植。
 *  来由（T-023）：node v24 / V8 13.6 的 Math.exp 走 fdlibm；Mono/.NET 的 Math.Exp 走 C 运行库，末位可能差 1 ulp。
 *  算法逐行照抄：非有限/溢出/下溢、|x|<2^-28 微小分支、|x|>0.5ln2 的约化（含 1.5ln2 分支与 exp(1)=E 特例）、
 *  P1..P5 多项式、末尾按 k 缩放（k>=-1021 与 k<-1021 两种，后者乘 2^-1000；k==1024 乘两次）。
 *  只用严格 double 运算，不使用 Math.FusedMultiplyAdd。
 *  默认开启。要关（做对照）：环境变量 LIBM_EXP=0；关闭时退回 Math.Exp 并累计 FallbackCount。
 *  Enabled==true 时 FallbackCount 恒为 0（含 NaN/Inf 输入，按 V8 直接返回 x+x / x / 0）。
 */
using System;

public static class LibmExp
{
    public static bool Enabled = Environment.GetEnvironmentVariable("LIBM_EXP") != "0";
    public static long FallbackCount;

    // 对应 C++ 的 static volatile double huge / twom1000 / two1023（非 const，避免编译期折叠）
    static double huge = 1.0e+300;
    static double twom1000 = 9.33263618503218878990e-302;   // 2**-1000 = 0x01700000,0
    static double two1023 = 8.988465674311579539e307;       // 0x1p1023

    static readonly double[] halF = { 0.5, -0.5 };
    static readonly double[] ln2HI = { 6.93147180369123816490e-01, -6.93147180369123816490e-01 };  // 0x3FE62E42,0xFEE00000
    static readonly double[] ln2LO = { 1.90821492927058770002e-10, -1.90821492927058770002e-10 };  // 0x3DEA39EF,0x35793C76

    public static double Exp(double x)
    {
        if (!Enabled) { FallbackCount++; return Math.Exp(x); }

        const double one = 1.0;
        const double o_threshold = 7.09782712893383973096e+02;   // 0x40862E42, 0xFEFA39EF
        const double u_threshold = -7.45133219101941108420e+02;  // 0xC0874910, 0xD52D3051
        const double invln2 = 1.44269504088896338700e+00;        // 0x3FF71547, 0x652B82FE
        const double P1 = 1.66666666666666019037e-01;            // 0x3FC55555, 0x5555553E
        const double P2 = -2.77777777770155933842e-03;           // 0xBF66C16C, 0x16BEBD93
        const double P3 = 6.61375632143793436117e-05;            // 0x3F11566A, 0xAF25DE2C
        const double P4 = -1.65339022054652515390e-06;           // 0xBEBBBD41, 0xC5D26BF1
        const double P5 = 4.13813679705723846039e-08;            // 0x3E663769, 0x72BEA4D0
        const double E = 2.718281828459045;                      // 0x4005BF0A, 0x8B145769

        double y, hi = 0.0, lo = 0.0, c, t, twopk;
        int k = 0, xsb;
        long bitsX = BitConverter.DoubleToInt64Bits(x);
        uint hx = (uint)((ulong)bitsX >> 32);
        xsb = (int)((hx >> 31) & 1);   // sign bit of x
        hx &= 0x7FFFFFFF;              // high word of |x|

        // filter out non-finite argument
        if (hx >= 0x40862E42)
        {
            if (hx >= 0x7FF00000)
            {
                uint lx = (uint)((ulong)bitsX & 0xFFFFFFFFUL);
                if (((hx & 0xFFFFF) | lx) != 0)
                    return x + x;                       // NaN
                else
                    return (xsb == 0) ? x : 0.0;        // exp(+-inf) = {inf, 0}
            }
            if (x > o_threshold) return huge * huge;            // overflow
            if (x < u_threshold) return twom1000 * twom1000;    // underflow
        }

        // argument reduction
        if (hx > 0x3FD62E42)            // |x| > 0.5 ln2
        {
            if (hx < 0x3FF0A2B2)        // and |x| < 1.5 ln2
            {
                if (x == 1.0) return E;
                hi = x - ln2HI[xsb];
                lo = ln2LO[xsb];
                k = 1 - xsb - xsb;
            }
            else
            {
                k = (int)(invln2 * x + halF[xsb]);
                t = k;
                hi = x - t * ln2HI[0];  // t*ln2HI is exact here
                lo = t * ln2LO[0];
            }
            x = hi - lo;
        }
        else if (hx < 0x3E300000)       // |x| < 2**-28
        {
            if (huge + x > one) return one + x;
        }
        else
        {
            k = 0;
        }

        // x is now in primary range
        t = x * x;
        if (k >= -1021)
        {
            uint hiw = unchecked(0x3FF00000u + ((uint)k << 20));
            twopk = BitConverter.Int64BitsToDouble((long)((ulong)hiw << 32));
        }
        else
        {
            uint hiw = unchecked(0x3FF00000u + ((uint)(k + 1000) << 20));
            twopk = BitConverter.Int64BitsToDouble((long)((ulong)hiw << 32));
        }
        c = x - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
        if (k == 0)
        {
            return one - ((x * c) / (c - 2.0) - x);
        }
        else
        {
            y = one - ((lo - (x * c) / (2.0 - c)) - hi);
        }
        if (k >= -1021)
        {
            if (k == 1024) return y * 2.0 * two1023;
            return y * twopk;
        }
        else
        {
            return y * twopk * twom1000;
        }
    }
}
