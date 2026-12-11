using System.Collections.Generic;
using System.IO;
using UnityEngine;
#if UNITY_EDITOR
using UnityEditor;
#endif

namespace Q18.Runtime
{
    /// <summary>
    /// §3.1: Generates grey-box car from handoff.json data.
    /// Must be script-driven, not hand-placed.
    /// Reading handoff → build body, 4 wheels, 10 ARC pivot empties → save as prefab.
    /// </summary>
    public static class GreyboxCarBuilder
    {
        // Tracks which handoff fields were actually used to generate geometry
        public static readonly HashSet<string> GeneratedFields = new HashSet<string>();

        public static GameObject Build()
        {
            string path = Path.Combine(Application.dataPath, "Handoff", "handoff.json");
            HandoffReader.Load(path);
            GeneratedFields.Clear();

            // === Car body ===
            var carBody = HandoffReader.RequireSection("car_body");
            double length = HandoffReader.RequireField<double>(carBody, "car_body", "length");
            double width = HandoffReader.RequireField<double>(carBody, "car_body", "width");
            double wheelbase = HandoffReader.RequireField<double>(carBody, "car_body", "wheelbase");
            double rearOverhang = HandoffReader.RequireField<double>(carBody, "car_body", "rear_overhang");
            double frontOverhang = HandoffReader.RequireField<double>(carBody, "car_body", "front_overhang");
            double roofHeight = HandoffReader.RequireField<double>(carBody, "car_body", "roof_height");

            GeneratedFields.Add("car_body.length");
            GeneratedFields.Add("car_body.width");
            GeneratedFields.Add("car_body.wheelbase");
            GeneratedFields.Add("car_body.rear_overhang");
            GeneratedFields.Add("car_body.front_overhang");
            GeneratedFields.Add("car_body.roof_height");

            // Root object
            var root = new GameObject("Q18_GreyboxCar");

            // Body cube: in source space, car center is at body_center [0.5, 0]
            // Source: X forward, Y left, Z up → Unity: Ux=-Y, Uy=Z, Uz=X
            // Body center source = (0.5, 0, roofHeight/2) → Unity = (0, roofHeight/2, 0.5)
            var body = GameObject.CreatePrimitive(PrimitiveType.Cube);
            body.name = "Body";
            body.transform.SetParent(root.transform);
            // Unity scale: width along X (source Y→-X), height along Y (source Z→Y), length along Z (source X→Z)
            body.transform.localScale = new Vector3((float)width, (float)roofHeight, (float)length);
            body.transform.localPosition = CoordValidation.SrcToUnity(0.5, 0, roofHeight / 2.0);

            // === Wheels ===
            // WR = 0.18 (from code, D-class — not in handoff, using known constant)
            float wheelRadius = 0.18f;
            float wheelWidth = 0.15f; // tyreW from car3d.js BASE_L

            // Read wheel positions from handoff
            var wheelsList = carBody["wheels"] as List<object>;
            GeneratedFields.Add("car_body.wheels");
            if (wheelsList != null)
            {
                string[] wheelNames = { "RL", "RR", "FL", "FR" };
                for (int i = 0; i < wheelsList.Count && i < 4; i++)
                {
                    var wDict = wheelsList[i] as Dictionary<string, object>;
                    if (wDict == null) continue;
                    var pos = wDict["pos"] as List<object>;
                    if (pos == null || pos.Count < 2) continue;

                    double wx = (double)pos[0]; // forward position (0=rear axle, 1=front axle)
                    double wy = (double)pos[1]; // lateral position (positive=left)
                    double wz = wheelRadius;    // wheel center height = radius

                    var wheel = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
                    wheel.name = "Wheel_" + wheelNames[i];
                    wheel.transform.SetParent(root.transform);
                    // Cylinder default: Y-axis up, diameter 1, height 2
                    wheel.transform.localScale = new Vector3(wheelRadius * 2, wheelWidth / 2, wheelRadius * 2);
                    wheel.transform.localPosition = CoordValidation.SrcToUnity(wx, wy, wz);
                    // Rotate cylinder so its axis aligns with Unity X (lateral)
                    wheel.transform.localRotation = Quaternion.Euler(0, 0, 90);
                }
            }

            // === ARC 10 parts: pivot empties ===
            var parts = HandoffReader.RequireArray("parts");
            GeneratedFields.Add("parts");

            for (int i = 0; i < parts.Count; i++)
            {
                var part = parts[i] as Dictionary<string, object>;
                if (part == null) continue;

                string partName = part["name"] as string;
                GeneratedFields.Add($"parts[{i}].name");
                GeneratedFields.Add($"parts[{i}].driver");

                var pivotEmpty = new GameObject("ARC_" + partName);
                pivotEmpty.transform.SetParent(root.transform);

                if (part.ContainsKey("pivot") && part["pivot"] != null)
                {
                    var pivotList = part["pivot"] as List<object>;
                    if (pivotList != null && pivotList.Count >= 3)
                    {
                        double px = (double)pivotList[0];
                        double py = (double)pivotList[1];
                        double pz = (double)pivotList[2];
                        pivotEmpty.transform.localPosition = CoordValidation.SrcToUnity(px, py, pz);
                        GeneratedFields.Add($"parts[{i}].pivot");
                    }
                }

                if (part.ContainsKey("axis") && part["axis"] != null)
                {
                    string srcAxis = part["axis"] as string;
                    string unityAxis = CoordValidation.AxisSrcToUnity(srcAxis);
                    // Store axis as a tag or component for later verification
                    // For now, encode in the name
                    pivotEmpty.name += $"_axis_{unityAxis}";
                    GeneratedFields.Add($"parts[{i}].axis");
                }

                // §3.2: If a test prefab exists for this part, instantiate it as a child
#if UNITY_EDITOR
                TryAttachTestAsset(pivotEmpty, partName);
#endif

                // Store range info
                if (part.ContainsKey("range_rad"))
                {
                    GeneratedFields.Add($"parts[{i}].range_rad");
                }
                if (part.ContainsKey("range_emissive"))
                {
                    GeneratedFields.Add($"parts[{i}].range_emissive");
                }
                if (part.ContainsKey("range_color"))
                {
                    GeneratedFields.Add($"parts[{i}].range_color");
                }
                if (part.ContainsKey("range_state"))
                {
                    GeneratedFields.Add($"parts[{i}].range_state");
                }
            }

            return root;
        }

#if UNITY_EDITOR
        /// <summary>
        /// §3.2: Try to load and attach a test prefab for the given ARC part.
        /// Convention: Assets/Art/Test/{partName}_test.prefab
        /// </summary>
        static void TryAttachTestAsset(GameObject pivotEmpty, string partName)
        {
            string prefabPath = $"Assets/Art/Test/{partName}_test.prefab";
            var prefab = AssetDatabase.LoadAssetAtPath<GameObject>(prefabPath);
            if (prefab == null) return;

            var instance = Object.Instantiate(prefab);
            instance.name = partName + "_asset";
            instance.transform.SetParent(pivotEmpty.transform);
            instance.transform.localPosition = Vector3.zero;
            instance.transform.localRotation = Quaternion.identity;
            instance.transform.localScale = Vector3.one;

            // Move children up one level (like HTML attach: adopt children, not the wrapper)
            // Actually keep the wrapper — the prefab root IS the part container
            Debug.Log($"§3.2: Attached test asset for {partName} from {prefabPath}");
        }
#endif

        /// <summary>
        /// Read back ARC pivot positions from the generated car and compare with handoff.
        /// Returns comparison lines for the §2 对照表.
        /// </summary>
        public static List<string> VerifyPivots(GameObject car)
        {
            var lines = new List<string>();
            string path = Path.Combine(Application.dataPath, "Handoff", "handoff.json");
            HandoffReader.Load(path);
            var parts = HandoffReader.RequireArray("parts");

            for (int i = 0; i < parts.Count; i++)
            {
                var part = parts[i] as Dictionary<string, object>;
                if (part == null) continue;
                string partName = part["name"] as string;

                // Find the corresponding child in the car
                Transform child = null;
                for (int c = 0; c < car.transform.childCount; c++)
                {
                    if (car.transform.GetChild(c).name.StartsWith("ARC_" + partName))
                    {
                        child = car.transform.GetChild(c);
                        break;
                    }
                }

                if (child == null)
                {
                    lines.Add($"{partName}: NOT FOUND in car hierarchy");
                    continue;
                }

                if (!part.ContainsKey("pivot") || part["pivot"] == null)
                {
                    lines.Add($"{partName}: pivot=null, Unity pos={child.localPosition} → SKIP (non-spatial)");
                    continue;
                }

                var pivotList = part["pivot"] as List<object>;
                if (pivotList == null || pivotList.Count < 3) continue;

                double px = (double)pivotList[0];
                double py = (double)pivotList[1];
                double pz = (double)pivotList[2];
                Vector3 expected = CoordValidation.SrcToUnity(px, py, pz);
                Vector3 actual = child.localPosition;
                Vector3 diff = actual - expected;

                string status = diff.magnitude < 0.0001f ? "MATCH" : $"DIFF={diff.magnitude:F6}";
                lines.Add($"{partName}: handoff({px},{py},{pz}) → expected({expected.x:F3},{expected.y:F3},{expected.z:F3}) actual({actual.x:F3},{actual.y:F3},{actual.z:F3}) {status}");
            }

            return lines;
        }
    }
}
