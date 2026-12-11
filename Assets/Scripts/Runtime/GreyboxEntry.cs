using System.Collections.Generic;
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

            // §2: Coordinate validation (pure math)
            Debug.Log("--- §2: Coordinate Validation ---");
            CoordValidation.RunTests();

            // §3.1: Grey-box car generation (twice, compare)
            Debug.Log("--- §3.1: Grey-box Car Generation ---");
            Debug.Log("铰链决定: 本阶段用 declared (-0.18, 0, 0.5) 建，已知偏 1–5 cm");
            var car1 = GreyboxCarBuilder.Build();
            var gen1Fields = new HashSet<string>(GreyboxCarBuilder.GeneratedFields);
            var pivots1 = GreyboxCarBuilder.VerifyPivots(car1);

            // Second generation
            Object.DestroyImmediate(car1);
            var car2 = GreyboxCarBuilder.Build();
            var gen2Fields = new HashSet<string>(GreyboxCarBuilder.GeneratedFields);
            var pivots2 = GreyboxCarBuilder.VerifyPivots(car2);

            // Compare two generations
            bool genMatch = gen1Fields.SetEquals(gen2Fields) && pivots1.Count == pivots2.Count;
            if (genMatch)
            {
                for (int i = 0; i < pivots1.Count; i++)
                {
                    if (pivots1[i] != pivots2[i]) { genMatch = false; break; }
                }
            }
            Debug.Log($"Two generations identical: {(genMatch ? "YES" : "NO")}");
            if (!genMatch)
            {
                Debug.LogError("Grey-box generation is non-deterministic!");
            }

            // §1: Handoff field scan — run AFTER generation so consumed set includes both parse and build
            Debug.Log("--- §1: Handoff Field Scan ---");
            HandoffFieldScan.Run();

            // §1 two-column report: parsed = all consumed by reader; generated = subset used to build geometry
            var fullReport = HandoffReader.GenerateReport();
            int parsedCount = fullReport.Consumed.Count;
            int generatedCount = gen2Fields.Count;
            Debug.Log("--- §1 Two-Column Report ---");
            Debug.Log($"Column 1 — fields parsed (导入器读过): {parsedCount}");
            Debug.Log($"Column 2 — fields used for generation (真的拿去建了东西): {generatedCount}");
            Debug.Log("Generation fields:");
            foreach (var f in gen2Fields)
                Debug.Log($"  [generated] {f}");

            // §2 ARC pivot verification table
            Debug.Log("--- §2 ARC Pivot Verification Table ---");
            foreach (var line in pivots2)
                Debug.Log($"  {line}");

            // Cleanup
            Object.DestroyImmediate(car2);

            Debug.Log("=== Grey-box Validation Complete ===");
        }
    }
}
