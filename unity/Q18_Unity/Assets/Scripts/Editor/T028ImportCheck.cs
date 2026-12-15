using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using UnityEditor;
using UnityEngine;

// T-028: read-only check of the imported car OBJ assets. Does not open, create or save any scene / prefab, does not touch ProjectSettings or Packages.
// Run: Unity.exe -projectPath <repo>/unity/Q18_Unity -executeMethod T028ImportCheck.Run -quit -batchmode -logFile <log>
// Output: Assets/Art/Test/shots/T028_unity_import_check.txt
public static class T028ImportCheck
{
    const string Dir = "Assets/Art/Production/car/";
    const string Stem = "q18_car_v1";
    static readonly string[] Names = { "RW_FLAP", "FW_FLAP", "FENDER_FL", "FENDER_FR", "POD_LOUVER_L", "POD_LOUVER_R", "DIFF_FLAP", "SPINE", "DISC_FR", "TAIL_BAR", "BODY", "WHEEL_RL", "WHEEL_RR", "WHEEL_FL", "WHEEL_FR" };

    static void Box(GameObject go, out Vector3 mn, out Vector3 mx, out int tris, StringBuilder sb, bool listChildren)
    {
        mn = new Vector3(1e9f, 1e9f, 1e9f); mx = new Vector3(-1e9f, -1e9f, -1e9f); tris = 0;
        foreach (var mf in go.GetComponentsInChildren<MeshFilter>(true))
        {
            var mesh = mf.sharedMesh; if (mesh == null) continue;
            var m = mf.transform.localToWorldMatrix;
            Vector3 cmn = new Vector3(1e9f, 1e9f, 1e9f), cmx = new Vector3(-1e9f, -1e9f, -1e9f);
            foreach (var v in mesh.vertices)
            {
                var p = m.MultiplyPoint3x4(v);
                cmn = Vector3.Min(cmn, p); cmx = Vector3.Max(cmx, p);
            }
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
        string report = File.ReadAllText(Path.Combine(root, Dir + "geometry_report.json"));
        sb.AppendLine("T-028 Unity import check, Unity " + Application.unityVersion);
        AssetDatabase.Refresh();

        // 1) assembled OBJ
        var asm = AssetDatabase.LoadAssetAtPath<GameObject>(Dir + Stem + ".obj");
        if (asm == null) { sb.AppendLine("FAIL cannot load assembled OBJ"); Finish(sb, root); return; }
        Vector3 mn, mx; int tris;
        sb.AppendLine("assembled: " + Dir + Stem + ".obj  root=" + asm.name + " childMeshes=" + asm.GetComponentsInChildren<MeshFilter>(true).Length);
        Box(asm, out mn, out mx, out tris, sb, true);
        sb.AppendLine(string.Format("assembled UNITY bbox min=({0:F6},{1:F6},{2:F6}) max=({3:F6},{4:F6},{5:F6}) size(x,y,z)=({6:F6},{7:F6},{8:F6}) triangles={9}",
            mn.x, mn.y, mn.z, mx.x, mx.y, mx.z, mx.x - mn.x, mx.y - mn.y, mx.z - mn.z, tris));
        sb.AppendLine(string.Format("expected Unity size (width x, height y, length z) = (0.750000, 0.360000, 1.627000); expected z range = [-0.275, 1.352] (front = +Z); diff = ({0:F6},{1:F6},{2:F6})",
            (mx.x - mn.x) - 0.75f, (mx.y - mn.y) - 0.36f, (mx.z - mn.z) - 1.627f));
        sb.AppendLine(string.Format("front is +Z: zMax={0:F4} (nose tip 1.352), zMin={1:F4} (rear 0.275 behind rear axle); ground: yMin={2:F6}", mx.z, mn.z, mn.y));

        // 2) per-part OBJ: mesh origin at the pivot -> local bbox + pivot_unity must equal the assembled child bbox
        sb.AppendLine("per-part files (origin = pivot):");
        int bad = 0;
        foreach (var n in Names)
        {
            var go = AssetDatabase.LoadAssetAtPath<GameObject>(Dir + Stem + "_" + n + ".obj");
            if (go == null) { sb.AppendLine("  FAIL load " + n); bad++; continue; }
            Vector3 pmn, pmx; int pt; Box(go, out pmn, out pmx, out pt, sb, false);
            var rx = new Regex("\"" + n + "\": \\{[\\s\\S]*?\"pivot_unity\": \\[\\s*([-0-9.e]+),\\s*([-0-9.e]+),\\s*([-0-9.e]+)\\s*\\]");
            var mt = rx.Match(report);
            if (!mt.Success) { sb.AppendLine("  FAIL no pivot_unity for " + n); bad++; continue; }
            var pv = new Vector3(float.Parse(mt.Groups[1].Value, System.Globalization.CultureInfo.InvariantCulture), float.Parse(mt.Groups[2].Value, System.Globalization.CultureInfo.InvariantCulture), float.Parse(mt.Groups[3].Value, System.Globalization.CultureInfo.InvariantCulture));
            // matching child of the assembled import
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

        // 3) materials imported on the assembled model
        var seen = new System.Collections.Generic.SortedSet<string>();
        foreach (var r in asm.GetComponentsInChildren<MeshRenderer>(true)) foreach (var m in r.sharedMaterials) seen.Add(m == null ? "null" : m.name);
        sb.AppendLine("assembled material names seen by Unity: " + string.Join(", ", seen));
        var sm = AssetDatabase.LoadAssetAtPath<GameObject>(Dir + Stem + "_smoothnormals.obj");
        if (sm != null) { Vector3 a, b; int t2; Box(sm, out a, out b, out t2, sb, false); sb.AppendLine(string.Format("smoothnormals twin: tris={0} size=({1:F6},{2:F6},{3:F6})", t2, b.x - a.x, b.y - a.y, b.z - a.z)); }
        Finish(sb, root);
    }

    static void Finish(StringBuilder sb, string root)
    {
        File.WriteAllText(Path.Combine(root, "Assets/Art/Test/shots/T028_unity_import_check.txt"), sb.ToString().Replace("\r\n", "\n"));
        Debug.Log(sb.ToString());
    }
}
