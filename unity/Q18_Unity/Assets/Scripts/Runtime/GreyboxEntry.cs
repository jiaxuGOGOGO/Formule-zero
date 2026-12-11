using System.Collections.Generic;
using System.IO;
using UnityEngine;

namespace Q18.Runtime
{
    /// <summary>
    /// Batch-mode entry point for grey-box validation.
    /// Unity -executeMethod Q18.Runtime.GreyboxEntry.Run -quit -batchmode
    /// </summary>
    public static class GreyboxEntry
    {
        public static void Run()
        {
            Debug.Log("=== Q18 Grey-box Validation ===");

            // Clear consumed set once at process start
            HandoffReader.ResetConsumed();

            // §2: Coordinate validation (pure math, no instances)
            Debug.Log("--- §2: Coordinate Validation (pure math) ---");
            CoordValidation.RunTests();

            // §3.1: Grey-box car generation (twice, compare)
            Debug.Log("--- §3.1: Grey-box Car Generation ---");
            Debug.Log("铰链决定: 本阶段用 declared (-0.18, 0, 0.5) 建，已知偏 1–5 cm");

            var car1 = GreyboxCarBuilder.Build();
            var gen1Fields = new HashSet<string>(GreyboxCarBuilder.GeneratedFields);
            var readback1 = ReadbackPivots(car1);
            Object.DestroyImmediate(car1);

            var car2 = GreyboxCarBuilder.Build();
            var gen2Fields = new HashSet<string>(GreyboxCarBuilder.GeneratedFields);
            var readback2 = ReadbackPivots(car2);

            // Compare two generations
            bool genMatch = gen1Fields.SetEquals(gen2Fields) && readback1.Count == readback2.Count;
            if (genMatch)
            {
                for (int i = 0; i < readback1.Count; i++)
                {
                    if (readback1[i] != readback2[i]) { genMatch = false; break; }
                }
            }
            Debug.Log($"Two generations identical: {(genMatch ? "YES" : "NO")}");
            if (!genMatch) Debug.LogError("Grey-box generation is non-deterministic!");

            // §2 readback verification: computed vs readback from actual Transform
            Debug.Log("--- §2 ARC Pivot Readback Table (computed / readback / diff) ---");
            PrintReadbackTable(car2);
            Object.DestroyImmediate(car2);

            // §1: Handoff field scan — run AFTER everything so consumed set is complete
            Debug.Log("--- §1: Handoff Field Scan ---");
            HandoffFieldScan.Run();

            // §1 Two-column report — both columns count leaf fields only
            var fullReport = HandoffReader.GenerateReport();
            int parsedLeaves = fullReport.Consumed.Count; // leaf fields parsed by reader
            int generatedLeaves = gen2Fields.Count;       // leaf fields used to build geometry
            Debug.Log("--- §1 Two-Column Report (both leaf-level) ---");
            Debug.Log($"Column 1 — parsed leaves (导入器读过): {parsedLeaves}");
            Debug.Log($"Column 2 — generated leaves (用于生成): {generatedLeaves}");
            Debug.Log($"Three-class: consumed={parsedLeaves} no_consumer={fullReport.NoConsumer.Count} required_missing={fullReport.RequiredMissing.Count}");

            Debug.Log("=== Grey-box Validation Complete ===");
        }

        /// <summary>Run with generation BEFORE scan to test order independence.</summary>
        public static void RunReversed()
        {
            Debug.Log("=== Q18 Grey-box Validation (REVERSED ORDER) ===");
            HandoffReader.ResetConsumed();

            // §1 scan FIRST
            Debug.Log("--- §1: Handoff Field Scan (run first this time) ---");
            HandoffFieldScan.Run();

            // §2 coord
            Debug.Log("--- §2: Coordinate Validation ---");
            CoordValidation.RunTests();

            // §3.1 generation
            Debug.Log("--- §3.1: Grey-box Car Generation ---");
            var car = GreyboxCarBuilder.Build();
            var genFields = new HashSet<string>(GreyboxCarBuilder.GeneratedFields);
            PrintReadbackTable(car);
            Object.DestroyImmediate(car);

            // Report
            var fullReport = HandoffReader.GenerateReport();
            Debug.Log("--- §1 Two-Column Report (REVERSED, both leaf-level) ---");
            Debug.Log($"Column 1 — parsed leaves: {fullReport.Consumed.Count}");
            Debug.Log($"Column 2 — generated leaves: {genFields.Count}");
            Debug.Log($"Three-class: consumed={fullReport.Consumed.Count} no_consumer={fullReport.NoConsumer.Count} required_missing={fullReport.RequiredMissing.Count}");

            Debug.Log("=== Grey-box Validation (REVERSED) Complete ===");
        }

        /// <summary>
        /// Read Transform.localPosition from actual instantiated ARC pivots.
        /// Does NOT use CoordValidation.SrcToUnity — reads the Unity Transform directly.
        /// </summary>
        private static List<string> ReadbackPivots(GameObject car)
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

                // Find child by prefix match
                Transform child = null;
                for (int c = 0; c < car.transform.childCount; c++)
                {
                    if (car.transform.GetChild(c).name.StartsWith("ARC_" + partName))
                    {
                        child = car.transform.GetChild(c);
                        break;
                    }
                }

                if (child == null) { lines.Add($"{partName}: NOT_FOUND"); continue; }
                if (!part.ContainsKey("pivot") || part["pivot"] == null)
                {
                    lines.Add($"{partName}: pivot=null readback=({child.localPosition.x:F4},{child.localPosition.y:F4},{child.localPosition.z:F4})");
                    continue;
                }

                var pivotList = part["pivot"] as List<object>;
                if (pivotList == null || pivotList.Count < 3) continue;
                double px = (double)pivotList[0], py = (double)pivotList[1], pz = (double)pivotList[2];

                // Computed: use the transform function
                Vector3 computed = CoordValidation.SrcToUnity(px, py, pz);
                // Readback: read from the actual Transform (independent path)
                Vector3 readback = child.localPosition;
                Vector3 diff = readback - computed;

                lines.Add($"{partName}: computed=({computed.x:F4},{computed.y:F4},{computed.z:F4}) readback=({readback.x:F4},{readback.y:F4},{readback.z:F4}) diff=({diff.x:F6},{diff.y:F6},{diff.z:F6}) |diff|={diff.magnitude:F8}");
            }
            return lines;
        }

        private static void PrintReadbackTable(GameObject car)
        {
            var lines = ReadbackPivots(car);
            foreach (var line in lines) Debug.Log($"  {line}");
        }
    }
}
