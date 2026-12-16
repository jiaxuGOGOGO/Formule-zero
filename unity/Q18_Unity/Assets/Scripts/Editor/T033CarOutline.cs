using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;

/// <summary>
/// T-033: v5 car in a test scene + the T-027 screen-space outline (with the new dark-surface white line branch) + same-camera pictures.
///   Build:  creates Assets/Art/Test/Scenes/T033_CarOutline.unity (exactly four root objects) and the T033_* material assets, saves it.
///   Render: re-opens the SAVED scene (so the pictures prove what the scene file contains), renders the shots, never saves the scene again.
/// Besides the deliverable pictures it writes working images (effect off / effect on / part-ID / material-ID) to t033_work/ in the repo root; the numbers in the
/// receipt come from tools/t033_analyze.py reading those images, not from this script.
/// Run: Unity.exe -projectPath unity/Q18_Unity -executeMethod T033CarOutline.Run -quit -batchmode -logFile t033_unity.log
/// Env: T033_LIGHT (directional intensity), T033_AMB (flat ambient grey), T033_STAGE=build|render|all.
/// </summary>
public static class T033CarOutline
{
    const string CarObj = "Assets/Art/Production/car/q18_car_v5.obj";
    const string ScenePath = "Assets/Art/Test/Scenes/T033_CarOutline.unity";
    const string MatDir = "Assets/Art/Test/Materials";
    const string ShotDir = "Assets/Art/Test/shots";
    const int W = 1920, H = 1080;

    static readonly string[] Parts = { "RW_FLAP", "FW_FLAP", "FENDER_FL", "FENDER_FR", "POD_LOUVER_L", "POD_LOUVER_R", "DIFF_FLAP", "SPINE", "DISC_FR", "TAIL_BAR", "BODY", "WHEEL_RL", "WHEEL_RR", "WHEEL_FL", "WHEEL_FR" };
    // slot name -> colour. The values are the Kd of q18_car_v5.mtl (= the hex values of the brief: Rim_Steel #C9CDD2, Body_MossGreen #D7262E, Front_Scarlet #7A0A0F).
    static readonly string[] MatNames = { "Tyre_Black", "Rim_Steel", "Marking_White", "Body_MossGreen", "Front_Scarlet", "Tyre_Sidewall", "Wheel_Face" };
    static readonly string[] MatHex = { "1D1D1E", "C9CDD2", "F5F3EE", "D7262E", "7A0A0F", "1B1D22", "14161A" };
    static readonly Vector3 RwPivot = new Vector3(0f, 0.2725f, -0.187f);   // geometry_report_v5.json  parts.RW_FLAP.pivot_unity
    static readonly Color Bg = (Color)Hex32("3A3F4A");

    // T033_VARIANT=<name>: diagnostic run. Writes to t033_work_<name>/ only, never to the shots folder; T033_NORMALDOT overrides the effect's normal threshold.
    static string Variant = System.Environment.GetEnvironmentVariable("T033_VARIANT") ?? "";
    static StringBuilder R = new StringBuilder();
    static void Log(string s) { R.AppendLine(s); Debug.Log("T033: " + s); }
    static Color32 Hex32(string h) { return new Color32(byte.Parse(h.Substring(0, 2), NumberStyles.HexNumber), byte.Parse(h.Substring(2, 2), NumberStyles.HexNumber), byte.Parse(h.Substring(4, 2), NumberStyles.HexNumber), 255); }
    static float EnvF(string k, float d) { var v = System.Environment.GetEnvironmentVariable(k); return string.IsNullOrEmpty(v) ? d : float.Parse(v, CultureInfo.InvariantCulture); }

    [System.Serializable] class CamJson { public float[] position; public float[] rotation; public float fov; public float near; public float far; }

    public static void Run()
    {
        string root = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "..", ".."));
        string stage = System.Environment.GetEnvironmentVariable("T033_STAGE") ?? "all";
        Log("Unity " + Application.unityVersion + " graphics=" + SystemInfo.graphicsDeviceType + " " + SystemInfo.graphicsDeviceName + " colourSpace=" + PlayerSettings.colorSpace + " stage=" + stage);
        Shader sh = AssetDatabase.LoadAssetAtPath<Shader>("Assets/Shaders/ScreenOutline.shader");
        if (sh == null || !sh.isSupported) { Log("FAIL ScreenOutline shader missing/unsupported"); Finish(root, 1); return; }
        if (stage == "build" || stage == "all") Build(root, sh);
        if (stage == "render" || stage == "all") RenderAll(root);
        Finish(root, 0);
    }

    static void Finish(string root, int code)
    {
        File.WriteAllText(Path.Combine(root, "t033_unity_report.txt"), R.ToString());
        AssetDatabase.Refresh();      // imports the new PNGs so that their .meta files exist
        EditorApplication.Exit(code);
    }

    // ------------------------------------------------------------------ scene
    static Material GetMat(string name, Shader shader, Color col, bool standardFlat)
    {
        string p = MatDir + "/T033_" + name + ".mat";
        var m = AssetDatabase.LoadAssetAtPath<Material>(p);
        if (m == null) { m = new Material(shader); AssetDatabase.CreateAsset(m, p); }
        m.shader = shader; m.color = col;
        if (standardFlat)
        {   // flat paint: no metal, no gloss, no highlight, no reflection, no texture
            m.SetFloat("_Metallic", 0f); m.SetFloat("_Glossiness", 0f); m.SetFloat("_SpecularHighlights", 0f); m.SetFloat("_GlossyReflections", 0f);
            m.EnableKeyword("_SPECULARHIGHLIGHTS_OFF"); m.EnableKeyword("_GLOSSYREFLECTIONS_OFF");
        }
        EditorUtility.SetDirty(m); return m;
    }

    static void Build(string root, Shader outlineShader)
    {
        Directory.CreateDirectory(Path.Combine(root, "unity/Q18_Unity", MatDir)); Directory.CreateDirectory(Path.Combine(root, "unity/Q18_Unity/Assets/Art/Test/Scenes"));
        AssetDatabase.Refresh();
        var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);

        var std = Shader.Find("Standard"); var unlit = Shader.Find("Unlit/Color");
        var mats = new Dictionary<string, Material>();
        for (int i = 0; i < MatNames.Length; i++) mats[MatNames[i]] = GetMat(MatNames[i], std, (Color)Hex32(MatHex[i]), true);
        var groundMat = GetMat("Ground", unlit, (Color)Hex32("3A3F4A"), false);

        // 1. car root: the assembled OBJ (15 child meshes), root renamed Q18_Car, at the origin
        var prefab = AssetDatabase.LoadAssetAtPath<GameObject>(CarObj);
        var car = (GameObject)PrefabUtility.InstantiatePrefab(prefab); car.name = "Q18_Car"; car.transform.SetPositionAndRotation(Vector3.zero, Quaternion.identity);
        int unmapped = 0, slots = 0;
        foreach (var r in car.GetComponentsInChildren<Renderer>(true))
        {
            var src = r.sharedMaterials; var dst = new Material[src.Length];
            for (int i = 0; i < src.Length; i++) { Material mm; slots++; if (src[i] != null && mats.TryGetValue(src[i].name, out mm)) dst[i] = mm; else { unmapped++; dst[i] = src[i]; Log("WARN unmapped material " + (src[i] == null ? "null" : src[i].name) + " on " + r.name); } }
            r.sharedMaterials = dst; r.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off; r.receiveShadows = false;
        }
        Log("car: " + slots + " material slots over " + car.GetComponentsInChildren<Renderer>(true).Length + " renderers, unmapped=" + unmapped);

        // 2. ground plane (Unlit/Color #3A3F4A: exactly the background colour of the baseline picture, no highlight possible). 200 m, longer than the 100 m far plane.
        var g = GameObject.CreatePrimitive(PrimitiveType.Plane); g.name = "Ground"; Object.DestroyImmediate(g.GetComponent<Collider>());
        g.transform.localScale = new Vector3(20f, 1f, 20f); var gr = g.GetComponent<Renderer>(); gr.sharedMaterial = groundMat; gr.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off; gr.receiveShadows = false;

        // 3. one directional light. "upper-left 45 deg / 30 deg" is read as: 45 deg elevation, and the light comes from 30 deg to the LEFT of the camera's viewing direction
        //    (camera.json yaw 212.4 -> light travel yaw 212.4 + 30 = 242.4). The literal Euler(45,30,0) of the T-027 probe would be BACK-light for this camera (the lit side of the car faces away).
        var lg = new GameObject("Directional Light"); var lt = lg.AddComponent<Light>(); lt.type = LightType.Directional; lt.color = Color.white; lt.shadows = LightShadows.None;
        lt.intensity = EnvF("T033_LIGHT", 1.0f); lg.transform.rotation = Quaternion.Euler(45f, 242.4f, 0f);

        // 4. camera: docs/style/camera.json, plus the outline effect
        var cj = JsonUtility.FromJson<CamJson>(File.ReadAllText(Path.Combine(root, "docs/style/camera.json")));
        var cg = new GameObject("Main Camera"); cg.tag = "MainCamera"; var cam = cg.AddComponent<Camera>();
        cg.transform.position = new Vector3(cj.position[0], cj.position[1], cj.position[2]); cg.transform.rotation = Quaternion.Euler(cj.rotation[0], cj.rotation[1], cj.rotation[2]);
        cam.fieldOfView = cj.fov; cam.nearClipPlane = cj.near; cam.farClipPlane = cj.far; cam.clearFlags = CameraClearFlags.SolidColor; cam.backgroundColor = Bg; cam.allowHDR = false; cam.allowMSAA = false;
        var fx = cg.AddComponent<Q18.Runtime.OutlineEffect>(); fx.outlineShader = outlineShader; fx.radii = 1; fx.outlineHalfWidthPx = 1.5f; fx.invertDark = true; fx.darkLuminanceThreshold = 0.35f;
        // T-033 deviations from the T-027 settings, both set on THIS scene's component only (the component defaults in OutlineEffect.cs stay as in T-027: depthRelative 0.04, farCull 0):
        //   depthRelative 0.04 -> 0.01 : at 0.04 the camera.json shot has a 197 px gap in the silhouette (two nearly parallel body faces meet at the nose; 0.04 and the normal
        //                                 threshold both miss it; lowering the NORMAL threshold to 0.05 does not help, lowering the DEPTH one to 0.01 closes it);
        //   farCullMetres 0 -> 8       : with the lower depth threshold the ground itself draws a horizontal line in the close-up. 8 m: no such line in any of the 3 shots;
        //                                 0, 15 and 40 m all leave one (measured, see the receipt).
        fx.depthRelative = 0.01f; fx.farCullMetres = 8f;
        Log("camera.json -> position=" + cg.transform.position.ToString("F3") + " euler=" + cj.rotation[0] + "," + cj.rotation[1] + "," + cj.rotation[2] + " fov=" + cj.fov + " near=" + cj.near + " far=" + cj.far);

        float amb = EnvF("T033_AMB", 0.30f);
        RenderSettings.skybox = null; RenderSettings.ambientMode = UnityEngine.Rendering.AmbientMode.Flat; RenderSettings.ambientLight = new Color(amb, amb, amb, 1f);
        RenderSettings.reflectionIntensity = 0f; RenderSettings.fog = false;
        Log("light intensity=" + lt.intensity + " euler=(45,242.4,0) ambient flat " + amb + " reflectionIntensity=0 shadows=None");
        bool ok = EditorSceneManager.SaveScene(scene, ScenePath);
        Log("saved scene " + ScenePath + " ok=" + ok);
        AssetDatabase.SaveAssets();
    }

    // ------------------------------------------------------------------ render
    static void SetCam(Camera cam, Vector3 pos, Quaternion rot, bool ortho, float size, float fov)
    {
        cam.transform.SetPositionAndRotation(pos, rot); cam.orthographic = ortho; if (ortho) cam.orthographicSize = size; else cam.fieldOfView = fov;
    }

    static Texture2D Capture(Camera cam)
    {
        var rt = new RenderTexture(W, H, 24, RenderTextureFormat.ARGB32); cam.targetTexture = rt; cam.Render();
        RenderTexture.active = rt; var t = new Texture2D(W, H, TextureFormat.RGB24, false); t.ReadPixels(new Rect(0, 0, W, H), 0, 0); t.Apply();
        cam.targetTexture = null; RenderTexture.active = null; rt.Release(); Object.DestroyImmediate(rt); return t;
    }
    static void Save(Texture2D t, string path) { File.WriteAllBytes(path, t.EncodeToPNG()); }

    static Texture2D IdPass(Camera cam, Q18.Runtime.OutlineEffect fx, GameObject car, GameObject ground, bool byPart)
    {
        var saved = new Dictionary<Renderer, Material[]>(); var tmp = new List<Material>();
        var unlit = Shader.Find("Unlit/Color");
        foreach (var r in car.GetComponentsInChildren<Renderer>(true))
        {
            var src = r.sharedMaterials; saved[r] = src; var dst = new Material[src.Length];
            for (int i = 0; i < src.Length; i++)
            {
                int id;
                if (byPart) id = System.Array.IndexOf(Parts, r.name) + 1;
                else id = System.Array.IndexOf(MatNames, src[i].name.StartsWith("T033_") ? src[i].name.Substring(5) : src[i].name) + 1;
                var m = new Material(unlit) { color = (Color)new Color32((byte)id, 0, 0, 255) }; tmp.Add(m); dst[i] = m;
            }
            r.sharedMaterials = dst;
        }
        var gr = ground.GetComponent<Renderer>(); var gsaved = gr.sharedMaterial; var gm = new Material(unlit) { color = (Color)new Color32(0, 255, 0, 255) }; tmp.Add(gm); gr.sharedMaterial = gm;
        var bgSaved = cam.backgroundColor; cam.backgroundColor = Color.black; bool fxWas = fx.enabled; fx.enabled = false;
        var t = Capture(cam);
        fx.enabled = fxWas; cam.backgroundColor = bgSaved; gr.sharedMaterial = gsaved;
        foreach (var kv in saved) kv.Key.sharedMaterials = kv.Value;
        foreach (var m in tmp) Object.DestroyImmediate(m);
        return t;
    }

    static void Shot(string tag, string finalName, Camera cam, Q18.Runtime.OutlineEffect fx, GameObject car, GameObject ground, string work, string shotDir)
    {
        fx.enabled = false; var rf = Capture(cam);
        fx.enabled = true; int before = fx.renderImageCalls; var on = Capture(cam);
        if (fx.renderImageCalls != before + 1) Log("WARN " + tag + ": OnRenderImage calls = " + (fx.renderImageCalls - before) + " (expected 1)");
        Save(rf, Path.Combine(work, tag + "_ref.png")); Save(on, Path.Combine(work, tag + "_fx.png"));
        if (finalName != null && Variant == "") Save(on, Path.Combine(shotDir, finalName));
        var pt = IdPass(cam, fx, car, ground, true); Save(pt, Path.Combine(work, tag + "_part.png"));
        var mt = IdPass(cam, fx, car, ground, false); Save(mt, Path.Combine(work, tag + "_mat.png"));
        Object.DestroyImmediate(rf); Object.DestroyImmediate(on); Object.DestroyImmediate(pt); Object.DestroyImmediate(mt);
        Log("shot " + tag + ": camera pos=" + cam.transform.position.ToString("F3") + " euler=" + cam.transform.eulerAngles.ToString("F2") + (cam.orthographic ? " ortho size=" + cam.orthographicSize : " fov=" + cam.fieldOfView) + (finalName != null ? " -> " + finalName : ""));
    }

    static Vector3[] WorldVerts(Transform t)
    {
        var mf = t.GetComponent<MeshFilter>(); var vs = mf.sharedMesh.vertices; var o = new Vector3[vs.Length];
        for (int i = 0; i < vs.Length; i++) o[i] = t.TransformPoint(vs[i]); return o;
    }

    static void RenderAll(string root)
    {
        string shotDir = Path.Combine(root, "unity/Q18_Unity", ShotDir); string work = Path.Combine(root, Variant == "" ? "t033_work" : "t033_work_" + Variant); Directory.CreateDirectory(work);
        var scene = EditorSceneManager.OpenScene(ScenePath, OpenSceneMode.Single);
        var roots = scene.GetRootGameObjects(); var rn = new List<string>(); foreach (var o in roots) rn.Add(o.name);
        Log("scene root objects (" + roots.Length + "): " + string.Join(", ", rn));
        GameObject car = null, ground = null; Camera cam = null;
        foreach (var o in roots) { if (o.name == "Q18_Car") car = o; if (o.name == "Ground") ground = o; if (o.GetComponent<Camera>() != null) cam = o.GetComponent<Camera>(); }
        if (car == null || ground == null || cam == null) { Log("FAIL scene is missing car/ground/camera"); return; }
        var fx = cam.GetComponent<Q18.Runtime.OutlineEffect>();
        if (Variant != "") { fx.normalOneMinusDot = EnvF("T033_NORMALDOT", fx.normalOneMinusDot); fx.depthRelative = EnvF("T033_DEPTHREL", fx.depthRelative); fx.farCullMetres = EnvF("T033_FARCULL", fx.farCullMetres); Log("VARIANT " + Variant + ": normalOneMinusDot=" + fx.normalOneMinusDot + " depthRelative=" + fx.depthRelative + " farCull=" + fx.farCullMetres); }
        var kids = new List<string>(); foreach (Transform c in car.transform) kids.Add(c.name);
        var missing = new List<string>(); foreach (var p in Parts) if (!kids.Contains(p)) missing.Add(p);
        Log("Q18_Car direct children (" + kids.Count + "): " + string.Join(", ", kids) + " | expected 15 part names missing: [" + string.Join(",", missing) + "]  -> " + (kids.Count == 15 && missing.Count == 0 ? "PASS" : "FAIL"));
        var mseen = new SortedSet<string>(); foreach (var r in car.GetComponentsInChildren<Renderer>(true)) foreach (var m in r.sharedMaterials) mseen.Add(m == null ? "null" : m.name + "(" + m.shader.name + ", gloss=" + m.GetFloat("_Glossiness") + ", spec=" + m.GetFloat("_SpecularHighlights") + ", reflect=" + m.GetFloat("_GlossyReflections") + ", tex=" + (m.mainTexture != null) + ", rq=" + m.renderQueue + ")");
        Log("materials on the car: " + string.Join(" ; ", mseen));
        Log("effect settings: invertDark=" + fx.invertDark + " dark threshold=" + fx.darkLuminanceThreshold + " decisionRadius=" + fx.darkDecisionRadiusPx + " halfWidth=" + fx.outlineHalfWidthPx + " radii=" + fx.radii + " depthRel=" + fx.depthRelative + " normal1-dot=" + fx.normalOneMinusDot + " farCull=" + fx.farCullMetres);
        var lt = new List<string>(); foreach (var l in Object.FindObjectsOfType<Light>()) lt.Add(l.name + " type=" + l.type + " intensity=" + l.intensity + " euler=" + l.transform.eulerAngles.ToString("F1") + " shadows=" + l.shadows);
        Log("lights: " + string.Join(" ; ", lt) + " | ambientMode=" + RenderSettings.ambientMode + " ambient=" + RenderSettings.ambientLight + " reflectionIntensity=" + RenderSettings.reflectionIntensity);

        Vector3 pose0 = cam.transform.position; Quaternion rot0 = cam.transform.rotation; float fov0 = cam.fieldOfView;
        // 1  the camera.json shot, exactly as saved in the scene
        Shot("34", "T033_outline_34.png", cam, fx, car, ground, work, shotDir);
        // 1b diagnostics (working images only, never delivered):
        //   (i) the same shot with the far-field cull switched off: shows what the cull removes (the sky/ground border line);
        //   (ii) regression: the NEW shader with both T-033 branches OFF (invertDark=false, farCull=0) must equal the T-027 shader (git HEAD version, loaded as a temporary asset) pixel for pixel.
        {
            float cull0 = fx.farCullMetres; bool inv0 = fx.invertDark;
            fx.farCullMetres = 0f; fx.enabled = false; fx.enabled = true; var nc = Capture(cam); Save(nc, Path.Combine(work, "34_nocull_fx.png")); Object.DestroyImmediate(nc);
            fx.invertDark = false; var neu = Capture(cam); Save(neu, Path.Combine(work, "34_newshader_blackonly.png")); Object.DestroyImmediate(neu);
            string old = System.Environment.GetEnvironmentVariable("T033_OLDSHADER");
            if (!string.IsNullOrEmpty(old) && File.Exists(old))
            {
                string dst = "Assets/Shaders/T033_RefT027.shader";
                File.WriteAllText(Path.Combine(root, "unity/Q18_Unity", dst), File.ReadAllText(old).Replace("Shader \"Q18/ScreenOutline\"", "Shader \"Q18/T033RefT027\""));
                AssetDatabase.ImportAsset(dst, ImportAssetOptions.ForceSynchronousImport);
                var oldSh = AssetDatabase.LoadAssetAtPath<Shader>(dst); var newSh = fx.outlineShader;
                if (oldSh != null && oldSh.isSupported)
                {
                    fx.outlineShader = oldSh; fx.enabled = false; fx.enabled = true; var o = Capture(cam); Save(o, Path.Combine(work, "34_oldshader_T027.png")); Object.DestroyImmediate(o);
                    Log("regression: wrote 34_oldshader_T027.png with the T-027 shader (git HEAD) and 34_newshader_blackonly.png with the new shader, both branches off");
                }
                else Log("WARN regression: the T-027 reference shader did not compile");
                fx.outlineShader = newSh; fx.enabled = false; fx.enabled = true;
                AssetDatabase.DeleteAsset(dst);
            }
            else Log("WARN regression skipped: T033_OLDSHADER not set");
            fx.farCullMetres = cull0; fx.invertDark = inv0; fx.enabled = false; fx.enabled = true;
        }
        // 2  orthographic side view from +x (the side the light shines on): nose to the right of the picture. 70 % of the width is the car length.
        float h = 1.627f * 9f / (0.7f * 32f);
        SetCam(cam, new Vector3(3f, 0.15f, 0.5385f), Quaternion.Euler(0f, 270f, 0f), true, h, fov0);
        Shot("side", "T033_outline_side.png", cam, fx, car, ground, work, shotDir);
        // 3  close-up of the rear-right wheel (WHEEL_RR centre (0.3,0.114,0))
        cam.orthographic = false;
        Vector3 cp = new Vector3(0.85f, 0.26f, -0.42f), tgt = new Vector3(0.3f, 0.114f, 0f);
        SetCam(cam, cp, Quaternion.LookRotation(tgt - cp, Vector3.up), false, 0f, 40f);
        Shot("closeup", "T033_outline_closeup.png", cam, fx, car, ground, work, shotDir);

        // 4  RW_FLAP about its pivot: orthographic side profile of the rear wing, 0 / +5 / -5 degrees, rotation about the lateral (Unity x) axis through the report pivot.
        //    The endplates (|x| 0.182..0.190) cover the whole profile of the flap (x -0.181..0.181) when seen from outside, and a camera INSIDE the span is cut by the near plane.
        //    So: camera outside at x = 0.6 looking towards -x, near/far planes set to x = +0.1815 / -0.1815, i.e. half a millimetre inside the endplates' inner faces. The two endplates
        //    are clipped away, the flap (and whatever else lies between the planes) stays. Diagnostic framing only; the pose of the car is not touched.
        var flap = car.transform.Find("RW_FLAP");
        float nearSave = cam.nearClipPlane, farSave = cam.farClipPlane;
        SetCam(cam, new Vector3(0.6f, 0.2725f, -0.187f), Quaternion.Euler(0f, 270f, 0f), true, 0.09f, 40f);
        cam.nearClipPlane = 0.6f - 0.1815f; cam.farClipPlane = 0.6f + 0.1815f;
        var v0 = WorldVerts(flap); var cen0 = flap.GetComponent<Renderer>().bounds.center;
        Shot("rw0", "T033_rwflap_0deg.png", cam, fx, car, ground, work, shotDir);
        flap.RotateAround(RwPivot, Vector3.right, 5f); var vP = WorldVerts(flap);
        Shot("rwp", "T033_rwflap_plus5deg.png", cam, fx, car, ground, work, shotDir);
        flap.RotateAround(RwPivot, Vector3.right, -10f); var vM = WorldVerts(flap);
        Shot("rwm", "T033_rwflap_minus5deg.png", cam, fx, car, ground, work, shotDir);
        flap.RotateAround(RwPivot, Vector3.right, 5f);
        float back = 0; for (int i = 0; i < v0.Length; i++) back = Mathf.Max(back, (flap.TransformPoint(flap.GetComponent<MeshFilter>().sharedMesh.vertices[i]) - v0[i]).magnitude);
        Vector3 bmn = new Vector3(1e9f, 1e9f, 1e9f), bmx = -bmn; foreach (var v in v0) { bmn = Vector3.Min(bmn, v); bmx = Vector3.Max(bmx, v); }
        float rMax = 0, rMin = 1e9f, dP = 0, dM = 0; int nearest = -1;
        for (int i = 0; i < v0.Length; i++)
        {
            float r = new Vector2(v0[i].y - RwPivot.y, v0[i].z - RwPivot.z).magnitude; rMax = Mathf.Max(rMax, r); if (r < rMin) { rMin = r; nearest = i; }
            dP = Mathf.Max(dP, (vP[i] - v0[i]).magnitude); dM = Mathf.Max(dM, (vM[i] - v0[i]).magnitude);
        }
        float pred = 2f * Mathf.Sin(2.5f * Mathf.Deg2Rad);
        Log("RW_FLAP world bbox min=" + bmn.ToString("F4") + " max=" + bmx.ToString("F4") + " pivot(report)=" + RwPivot.ToString("F4") + " pivot inside bbox y,z: " + (RwPivot.y >= bmn.y && RwPivot.y <= bmx.y && RwPivot.z >= bmn.z && RwPivot.z <= bmx.z));
        Log("RW_FLAP vertex radius from the hinge in the y-z plane: min=" + rMin.ToString("F4") + " max=" + rMax.ToString("F4") + " m;  max vertex displacement +5deg=" + dP.ToString("F5") + " (predicted for a pure rotation " + (rMax * pred).ToString("F5") + ")  -5deg=" + dM.ToString("F5") + "  restored-to-0 residual=" + back.ToString("E2"));
        float cMove = pred * new Vector2(cen0.y - RwPivot.y, cen0.z - RwPivot.z).magnitude, oMove = pred * new Vector2(cen0.y, cen0.z).magnitude;
        Log("sensitivity: bbox centre of RW_FLAP would move " + cMove.ToString("F5") + " m about the report pivot, but " + oMove.ToString("F5") + " m if the pivot were the car origin (" + (oMove / Mathf.Max(cMove, 1e-6f)).ToString("F1") + "x)");

        cam.nearClipPlane = nearSave; cam.farClipPlane = farSave;
        // restore pose of the saved camera (the scene is never saved again, this is only for tidiness)
        SetCam(cam, pose0, rot0, false, 0f, fov0);
        // mark the scene unmodified so that nothing can write it back
        EditorSceneManager.OpenScene(ScenePath, OpenSceneMode.Single);
    }
}
