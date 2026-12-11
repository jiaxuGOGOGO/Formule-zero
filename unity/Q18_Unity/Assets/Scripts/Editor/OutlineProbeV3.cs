using UnityEngine;
using UnityEditor;
using System.IO;
using System.Collections.Generic;
using System.Diagnostics;
using Debug = UnityEngine.Debug;

namespace Q18.Editor
{
    public static class OutlineProbeV3
    {
        static readonly Vector3 CamPos = new Vector3(0.8f, 0.6f, -1.8f);
        static readonly Vector3 CamRot = new Vector3(15f, -20f, 0f);
        const float CamFOV = 40f;
        const int W = 1920, H = 1080;
        const int OutlineLayer = 8;
        const string ShotDir = "Assets/Art/Test/shots";
        const float BLACK_THRESH = 0.08f;
        const float BG_THRESH = 0.22f; // bg pixel (between bg color and object)
        const float OBJ_THRESH = 0.25f;

        public static void Run()
        {
            Debug.Log("T-002v3: start");

            SerializedObject tm = new SerializedObject(
                AssetDatabase.LoadAllAssetsAtPath("ProjectSettings/TagManager.asset")[0]);
            SerializedProperty layers = tm.FindProperty("layers");
            if (layers.GetArrayElementAtIndex(OutlineLayer).stringValue != "Outline")
            {
                layers.GetArrayElementAtIndex(OutlineLayer).stringValue = "Outline";
                tm.ApplyModifiedProperties();
            }

            Shader sh = Shader.Find("Q18/Outline");
            if (sh == null) { Debug.LogError("T-002v3 FAIL: shader not found"); return; }
            Material mat = new Material(sh);
            mat.SetColor("_Color", new Color(0.7f, 0.7f, 0.7f, 1f));
            mat.SetColor("_OutlineColor", Color.black);
            mat.SetFloat("_OutlineWidth", 3.0f);

            var car = Q18.Runtime.GreyboxCarBuilder.Build();
            SetLayerRecursive(car, OutlineLayer);
            ApplyMaterialRecursive(car, mat);

            var ground = GameObject.CreatePrimitive(PrimitiveType.Plane);
            ground.name = "Ground"; ground.transform.localScale = new Vector3(5, 1, 5); ground.layer = 0;
            Material gm = new Material(Shader.Find("Standard"));
            gm.color = new Color(0.3f, 0.35f, 0.3f); gm.SetFloat("_Glossiness", 0);
            ground.GetComponent<Renderer>().material = gm;

            var lg = new GameObject("Light");
            var lt = lg.AddComponent<Light>(); lt.type = LightType.Directional; lt.intensity = 1f;
            lg.transform.rotation = Quaternion.Euler(45, 30, 0);

            var cg = new GameObject("Cam");
            var cam = cg.AddComponent<Camera>();
            cam.fieldOfView = CamFOV; cam.nearClipPlane = 0.1f; cam.farClipPlane = 100f;
            cam.backgroundColor = new Color(0.15f, 0.18f, 0.22f);
            cam.clearFlags = CameraClearFlags.SolidColor; cam.cullingMask = -1;

            Directory.CreateDirectory(Path.Combine(Application.dataPath, "..", ShotDir));

            // --- d1 ---
            cg.transform.position = CamPos;
            cg.transform.rotation = Quaternion.Euler(CamRot);
            string p1 = Path.Combine(Application.dataPath, "..", ShotDir, "T002_d1.png");
            Texture2D t1 = CaptureToTex(cam, W, H);
            File.WriteAllBytes(p1, t1.EncodeToPNG());
            Debug.Log("T-002v3: d1 saved");

            // Detailed pixel dump: scan horizontal line at multiple heights
            for (int y = H - 50; y >= 50; y -= H / 12)
            {
                string row = "y=" + y + ": ";
                for (int x = 0; x < W; x += W / 40)
                {
                    Color c = t1.GetPixel(x, y);
                    float lum = c.r * 0.299f + c.g * 0.587f + c.b * 0.114f;
                    row += lum < BLACK_THRESH ? "#" : lum < BG_THRESH ? "." : lum < OBJ_THRESH ? "-" : "O";
                }
                Debug.Log("T-002v3 [d1] " + row);
            }

            var w1 = MeasureFromEdges(t1, "d1");

            // --- d2 ---
            Vector3 cc = new Vector3(0f, 0.175f, 0.5f);
            cg.transform.position = cc + (CamPos - cc) * 2f;
            cg.transform.LookAt(cc, Vector3.up);
            string p2 = Path.Combine(Application.dataPath, "..", ShotDir, "T002_d2.png");
            Texture2D t2 = CaptureToTex(cam, W, H);
            File.WriteAllBytes(p2, t2.EncodeToPNG());
            Debug.Log("T-002v3: d2 saved");
            var w2 = MeasureFromEdges(t2, "d2");

            // Compare
            if (w1.Count >= 6 && w2.Count >= 6)
            {
                float s1 = 0, s2 = 0; int n = Mathf.Min(w1.Count, w2.Count);
                for (int i = 0; i < n; i++) { s1 += w1[i]; s2 += w2[i]; }
                float a1 = s1 / n, a2 = s2 / n, d = Mathf.Abs(a1 - a2);
                Debug.Log("T-002v3: d1 avg=" + a1.ToString("F2") + " d2 avg=" + a2.ToString("F2") + " diff=" + d.ToString("F2") + (d <= 0.5f ? " PASS" : " FAIL"));
            }

            // --- Perf ---
            cg.transform.position = CamPos; cg.transform.rotation = Quaternion.Euler(CamRot);
            RenderTexture rt = new RenderTexture(W, H, 24); cam.targetTexture = rt;
            for (int i = 0; i < 5; i++) cam.Render();
            Stopwatch sw = Stopwatch.StartNew();
            for (int i = 0; i < 60; i++) cam.Render();
            sw.Stop();
            double avg = sw.Elapsed.TotalMilliseconds / 60.0;
            Debug.Log("T-002v3: Perf 60f total=" + sw.Elapsed.TotalMilliseconds.ToString("F1") + "ms avg=" + avg.ToString("F2") + "ms");
            Debug.Log("T-002v3: <=16.7: " + (avg <= 16.7 ? "PASS" : "FAIL"));
            cam.targetTexture = null; rt.Release();

            Object.DestroyImmediate(t1); Object.DestroyImmediate(t2);
            Object.DestroyImmediate(car); Object.DestroyImmediate(ground);
            Object.DestroyImmediate(lg); Object.DestroyImmediate(cg);
            Debug.Log("T-002v3: done");
        }

        /// <summary>
        /// Scan from OUTSIDE IN along 12 horizontal lines at different heights.
        /// For each line, scan from left edge inward until hitting:
        ///   background → outline (black) → object (bright)
        /// Count black pixels = outline width.
        /// Also scan from right edge inward for the same line.
        /// </summary>
        static List<float> MeasureFromEdges(Texture2D tex, string label)
        {
            int w = tex.width, h = tex.height;
            var widths = new List<float>();

            // 12 horizontal scan lines evenly spaced (avoid very top/bottom)
            for (int i = 0; i < 12; i++)
            {
                int y = (int)(h * (0.15f + 0.7f * i / 11f));

                // Scan from left
                int blackCount = ScanForOutline(tex, 0, y, 1, 0, w);
                // Scan from right
                int blackCountR = ScanForOutline(tex, w - 1, y, -1, 0, w);

                // Take the left scan (more likely to hit car silhouette)
                float width = blackCount > 0 ? blackCount : blackCountR;
                widths.Add(width);
                string status = width >= 2.5f && width <= 3.5f ? "PASS" : width >= 2f && width <= 4f ? "ok" : "FAIL";
                Debug.Log("T-002v3 [" + label + "] y=" + y + " L=" + blackCount + " R=" + blackCountR + " → " + width + "px " + status);
            }

            return widths;
        }

        /// <summary>
        /// Scan from (startX, startY) in direction (dx, 0).
        /// Look for transition: bg/ground → black (outline) → object.
        /// Return number of consecutive black pixels at the transition.
        /// </summary>
        static int ScanForOutline(Texture2D tex, int startX, int y, int dx, int dy, int maxSteps)
        {
            int w = tex.width, h = tex.height;
            bool inBg = true;
            int blackStart = -1, blackCount = 0;

            for (int step = 0; step < maxSteps; step++)
            {
                int x = startX + dx * step;
                if (x < 0 || x >= w) break;

                Color c = tex.GetPixel(x, y);
                float lum = c.r * 0.299f + c.g * 0.587f + c.b * 0.114f;

                if (inBg)
                {
                    if (lum < BLACK_THRESH)
                    {
                        // Hit outline from background side
                        inBg = false;
                        blackStart = step;
                        blackCount = 1;
                    }
                    // Ground pixels (lum > BG but < OBJ) are also "not outline"
                }
                else
                {
                    if (lum < BLACK_THRESH)
                    {
                        blackCount++;
                    }
                    else if (lum >= OBJ_THRESH)
                    {
                        // Hit object — this was an outline
                        return blackCount;
                    }
                    else
                    {
                        // Something in between — might be anti-aliasing or ground
                        // If we had black pixels, return them
                        if (blackCount > 0 && blackCount <= 8) return blackCount;
                        // Otherwise reset
                        inBg = true;
                        blackCount = 0;
                    }
                }
            }
            return 0; // no outline found on this line
        }

        static Texture2D CaptureToTex(Camera cam, int w, int h)
        {
            RenderTexture rt = new RenderTexture(w, h, 24);
            cam.targetTexture = rt; cam.Render();
            RenderTexture.active = rt;
            Texture2D tex = new Texture2D(w, h, TextureFormat.RGB24, false);
            tex.ReadPixels(new Rect(0, 0, w, h), 0, 0); tex.Apply();
            cam.targetTexture = null; RenderTexture.active = null;
            rt.Release(); Object.DestroyImmediate(rt);
            return tex;
        }

        static void SetLayerRecursive(GameObject go, int layer)
        { go.layer = layer; foreach (Transform c in go.transform) SetLayerRecursive(c.gameObject, layer); }

        static void ApplyMaterialRecursive(GameObject go, Material mat)
        { var r = go.GetComponent<Renderer>(); if (r != null) r.material = mat;
          foreach (Transform c in go.transform) ApplyMaterialRecursive(c.gameObject, mat); }
    }
}
