using UnityEngine;
using UnityEditor;
using System.IO;
using System.Diagnostics;
using Debug = UnityEngine.Debug;

namespace Q18.Editor
{
    /// <summary>
    /// T-001: Build greybox car + test plate with outline shader,
    /// capture two screenshots (distance d and 2d), measure performance.
    /// Usage: Unity -executeMethod Q18.Editor.OutlineProbe.Run -quit -batchmode
    /// </summary>
    public static class OutlineProbe
    {
        // Camera settings from docs/style/camera.json
        static readonly Vector3 CamPos = new Vector3(0.8f, 0.6f, -1.8f);
        static readonly Vector3 CamRot = new Vector3(15f, -20f, 0f);
        const float CamFOV = 40f;
        const int Width = 1920;
        const int Height = 1080;

        // Outline layer
        const int OutlineLayer = 8; // first unused layer
        const string OutlineLayerName = "Outline";

        const string ShaderName = "Q18/Outline";
        const string ShotDir = "Assets/Art/Test/shots";
        const string Shot1Name = "T001_d1.png";
        const string Shot2Name = "T001_d2.png";

        public static void Run()
        {
            Debug.Log("T-001: OutlineProbe start");

            // --- Set up layer ---
            SerializedObject tagManager = new SerializedObject(
                AssetDatabase.LoadAllAssetsAtPath("ProjectSettings/TagManager.asset")[0]);
            SerializedProperty layers = tagManager.FindProperty("layers");
            if (layers.GetArrayElementAtIndex(OutlineLayer).stringValue != OutlineLayerName)
            {
                layers.GetArrayElementAtIndex(OutlineLayer).stringValue = OutlineLayerName;
                tagManager.ApplyModifiedProperties();
                Debug.Log("T-001: Set layer " + OutlineLayer + " = " + OutlineLayerName);
            }

            // --- Find or create outline material ---
            Shader outlineShader = Shader.Find(ShaderName);
            if (outlineShader == null)
            {
                Debug.LogError("T-001 FAIL: Shader '" + ShaderName + "' not found");
                return;
            }
            Material outlineMat = new Material(outlineShader);
            outlineMat.SetColor("_Color", new Color(0.7f, 0.7f, 0.7f, 1f));
            outlineMat.SetColor("_OutlineColor", Color.black);
            outlineMat.SetFloat("_OutlineWidth", 3.0f);

            // --- Build greybox car ---
            var car = Q18.Runtime.GreyboxCarBuilder.Build();
            SetLayerRecursive(car, OutlineLayer);
            ApplyMaterialRecursive(car, outlineMat);
            Debug.Log("T-001: Car built, layer=" + OutlineLayer + ", material applied");

            // --- Ground plane (default layer, no outline) ---
            var ground = GameObject.CreatePrimitive(PrimitiveType.Plane);
            ground.name = "Ground";
            ground.transform.position = Vector3.zero;
            ground.transform.localScale = new Vector3(5, 1, 5);
            ground.layer = 0; // Default layer, no outline
            var groundMat = new Material(Shader.Find("Standard"));
            groundMat.color = new Color(0.3f, 0.35f, 0.3f, 1f);
            ground.GetComponent<Renderer>().material = groundMat;

            // --- Light ---
            var lightGo = new GameObject("DirectionalLight");
            var light = lightGo.AddComponent<Light>();
            light.type = LightType.Directional;
            light.color = Color.white;
            light.intensity = 1.0f;
            lightGo.transform.rotation = Quaternion.Euler(45, 30, 0);

            // --- Camera ---
            var camGo = new GameObject("StyleCamera");
            var cam = camGo.AddComponent<Camera>();
            cam.fieldOfView = CamFOV;
            cam.nearClipPlane = 0.1f;
            cam.farClipPlane = 100f;
            cam.backgroundColor = new Color(0.15f, 0.18f, 0.22f, 1f);
            cam.clearFlags = CameraClearFlags.SolidColor;
            cam.cullingMask = -1; // render everything

            // Ensure output directory
            string fullShotDir = Path.Combine(Application.dataPath, "..", ShotDir);
            Directory.CreateDirectory(fullShotDir);

            // --- Screenshot 1: distance d ---
            camGo.transform.position = CamPos;
            camGo.transform.rotation = Quaternion.Euler(CamRot);
            string path1 = Path.Combine(fullShotDir, Shot1Name);
            CaptureToFile(cam, path1, Width, Height);
            Debug.Log("T-001: Shot 1 (d1) saved: " + path1);

            // --- Screenshot 2: distance 2d (double the distance from car) ---
            // Car center is roughly at (0, 0.175, 0.5)
            Vector3 carCenter = new Vector3(0f, 0.175f, 0.5f);
            Vector3 dir1 = CamPos - carCenter;
            Vector3 camPos2 = carCenter + dir1 * 2f;
            camGo.transform.position = camPos2;
            // Keep looking at car center
            camGo.transform.LookAt(carCenter, Vector3.up);
            string path2 = Path.Combine(fullShotDir, Shot2Name);
            CaptureToFile(cam, path2, Width, Height);
            Debug.Log("T-001: Shot 2 (d2) saved: " + path2);

            // --- Performance: render 60 frames, measure average ms ---
            camGo.transform.position = CamPos;
            camGo.transform.rotation = Quaternion.Euler(CamRot);
            RenderTexture rt = new RenderTexture(Width, Height, 24);
            cam.targetTexture = rt;

            Stopwatch sw = Stopwatch.StartNew();
            for (int i = 0; i < 60; i++)
            {
                cam.Render();
            }
            sw.Stop();
            double avgMs = sw.Elapsed.TotalMilliseconds / 60.0;
            Debug.Log("T-001: Performance: 60 frames in " + sw.Elapsed.TotalMilliseconds.ToString("F1") + " ms");
            Debug.Log("T-001: Average: " + avgMs.ToString("F2") + " ms/frame");
            Debug.Log("T-001: Target <=16.7 ms: " + (avgMs <= 16.7 ? "PASS" : "FAIL"));

            cam.targetTexture = null;
            rt.Release();

            // --- Cleanup ---
            Object.DestroyImmediate(car);
            Object.DestroyImmediate(ground);
            Object.DestroyImmediate(lightGo);
            Object.DestroyImmediate(camGo);

            Debug.Log("T-001: OutlineProbe done");
        }

        static void CaptureToFile(Camera cam, string path, int w, int h)
        {
            RenderTexture rt = new RenderTexture(w, h, 24);
            cam.targetTexture = rt;
            cam.Render();

            RenderTexture.active = rt;
            Texture2D tex = new Texture2D(w, h, TextureFormat.RGB24, false);
            tex.ReadPixels(new Rect(0, 0, w, h), 0, 0);
            tex.Apply();

            byte[] pngData = tex.EncodeToPNG();
            File.WriteAllBytes(path, pngData);

            cam.targetTexture = null;
            RenderTexture.active = null;
            rt.Release();
            Object.DestroyImmediate(tex);
            Object.DestroyImmediate(rt);
        }

        static void SetLayerRecursive(GameObject go, int layer)
        {
            go.layer = layer;
            foreach (Transform child in go.transform)
                SetLayerRecursive(child.gameObject, layer);
        }

        static void ApplyMaterialRecursive(GameObject go, Material mat)
        {
            var renderer = go.GetComponent<Renderer>();
            if (renderer != null)
                renderer.material = mat;
            foreach (Transform child in go.transform)
                ApplyMaterialRecursive(child.gameObject, mat);
        }
    }
}
