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
                // Simple directional lighting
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
                // Transform vertex to clip space
                float4 clipPos = UnityObjectToClipPos(v.vertex);

                // Transform normal to clip space direction
                float3 clipNormal = mul((float3x3)UNITY_MATRIX_VP,
                                        mul((float3x3)unity_ObjectToWorld, v.normal));

                // Normalize in screen space (account for aspect ratio)
                float2 screenNormal = normalize(clipNormal.xy);

                // Offset in clip space by fixed pixel width
                // _ScreenParams.xy = (width, height)
                float2 offset = screenNormal * (_OutlineWidth / _ScreenParams.xy) * 2.0;

                // Scale by w to maintain constant screen-space width
                clipPos.xy += offset * clipPos.w;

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
