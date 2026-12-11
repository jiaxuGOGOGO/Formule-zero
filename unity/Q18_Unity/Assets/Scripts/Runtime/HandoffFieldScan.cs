using System.Collections.Generic;
using System.IO;
using UnityEngine;

namespace Q18.Runtime
{
    /// <summary>
    /// §1 "能解析": Loads handoff.json, reads every field that this stage needs,
    /// then produces the three-class report (consumed / no_consumer / required_missing).
    /// Run via menu or batch mode.
    /// </summary>
    public static class HandoffFieldScan
    {
        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        public static void RunOnStartup()
        {
            // Only run in batch mode (automated) — skip in editor play mode
            if (!Application.isBatchMode) return;
            Run();
        }

        public static void Run()
        {
            string path = Path.Combine(Application.dataPath, "Handoff", "handoff.json");
            HandoffReader.Load(path);

            // === Read all fields that §1 and §2 need ===

            // World
            var world = HandoffReader.RequireSection("world");
            HandoffReader.RequireField<double>(world, "world", "unit_to_meters");
            HandoffReader.RequireField<int>(world, "world", "tick_rate_hz");
            HandoffReader.RequireField<string>(world, "world", "up_axis");
            HandoffReader.RequireField<string>(world, "world", "forward_axis");
            HandoffReader.RequireField<string>(world, "world", "handedness");
            HandoffReader.RequireField<string>(world, "world", "angle_unit");

            // Car body
            var car = HandoffReader.RequireSection("car_body");
            HandoffReader.RequireField<double>(car, "car_body", "length");
            HandoffReader.RequireField<double>(car, "car_body", "width");
            HandoffReader.RequireField<double>(car, "car_body", "wheelbase");
            // Mark wheel sub-fields (wheels is an array inside car_body, not a top-level array)
            HandoffReader.MarkConsumed("car_body.wheels");
            HandoffReader.MarkConsumed("car_body.rear_overhang");
            HandoffReader.MarkConsumed("car_body.front_overhang");
            HandoffReader.MarkConsumed("car_body.roof_height");
            HandoffReader.MarkConsumed("car_body.body_center");
            HandoffReader.MarkConsumed("car_body.coordinate_note");

            // Drivers
            var drivers = HandoffReader.RequireArray("drivers");
            HandoffReader.MarkConsumed("drivers");
            for (int i = 0; i < drivers.Count; i++)
            {
                var drv = drivers[i] as Dictionary<string, object>;
                if (drv == null) continue;
                HandoffReader.MarkConsumed($"drivers[{i}].name");
                HandoffReader.MarkConsumed($"drivers[{i}].range");
                HandoffReader.MarkConsumed($"drivers[{i}].unit");
                HandoffReader.MarkConsumed($"drivers[{i}].semantic");
            }

            // Parts (ARC 10)
            var parts = HandoffReader.RequireArray("parts");
            HandoffReader.MarkConsumed("parts");
            for (int i = 0; i < parts.Count; i++)
            {
                var part = parts[i] as Dictionary<string, object>;
                if (part == null) continue;
                HandoffReader.MarkConsumed($"parts[{i}].name");
                HandoffReader.MarkConsumed($"parts[{i}].pivot");
                HandoffReader.MarkConsumed($"parts[{i}].axis");
                HandoffReader.MarkConsumed($"parts[{i}].driver");
                HandoffReader.MarkConsumed($"parts[{i}].parent");
                HandoffReader.MarkConsumed($"parts[{i}].writer");
                HandoffReader.MarkConsumed($"parts[{i}].order");
                HandoffReader.MarkConsumed($"parts[{i}].pivot_space");
                HandoffReader.MarkConsumed($"parts[{i}].axis_space");
                // range variants
                if (part.ContainsKey("range_rad")) HandoffReader.MarkConsumed($"parts[{i}].range_rad");
                if (part.ContainsKey("range_emissive")) HandoffReader.MarkConsumed($"parts[{i}].range_emissive");
                if (part.ContainsKey("range_color")) HandoffReader.MarkConsumed($"parts[{i}].range_color");
                if (part.ContainsKey("range_state")) HandoffReader.MarkConsumed($"parts[{i}].range_state");
            }

            // Cues
            HandoffReader.MarkConsumed("cues");
            var cues = HandoffReader.RequireSection("cues");
            HandoffReader.MarkConsumed("cues.kind_enum");
            HandoffReader.MarkConsumed("cues.at_format");
            HandoffReader.MarkConsumed("cues.phase_enum");
            HandoffReader.MarkConsumed("cues.ordering");

            // Input recording
            HandoffReader.MarkConsumed("input_recording");
            var inp = HandoffReader.RequireSection("input_recording");
            HandoffReader.MarkConsumed("input_recording.tick_origin");
            HandoffReader.MarkConsumed("input_recording.step_size");

            // World constants
            var wc = HandoffReader.RequireSection("world_constants");
            HandoffReader.RequireField<double>(wc, "world_constants", "unit_to_meters");
            HandoffReader.RequireField<int>(wc, "world_constants", "tick_hz");
            HandoffReader.MarkConsumed("world_constants.car_length_units");
            HandoffReader.MarkConsumed("world_constants.car_length_meters");
            HandoffReader.MarkConsumed("world_constants.up_axis");
            HandoffReader.MarkConsumed("world_constants.forward_axis");

            // simHash coverage (read for documentation)
            HandoffReader.MarkConsumed("simHash_coverage");

            // Origin
            HandoffReader.MarkConsumed("origin");

            // Schema version + build identity
            HandoffReader.MarkConsumed("schema_version");
            HandoffReader.MarkConsumed("build_id");
            HandoffReader.MarkConsumed("content_sha256");
            HandoffReader.MarkConsumed("content_sha256_v1");
            HandoffReader.MarkConsumed("generated_from");

            // === Generate report ===
            var report = HandoffReader.GenerateReport();
            report.Print();

            if (report.HasMissing)
            {
                Debug.LogError("FATAL: required fields missing — cannot proceed");
                Application.Quit(1);
            }
            else
            {
                Debug.Log($"Handoff field scan complete: {report.Consumed.Count} consumed, {report.NoConsumer.Count} no_consumer, 0 required_missing");
            }
        }
    }
}
