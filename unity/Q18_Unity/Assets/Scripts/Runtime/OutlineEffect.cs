using UnityEngine;

namespace Q18.Runtime
{
    /// <summary>
    /// Screen-space outline via depth+normal edge detection.
    /// Attach to Camera. Requires _CameraDepthNormalsTexture.
    /// Only draws edges where depth or normal discontinuities exist
    /// on objects in the Outline layer (layer 8).
    /// </summary>
    [RequireComponent(typeof(Camera))]
    public class OutlineEffect : MonoBehaviour
    {
        public Shader outlineShader;
        public Color outlineColor = Color.black;
        [Range(1, 5)] public float outlineWidth = 3.0f;
        public float depthThreshold = 0.02f;
        public float normalThreshold = 0.4f;

        Material _mat;
        Camera _cam;

        void OnEnable()
        {
            _cam = GetComponent<Camera>();
            _cam.depthTextureMode |= DepthTextureMode.DepthNormals;
        }

        void OnDisable()
        {
            if (_mat != null)
                DestroyImmediate(_mat);
        }

        void OnRenderImage(RenderTexture src, RenderTexture dst)
        {
            Debug.Log("OutlineEffect.OnRenderImage called, shader=" + (outlineShader != null ? outlineShader.name : "null") + " mat=" + (_mat != null));

            // Lazy init: outlineShader may be set after OnEnable
            if (_mat == null && outlineShader != null)
            {
                _mat = new Material(outlineShader);
                Debug.Log("OutlineEffect: created material from " + outlineShader.name);
            }

            if (_mat == null)
            {
                Debug.Log("OutlineEffect: no material, passthrough");
                Graphics.Blit(src, dst);
                return;
            }

            _mat.SetColor("_OutlineColor", outlineColor);
            _mat.SetFloat("_OutlineWidth", outlineWidth);
            _mat.SetFloat("_DepthThreshold", depthThreshold);
            _mat.SetFloat("_NormalThreshold", normalThreshold);

            Graphics.Blit(src, dst, _mat);
            Debug.Log("OutlineEffect: blit with outline applied");
        }
    }
}
