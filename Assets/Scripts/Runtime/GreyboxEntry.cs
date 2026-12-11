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

            // §1: Handoff field scan
            Debug.Log("--- §1: Handoff Field Scan ---");
            HandoffFieldScan.Run();

            // §2: Coordinate validation
            Debug.Log("--- §2: Coordinate Validation ---");
            CoordValidation.RunTests();

            Debug.Log("=== Grey-box Validation Complete ===");
        }
    }
}
