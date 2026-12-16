using UnityEngine;

namespace Q18.Runtime
{
    /// <summary>
    /// T-027: screen-space outline for the Built-in RP (no packages, no RP change).
    /// Attach to the Camera. Needs _CameraDepthNormalsTexture, which the Built-in RP renders when Camera.depthTextureMode includes DepthNormals.
    ///
    /// [ExecuteAlways] matters: without it Unity does not dispatch OnRenderImage to a MonoBehaviour outside Play Mode, which is exactly what made the
    /// T-002 version look like "OnRenderImage does not fire in batch mode" (measured in T-027: with [ExecuteAlways] it fires once per Camera.Render() in -batchmode).
    /// </summary>
    [ExecuteAlways]
    [RequireComponent(typeof(Camera))]
    [ImageEffectAllowedInSceneView]
    public class OutlineEffect : MonoBehaviour
    {
        public Shader outlineShader;
        public Color outlineColor = Color.black;
        [Tooltip("Half-width in screen pixels. The drawn band is about 2x this. 1.5 -> ~3 px at 1080p.")]
        [Range(0.5f, 4f)] public float outlineHalfWidthPx = 1.5f;
        [Tooltip("Relative SECOND difference of depth |z(+d)+z(-d)-2z0|/z0 that counts as an edge (0 on any plane, however grazing).")]
        public float depthRelative = 0.04f;
        [Tooltip("1 = one sampling radius (8 taps), 2 = two radii (16 taps, gap-free on diagonals).")]
        [Range(1, 2)] public int radii = 1;
        [Tooltip("1 - dot(normalA, normalB) that counts as an edge (0.30 = ~45 deg).")]
        public float normalOneMinusDot = 0.30f;

        [Header("T-033: line colour follows the local brightness")]
        [Tooltip("On: the line is black where the local surface is bright and white where it is dark (art-spec: bright faces black line, dark faces white line). Off = the T-027 pure-black line.")]
        public bool invertDark = true;
        public Color darkLineColor = Color.white;
        [Tooltip("BT.601 luminance (0..1) of the brightest pixel in the decision neighbourhood below which the line is drawn in darkLineColor.")]
        [Range(0f, 1f)] public float darkLuminanceThreshold = 0.35f;
        [Tooltip("Radius in screen pixels of the neighbourhood that decides the colour (wider than the band so one edge gets one colour).")]
        [Range(1, 6)] public int darkDecisionRadiusPx = 3;
        [Tooltip("Metres. Edges whose nearest side is farther than this are not drawn (kills the ground/sky horizon line). 0 = off = the T-027 behaviour.")]
        public float farCullMetres = 0f;

        Material _mat;
        Camera _cam;
        public int renderImageCalls;   // diagnostics for the T-027 probe

        void OnEnable()
        {
            _cam = GetComponent<Camera>();
            _cam.depthTextureMode |= DepthTextureMode.Depth | DepthTextureMode.DepthNormals;
        }

        void OnDisable()
        {
            if (_mat != null) DestroyImmediate(_mat);
            _mat = null;
        }

        void OnRenderImage(RenderTexture src, RenderTexture dst)
        {
            renderImageCalls++;
            if (_mat == null && outlineShader != null) _mat = new Material(outlineShader) { hideFlags = HideFlags.HideAndDontSave };
            if (_mat == null) { Graphics.Blit(src, dst); return; }   // never silently skip: renderImageCalls still counts, the probe reports "no material"
            _mat.SetColor("_OutlineColor", outlineColor);
            _mat.SetFloat("_OutlineWidth", outlineHalfWidthPx);
            _mat.SetFloat("_DepthRel", depthRelative);
            _mat.SetFloat("_NormalDot", normalOneMinusDot);
            _mat.SetFloat("_Radii", radii);
            _mat.SetFloat("_InvertDark", invertDark ? 1f : 0f);
            _mat.SetColor("_DarkLineColor", darkLineColor);
            _mat.SetFloat("_DarkThreshold", darkLuminanceThreshold);
            _mat.SetFloat("_DarkRadius", darkDecisionRadiusPx);
            _mat.SetFloat("_FarCull", farCullMetres);
            Graphics.Blit(src, dst, _mat);
        }
    }
}
