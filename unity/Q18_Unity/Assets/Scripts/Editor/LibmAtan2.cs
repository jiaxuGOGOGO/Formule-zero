/*  Math.atan / Math.atan2 —— 与 V8 (ieee754::atan / ieee754::atan2 = fdlibm s_atan.c / e_atan2.c，
 *  v8 13.6-lkgr src/base/ieee754.cc) 逐位一致的移植。
 *  来由（T-023）：node v24 / V8 13.6 的 Math.atan/atan2 走 fdlibm；Mono/.NET 的 Math.Atan/Atan2 走 C 运行库，末位可能差 1 ulp。
 *  逐行照抄：atan 的 atanhi/atanlo/aT 表与 id 分支；atan2 的全部特殊情形（NaN、x==1.0、
 *  m=((hy>>31)&1)|((hx>>30)&2) 象限、零/Inf、k=(iy-ix)>>20 的大比值捷径、|y/x|<2^-60 -> z=0、pi_lo 修正）。
 *  只用严格 double 运算，不使用 Math.FusedMultiplyAdd。
 *  默认开启。要关（做对照）：环境变量 LIBM_ATAN2=0；关闭时退回 Math.Atan/Math.Atan2 并累计 FallbackCount。
 *  Enabled==true 时 FallbackCount 恒为 0（含 NaN/Inf/零输入）。
 */
using System;

public static class LibmAtan2
{
    public static readonly bool Enabled = Environment.GetEnvironmentVariable("LIBM_ATAN2") != "0";
    public static long FallbackCount;

    // 对应 C++ 的 static volatile double tiny / pi_lo / huge（非 const，避免编译期折叠）
    static double tiny = 1.0e-300;
    static double pi_lo = 1.2246467991473531772E-16;   // 0x3CA1A626, 0x33145C07
    static double hugeV = 1.0e300;

    static readonly double[] atanhi = {
        4.63647609000806093515e-01, // atan(0.5)hi 0x3FDDAC67, 0x0561BB4F
        7.85398163397448278999e-01, // atan(1.0)hi 0x3FE921FB, 0x54442D18
        9.82793723247329054082e-01, // atan(1.5)hi 0x3FEF730B, 0xD281F69B
        1.57079632679489655800e+00, // atan(inf)hi 0x3FF921FB, 0x54442D18
    };
    static readonly double[] atanlo = {
        2.26987774529616870924e-17, // atan(0.5)lo 0x3C7A2B7F, 0x222F65E2
        3.06161699786838301793e-17, // atan(1.0)lo 0x3C81A626, 0x33145C07
        1.39033110312309984516e-17, // atan(1.5)lo 0x3C700788, 0x7AF0CBBD
        6.12323399573676603587e-17, // atan(inf)lo 0x3C91A626, 0x33145C07
    };
    static readonly double[] aT = {
        3.33333333333329318027e-01,  // 0x3FD55555, 0x5555550D
        -1.99999999998764832476e-01, // 0xBFC99999, 0x9998EBC4
        1.42857142725034663711e-01,  // 0x3FC24924, 0x920083FF
        -1.11111104054623557880e-01, // 0xBFBC71C6, 0xFE231671
        9.09088713343650656196e-02,  // 0x3FB745CD, 0xC54C206E
        -7.69187620504482999495e-02, // 0xBFB3B0F2, 0xAF749A6D
        6.66107313738753120669e-02,  // 0x3FB10D66, 0xA0D03D51
        -5.83357013379057348645e-02, // 0xBFADDE2D, 0x52DEFD9A
        4.97687799461593236017e-02,  // 0x3FA97B4B, 0x24760DEB
        -3.65315727442169155270e-02, // 0xBFA2B444, 0x2C6A6C2F
        1.62858201153657823623e-02,  // 0x3F90AD3A, 0xE322DA11
    };

    public static double Atan(double x)
    {
        if (!Enabled) { FallbackCount++; return Math.Atan(x); }
        return AtanCore(x);
    }

    public static double Atan2(double y, double x)
    {
        if (!Enabled) { FallbackCount++; return Math.Atan2(y, x); }
        return Atan2Core(y, x);
    }

    static double AtanCore(double x)
    {
        const double one = 1.0;
        double w, s1, s2, z;
        int ix, hx, id;

        long bx = BitConverter.DoubleToInt64Bits(x);
        hx = (int)(bx >> 32);
        ix = hx & 0x7FFFFFFF;
        if (ix >= 0x44100000)
        { // |x| >= 2^66
            uint low = (uint)(bx & 0xFFFFFFFFL);
            if (ix > 0x7FF00000 || (ix == 0x7FF00000 && (low != 0)))
                return x + x; // NaN
            if (hx > 0)
                return atanhi[3] + atanlo[3];
            else
                return -atanhi[3] - atanlo[3];
        }
        if (ix < 0x3FDC0000)
        { // |x| < 0.4375
            if (ix < 0x3E400000)
            { // |x| < 2^-27
                if (hugeV + x > one) return x; // raise inexact
            }
            id = -1;
        }
        else
        {
            x = Math.Abs(x);
            if (ix < 0x3FF30000)
            { // |x| < 1.1875
                if (ix < 0x3FE60000)
                { // 7/16 <= |x| < 11/16
                    id = 0;
                    x = (2.0 * x - one) / (2.0 + x);
                }
                else
                { // 11/16 <= |x| < 19/16
                    id = 1;
                    x = (x - one) / (x + one);
                }
            }
            else
            {
                if (ix < 0x40038000)
                { // |x| < 2.4375
                    id = 2;
                    x = (x - 1.5) / (one + 1.5 * x);
                }
                else
                { // 2.4375 <= |x| < 2^66
                    id = 3;
                    x = -1.0 / x;
                }
            }
        }
        // end of argument reduction
        z = x * x;
        w = z * z;
        // break sum from i=0 to 10 aT[i]z**(i+1) into odd and even poly
        s1 = z * (aT[0] + w * (aT[2] + w * (aT[4] + w * (aT[6] + w * (aT[8] + w * aT[10])))));
        s2 = w * (aT[1] + w * (aT[3] + w * (aT[5] + w * (aT[7] + w * aT[9]))));
        if (id < 0)
        {
            return x - x * (s1 + s2);
        }
        else
        {
            z = atanhi[id] - ((x * (s1 + s2) - atanlo[id]) - x);
            return (hx < 0) ? -z : z;
        }
    }

    static double Atan2Core(double y, double x)
    {
        const double zero = 0.0;
        const double pi_o_4 = 7.8539816339744827900E-01; // 0x3FE921FB, 0x54442D18
        const double pi_o_2 = 1.5707963267948965580E+00; // 0x3FF921FB, 0x54442D18
        const double pi = 3.1415926535897931160E+00;     // 0x400921FB, 0x54442D18

        double z;
        int k, m, hx, hy, ix, iy;
        uint lx, ly;

        long bx = BitConverter.DoubleToInt64Bits(x);
        hx = (int)(bx >> 32); lx = (uint)(bx & 0xFFFFFFFFL);
        ix = hx & 0x7FFFFFFF;
        long by = BitConverter.DoubleToInt64Bits(y);
        hy = (int)(by >> 32); ly = (uint)(by & 0xFFFFFFFFL);
        iy = hy & 0x7FFFFFFF;
        if ((uint)(ix | (int)((lx | unchecked((uint)(-(int)lx))) >> 31)) > 0x7FF00000u ||
            (uint)(iy | (int)((ly | unchecked((uint)(-(int)ly))) >> 31)) > 0x7FF00000u)
        {
            return x + y; // x or y is NaN
        }
        if ((unchecked(hx - 0x3FF00000) | (int)lx) == 0)
        {
            return AtanCore(y); // x = 1.0
        }
        m = ((hy >> 31) & 1) | ((hx >> 30) & 2); // 2*sign(x)+sign(y)

        // when y = 0
        if ((iy | (int)ly) == 0)
        {
            switch (m)
            {
                case 0:
                case 1:
                    return y; // atan(+-0,+anything) = +-0
                case 2:
                    return pi + tiny; // atan(+0,-anything) = pi
                case 3:
                    return -pi - tiny; // atan(-0,-anything) = -pi
            }
        }
        // when x = 0
        if ((ix | (int)lx) == 0) return (hy < 0) ? -pi_o_2 - tiny : pi_o_2 + tiny;

        // when x is INF
        if (ix == 0x7FF00000)
        {
            if (iy == 0x7FF00000)
            {
                switch (m)
                {
                    case 0:
                        return pi_o_4 + tiny; // atan(+INF,+INF)
                    case 1:
                        return -pi_o_4 - tiny; // atan(-INF,+INF)
                    case 2:
                        return 3.0 * pi_o_4 + tiny; // atan(+INF,-INF)
                    case 3:
                        return -3.0 * pi_o_4 - tiny; // atan(-INF,-INF)
                }
            }
            else
            {
                switch (m)
                {
                    case 0:
                        return zero; // atan(+...,+INF)
                    case 1:
                        return -zero; // atan(-...,+INF)
                    case 2:
                        return pi + tiny; // atan(+...,-INF)
                    case 3:
                        return -pi - tiny; // atan(-...,-INF)
                }
            }
        }
        // when y is INF
        if (iy == 0x7FF00000) return (hy < 0) ? -pi_o_2 - tiny : pi_o_2 + tiny;

        // compute y/x
        k = (iy - ix) >> 20;
        if (k > 60)
        { // |y/x| > 2**60
            z = pi_o_2 + 0.5 * pi_lo;
            m &= 1;
        }
        else if (hx < 0 && k < -60)
        {
            z = 0.0; // 0 > |y|/x > -2**-60
        }
        else
        {
            z = AtanCore(Math.Abs(y / x)); // safe to do y/x
        }
        switch (m)
        {
            case 0:
                return z; // atan(+,+)
            case 1:
                return -z; // atan(-,+)
            case 2:
                return pi - (z - pi_lo); // atan(+,-)
            default: // case 3
                return (z - pi_lo) - pi; // atan(-,-)
        }
    }
}
