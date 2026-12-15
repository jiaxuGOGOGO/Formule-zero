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
    }
    SubShader
    {
        Cull Off ZWrite Off ZTest Always
        Pass
        {
            CGPROGRAM
            #pragma vertex vert_img
            #pragma fragment frag
            #include "UnityCG.cginc"

            sampler2D _MainTex;
            float4 _MainTex_TexelSize;
            sampler2D _CameraDepthNormalsTexture;
            fixed4 _OutlineColor;
            float _OutlineWidth;
            float _DepthRel;
            float _NormalDot;
            float _Radii;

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
                        edge = max(edge, max(sil, max(dep, nor)));
                    }
                }
                return lerp(col, _OutlineColor, edge);   // edge is exactly 0 or 1 -> hard pure-black line
            }
            ENDCG
        }
    }
    FallBack Off
}
