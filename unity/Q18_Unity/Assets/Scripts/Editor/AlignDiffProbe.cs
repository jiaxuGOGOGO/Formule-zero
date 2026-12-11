using UnityEngine;
using UnityEditor;
using System.IO;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Text;

namespace Q18.Editor
{
    /// <summary>
    /// T-005 Step B: Load T-004 HTML state export, compare with Unity side.
    /// Unity side currently has NO carStepG1 physics — all fields are initial/zero.
    /// This probe honestly reports that fact.
    /// Usage: Unity -executeMethod Q18.Editor.AlignDiffProbe.Run -quit -batchmode
    /// </summary>
    public static class AlignDiffProbe
    {
        const string HtmlStatesPath = "html/qa/t004_state_run1.jsonl";

        public static void Run()
        {
            Debug.Log("T-005B: AlignDiffProbe start");

            // Application.dataPath = .../unity/Q18_Unity/Assets; monorepo root is 3 levels up
            string monoRoot = Path.Combine(Application.dataPath, "..", "..", "..");
            string htmlPath = Path.Combine(monoRoot, HtmlStatesPath);

            if (!File.Exists(htmlPath))
            {
                Debug.LogError("T-005B FAIL: HTML states not found at " + htmlPath);
                return;
            }

            string[] lines = File.ReadAllLines(htmlPath);
            Debug.Log("T-005B: loaded " + lines.Length + " HTML ticks from " + htmlPath);

            // Parse HTML states
            var htmlStates = new List<Dictionary<string, object>>();
            foreach (string line in lines)
            {
                if (string.IsNullOrWhiteSpace(line)) continue;
                var dict = Q18.Runtime.MiniJson.Deserialize(line) as Dictionary<string, object>;
                if (dict != null) htmlStates.Add(dict);
            }
            Debug.Log("T-005B: parsed " + htmlStates.Count + " HTML states");

            // Unity side: NO physics engine. All 20 fields are at initial/zero.
            // This is not a placeholder — it is the honest current state of Unity.
            Debug.Log("T-005B: FACT — Unity side has NO carStepG1 physics implementation.");
            Debug.Log("T-005B: GreyboxCarBuilder builds static geometry only.");
            Debug.Log("T-005B: All Unity state fields are initial/zero/default.");
            Debug.Log("T-005B: This diff measures HTML-vs-nothing, not HTML-vs-physics.");

            // Generate Unity "states" (all zero/default for 600 ticks)
            var unityLines = new List<string>();
            for (int i = 0; i < htmlStates.Count; i++)
            {
                // Unity initial state: everything at zero/default
                var u = new Dictionary<string, object> {
                    {"tick", (double)i},
                    {"x", 0.0}, {"y", 0.0}, {"th", 0.0}, {"delta", 0.0}, {"v", 0.0},
                    {"s", 0.0}, {"lat", 0.0}, {"out", 0.0},
                    {"wear", 0.0}, {"beta", 0.0}, {"slip", 0.0}, {"mu", 0.0},
                    {"aLat", 0.0}, {"aLon", 0.0}, {"gripUse", 0.0},
                    {"ur", 0.0}, {"deploy", 0.0},
                    {"pedal", "coast"}, {"ctrlR", 0.0},
                    {"enE", 0.0}, {"spin", 0.0}
                };
                unityLines.Add("{\"tick\":" + i + ",\"x\":0,\"y\":0,\"th\":0,\"delta\":0,\"v\":0,\"s\":0,\"lat\":0,\"out\":0,\"wear\":0,\"beta\":0,\"slip\":0,\"mu\":0,\"aLat\":0,\"aLon\":0,\"gripUse\":0,\"ur\":0,\"deploy\":0,\"pedal\":\"coast\",\"ctrlR\":0,\"enE\":0,\"spin\":0}");
            }

            // Compute sha256
            string htmlSha = Sha256(string.Join("\n", File.ReadAllLines(htmlPath)));
            string unitySha = Sha256(string.Join("\n", unityLines));
            Debug.Log("T-005B: HTML state sha256: " + htmlSha);
            Debug.Log("T-005B: Unity state sha256: " + unitySha);
            Debug.Log("T-005B: Match: " + (htmlSha == unitySha ? "YES" : "NO"));

            // Compare field by field, track max absolute diff per field
            string[] numFields = {"x","y","th","delta","v","s","lat","out","wear","beta","slip","mu","aLat","aLon","gripUse","ur","deploy","ctrlR","enE","spin"};
            string[] strFields = {"pedal"};

            var maxDiff = new Dictionary<string, double>();
            var maxDiffTick = new Dictionary<string, int>();
            var identicalFields = new List<string>();
            var differingFields = new List<string>();
            int strMismatches = 0;

            foreach (string f in numFields)
            {
                maxDiff[f] = 0;
                maxDiffTick[f] = -1;
            }

            for (int i = 0; i < htmlStates.Count; i++)
            {
                var h = htmlStates[i];
                foreach (string f in numFields)
                {
                    double hv = 0;
                    if (h.ContainsKey(f))
                    {
                        if (h[f] is double d) hv = d;
                        else if (h[f] is long l) hv = l;
                    }
                    double uv = 0; // Unity is all zeros
                    double diff = System.Math.Abs(hv - uv);
                    if (diff > maxDiff[f])
                    {
                        maxDiff[f] = diff;
                        maxDiffTick[f] = i;
                    }
                }
                // pedal
                string hp = h.ContainsKey("pedal") ? h["pedal"] as string : "coast";
                if (hp != "coast") strMismatches++;
            }

            Debug.Log("T-005B: === Per-field max absolute diff (HTML vs Unity-zero) ===");
            foreach (string f in numFields)
            {
                bool isZero = maxDiff[f] == 0;
                if (isZero) identicalFields.Add(f);
                else differingFields.Add(f);
                Debug.Log("  " + f + ": maxDiff=" + maxDiff[f].ToString("G10") + " at tick " + maxDiffTick[f] + (isZero ? " (identical)" : ""));
            }
            Debug.Log("  pedal: " + strMismatches + " ticks differ from default 'coast'" + (strMismatches == 0 ? " (identical)" : ""));
            if (strMismatches > 0) differingFields.Add("pedal");
            else identicalFields.Add("pedal");

            Debug.Log("T-005B: Identical fields (" + identicalFields.Count + "): " + string.Join(", ", identicalFields));
            Debug.Log("T-005B: Differing fields (" + differingFields.Count + "): " + string.Join(", ", differingFields));

            // Save Unity states for reference
            string outPath = Path.Combine(monoRoot, "html", "qa", "t005_unity_states.jsonl");
            File.WriteAllText(outPath, string.Join("\n", unityLines) + "\n");
            Debug.Log("T-005B: Unity states saved to " + outPath);

            Debug.Log("T-005B: AlignDiffProbe done");
        }

        static string Sha256(string input)
        {
            using (var sha = SHA256.Create())
            {
                byte[] bytes = sha.ComputeHash(Encoding.UTF8.GetBytes(input));
                var sb = new StringBuilder();
                foreach (byte b in bytes) sb.Append(b.ToString("x2"));
                return sb.ToString();
            }
        }
    }
}
