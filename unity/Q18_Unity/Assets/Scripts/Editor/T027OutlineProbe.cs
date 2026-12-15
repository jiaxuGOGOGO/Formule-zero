using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using UnityEditor;
using UnityEngine;
using Debug = UnityEngine.Debug;

/// <summary>
/// T-027 screen-space outline acceptance probe. Same scene / camera numbers as OutlineProbeV3 (T-002), so T027_d1/d2 are the SAME shots as T002_d1/d2;
/// the only variable is the outline method (T-002: inverted hull on a Q18/Outline material; T-027: Q18/ScreenOutline post effect on a plain grey material).
///
/// MEASUREMENT DESIGN (every number below is defined by this, not by guessing a background colour):
///   each shot is rendered twice from the same camera: ref = effect OFF, fx = effect ON.
///   M = { pixels where fx differs from ref by more than 2/255 in any channel }  = exactly the pixels the outline rewrote.
///   * colour purity  : share of M that is pure black (max channel <= 1/255); the rest is reported as "rewritten but not black".
///   * line width     : for every pixel of M take the SHORTER of its horizontal and vertical run length inside M (perpendicular to the edge the run is shortest).
///   * stray lines    : M pixels farther than 12 px from the car's projected bounding box (horizon, ground edge ...), must be 0 or explained.
///   * floor contact  : the 4 bottom edges of the body box are projected to the screen and walked; at each sample ask "is there an M pixel within 4 px".
/// Output: PNGs in Assets/Art/Test/shots/T027_*.png and t027_report.txt in the repo root. Never touches the sim.
/// env T027_BG=dark -> darker background for the visibility check;  T027_SKIPPERF=1 -> no timing section.
/// </summary>
public static class T027OutlineProbe
{
    static readonly Vector3 CamPos = new Vector3(0.8f, 0.6f, -1.8f);   // docs/style/camera.json
    static readonly Vector3 CamRot = new Vector3(15f, -20f, 0f);
    const float CamFOV = 40f;
    const int W = 1920, H = 1080;
    const string ShotDir = "Assets/Art/Test/shots";

    static StringBuilder R = new StringBuilder();
    static void Log(string s) { R.AppendLine(s); Debug.Log("T027: " + s); }

    public static void Run()
    {
        string root = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "..", ".."));
        string bgMode = System.Environment.GetEnvironmentVariable("T027_BG") ?? "normal";
        string suffix = bgMode == "dark" ? "_dark" : "";
        Log("graphics=" + SystemInfo.graphicsDeviceType + " " + SystemInfo.graphicsDeviceName + " batch=" + Application.isBatchMode + " bg=" + bgMode);

        Shader sh = Shader.Find("Q18/ScreenOutline");
        if (sh == null || !sh.isSupported) { Log("FAIL shader missing/unsupported: missing=" + (sh == null)); File.WriteAllText(Path.Combine(root, "t027_report.txt"), R.ToString()); EditorApplication.Exit(1); return; }

        var car = Q18.Runtime.GreyboxCarBuilder.Build();
        var grey = new Material(Shader.Find("Standard")); grey.color = new Color(0.7f, 0.7f, 0.7f); grey.SetFloat("_Glossiness", 0);
        foreach (var r in car.GetComponentsInChildren<Renderer>()) r.sharedMaterial = grey;
        var ground = GameObject.CreatePrimitive(PrimitiveType.Plane); ground.name = "Ground"; ground.transform.localScale = new Vector3(5, 1, 5);
        var gm = new Material(Shader.Find("Standard")); gm.color = new Color(0.3f, 0.35f, 0.3f); gm.SetFloat("_Glossiness", 0); ground.GetComponent<Renderer>().sharedMaterial = gm;
        var lg = new GameObject("Light"); var lt = lg.AddComponent<Light>(); lt.type = LightType.Directional; lt.intensity = 1f; lg.transform.rotation = Quaternion.Euler(45, 30, 0);
        var cg = new GameObject("Cam"); var cam = cg.AddComponent<Camera>();
        cam.fieldOfView = CamFOV; cam.nearClipPlane = 0.1f; cam.farClipPlane = 100f; cam.clearFlags = CameraClearFlags.SolidColor; cam.cullingMask = -1;
        cam.backgroundColor = bgMode == "dark" ? new Color(0.03f, 0.04f, 0.06f) : new Color(0.15f, 0.18f, 0.22f);
        var fx = cg.AddComponent<Q18.Runtime.OutlineEffect>(); fx.outlineShader = sh;
        string rEnv = System.Environment.GetEnvironmentVariable("T027_RADII"); if (!string.IsNullOrEmpty(rEnv)) fx.radii = int.Parse(rEnv);
        string wEnv = System.Environment.GetEnvironmentVariable("T027_HALFW"); if (!string.IsNullOrEmpty(wEnv)) fx.outlineHalfWidthPx = float.Parse(wEnv, System.Globalization.CultureInfo.InvariantCulture);
        Log("effect settings: radii=" + fx.radii + " halfWidthPx=" + fx.outlineHalfWidthPx + " depthRel=" + fx.depthRelative + " normal1-dot=" + fx.normalOneMinusDot);

        Bounds bb = new Bounds(); bool first = true;
        foreach (var r in car.GetComponentsInChildren<Renderer>()) { if (first) { bb = r.bounds; first = false; } else bb.Encapsulate(r.bounds); }
        Bounds bodyB = car.transform.Find("Body").GetComponent<Renderer>().bounds;
        Log("body-box bounds center=" + bodyB.center + " size=" + bodyB.size + " minY=" + bodyB.min.y.ToString("F3") + "   (the floor contact ring is measured on THIS box, not on the car+wheels bounds)");
        Log("car bounds center=" + bb.center + " size=" + bb.size + " minY=" + bb.min.y.ToString("F3") + " (floor y=0)");

        Vector3 cc = new Vector3(0f, 0.175f, 0.5f), p2 = cc + (CamPos - cc) * 2f;
        var shots = new List<(string name, Vector3 pos, Quaternion rot)>
        {
            ("side",  new Vector3(-3.2f, 0.45f, 0.5f), Quaternion.LookRotation(new Vector3(0, 0.3f, 0.5f) - new Vector3(-3.2f, 0.45f, 0.5f), Vector3.up)),
            ("iso",   CamPos, Quaternion.Euler(CamRot)),
            ("under", new Vector3(1.6f, 0.07f, -1.2f), Quaternion.LookRotation(new Vector3(0.0f, 0.03f, 0.3f) - new Vector3(1.6f, 0.07f, -1.2f), Vector3.up)),
            ("d1",    CamPos, Quaternion.Euler(CamRot)),                                   // same as T002_d1
            ("d2",    p2, Quaternion.LookRotation(cc - p2, Vector3.up)),                    // same as T002_d2 (camera pulled back to 2x distance)
        };

        var fxTex = new Dictionary<string, Texture2D>(); var refTex = new Dictionary<string, Texture2D>();
        foreach (var s in shots)
        {
            cg.transform.position = s.pos; cg.transform.rotation = s.rot;
            fx.enabled = false; refTex[s.name] = Capture(cam, W, H);
            fx.enabled = true; int before = fx.renderImageCalls; fxTex[s.name] = Capture(cam, W, H);
            if (fx.renderImageCalls != before + 1) Log("WARN shot " + s.name + ": OnRenderImage calls this render = " + (fx.renderImageCalls - before) + " (expected 1)");
            File.WriteAllBytes(Path.Combine(Application.dataPath, "..", ShotDir, "T027_" + s.name + suffix + ".png"), fxTex[s.name].EncodeToPNG());
            if (suffix == "") File.WriteAllBytes(Path.Combine(Application.dataPath, "..", ShotDir, "T027_" + s.name + "_noeffect.png"), refTex[s.name].EncodeToPNG());
        }

        // ---- per-shot measurements ----
        var widthMedianByShot = new Dictionary<string, float>();
        foreach (var s in shots)
        {
            cg.transform.position = s.pos; cg.transform.rotation = s.rot;
            var m = Mask(fxTex[s.name], refTex[s.name]);
            if (System.Environment.GetEnvironmentVariable("T027_DUMPMASK") == "1")   // debugging aid: the mask M as a picture (white = pixel the outline rewrote)
            {
                var mt = new Texture2D(W, H, TextureFormat.RGB24, false); var mp = new Color32[W * H];
                for (int i = 0; i < mp.Length; i++) mp[i] = m[i] ? new Color32(255, 255, 255, 255) : new Color32(0, 0, 0, 255);
                mt.SetPixels32(mp); mt.Apply(); File.WriteAllBytes(Path.Combine(root, "t027_mask_" + s.name + ".png"), mt.EncodeToPNG()); Object.DestroyImmediate(mt);
            }
            Report(s.name, cam, fxTex[s.name], m, bb, bodyB, widthMedianByShot);
        }
        if (widthMedianByShot.ContainsKey("d1") && widthMedianByShot.ContainsKey("d2"))
        { float a = widthMedianByShot["d1"], b = widthMedianByShot["d2"], d = Mathf.Abs(a - b);
          Log("distance invariance: median line width d1=" + a.ToString("F1") + " px, d2=" + b.ToString("F1") + " px, |diff|=" + d.ToString("F2") + " px" + (d <= 0.5f ? "  PASS (<=0.5)" : "  FAIL (>0.5)") + "   [d2 camera is 2x farther from the car centre]"); }

        // ---- 2x zoom of the under shot around the floor contact line ----
        { var s = shots.Find(x => x.name == "under"); Zoom2x(fxTex["under"], Path.Combine(Application.dataPath, "..", ShotDir, "T027_under_zoom2x" + suffix + ".png")); }

        // ---- timing ----
        if (System.Environment.GetEnvironmentVariable("T027_SKIPPERF") != "1")
        {
            cg.transform.position = CamPos; cg.transform.rotation = Quaternion.Euler(CamRot);
            var rt = new RenderTexture(W, H, 24); cam.targetTexture = rt;
            // interleaved A/B: the integrated GPU's clock drifts (the 'effect off' baseline moved 4.1 -> 7.3 ms between runs), so compare off/on measured back to back,
            // 12 rounds x 60 frames, and report the spread of the per-round difference instead of one number
            var diffs = new List<double>(); var offs = new List<double>(); var ons = new List<double>();
            for (int round = 0; round < 12; round++)
            {
                double a = SyncPerf(cam, rt, fx, false, 60), b = SyncPerf(cam, rt, fx, true, 60);
                offs.Add(a); ons.Add(b); diffs.Add(b - a);
            }
            diffs.Sort(); offs.Sort(); ons.Sort();
            Log("perf GPU-synchronised (cam.Render + 1-pixel ReadPixels per frame, 1920x1080, Intel UHD, 12 interleaved rounds x 60 frames): outline cost per frame  median=" + diffs[6].ToString("F2") + " ms  min=" + diffs[0].ToString("F2") + "  max=" + diffs[11].ToString("F2") + "  (q1=" + diffs[3].ToString("F2") + " q3=" + diffs[8].ToString("F2") + ");  effect-off baseline median=" + offs[6].ToString("F2") + " ms (min " + offs[0].ToString("F2") + " max " + offs[11].ToString("F2") + ")  effect-on median=" + ons[6].ToString("F2") + " ms");
            var sw = Stopwatch.StartNew(); fx.enabled = false; for (int i = 0; i < 120; i++) cam.Render(); sw.Stop(); double cOff = sw.Elapsed.TotalMilliseconds / 120.0;
            fx.enabled = true; sw.Restart(); for (int i = 0; i < 120; i++) cam.Render(); sw.Stop(); double cOn = sw.Elapsed.TotalMilliseconds / 120.0;
            Log("perf CPU submission only (stopwatch around cam.Render, not synchronised with the GPU; this is the same kind of number as T-002's 0.08 ms): off=" + cOff.ToString("F3") + " ms  on=" + cOn.ToString("F3") + " ms  delta=" + (cOn - cOff).ToString("F3") + " ms");
            cam.targetTexture = null; rt.Release();
        }
        if (System.Environment.GetEnvironmentVariable("T027_EXTRA") == "1") Extra(cam, cg, fx, ground, bodyB);
        Compare(Path.Combine(Application.dataPath, "..", ShotDir));
        File.WriteAllText(Path.Combine(root, "t027_report" + suffix + ".txt"), R.ToString());
        EditorApplication.Exit(0);
    }

    // Spec item 5: "if depth/normals cannot be had for some object (transparent parts), do not skip silently: say which class, what the substitute is, whether it was verified".
    // The grey-box car has NO transparent part, so a stand-in is built here: the same box twice, once Standard/Transparent (alpha 0.35), once Standard/Fade is the same
    // render type, so the substitute is a Cutout material (RenderType=TransparentCutout, which IS rendered into _CameraDepthNormalsTexture).
    static void Extra(Camera cam, GameObject cg, Q18.Runtime.OutlineEffect fx, GameObject ground, Bounds body)
    {
        cg.transform.position = CamPos; cg.transform.rotation = Quaternion.Euler(CamRot);
        // A) contrast of the black line against what it touches, on a dark background (the line is pure black, so against a near-black sky it can't be seen)
        foreach (var bgc in new[] { new Color(0.15f, 0.18f, 0.22f), new Color(0.03f, 0.04f, 0.06f) })
        {
            cam.backgroundColor = bgc;
            fx.enabled = false; var refT = Capture(cam, W, H); fx.enabled = true; var fxT = Capture(cam, W, H);
            var m = Mask(fxT, refT); var rp = refT.GetPixels32(); long nSky = 0, nGround = 0, nCar = 0; double lSky = 0, lGround = 0, lCar = 0;
            for (int y = 2; y < H - 2; y++) for (int x = 2; x < W - 2; x++)
            {
                int i = y * W + x; if (!m[i]) continue;
                // luminance of the NEIGHBOUR the line sits against: the pixel of the reference image 4 px away, perpendicular enough = sample the 4 axis neighbours and take the brightest
                float best = 0; foreach (var o in new[] { -4, 4 }) { var a = rp[i + o]; var b = rp[i + o * W]; best = Mathf.Max(best, Mathf.Max(0.299f * a.r + 0.587f * a.g + 0.114f * a.b, 0.299f * b.r + 0.587f * b.g + 0.114f * b.b) / 255f); }
                var c0 = rp[i]; float lum0 = (0.299f * c0.r + 0.587f * c0.g + 0.114f * c0.b) / 255f;
                if (Mathf.Abs(c0.r - bgc.r * 255f) < 3 && Mathf.Abs(c0.g - bgc.g * 255f) < 3) { nSky++; lSky += lum0; }
                else if (c0.g > c0.r && c0.g > c0.b && lum0 > 0.2f) { nGround++; lGround += lum0; }
                else { nCar++; lCar += lum0; }
            }
            Log("dark-background check bg=" + bgc + ": outline px that replaced SKY=" + nSky + " (mean sky luminance " + (nSky > 0 ? (lSky / nSky).ToString("F3") : "n/a") + ")  replaced GROUND=" + nGround + " (" + (nGround > 0 ? (lGround / nGround).ToString("F3") : "n/a") + ")  replaced CAR=" + nCar + " (" + (nCar > 0 ? (lCar / nCar).ToString("F3") : "n/a") + ")   [the line is luminance 0.000, so the contrast against X equals X's luminance]");
            if (bgc.r < 0.1f) { File.WriteAllBytes(Path.Combine(Application.dataPath, "..", ShotDir, "T027_iso_dark.png"), fxT.EncodeToPNG()); }
            Object.DestroyImmediate(refT); Object.DestroyImmediate(fxT);
        }
        cam.backgroundColor = new Color(0.15f, 0.18f, 0.22f);

        // B) transparent stand-in
        var tr = GameObject.CreatePrimitive(PrimitiveType.Cube); tr.name = "T027_TransparentBox"; tr.transform.position = new Vector3(0.9f, 0.3f, 0.2f); tr.transform.localScale = new Vector3(0.35f, 0.5f, 0.35f);
        var tm = new Material(Shader.Find("Standard")); tm.SetFloat("_Mode", 3); tm.SetInt("_SrcBlend", (int)UnityEngine.Rendering.BlendMode.SrcAlpha); tm.SetInt("_DstBlend", (int)UnityEngine.Rendering.BlendMode.OneMinusSrcAlpha);
        tm.SetInt("_ZWrite", 0); tm.DisableKeyword("_ALPHATEST_ON"); tm.EnableKeyword("_ALPHABLEND_ON"); tm.renderQueue = 3000; tm.color = new Color(0.9f, 0.4f, 0.2f, 0.35f);
        tr.GetComponent<Renderer>().sharedMaterial = tm;
        fx.enabled = false; var refA = Capture(cam, W, H); fx.enabled = true; var fxA = Capture(cam, W, H);
        var mA = Mask(fxA, refA); var sp = Project(cam, tr.transform.position, W, H);
        // window = the stand-in's own projected bounding box (8 corners), counted on a band 8 px inside/outside its border. (The first version used a fixed
        // +-120 px window around the centre, narrower than the box, so it counted nothing for BOTH materials and proved nothing.)
        float qx0 = 1e9f, qy0 = 1e9f, qx1 = -1e9f, qy1 = -1e9f; var tb = tr.GetComponent<Renderer>().bounds;
        for (int c = 0; c < 8; c++) { var wp = new Vector3((c & 1) == 0 ? tb.min.x : tb.max.x, (c & 2) == 0 ? tb.min.y : tb.max.y, (c & 4) == 0 ? tb.min.z : tb.max.z); var q = Project(cam, wp, W, H); qx0 = Mathf.Min(qx0, q.x); qy0 = Mathf.Min(qy0, q.y); qx1 = Mathf.Max(qx1, q.x); qy1 = Mathf.Max(qy1, q.y); }
        int bx0 = (int)qx0, bx1 = (int)qx1, by0 = (int)qy0, by1 = (int)qy1; long inBox = 0;
        // only the LOWER 60% of the box (bottom edge + the lower part of the two vertical edges): the top edge of this stand-in touches the horizon in the shot, and
        // the first version of the count picked up the horizon line (1188 px for a box the picture shows has no outline at all). By the picture, not the count:
        // T027_transparent_alpha.png has no black line around the translucent box; T027_transparent_cutout.png has a complete one.
        // (The cut-off first written here, y >= by0 + 40%, was the wrong half: ReadPixels' y runs upward, so it kept the TOP of the box, next to the horizon.)
        // Final definition: the MIDDLE 60% of the two vertical box edges only (x within +-10 px of the left / right border, y from 20% to 80% of the box height).
        // That stretch is far from the top edge (horizon) and from the bottom edge (floor contact), so only the stand-in's own outline can be there.
        int yLo = by0 + (int)(0.2f * (by1 - by0)), yHi = by0 + (int)(0.8f * (by1 - by0));
        System.Func<bool[], long> countBand = mm => { long n = 0; for (int y = yLo; y < yHi; y++) for (int x = Mathf.Max(0, bx0 - 10); x < Mathf.Min(W, bx1 + 10); x++) { bool nearVert = Mathf.Abs(x - bx0) <= 10 || Mathf.Abs(x - bx1) <= 10; if (nearVert && mm[y * W + x]) n++; } return n; };
        inBox = countBand(mA);
        Log("stand-in box on screen x " + bx0 + ".." + bx1 + " y " + by0 + ".." + by1);
        File.WriteAllBytes(Path.Combine(Application.dataPath, "..", ShotDir, "T027_transparent_alpha.png"), fxA.EncodeToPNG());
        Log("TRANSPARENT stand-in (Standard, Rendering Mode Transparent, alpha 0.35, ZWrite off) at screen (" + (int)sp.x + "," + (int)sp.y + "): outline px on the middle 60% of its two vertical edges (+-10 px) = " + inBox + "  (0 = no line of its own; any px here come from the car/ground edges behind it)");
        // substitute: Cutout (RenderType TransparentCutout is rendered into _CameraDepthNormalsTexture)
        var cm = new Material(Shader.Find("Standard")); cm.SetFloat("_Mode", 1); cm.SetInt("_SrcBlend", (int)UnityEngine.Rendering.BlendMode.One); cm.SetInt("_DstBlend", (int)UnityEngine.Rendering.BlendMode.Zero);
        cm.SetInt("_ZWrite", 1); cm.EnableKeyword("_ALPHATEST_ON"); cm.DisableKeyword("_ALPHABLEND_ON"); cm.renderQueue = 2450; cm.SetFloat("_Cutoff", 0.5f); cm.color = new Color(0.9f, 0.4f, 0.2f, 1f);
        tr.GetComponent<Renderer>().sharedMaterial = cm;
        fx.enabled = false; var refB = Capture(cam, W, H); fx.enabled = true; var fxB = Capture(cam, W, H);
        var mB = Mask(fxB, refB); long inBoxB = countBand(mB);
        File.WriteAllBytes(Path.Combine(Application.dataPath, "..", ShotDir, "T027_transparent_cutout.png"), fxB.EncodeToPNG());
        Log("SUBSTITUTE Cutout material (alpha 1.0 + clip, RenderType=TransparentCutout) same box: outline px on the same band = " + inBoxB + "  (> transparent case = it now gets its own outline)");
        Object.DestroyImmediate(tr); Object.DestroyImmediate(refA); Object.DestroyImmediate(fxA); Object.DestroyImmediate(refB); Object.DestroyImmediate(fxB);
    }

    // Same-camera comparison with the committed T-002 shot: T002_d<k>.png (inverted hull) vs T027_d<k>.png (screen space). Output T027_compare_d<k>.png, 1920x1080:
    // top half = whole-frame side by side is too small to judge a 3 px line, so each half shows the SAME 320x90 window of the car's front-bottom edge at 3x
    // (window origin x=640,y=90 measured from the bottom, i.e. screen rows 900..990 from the top... see log), T-002 above, T-027 below, plus the two full frames shrunk.
    static void Compare(string dir)
    {
        foreach (var k in new[] { "d1", "d2" })
        {
            string p2 = Path.Combine(dir, "T002_" + k + ".png"), p7 = Path.Combine(dir, "T027_" + k + ".png");
            if (!File.Exists(p2) || !File.Exists(p7)) { Log("compare " + k + ": missing input"); continue; }
            var a = new Texture2D(2, 2, TextureFormat.RGB24, false); a.LoadImage(File.ReadAllBytes(p2)); var b = new Texture2D(2, 2, TextureFormat.RGB24, false); b.LoadImage(File.ReadAllBytes(p7));
            var pa = a.GetPixels32(); var pb = b.GetPixels32(); int w = a.width, h = a.height;
            // window: the front-bottom edge of the body box. d1: edge runs (520,615)->(1075,683) in image coordinates (origin top-left); d2 is the same shot from twice the distance.
            int cx = k == "d1" ? 800 : 930, cy = k == "d1" ? 650 : 635;           // image coords (origin top-left) of a point on the bottom edge
            int ww = 320, wh = 90, x0 = cx - ww / 2, yTop = cy - wh / 2;            // window in image coords
            var o = new Texture2D(1920, 1080, TextureFormat.RGB24, false); var op = new Color32[1920 * 1080]; for (int i = 0; i < op.Length; i++) op[i] = new Color32(20, 20, 20, 255);
            System.Action<Color32[], int, int> blit3x = (src, ox, oy) =>
            {   // paste the window 3x (nearest) so its top-left lands at (ox,oy) in image coords of the output (origin top-left)
                for (int y = 0; y < wh * 3; y++) for (int x = 0; x < ww * 3; x++)
                { int sx = x0 + x / 3, sy = yTop + y / 3; int sidx = (h - 1 - sy) * w + sx; int didx = (1080 - 1 - (oy + y)) * 1920 + (ox + x); op[didx] = src[sidx]; }
            };
            blit3x(pa, 0, 40); blit3x(pb, 0, 40 + wh * 3 + 40);                      // left column: T-002 above, T-027 below (each 960 x 270)
            // right column: the two whole frames at 1/2.5 scale
            System.Action<Color32[], int, int> thumb = (src, ox, oy) => { for (int y = 0; y < 432; y++) for (int x = 0; x < 768; x++) { int sx = (int)(x * 2.5f), sy = (int)(y * 2.5f); op[(1080 - 1 - (oy + y)) * 1920 + (ox + x)] = src[(h - 1 - sy) * w + sx]; } };
            thumb(pa, 1020, 40); thumb(pb, 1020, 40 + 432 + 40);
            o.SetPixels32(op); o.Apply(); File.WriteAllBytes(Path.Combine(dir, "T027_compare_" + k + ".png"), o.EncodeToPNG());
            Log("compare " + k + ": left column = 3x window of the body's front-bottom edge, image coords x " + x0 + ".." + (x0 + ww) + " y " + yTop + ".." + (yTop + wh) + " (T-002 above / T-027 below); right column = whole frames, T-002 above / T-027 below; inputs sha256 are in the receipt");
            Object.DestroyImmediate(a); Object.DestroyImmediate(b); Object.DestroyImmediate(o);
        }
    }

    static double SyncPerf(Camera cam, RenderTexture rt, Q18.Runtime.OutlineEffect fx, bool on, int n)
    {
        fx.enabled = on; var one = new Texture2D(1, 1, TextureFormat.RGBA32, false);
        for (int i = 0; i < 8; i++) { cam.Render(); RenderTexture.active = rt; one.ReadPixels(new Rect(0, 0, 1, 1), 0, 0); }
        var sw = Stopwatch.StartNew();
        for (int i = 0; i < n; i++) { cam.Render(); RenderTexture.active = rt; one.ReadPixels(new Rect(0, 0, 1, 1), 0, 0); }
        sw.Stop(); RenderTexture.active = null; Object.DestroyImmediate(one);
        return sw.Elapsed.TotalMilliseconds / n;
    }

    static Texture2D Capture(Camera cam, int w, int h)
    {
        var rt = new RenderTexture(w, h, 24, RenderTextureFormat.ARGB32); cam.targetTexture = rt; cam.Render();
        RenderTexture.active = rt; var t = new Texture2D(w, h, TextureFormat.RGB24, false); t.ReadPixels(new Rect(0, 0, w, h), 0, 0); t.Apply();
        cam.targetTexture = null; RenderTexture.active = null; rt.Release(); Object.DestroyImmediate(rt); return t;
    }

    // M = pixels the outline rewrote (fx != ref in any channel by more than 2/255)
    static bool[] Mask(Texture2D fx, Texture2D rf)
    {
        var a = fx.GetPixels32(); var b = rf.GetPixels32(); var m = new bool[a.Length];
        for (int i = 0; i < a.Length; i++) m[i] = Mathf.Abs(a[i].r - b[i].r) > 2 || Mathf.Abs(a[i].g - b[i].g) > 2 || Mathf.Abs(a[i].b - b[i].b) > 2;
        return m;
    }

    // screen position of a world point from the camera TRANSFORM (cam.WorldToScreenPoint relies on a matrix cached by the last render)
    static Vector3 Project(Camera cam, Vector3 wp, int w, int h)
    {
        Vector3 v = cam.transform.InverseTransformPoint(wp);                // camera looks along +z in its own local space
        if (v.z <= 0.01f) return new Vector3(0, 0, -1);
        float f = 1f / Mathf.Tan(cam.fieldOfView * 0.5f * Mathf.Deg2Rad), asp = (float)w / h;
        return new Vector3((v.x * f / asp / v.z * 0.5f + 0.5f) * w, (v.y * f / v.z * 0.5f + 0.5f) * h, v.z);
    }

    static void Report(string name, Camera cam, Texture2D fx, bool[] m, Bounds bb, Bounds body, Dictionary<string, float> widthMedian)
    {
        int w = fx.width, h = fx.height; var px = fx.GetPixels32();
        // --- colour purity ---
        long nM = 0, nBlack = 0; int maxNonBlack = 0;
        for (int i = 0; i < m.Length; i++) if (m[i]) { nM++; int mc = Mathf.Max(px[i].r, Mathf.Max(px[i].g, px[i].b)); if (mc <= 1) nBlack++; else maxNonBlack = Mathf.Max(maxNonBlack, mc); }
        // --- projected car bounding box (8 corners) ---
        float x0 = 1e9f, y0 = 1e9f, x1 = -1e9f, y1 = -1e9f; int behind = 0;
        for (int c = 0; c < 8; c++)
        {
            var wp = new Vector3((c & 1) == 0 ? bb.min.x : bb.max.x, (c & 2) == 0 ? bb.min.y : bb.max.y, (c & 4) == 0 ? bb.min.z : bb.max.z);
            var sp = Project(cam, wp, w, h); if (sp.z <= 0) { behind++; continue; }
            x0 = Mathf.Min(x0, sp.x); y0 = Mathf.Min(y0, sp.y); x1 = Mathf.Max(x1, sp.x); y1 = Mathf.Max(y1, sp.y);
        }
        // --- horizon row: the far end of the ground plane projected (a point 90 m ahead on the floor); the sky/ground border is a real silhouette, not a stray line ---
        // The horizon is the image of the point at infinity in the camera's flattened forward direction. A 90 m point is NOT the horizon when the camera is
        // pitched (the first version used one and mis-placed the row for d1/d2 at y~926/781 while the border is at y~175).
        Vector3 fwd = cam.transform.forward; fwd.y = 0; fwd.Normalize();
        var hp = Project(cam, cam.transform.position + fwd * 1.0e6f, w, h);
        int yH = hp.z > 0 ? (int)hp.y : -1000;
        // --- connected components of M (8-connectivity). A component that touches the car's projected box (+12 px) is the car's outline; a component that spans
        //     >= 50% of the image width is the scene's sky/ground border (a horizon is slightly tilted by yaw, so no single ROW holds it -- a row-count test failed);
        //     anything else is a STRAY line. This does not depend on how accurately the box or the horizon is projected. ---
        long stray = 0, horizon = 0, carPx = 0; int nStray = 0, nComp = 0; { var lab = new int[m.Length]; var stack = new Stack<int>();
            for (int s0 = 0; s0 < m.Length; s0++)
            {
                if (!m[s0] || lab[s0] != 0) continue; nComp++; int id = nComp; lab[s0] = id; stack.Push(s0);
                int cx0 = w, cx1 = -1, cy0 = h, cy1 = -1; long cnt = 0;
                while (stack.Count > 0)
                {
                    int p = stack.Pop(); cnt++; int px_ = p % w, py_ = p / w; cx0 = Mathf.Min(cx0, px_); cx1 = Mathf.Max(cx1, px_); cy0 = Mathf.Min(cy0, py_); cy1 = Mathf.Max(cy1, py_);
                    for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++)
                    { int nx = px_ + dx, ny = py_ + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue; int q = ny * w + nx; if (m[q] && lab[q] == 0) { lab[q] = id; stack.Push(q); } }
                }
                bool touchesCar = behind == 0 && !(cx1 < x0 - 12 || cx0 > x1 + 12 || cy1 < y0 - 12 || cy0 > y1 + 12);
                bool spansWidth = (cx1 - cx0 + 1) >= w / 2;
                if (spansWidth && !touchesCar) horizon += cnt; else if (touchesCar) carPx += cnt; else { stray += cnt; nStray++; if (nStray <= 5) Log("  stray component[" + name + "] bbox x " + cx0 + ".." + cx1 + " y " + cy0 + ".." + cy1 + " px=" + cnt); }
                if (spansWidth && touchesCar) { /* a horizon that runs behind/through the car box: counted as car+horizon together, reported via carPx */ }
            } }
        // --- CLOSURE (leak) test: flood-fill the complement of M (4-connectivity) starting OUTSIDE the car (a point 20 px left of / below the car box); if the fill
        //     reaches a point inside the body face the outline has a gap there. A closed outline keeps the outside and the inside apart. This is the direct
        //     test of "the line is a closed loop, including where the car meets the ground" and does not care how the gap came about. ---
        if (behind == 0)
        {
            var sp0 = Project(cam, body.center, w, h);   // seed inside the body: its centre on screen
            int sx = Mathf.Clamp((int)sp0.x, 1, w - 2), sy = Mathf.Clamp((int)sp0.y, 1, h - 2);
            int ox = Mathf.Clamp((int)x0 - 20, 1, w - 2), oy = Mathf.Clamp((int)(0.5f * (y0 + y1)), 1, h - 2);
            if (m[sy * w + sx] || m[oy * w + ox]) Log("  closure[" + name + "] seed point lies on an outline pixel (seed inside=" + m[sy * w + sx] + ", outside=" + m[oy * w + ox] + ") - test skipped");
            else
            {
                var seen = new bool[m.Length]; var st = new Stack<int>(); st.Push(oy * w + ox); seen[oy * w + ox] = true; bool reached = false; long filled = 0;
                while (st.Count > 0 && !reached)
                {
                    int p = st.Pop(); filled++; if (p == sy * w + sx) { reached = true; break; }
                    int px_ = p % w, py_ = p / w;
                    if (px_ > 0 && !seen[p - 1] && !m[p - 1]) { seen[p - 1] = true; st.Push(p - 1); }
                    if (px_ < w - 1 && !seen[p + 1] && !m[p + 1]) { seen[p + 1] = true; st.Push(p + 1); }
                    if (py_ > 0 && !seen[p - w] && !m[p - w]) { seen[p - w] = true; st.Push(p - w); }
                    if (py_ < h - 1 && !seen[p + w] && !m[p + w]) { seen[p + w] = true; st.Push(p + w); }
                }
                Log("  closure[" + name + "] outside seed (" + ox + "," + oy + ") -> body-centre seed (" + sx + "," + sy + "): " + (reached ? "REACHED = the outline has a GAP" : "NOT reached = the outline is a CLOSED loop") + "  (filled " + filled + " px)");
            }
        }
        // --- line width: shorter of horizontal / vertical run through each M pixel ---
        var widths = new List<int>(); var hr = new int[m.Length]; var vr = new int[m.Length];
        for (int y = 0; y < h; y++) { int x = 0; while (x < w) { if (!m[y * w + x]) { x++; continue; } int s0 = x; while (x < w && m[y * w + x]) x++; for (int k = s0; k < x; k++) hr[y * w + k] = x - s0; } }
        for (int x = 0; x < w; x++) { int y = 0; while (y < h) { if (!m[y * w + x]) { y++; continue; } int s0 = y; while (y < h && m[y * w + x]) y++; for (int k = s0; k < y; k++) vr[k * w + x] = y - s0; } }
        for (int i = 0; i < m.Length; i += 7) if (m[i]) widths.Add(Mathf.Min(hr[i], vr[i]));   // every 7th pixel is plenty
        widths.Sort();
        string wtxt = "no outline pixels";
        if (widths.Count > 0)
        {
            Func_ P = q => widths[Mathf.Clamp((int)(q * (widths.Count - 1)), 0, widths.Count - 1)];
            widthMedian[name] = P(0.5f);
            wtxt = "median=" + P(0.5f) + " px  p10=" + P(0.1f) + "  p90=" + P(0.9f) + "  min=" + widths[0] + "  max=" + widths[widths.Count - 1] + "  (n=" + widths.Count + " sampled px)";
        }
        Log("[" + name + "] outline px M=" + nM + "  pure-black share=" + (nM > 0 ? (100.0 * nBlack / nM).ToString("F2") : "n/a") + "%  rewritten-but-not-black=" + (nM - nBlack) + (maxNonBlack > 0 ? " (max channel " + maxNonBlack + "/255)" : "") + "  | width " + wtxt + "  | components=" + nComp + "  car-outline px=" + carPx + "  sky/ground-border px (component spanning >=50% width, not touching the car)=" + horizon + "  STRAY px (other components)=" + stray + " in " + nStray + " component(s)" + (behind > 0 ? " [WARN " + behind + " box corners behind camera: stray not computed]" : "") + "  | car box on screen x " + x0.ToString("F0") + ".." + x1.ToString("F0") + " y " + y0.ToString("F0") + ".." + y1.ToString("F0"));
        // --- floor contact ring: bottom rectangle of the body box, +-4 px band ---
        // The ring is measured on the BODY BOX (not on the car+wheels bounds, whose min/max x/z are wheel extremes in the air), and only on edges that FACE the
        // camera: an edge on the far side of the box is hidden behind the body, so "no line there" is not a defect (the first version of this probe counted
        // them and reported 10/201 and 3/201 for the two back edges).
        float yy = body.min.y + 0.004f; Vector3 mn = body.min, mx = body.max;
        var cs = new[] { new Vector3(mn.x, yy, mn.z), new Vector3(mx.x, yy, mn.z), new Vector3(mx.x, yy, mx.z), new Vector3(mn.x, yy, mx.z) };
        string[] edgeName = { "south(z=min)", "east(x=max)", "north(z=max)", "west(x=min)" };
        Vector3[] edgeN = { new Vector3(0, 0, -1), new Vector3(1, 0, 0), new Vector3(0, 0, 1), new Vector3(-1, 0, 0) };
        int tot = 0, hit = 0, off = 0;
        for (int e = 0; e < 4; e++)
        {
            Vector3 mid = 0.5f * (cs[e] + cs[(e + 1) % 4]);
            if (Vector3.Dot(edgeN[e], cam.transform.position - mid) <= 0f) { Log("  ring[" + name + "] " + edgeName[e] + ": faces away from the camera (hidden behind the body) - not counted"); continue; }
            int eTot = 0, eHit = 0, eOff = 0, run = 0, longest = 0, gaps = 0;
            for (int k = 0; k <= 200; k++)
            {
                var sp = Project(cam, Vector3.Lerp(cs[e], cs[(e + 1) % 4], k / 200f), w, h);
                if (sp.z <= 0 || sp.x < 6 || sp.y < 6 || sp.x > w - 7 || sp.y > h - 7) { eOff++; continue; }
                eTot++; bool found = false;
                for (int dy = -4; dy <= 4 && !found; dy++) for (int dx = -4; dx <= 4 && !found; dx++) if (m[((int)sp.y + dy) * w + (int)sp.x + dx]) found = true;
                if (found) { eHit++; run = 0; } else { run++; if (run == 1) gaps++; longest = Mathf.Max(longest, run); }
            }
            tot += eTot; hit += eHit; off += eOff;
            Log("  ring[" + name + "] " + edgeName[e] + ": on-screen samples=" + eTot + " covered=" + eHit + " uncovered=" + (eTot - eHit) + " gap segments=" + gaps + " longest gap=" + longest + " samples (of 200) offscreen=" + eOff);
        }
        Log("  ring[" + name + "] TOTAL on-screen=" + tot + " covered=" + hit + " uncovered=" + (tot - hit) + " offscreen=" + off + (off > 0 ? "  (offscreen samples are NOT counted as covered)" : ""));
    }
    delegate float Func_(float q);

    static void Zoom2x(Texture2D src, string path)
    {
        // 960x540 crop around the lower middle of the "under" shot (floor contact line), nearest-neighbour 2x -> 1920x1080
        int cw = 960, ch = 540, cx = src.width / 2 - cw / 2, cy = src.height / 2 - ch / 2 - 60;
        var z = new Texture2D(cw * 2, ch * 2, TextureFormat.RGB24, false);
        var sp = src.GetPixels32(); var zp = new Color32[cw * 2 * ch * 2];
        for (int y = 0; y < ch * 2; y++) for (int x = 0; x < cw * 2; x++) zp[y * cw * 2 + x] = sp[(cy + y / 2) * src.width + cx + x / 2];
        z.SetPixels32(zp); z.Apply(); File.WriteAllBytes(path, z.EncodeToPNG()); Object.DestroyImmediate(z);
        Log("zoom crop origin=(" + cx + "," + cy + ") size=" + cw + "x" + ch + " -> " + Path.GetFileName(path));
    }
}
