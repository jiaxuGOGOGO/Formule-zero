using UnityEngine;
using UnityEditor;
using System.Collections.Generic;

namespace Q18.Editor
{
    /// <summary>
    /// T-003 Step B: Import style_proof_v1 OBJ assets and measure everything.
    /// Usage: Unity -executeMethod Q18.Editor.StyleProofProbe.Run -quit -batchmode
    /// </summary>
    public static class StyleProofProbe
    {
        const string CarPath = "Assets/Art/StyleProof/v1_car_body.obj";
        const string TrackPath = "Assets/Art/StyleProof/v1_track_module.obj";

        public static void Run()
        {
            Debug.Log("T-003: StyleProofProbe start");

            // === 6. Import settings ===
            PrintImportSettings(CarPath, "car");
            PrintImportSettings(TrackPath, "track");

            // === Load prefabs ===
            var carPrefab = AssetDatabase.LoadAssetAtPath<GameObject>(CarPath);
            var trackPrefab = AssetDatabase.LoadAssetAtPath<GameObject>(TrackPath);

            if (carPrefab == null) { Debug.LogError("T-003: car prefab null at " + CarPath); return; }
            if (trackPrefab == null) { Debug.LogError("T-003: track prefab null at " + TrackPath); return; }

            // === Instantiate ===
            var car = Object.Instantiate(carPrefab);
            car.name = "v1_car_body";
            var track = Object.Instantiate(trackPrefab);
            track.name = "v1_track_module";

            // === 8. Bounding box ===
            Bounds carBounds = GetCompositeBounds(car);
            Bounds trackBounds = GetCompositeBounds(track);

            Debug.Log("T-003 [8] Car bounds:");
            Debug.Log("  center: " + carBounds.center);
            Debug.Log("  size: " + carBounds.size);
            Debug.Log("  X(width)=" + carBounds.size.x.ToString("F6") + " expected=0.750 diff=" + Mathf.Abs(carBounds.size.x - 0.75f).ToString("F6"));
            Debug.Log("  Y(height)=" + carBounds.size.y.ToString("F6") + " expected=0.350 diff=" + Mathf.Abs(carBounds.size.y - 0.35f).ToString("F6"));
            Debug.Log("  Z(length)=" + carBounds.size.z.ToString("F6") + " expected=1.500 diff=" + Mathf.Abs(carBounds.size.z - 1.5f).ToString("F6"));

            Debug.Log("T-003 [8] Track bounds:");
            Debug.Log("  center: " + trackBounds.center);
            Debug.Log("  size: " + trackBounds.size);
            Debug.Log("  X=" + trackBounds.size.x.ToString("F6") + " expected=12.0 diff=" + Mathf.Abs(trackBounds.size.x - 12f).ToString("F6"));
            Debug.Log("  Y=" + trackBounds.size.y.ToString("F6") + " expected=6.4 diff=" + Mathf.Abs(trackBounds.size.y - 6.4f).ToString("F6"));
            Debug.Log("  Z=" + trackBounds.size.z.ToString("F6") + " expected=12.0 diff=" + Mathf.Abs(trackBounds.size.z - 12f).ToString("F6"));

            // === 7. Unit check: car length should be 1.500 ===
            Debug.Log("T-003 [7] Car length (Z)=" + carBounds.size.z.ToString("F6") + " expected=1.500 " +
                      (Mathf.Abs(carBounds.size.z - 1.5f) <= 0.001f ? "PASS" : "FAIL"));

            // === 9. Orientation: car front should face +Z ===
            // Find Front_Scarlet material submesh and check if its triangles are in the +Z region
            CheckOrientation(car);

            // === 10. Material slots ===
            CheckMaterialSlots(car, "car", new[] { "Body_MossGreen", "Front_Scarlet", "Tyre_Black", "Rim_Steel" });
            CheckMaterialSlots(track, "track", new[] { "Trk_Asphalt", "Trk_Concrete", "Trk_Scarlet", "Trk_Steel", "Trk_Moss" });

            // === 11. Wheel measurements ===
            MeasureWheels(car);

            // === Cleanup ===
            Object.DestroyImmediate(car);
            Object.DestroyImmediate(track);

            Debug.Log("T-003: StyleProofProbe done");
        }

        static void PrintImportSettings(string path, string label)
        {
            var importer = AssetImporter.GetAtPath(path) as ModelImporter;
            if (importer == null) { Debug.LogError("T-003 [6] " + label + ": ModelImporter null"); return; }
            Debug.Log("T-003 [6] " + label + " import settings (" + path + "):");
            Debug.Log("  globalScale (Scale Factor): " + importer.globalScale);
            Debug.Log("  useFileScale (Convert Units): " + importer.useFileScale);
            Debug.Log("  fileScale: " + importer.fileScale);
            Debug.Log("  importNormals: " + importer.importNormals);
            Debug.Log("  normalSmoothingAngle: " + importer.normalSmoothingAngle);
            Debug.Log("  materialImportMode: " + importer.materialImportMode);
        }

        static void CheckOrientation(GameObject car)
        {
            // Find the renderer with Front_Scarlet material
            var renderers = car.GetComponentsInChildren<MeshRenderer>();
            foreach (var r in renderers)
            {
                for (int mi = 0; mi < r.sharedMaterials.Length; mi++)
                {
                    var mat = r.sharedMaterials[mi];
                    if (mat != null && mat.name.Contains("Front_Scarlet"))
                    {
                        // Get the mesh and submesh for this material index
                        var mf = r.GetComponent<MeshFilter>();
                        if (mf == null || mf.sharedMesh == null) continue;
                        var mesh = mf.sharedMesh;

                        // Get vertices of this submesh
                        if (mi < mesh.subMeshCount)
                        {
                            var submesh = mesh.GetTriangles(mi);
                            var verts = mesh.vertices;
                            float minZ = float.MaxValue, maxZ = float.MinValue;
                            float minX = float.MaxValue, maxX = float.MinValue;
                            foreach (int idx in submesh)
                            {
                                Vector3 worldPos = r.transform.TransformPoint(verts[idx]);
                                if (worldPos.z < minZ) minZ = worldPos.z;
                                if (worldPos.z > maxZ) maxZ = worldPos.z;
                                if (worldPos.x < minX) minX = worldPos.x;
                                if (worldPos.x > maxX) maxX = worldPos.x;
                            }
                            Debug.Log("T-003 [9] Front_Scarlet submesh Z range: [" + minZ.ToString("F4") + ", " + maxZ.ToString("F4") + "]");
                            Debug.Log("T-003 [9] Front_Scarlet submesh X range: [" + minX.ToString("F4") + ", " + maxX.ToString("F4") + "]");

                            // Car bounds Z range
                            Bounds cb = GetCompositeBounds(car);
                            float midZ = cb.center.z;
                            bool frontIsPositiveZ = (minZ + maxZ) / 2f > midZ;
                            Debug.Log("T-003 [9] Car center Z=" + midZ.ToString("F4") + " Front_Scarlet midZ=" + ((minZ + maxZ) / 2f).ToString("F4"));
                            Debug.Log("T-003 [9] Front faces +Z: " + (frontIsPositiveZ ? "YES (rotation=0°)" : "NO (needs rotation)"));
                            if (!frontIsPositiveZ)
                            {
                                // Calculate needed rotation
                                Debug.Log("T-003 [9] Need to rotate 180° around Y");
                            }
                        }
                        return;
                    }
                }
            }
            Debug.Log("T-003 [9] Front_Scarlet material not found — cannot determine orientation");
        }

        static void CheckMaterialSlots(GameObject obj, string label, string[] expected)
        {
            var renderers = obj.GetComponentsInChildren<MeshRenderer>();
            var slotNames = new List<string>();
            foreach (var r in renderers)
            {
                foreach (var mat in r.sharedMaterials)
                {
                    string name = mat != null ? mat.name : "(null)";
                    if (!slotNames.Contains(name)) slotNames.Add(name);
                }
            }

            Debug.Log("T-003 [10] " + label + " material slots (" + slotNames.Count + "):");
            for (int i = 0; i < slotNames.Count; i++)
                Debug.Log("  [" + i + "] " + slotNames[i]);

            // Check against expected
            foreach (string exp in expected)
            {
                bool found = slotNames.Exists(s => s.Contains(exp));
                Debug.Log("  expected '" + exp + "': " + (found ? "found" : "MISSING"));
            }
            // Check for unexpected
            foreach (string slot in slotNames)
            {
                bool isExpected = false;
                foreach (string exp in expected)
                    if (slot.Contains(exp)) { isExpected = true; break; }
                if (!isExpected)
                    Debug.Log("  UNEXPECTED slot: '" + slot + "'");
            }
        }

        static void MeasureWheels(GameObject car)
        {
            // Find wheel-related vertices by looking at Tyre_Black and Rim_Steel submeshes
            // Group vertices by their approximate (X, Z) center to identify 4 wheels
            var renderers = car.GetComponentsInChildren<MeshRenderer>();
            var wheelVerts = new List<Vector3>();

            foreach (var r in renderers)
            {
                var mf = r.GetComponent<MeshFilter>();
                if (mf == null || mf.sharedMesh == null) continue;
                var mesh = mf.sharedMesh;
                var verts = mesh.vertices;

                for (int mi = 0; mi < r.sharedMaterials.Length && mi < mesh.subMeshCount; mi++)
                {
                    var mat = r.sharedMaterials[mi];
                    if (mat == null) continue;
                    if (mat.name.Contains("Tyre") || mat.name.Contains("Rim"))
                    {
                        var tris = mesh.GetTriangles(mi);
                        foreach (int idx in tris)
                        {
                            Vector3 wp = r.transform.TransformPoint(verts[idx]);
                            wheelVerts.Add(wp);
                        }
                    }
                }
            }

            if (wheelVerts.Count == 0)
            {
                Debug.Log("T-003 [11] No wheel vertices found");
                return;
            }

            // Find wheel bounds
            float minX = float.MaxValue, maxX = float.MinValue;
            float minY = float.MaxValue, maxY = float.MinValue;
            float minZ = float.MaxValue, maxZ = float.MinValue;
            foreach (var v in wheelVerts)
            {
                if (v.x < minX) minX = v.x;
                if (v.x > maxX) maxX = v.x;
                if (v.y < minY) minY = v.y;
                if (v.y > maxY) maxY = v.y;
                if (v.z < minZ) minZ = v.z;
                if (v.z > maxZ) maxZ = v.z;
            }

            float wheelDiameter = maxY - minY;
            float wheelRadius = wheelDiameter / 2f;
            float wheelbase = maxZ - minZ; // front axle Z - rear axle Z (approximate)
            float trackWidth = maxX - minX; // leftmost wheel X - rightmost wheel X

            // Wheel center height = average of minY and maxY / 2
            // But more precisely: wheel center Y = minY + radius
            float wheelCenterY = minY + wheelRadius;

            Debug.Log("T-003 [11] Wheel measurements from tyre/rim vertices:");
            Debug.Log("  Total wheel vertices: " + wheelVerts.Count);
            Debug.Log("  X range: [" + minX.ToString("F6") + ", " + maxX.ToString("F6") + "]");
            Debug.Log("  Y range: [" + minY.ToString("F6") + ", " + maxY.ToString("F6") + "]");
            Debug.Log("  Z range: [" + minZ.ToString("F6") + ", " + maxZ.ToString("F6") + "]");
            Debug.Log("  wheelDiameter=" + wheelDiameter.ToString("F6") + " wheelRadius=" + wheelRadius.ToString("F6") + " expected=0.14 diff=" + Mathf.Abs(wheelRadius - 0.14f).ToString("F6"));
            Debug.Log("  wheelbase(Z span)=" + wheelbase.ToString("F6") + " expected=1.000 diff=" + Mathf.Abs(wheelbase - 1.0f).ToString("F6"));
            Debug.Log("  trackWidth(X span)=" + trackWidth.ToString("F6") + " expected=0.685 diff=" + Mathf.Abs(trackWidth - 0.685f).ToString("F6"));
            Debug.Log("  wheelCenterY=" + wheelCenterY.ToString("F6") + " expected=0.14 diff=" + Mathf.Abs(wheelCenterY - 0.14f).ToString("F6"));
        }

        static Bounds GetCompositeBounds(GameObject root)
        {
            var renderers = root.GetComponentsInChildren<MeshRenderer>();
            if (renderers.Length == 0) return new Bounds(root.transform.position, Vector3.zero);
            Bounds b = renderers[0].bounds;
            for (int i = 1; i < renderers.Length; i++)
                b.Encapsulate(renderers[i].bounds);
            return b;
        }
    }
}
