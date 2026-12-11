using UnityEngine;
using UnityEditor;

namespace Q18.Editor
{
    /// <summary>
    /// §3.2: Creates a test Cube prefab for RW_FLAP asset replacement probe.
    /// Cube size: 0.72 (wingspan) x 0.014 (thickness) x 0.20 (chord) in car-local;
    /// mapped to Unity: X=0.20(chord), Y=0.014(thickness), Z=0.72(wingspan)
    /// — wait, car-local x=forward→Unity Z, y=left→Unity -X, z=up→Unity Y.
    /// So the flap in car-local is: width along y (wingspan 0.72), chord along -x (0.12 actual, but
    /// we use the full wingChord=0.20 from BASE_L), thickness along z (0.014).
    /// Unity mapping: wingspan → Unity X (from -y), chord → Unity Z (from x, but flap chord is -x, so -Z),
    ///   thickness → Unity Y (from z).
    /// For a simple box test asset we just match the overall bounding box.
    /// Unity scale: X=0.72, Y=0.014, Z=0.20 (keeping it simple, axis-aligned at identity rotation).
    ///
    /// Pivot at Unity (0.000, 0.556, -0.168) = pivot_measured.
    /// The Cube's own center will be offset so that the parent empty sits at the pivot.
    ///
    /// Usage: Unity -executeMethod Q18.Editor.RwFlapTestAsset.Create -quit -batchmode
    /// </summary>
    public static class RwFlapTestAsset
    {
        // pivot_measured in Unity coords
        static readonly Vector3 PivotMeasured = new Vector3(0f, 0.556f, -0.168f);
        // Cube dimensions (Unity axes): X=wingspan, Y=thickness, Z=chord
        static readonly Vector3 Size = new Vector3(0.72f, 0.014f, 0.20f);

        const string PrefabPath = "Assets/Art/Test/RW_FLAP_test.prefab";

        public static void Create()
        {
            Debug.Log("§3.2: Creating RW_FLAP test prefab...");

            // Parent empty at pivot (this will be the prefab root, placed by builder at pivot position)
            var root = new GameObject("RW_FLAP");

            // Child cube: offset so that pivot_measured is at the parent origin
            // The flap geometry center is at the middle of the chord, centered laterally.
            // In HTML: flap mesh local origin is at the hinge (leading edge), chord extends toward -x.
            // So the cube center should be at half-chord behind the pivot in car-local -x direction,
            // which maps to Unity -Z: offset = (0, 0, -chord/2) = (0, 0, -0.10)
            // But since we're making a simple test box, place it centered under the parent.
            var cube = GameObject.CreatePrimitive(PrimitiveType.Cube);
            cube.name = "RW_FLAP_mesh";
            cube.transform.SetParent(root.transform);
            cube.transform.localScale = Size;
            // Offset: cube center is half-chord behind pivot in Unity -Z, centered in X and Y
            cube.transform.localPosition = new Vector3(0f, 0f, -Size.z / 2f);

            // Remove collider (not needed)
            var col = cube.GetComponent<Collider>();
            if (col != null) Object.DestroyImmediate(col);

            // Save as prefab
            PrefabUtility.SaveAsPrefabAsset(root, PrefabPath);
            Object.DestroyImmediate(root);

            Debug.Log($"§3.2: Prefab saved to {PrefabPath}");
            Debug.Log($"§3.2: Size = ({Size.x}, {Size.y}, {Size.z})");
            Debug.Log($"§3.2: Pivot (parent origin) at Unity (0, 0.556, -0.168)");

            // Verify by loading back
            var loaded = AssetDatabase.LoadAssetAtPath<GameObject>(PrefabPath);
            if (loaded != null)
            {
                Debug.Log($"§3.2: Prefab verified — root name: {loaded.name}, children: {loaded.transform.childCount}");
                var mesh = loaded.transform.GetChild(0);
                Debug.Log($"§3.2: Child: {mesh.name}, localPos: {mesh.localPosition}, localScale: {mesh.localScale}");
            }
            else
            {
                Debug.LogError("§3.2: FAIL — prefab not found after save");
            }
        }
    }
}
