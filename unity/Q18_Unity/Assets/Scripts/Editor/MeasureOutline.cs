using UnityEngine;
using UnityEditor;
using System.IO;

namespace Q18.Editor
{
    /// <summary>
    /// Measure outline width from T001 screenshots by scanning horizontal lines
    /// for black-to-nonblack transitions.
    /// Usage: Unity -executeMethod Q18.Editor.MeasureOutline.Run -quit -batchmode
    /// </summary>
    public static class MeasureOutline
    {
        const float BlackThreshold = 0.15f; // below this luminance = outline pixel

        public static void Run()
        {
            string shotDir = Path.Combine(Application.dataPath, "Art", "Test", "shots");
            MeasureFile(Path.Combine(shotDir, "T001_d1.png"), "d1");
            MeasureFile(Path.Combine(shotDir, "T001_d2.png"), "d2");
        }

        static void MeasureFile(string path, string label)
        {
            if (!File.Exists(path))
            {
                Debug.LogError("MeasureOutline: file not found: " + path);
                return;
            }

            byte[] data = File.ReadAllBytes(path);
            Texture2D tex = new Texture2D(2, 2);
            tex.LoadImage(data);

            int w = tex.width, h = tex.height;
            Debug.Log("MeasureOutline [" + label + "]: " + w + "x" + h);

            // Scan center horizontal band (40%-60% height) for outline runs
            int maxRun = 0;
            int totalRuns = 0;
            int runCount = 0;
            int yStart = h * 40 / 100;
            int yEnd = h * 60 / 100;

            for (int y = yStart; y < yEnd; y++)
            {
                int currentRun = 0;
                bool wasBlack = false;
                for (int x = 0; x < w; x++)
                {
                    Color c = tex.GetPixel(x, y);
                    float lum = c.r * 0.299f + c.g * 0.587f + c.b * 0.114f;
                    bool isBlack = lum < BlackThreshold;

                    if (isBlack)
                    {
                        currentRun++;
                    }
                    else
                    {
                        if (wasBlack && currentRun > 0 && currentRun <= 10)
                        {
                            // This was an outline run (not background)
                            totalRuns += currentRun;
                            runCount++;
                            if (currentRun > maxRun) maxRun = currentRun;
                        }
                        currentRun = 0;
                    }
                    wasBlack = isBlack;
                }
            }

            float avgRun = runCount > 0 ? (float)totalRuns / runCount : 0;
            Debug.Log("MeasureOutline [" + label + "]: maxRun=" + maxRun + " px, avgRun=" + avgRun.ToString("F1") + " px, runs=" + runCount);

            Object.DestroyImmediate(tex);
        }
    }
}
