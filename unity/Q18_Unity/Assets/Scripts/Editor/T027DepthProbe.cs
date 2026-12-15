using System.IO;
using System.Text;
using UnityEditor;
using UnityEngine;

/// <summary>
/// T-027 feasibility probe: in THIS launch mode, does the built-in RP deliver _CameraDepthNormalsTexture and does OnRenderImage fire?
/// (T-002 receipt claimed neither works under -batchmode; its screen-space shader also used a 0.02 linear-depth threshold = 2 m on a 100 m far plane,
///  so "did not work" might have been the threshold, not the launch mode. This probe measures instead of believing either.)
/// Scene: ground plane + a 1.5 m cube, camera looking at it. A helper on the camera counts OnRenderImage calls and blits a depth/normal visualisation.
/// Output: t027_depth_probe.txt (counts + pixel statistics) and T027_probe_*.png in the repo root. Never touches the sim.
/// Run: Unity -projectPath ... -executeMethod T027DepthProbe.Run -quit -batchmode [-force-gfx-direct] -logFile ...
/// </summary>
public static class T027DepthProbe
{
    public static void Run()
    {
        var sb = new StringBuilder();
        string root = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "..", ".."));
        sb.AppendLine("T027DepthProbe  graphicsDeviceType=" + SystemInfo.graphicsDeviceType + "  name=" + SystemInfo.graphicsDeviceName + "  supportsImageEffects?" + " depthTex=" + SystemInfo.SupportsRenderTextureFormat(RenderTextureFormat.Depth) + " argb32=" + SystemInfo.SupportsRenderTextureFormat(RenderTextureFormat.ARGB32));
        sb.AppendLine("commandLine=" + System.Environment.CommandLine);
        sb.AppendLine("isBatchMode=" + Application.isBatchMode);

        var ground = GameObject.CreatePrimitive(PrimitiveType.Plane); ground.transform.localScale = new Vector3(5, 1, 5);
        var cube = GameObject.CreatePrimitive(PrimitiveType.Cube); cube.transform.position = new Vector3(0, 0.75f, 0); cube.transform.localScale = new Vector3(1.5f, 1.5f, 1.5f);
        var camGo = new GameObject("ProbeCam"); var cam = camGo.AddComponent<Camera>();
        cam.transform.position = new Vector3(0, 1.2f, -4f); cam.transform.LookAt(new Vector3(0, 0.75f, 0));
        cam.clearFlags = CameraClearFlags.SolidColor; cam.backgroundColor = new Color(0.15f, 0.18f, 0.22f);
        cam.depthTextureMode = DepthTextureMode.Depth | DepthTextureMode.DepthNormals;
        var shader = Shader.Find("Hidden/T027DepthVis");
        sb.AppendLine("shader found=" + (shader != null) + " supported=" + (shader != null && shader.isSupported));
        var helper = camGo.AddComponent<T027ProbeHelper>(); helper.mat = shader != null ? new Material(shader) : null;

        string path = System.Environment.GetEnvironmentVariable("T027_PATH") ?? "ori";
        sb.AppendLine("T027_PATH=" + path);
        const int W = 640, H = 360;
        var rt = new RenderTexture(W, H, 24, RenderTextureFormat.ARGB32); cam.targetTexture = rt;
        helper.calls = 0;
        UnityEngine.Rendering.CommandBuffer cbuf = null;
        if (path == "cb" && helper.mat != null)
        {
            helper.enabled = false;   // OnRenderImage off, CommandBuffer on
            cbuf = new UnityEngine.Rendering.CommandBuffer { name = "T027Probe" };
            int tmp = Shader.PropertyToID("_T027Tmp");
            cbuf.GetTemporaryRT(tmp, -1, -1, 0, FilterMode.Bilinear);
            cbuf.Blit(UnityEngine.Rendering.BuiltinRenderTextureType.CameraTarget, tmp);
            cbuf.Blit(tmp, UnityEngine.Rendering.BuiltinRenderTextureType.CameraTarget, helper.mat);
            cbuf.ReleaseTemporaryRT(tmp);
            cam.AddCommandBuffer(UnityEngine.Rendering.CameraEvent.AfterImageEffects, cbuf);
        }
        cam.Render();
        if (cbuf != null) cam.RemoveCommandBuffer(UnityEngine.Rendering.CameraEvent.AfterImageEffects, cbuf);
        sb.AppendLine("OnRenderImage calls after one cam.Render() = " + helper.calls);
        var prev = RenderTexture.active; RenderTexture.active = rt;
        var tex = new Texture2D(W, H, TextureFormat.RGBA32, false); tex.ReadPixels(new Rect(0, 0, W, H), 0, 0); tex.Apply(); RenderTexture.active = prev;
        // pixel statistics: how many distinct colours, and the colour at the cube centre / ground / sky
        var set = new System.Collections.Generic.HashSet<int>();
        for (int y = 0; y < H; y += 3) for (int x = 0; x < W; x += 3) { var c = tex.GetPixel(x, y); set.Add(((int)(c.r * 255) << 16) | ((int)(c.g * 255) << 8) | (int)(c.b * 255)); }
        sb.AppendLine("distinct colours (every 3rd px) = " + set.Count);
        Color cc = tex.GetPixel(W / 2, H / 2), cg = tex.GetPixel(W / 2, 20), cs = tex.GetPixel(W / 2, H - 5);
        sb.AppendLine("pixel cube-centre=" + cc + " ground=" + cg + " sky=" + cs);
        File.WriteAllBytes(Path.Combine(root, "t027_probe_" + (Application.isBatchMode ? "batch" : "interactive") + ".png"), tex.EncodeToPNG());
        File.WriteAllText(Path.Combine(root, "t027_depth_probe.txt"), sb.ToString());
        Debug.Log(sb.ToString());
        Object.DestroyImmediate(tex); cam.targetTexture = null; rt.Release();
        EditorApplication.Exit(0);
    }
}

[ExecuteAlways]
public class T027ProbeHelper : MonoBehaviour
{
    public Material mat; public int calls;
    void OnRenderImage(RenderTexture src, RenderTexture dst)
    {
        calls++;
        if (mat != null) Graphics.Blit(src, dst, mat); else Graphics.Blit(src, dst);
    }
}
