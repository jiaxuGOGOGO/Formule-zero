using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using UnityEditor;
using UnityEngine;

// T-035: read-only check of the imported v4 car OBJ assets + the formal 3/4 camera of the report.  Does not open, create or save any scene / prefab,
// does not touch ProjectSettings or Packages.  The camera is a temporary in-memory GameObject (HideAndDontSave), destroyed before returning.
// Run: Unity.exe -projectPath <repo>/unity/Q18_Unity -executeMethod T035ImportCheck.Run -quit -batchmode -logFile <log>
// Output: Assets/Art/Test/shots/T035_unity_import_check.txt
public static class T035ImportCheck
{
    const string Dir = "Assets/Art/Production/car/";
    const string Stem = "q18_car_v6";
    static readonly string[] Names = { "RW_FLAP", "FW_FLAP", "FENDER_FL", "FENDER_FR", "POD_LOUVER_L", "POD_LOUVER_R", "DIFF_FLAP", "SPINE", "DISC_FR", "TAIL_BAR", "BODY", "WHEEL_RL", "WHEEL_RR", "WHEEL_FL", "WHEEL_FR" };

    [System.Serializable] class CamJson { public float[] position; public float[] rotation; public float fov; }      // docs/style/camera.json (T-035: the committed, fitted camera)

    static void Box(GameObject go, out Vector3 mn, out Vector3 mx, out int tris, StringBuilder sb, bool listChildren)
    {
        mn = new Vector3(1e9f, 1e9f, 1e9f); mx = new Vector3(-1e9f, -1e9f, -1e9f); tris = 0;
        foreach (var mf in go.GetComponentsInChildren<MeshFilter>(true))
        {
            var mesh = mf.sharedMesh; if (mesh == null) continue;
            var m = mf.transform.localToWorldMatrix;
            Vector3 cmn = new Vector3(1e9f, 1e9f, 1e9f), cmx = new Vector3(-1e9f, -1e9f, -1e9f);
            foreach (var v in mesh.vertices) { var p = m.MultiplyPoint3x4(v); cmn = Vector3.Min(cmn, p); cmx = Vector3.Max(cmx, p); }
            mn = Vector3.Min(mn, cmn); mx = Vector3.Max(mx, cmx);
            int t = mesh.triangles.Length / 3; tris += t;
            if (listChildren)
            {
                var r = mf.GetComponent<MeshRenderer>(); var mats = new StringBuilder();
                if (r != null) foreach (var mt in r.sharedMaterials) mats.Append(mt == null ? "null" : mt.name).Append(',');
                sb.AppendLine(string.Format("  child {0,-14} localPos=({1:F4},{2:F4},{3:F4}) localEuler=({4:F2},{5:F2},{6:F2}) localScale=({7:F3},{8:F3},{9:F3}) tris={10} submeshes={11} mats=[{12}] bboxMin=({13:F4},{14:F4},{15:F4}) bboxMax=({16:F4},{17:F4},{18:F4})",
                    mf.name, mf.transform.localPosition.x, mf.transform.localPosition.y, mf.transform.localPosition.z,
                    mf.transform.localEulerAngles.x, mf.transform.localEulerAngles.y, mf.transform.localEulerAngles.z,
                    mf.transform.localScale.x, mf.transform.localScale.y, mf.transform.localScale.z, t, mesh.subMeshCount, mats.ToString().TrimEnd(','),
                    cmn.x, cmn.y, cmn.z, cmx.x, cmx.y, cmx.z));
            }
        }
    }

    public static void Run()
    {
        var sb = new StringBuilder();
        string root = Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
        string report = File.ReadAllText(Path.Combine(root, Dir + "geometry_report_v6.json"));
        sb.AppendLine("T-035 Unity import check, Unity " + Application.unityVersion);
        AssetDatabase.Refresh();

        var asm = AssetDatabase.LoadAssetAtPath<GameObject>(Dir + Stem + ".obj");
        if (asm == null) { sb.AppendLine("FAIL cannot load assembled OBJ"); Finish(sb, root); return; }
        Vector3 mn, mx; int tris;
        sb.AppendLine("assembled: " + Dir + Stem + ".obj  root=" + asm.name + " childMeshes=" + asm.GetComponentsInChildren<MeshFilter>(true).Length);
        Box(asm, out mn, out mx, out tris, sb, true);
        sb.AppendLine(string.Format("assembled UNITY bbox min=({0:F6},{1:F6},{2:F6}) max=({3:F6},{4:F6},{5:F6}) size(x,y,z)=({6:F6},{7:F6},{8:F6}) triangles={9}",
            mn.x, mn.y, mn.z, mx.x, mx.y, mx.z, mx.x - mn.x, mx.y - mn.y, mx.z - mn.z, tris));
        sb.AppendLine(string.Format("expected Unity width x = 0.750000 (diff {0:F6}); length z = 1.850000 (diff {1:F6}); height y = 0.300 +-0.005 -> {2:F6} (diff {3:F6}, {4}); triangles <= 24000 -> {5}",
            (mx.x - mn.x) - 0.75f, (mx.z - mn.z) - 1.850f, mx.y - mn.y, (mx.y - mn.y) - 0.300f, Mathf.Abs((mx.y - mn.y) - 0.300f) <= 0.005f + 1e-6f ? "PASS" : "FAIL", tris <= 24000 ? "PASS" : "FAIL"));
        sb.AppendLine(string.Format("front is +Z: zMax={0:F4} (front-wing leading edge 1.500), zMin={1:F4} (rear 0.350 behind rear axle); ground: yMin={2:F6}", mx.z, mn.z, mn.y));

        string topName = ""; float topY = -1e9f;
        foreach (var mf in asm.GetComponentsInChildren<MeshFilter>(true))
        {
            var m = mf.transform.localToWorldMatrix;
            foreach (var v in mf.sharedMesh.vertices) { float y = m.MultiplyPoint3x4(v).y; if (y > topY) { topY = y; topName = mf.name; } }
        }
        sb.AppendLine("highest vertex (Unity y): " + topName + " y=" + topY.ToString("F6") + (topName == "BODY" ? "  PASS (BODY / intake)" : "  FAIL"));
        foreach (var n in new[] { "WHEEL_RL", "WHEEL_RR", "WHEEL_FL", "WHEEL_FR" })
            foreach (var mf in asm.GetComponentsInChildren<MeshFilter>(true))
                if (mf.name == n)
                {
                    float top = -1e9f, wmn = 1e9f, wmx = -1e9f, bot = 1e9f;
                    foreach (var v in mf.sharedMesh.vertices) { var p = mf.transform.localToWorldMatrix.MultiplyPoint3x4(v); top = Mathf.Max(top, p.y); bot = Mathf.Min(bot, p.y); wmn = Mathf.Min(wmn, p.x); wmx = Mathf.Max(wmx, p.x); }
                    float want = (n == "WHEEL_FL" || n == "WHEEL_FR") ? 0.097f : 0.150f;
                    sb.AppendLine(string.Format("  {0}: wheel top y={1:F6} dia={2:F6} (0.228 -> {3}), centre height={4:F6} (0.114), tyre width x={5:F6} ({6:F3} -> {7})", n, top, top - bot,
                        Mathf.Abs(top - 0.228f) <= 1e-5f && Mathf.Abs((top - bot) - 0.228f) <= 1e-5f ? "PASS" : "FAIL", 0.5f * (top + bot), wmx - wmn, want, Mathf.Abs((wmx - wmn) - want) <= 1e-5f ? "PASS" : "FAIL"));
                }

        sb.AppendLine("per-part files (origin = pivot):");
        int bad = 0;
        foreach (var n in Names)
        {
            var go = AssetDatabase.LoadAssetAtPath<GameObject>(Dir + Stem + "_" + n + ".obj");
            if (go == null) { sb.AppendLine("  FAIL load " + n); bad++; continue; }
            Vector3 pmn, pmx; int pt; Box(go, out pmn, out pmx, out pt, sb, false);
            var rx = new Regex("\"" + n + "\": \\{[\\s\\S]*?\"pivot_unity\": \\[\\s*([-0-9.e]+),\\s*([-0-9.e]+),\\s*([-0-9.e]+)\\s*\\]");
            var mt = rx.Match(report, report.IndexOf("\"parts\": {"));      // anchored AFTER the top-level \"parts\" key: geometry_info.wheels.WHEEL_xx comes earlier in the report and has no pivot_unity, so an unanchored lazy match ran on into the next part
            if (!mt.Success) { sb.AppendLine("  FAIL no pivot_unity for " + n); bad++; continue; }
            var ci = System.Globalization.CultureInfo.InvariantCulture;
            var pv = new Vector3(float.Parse(mt.Groups[1].Value, ci), float.Parse(mt.Groups[2].Value, ci), float.Parse(mt.Groups[3].Value, ci));
            Vector3 amn = Vector3.zero, amx = Vector3.zero; bool found = false;
            foreach (var mf in asm.GetComponentsInChildren<MeshFilter>(true))
                if (mf.name == n)
                {
                    amn = new Vector3(1e9f, 1e9f, 1e9f); amx = new Vector3(-1e9f, -1e9f, -1e9f);
                    foreach (var v in mf.sharedMesh.vertices) { var p = mf.transform.localToWorldMatrix.MultiplyPoint3x4(v); amn = Vector3.Min(amn, p); amx = Vector3.Max(amx, p); }
                    found = true;
                }
            float d = found ? Mathf.Max((pmn + pv - amn).magnitude, (pmx + pv - amx).magnitude) : -1f;
            bool ok = found && d < 2e-5f; if (!ok) bad++;
            sb.AppendLine(string.Format("  {0} {1,-13} partBboxMin=({2:F4},{3:F4},{4:F4}) partBboxMax=({5:F4},{6:F4},{7:F4}) pivot_unity=({8:F4},{9:F4},{10:F4}) tris={11} maxDiffVsAssembled={12:E2}",
                ok ? "PASS" : "FAIL", n, pmn.x, pmn.y, pmn.z, pmx.x, pmx.y, pmx.z, pv.x, pv.y, pv.z, pt, d));
        }
        sb.AppendLine("per-part failures: " + bad);

        var seen = new System.Collections.Generic.SortedSet<string>();
        foreach (var r in asm.GetComponentsInChildren<MeshRenderer>(true)) foreach (var m in r.sharedMaterials) seen.Add(m == null ? "null" : m.name);
        sb.AppendLine("assembled material names seen by Unity: " + string.Join(", ", seen));
        var sm = AssetDatabase.LoadAssetAtPath<GameObject>(Dir + Stem + "_smoothnormals.obj");
        if (sm != null) { Vector3 a, b; int t2; Box(sm, out a, out b, out t2, sb, false); sb.AppendLine(string.Format("smoothnormals twin: tris={0} size=({1:F6},{2:F6},{3:F6})", t2, b.x - a.x, b.y - a.y, b.z - a.z)); }

        // formal 3/4 camera of the report: temporary camera, project every vertex of the assembled model, report the four margins
        var c34 = JsonUtility.FromJson<CamJson>(File.ReadAllText(Path.Combine(root, "../../docs/style/camera.json")));
        var camGo = new GameObject("T035_tmp_cam") { hideFlags = HideFlags.HideAndDontSave };
        var cam = camGo.AddComponent<Camera>();
        camGo.transform.position = new Vector3(c34.position[0], c34.position[1], c34.position[2]);
        camGo.transform.rotation = Quaternion.Euler(c34.rotation[0], c34.rotation[1], c34.rotation[2]);
        cam.fieldOfView = c34.fov; cam.aspect = 16f / 9f; cam.nearClipPlane = 0.1f; cam.farClipPlane = 100f;
        var e = camGo.transform.eulerAngles; var f = camGo.transform.forward;
        sb.AppendLine(string.Format("formal 3/4 camera -> Unity: position=({0:F4},{1:F4},{2:F4}) euler=({3:F3},{4:F3},{5:F3}) fov={6:F3} forward=({7:F4},{8:F4},{9:F4}); camera z {10:F2} > nose z 1.352 -> {11}",
            camGo.transform.position.x, camGo.transform.position.y, camGo.transform.position.z, e.x, e.y, e.z, cam.fieldOfView, f.x, f.y, f.z, camGo.transform.position.z, camGo.transform.position.z > 1.352f ? "front side PASS" : "FAIL"));
        float vx0 = 1e9f, vx1 = -1e9f, vy0 = 1e9f, vy1 = -1e9f; bool behind = false;
        foreach (var mf in asm.GetComponentsInChildren<MeshFilter>(true))
        {
            var m = mf.transform.localToWorldMatrix;
            foreach (var v in mf.sharedMesh.vertices)
            {
                var vp = cam.WorldToViewportPoint(m.MultiplyPoint3x4(v));
                if (vp.z <= 0) behind = true;
                vx0 = Mathf.Min(vx0, vp.x); vx1 = Mathf.Max(vx1, vp.x); vy0 = Mathf.Min(vy0, vp.y); vy1 = Mathf.Max(vy1, vp.y);
            }
        }
        float ml = vx0, mr = 1f - vx1, mb = vy0, mt2 = 1f - vy1;
        sb.AppendLine(string.Format("  margins as a fraction of the frame: left {0:F4} right {1:F4} bottom {2:F4} top {3:F4}; every margin >= 0.08 -> {4}; vertex behind the camera: {5}",
            ml, mr, mb, mt2, (ml >= 0.08f && mr >= 0.08f && mb >= 0.08f && mt2 >= 0.08f) ? "PASS" : "FAIL", behind));
        Object.DestroyImmediate(camGo);
        Finish(sb, root);
    }

    static void Finish(StringBuilder sb, string root)
    {
        File.WriteAllText(Path.Combine(root, "Assets/Art/Test/shots/T035_unity_import_check.txt"), sb.ToString().Replace("\r\n", "\n"));
        Debug.Log(sb.ToString());
    }
}
