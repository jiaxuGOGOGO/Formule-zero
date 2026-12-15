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
            Graphics.Blit(src, dst, _mat);
        }
    }
}
