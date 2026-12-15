// T-027 feasibility probe shader (kept only as evidence for the receipt): visualises _CameraDepthNormalsTexture.
// R,G,B = decoded view normal * 0.5 + 0.5 ; if the texture is missing/all zero the output is a flat colour.
Shader "Hidden/T027DepthVis"
{
    Properties { _MainTex ("Texture", 2D) = "white" {} }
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
            sampler2D _CameraDepthNormalsTexture;
            fixed4 frag(v2f_img i) : SV_Target
            {
                float depth; float3 n;
                DecodeDepthNormal(tex2D(_CameraDepthNormalsTexture, i.uv), depth, n);
                return fixed4(n * 0.5 + 0.5, 1);
            }
            ENDCG
        }
    }
    FallBack Off
}
