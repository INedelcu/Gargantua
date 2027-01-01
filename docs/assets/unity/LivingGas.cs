using UnityEngine;

// Living gas around a black hole at the origin. Put this on the camera.
public class LivingGas : MonoBehaviour
{
    public ComputeShader simulation;                 // LivingGas.compute
    public ComputeShader picture;                    // LivingGasPicture.compute
    public Cubemap sky;
    public float holeSize = 1.0f;                    // r_s in units of the scene
    public float secondsPerTurn = 10.0f;             // for the inner edge
    [Range(0, 40)] public int sweeps = 10;

    private const float StepSize = 0.04f;            // the fixed time step
    private const int MostSteps = 4;                 // in one frame
    private const int WarmUp = 1500;                 // steps before the first picture

    private RenderTexture[] gas;
    private RenderTexture[] places;
    private RenderTexture[] flow;
    private RenderTexture[] press;
    private RenderTexture pile;
    private RenderTexture whirl;
    private RenderTexture puffs;
    private RenderTexture target;
    private Cubemap black;
    private ComputeBuffer marks;
    private ComputeBuffer flowMarks;
    private float time;
    private float waiting;

    private void OnEnable()
    {
        gas = Pair(1024, 262, RenderTextureFormat.RHalf);
        places = Pair(1024, 262, RenderTextureFormat.ARGBFloat);
        flow = Pair(512, 131, RenderTextureFormat.RGFloat);
        press = Pair(512, 131, RenderTextureFormat.RFloat);
        pile = Grid(512, 131, RenderTextureFormat.RFloat);
        whirl = Grid(1024, 262, RenderTextureFormat.RGFloat);
        marks = new ComputeBuffer(262, sizeof(float));
        flowMarks = new ComputeBuffer(131, sizeof(float));
        marks.SetData(new float[262]);
        flowMarks.SetData(new float[131]);
        black = new Cubemap(1, TextureFormat.RGBA32, false);
        for (int face = 0; face < 6; face++)
        {
            black.SetPixel((CubemapFace)face, 0, 0, Color.black);
        }
        black.Apply();
        time = 0.0f;
        waiting = 0.0f;
        BakePuffs();

        simulation.SetFloat("g_GasTime", 0.0f);
        int fill = simulation.FindKernel("FillGas");
        simulation.SetTexture(fill, "g_GasOut", gas[0]);
        simulation.Dispatch(fill, 128, 33, 1);
        for (int i = 0; i < WarmUp; i++)
        {
            Step();
        }
    }

    private void OnDisable()
    {
        Release(gas);
        Release(places);
        Release(flow);
        Release(press);
        pile.Release();
        whirl.Release();
        puffs.Release();
        marks.Release();
        flowMarks.Release();
        if (target != null)
        {
            target.Release();
            target = null;
        }
    }

    // A fixed step: the gas moves in the same way at 30 and at 144 frames per second.
    private void Update()
    {
        waiting += Time.deltaTime * 25.13f / secondsPerTurn;
        waiting = Mathf.Min(waiting, MostSteps * StepSize);
        while (waiting >= StepSize)
        {
            Step();
            waiting -= StepSize;
        }
    }

    public void Step()
    {
        simulation.SetFloat("g_GasTime", time);
        simulation.SetFloat("g_GasStep", StepSize);

        // The whirls: carry, find the piles, find the pressure, push.
        RunFlow("CarryWhirls", "g_FlowOut", flow[1]);
        Swap(flow);
        RunFlow("FindPiles", "g_PileOut", pile);
        for (int i = 0; i < sweeps; i++)
        {
            RunFlow("SweepPressure", "g_PressOut", press[1]);
            Swap(press);
        }
        RunFlow("PushWhirls", "g_FlowOut", flow[1]);
        Swap(flow);

        // The gas: translate the whirls, carry the gas and the places, turn the rings.
        RunGas("FillWhirls", "g_WhirlOut", whirl);
        RunGas("MoveGas", "g_GasOut", gas[1]);
        RunGas("CarryPlaces", "g_PlacesOut", places[1]);
        Swap(gas);
        Swap(places);
        int turn = simulation.FindKernel("TurnRings");
        simulation.SetBuffer(turn, "g_MarkOut", marks);
        simulation.SetBuffer(turn, "g_FlowMarkOut", flowMarks);
        simulation.Dispatch(turn, 5, 1, 1);
        time += StepSize;
    }

    // A kernel on the grid of the whirls: 512 x 131 cells.
    private void RunFlow(string name, string output, RenderTexture to)
    {
        int kernel = simulation.FindKernel(name);
        simulation.SetTexture(kernel, "g_Flow", flow[0]);
        simulation.SetTexture(kernel, "g_Press", press[0]);
        simulation.SetBuffer(kernel, "g_FlowMark", flowMarks);
        if (name == "SweepPressure")
        {
            simulation.SetTexture(kernel, "g_Pile", pile);
        }
        simulation.SetTexture(kernel, output, to);
        simulation.Dispatch(kernel, 64, 17, 1);
    }

    // A kernel on the grid of the gas: 1024 x 262 cells.
    private void RunGas(string name, string output, RenderTexture to)
    {
        int kernel = simulation.FindKernel(name);
        simulation.SetTexture(kernel, "g_Gas", gas[0]);
        simulation.SetTexture(kernel, "g_Places", places[0]);
        simulation.SetTexture(kernel, "g_Flow", flow[0]);
        simulation.SetBuffer(kernel, "g_Mark", marks);
        simulation.SetBuffer(kernel, "g_FlowMark", flowMarks);
        if (name != "FillWhirls")
        {
            simulation.SetTexture(kernel, "g_Whirl", whirl);
        }
        simulation.SetTexture(kernel, output, to);
        simulation.Dispatch(kernel, 128, 33, 1);
    }

    private void BakePuffs()
    {
        puffs = new RenderTexture(64, 64, 0, RenderTextureFormat.RHalf);
        puffs.dimension = UnityEngine.Rendering.TextureDimension.Tex3D;
        puffs.volumeDepth = 64;
        puffs.enableRandomWrite = true;
        puffs.wrapMode = TextureWrapMode.Repeat;
        puffs.Create();
        int bake = simulation.FindKernel("BakePuffs");
        simulation.SetTexture(bake, "g_PuffOut", puffs);
        simulation.Dispatch(bake, 16, 16, 16);
    }

    // What any shader needs that wants to see the gas.
    public void ShowGasTo(ComputeShader shader, int kernel)
    {
        shader.SetFloat("g_GasTime", time);
        shader.SetFloat("g_SinceStep", waiting);
        shader.SetTexture(kernel, "g_Gas", gas[0]);
        shader.SetTexture(kernel, "g_Places", places[0]);
        shader.SetTexture(kernel, "g_PuffTex", puffs);
        shader.SetBuffer(kernel, "g_Mark", marks);
    }

    [ImageEffectOpaque]
    private void OnRenderImage(RenderTexture source, RenderTexture destination)
    {
        Draw(source.width, source.height);
        Graphics.Blit(target, destination);
    }

    public RenderTexture Draw(int width, int height)
    {
        if (target == null || target.width != width || target.height != height)
        {
            if (target != null)
            {
                target.Release();
            }
            target = new RenderTexture(width, height, 0, RenderTextureFormat.ARGBHalf);
            target.enableRandomWrite = true;
            target.Create();
        }
        int draw = picture.FindKernel("DrawDisk");
        Camera eye = GetComponent<Camera>();
        ShowGasTo(picture, draw);
        picture.SetMatrix("g_CameraToWorld", transform.localToWorldMatrix);
        picture.SetVector("g_Resolution", new Vector2(width, height));
        picture.SetFloat("g_Zoom", Mathf.Tan(0.5f * eye.fieldOfView * Mathf.Deg2Rad));
        picture.SetFloat("g_HoleSize", holeSize);
        picture.SetTexture(draw, "g_Sky", sky != null ? sky : black);
        picture.SetTexture(draw, "g_Output", target);
        picture.Dispatch(draw, (width + 7) / 8, (height + 7) / 8, 1);
        return target;
    }

    private static RenderTexture Grid(int width, int height, RenderTextureFormat format)
    {
        RenderTexture t = new RenderTexture(width, height, 0, format, RenderTextureReadWrite.Linear);
        t.enableRandomWrite = true;
        t.filterMode = FilterMode.Bilinear;
        t.wrapModeU = TextureWrapMode.Repeat;
        t.wrapModeV = TextureWrapMode.Clamp;
        t.Create();
        RenderTexture old = RenderTexture.active;
        RenderTexture.active = t;
        GL.Clear(false, true, Color.clear);
        RenderTexture.active = old;
        return t;
    }

    private static RenderTexture[] Pair(int width, int height, RenderTextureFormat format)
    {
        return new RenderTexture[] { Grid(width, height, format), Grid(width, height, format) };
    }

    private static void Swap(RenderTexture[] pair)
    {
        RenderTexture t = pair[0];
        pair[0] = pair[1];
        pair[1] = t;
    }

    private static void Release(RenderTexture[] pair)
    {
        pair[0].Release();
        pair[1].Release();
    }
}
