using UnityEngine;
using UnityEditor;

namespace Q18.Editor
{
    /// <summary>
    /// §3.2 OBJ probe: load RW_FLAP_test.obj, print import settings,
    /// create pivot parent at (0, 0.556, -0.168), rotate child -90° around X
    /// (OBJ is Z-up, Unity is Y-up), measure bounding box, report.
    /// Usage: Unity -executeMethod Q18.Editor.RwFlapObjProbe.Run -quit -batchmode
    /// </summary>
    public static class RwFlapObjProbe
    {
        const string ObjPath = "Assets/Art/Test/RW_FLAP_test.obj";
        static readonly Vector3 PivotMeasured = new Vector3(0f, 0.556f, -0.168f);

        public static void Run()
        {
            Debug.Log("§3.2 OBJ Probe: start");

            // --- Import settings ---
            var importer = AssetImporter.GetAtPath(ObjPath) as ModelImporter;
            if (importer == null)
            {
                Debug.LogError("§3.2 FAIL: ModelImporter not found at " + ObjPath);
                return;
            }
            Debug.Log("§3.2 Import Settings:");
            Debug.Log("  path: " + ObjPath);
            Debug.Log("  globalScale (Scale Factor): " + importer.globalScale);
            Debug.Log("  useFileScale (Convert Units): " + importer.useFileScale);
            Debug.Log("  fileScale: " + importer.fileScale);
            Debug.Log("  importBlendShapes: " + importer.importBlendShapes);
            Debug.Log("  importVisibility: " + importer.importVisibility);
            Debug.Log("  importCameras: " + importer.importCameras);
            Debug.Log("  importLights: " + importer.importLights);
            Debug.Log("  generateSecondaryUV: " + importer.generateSecondaryUV);
            Debug.Log("  importNormals: " + importer.importNormals);
            Debug.Log("  importTangents: " + importer.importTangents);
            Debug.Log("  materialImportMode: " + importer.materialImportMode);
            Debug.Log("  meshCompression: " + importer.meshCompression);
            Debug.Log("  isReadable: " + importer.isReadable);

            // --- Load prefab (Unity auto-imports OBJ as prefab) ---
            var prefab = AssetDatabase.LoadAssetAtPath<GameObject>(ObjPath);
            if (prefab == null)
            {
                Debug.LogError("§3.2 FAIL: Cannot load OBJ as GameObject");
                return;
            }

            // --- Instantiate raw (before rotation) to measure native bounds ---
            var rawInst = Object.Instantiate(prefab);
            rawInst.name = "RW_FLAP_raw";
            var rawBounds = GetCompositeBounds(rawInst);
            Debug.Log("§3.2 Raw OBJ bounds (before rotation):");
            Debug.Log("  center: " + rawBounds.center);
            Debug.Log("  size: " + rawBounds.size);
            Debug.Log("  size.x=" + rawBounds.size.x.ToString("F6") +
                      " size.y=" + rawBounds.size.y.ToString("F6") +
                      " size.z=" + rawBounds.size.z.ToString("F6"));
            Object.DestroyImmediate(rawInst);

            // --- Create pivot parent ---
            var pivot = new GameObject("ARC_RW_FLAP_pivot");
            pivot.transform.position = PivotMeasured;

            // --- Instantiate OBJ as child ---
            var instance = Object.Instantiate(prefab);
            instance.name = "RW_FLAP_asset";
            instance.transform.SetParent(pivot.transform);

            // --- Rotate -90° around local X (Z-up → Y-up) ---
            instance.transform.localRotation = Quaternion.Euler(-90f, 0f, 0f);
            instance.transform.localPosition = Vector3.zero;
            instance.transform.localScale = Vector3.one;

            Debug.Log("§3.2 After rotation (-90° around X):");
            Debug.Log("  pivot position: " + pivot.transform.position);
            Debug.Log("  child localRotation: " + instance.transform.localRotation.eulerAngles);
            Debug.Log("  child localPosition: " + instance.transform.localPosition);

            // --- Measure post-rotation bounds ---
            var postBounds = GetCompositeBounds(pivot);
            Debug.Log("§3.2 Post-rotation bounds:");
            Debug.Log("  center: " + postBounds.center);
            Debug.Log("  size: " + postBounds.size);
            Debug.Log("  size.x=" + postBounds.size.x.ToString("F6") +
                      " size.y=" + postBounds.size.y.ToString("F6") +
                      " size.z=" + postBounds.size.z.ToString("F6"));

            // --- Check tolerances ---
            float dx = Mathf.Abs(postBounds.size.x - 0.72f);
            float dy = Mathf.Abs(postBounds.size.y - 0.014f);
            float dz = Mathf.Abs(postBounds.size.z - 0.20f);
            Debug.Log("§3.2 Tolerance check:");
            Debug.Log("  |X - 0.72| = " + dx.ToString("F6") + (dx <= 0.001f ? " PASS" : " FAIL"));
            Debug.Log("  |Y - 0.014| = " + dy.ToString("F6") + (dy <= 0.001f ? " PASS" : " FAIL"));
            Debug.Log("  |Z - 0.20| = " + dz.ToString("F6") + (dz <= 0.001f ? " PASS" : " FAIL"));

            Object.DestroyImmediate(pivot);
            Debug.Log("§3.2 OBJ Probe: done");
        }

        static Bounds GetCompositeBounds(GameObject root)
        {
            var renderers = root.GetComponentsInChildren<MeshRenderer>();
            if (renderers.Length == 0)
            {
                var filters = root.GetComponentsInChildren<MeshFilter>();
                if (filters.Length > 0 && filters[0].sharedMesh != null)
                {
                    return filters[0].sharedMesh.bounds;
                }
                return new Bounds(root.transform.position, Vector3.zero);
            }
            Bounds b = renderers[0].bounds;
            for (int i = 1; i < renderers.Length; i++)
                b.Encapsulate(renderers[i].bounds);
            return b;
        }
    }
}
