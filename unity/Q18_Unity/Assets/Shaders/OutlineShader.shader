Shader "Q18/Outline"
{
    Properties
    {
        _Color ("Base Color", Color) = (0.7, 0.7, 0.7, 1)
        _OutlineColor ("Outline Color", Color) = (0, 0, 0, 1)
        _OutlineWidth ("Outline Width (px)", Float) = 3.0
    }
    SubShader
    {
        Tags { "RenderType"="Opaque" "Queue"="Geometry" }

        // Pass 0: Normal solid rendering
        Pass
        {
            Name "BASE"
            Cull Back
            ZWrite On
            ZTest LEqual

            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #include "UnityCG.cginc"

            fixed4 _Color;

            struct appdata
            {
                float4 vertex : POSITION;
                float3 normal : NORMAL;
            };

            struct v2f
            {
                float4 pos : SV_POSITION;
                float3 worldNormal : TEXCOORD0;
            };

            v2f vert(appdata v)
            {
                v2f o;
                o.pos = UnityObjectToClipPos(v.vertex);
                o.worldNormal = UnityObjectToWorldNormal(v.normal);
                return o;
            }

            fixed4 frag(v2f i) : SV_Target
            {
                float3 lightDir = normalize(float3(0.3, 1.0, 0.5));
                float ndl = saturate(dot(normalize(i.worldNormal), lightDir));
                float light = 0.3 + 0.7 * ndl;
                return _Color * light;
            }
            ENDCG
        }

        // Pass 1: Outline (inverse hull, screen-space constant width)
        Pass
        {
            Name "OUTLINE"
            Cull Front
            ZWrite On
            ZTest LEqual

            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #include "UnityCG.cginc"

            fixed4 _OutlineColor;
            float _OutlineWidth;

            struct appdata
            {
                float4 vertex : POSITION;
                float3 normal : NORMAL;
            };

            struct v2f
            {
                float4 pos : SV_POSITION;
            };

            v2f vert(appdata v)
            {
                v2f o;
                float4 clipPos = UnityObjectToClipPos(v.vertex);

                // Normal in view space (no projection distortion)
                float3 viewNormal = normalize(mul((float3x3)UNITY_MATRIX_IT_MV, v.normal));

                // Use XY for screen direction; for normals pointing at camera (z≈±1),
                // use vertex position in view space as fallback direction
                float2 dir = viewNormal.xy;
                float xyLen = length(dir);
                float3 viewPos = mul(UNITY_MATRIX_MV, v.vertex).xyz;
                // Blend: when normal faces camera, use position-based direction
                float blend = smoothstep(0.0, 0.1, xyLen);
                dir = lerp(normalize(viewPos.xy + float2(0.001, 0.001)), dir / max(xyLen, 0.001), blend);
                dir = normalize(dir);

                // Offset in NDC pixels
                float2 pixelSize = 2.0 / _ScreenParams.xy;
                clipPos.xy += dir * pixelSize * _OutlineWidth * clipPos.w;

                o.pos = clipPos;
                return o;
            }

            fixed4 frag(v2f i) : SV_Target
            {
                return _OutlineColor;
            }
            ENDCG
        }
    }
    FallBack "Diffuse"
}
