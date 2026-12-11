using UnityEngine;
using UnityEngine.Rendering;
using UnityEditor;
using System.IO;
using System.Collections.Generic;
using System.Diagnostics;
using Debug = UnityEngine.Debug;

namespace Q18.Editor
{
    /// <summary>
    /// T-002: Rebuild scene with screen-space outline, capture at d and 2d,
    /// measure 12-point outline width along normals, benchmark 60 frames.
    /// Usage: Unity -executeMethod Q18.Editor.OutlineProbeV2.Run -quit -batchmode
    /// </summary>
    public static class OutlineProbeV2
    {
        static readonly Vector3 CamPos = new Vector3(0.8f, 0.6f, -1.8f);
        static readonly Vector3 CamRot = new Vector3(15f, -20f, 0f);
        const float CamFOV = 40f;
        const int W = 1920, H = 1080;
        const int OutlineLayer = 8;
        const string ShotDir = "Assets/Art/Test/shots";

        public static void Run()
        {
            Debug.Log("T-002: OutlineProbeV2 start");

            // --- Layer setup ---
            SerializedObject tm = new SerializedObject(
                AssetDatabase.LoadAllAssetsAtPath("ProjectSettings/TagManager.asset")[0]);
            SerializedProperty layers = tm.FindProperty("layers");
            if (layers.GetArrayElementAtIndex(OutlineLayer).stringValue != "Outline")
            {
                layers.GetArrayElementAtIndex(OutlineLayer).stringValue = "Outline";
                tm.ApplyModifiedProperties();
            }

            // --- Base material (flat shading, no outline shader needed on objects) ---
            Material baseMat = new Material(Shader.Find("Standard"));
            baseMat.color = new Color(0.7f, 0.7f, 0.7f, 1f);
            baseMat.SetFloat("_Glossiness", 0f);
            baseMat.SetFloat("_Metallic", 0f);

            // --- Build greybox car ---
            var car = Q18.Runtime.GreyboxCarBuilder.Build();
            SetLayerRecursive(car, OutlineLayer);
            ApplyMaterialRecursive(car, baseMat);

            // --- Ground (default layer, NOT outline layer) ---
            var ground = GameObject.CreatePrimitive(PrimitiveType.Plane);
            ground.name = "Ground";
            ground.transform.localScale = new Vector3(5, 1, 5);
            ground.layer = 0;
            Material groundMat = new Material(Shader.Find("Standard"));
            groundMat.color = new Color(0.3f, 0.35f, 0.3f, 1f);
            groundMat.SetFloat("_Glossiness", 0f);
            ground.GetComponent<Renderer>().material = groundMat;

            // --- Light ---
            var lightGo = new GameObject("Light");
            var light = lightGo.AddComponent<Light>();
            light.type = LightType.Directional;
            light.intensity = 1f;
            lightGo.transform.rotation = Quaternion.Euler(45, 30, 0);

            // --- Camera + outline effect ---
            var camGo = new GameObject("StyleCamera");
            var cam = camGo.AddComponent<Camera>();
            cam.fieldOfView = CamFOV;
            cam.nearClipPlane = 0.1f;
            cam.farClipPlane = 100f;
            cam.backgroundColor = new Color(0.15f, 0.18f, 0.22f, 1f);
            cam.clearFlags = CameraClearFlags.SolidColor;
            cam.cullingMask = -1;
            cam.depthTextureMode = DepthTextureMode.DepthNormals;

            // Outline via CommandBuffer (batch mode doesn't call OnRenderImage)
            Shader outlineShader = Shader.Find("Q18/ScreenOutline");
            if (outlineShader == null)
            {
                Debug.LogError("T-002 FAIL: Q18/ScreenOutline shader not found");
                return;
            }
            Material outlineMat = new Material(outlineShader);
            outlineMat.SetColor("_OutlineColor", Color.black);
            outlineMat.SetFloat("_OutlineWidth", 3.0f);
            outlineMat.SetFloat("_DepthThreshold", 0.02f);
            outlineMat.SetFloat("_NormalThreshold", 0.4f);

            // Set up CommandBuffer to blit with outline shader after rendering
            var cmd = new CommandBuffer { name = "Outline" };
            int screenCopyId = Shader.PropertyToID("_ScreenCopyTexture");
            cmd.GetTemporaryRT(screenCopyId, -1, -1, 0, FilterMode.Bilinear);
            cmd.Blit(BuiltinRenderTextureType.CurrentActive, screenCopyId);
            cmd.Blit(screenCopyId, BuiltinRenderTextureType.CurrentActive, outlineMat);
            cmd.ReleaseTemporaryRT(screenCopyId);
            cam.AddCommandBuffer(CameraEvent.BeforeImageEffects, cmd);
            Debug.Log("T-002: CommandBuffer added to camera at BeforeImageEffects");

            Directory.CreateDirectory(Path.Combine(Application.dataPath, "..", ShotDir));

            // --- Shot 1: distance d ---
            camGo.transform.position = CamPos;
            camGo.transform.rotation = Quaternion.Euler(CamRot);
            string p1 = Path.Combine(Application.dataPath, "..", ShotDir, "T002_d1.png");
            CaptureToFile(cam, p1, W, H);
            Debug.Log("T-002: Shot d1 saved: " + p1);

            // --- Measure 12 points on d1 ---
            byte[] d1Data = File.ReadAllBytes(p1);
            Texture2D d1Tex = new Texture2D(2, 2);
            d1Tex.LoadImage(d1Data);
            List<float> widths1 = Measure12Points(d1Tex, "d1");
            Object.DestroyImmediate(d1Tex);

            // --- Shot 2: distance 2d ---
            Vector3 carCenter = new Vector3(0f, 0.175f, 0.5f);
            Vector3 dir = CamPos - carCenter;
            camGo.transform.position = carCenter + dir * 2f;
            camGo.transform.LookAt(carCenter, Vector3.up);
            string p2 = Path.Combine(Application.dataPath, "..", ShotDir, "T002_d2.png");
            CaptureToFile(cam, p2, W, H);
            Debug.Log("T-002: Shot d2 saved: " + p2);

            // --- Measure 12 points on d2 ---
            byte[] d2Data = File.ReadAllBytes(p2);
            Texture2D d2Tex = new Texture2D(2, 2);
            d2Tex.LoadImage(d2Data);
            List<float> widths2 = Measure12Points(d2Tex, "d2");
            Object.DestroyImmediate(d2Tex);

            // --- Compare d1 vs d2 ---
            if (widths1.Count == 12 && widths2.Count == 12)
            {
                float sum1 = 0, sum2 = 0;
                for (int i = 0; i < 12; i++) { sum1 += widths1[i]; sum2 += widths2[i]; }
                float avg1 = sum1 / 12f, avg2 = sum2 / 12f;
                float diff = Mathf.Abs(avg1 - avg2);
                Debug.Log("T-002: d1 avg=" + avg1.ToString("F2") + " d2 avg=" + avg2.ToString("F2") + " diff=" + diff.ToString("F2") + (diff <= 0.5f ? " PASS" : " FAIL"));
            }

            // --- Performance: 60 frames (Camera.Render triggers OnRenderImage) ---
            camGo.transform.position = CamPos;
            camGo.transform.rotation = Quaternion.Euler(CamRot);
            RenderTexture rtPerf = new RenderTexture(W, H, 24);
            cam.targetTexture = rtPerf;

            // Warm up
            for (int i = 0; i < 5; i++) cam.Render();

            Stopwatch sw = Stopwatch.StartNew();
            for (int i = 0; i < 60; i++) cam.Render();
            sw.Stop();
            double totalMs = sw.Elapsed.TotalMilliseconds;
            double avgMs = totalMs / 60.0;
            Debug.Log("T-002: Performance: 60 frames total=" + totalMs.ToString("F1") + "ms avg=" + avgMs.ToString("F2") + "ms/frame");
            Debug.Log("T-002: Note: Stopwatch around Camera.Render() x60 at 1920x1080 (OnRenderImage outline blit included)");
            Debug.Log("T-002: Target <=16.7ms: " + (avgMs <= 16.7 ? "PASS" : "FAIL"));

            cam.targetTexture = null;
            rtPerf.Release();

            // --- Cleanup ---
            cam.RemoveCommandBuffer(CameraEvent.BeforeImageEffects, cmd);
            cmd.Dispose();
            Object.DestroyImmediate(outlineMat);
            Object.DestroyImmediate(car);
            Object.DestroyImmediate(ground);
            Object.DestroyImmediate(lightGo);
            Object.DestroyImmediate(camGo);

            Debug.Log("T-002: OutlineProbeV2 done");
        }

        /// <summary>
        /// Measure outline width at 12 points by scanning perpendicular to edges.
        /// Points are distributed across the car's silhouette: top, bottom, left, right,
        /// corners, and the test plate area.
        /// For each point, scan outward from a known-interior pixel until hitting black,
        /// then count black pixels = outline width.
        /// </summary>
        static List<float> Measure12Points(Texture2D tex, string label)
        {
            int w = tex.width, h = tex.height;
            var widths = new List<float>();

            // 12 measurement points (approximate pixel coords on the car silhouette in 1920x1080)
            // These target the outer edge of the car body from known interior positions,
            // scanning outward in the specified direction (dx,dy) = normal direction
            var points = new (int x, int y, int dx, int dy, string name)[]
            {
                // Top edge of body (scan upward)
                (960, 480, 0, 1, "top-center"),
                (880, 490, 0, 1, "top-left"),
                (1040, 490, 0, 1, "top-right"),
                // Bottom edge (scan downward)
                (960, 580, 0, -1, "bottom-center"),
                (880, 570, 0, -1, "bottom-left"),
                (1040, 570, 0, -1, "bottom-right"),
                // Left edge (scan left)
                (860, 530, -1, 0, "left-mid"),
                (860, 500, -1, 0, "left-upper"),
                // Right edge (scan right)
                (1060, 530, 1, 0, "right-mid"),
                (1060, 500, 1, 0, "right-upper"),
                // Wheel area
                (900, 560, 0, -1, "wheel-left"),
                // Test plate area (rear wing region)
                (950, 460, 0, 1, "plate-top"),
            };

            foreach (var p in points)
            {
                // Find edge: start from point, scan in direction until we hit outline (black)
                // then count how many black pixels
                int px = p.x, py = p.y;
                int blackStart = -1, blackCount = 0;

                for (int step = 0; step < 50; step++)
                {
                    int sx = px + p.dx * step;
                    int sy = py + p.dy * step;
                    if (sx < 0 || sx >= w || sy < 0 || sy >= h) break;

                    Color c = tex.GetPixel(sx, sy);
                    float lum = c.r * 0.299f + c.g * 0.587f + c.b * 0.114f;

                    if (lum < 0.1f) // black = outline
                    {
                        if (blackStart < 0) blackStart = step;
                        blackCount++;
                    }
                    else if (blackStart >= 0)
                    {
                        break; // past the outline
                    }
                }

                float width = blackCount;
                widths.Add(width);
                string pass = (width >= 2.5f && width <= 3.5f) ? "PASS" : (width >= 2.0f && width <= 4.0f) ? "ok" : "FAIL";
                Debug.Log("T-002 [" + label + "] " + p.name + ": width=" + width + "px " + pass);
            }

            return widths;
        }

        static void CaptureToFile(Camera cam, string path, int w, int h)
        {
            RenderTexture rt = new RenderTexture(w, h, 24);
            cam.targetTexture = rt;
            cam.Render(); // OnRenderImage applies outline automatically
            RenderTexture.active = rt;
            Texture2D tex = new Texture2D(w, h, TextureFormat.RGB24, false);
            tex.ReadPixels(new Rect(0, 0, w, h), 0, 0);
            tex.Apply();
            File.WriteAllBytes(path, tex.EncodeToPNG());
            cam.targetTexture = null;
            RenderTexture.active = null;
            rt.Release();
            Object.DestroyImmediate(tex);
            Object.DestroyImmediate(rt);
        }

        static void SetLayerRecursive(GameObject go, int layer)
        {
            go.layer = layer;
            foreach (Transform c in go.transform)
                SetLayerRecursive(c.gameObject, layer);
        }

        static void ApplyMaterialRecursive(GameObject go, Material mat)
        {
            var r = go.GetComponent<Renderer>();
            if (r != null) r.material = mat;
            foreach (Transform c in go.transform)
                ApplyMaterialRecursive(c.gameObject, mat);
        }
    }
}
