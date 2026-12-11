Shader "Q18/ScreenOutline"
{
    Properties
    {
        _MainTex ("Screen", 2D) = "white" {}
        _OutlineColor ("Outline Color", Color) = (0, 0, 0, 1)
        _OutlineWidth ("Outline Width (px)", Float) = 3.0
        _DepthThreshold ("Depth Threshold", Float) = 0.02
        _NormalThreshold ("Normal Threshold", Float) = 0.4
        _OutlineMask ("Outline Layer Mask", Float) = 1.0
    }
    SubShader
    {
        Tags { "RenderType"="Opaque" }
        ZTest Always Cull Off ZWrite Off

        Pass
        {
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #include "UnityCG.cginc"

            sampler2D _MainTex;
            float4 _MainTex_TexelSize;
            sampler2D _CameraDepthNormalsTexture;
            fixed4 _OutlineColor;
            float _OutlineWidth;
            float _DepthThreshold;
            float _NormalThreshold;

            struct v2f
            {
                float4 pos : SV_POSITION;
                float2 uv : TEXCOORD0;
            };

            v2f vert(appdata_full v)
            {
                v2f o;
                o.pos = UnityObjectToClipPos(v.vertex);
                o.uv = v.texcoord;
                return o;
            }

            void DecodeDepthNormal(float2 uv, out float depth, out float3 normal)
            {
                float4 cdn = tex2D(_CameraDepthNormalsTexture, uv);
                DecodeDepthNormal(cdn, depth, normal);
            }

            float EdgeDetect(float2 uv, float2 offset)
            {
                float d0, d1, d2, d3, d4;
                float3 n0, n1, n2, n3, n4;

                DecodeDepthNormal(uv, d0, n0);
                DecodeDepthNormal(uv + offset * float2(1, 0), d1, n1);
                DecodeDepthNormal(uv - offset * float2(1, 0), d2, n2);
                DecodeDepthNormal(uv + offset * float2(0, 1), d3, n3);
                DecodeDepthNormal(uv - offset * float2(0, 1), d4, n4);

                // Depth edge: compare center with 4 neighbors
                float depthEdge = 0;
                depthEdge = max(depthEdge, abs(d0 - d1));
                depthEdge = max(depthEdge, abs(d0 - d2));
                depthEdge = max(depthEdge, abs(d0 - d3));
                depthEdge = max(depthEdge, abs(d0 - d4));
                depthEdge = depthEdge > _DepthThreshold ? 1 : 0;

                // Normal edge: dot product difference
                float normalEdge = 0;
                normalEdge = max(normalEdge, 1 - dot(n0, n1));
                normalEdge = max(normalEdge, 1 - dot(n0, n2));
                normalEdge = max(normalEdge, 1 - dot(n0, n3));
                normalEdge = max(normalEdge, 1 - dot(n0, n4));
                normalEdge = normalEdge > _NormalThreshold ? 1 : 0;

                // Sky pixels (depth ~1) should not produce edges
                float isSky = d0 > 0.99 ? 1 : 0;

                return saturate((depthEdge + normalEdge) * (1 - isSky));
            }

            fixed4 frag(v2f i) : SV_Target
            {
                fixed4 col = tex2D(_MainTex, i.uv);

                // Multi-sample for wider outline: sample at 1px and 2px offsets
                float2 texel = _MainTex_TexelSize.xy;
                float edge = 0;

                // Sample at multiple radii for configurable width
                for (float r = 1.0; r <= _OutlineWidth; r += 1.0)
                {
                    edge = max(edge, EdgeDetect(i.uv, texel * r));
                }

                // Hard edge: no semi-transparency
                return lerp(col, _OutlineColor, edge);
            }
            ENDCG
        }
    }
    FallBack Off
}
