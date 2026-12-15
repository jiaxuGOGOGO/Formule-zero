/*  Math.sin / Math.cos —— 与 V8 (ieee754::sin / ieee754::cos = fdlibm s_sin.c / s_cos.c) 逐位一致的移植。
 *  来由（T-022）：Mono 的 Math.Sin(0.05425151283864988) = 0x3fabc35ddd8616c1，V8 = 0x3fabc35ddd8616c2（差 1 ulp）。
 *  ref 的 600 个 th 里 Math.Sin 有 3 个、Math.Cos 有 2 个与 V8 不同（html/qa/t022_sincos.txt）。
 *
 *  T-023：补全 |x| > pi/4 的路径。算法逐行取自 V8 13.6 (node 24 内置版本) src/base/ieee754.cc 的 fdlibm 版：
 *    __ieee754_rem_pio2（|x|<3pi/4 的 n=±1 特例、|x|<=2^19*pi/2 的 medium 路径（最多 3 轮 33 位块）、
 *    huge 路径）、__kernel_rem_pio2（two_over_pi / PIo2 表）、__kernel_sin(x,y,iy)、__kernel_cos(x,y)。
 *  不用 FMA（不调用 Math.FusedMultiplyAdd），全部是 C# double 的严格 IEEE 运算。
 *  非有限输入：按 V8 返回 x - x（NaN），不回退 System.Math；FallbackCount 保留但恒为 0。
 *  默认开启。要关（做对照）：环境变量 LIBM_SINCOS=0。
 */
using System;

public static class LibmSinCos
{
    public static readonly bool Enabled = Environment.GetEnvironmentVariable("LIBM_SINCOS") != "0";
    public static int FallbackCount;   // 保留 API；移植已覆盖全部有限 x，恒为 0

    const double S1 = -1.66666666666666324348e-01, S2 = 8.33333333332248946124e-03, S3 = -1.98412698298579493134e-04,
                 S4 = 2.75573137070700676789e-06, S5 = -2.50507602534068634195e-08, S6 = 1.58969099521155010221e-10;
    const double C1 = 4.16666666666666019037e-02, C2 = -1.38888888888741095749e-03, C3 = 2.48015872894767294178e-05,
                 C4 = -2.75573143513906633035e-07, C5 = 2.08757232129817482790e-09, C6 = -1.13596475577881948265e-11;

    static readonly int[] two_over_pi = {
        0xA2F983, 0x6E4E44, 0x1529FC, 0x2757D1, 0xF534DD, 0xC0DB62, 0x95993C,
        0x439041, 0xFE5163, 0xABDEBB, 0xC561B7, 0x246E3A, 0x424DD2, 0xE00649,
        0x2EEA09, 0xD1921C, 0xFE1DEB, 0x1CB129, 0xA73EE8, 0x8235F5, 0x2EBB44,
        0x84E99C, 0x7026B4, 0x5F7E41, 0x3991D6, 0x398353, 0x39F49C, 0x845F8B,
        0xBDF928, 0x3B1FF8, 0x97FFDE, 0x05980F, 0xEF2F11, 0x8B5A0A, 0x6D1F6D,
        0x367ECF, 0x27CB09, 0xB74F46, 0x3F669E, 0x5FEA2D, 0x7527BA, 0xC7EBE5,
        0xF17B3D, 0x0739F7, 0x8A5292, 0xEA6BFB, 0x5FB11F, 0x8D5D08, 0x560330,
        0x46FC7B, 0x6BABF0, 0xCFBC20, 0x9AF436, 0x1DA9E3, 0x91615E, 0xE61B08,
        0x659985, 0x5F14A0, 0x68408D, 0xFFD880, 0x4D7327, 0x310606, 0x1556CA,
        0x73A8C9, 0x60E27B, 0xC08C6B,
    };

    static readonly int[] npio2_hw = {
        0x3FF921FB, 0x400921FB, 0x4012D97C, 0x401921FB, 0x401F6A7A, 0x4022D97C,
        0x4025FDBB, 0x402921FB, 0x402C463A, 0x402F6A7A, 0x4031475C, 0x4032D97C,
        0x40346B9C, 0x4035FDBB, 0x40378FDB, 0x403921FB, 0x403AB41B, 0x403C463A,
        0x403DD85A, 0x403F6A7A, 0x40407E4C, 0x4041475C, 0x4042106C, 0x4042D97C,
        0x4043A28C, 0x40446B9C, 0x404534AC, 0x4045FDBB, 0x4046C6CB, 0x40478FDB,
        0x404858EB, 0x404921FB,
    };

    static readonly int[] init_jk = { 2, 3, 4, 6 };

    static readonly double[] PIo2 = {
        1.57079625129699707031e+00, 7.54978941586159635335e-08, 5.39030252995776476554e-15, 3.28200341580791294123e-22,
        1.27065575308067607349e-29, 1.22933308981111328932e-36, 2.73370053816464559624e-44, 2.16741683877804819444e-51,
    };

    const double zero = 0.0, one = 1.0, half = 0.5,
                 two24 = 1.67772160000000000000e+07, twon24 = 5.96046447753906250000e-08,
                 invpio2 = 6.36619772367581382433e-01,
                 pio2_1 = 1.57079632673412561417e+00, pio2_1t = 6.07710050650619224932e-11,
                 pio2_2 = 6.07710050630396597660e-11, pio2_2t = 2.02226624879595063154e-21,
                 pio2_3 = 2.02226624871116645580e-21, pio2_3t = 8.47842766036889956997e-32;

    static int HighWord(double x) { return unchecked((int)(BitConverter.DoubleToInt64Bits(x) >> 32)); }
    static uint LowWord(double x) { return unchecked((uint)(BitConverter.DoubleToInt64Bits(x) & 0xFFFFFFFFL)); }

    // scalbn：本文件内只会遇到结果为规格化数的情形（|n| 远小于 1022）；按 2 的幂相乘，精确。
    static double ScalbN(double x, int n)
    {
        if (n > 1023) { x *= Pow2(1023); n -= 1023; if (n > 1023) n = 1023; }
        else if (n < -1022) { x *= Pow2(-1022); n += 1022; if (n < -1022) n = -1022; }
        return x * Pow2(n);
    }
    static double Pow2(int n) { return BitConverter.Int64BitsToDouble((long)(n + 1023) << 52); }

    // __kernel_sin(x, y, iy)
    static double KernelSin(double x, double y, int iy)
    {
        int ix = HighWord(x) & 0x7fffffff;
        if (ix < 0x3e400000) { if ((int)x == 0) return x; }          // |x| < 2^-27
        double z = x * x, v = z * x;
        double r = S2 + z * (S3 + z * (S4 + z * (S5 + z * S6)));
        if (iy == 0) return x + v * (S1 + z * r);
        return x - ((z * (half * y - v * r) - y) - v * S1);
    }

    // __kernel_cos(x, y)
    static double KernelCos(double x, double y)
    {
        int ix = HighWord(x) & 0x7fffffff;
        if (ix < 0x3e400000) { if ((int)x == 0) return one; }
        double z = x * x;
        double r = z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * C6)))));
        if (ix < 0x3FD33333) return one - (0.5 * z - (z * r - x * y));   // |x| < 0.3
        double qx;
        if (ix > 0x3fe90000) qx = 0.28125;                              // x > 0.78125
        else qx = BitConverter.Int64BitsToDouble((long)(ix - 0x00200000) << 32);   // x/4
        double iz = 0.5 * z - qx, a = one - qx;
        return a - (iz - (z * r - x * y));
    }

    // __kernel_rem_pio2(x, y, e0, nx, prec, ipio2)
    static int KernelRemPio2(double[] x, double[] y, int e0, int nx, int prec, int[] ipio2)
    {
        int jz, jx, jv, jp, jk, carry, n, i, j, k, m, q0, ih;
        double z, fw;
        int[] iq = new int[20];
        double[] f = new double[20], fq = new double[20], q = new double[20];

        jk = init_jk[prec];
        jp = jk;

        jx = nx - 1;
        jv = (e0 - 3) / 24;
        if (jv < 0) jv = 0;
        q0 = e0 - 24 * (jv + 1);

        j = jv - jx;
        m = jx + jk;
        for (i = 0; i <= m; i++, j++) f[i] = (j < 0) ? zero : (double)ipio2[j];

        for (i = 0; i <= jk; i++)
        {
            for (j = 0, fw = 0.0; j <= jx; j++) fw += x[j] * f[jx + i - j];
            q[i] = fw;
        }

        jz = jk;
    recompute:
        for (i = 0, j = jz, z = q[jz]; j > 0; i++, j--)
        {
            fw = (double)(int)(twon24 * z);
            iq[i] = (int)(z - two24 * fw);
            z = q[j - 1] + fw;
        }

        z = ScalbN(z, q0);
        z -= 8.0 * Math.Floor(z * 0.125);
        n = (int)z;
        z -= (double)n;
        ih = 0;
        if (q0 > 0)
        {
            i = (iq[jz - 1] >> (24 - q0));
            n += i;
            iq[jz - 1] -= i << (24 - q0);
            ih = iq[jz - 1] >> (23 - q0);
        }
        else if (q0 == 0) ih = iq[jz - 1] >> 23;
        else if (z >= 0.5) ih = 2;

        if (ih > 0)
        {
            n += 1;
            carry = 0;
            for (i = 0; i < jz; i++)
            {
                j = iq[i];
                if (carry == 0)
                {
                    if (j != 0) { carry = 1; iq[i] = 0x1000000 - j; }
                }
                else iq[i] = 0xFFFFFF - j;
            }
            if (q0 > 0)
            {
                switch (q0)
                {
                    case 1: iq[jz - 1] &= 0x7FFFFF; break;
                    case 2: iq[jz - 1] &= 0x3FFFFF; break;
                }
            }
            if (ih == 2)
            {
                z = one - z;
                if (carry != 0) z -= ScalbN(one, q0);
            }
        }

        if (z == zero)
        {
            j = 0;
            for (i = jz - 1; i >= jk; i--) j |= iq[i];
            if (j == 0)
            {
                for (k = 1; jk >= k && iq[jk - k] == 0; k++) { }
                for (i = jz + 1; i <= jz + k; i++)
                {
                    f[jx + i] = (double)ipio2[jv + i];
                    for (j = 0, fw = 0.0; j <= jx; j++) fw += x[j] * f[jx + i - j];
                    q[i] = fw;
                }
                jz += k;
                goto recompute;
            }
        }

        if (z == 0.0)
        {
            jz -= 1;
            q0 -= 24;
            while (iq[jz] == 0) { jz--; q0 -= 24; }
        }
        else
        {
            z = ScalbN(z, -q0);
            if (z >= two24)
            {
                fw = (double)(int)(twon24 * z);
                iq[jz] = (int)(z - two24 * fw);
                jz += 1;
                q0 += 24;
                iq[jz] = (int)fw;
            }
            else iq[jz] = (int)z;
        }

        fw = ScalbN(one, q0);
        for (i = jz; i >= 0; i--)
        {
            q[i] = fw * (double)iq[i];
            fw *= twon24;
        }

        for (i = jz; i >= 0; i--)
        {
            for (fw = 0.0, k = 0; k <= jp && k <= jz - i; k++) fw += PIo2[k] * q[i + k];
            fq[jz - i] = fw;
        }

        // prec == 2 (only value used by __ieee754_rem_pio2); cases 0/1/3 kept for fidelity
        switch (prec)
        {
            case 0:
                fw = 0.0;
                for (i = jz; i >= 0; i--) fw += fq[i];
                y[0] = (ih == 0) ? fw : -fw;
                break;
            case 1:
            case 2:
                fw = 0.0;
                for (i = jz; i >= 0; i--) fw += fq[i];
                y[0] = (ih == 0) ? fw : -fw;
                fw = fq[0] - fw;
                for (i = 1; i <= jz; i++) fw += fq[i];
                y[1] = (ih == 0) ? fw : -fw;
                break;
            case 3:
                for (i = jz; i > 0; i--)
                {
                    fw = fq[i - 1] + fq[i];
                    fq[i] += fq[i - 1] - fw;
                    fq[i - 1] = fw;
                }
                for (i = jz; i > 1; i--)
                {
                    fw = fq[i - 1] + fq[i];
                    fq[i] += fq[i - 1] - fw;
                    fq[i - 1] = fw;
                }
                for (fw = 0.0, i = jz; i >= 2; i--) fw += fq[i];
                if (ih == 0) { y[0] = fq[0]; y[1] = fq[1]; y[2] = fw; }
                else { y[0] = -fq[0]; y[1] = -fq[1]; y[2] = -fw; }
                break;
        }
        return n & 7;
    }

    // __ieee754_rem_pio2(x, y)
    static int RemPio2(double x, double[] y)
    {
        double z, w, t, r, fn;
        double[] tx = new double[3];
        int e0, i, j, nx, n, ix, hx;
        uint low;

        z = 0;
        hx = HighWord(x);
        ix = hx & 0x7FFFFFFF;
        if (ix <= 0x3FE921FB) { y[0] = x; y[1] = 0; return 0; }
        if (ix < 0x4002D97C)
        {
            if (hx > 0)
            {
                z = x - pio2_1;
                if (ix != 0x3FF921FB)
                {
                    y[0] = z - pio2_1t;
                    y[1] = (z - y[0]) - pio2_1t;
                }
                else
                {
                    z -= pio2_2;
                    y[0] = z - pio2_2t;
                    y[1] = (z - y[0]) - pio2_2t;
                }
                return 1;
            }
            else
            {
                z = x + pio2_1;
                if (ix != 0x3FF921FB)
                {
                    y[0] = z + pio2_1t;
                    y[1] = (z - y[0]) + pio2_1t;
                }
                else
                {
                    z += pio2_2;
                    y[0] = z + pio2_2t;
                    y[1] = (z - y[0]) + pio2_2t;
                }
                return -1;
            }
        }
        if (ix <= 0x413921FB)
        {
            t = Math.Abs(x);
            n = (int)(t * invpio2 + half);
            fn = (double)n;
            r = t - fn * pio2_1;
            w = fn * pio2_1t;
            if (n < 32 && ix != npio2_hw[n - 1])
            {
                y[0] = r - w;
            }
            else
            {
                uint high;
                j = ix >> 20;
                y[0] = r - w;
                high = (uint)HighWord(y[0]);
                i = j - (int)((high >> 20) & 0x7FF);
                if (i > 16)
                {
                    t = r;
                    w = fn * pio2_2;
                    r = t - w;
                    w = fn * pio2_2t - ((t - r) - w);
                    y[0] = r - w;
                    high = (uint)HighWord(y[0]);
                    i = j - (int)((high >> 20) & 0x7FF);
                    if (i > 49)
                    {
                        t = r;
                        w = fn * pio2_3;
                        r = t - w;
                        w = fn * pio2_3t - ((t - r) - w);
                        y[0] = r - w;
                    }
                }
            }
            y[1] = (r - y[0]) - w;
            if (hx < 0) { y[0] = -y[0]; y[1] = -y[1]; return -n; }
            return n;
        }
        if (ix >= 0x7FF00000) { y[0] = y[1] = x - x; return 0; }
        low = LowWord(x);
        e0 = (ix >> 20) - 1046;
        {
            int newHigh = unchecked(ix - (e0 << 20));
            z = BitConverter.Int64BitsToDouble(((long)(uint)newHigh << 32) | (long)low);
        }
        for (i = 0; i < 2; i++)
        {
            tx[i] = (double)(int)z;
            z = (z - tx[i]) * two24;
        }
        tx[2] = z;
        nx = 3;
        while (tx[nx - 1] == zero) nx--;
        n = KernelRemPio2(tx, y, e0, nx, 2, two_over_pi);
        if (hx < 0) { y[0] = -y[0]; y[1] = -y[1]; return -n; }
        return n;
    }

    // T-023: 供 LibmTan 复用的只读转发（不改 RemPio2 本身）
    public static int RemPio2Public(double x, double[] y) { return RemPio2(x, y); }

    public static double Sin(double x)
    {
        if (!Enabled) return Math.Sin(x);
        int ix = HighWord(x) & 0x7fffffff;
        if (ix <= 0x3fe921fb) return KernelSin(x, 0.0, 0);              // |x| <= ~pi/4
        if (ix >= 0x7ff00000) return x - x;                             // Inf / NaN
        double[] y = new double[2];
        int n = RemPio2(x, y);
        switch (n & 3)
        {
            case 0: return KernelSin(y[0], y[1], 1);
            case 1: return KernelCos(y[0], y[1]);
            case 2: return -KernelSin(y[0], y[1], 1);
            default: return -KernelCos(y[0], y[1]);
        }
    }

    public static double Cos(double x)
    {
        if (!Enabled) return Math.Cos(x);
        int ix = HighWord(x) & 0x7fffffff;
        if (ix <= 0x3fe921fb) return KernelCos(x, 0.0);
        if (ix >= 0x7ff00000) return x - x;
        double[] y = new double[2];
        int n = RemPio2(x, y);
        switch (n & 3)
        {
            case 0: return KernelCos(y[0], y[1]);
            case 1: return -KernelSin(y[0], y[1], 1);
            case 2: return -KernelCos(y[0], y[1]);
            default: return KernelSin(y[0], y[1], 1);
        }
    }
}
