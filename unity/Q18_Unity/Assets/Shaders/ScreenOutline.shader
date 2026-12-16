// T-027: screen-space outline for the Built-in RP. Zero new packages: it reads _CameraDepthNormalsTexture (Camera.depthTextureMode |= DepthNormals).
//
// What it fixes compared with the T-002 version of this file:
//  * the T-002 depth threshold was an ABSOLUTE 0.02 on the 0..1 linear depth = 2 m on a 100 m far plane, which can never fire on a 1.5 m car;
//    here the depth edge is RELATIVE (|dz| / z) so it does not drift with distance;
//  * the contact ring between car and ground has no depth jump (the two surfaces meet), only a normal jump (side wall -> floor, ~90 deg);
//    the normal term is what draws it -- this is exactly the part the T-002 inverted-hull method could not draw;
//  * line width is defined in SCREEN PIXELS (sampling offset = N px of _MainTex_TexelSize), so it does not change with camera distance;
//  * output is a hard 0/1 mask blended to pure black (no semi-transparent grey).
//
// Kernel: 8 directions x 2 radii (r = _OutlineWidth and r/2) = 16 taps around the pixel. A pixel is "edge" if ANY tap differs from the centre pixel
// (sky/non-sky, relative depth jump, or normal jump). Because every pixel within r px of a discontinuity sees it, the drawn band is ~2r px wide.
// Sky: depth ~ 1 (nothing written); it is treated as a very far surface so the car/sky silhouette is a depth edge, but sky-vs-sky is never an edge.
Shader "Q18/ScreenOutline"
{
    Properties
    {
        _MainTex ("Texture", 2D) = "white" {}
        _OutlineColor ("Outline Color", Color) = (0,0,0,1)
        _OutlineWidth ("Outline half-width (px)", Float) = 1.5
        _DepthRel ("Relative second-difference depth threshold", Float) = 0.04
        _NormalDot ("Normal edge: 1 - dot threshold", Float) = 0.30
        _Radii ("Number of sampling radii (1 or 2)", Float) = 1
        // ---- T-033 additions. Every one of them defaults to OFF, so with the defaults this file draws exactly what the T-027 version drew. ----
        _InvertDark ("Invert line colour on dark surfaces (0/1)", Float) = 0
        _DarkLineColor ("Line colour on dark surfaces", Color) = (1,1,1,1)
        _DarkThreshold ("Local luminance below which the line turns to _DarkLineColor", Float) = 0.35
        _DarkRadius ("Decision neighbourhood radius (px, integer)", Float) = 3
        _FarCull ("Ignore edges whose nearest side is farther than this many metres (0 = off)", Float) = 0
    }
    SubShader
    {
        Cull Off ZWrite Off ZTest Always
        Pass
        {
            CGPROGRAM
            #pragma vertex vert_img
            #pragma fragment frag
            #pragma target 3.0      // T-033: tex2Dlod in the dark-line branch
            #include "UnityCG.cginc"

            sampler2D _MainTex;
            float4 _MainTex_TexelSize;
            sampler2D _CameraDepthNormalsTexture;
            fixed4 _OutlineColor;
            float _OutlineWidth;
            float _DepthRel;
            float _NormalDot;
            float _Radii;
            float _InvertDark;
            fixed4 _DarkLineColor;
            float _DarkThreshold;
            float _DarkRadius;
            float _FarCull;

            // linear eye depth in metres + view-space normal; sky (nothing rendered) comes back as depth ~ 1 -> far plane
            void Fetch(float2 uv, out float z, out float3 n)
            {
                float d01;
                DecodeDepthNormal(tex2D(_CameraDepthNormalsTexture, uv), d01, n);
                z = d01 * _ProjectionParams.z;      // 0..1 -> metres (far plane = _ProjectionParams.z)
            }

            fixed4 frag(v2f_img i) : SV_Target
            {
                fixed4 col = tex2D(_MainTex, i.uv);
                float z0; float3 n0; Fetch(i.uv, z0, n0);
                bool sky0 = z0 > _ProjectionParams.z * 0.999;

                // 4 axes (each used as a +d / -d pair) x 2 radii (r and r/2) = 16 taps: a filled disc, so a 2.5-3 px band is closed on diagonals too
                const float2 dirs[4] = { float2(1,0), float2(0.7071,0.7071), float2(0,1), float2(-0.7071,0.7071) };
                float edge = 0;
                [unroll] for (int k = 0; k < 4; k++)
                {
                    [unroll] for (int rr = 0; rr < 2; rr++)
                    {
                        if (rr >= _Radii) continue;
                        float r = _OutlineWidth * (rr == 0 ? 1.0 : 0.5);
                        float2 off = dirs[k] * r * _MainTex_TexelSize.xy;
                        float zA; float3 nA; Fetch(i.uv + off, zA, nA);
                        float zB; float3 nB; Fetch(i.uv - off, zB, nB);
                        bool skyA = zA > _ProjectionParams.z * 0.999, skyB = zB > _ProjectionParams.z * 0.999;
                        // silhouette: sky on one side of the centre pixel and not on the other (or centre differs from a tap)
                        float sil = (sky0 != skyA || sky0 != skyB) ? 1.0 : 0.0;
                        bool solid = !sky0 && !skyA && !skyB;
                        // depth: SECOND difference z(+d)+z(-d)-2 z0 (relative). It is exactly 0 on any plane however grazing, so the far ground
                        // near the horizon does not light up (the first-difference version of this shader drew a 15-45 px black band there).
                        float curv = abs(zA + zB - 2.0 * z0) / max(0.05, z0);
                        // A depth edge is only trusted when the surface orientation also changes (dot < 0.98) or the jump is huge (> 4x the threshold).
                        // On a grazing plane (ground seen from 7 cm above the floor) the 16-bit depth quantisation alone can exceed _DepthRel, but the normal stays
                        // constant there -- that produced a 25 px black band on the horizon in the low "under" shot.
                        bool nChanged = dot(n0, nA) < 0.98 || dot(n0, nB) < 0.98;
                        float dep = (solid && curv > _DepthRel && (nChanged || curv > _DepthRel * 4.0)) ? 1.0 : 0.0;
                        // crease / contact: normals differ. Car wall -> ground is ~90 deg even though depth is continuous there.
                        float nor = (solid && ((1.0 - dot(n0, nA)) > _NormalDot || (1.0 - dot(n0, nB)) > _NormalDot)) ? 1.0 : 0.0;
                        // T-033: far-field cull. With _FarCull = 0 keep is exactly 1.0 and this line is the T-027 line.
                        // The edge is dropped only when ALL THREE samples (centre and both taps) are farther than _FarCull, i.e. when nothing near is involved: a
                        // car edge against the sky always has the car (near) in one of the three, so the silhouette keeps its full width. (A version that decided on the
                        // centre pixel alone dropped the sky-side half of every silhouette line: side view outer-line width median 2.0 px instead of 3.)
                        float keep = (_FarCull > 0.0 && min(z0, min(zA, zB)) > _FarCull) ? 0.0 : 1.0;
                        edge = max(edge, keep * max(sil, max(dep, nor)));
                    }
                }
                fixed4 lineCol = _OutlineColor;
                // T-033 dark-surface branch (off by default). Colour of the line = black where the LOCAL surface is bright, white where it is dark.
                // "Local" = the brightest of the centre pixel and 8 pixels at an INTEGER offset of _DarkRadius (3 px) around it, in the image BEFORE the outline
                // (_MainTex), BT.601 luminance. The neighbourhood is wider than the 3 px band, so every pixel of the band across one edge makes the same
                // decision (a narrower one splits a band into a black half and a white half at a light/dark crease). Switch = hard compare, no blend.
                if (_InvertDark > 0.5 && edge > 0.5)
                {
                    float2 t = _MainTex_TexelSize.xy;
                    float r = _DarkRadius, rd = floor(r * 0.7071 + 0.5);
                    const float2 o8[8] = { float2(1,0), float2(-1,0), float2(0,1), float2(0,-1), float2(1,1), float2(-1,1), float2(1,-1), float2(-1,-1) };
                    float3 w601 = float3(0.299, 0.587, 0.114);
                    float lmax = dot(tex2Dlod(_MainTex, float4(i.uv, 0, 0)).rgb, w601);
                    [unroll] for (int q = 0; q < 8; q++)
                    {
                        float2 off = (q < 4 ? o8[q] * r : o8[q] * rd) * t;
                        lmax = max(lmax, dot(tex2Dlod(_MainTex, float4(i.uv + off, 0, 0)).rgb, w601));
                    }
                    lineCol = (lmax >= _DarkThreshold) ? _OutlineColor : _DarkLineColor;
                }
                return lerp(col, lineCol, edge);   // edge is exactly 0 or 1 -> hard line, pure colour
            }
            ENDCG
        }
    }
    FallBack Off
}
