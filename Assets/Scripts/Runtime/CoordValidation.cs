using System.Collections.Generic;
using System.IO;
using UnityEngine;

namespace Q18.Runtime
{
    /// <summary>
    /// §2 coordinate validation: pure math, no scene objects.
    /// Source (X fwd, Y left, Z up, right-hand) → Unity (X right, Y up, Z forward, left-hand).
    /// Ux = -Y, Uy = Z, Uz = X. Yaw th → eulerY = -th (degrees).
    /// </summary>
    public static class CoordValidation
    {
        public static Vector3 SrcToUnity(double x, double y, double z)
        {
            return new Vector3((float)(-y), (float)z, (float)x);
        }

        public static float YawToUnityEulerY(double th_rad)
        {
            return (float)(-th_rad * (180.0 / System.Math.PI));
        }

        /// <summary>
        /// Transform a source-space axis name to Unity axis.
        /// Source x (forward) → Unity z; Source y (left) → Unity -x; Source z (up) → Unity y.
        /// </summary>
        public static string AxisSrcToUnity(string srcAxis)
        {
            if (srcAxis == null) return null;
            switch (srcAxis.ToLower())
            {
                case "x": return "z";
                case "y": return "-x";
                case "z": return "y";
                default: return srcAxis;
            }
        }

        public static void RunTests()
        {
            int pass = 0, fail = 0;

            // Basis vector tests
            Check("Forward (1,0,0)→Unity +Z", SrcToUnity(1, 0, 0), new Vector3(0, 0, 1), ref pass, ref fail);
            Check("Left (0,1,0)→Unity -X", SrcToUnity(0, 1, 0), new Vector3(-1, 0, 0), ref pass, ref fail);
            Check("Up (0,0,1)→Unity +Y", SrcToUnity(0, 0, 1), new Vector3(0, 1, 0), ref pass, ref fail);

            // Yaw tests
            float y90 = YawToUnityEulerY(System.Math.PI / 2);
            CheckF("Yaw π/2→eulerY -90", y90, -90f, ref pass, ref fail);
            float y45 = YawToUnityEulerY(-System.Math.PI / 4);
            CheckF("Yaw -π/4→eulerY 45", y45, 45f, ref pass, ref fail);

            // ARC parts pivot transform
            RunArcPivotTests(ref pass, ref fail);

            Debug.Log($"CoordValidation: {pass} PASS, {fail} FAIL");
            if (fail > 0) Debug.LogError($"CoordValidation FAILED: {fail} test(s)");
        }

        private static void RunArcPivotTests(ref int pass, ref int fail)
        {
            string path = Path.Combine(Application.dataPath, "Handoff", "handoff.json");
            HandoffReader.Load(path);
            var parts = HandoffReader.RequireArray("parts");

            Vector3? fenderFLUnity = null, fenderFRUnity = null;

            for (int i = 0; i < parts.Count; i++)
            {
                var part = parts[i] as Dictionary<string, object>;
                if (part == null) continue;
                string name = part["name"] as string;
                if (!part.ContainsKey("pivot") || part["pivot"] == null)
                {
                    Debug.Log($"  {name}: pivot=null → SKIP");
                    continue;
                }
                var pivotList = part["pivot"] as List<object>;
                if (pivotList == null || pivotList.Count < 3) continue;

                double px = (double)pivotList[0];
                double py = (double)pivotList[1];
                double pz = (double)pivotList[2];
                Vector3 unity = SrcToUnity(px, py, pz);

                string srcAxis = part.ContainsKey("axis") ? part["axis"] as string : null;
                string unityAxis = AxisSrcToUnity(srcAxis);

                string quadrant = $"X{(unity.x > 0 ? "+" : unity.x < 0 ? "-" : "0")} Y{(unity.y > 0 ? "+" : unity.y < 0 ? "-" : "0")} Z{(unity.z > 0 ? "+" : unity.z < 0 ? "-" : "0")}";

                Debug.Log($"  {name}: src({px},{py},{pz}) → unity({unity.x},{unity.y},{unity.z}) {quadrant} axis {srcAxis}→{unityAxis}");

                if (name == "FENDER_FL") fenderFLUnity = unity;
                if (name == "FENDER_FR") fenderFRUnity = unity;
            }

            // Symmetry check
            if (fenderFLUnity.HasValue && fenderFRUnity.HasValue)
            {
                bool xOpp = (fenderFLUnity.Value.x < 0 && fenderFRUnity.Value.x > 0);
                bool yEq = Mathf.Approximately(fenderFLUnity.Value.y, fenderFRUnity.Value.y);
                bool zEq = Mathf.Approximately(fenderFLUnity.Value.z, fenderFRUnity.Value.z);
                if (xOpp && yEq && zEq)
                {
                    Debug.Log($"  FENDER FL/FR symmetry: PASS (FL.x={fenderFLUnity.Value.x}, FR.x={fenderFRUnity.Value.x})");
                    pass++;
                }
                else
                {
                    Debug.LogError($"  FENDER FL/FR symmetry: FAIL");
                    fail++;
                }
            }
        }

        private static void Check(string label, Vector3 actual, Vector3 expected, ref int pass, ref int fail)
        {
            bool ok = Vector3.Distance(actual, expected) < 0.0001f;
            if (ok) { Debug.Log($"  [PASS] {label}: {actual}"); pass++; }
            else { Debug.LogError($"  [FAIL] {label}: expected {expected}, got {actual}"); fail++; }
        }

        private static void CheckF(string label, float actual, float expected, ref int pass, ref int fail)
        {
            bool ok = Mathf.Abs(actual - expected) < 0.001f;
            if (ok) { Debug.Log($"  [PASS] {label}: {actual}"); pass++; }
            else { Debug.LogError($"  [FAIL] {label}: expected {expected}, got {actual}"); fail++; }
        }
    }
}
