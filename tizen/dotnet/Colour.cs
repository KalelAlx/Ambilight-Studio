using System;
using System.Diagnostics;
using System.IO;
using System.Net.Sockets;
using System.Runtime.InteropServices;

// Update is called only by Main. A stop request stays latched until the old
// owner has exited, even if the next frame requests picture capture again.
internal sealed class PictureWorker
{
    private readonly Action<Func<bool>> capture;
    private readonly Action release;
    private System.Threading.Thread owner;
    private volatile bool stopRequested;
    private readonly Action stopAudio;
    internal PictureWorker(Action<Func<bool>> capture, Action release, Action stopAudio = null)
    {
        this.capture = capture;
        this.release = release;
        this.stopAudio = stopAudio;
    }
    private readonly object sync = new object();
    private bool closing;
    internal void Shutdown()
    {
        System.Threading.Thread running;
        lock(sync)
        {
            closing=true;
            stopRequested=true;
            running=owner;
        }
        // Stop the independent recorder even if a native picture read never returns.
        stopAudio?.Invoke();
        // Only the worker releases native buffers, after the last call returns.
        if(running!=null && running!=System.Threading.Thread.CurrentThread) running.Join();
    }
    internal void Update(bool wanted)
    {
        lock(sync) if(!closing) UpdateOwner(wanted);
    }
    private void UpdateOwner(bool wanted)
    {
        if (!wanted) stopRequested = true;
        if (owner != null)
        {
            if (!owner.Join(0)) return;
            owner = null;
        }
        if (!wanted) return;
        stopRequested = false;
        owner = new System.Threading.Thread(delegate() {
            try { capture(() => !stopRequested); }
            finally { release(); }
        }) { IsBackground = true };
        owner.Start();
    }
}

internal static class WledAmbiPpi
{
    [DllImport("libvconf.so.0", EntryPoint="vconf_get_int", CharSet=CharSet.Ansi)]
    private static extern int VconfGetInt(string key, out int value);
    [DllImport("libdl.so.2", EntryPoint = "dlopen", CharSet = CharSet.Ansi)]
    private static extern IntPtr dlopen(string filename, int flags);
    [DllImport("libdl.so.2", EntryPoint = "dlclose")]
    private static extern int dlclose(IntPtr handle);
    [DllImport("libdl.so.2", EntryPoint = "dlsym", CharSet = CharSet.Ansi)]
    private static extern IntPtr dlsym(IntPtr handle, string symbol);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int CondFn(IntPtr buf);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int PosFn(int slot, int x, int y);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int PixFn(int slot, IntPtr buf);
    private static PosFn _pos; private static PixFn _pix;
    private static int _slots, _blkW, _blkH, _sleepMs, _fullW, _fullH;
    private static IntPtr _colBuf;
    private static bool _ppiReady, _ppiDead;
    private static string _ppiInitError, _ppiFamily;

    internal static (string Family, IntPtr Condition, IntPtr Position, IntPtr Pixel, string Error)
        ResolveSampler(Func<string, IntPtr> lookup)
    {
        // Firmware generations use different prefixes. Never mix functions across families.
        var missing = new System.Collections.Generic.List<string>();
        foreach (string family in new[] { "ppi_ve", "ve", "cs_ve" })
        {
            string condition = family + "_get_rgb_measure_condition";
            string position = family + "_set_rgb_measure_position";
            string pixel = family + "_get_rgb_measure_pixel";
            IntPtr fc = lookup(condition), fp = lookup(position), fx = lookup(pixel);
            if (fc != IntPtr.Zero && fp != IntPtr.Zero && fx != IntPtr.Zero)
                return (family, fc, fp, fx, null);
            missing.Add(fc == IntPtr.Zero ? condition : fp == IntPtr.Zero ? position : pixel);
        }
        return (null, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, "missing " + string.Join(" / ", missing));
    }

    internal static bool UseSampler(bool samplerOnly, bool recovering, bool planeAvailable, int failures)
    {
        // Any repeated failure, including rc=-2, qualifies for fallback.
        return samplerOnly || (!recovering && (!planeAvailable || failures >= 3));
    }

    private static bool PpiVeInitFailed(string reason, IntPtr library)
    {
        _ppiInitError = reason;
        if (library != IntPtr.Zero)
        {
            _ppiDead = true;
            dlclose(library);
        }
        Console.WriteLine("ppiVe: " + reason);
        return false;
    }

    private static bool PpiVeInit()
    {
        if (_ppiReady) return true;
        if (_ppiDead) return false;   // lib nao tem a API nessa firmware: tenta uma vez so
        IntPtr lib = dlopen("/usr/lib/libvideoenhance.so", 2);
        if (lib == IntPtr.Zero) lib = dlopen("libvideoenhance.so", 1);
        if (lib == IntPtr.Zero) return PpiVeInitFailed("could not load libvideoenhance.so", lib);
        var api = ResolveSampler(name => dlsym(lib, name));
        if (api.Error != null) return PpiVeInitFailed(api.Error, lib);
        _ppiFamily = api.Family;
        IntPtr cb = Marshal.AllocHGlobal(256);
        Marshal.Copy(new byte[256], 0, cb, 256);
        int rc = Marshal.GetDelegateForFunctionPointer<CondFn>(api.Condition)(cb);
        if (rc < 0)
        {
            Marshal.FreeHGlobal(cb);
            return PpiVeInitFailed(_ppiFamily + "_get_rgb_measure_condition returned rc=" + rc, lib);
        }
        _slots = Marshal.ReadInt32(cb, 0); _blkW = Marshal.ReadInt32(cb, 4);
        _blkH = Marshal.ReadInt32(cb, 8); _sleepMs = Marshal.ReadInt32(cb, 12);
        _fullW = Marshal.ReadInt32(cb, 16); _fullH = Marshal.ReadInt32(cb, 20);
        Marshal.FreeHGlobal(cb);
        if (_slots <= 0 || _fullW <= 0 || _fullH <= 0)
            return PpiVeInitFailed(_ppiFamily + " invalid sampler conditions (slots=" + _slots + " size=" + _fullW + "x" + _fullH + ")", lib);
        if (_slots > 16) _slots = 16;
        if (_sleepMs < 1) _sleepMs = 20;
        _sleepMs = Math.Min(_sleepMs, 100);
        _pos = Marshal.GetDelegateForFunctionPointer<PosFn>(api.Position);
        _pix = Marshal.GetDelegateForFunctionPointer<PixFn>(api.Pixel);
        _colBuf = Marshal.AllocHGlobal(256);
        _ppiReady = true;
        Console.WriteLine("ppiVe ready: slots=" + _slots + " block=" + _blkW + "x" + _blkH +
            " settle=" + _sleepMs + "ms full=" + _fullW + "x" + _fullH);
        return true;
    }

    // Test opposite borders on the uncropped panel. Keep the previous crop
    // through fades and require the same boundary on two different scan lines.
    private sealed class Border
    {
        private static readonly double[] Depth = {0.018, 0.065, 0.115, 0.155, 0.205, 0.255};
        public double Inset;
        private int depth, candidate = -1, votes, line;
        public void Probe(bool vertical, int zones)
        {
            // A bright edge rules out a solid black bar. Never infer a crop
            // from a dark scene or use inset samples to clear an existing crop.
            if (depth == 0 && Inset == 0)
            {
                int peak = EdgePeak(fallbackRgb, zones, vertical);
                if (peak >= 20 || peak <= 8)
                {
                    reusedProbes++;
                    // Uniform darkness only prompts a deeper, dedicated check.
                    Observe(peak >= 20 ? 1 : 0, peak <= 8 ? 2 : 0);
                    return;
                }
            }
            slotsKnown=false;
            dedicatedProbes++;
            Measure(vertical);
        }
        private void Measure(bool vertical)
        {
            double cross = line == 0 ? 0.36 : 0.64;
            int bright = 0, dark = 0;
            for (int first = 0; first < 2; first += _slots)
            {
                int count = Math.Min(_slots, 2 - first);
                for (int i = 0; i < count; i++)
                {
                    double pos = first+i == 0 ? Depth[depth] : 1-Depth[depth];
                    if (_pos(i,(int)((vertical ? cross : pos)*_fullW),(int)((vertical ? pos : cross)*_fullH)) < 0) return;
                }
                System.Threading.Thread.Sleep(tuning.SamplerDelay(_sleepMs));
                for (int i = 0; i < count; i++)
                {
                    if (_pix(i,_colBuf) < 0) return;
                    int peak = Math.Max(Marshal.ReadInt32(_colBuf),Math.Max(Marshal.ReadInt32(_colBuf,4),Marshal.ReadInt32(_colBuf,8))) >> 2;
                    if (peak <= 8) dark++;
                    if (peak >= 20) bright++;
                }
            }
            Observe(bright, dark);
        }
        private void Observe(int bright, int dark)
        {
            if (dark == 2 && depth+1 < Depth.Length) { depth++; return; }
            int observed = (depth == 0 ? bright > 0 : bright == 2) ? depth : -1;
            if (observed != candidate) { candidate = observed; votes = 0; }
            if (observed >= 0 && ++votes >= 2)
                Inset = observed == 0 ? 0 : Depth[observed];
            depth = 0;
            line ^= 1;
        }
    }
    internal static int EdgePeak(int[] rgb, int zones, bool vertical)
    {
        int peak = 0;
        int top = zones == 16 ? 5 : zones / 4;
        int first = vertical ? 0 : top;
        int end = vertical ? top : zones / 2;
        for (int i = first; i < end; i++)
            for (int channel = 0; channel < 3; channel++)
                peak = Math.Max(peak, Math.Max(rgb[i*3+channel], rgb[(i+zones/2)*3+channel]));
        return peak;
    }
    private static int reusedProbes, dedicatedProbes;
    private static readonly Border Rows = new Border(), Columns = new Border();

    private static readonly double[][] SpotFrac = new double[][] {
        new double[]{0.10,0.02}, new double[]{0.30,0.02}, new double[]{0.50,0.02}, new double[]{0.70,0.02}, new double[]{0.90,0.02},
        new double[]{0.98,0.15}, new double[]{0.98,0.50}, new double[]{0.98,0.85},
        new double[]{0.90,0.98}, new double[]{0.70,0.98}, new double[]{0.50,0.98}, new double[]{0.30,0.98}, new double[]{0.10,0.98},
        new double[]{0.02,0.85}, new double[]{0.02,0.50}, new double[]{0.02,0.15},
    };

    private static readonly int[] FullRegions = { 5, 3, 5, 3 };

    private static readonly int[] fallbackRgb = new int[SpotFrac.Length * 3];
    private static bool fallbackInitialized;
    private static int sampledZones;
    // Hand off the raw clockwise samples before interpolation, smoothing or strip remapping.
    private static readonly byte[] previewSamples = new byte[LedCount * 3];
    private static int previewSampleCount;
    private static bool previewSampler;
    private static string ReadSamplePreview()
    {
        lock (previewSamples)
        {
            if (previewSampleCount == 0) return "";
            return (previewSampler ? "spots:" : "zones:") +
                Convert.ToBase64String(previewSamples, 0, previewSampleCount * 3);
        }
    }
    private static volatile Tuning tuning = new Tuning();
    private static bool hdr;
    private static long pictureRecoveryUntil;
    private static string recoveryFile;
    private static readonly int[] FourSpots = {2,6,10,14};
    private static readonly int[] EightSpots = {1,3,5,7,9,11,13,15};
    private static readonly int[] FourRegions = {1,1,1,1}, EightRegions = {2,2,2,2};
    private static int ClampByte(int value) { return value < 0 ? 0 : value > 255 ? 255 : value; }
    // Read opposite edges together, keeping RGB storage in clockwise strip order.
    private static readonly byte[] emptyColor = new byte[256];
    private static readonly byte[] samplerPixels = new byte[LedCount * 3];
    private static readonly int[] Clockwise = { 0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15 };
    private static readonly int[] FourOrder = { 0,2, 1,3 };
    private static readonly int[] EightOrder = { 0,4, 2,6, 1,5, 3,7 };
    private static readonly int[] FullOrder = { 2,10, 6,14, 0,8, 4,12, 5,13, 1,9, 7,15, 3,11 };
    internal static int[] SamplerOrder(int zones, bool interleave = true)
    {
        if (!interleave) return Clockwise;
        return zones == 4 ? FourOrder : zones == 8 ? EightOrder : FullOrder;
    }

    private static bool checkSampler;
    private static int checkedZones, largeChanges, largestChange;
    private static double edgeCoverageMs;
    private static int edgeCoverageCount;
    internal sealed class SlotValidator
    {
        internal int Delay=16, Rechecks, Rejected;
        private int strikes, quiet;
        internal void Reset() { Delay=16; strikes=quiet=Rechecks=Rejected=0; }
        internal static bool Suspicious(int previousDistance,int zoneDistance)
        {
            return zoneDistance>4 && (previousDistance<=12 || zoneDistance>=24);
        }
        internal void Observe(bool checkedAgain, bool mismatch)
        {
            if(checkedAgain) Rechecks++;
            if(mismatch)
            {
                Rejected++;quiet=0;
                if(++strikes>=2) { Delay=33;strikes=0; }
                return;
            }
            if(++quiet>=128) { quiet=strikes=0; Delay=16; }
        }
    }
    private static readonly SlotValidator validation=new SlotValidator();
    private static readonly int[] firstRead=new int[48], settled=new int[48], previousSlot=new int[48];
    private static bool slotsKnown;
    private static string lastSpeed;
    private static double lastRowInset,lastColumnInset;
    private static int Distance(int[] a,int i,int[] b,int j)
    {
        return Math.Max(Math.Abs(a[i]-b[j]),Math.Max(Math.Abs(a[i+1]-b[j+1]),Math.Abs(a[i+2]-b[j+2])));
    }
    private static void ReadSlots(int count,int[] dest)
    {
        for(int s=0;s<count;s++)
        {
            Marshal.Copy(emptyColor,0,_colBuf,256);
            if(_pix(s,_colBuf)<0)throw new InvalidOperationException("Color unavailable");
            for(int c=0;c<3;c++)dest[3*s+c]=ClampByte(Marshal.ReadInt32(_colBuf,4*c)>>2);
        }
    }
    private static void PpiVeFrame()
    {
        var config = tuning;
        int n = config.Fallback;
        bool adaptive=config.SamplerSpeed=="adaptive";
        if(sampledZones!=n || lastSpeed!=config.SamplerSpeed || lastRowInset!=Rows.Inset || lastColumnInset!=Columns.Inset)
            fallbackInitialized=false;
        if(!fallbackInitialized)
        {
            slotsKnown=false;
            validation.Reset();
            lastSpeed=config.SamplerSpeed;
            lastRowInset=Rows.Inset;lastColumnInset=Columns.Inset;
        }
        int[] indices = n==4 ? FourSpots : n==8 ? EightSpots : null;
        int[] counts = n==4 ? FourRegions : n==8 ? EightRegions : FullRegions;
        var order = SamplerOrder(n, config.InterleaveSampler != false);
        int coverage = config.InterleaveSampler != false ? 4 : n == 16 ? 14 : n - n/4 + 1;
        long start = checkSampler ? Stopwatch.GetTimestamp() : 0;
        var rgb = fallbackRgb;
        for (int base_ = 0; base_ < n; base_ += _slots)
        {
            int cnt = Math.Min(_slots, n - base_);
            for (int s = 0; s < cnt; s++)
            {
                int region = order[base_ + s];
                var spot = SpotFrac[indices == null ? region : indices[region]];
                int x = (int)((Columns.Inset + spot[0] * (1 - 2 * Columns.Inset)) * _fullW);
                int y = (int)((Rows.Inset + spot[1] * (1 - 2 * Rows.Inset)) * _fullH);
                if (_pos(s, x, y) < 0) throw new InvalidOperationException("Position unavailable");
            }
            int safe=Math.Max(33,_sleepMs);
            int wait=adaptive ? (!fallbackInitialized || !slotsKnown || validation.Delay==33 ? safe : 16) : config.SamplerDelay(_sleepMs);
            System.Threading.Thread.Sleep(wait);
            ReadSlots(cnt,firstRead);
            bool retry=false, mismatch=false;
            if(adaptive && wait<safe)
            {
                for(int s=0;s<cnt;s++)
                    retry |= SlotValidator.Suspicious(Distance(firstRead,3*s,previousSlot,3*s),
                        Distance(firstRead,3*s,rgb,3*order[base_+s]));
            }
            if(retry)
            {
                System.Threading.Thread.Sleep(safe-wait);
                ReadSlots(cnt,settled);
                for(int s=0;s<cnt;s++)mismatch |= Distance(firstRead,3*s,settled,3*s)>8;
            }
            if(adaptive)validation.Observe(retry,mismatch);
            var accepted=retry?settled:firstRead;
            for(int s=0;s<cnt;s++)
            {
                int dest=order[base_+s]*3;
                if(checkSampler && fallbackInitialized)
                {
                    int diff=Distance(accepted,s*3,rgb,dest);
                    checkedZones++;
                    if(diff>10)largeChanges++;
                    largestChange=Math.Max(largestChange,diff);
                }
                Array.Copy(accepted,s*3,rgb,dest,3);
            }
            Array.Copy(accepted,previousSlot,cnt*3);
            slotsKnown=cnt==Math.Min(n,_slots);
            if (base_ + cnt == n || fallbackInitialized) {
                lock (previewSamples)
                {
                    for (int j = 0; j < n * 3; j++) previewSamples[j] = (byte)rgb[j];
                    previewSampleCount = n;
                    previewSampler = true;
                }
                var mapped = MapRegions(rgb, counts, config.InterpolateSampler, samplerPixels);
                if(config.SampleMode=="side") ApplySides(mapped);
                if(config.SampleMode=="accent" || config.SampleMode=="highlight")
                    SelectSideSamples(mapped, config.SampleMode=="accent");
                Publish(mapped);
                if (checkSampler && fallbackInitialized && base_ < coverage && base_ + cnt >= coverage)
                {
                    edgeCoverageMs += (Stopwatch.GetTimestamp() - start) * 1000.0 / Stopwatch.Frequency;
                    edgeCoverageCount++;
                }
            }
        }
        sampledZones = n;
        fallbackInitialized = true;

    }

    internal static byte[] MapRegions(int[] rgb, int[] spotN, bool interpolate, byte[] destination = null)
    {
        // Map the measured regions to their physical edge in strip order.
        var leds = destination ?? new byte[LedCount * 3];
        var counts = SideLengths;
        int sp = 0, li = 0;
        for (int e = 0; e < 4; e++)
        {
            for (int i = 0; i < counts[e]; i++)
            {
                int si = sp + Math.Min(spotN[e] - 1, i * spotN[e] / counts[e]);
                double position = interpolate ? Math.Max(0, Math.Min(spotN[e] - 1,
                    (i + 0.5) * spotN[e] / counts[e] - 0.5)) : si - sp;
                int first = sp + (int)position;
                int second = Math.Min(sp + spotN[e] - 1, first + 1);
                double mix = position - (int)position;
                for (int channel = 0; channel < 3; channel++)
                    leds[li * 3 + channel] = (byte)Math.Round(rgb[first * 3 + channel] * (1 - mix) +
                        rgb[second * 3 + channel] * mix);
                li++;
            }
            sp += spotN[e];
        }
        return leds;
    }

    private const int LedCount = TopN + RightN + BottomN + LeftN;
    private const int TopN = 172, RightN = 97, BottomN = 172, LeftN = 97;

    private static volatile string frameStatus;
    private static uint pictureSignature;
    private static int pictureWidth, pictureHeight;
    private static int zoneSampleFrame;
    private static double inputChroma, averagedChroma;
    private static double planeMilliseconds, procMilliseconds;

    private static bool TryReadSourceType(out int source)
    {
        source=0;
        try { return VconfGetInt("memory/system/source_type",out source)==0 && source>=0; }
        catch { return false; }
    }

    private static readonly BlackBarAxis PictureRows = new BlackBarAxis();
    private static readonly BlackBarAxis PictureColumns = new BlackBarAxis();
    private static string dataDir = AppContext.BaseDirectory;
    private static long previewFrameCounter = 0;

    internal sealed class PictureBorder
    {
        private int candidate, votes;
        public int Inset { get; private set; }
        public int Near, Far, EdgeY;

        public void Reset() { candidate = votes = Inset = 0; }

        // Scan each edge independently. Downscaling and uneven scene lighting
        // can put the first visible line at different depths on opposite sides.
        private static unsafe int Boundary(byte* edge, int step, int across, int pitch, int length, out int black)
        {
            int sum = 0;
            for (int i = 1; i <= 15; i++) sum += edge[(i * across / 16) * pitch];
            black = sum / 15;
            int threshold = Math.Max(24, Math.Min(36, black + 6));
            int run = 0;
            for (int depth = 0; depth < length / 4; depth++)
            {
                int bright = 0;
                for (int i = 1; i <= 15 && bright < 4; i++)
                    if (edge[depth * step + (i * across / 16) * pitch] > threshold) bright++;
                run = bright >= 4 ? run + 1 : 0;
                if (run == 2) return depth - 1;
            }
            return -1;
        }

        public unsafe void Scan(byte* luma, int stride, int length, int across, bool rows)
        {
            int step = rows ? stride : 1, pitch = rows ? 1 : stride;
            int nearY, farY;
            Near = Boundary(luma, step, across, pitch, length, out nearY);
            Far = Boundary(luma + (length - 1) * step, -step, across, pitch, length, out farY);
            EdgeY = Math.Max(nearY, farY);
            int observed = Math.Min(Near, Far);
            if (Near <= 1 && Near >= 0 || Far <= 1 && Far >= 0) observed = 0;
            else if (observed < 0 || Math.Abs(Near - Far) > Math.Max(4, length / 50))
            {
                votes = 0;
                return;
            }
            else observed = Math.Max(Near, Far);
            if ((observed == 0) != (candidate == 0) || Math.Abs(candidate - observed) > 2)
            {
                candidate = observed;
                votes = 0;
            }
            if (votes < 3 && ++votes == 3) Inset = candidate;
        }
    }

    // Only the native capture owner starts or joins this sampler. It must exit
    // before fallback reuses the Samsung positions and the native RGB buffer.
    internal sealed class Hybrid
    {
        private readonly object gate = new object();
        private readonly int[] recent = new int[12], anchor = new int[12];
        private readonly byte[] output = new byte[LedCount*3];
        private byte[] plane;
        private uint signature;
        private long lastPlane;
        private double insetX, insetY;
        private int planeWidth, planeHeight;
        internal int SceneEpoch { get; private set; }
        private bool primed, corrected;
        private volatile bool stop;
        private System.Threading.Thread thread;
        internal volatile bool Failed;
        internal volatile int Sweeps, Corrections, Rebases;
        internal bool Fresh;
        internal void Native(byte[] pixels, double x, double y, int width, int height, uint frameSignature)
        {
            lock(gate)
            {
                bool moved = x!=insetX || y!=insetY || width!=planeWidth || height!=planeHeight;
                Fresh = plane==null || signature!=frameSignature || moved;
                if (!Fresh && !Failed && (Stopwatch.GetTimestamp()-lastPlane)<Stopwatch.Frequency/4) return;
                if(moved || plane==null || MajorTransition(plane,pixels))
                {
                    primed=false;
                    SceneEpoch++;
                    Rebases++;
                }
                insetX=x; insetY=y;
                planeWidth=width;planeHeight=height;
                lastPlane=Stopwatch.GetTimestamp();
                signature=frameSignature;
                // The capture thread reuses its scratch buffer after this call.
                if(plane==null)plane=new byte[LedCount*3];
                Buffer.BlockCopy(pixels,0,plane,0,plane.Length);
                if (primed) Array.Copy(recent,anchor,12);
                corrected=false;
                Publish(pixels);
            }
        }
        internal void Start()
        {
            if(thread!=null)return;
            thread=new System.Threading.Thread(Run){IsBackground=true};
            thread.Start();
        }
        // A two-pair sweep can span multiple ordinary frames. Only a rebase
        // invalidates its coordinates or scene. Fuse against the latest plane.
        internal void CompleteSweep(int epoch,int[] rgb,string mode)
        {
            lock(gate)
            {
                if(stop || epoch!=SceneEpoch || plane==null ||
                   Stopwatch.GetTimestamp()-lastPlane>Stopwatch.Frequency/4)return;
                Sweeps++;
                Array.Copy(rgb,recent,12);
                if(!primed)
                {
                    Array.Copy(rgb,anchor,12);
                    primed=true;
                    return;
                }
                bool changed=Fuse(plane,anchor,rgb,output,mode);
                if(changed || corrected) Publish(changed?output:plane);
                if(changed)Corrections++;
                corrected=changed;
            }
        }
        internal void Stop()
        {
            stop=true;
            if(thread!=null) thread.Join();
        }
        private void Run()
        {
            var rgb=new int[12];
            try {
                while(!stop)
                {
                    int epoch;
                    double x,y;
                    lock(gate){epoch=SceneEpoch;x=insetX;y=insetY;}
                    for(int pair=0;pair<2;pair++)
                    {
                        for(int slot=0;slot<2;slot++)
                        {
                            int edge=pair+2*slot;
                            var spot=SpotFrac[FourSpots[edge]];
                            int px=(int)((x+spot[0]*(1-2*x))*_fullW);
                            int py=(int)((y+spot[1]*(1-2*y))*_fullH);
                            if(_pos(slot,px,py)<0) throw new InvalidOperationException("position");
                        }
                        System.Threading.Thread.Sleep(tuning.SamplerDelay(_sleepMs));
                        if(stop)return;
                        for(int slot=0;slot<2;slot++)
                        {
                            Marshal.Copy(emptyColor,0,_colBuf,256);
                            if(_pix(slot,_colBuf)<0) throw new InvalidOperationException("pixel");
                            for(int c=0;c<3;c++)
                                rgb[(pair+2*slot)*3+c]=ClampByte(Marshal.ReadInt32(_colBuf,4*c)>>2);
                        }
                    }
                    CompleteSweep(epoch,rgb,tuning.SampleMode);
                }
            } catch(InvalidOperationException) {
                lock(gate){Failed=true;if(!stop)Publish(plane);}
            }
        }
    }

    // Use differences within one sensor's color space, never its absolute
    // brightness as a substitute for the native HDR/SDR conversion.
    internal static bool MajorTransition(byte[] previous,byte[] next)
    {
        int changed=0;
        for(int i=0;i<next.Length;i+=3)
        {
            int delta=Math.Max(Math.Abs(next[i]-previous[i]),
                Math.Max(Math.Abs(next[i+1]-previous[i+1]),Math.Abs(next[i+2]-previous[i+2])));
            if(delta>=40 && ++changed*8>=LedCount)return true;
        }
        return false;
    }

    internal static bool Fuse(byte[] baseline,int[] anchor,int[] rgb,byte[] output,string mode)
    {
        bool changed=false;
        Buffer.BlockCopy(baseline,0,output,0,baseline.Length);
        // A flash at one probe must not drive the strip. Taper the entire
        // RGB correction together so extreme deltas cannot introduce a tint.
        int peak=0;
        for(int j=0;j<12;j++)peak=Math.Max(peak,Math.Abs(rgb[j]-anchor[j]));
        if(peak>=120)return false;
        double trust=Math.Min(1,(120-peak)/56.0);
        for(int c=0;c<3;c++)
        {
            // Third strongest same-direction change controls the spatial
            // reach continuously. One noisy point cannot switch entire edges.
            int low=255, secondLow=255, high=-255, secondHigh=-255;
            for(int j=c;j<12;j+=3)
            {
                int d=rgb[j]-anchor[j];
                if(d<low){secondLow=low;low=d;} else secondLow=Math.Min(secondLow,d);
                if(d>high){secondHigh=high;high=d;} else secondHigh=Math.Max(secondHigh,d);
            }
            int first=0;
            for(int e=0;e<4;e++)
            {
                int length=SideLengths[e];
                int delta=rgb[3*e+c]-anchor[3*e+c];
                int support=delta>0?secondLow:-secondHigh;
                double confidence=Math.Min(1,Math.Max(0,(support-12)/64.0));
                int magnitude=Math.Max(0,Math.Abs(delta)-12);
                double step=Math.Sign(delta)*Math.Min(16,magnitude*0.25)*trust;
                if(magnitude>0)
                {
                    for(int i=0;i<length;i++)
                    {
                        double local=mode=="side"?0:Math.Max(0,1-4*Math.Abs((i+.5)/length-.5));
                        double weight=local+(1-local)*confidence;
                        int k=3*(first+i)+c;
                        output[k]=(byte)ClampByte(baseline[k]+(int)Math.Round(step*weight));
                        changed|=output[k]!=baseline[k];
                    }
                }
                first+=length;
            }
        }
        return changed;
    }

    private static Hybrid hybrid;
    private static void EndHybrid()
    {
        if(hybrid!=null){hybrid.Stop();hybrid=null;}
    }
    private static void PublishNative(byte[] pixels, int left, int top)
    {
        if(hybrid==null)Publish(pixels);
        else
        {
            hybrid.Native(pixels,(double)left/pictureWidth,(double)top/pictureHeight,
                pictureWidth,pictureHeight,pictureSignature);
            hybrid.Start();
        }
    }

    // Clockwise coordinates along each cropped edge. Three rows spaced six
    // pixels apart let us follow slanted boundaries without a second capture.
    internal sealed class EdgeProjection
    {
        internal struct Color
        {
            internal int Y,U,V;
            internal int Signal { get { return Y-16+Math.Abs(U-128)+Math.Abs(V-128); } }
            internal int Difference(Color other)
            {
                return Math.Abs(Y-other.Y)+Math.Abs(U-other.U)+Math.Abs(V-other.V);
            }
        }
        readonly Color[] rows = new Color[960*3];
        int length;
        internal unsafe void Load(byte* y,byte* uv,int stride,int chromaStride,
                                  int left,int top,int width,int height,int side)
        {
            length = side%2==0 ? width : height;
            for(int row=0;row<3;row++)
            {
                int depth=1+6*row;
                for(int i=0;i<length;i++)
                {
                    int x=left+(side==0?i:side==1?width-1-depth:side==2?width-1-i:depth);
                    int py=top+(side==0?depth:side==1?i:side==2?height-1-depth:height-1-i);
                    int c=py/2*chromaStride+(x & ~1);
                    rows[row*length+i]=new Color {Y=y[py*stride+x],U=uv[c],V=uv[c+1]};
                }
            }
        }
        int Clamp(int i) { return Math.Max(0,Math.Min(length-1,i)); }
        internal int Project(int pos,int distance)
        {
            if(distance==0)return pos;
            int best=0, shift=0, baseline=0;
            // Require a better match than the straight edge. Penalize large
            // offsets so flat areas and repeating textures prefer no shift.
            for(int s=-6;s<=6;s+=2)
            {
                int cost=Math.Abs(s)*6;
                for(int j=-distance-4;j<=distance+4;j+=2)
                {
                    int x=pos+j;
                    if(x<0 || x>=length)continue;
                    Color a=rows[x];
                    cost+=a.Difference(rows[length+Clamp(x+s)])+
                          a.Difference(rows[2*length+Clamp(x+2*s)]);
                }
                if(s==0)baseline=cost;
                if(s==-6 || cost<best){best=cost;shift=s;}
            }
            if(shift==0 || baseline<48)return pos;
            double confidence=Math.Min(1,2.0*(baseline-best)/baseline);
            return Clamp(pos+(int)Math.Floor(shift*distance*confidence/6+0.5));
        }
        internal Color Sample(int pos,Tuning t)
        {
            int center=Project(pos,t.ExtensionDistance);
            Color a=rows[center];
            // Trim only toward near-black background. Clamp at corners and
            // keep the core of details narrower than the compensation span.
            int span=t.Footprint;
            if(span>0 && a.Signal>24){
                int left=0,right=0;
                for(int i=1;i<=2*span+6;i++){
                    if(left==0 && rows[Clamp(center-i)].Signal<=14)left=i;
                    if(right==0 && rows[Clamp(center+i)].Signal<=14)right=i;
                }
                int limit=2*span+7;
                if(left==0)left=limit;
                if(right==0)right=limit;
                int trim=Math.Min(span,(left+right-1-6)/2);
                if(Math.Min(left,right)<=trim && center>=3 && center<length-3)
                    return new Color {Y=16,U=128,V=128};
            }
            int radius=(t.LightDiffusion*18+50)/100;
            if(radius==0)return a;
            double y=0,u=0,v=0,total=0;
            for(int k=-radius;k<=radius;k++)
            {
                Color b=rows[Clamp(center+k)];
                double weight=(radius+1-Math.Abs(k))*(1-t.EdgeDefinition*0.01*Math.Min(1,a.Difference(b)/96.0));
                total+=weight;y+=b.Y*weight;u+=b.U*weight;v+=b.V*weight;
            }
            return new Color {Y=(int)(y/total+0.5),U=(int)(u/total+0.5),V=(int)(v/total+0.5)};
        }
    }
    static readonly EdgeProjection projection=new EdgeProjection();

    // Single picture worker. Publish copies before returning, including Hybrid.
    static readonly byte[] zoneColors=new byte[LedCount*3], nativePixels=new byte[LedCount*3];
    static readonly int[] sampleY=new int[4],sampleU=new int[4],sampleV=new int[4];
    static string planeLabel;
    static string planeApiUsed;
    private static byte[] screenPreviewBuf;
    private static byte[] hdrPreviewLut;
    private static int hdrPreviewLutRef = -1;
    private static long lastScreenPreviewCheckTicks, lastScreenPreviewWriteTicks;
    private static bool screenPreviewWanted;

    private static byte[] GetHdrPreviewLut(int referenceNits)
    {
        if (hdrPreviewLut != null && hdrPreviewLutRef == referenceNits) return hdrPreviewLut;
        var lut = new byte[256];
        double refNits = Math.Max(1.0, referenceNits);
        for (int i = 0; i < 256; i++)
        {
            double lin = TizenAmbilight.VideoPlaneCapture.PqNits(i) / refNits;
            double mapped = lin <= 0.8 ? lin : (1.0 - 0.04 / (lin - 0.6));
            if (mapped < 0.0) mapped = 0.0;
            if (mapped > 1.0) mapped = 1.0;
            lut[i] = (byte)Math.Max(0, Math.Min(255, (int)Math.Round(255.0 * Math.Pow(mapped, 1.0 / 2.4))));
        }
        hdrPreviewLut = lut;
        hdrPreviewLutRef = referenceNits;
        return lut;
    }

    private static bool UseDisplayFrame(string api, bool tvHdr, string setting)
    {
        return tvHdr && setting == "auto" && (api == "screen" || api == "screen_video");
    }

    // The fast paths on this TV return display-mapped codes during HDR playback.
    // Inputs are sums of four samples, with chroma centered at zero. Neutral
    // highlights measured near Y=216, Cb=132, Cr=118 on both fast paths.
    private static void DecodeDisplayFrame(int y, int cb, int cr, out byte r, out byte g, out byte b)
    {
        // Correct only the measured cool shift. Fade out toward saturated colors,
        // and leave an already neutral UI white and warm tones alone.
        if (y > 256 && cr < 0 && cb >= 0 && cb < 64 && cr > -88)
        {
            int distance = Math.Abs(5 * cb + 2 * cr);
            int strength = Math.Min(256, Math.Min(y - 256, Math.Min((64 - cb) * 8, (88 + cr) * 8)));
            strength = Math.Min(strength, Math.Max(0, (144 - distance) * 3));
            cb -= (Math.Min(cb, 20) * strength + 128) >> 8;
            cr += (Math.Min(-cr, 40) * strength + 128) >> 8;
        }
        int l = y * 256;
        r = Channel(l + 403 * cr);
        g = Channel(l - 48 * cb - 120 * cr);
        b = Channel(l + 475 * cb);
    }

    private static unsafe void MaybeWriteScreenPreview(byte* luma, byte* chroma, int yStride, int cStride, int w, int h, bool displayFrame)
    {
        if (String.IsNullOrEmpty(statusDir) || w <= 0 || h <= 0) return;
        long now = Stopwatch.GetTimestamp();
        if (now - lastScreenPreviewCheckTicks >= Stopwatch.Frequency / 4)
        {
            lastScreenPreviewCheckTicks = now;
            screenPreviewWanted = false;
            try
            {
                string marker = Path.Combine(statusDir, "screen-preview");
                if (File.Exists(marker) && (DateTime.UtcNow - File.GetLastWriteTimeUtc(marker)).TotalSeconds <= 4.0)
                    screenPreviewWanted = true;
            }
            catch {}
        }
        if (!screenPreviewWanted) return;
        int pixels = w * h;
        long minInterval = pixels > 250000 ? Stopwatch.Frequency / 10 : pixels > 60000 ? Stopwatch.Frequency / 15 : Stopwatch.Frequency / 20;
        if (now - lastScreenPreviewWriteTicks < minInterval) return;
        lastScreenPreviewWriteTicks = now;

        int needed = 4 + pixels * 3;
        if (screenPreviewBuf == null || screenPreviewBuf.Length != needed)
            screenPreviewBuf = new byte[needed];

        screenPreviewBuf[0] = (byte)(w & 0xFF);
        screenPreviewBuf[1] = (byte)(w >> 8);
        screenPreviewBuf[2] = (byte)(h & 0xFF);
        screenPreviewBuf[3] = (byte)(h >> 8);
        int dst = 4;
        if (hdr && !displayFrame)
        {
            byte[] lut = GetHdrPreviewLut(tuning.Reference);
            for (int py = 0; py < h; py++)
            {
                byte* yRow = luma + py * yStride;
                byte* cRow = chroma + (py >> 1) * cStride;
                for (int px = 0; px < w; px++)
                {
                    int yv = yRow[px];
                    int uv = px & ~1;
                    int yy = yv <= 16 ? 0 : yv >= 235 ? 255 : ((yv - 16) * 255) / 219;
                    int cb = ((cRow[uv] - 128) * 255) / 224;
                    int cr = ((cRow[uv + 1] - 128) * 255) / 224;
                    int r0 = yy + ((377 * cr) >> 8);
                    int g0 = yy - ((42 * cb + 146 * cr) >> 8);
                    int b0 = yy + ((482 * cb) >> 8);
                    screenPreviewBuf[dst] = lut[r0 < 0 ? 0 : r0 > 255 ? 255 : r0];
                    screenPreviewBuf[dst + 1] = lut[g0 < 0 ? 0 : g0 > 255 ? 255 : g0];
                    screenPreviewBuf[dst + 2] = lut[b0 < 0 ? 0 : b0 > 255 ? 255 : b0];
                    dst += 3;
                }
            }
        }
        else
        {
            for (int py = 0; py < h; py++)
            {
                byte* yRow = luma + py * yStride;
                byte* cRow = chroma + (py >> 1) * cStride;
                for (int px = 0; px < w; px++)
                {
                    int uv = px & ~1;
                    if (displayFrame)
                    {
                        DecodeDisplayFrame(yRow[px] * 4, cRow[uv] * 4 - 512, cRow[uv + 1] * 4 - 512,
                            out screenPreviewBuf[dst], out screenPreviewBuf[dst+1], out screenPreviewBuf[dst+2]);
                        dst += 3;
                        continue;
                    }
                    int l = 298 * (yRow[px] * 4 - 64);
                    int cb = cRow[uv] * 4 - 512;
                    int cr = cRow[uv + 1] * 4 - 512;
                    screenPreviewBuf[dst] = Channel(l + 459 * cr);
                    screenPreviewBuf[dst + 1] = Channel(l - 55 * cb - 136 * cr);
                    screenPreviewBuf[dst + 2] = Channel(l + 541 * cb);
                    dst += 3;
                }
            }
        }
        WriteRuntimeBytes(statusDir, "screen.rgb", screenPreviewBuf);
    }

    // Only the capture owner updates the outage latch and cooldown. The background
    // task returns its result here so it never touches native capture state.
    private sealed class ScreenRecoveryGate
    {
        private long nextAllowed;
        private bool attempted;
        internal bool Observe(int? rc, bool enabled, long nowMs)
        {
            if (rc == 0) attempted = false;
            if (!enabled || rc != -2 || attempted || nowMs < nextAllowed) return false;
            attempted = true;
            nextAllowed = nowMs + 60000;
            return true;
        }
    }
    private static readonly ScreenRecoveryGate screenGate = new ScreenRecoveryGate();
    private static readonly Stopwatch screenClock = Stopwatch.StartNew();
    private static System.Threading.Tasks.Task<int> screenMenu;

    // Use the same Settings app as the remote. Never send Back to another app
    // or dismiss a menu that was already in the foreground.
    private const string SettingsCycle = @"
focus(){
    pid=$(/usr/bin/aul_window get_focused_pid | sed -n 's/.*result: //p')
    case ""$pid"" in ''|*[!0-9]*) return 1;; esac
    /usr/bin/readlink /proc/$pid/exe
}
menu=/usr/apps/org.tizen.menu/bin/menu
before=$(focus) || exit 2
case ""$before"" in ""$menu""|*/com.samsung.tv.coba.setting*/bin/*|*/org.tizen.menu/*) exit 2;; esac
[ -x /usr/bin/input_keyevent ] || exit 3
/usr/bin/app_launcher -s org.tizen.menu || exit 3
for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16; do
    current=$(focus)
    if [ ""$current"" = ""$menu"" ]; then
        /usr/bin/input_keyevent XF86Back || exit 4
        for j in 1 2 3 4 5 6 7 8 9 10; do
            sleep 0.04
            current=$(focus)
            [ -n ""$current"" ] && [ ""$current"" != ""$menu"" ] && exit 0
        done
        exit 5
    fi
    sleep 0.03
done
exit 6
";

    private static int CycleScreenSettings()
    {
        try
        {
            using (var p = Process.Start(new ProcessStartInfo {
                FileName="/bin/sh", Arguments="-s", UseShellExecute=false,
                RedirectStandardInput=true, CreateNoWindow=true
            }))
            {
                p.StandardInput.Write(SettingsCycle);
                p.StandardInput.Close();
                if (p.WaitForExit(5000)) return p.ExitCode;
                p.Kill();
            }
        }
        catch (Exception ex) { RecordLifecycle("Settings recovery unavailable: " + ex.Message); }
        return -1;
    }

    private static unsafe bool ReadPlane()
    {
        var config = tuning;
        config.ParseCaptureResolution(out int reqW, out int reqH);
        if (screenMenu != null && screenMenu.IsCompleted)
        {
            int result = screenMenu.Result;
            screenMenu = null;
            RecordLifecycle(result == 0 ? "Settings closed, retrying Fast capture" :
                "Settings recovery skipped or incomplete, status " + result);
            if (result == 0) TizenAmbilight.VideoPlaneCapture.RetryScreenAfterMenu();
        }
        var frame = TizenAmbilight.VideoPlaneCapture.Capture(config.CaptureApi, reqW, reqH);
        if (screenGate.Observe(frame.ScreenRc, config.AutoScreenRecovery && screenMenu == null &&
            (config.CaptureApi == "screen" || config.CaptureApi == "screen_video"), screenClock.ElapsedMilliseconds))
        {
            RecordLifecycle(config.CaptureApi + " rc=-2, opening Samsung Settings");
            screenMenu = System.Threading.Tasks.Task.Run(CycleScreenSettings);
        }
        planeMilliseconds += frame.CaptureMs;
        if (!frame.HasFrame || frame.RetWidth < 120 || frame.RetHeight < 64 || frame.RetWidth > 960 || frame.RetHeight > 576)
        {
            frameStatus = frame.Status;
            return false;
        }
        long procStart = Stopwatch.GetTimestamp();
        if (planeLabel == null || pictureWidth != frame.W || pictureHeight != frame.H || planeApiUsed != frame.ApiUsed)
        {
            planeLabel = frame.W + "x" + frame.H + " video plane (" + frame.ApiUsed + ")";
            planeApiUsed = frame.ApiUsed;
            pictureWidth = frame.W;
            pictureHeight = frame.H;
            PictureRows.Reset();
            PictureColumns.Reset();
        }
        byte* luma = (byte*)TizenAmbilight.VideoPlaneCapture.LumaBuffer.ToPointer();
        byte* chroma = (byte*)TizenAmbilight.VideoPlaneCapture.ChromaBuffer.ToPointer();
        int yStride = frame.YStride, cStride = frame.CStride;
        int picW = pictureWidth, picH = pictureHeight;
        bool cropRows = config.Bars;
        bool cropColumns = config.Bars;
        if (cropRows) PictureRows.Scan(luma, yStride, picH, picW, true);
        else PictureRows.Reset();
        if (cropColumns) PictureColumns.Scan(luma, yStride, picW, picH, false);
        else PictureColumns.Reset();
        int left = cropColumns ? Math.Min(PictureColumns.Inset, picW / 4) : 0;
        int top = cropRows ? Math.Min(PictureRows.Inset, picH / 4) : 0;
        int width = picW - 2 * left, height = picH - 2 * top;
        uint fingerprint = 2166136261;
        int yLimit = yStride * frame.H, cLimit = cStride * frame.H / 2;
        for (int j=0;j<yLimit;j+=251)
            fingerprint = unchecked((fingerprint ^ luma[j])*16777619);
        for (int j=0;j<cLimit;j+=251)
            fingerprint = unchecked((fingerprint ^ chroma[j])*16777619);
        pictureSignature = fingerprint;
        bool measure = (++zoneSampleFrame % 32 == 0);
        int effectiveZones = config.EffectiveZones;
        var pixels = nativePixels;
        string sampleMode = config.SampleMode;
        bool extend = sampleMode == "extension";
        int mode = sampleMode == "average" ? 0 : sampleMode == "accent" ? 1 : sampleMode == "highlight" ? 2 :
            sampleMode == "inner" ? 3 : sampleMode == "median" ? 4 : sampleMode == "weighted" ? 5 : 6;
        int loadedSide=-1;
        double depthScaleH = picH / 540.0;
        double depthScaleV = picW / 960.0;
        int dH1 = (int)(config.Depth * depthScaleH * 0.25 + 0.5);
        int dH2 = (int)(config.Depth * depthScaleH * 0.50 + 0.5);
        int dH3 = (int)(config.Depth * depthScaleH * 0.75 + 0.5);
        int dV1 = (int)(config.Depth * depthScaleV * 0.25 + 0.5);
        int dV2 = (int)(config.Depth * depthScaleV * 0.50 + 0.5);
        int dV3 = (int)(config.Depth * depthScaleV * 0.75 + 0.5);
        bool displayFrame = UseDisplayFrame(frame.ApiUsed, hdr, config.Hdr);
        double[] scaledNits = hdr && !displayFrame ? TizenAmbilight.VideoPlaneCapture.GetScaledNits() : null;
        int prevX = -1, prevY = -1, prevDx = 0, prevDy = 0;
        int prevLum = -1, prevU = -1, prevV = -1;
        int maxX = picW - 1, maxY = picH - 1;

        for (int zone = 0; zone < effectiveZones; zone++)
        {
            int i = zone * LedCount / effectiveZones;
            bool horizontal = i < TopN || (i >= TopN + RightN && i < LedCount - LeftN);
            int x, y, dx = 0, dy = 0;
            if (i < TopN) { x = left + (2*i+1)*width/(2*TopN); y = top+1; dy = 1; }
            else if (i < TopN+RightN) { y = top+(2*(i-TopN)+1)*height/(2*RightN); x = left+width-2; dx = -1; }
            else if (horizontal) { x = left+width-1-(2*(i-TopN-RightN)+1)*width/(2*BottomN); y = top+height-2; dy = -1; }
            else { y = top+height-1-(2*(i-LedCount+LeftN)+1)*height/(2*LeftN); x = left+1; dx = 1; }
            if (!extend && !measure && zone > 0 && x == prevX && y == prevY && dx == prevDx && dy == prevDy)
            {
                zoneColors[3*zone] = zoneColors[3*(zone-1)];
                zoneColors[3*zone+1] = zoneColors[3*(zone-1)+1];
                zoneColors[3*zone+2] = zoneColors[3*(zone-1)+2];
                continue;
            }
            prevX = x; prevY = y; prevDx = dx; prevDy = dy;
            int lum=0, u=0, v=0;
            if(extend)
            {
                int side=horizontal?(dy>0?0:2):(dx<0?1:3);
                if(loadedSide!=side)
                {
                    projection.Load(luma,chroma,yStride,cStride,left,top,width,height,side);
                    loadedSide=side;
                }
                int pos=side==0?x-left:side==1?y-top:side==2?left+width-1-x:top+height-1-y;
                var color=projection.Sample(pos,config);
                lum=4*color.Y;u=4*color.U;v=4*color.V;
            }
            else
            {
                int d1 = horizontal ? dH1 : dV1;
                int d2 = horizontal ? dH2 : dV2;
                int d3 = horizontal ? dH3 : dV3;
                int px0 = x < 0 ? 0 : (x > maxX ? maxX : x);
                int py0 = y < 0 ? 0 : (y > maxY ? maxY : y);
                int uv0 = (py0 >> 1) * cStride + (px0 & ~1);
                int y0 = luma[py0 * yStride + px0], u0 = chroma[uv0], v0 = chroma[uv0 + 1];

                int px1 = x + dx * d1; if (px1 < 0) px1 = 0; else if (px1 > maxX) px1 = maxX;
                int py1 = y + dy * d1; if (py1 < 0) py1 = 0; else if (py1 > maxY) py1 = maxY;
                int uv1 = (py1 >> 1) * cStride + (px1 & ~1);
                int y1 = luma[py1 * yStride + px1], u1 = chroma[uv1], v1 = chroma[uv1 + 1];

                int px2 = x + dx * d2; if (px2 < 0) px2 = 0; else if (px2 > maxX) px2 = maxX;
                int py2 = y + dy * d2; if (py2 < 0) py2 = 0; else if (py2 > maxY) py2 = maxY;
                int uv2 = (py2 >> 1) * cStride + (px2 & ~1);
                int y2 = luma[py2 * yStride + px2], u2 = chroma[uv2], v2 = chroma[uv2 + 1];

                int px3 = x + dx * d3; if (px3 < 0) px3 = 0; else if (px3 > maxX) px3 = maxX;
                int py3 = y + dy * d3; if (py3 < 0) py3 = 0; else if (py3 > maxY) py3 = maxY;
                int uv3 = (py3 >> 1) * cStride + (px3 & ~1);
                int y3 = luma[py3 * yStride + px3], u3 = chroma[uv3], v3 = chroma[uv3 + 1];

                if (measure)
                {
                    inputChroma += Math.Sqrt((u0-128)*(u0-128)+(v0-128)*(v0-128))
                                 + Math.Sqrt((u1-128)*(u1-128)+(v1-128)*(v1-128))
                                 + Math.Sqrt((u2-128)*(u2-128)+(v2-128)*(v2-128))
                                 + Math.Sqrt((u3-128)*(u3-128)+(v3-128)*(v3-128));
                }
                Aggregate4(mode, y0, y1, y2, y3, u0, u1, u2, u3, v0, v1, v2, v3, out lum, out u, out v);
            }
            int cb=u-512, cr=v-512;
            if (measure && !extend) averagedChroma += Math.Sqrt(cb*cb+cr*cr);
            if (zone > 0 && lum == prevLum && u == prevU && v == prevV)
            {
                zoneColors[3*zone] = zoneColors[3*(zone-1)];
                zoneColors[3*zone+1] = zoneColors[3*(zone-1)+1];
                zoneColors[3*zone+2] = zoneColors[3*(zone-1)+2];
                continue;
            }
            prevLum = lum; prevU = u; prevV = v;
            if (displayFrame)
            {
                DecodeDisplayFrame(lum, cb, cr, out zoneColors[3*zone], out zoneColors[3*zone+1], out zoneColors[3*zone+2]);
            }
            else if (hdr)
            {
                // The reference patches established limited-range codes on this TV.
                int yy = lum <= 64 ? 0 : (lum >= 940 ? 255 : ((lum - 64) * 255 + 438) / 876);
                int uu = 128 + (cb >= 0 ? (cb * 255 + 448) / 896 : (cb * 255 - 448) / 896);
                int vv = 128 + (cr >= 0 ? (cr * 255 + 448) / 896 : (cr * 255 - 448) / 896);
                TizenAmbilight.VideoPlaneCapture.HdrYuvToRgbFast(yy, uu, vv, scaledNits,
                    out zoneColors[3*zone], out zoneColors[3*zone+1], out zoneColors[3*zone+2]);
            }
            else
            {
                int l=298*(lum-64);
                zoneColors[3*zone]=Channel(l+459*cr);
                zoneColors[3*zone+1]=Channel(l-55*cb-136*cr);
                zoneColors[3*zone+2]=Channel(l+541*cb);
            }
        }
        lock (previewSamples)
        {
            Buffer.BlockCopy(zoneColors, 0, previewSamples, 0, effectiveZones * 3);
            previewSampleCount = effectiveZones;
            previewSampler = false;
        }
        if(effectiveZones==LedCount)pixels=zoneColors;
        else for (int i=0;i<LedCount;i++)
        {
            int src = (i * effectiveZones / LedCount) * 3;
            pixels[3*i]=zoneColors[src];pixels[3*i+1]=zoneColors[src+1];pixels[3*i+2]=zoneColors[src+2];
        }
        if(sampleMode=="side") ApplySides(pixels);
        PublishNative(pixels,left,top);
        MaybeWriteScreenPreview(luma, chroma, yStride, cStride, picW, picH, displayFrame);
        procMilliseconds += (Stopwatch.GetTimestamp() - procStart) * 1000.0 / Stopwatch.Frequency;
        frameStatus=planeLabel;
        return true;
    }

    private static int Spread3(int a, int b, int c)
    {
        int lo = a < b ? a : b; if (c < lo) lo = c;
        int hi = a > b ? a : b; if (c > hi) hi = c;
        return hi - lo;
    }

    private static void Aggregate4(int mode, int y0, int y1, int y2, int y3,
        int u0, int u1, int u2, int u3, int v0, int v1, int v2, int v3,
        out int y, out int u, out int v)
    {
        if (mode == 0)
        {
            // Reject an isolated, differently colored sample only when the other
            // three agree. Keep the ordinary mean for gradients and two-way splits.
            int sumU = u0 + u1 + u2 + u3;
            int sumV = v0 + v1 + v2 + v3;
            int x, z;
            x = (u0 << 2) - sumU; z = (v0 << 2) - sumV;
            if (x * x + z * z >= 9216 && Spread3(u1, u2, u3) <= 12 && Spread3(v1, v2, v3) <= 12)
            {
                y = (4 * (y1 + y2 + y3) + 1) / 3; u = (4 * (sumU - u0) + 1) / 3; v = (4 * (sumV - v0) + 1) / 3; return;
            }
            x = (u1 << 2) - sumU; z = (v1 << 2) - sumV;
            if (x * x + z * z >= 9216 && Spread3(u2, u3, u0) <= 12 && Spread3(v2, v3, v0) <= 12)
            {
                y = (4 * (y2 + y3 + y0) + 1) / 3; u = (4 * (sumU - u1) + 1) / 3; v = (4 * (sumV - v1) + 1) / 3; return;
            }
            x = (u2 << 2) - sumU; z = (v2 << 2) - sumV;
            if (x * x + z * z >= 9216 && Spread3(u3, u0, u1) <= 12 && Spread3(v3, v0, v1) <= 12)
            {
                y = (4 * (y3 + y0 + y1) + 1) / 3; u = (4 * (sumU - u2) + 1) / 3; v = (4 * (sumV - v2) + 1) / 3; return;
            }
            x = (u3 << 2) - sumU; z = (v3 << 2) - sumV;
            if (x * x + z * z >= 9216 && Spread3(u0, u1, u2) <= 12 && Spread3(v0, v1, v2) <= 12)
            {
                y = (4 * (y0 + y1 + y2) + 1) / 3; u = (4 * (sumU - u3) + 1) / 3; v = (4 * (sumV - v3) + 1) / 3; return;
            }
            y = y0 + y1 + y2 + y3; u = sumU; v = sumV; return;
        }
        if (mode == 1 || mode == 2)
        {
            bool accent = mode == 1;
            int s0 = accent ? (u0 - 128) * (u0 - 128) + (v0 - 128) * (v0 - 128) : y0;
            int s1 = accent ? (u1 - 128) * (u1 - 128) + (v1 - 128) * (v1 - 128) : y1;
            int s2 = accent ? (u2 - 128) * (u2 - 128) + (v2 - 128) * (v2 - 128) : y2;
            int s3 = accent ? (u3 - 128) * (u3 - 128) + (v3 - 128) * (v3 - 128) : y3;
            int bestY = y0, bestU = u0, bestV = v0, bestScore = s0;
            if (s1 > bestScore) { bestScore = s1; bestY = y1; bestU = u1; bestV = v1; }
            if (s2 > bestScore) { bestScore = s2; bestY = y2; bestU = u2; bestV = v2; }
            if (s3 > bestScore) { bestScore = s3; bestY = y3; bestU = u3; bestV = v3; }
            y = bestY << 2; u = bestU << 2; v = bestV << 2; return;
        }
        if (mode == 3) { y = y3 << 2; u = u3 << 2; v = v3 << 2; return; }
        if (mode == 4)
        {
            y = Median4(y0, y1, y2, y3) << 2;
            u = Median4(u0, u1, u2, u3) << 2;
            v = Median4(v0, v1, v2, v3) << 2;
            return;
        }
        if (mode == 5)
        {
            y = (y0 * 4 + y1 * 3 + y2 * 2 + y3 + 5) / 10 << 2;
            u = (u0 * 4 + u1 * 3 + u2 * 2 + u3 + 5) / 10 << 2;
            v = (v0 * 4 + v1 * 3 + v2 * 2 + v3 + 5) / 10 << 2;
            return;
        }
        y = y0 + y1 + y2 + y3; u = u0 + u1 + u2 + u3; v = v0 + v1 + v2 + v3;
    }

    private static void AggregateSamples(string sampleMode,int[] ys,int[] us,int[] vs,out int y,out int u,out int v)
    {
        int mode = sampleMode == "average" ? 0 : sampleMode == "accent" ? 1 : sampleMode == "highlight" ? 2 :
            sampleMode == "inner" ? 3 : sampleMode == "median" ? 4 : sampleMode == "weighted" ? 5 : 6;
        Aggregate4(mode, ys[0], ys[1], ys[2], ys[3], us[0], us[1], us[2], us[3], vs[0], vs[1], vs[2], vs[3], out y, out u, out v);
    }
    private static int Median4(int a,int b,int c,int d)
    {
        int low=Math.Min(Math.Min(a,b),Math.Min(c,d));
        int high=Math.Max(Math.Max(a,b),Math.Max(c,d));
        return (a+b+c+d-low-high+1)/2;
    }

    private static readonly int[] SideLengths = { TopN, RightN, BottomN, LeftN };
    // The fallback sampler has one depth per spot. Choose among spots on each side.
    private static void SelectSideSamples(byte[] pixels, bool accent)
    {
        int start = 0;
        foreach (int length in SideLengths) {
            int best = start, bestScore = -1;
            for (int i = start; i < start + length; i++) {
                int r = pixels[3*i], g = pixels[3*i+1], b = pixels[3*i+2];
                int score = accent ? Math.Max(r, Math.Max(g,b)) - Math.Min(r, Math.Min(g,b))
                                   : 54*r + 183*g + 19*b;
                if (score > bestScore) { bestScore = score; best = i; }
            }
            for (int i = start; i < start + length; i++)
                Buffer.BlockCopy(pixels, 3*best, pixels, 3*i, 3);
            start += length;
        }
    }
    private static void ApplySides(byte[] pixels)
    {
        int start = 0;
        foreach (int length in SideLengths) {
            for (int channel = 0; channel < 3; channel++) {
                int total = 0;
                for (int i = start; i < start + length; i++) total += pixels[3*i + channel];
                byte average = (byte)((total + length / 2) / length);
                for (int i = start; i < start + length; i++) pixels[3*i + channel] = average;
            }
            start += length;
        }
    }

    private static byte Channel(int scaled) { return (byte)Math.Max(0,Math.Min(255,(scaled+512)>>10)); }

    // The producer reuses its scratch buffer after publishing. The sender
    // takes a private snapshot under the same lock before applying smoothing.
    private static readonly object pictureLock = new object();
    private static readonly byte[] latestColors = new byte[LedCount * 3];
    private static long lastScanTicks;
    private static long pictureSequence, pictureReadyTicks;
    private static long uniqueFrameSequence;
    private static volatile int meanSendDelayUs;

    private static void Publish(byte[] colors)
    {
        lock (pictureLock)
        {
            Buffer.BlockCopy(colors, 0, latestColors, 0, latestColors.Length);
            pictureReadyTicks = Stopwatch.GetTimestamp();
            pictureSequence++;
            System.Threading.Monitor.Pulse(pictureLock);
        }
    }

    private static void WaitForPicture(long rendered, int timeout)
    {
        lock (pictureLock)
        {
            if (pictureSequence == rendered) System.Threading.Monitor.Wait(pictureLock, timeout);
        }
    }
    private static string statusDir;
    private static DateTime futureHeartbeat;
    private static long futureHeartbeatSeen;

    internal static bool HasCaptureHeartbeat(string dir, DateTime? observedAt = null, long? monotonicNow = null)
    {
        if (String.IsNullOrEmpty(dir)) return false;
        try
        {
            if ((File.GetAttributes(dir) & (FileAttributes.Directory | FileAttributes.ReparsePoint)) != FileAttributes.Directory)
                return false;
            var heartbeat = new FileInfo(Path.Combine(dir, "capture-heartbeat"));
            if (!heartbeat.Exists || (heartbeat.Attributes & (FileAttributes.Directory | FileAttributes.ReparsePoint)) != 0)
                return false;
            DateTime updated = heartbeat.LastWriteTimeUtc;
            double age = ((observedAt ?? DateTime.UtcNow) - updated).TotalSeconds;
            if (age >= 0) return age <= 8;

            // After a backward clock step, give the owner time to renew the
            // heartbeat. An unchanged future timestamp still expires.
            long now = monotonicNow ?? Stopwatch.GetTimestamp();
            if (updated != futureHeartbeat)
            {
                futureHeartbeat = updated;
                futureHeartbeatSeen = now;
            }
            return now - futureHeartbeatSeen <= 8L * Stopwatch.Frequency;
        }
        catch (IOException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
    }

    internal static bool WriteRuntimeFile(string dir, string filename, string content)
    {
        return WriteRuntimeBytes(dir, filename, System.Text.Encoding.UTF8.GetBytes(content ?? ""));
    }
    internal static bool WriteRuntimeBytes(string dir, string filename, byte[] bytes)
    {
        if (String.IsNullOrEmpty(dir) || bytes == null) return false;
        try
        {
            var dirAttrs = System.IO.File.GetAttributes(dir);
            if ((dirAttrs & System.IO.FileAttributes.Directory) == 0 || (dirAttrs & System.IO.FileAttributes.ReparsePoint) != 0)
                return false;
            string target = System.IO.Path.Combine(dir, filename);
            if (System.IO.File.Exists(target) && (System.IO.File.GetAttributes(target) & System.IO.FileAttributes.ReparsePoint) != 0)
                return false;
            string tmp = System.IO.Path.Combine(dir, "." + filename + "." + Guid.NewGuid().ToString("N") + ".tmp");
            try
            {
                using (var fs = new System.IO.FileStream(tmp, System.IO.FileMode.CreateNew, System.IO.FileAccess.Write, System.IO.FileShare.None))
                {
                    fs.Write(bytes, 0, bytes.Length);
                }
                System.IO.File.Move(tmp, target, true);
                return true;
            }
            catch
            {
                try { System.IO.File.Delete(tmp); } catch {}
                return false;
            }
        }
        catch (System.IO.IOException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
    }
    private static void WriteStatus(string status)
    {
        if (String.IsNullOrEmpty(statusDir)) statusDir = AppContext.BaseDirectory;
        WriteRuntimeFile(statusDir, "rate.txt", status);
    }
    private static void WritePreview(string preview)
    {
        if (String.IsNullOrEmpty(statusDir)) statusDir = AppContext.BaseDirectory;
        WriteRuntimeFile(statusDir, "preview.b64", preview);
    }

    private static bool WantsPicture(Tuning config) { return config.Lighting == "screen" || config.Lighting == "screen-audio"; }

    private static volatile bool pictureFrameReady;
    internal static int NativeRetryDelay(int failures, bool samplerWorking)
    {
        if (failures < 3) return 0;
        if (!samplerWorking) return 500;
        return 5000 << Math.Min(2, failures - 3);
    }

    private static readonly object lifecycleLock=new object();
    private static readonly System.Collections.Generic.Queue<string> lifecycle=new System.Collections.Generic.Queue<string>();
    private static readonly int ownerPid=System.Diagnostics.Process.GetCurrentProcess().Id;
    private static void RecordLifecycle(string message)
    {
        if(checkSampler || String.IsNullOrEmpty(statusDir))return;
        lock(lifecycleLock)
        {
            const string file="capture-lifecycle.txt";
            if(lifecycle.Count==0)try{
                var f=new FileInfo(Path.Combine(statusDir,file));
                if(f.Exists && f.Length<32768 && (f.Attributes&FileAttributes.ReparsePoint)==0)
                    foreach(var line in File.ReadAllLines(f.FullName))lifecycle.Enqueue(line);
            }catch(IOException){}catch(UnauthorizedAccessException){}
            while(lifecycle.Count>=64)lifecycle.Dequeue();
            lifecycle.Enqueue(DateTime.UtcNow.ToString("O")+" pid="+ownerPid+" "+message);
            WriteRuntimeFile(statusDir,file,String.Join("\n",lifecycle)+"\n");
        }
    }
    // Observe delivery, not changes in scene brightness or soundtrack volume.
    internal sealed class Gap
    {
        double since=-1;
        bool open;
        internal void Check(double now,bool missing,string label,string reason=null,int threshold=500)
        {
            if(missing && since<0)since=now;
            if(missing && !open && now-since>=threshold){
                open=true;
                RecordLifecycle(label+" started "+reason);
            }
            if(!missing){
                if(open)RecordLifecycle(label+" ended after "+(int)(now-since)+" ms");
                open=false;since=-1;
            }
        }
    }
    private static void ReleasePicture()
    {
        pictureFrameReady=false;
        TizenAmbilight.VideoPlaneCapture.Release();
        RecordLifecycle("picture worker released");
    }
    private static void Capture(Func<bool> wanted)
    {
        RecordLifecycle("picture worker started");
        fallbackInitialized=false;
        try { CaptureLoop(wanted); }
        finally { EndHybrid(); }
    }

    private static void CaptureLoop(Func<bool> wanted)
    {
        bool ppiAvailable = PpiVeInit();
        int scans = 0, planeAttempts = 0, changed = 0, phase = 0;
        string samplerFailure = null;
        bool fallbackLive=false;
        pictureFrameReady = false;

        bool samplerOnly = tuning.Source == "sampler";
        frameStatus = samplerOnly ? "Selected TV sampler" : TizenAmbilight.VideoPlaneCapture.Init();
        bool available = frameStatus == null;
        double deadline = 0;
        var uptime = Stopwatch.StartNew();
        double retryMs = 0, nextHdrRead = 0;
        string previousMode = null;
        bool recoveryWasActive = false, samplerWorking = false;
        string hdrFile = System.IO.Path.Combine(dataDir,"hdr-state");
        recoveryFile = System.IO.Path.Combine(dataDir,"picture-recovery-until");
        bool nativeLive=false;
        int consecutiveFailures = 0, planeErrors = 0, fallbackErrors = 0;
        int sourceType=0, candidateSource=0, candidateVotes=0, nativeReopens=0;
        bool haveSource=!samplerOnly && TryReadSourceType(out sourceType);
        double nextSourcePoll=0, nextInitRetry=0;
        double longestReadMs = 0;
        var window = Stopwatch.StartNew();
        var previous = new byte[LedCount * 3];
        long allocated = 0;
        int measured = 0;
        while (wanted())
        {
            double started = uptime.Elapsed.TotalMilliseconds;
            if(!samplerOnly && started>=nextSourcePoll) {
                int observed;
                if(TryReadSourceType(out observed)) {
                    if(!haveSource) { sourceType=observed; haveSource=true; candidateVotes=0; }
                    else if(observed==sourceType) candidateVotes=0;
                    else if(candidateVotes>0 && observed==candidateSource) {
                        candidateVotes++;
                        if(candidateVotes>=2) {
                            EndHybrid();
                            int previousSource=sourceType;
                            sourceType=observed; candidateVotes=0;
                            frameStatus=TizenAmbilight.VideoPlaneCapture.Reset();
                            available=frameStatus==null;
                            nativeReopens++;
                            RecordLifecycle("input changed, reopened native session");
                            nextInitRetry=started+5000;
                            consecutiveFailures=0; fallbackInitialized=false; retryMs=0;
                            Console.WriteLine("TV source changed "+previousSource+" -> "+sourceType+"; reopened video-plane capture: "+(frameStatus??"ready"));
                        }
                    } else { candidateSource=observed; candidateVotes=1; }
                }
                nextSourcePoll=started+250;
            }
            if(!samplerOnly && !available && started>=nextInitRetry) {
                frameStatus=TizenAmbilight.VideoPlaneCapture.Init();
                available=frameStatus==null;
                nextInitRetry=started+5000;
            }
            if (started >= nextHdrRead)
            {
                var old = tuning;
                tuning = Tuning.Read(old);
                if (old.Fallback != tuning.Fallback || old.EffectiveZones != tuning.EffectiveZones) fallbackInitialized = false;
                TizenAmbilight.VideoPlaneCapture.HdrPeakNits = tuning.Reference;
                try {
                    long recoveryDeadline;
                    if(long.TryParse(System.IO.File.ReadAllText(recoveryFile).Trim(),out recoveryDeadline))
                        pictureRecoveryUntil=recoveryDeadline;
                    else pictureRecoveryUntil=0;
                } catch(System.IO.IOException) { pictureRecoveryUntil=0; }
                try { hdr = System.IO.File.ReadAllText(hdrFile).Trim() == "1"; }
                catch (System.IO.IOException) {}
                if(tuning.Hdr!="auto") hdr=tuning.Hdr=="on";
                if(!tuning.Bars) { Rows.Inset=0; Columns.Inset=0; }
                nextHdrRead = started + 1000;
            }
            uint oldSignature = pictureSignature;
            samplerOnly = tuning.Source=="sampler";
            bool pictureRecovery = pictureRecoveryUntil > DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            if (previousMode != tuning.Source || (pictureRecovery && !recoveryWasActive))
            {
                if (previousMode == "sampler" && !samplerOnly)
                {
                    frameStatus = TizenAmbilight.VideoPlaneCapture.Init();
                    available = frameStatus == null;
                    nextInitRetry = started + 5000;
                }
                else if (previousMode != null && previousMode != "sampler" && samplerOnly)
                {
                    EndHybrid();
                    TizenAmbilight.VideoPlaneCapture.Release();
                    available = false;
                    frameStatus = "Selected TV sampler";
                }
                retryMs = 0;
                consecutiveFailures = 0;
            }
            previousMode = tuning.Source;
            recoveryWasActive = pictureRecovery;
            bool attempt = !samplerOnly && available && started >= retryMs;
            bool combine = attempt && tuning.Source=="hybrid" && ppiAvailable && _slots>=2;
            if(!combine)EndHybrid();
            else if(hybrid==null)hybrid=new Hybrid();
            if(!wanted())break;
            bool full = attempt && ReadPlane();
            if(!wanted())break;
            if(!full)EndHybrid();
            if (attempt)
            {
                planeAttempts++;
                longestReadMs = Math.Max(longestReadMs, uptime.Elapsed.TotalMilliseconds - started);
                if (full) {
                    if(!nativeLive)RecordLifecycle("native frame received");
                    nativeLive=true;fallbackLive=false;
                    pictureFrameReady = true;
                    samplerFailure = null;
                    consecutiveFailures = 0; fallbackInitialized = false;
                    if(pictureRecoveryUntil!=0) {
                        pictureRecoveryUntil=0;
                        try { System.IO.File.Delete(recoveryFile); } catch(System.IO.IOException) {}
                    }
                }
                else
                {
                    planeErrors++;
                    consecutiveFailures++;
                    if(consecutiveFailures==3)nativeLive=false;
                    // A timeout is not a new input. Keep the existing session
                    // and retry with backoff instead of cycling the library.
                    if(consecutiveFailures==3)RecordLifecycle("native retry backoff: "+frameStatus);
                    double delay = NativeRetryDelay(consecutiveFailures, ppiAvailable && !pictureRecovery &&
                        (samplerWorking || consecutiveFailures == 3));
                    retryMs = uptime.Elapsed.TotalMilliseconds + delay;
                }
            }
            bool sampled = false;
            if (ppiAvailable && !full && UseSampler(samplerOnly, pictureRecovery, available, consecutiveFailures))
            {
                lock(pictureLock) Buffer.BlockCopy(latestColors, 0, previous, 0, previous.Length);
                try {
                    long before = checkSampler ? GC.GetAllocatedBytesForCurrentThread() : 0;
                    PpiVeFrame();
                    if (checkSampler && ++measured > 2)
                        allocated += GC.GetAllocatedBytesForCurrentThread() - before;
                    sampled=true;
                }
                catch (InvalidOperationException e) {
                    fallbackInitialized=false;
                    fallbackErrors++;
                    pictureFrameReady=false;
                    samplerFailure="TV color sampler failed: "+e.Message;
                }
                if(!sampled && samplerWorking)RecordLifecycle(samplerFailure);
                samplerWorking = sampled;
                if(sampled && !fallbackLive){
                    RecordLifecycle(samplerOnly?"sampler active":"fallback active "+frameStatus);
                    fallbackLive=true;
                }
                if(sampled) { pictureFrameReady=true; samplerFailure=null; }
                else retryMs = Math.Min(retryMs, uptime.Elapsed.TotalMilliseconds + 500);
            }
            else if(!full && !ppiAvailable && (samplerOnly || !available || consecutiveFailures >= 3))
            {
                pictureFrameReady=false;
                samplerFailure="TV color sampler unavailable: "+_ppiInitError;
            }
            bool difference = false;
            if(sampled) lock(pictureLock)
                for (int i=0;i<latestColors.Length && !difference;i++)
                    difference=latestColors[i]!=previous[i];
            if (full || sampled)
            {
                System.Threading.Interlocked.Exchange(ref lastScanTicks,Stopwatch.GetTimestamp());
                scans++;
                if (full ? oldSignature != pictureSignature : difference) { changed++; System.Threading.Interlocked.Increment(ref uniqueFrameSequence); }
            }
            if (sampled && tuning.Bars && phase % 8 == 0) Rows.Probe(true, sampledZones);
            if (sampled && tuning.Bars && phase % 8 == 4) Columns.Probe(false, sampledZones);
            phase = (phase + 1) % 8;
            if(full && hybrid!=null && (planeApiUsed == null || planeApiUsed.StartsWith("video_main")))
            {
                // Repeated buffers are cheap on video_main. After a changed frame the TV
                // typically repeats it for ~48 ms. Keep a minimum interval between polls.
                double period=1000.0/60;
                deadline=Math.Max(started+period,uptime.Elapsed.TotalMilliseconds+(hybrid.Fresh?42:2));
            }
            else deadline += 1000.0 / (full ? 60 : 25);
            double remaining = deadline - uptime.Elapsed.TotalMilliseconds;
            if (remaining < -20) deadline = uptime.Elapsed.TotalMilliseconds;
            if (remaining > 0) System.Threading.Thread.Sleep((int)Math.Ceiling(remaining));
            if (window.ElapsedMilliseconds < 5000) continue;
            string status = String.Format("{0}, {1} slots at {2} ms, {7} regions, capture {3:F2}/s, changed {4:F2}/s, {8} Hz WLED target, top/bottom inset {5:P1}, side inset {6:P1}, plane read {9:F1}ms, proc {10:F1}ms",
                samplerOnly ? "Selected TV sampler" : frameStatus, _slots, sampled && tuning.SamplerSpeed=="adaptive" && validation.Delay==16 ? 16 : tuning.SamplerDelay(_sleepMs), scans / window.Elapsed.TotalSeconds, changed / window.Elapsed.TotalSeconds, full ? (tuning.Bars ? (double)PictureRows.Inset / pictureHeight : 0) : Rows.Inset, full ? (tuning.Bars ? (double)PictureColumns.Inset / pictureWidth : 0) : Columns.Inset, full ? tuning.EffectiveZones : tuning.Fallback, tuning.SendHz, planeAttempts == 0 ? 0 : planeMilliseconds / planeAttempts, planeAttempts == 0 ? 0 : procMilliseconds / planeAttempts);
            status += String.Format(", plane errors {0}, fallback errors {1}, longest read {2:F0} ms, UDP errors {3}",
                planeErrors, fallbackErrors, longestReadMs, System.Threading.Interlocked.CompareExchange(ref udpErrors,0,0));
            status += String.Format(", sample to UDP {0:F2} ms", meanSendDelayUs / 1000.0);
            if(tuning.Lighting=="screen")status+=motionReport;
            if (full && tuning.Bars)
                status += ", top/bottom boundaries " + PictureRows.Near + "/" + PictureRows.Far + " px, edge Y " + PictureRows.EdgeY;
            status += ", WLED " + tuning.Wled;
            status += ", TV input " + (haveSource ? sourceType.ToString() : "unknown") + ", capture reopens " + nativeReopens;
            if(tuning.Source=="hybrid" && full)
                status += hybrid==null || hybrid.Failed ? ", Hybrid unavailable, native only" :
                    ", Hybrid active, edge sweeps " + hybrid.Sweeps + ", corrections " + hybrid.Corrections + ", scene rebases " + hybrid.Rebases;
            if (ppiAvailable) status += ", sampler API " + _ppiFamily;
            if(sampled && tuning.SamplerSpeed=="adaptive")
                status+=", adaptive wait "+(validation.Delay==33?Math.Max(33,_sleepMs):16)+" ms, rechecks "+validation.Rechecks+", rejected "+validation.Rejected;
            if (sampled) status += tuning.InterleaveSampler != false ? ", interleaved" : ", clockwise";
            if (sampled) status += tuning.InterpolateSampler ? ", sampler interpolation on" : ", sampler interpolation off";
            if (sampled && !samplerOnly && consecutiveFailures >= 3)
                status += ", native retry in " + Math.Max(0, (retryMs - uptime.Elapsed.TotalMilliseconds) / 1000).ToString("F1") + "s";
            if(samplerFailure!=null) status += ", " + samplerFailure + ", output suspended until a fresh frame";
            else status += full ? (UseDisplayFrame(planeApiUsed, hdr, tuning.Hdr) ? ", HDR display RGB" : hdr ? ", HDR10 PQ BT.2020" : ", SDR BT.709") :
                pictureRecovery ? ", trying full-picture recovery" : sampled ? ", TV sampled RGB" : ", waiting for picture capture";
            status += ", saturation " + tuning.Saturation + "%, smoothing " + tuning.Smooth + " ms, blending " + tuning.Blend + "%, glow " + tuning.Glow + "%" + ", sampling " + (sampled && tuning.SampleMode=="extension" ? "per zone" : tuning.SampleMode);
            if (inputChroma > 0) status += String.Format(", zone chroma cancellation {0:F1}%",100*Math.Max(0,1-averagedChroma/inputChroma));
            if (tuning.Lighting == "screen-audio" && tuning.WantsAudio) status += ", " + TvAudioCapture.Status(tuning);
            inputChroma = averagedChroma = 0;
            longestReadMs = 0;
            planeMilliseconds = 0;
            procMilliseconds = 0;
            changed = 0;
            if (WantsPicture(tuning))
                WriteStatus(status);
            scans = 0;
            planeAttempts = 0;
            window.Restart();
        }
        if (checkSampler && measured > 2)
            Console.WriteLine("Sampler bytes/sweep {0:F1}, border probes reused {1}, dedicated {2}",
                (double)allocated / (measured - 2), reusedProbes, dedicatedProbes);
    }

    private static int Main(string[] args)
    {
        if (TizenServiceHost.IsTizenServiceLaunch(args))
            return TizenServiceHost.Run(args);
        if (args.Length == 1 && args[0] == "--version") { Console.WriteLine(StandaloneServer.AppVersion); return 0; }
        if (args.Length > 0 && args[0] == "serve") return StandaloneServer.Run(args);
        string destination = null;
        if(args.Length==2 && args[0]=="--reference")return ReferenceWindow.Run(args[1]);
        for(int i=0;i<args.Length;i++)
        {
            if(args[i]=="--check-output")
            {
                var releases = new[] {
                    new { tag_name="v99.1.0", draft=false, prerelease=false },
                    new { tag_name="tizen-v27.1.10", draft=false, prerelease=false },
                    new { tag_name="tizen-v27.1.9", draft=false, prerelease=false },
                    new { tag_name="tizen-v28.1.1", draft=true, prerelease=false },
                    new { tag_name="tizen-v29.1.1", draft=false, prerelease=true }
                };
                using (var doc=System.Text.Json.JsonDocument.Parse(System.Text.Json.JsonSerializer.Serialize(releases)))
                    if (StandaloneServer.SelectTvRelease(doc.RootElement).GetProperty("tag_name").GetString()!="tizen-v27.1.10") return 88;
                Console.WriteLine("Independent Tizen release selection passed");
                var gate = new ScreenRecoveryGate();
                if (gate.Observe(null,true,0) || gate.Observe(-4,true,0) || gate.Observe(-2,false,0) ||
                    !gate.Observe(-2,true,1) || gate.Observe(null,true,10) || gate.Observe(-2,true,70000) ||
                    gate.Observe(0,true,70100) || !gate.Observe(-2,true,71000) ||
                    gate.Observe(0,true,72000) || gate.Observe(-2,true,73000) || !gate.Observe(-2,true,131000))return 87;
                Console.WriteLine("Fast Settings recovery trigger, outage latch and cooldown passed");
                var test = new Tuning { Smooth=1000, Glow=20, Blend=100 };
                var strip = new StripPixel[5];
                strip[4].PictureSample = -1;
                var rgb = new byte[15];
                var filter = new OutputFilter(rgb, 0);
                filter.Render(rgb, strip, test, 1000);
                if (rgb[0]!=32 || rgb[12]!=0) return 3;
                Array.Clear(rgb, 0, rgb.Length);
                filter.Render(rgb, strip, test, 20000);
                if (rgb[0]!=51 || rgb[11]!=51) return 4;
                test.Glow=0;
                Array.Clear(rgb, 0, rgb.Length);
                rgb[0]=rgb[3]=rgb[8]=rgb[11]=240;
                filter.Render(rgb, strip, test, 40000);
                if (rgb[0]!=120 || rgb[11]!=120 || rgb[1]!=0 || rgb[12]!=0) return 5;
                test.Blend=0;
                Array.Clear(rgb, 0, rgb.Length);
                rgb[0]=240;
                filter.Render(rgb, strip, test, 60000);
                if (rgb[0]!=240 || rgb[3]!=0) return 6;
                test.Smooth=0;
                test.Glow=20;
                Array.Clear(rgb, 0, rgb.Length);
                filter.Render(rgb, strip, test, 60000);
                if (rgb[0]!=51 || rgb[11]!=51 || rgb[12]!=0) return 7;
                test.GlowColor="average";
                Array.Clear(rgb, 0, rgb.Length);
                rgb[0]=200; rgb[1]=100; rgb[14]=255;
                filter.Render(rgb, strip, test, 60000);
                if(rgb[0]!=200 || rgb[1]!=100 || rgb[3]!=51 || rgb[4]!=26 || rgb[5]!=0 || rgb[14]!=0)return 21;
                Array.Clear(rgb, 0, rgb.Length);
                rgb[2]=4;
                filter.Render(rgb, strip, test, 60000);
                if(rgb[3]!=51 || rgb[4]!=51 || rgb[5]!=51)return 22;
                var gains=new Tuning {Red=150,Green=100,Blue=100,Gamma=100,Brightness=100,Saturation=100};
                gains.BuildCurve();
                byte[] highlights={220,110,55,255,128,64};
                gains.Apply(highlights);
                if(highlights[0]>=highlights[3] || highlights[3]>=255 || Math.Abs(highlights[3]-3*highlights[4])>2)return 8;
                int yy,uu,vv;
                AggregateSamples("average",new[]{90,90,90,30},new[]{100,100,100,190},new[]{170,170,170,60},out yy,out uu,out vv);
                if(yy!=360 || uu!=400 || vv!=680)return 9;
                AggregateSamples("average",new[]{90,90,30,30},new[]{100,100,190,190},new[]{170,170,60,60},out yy,out uu,out vv);
                if(yy!=240 || uu!=580 || vv!=460)return 10;
                byte r,g,b,last=0;
                if(!UseDisplayFrame("screen",true,"auto") || !UseDisplayFrame("screen_video",true,"auto") ||
                    UseDisplayFrame("video_main",true,"auto") || UseDisplayFrame("video_main (fallback, screen rc=-2)",true,"auto") ||
                    UseDisplayFrame("screen",false,"auto") || UseDisplayFrame("screen",true,"on") ||
                    UseDisplayFrame("screen_video",true,"off"))return 81;
                for(int y=0;y<=255;y++){
                    DecodeDisplayFrame(y*4,0,0,out r,out g,out b);
                    if(r!=y || g!=y || b!=y)return 82;
                }
                foreach(int y in new[]{215,218}){
                    DecodeDisplayFrame(y*4,16,-40,out r,out g,out b);
                    if(r!=y || g!=y || b!=y)return 83;
                }
                DecodeDisplayFrame(4*170,4*5,-4*9,out r,out g,out b);
                if(r!=170 || g!=170 || b!=170)return 84;
                DecodeDisplayFrame(4*18,4*127,-4*12,out r,out g,out b);
                if(b<250 || r>2 || g>2)return 85;
                DecodeDisplayFrame(4*190,4*24,-4*9,out r,out g,out b);
                if(b<230 || r>180)return 86;
                Console.WriteLine("Fast display whites, grayscale, blue and capture routing passed");
                for(int code=0;code<256;code++){
                    TizenAmbilight.VideoPlaneCapture.YuvToRgb(code,128,128,1,1,1,1,true,true,out r,out g,out b);
                    if(r<last || Math.Abs(r-g)>1 || Math.Abs(g-b)>1)return 11;
                    last=r;
                }
                TizenAmbilight.VideoPlaneCapture.YuvToRgb(95,103,158,1,1,1,1,true,true,out r,out g,out b);
                // This saturated red is outside BT.709. Both secondary channels
                // start negative in linear RGB, so test red dominance only.
                if(r<220 || g>50 || b>50)return 12;
                TizenAmbilight.VideoPlaneCapture.YuvToRgb(95,118,140,1,1,1,1,true,true,out r,out g,out b);
                if(Math.Abs(r-167)>2 || Math.Abs(g-86)>2 || Math.Abs(b-67)>2)return 13;
                foreach(int count in new[]{6,36,538,4096}){
                    int bands=0,gaps=0,previousLevel=0;
                    for(int led=0;led<count;led++){
                        int level=GrayStep(led,count);
                        if(level!=previousLevel){
                            if(level==0)gaps++;
                            else if(level!=GrayLevels[bands++])return 14;
                        }
                        previousLevel=level;
                    }
                    if(bands!=6 || (count>=36 && gaps!=6))return 15;
                }
                var savedWhite=TizenAmbilight.VideoPlaneCapture.HdrPeakNits;
                var standard=HdrSteps(203);
                var bright=HdrSteps(1000);
                for(int band=0;band<standard.Length;band++){
                    if(standard[band]<=bright[band] || (band>0 && standard[band]<=standard[band-1]))return 16;
                }
                if(savedWhite!=TizenAmbilight.VideoPlaneCapture.HdrPeakNits)return 17;
                var testLayout=new Tuning {Leds=12,TopCount=4,RightCount=2,BottomCount=4,LeftCount=2,StartCorner="top-left",Direction="normal"};
                var mapped=MapStrip(testLayout);
                for(int led=0;led<12;led++){
                    byte[] edge=new byte[3];
                    EdgeColor(edge,0,mapped[led],testLayout);
                    if(edge[0]!=(led<4||led>=10?160:0) || edge[1]!=(led>=4&&led<6||led>=10?160:0) ||
                       edge[2]!=(led>=6&&led<10?160:0))return 21;
                }
                testLayout.CornerGap=1;
                var inset=MapStrip(testLayout);
                if(inset[0].PictureSample!=TopN/4 || inset[3].PictureSample!=3*TopN/4 ||
                   inset[4].PictureSample!=TopN+3*RightN/8)return 22;
                Console.WriteLine("Four edge colors passed");
                Console.WriteLine("HDR reference and PQ steps passed");
                Console.WriteLine("Six gray bands and separators passed");
                Console.WriteLine("HDR gray ramp, warm patch, gain shoulder and sampling passed");
                Console.WriteLine("Output fade, glow, blend and disabled edge passed");
                return 0;
            }
            if(args[i]=="--check-platform") {
                if(IntPtr.Size!=4 || !BitConverter.IsLittleEndian) { Console.Error.WriteLine("32-bit little-endian runtime required"); return 2; }
                return 0;
            }
            if(args[i]=="--target" && i+1<args.Length) destination=args[++i];
            else if(args[i]=="--status-dir" && i+1<args.Length) statusDir=args[++i];
            else if(args[i]=="--data-dir" && i+1<args.Length) { dataDir=args[++i]; Tuning.SetConfigPath(Path.Combine(dataDir, "config.json")); }
        }
        if(IntPtr.Size!=4 || !BitConverter.IsLittleEndian) { Console.Error.WriteLine("32-bit little-endian runtime required"); return 2; }
        if (Array.IndexOf(args, "--check-sampler") >= 0)
        {
            if (String.IsNullOrEmpty(statusDir)) return 2;
            tuning = Tuning.Read(tuning);
            Publish(new byte[LedCount * 3]);
            checkSampler = true;
            var duration = Stopwatch.StartNew();
            try { Capture(() => duration.ElapsedMilliseconds < 18000); }
            finally { TizenAmbilight.VideoPlaneCapture.Release(); }
            if (edgeCoverageCount > 0)
                Console.WriteLine("First update on all edges: {0:F2} ms over {1} sweeps", edgeCoverageMs / edgeCoverageCount, edgeCoverageCount);
            Console.WriteLine("Zone comparisons {0}, jumps above 10 {1}, largest {2}, rechecks {3}, rejected {4}",
                checkedZones,largeChanges,largestChange,validation.Rechecks,validation.Rejected);
            return pictureFrameReady ? 0 : 1;
        }
        if (!Tuning.IsPrivateTarget(destination)) return 2;
        if (!HasCaptureHeartbeat(statusDir))
        {
            Console.Error.WriteLine("Capture owner heartbeat missing or expired");
            return 1;
        }
        TvAudioCapture.Binding = new PlaybackBinding(statusDir);
        TvAudioCapture.PlaybackDevice("/proc/asound", TvAudioCapture.Binding);
        tuning = Tuning.Read(tuning);
        Publish(new byte[LedCount * 3]);
        var pictureWorker = new PictureWorker(Capture, ReleasePicture, TvAudioCapture.Shutdown);
        EventHandler shutdown = (sender,args) => pictureWorker.Shutdown();
        AppDomain.CurrentDomain.ProcessExit += shutdown;
        RecordLifecycle("helper started");
        try { return RunOutput(pictureWorker,destination,System.Threading.CancellationToken.None); }
        finally
        {
            pictureWorker.Shutdown();
            AppDomain.CurrentDomain.ProcessExit -= shutdown;
            RecordLifecycle("helper stopped");
        }
    }

    internal static int RunInProcess(string destination, string runtimeDirectory, string configDirectory, System.Threading.CancellationToken stopToken)
    {
        if (IntPtr.Size != 4 || !BitConverter.IsLittleEndian)
        {
            Console.Error.WriteLine("32-bit little-endian runtime required");
            return 2;
        }
        if (!Tuning.IsPrivateTarget(destination)) return 2;
        statusDir = runtimeDirectory;
        dataDir = configDirectory;
        Directory.CreateDirectory(statusDir);
        Directory.CreateDirectory(dataDir);
        Tuning.SetConfigPath(Path.Combine(dataDir, "config.json"));
        tuning = Tuning.Read(tuning);
        Publish(new byte[LedCount * 3]);
        var pictureWorker = new PictureWorker(Capture, ReleasePicture);
        RecordLifecycle("in-process capture worker started");
        try { return RunOutput(pictureWorker, destination, stopToken); }
        finally
        {
            pictureWorker.Shutdown();
            RecordLifecycle("in-process capture worker stopped");
        }
    }

    // Interpolate only distinct samples. Repeated buffers must never restart
    // an unfinished transition or bias the estimate of the capture period.
    internal sealed class PictureRamp
    {
        readonly byte[] last, origin;
        internal readonly byte[] Output;
        double start, duration, period;
        bool ready;
        internal PictureRamp(int size)
        {
            last = new byte[size]; origin = new byte[size]; Output = new byte[size];
        }
        internal void Reset() { ready = false; period = duration = 0; }
        internal double Render(byte[] input, bool published, double now, int smooth, int hz)
        {
            double step = 1000.0 / hz;
            if (published || !ready)
            {
                int changed = 0, large = 0, lightDelta = 0;
                for (int i=0; i<input.Length; i++)
                {
                    lightDelta += input[i] - last[i];
                    int delta = Math.Abs(input[i] - last[i]);
                    if (delta != 0) changed++;
                    if (delta >= 80) large++;
                }
                if (!ready || changed > 0)
                {
                    double gap = now - start;
                    // Reset cadence after a still or a cut, but never snap the
                    // output filter to black on the first falling frame.
                    bool falling = ready && lightDelta < 0;
                    bool cut = !ready || gap > 350 || large * 6 >= input.Length;
                    if (cut) period = duration = 0;
                    else
                    {
                        period = period == 0 ? gap : period + 0.35 * (gap - period);
                        duration = period > 2 * step ? Math.Min(110, Math.Min(period, 2 * smooth + step)) : 0;
                    }
                    Buffer.BlockCopy(Output,0,origin,0,input.Length);
                    Buffer.BlockCopy(input,0,last,0,input.Length);
                    start = now;
                    ready = true;
                    if (cut) { Buffer.BlockCopy(input,0,Output,0,input.Length); return falling ? smooth : 0; }
                }
            }
            double progress = duration <= 0 ? 1 : Math.Min(1,(now-start+step)/duration);
            if (progress >= 1) Buffer.BlockCopy(last,0,Output,0,last.Length);
            else for(int i=0;i<last.Length;i++)
                Output[i]=(byte)Math.Round(origin[i] + progress*(last[i]-origin[i]));
            return Math.Max(0, smooth - Math.Max(0,duration-step)*0.5);
        }
    }

    private static volatile string motionReport = "";
    // Configuration is hot-reloaded. Only the supervisor may authorize a new target.
    internal static bool CanSendTo(Tuning config, string destination)
    {
        return config.Wled == destination && destination != "127.0.0.1" && destination != null;
    }

    private static int RunOutput(PictureWorker pictureWorker, string destination, System.Threading.CancellationToken stopToken)
    {
        var current = new double[latestColors.Length];
        var picturePixels = new byte[current.Length];
        var target = new byte[current.Length];
        var ramp = new PictureRamp(target.Length);
        var calibrated = new byte[target.Length];
        bool recalibrate = true;
        var lastSent = new byte[tuning.Leds*3];
        var steps = new int[256];
        var packet = new byte[ChannelsPerPacket+10];
        var previewBuffer = new byte[48*3];
        int sends=0, moves=0;
        double reportAt=0;
        long rendered = 0, timed = 0, renderedReady = 0;
        long delayTicks = 0;
        int delayCount = 0;
        var delayWindow = Stopwatch.StartNew();
        var pixels = new byte[tuning.Leds * 3];
        Tuning mappedConfig = null;
        bool hasTarget=false;
        OutputFilter outputFilter = null;
        StripPixel[] layout = null;
        var clock = Stopwatch.StartNew();
        double nextPreview = 0;
        long lastPreviewUniqueSeq = -1;
        double lastPreviewWrite = -1000;
        bool sseActive = false;
        int sseReqFps = 0;
        string previewFpsPath = Path.Combine(statusDir, "preview-fps");
        string patternFile=Path.Combine(statusDir,"calibration");
        byte[] pattern=null;
        double previous = 0;
        double next = 0;
        double nextConfigRead = 0;
        double nextHeartbeatCheck = 0;
        double nextAudioStatus = 0, nextAudioSourcePoll = 0;
        int activeAudioSource = -1, previousObservation = -1;
        double transitionStart = -1000;
        string lastLighting = null, lastReaction = null;
        var transitionFrom = new byte[pixels.Length];
        var pictureGain = new double[tuning.Leds];
        var audioOutput = new double[pixels.Length];
        double audioAt=-1,lastSend=-1,watchAt=0;
        var videoGap=new Gap();var audioGap=new Gap();var black=new Gap();
        bool sendError=false;
        var gainFrom = new double[tuning.Leds];
        using (var udp = new UdpClient())
        {
            System.Net.IPEndPoint endpoint = null;
            while (!stopToken.IsCancellationRequested)
            {
                double now = clock.Elapsed.TotalMilliseconds;
                if (now >= nextHeartbeatCheck)
                {
                    if (!HasCaptureHeartbeat(statusDir))
                    {
                        RecordLifecycle("heartbeat ended, draining capture");
                        return 0;
                    }
                    nextHeartbeatCheck = now + 250;
                }
                if (now >= nextConfigRead)
                {
                    tuning = Tuning.Read(tuning);
                    pattern=ReadPattern(patternFile,tuning,tuning==mappedConfig?layout:MapStrip(tuning));
                    sseActive = false; sseReqFps = 0;
                    try {
                        if (File.Exists(previewFpsPath)) {
                            int reqFps;
                            if (int.TryParse(File.ReadAllText(previewFpsPath).Trim(), out reqFps) && reqFps > 0) {
                                sseActive = true;
                                sseReqFps = reqFps;
                            }
                        }
                    } catch {}
                    nextConfigRead = now + 200;
                }
                var config = tuning;
                if (config != mappedConfig)
                {
                    ramp.Reset();
                    recalibrate = true;
                    Array.Clear(steps,0,steps.Length); sends=moves=0; reportAt=now; motionReport="";
                    layout = MapStrip(config);
                    mappedConfig = config;
                    hasTarget=config.HasTarget;
                    if (pixels.Length != config.Leds * 3)
                    {
                        pixels = new byte[config.Leds * 3];
                        lastSent = new byte[pixels.Length];
                        transitionFrom = new byte[pixels.Length];
                        pictureGain = new double[config.Leds];
                        audioOutput = new double[pixels.Length];
                        gainFrom = new double[config.Leds];
                        lastLighting = null;
                        transitionStart = now;
                    }
                }
                bool filterOutput = (config.Blend > 0 || config.Glow > 0) && WantsPicture(config);
                if (!filterOutput) outputFilter = null;
                else if (outputFilter == null || outputFilter.Length != pixels.Length) outputFilter = new OutputFilter(pixels, now);
                string reaction = config.AudioReaction;
                if (config.Lighting != lastLighting || reaction != lastReaction)
                {
                    if (config.Lighting == "screen-audio")
                    {
                        if (lastLighting == "screen-audio") Array.Copy(pictureGain, gainFrom, config.Leds);
                        else for (int i = 0; i < gainFrom.Length; i++) gainFrom[i] = 1;
                    }
                    else Buffer.BlockCopy(pixels, 0, transitionFrom, 0, pixels.Length);
                    audioAt=-1;
                    transitionStart = now;
                    lastLighting = config.Lighting;
                    lastReaction = reaction;
                }
                double mix = Math.Min(1, (now - transitionStart) / 180);
                mix = mix * mix * (3 - 2 * mix);
                pictureWorker.Update(hasTarget && WantsPicture(config));
                if (!hasTarget)
                {
                    TvAudioCapture.Update(false, config, false);
                    System.Threading.Thread.Sleep(250);
                    continue;
                }
                bool wantsAudio = config.WantsAudio;
                bool sourceChanged = false;
                if (wantsAudio && now >= nextAudioSourcePoll)
                {
                    nextAudioSourcePoll = now + 500;
                    int observed;
                    if (TryReadSourceType(out observed))
                    {
                        if (observed == previousObservation)
                        {
                            sourceChanged = activeAudioSource >= 0 && activeAudioSource != observed;
                            activeAudioSource = observed;
                        }
                        previousObservation = observed;
                    }
                }
                if (!wantsAudio) activeAudioSource = previousObservation = -1;
                var audio = TvAudioCapture.Update(wantsAudio, config, sourceChanged);
                bool monitor=pattern==null && config.Sync;
                bool inspect=monitor && now>=watchAt;
                if(now>=watchAt){
                    watchAt=now+100;
                    videoGap.Check(now,monitor && WantsPicture(config) && (!pictureFrameReady ||
                        Stopwatch.GetTimestamp()-System.Threading.Interlocked.Read(ref lastScanTicks)>Stopwatch.Frequency/4),"picture feed gap",frameStatus);
                    audioGap.Check(now,monitor && wantsAudio && audio.WindowId==0,"audio feed gap",null,1000);
                }
                if(!monitor || !pictureFrameReady && WantsPicture(config)){
                    lastSend=-1;black.Check(now,false,"black output");
                }
                double audioAlpha=AudioAlpha(config.AudioSmoothing, audioAt<0?-1:now-audioAt, audio.Variation);
                audioAt=wantsAudio?now:-1;
                double smoothing = config.Smooth;
                if (config.Lighting == "tv-audio")
                {
                    RenderReaction(pixels, layout, now, config, audio, false);
                    config.ApplyAudio(pixels);
                    SmoothAudio(pixels,audioOutput,layout,audioAlpha);
                    if (now >= nextAudioStatus)
                    {
                        WriteStatus("TV audio sync active, " + TvAudioCapture.Status(config));
                        nextAudioStatus = now + 1000;
                    }
                }
                else
                {
                    bool published = false;
                    lock (pictureLock)
                    {
                        if (rendered != pictureSequence)
                        {
                            Buffer.BlockCopy(latestColors, 0, target, 0, target.Length);
                            published = true;
                            renderedReady = pictureReadyTicks;
                            rendered = pictureSequence;
                        }
                    }
                    var source = target;
                    bool interpolate = config.FrameInterpolation && config.Smooth > 0;
                    if (interpolate)
                    {
                        // Interpolate in LED output space so gamma and cutoff cannot
                        // exaggerate individual steps. Never modify the capture buffer.
                        if (published || recalibrate)
                        {
                            Buffer.BlockCopy(target,0,calibrated,0,target.Length);
                            config.Apply(calibrated);
                            recalibrate = false;
                        }
                        smoothing = ramp.Render(calibrated,published,now,config.Smooth,config.SendHz);
                        source = ramp.Output;
                    }
                    double blend = smoothing == 0 ? 1 : 1 - Math.Exp(-(now - previous) / smoothing);
                    previous = now;
                    if (filterOutput || smoothing == 0)
                    {
                        Buffer.BlockCopy(source, 0, picturePixels, 0, target.Length);
                        Array.Copy(source, current, target.Length);
                    }
                    else for (int i = 0; i < current.Length; i++)
                    {
                        current[i] += (source[i] - current[i]) * blend;
                        picturePixels[i] = (byte)Math.Round(current[i]);
                    }
                    if (!interpolate) config.Apply(picturePixels);
                    if (!filterOutput && smoothing>0)
                        for(int j=0;j<source.Length;j+=3)
                            if((source[j]|source[j+1]|source[j+2])==0)EndFade(picturePixels,j);
                    for (int i = 0; i < layout.Length; i++)
                    {
                        int sample = layout[i].PictureSample;
                        if (sample < 0) Array.Clear(pixels, i * 3, 3);
                        else Buffer.BlockCopy(picturePixels, sample * 3, pixels, i * 3, 3);
                    }

                }
                if (mix < 1 && config.Lighting != "screen-audio")
                {
                    for (int i = 0; i < pixels.Length; i++)
                        pixels[i] = (byte)Math.Round(transitionFrom[i] + mix * (pixels[i] - transitionFrom[i]));
                }
                if (filterOutput) outputFilter.Render(pixels, layout, config, now, smoothing);
                // Keep picture smoothing out of the audio envelope.
                bool lit=inspect && config.Lighting=="screen-audio" && Array.Exists(pixels,x=>x!=0);
                if (config.Lighting == "screen-audio")
                    RenderReaction(pixels, layout, now, config, audio, true, pictureGain, gainFrom, mix, audioAlpha);
                int port = config.Protocol=="dnrgb" ? 21324 : 4048;
                try {
                    long currentUniqueSeq = System.Threading.Interlocked.Read(ref uniqueFrameSequence);
                    bool syncPreviewToFrames = WantsPicture(config) && pattern == null && sseActive;
                    bool previewDue = syncPreviewToFrames
                        ? (currentUniqueSeq != lastPreviewUniqueSeq || now - lastPreviewWrite >= 1000)
                        : (now >= nextPreview);
                    byte[] preview = previewDue ? previewBuffer : null;
                    bool pictureReadyForOutput = config.Sync && (pattern!=null || !WantsPicture(config) || pictureFrameReady);
                    if (pictureReadyForOutput && CanSendTo(config,destination))
                    {
                        if (endpoint == null || endpoint.Port != port)
                        {
                            endpoint = new System.Net.IPEndPoint(System.Net.IPAddress.Parse(destination),port);
                        }
                        // Keep the actual capture and smoothing buffers warm during calibration.
                        var outgoing=pattern??pixels;
                        SendDdp(udp, endpoint, outgoing, config, preview, packet);
                        if(sendError)RecordLifecycle("UDP sending resumed");
                        sendError=false;
                        if(lastSend>=0 && now-lastSend>500)RecordLifecycle("UDP send gap "+(int)(now-lastSend)+" ms");
                        lastSend=now;
                        if(inspect)black.Check(now,Array.TrueForAll(outgoing,x=>x==0),"black output",lit?"audio dimmed picture":config.Lighting,750);
                        if (config.Lighting=="screen" && pattern==null)
                        {
                            int jump=0;
                            for(int c=0;c<outgoing.Length;c++)jump=Math.Max(jump,Math.Abs(outgoing[c]-lastSent[c]));
                            Buffer.BlockCopy(outgoing,0,lastSent,0,outgoing.Length);
                            steps[jump]++; sends++;
                            if(jump>0)moves++;
                            if(now-reportAt>=5000){
                                int p95=0,count=0;
                                while(p95<255 && (count+=steps[p95])*100<sends*95)p95++;
                                motionReport=String.Format(", LED changes {0:F1}/s, peak channel step p95 {1}/255",moves*1000/(now-reportAt),p95);
                                Array.Clear(steps,0,steps.Length);sends=moves=0;reportAt=now;
                            }
                        }
                        if (WantsPicture(config) && rendered != timed)
                        {
                            delayTicks += Stopwatch.GetTimestamp() - renderedReady;
                            delayCount++;
                            timed = rendered;
                            if (delayWindow.ElapsedMilliseconds >= 3000)
                            {
                                meanSendDelayUs = (int)(delayTicks * 1000000.0 / Stopwatch.Frequency / delayCount);
                                delayTicks = 0;
                                delayCount = 0;
                                delayWindow.Restart();
                            }
                        }
                    }
                    if (previewDue) {
                        int previewIntervalMs = wantsAudio ? 250 : 1000;
                        if (sseActive && sseReqFps > 0) {
                            int clamped = Math.Max(1, Math.Min(config.SendHz, Math.Min(60, sseReqFps)));
                            previewIntervalMs = Math.Max(16, (int)Math.Round(1000.0 / clamped));
                        }
                        nextPreview = now + previewIntervalMs;
                        lastPreviewUniqueSeq = currentUniqueSeq;
                        lastPreviewWrite = now;
                        string line0 = pictureReadyForOutput ? Convert.ToBase64String(preview) : "";
                        string line1 = wantsAudio ? (AudioAnalyzer.Frame.Meter(audio.Bass) + "," +
                                AudioAnalyzer.Frame.Meter(audio.Mid) + "," + AudioAnalyzer.Frame.Meter(audio.Treble)) : "";
                        string line2 = (wantsAudio && audio.WindowId > 0)
                            ? (audio.WindowId + "," + audio.WindowRms + "," + audio.WindowAccent) : "";
                        int pw = pictureWidth > 0 ? pictureWidth : 960;
                        int ph = pictureHeight > 0 ? pictureHeight : 540;
                        int bl = config.Bars ? Math.Min(PictureColumns.Inset, pw / 4) : 0;
                        int bt = config.Bars ? Math.Min(PictureRows.Inset, ph / 4) : 0;
                        int bw = Math.Max(1, pw - 2 * bl);
                        int bh = Math.Max(1, ph - 2 * bt);
                        string line3 = string.Format("bars:{0},{1},{2},{3},{4},{5},{6}", bl, bt, bw, bh, pw, ph, config.SendHz);
                        string snapshot = line0 + "\n" + line1 + "\n" + line2 + "\n" + line3;
                        if (pictureReadyForOutput && pattern == null && WantsPicture(config))
                            snapshot += "\n" + ReadSamplePreview();
                        WritePreview(snapshot);
                    }
                }
                catch (SocketException e) {
                    System.Threading.Interlocked.Increment(ref udpErrors);
                    if(!sendError)RecordLifecycle("UDP send error "+e.SocketErrorCode);
                    sendError=true;
                }
                if (config.ImmediatePicture && WantsPicture(config))
                {
                    // A fresh picture wakes the sender. Timeouts still drive audio, smoothing and config reads.
                    double interval = config.Lighting == "screen" && config.Smooth == 0 && mix >= 1
                        ? 100 : 1000.0 / config.SendHz;
                    int timeout = (int)Math.Ceiling(now + interval - clock.Elapsed.TotalMilliseconds);
                    if (timeout > 0) WaitForPicture(rendered, timeout);
                    next = clock.Elapsed.TotalMilliseconds;
                    continue;
                }
                next += 1000.0 / config.SendHz;
                double remaining = next - clock.Elapsed.TotalMilliseconds;
                if (remaining > 0) System.Threading.Thread.Sleep((int)Math.Ceiling(remaining));
                else next = clock.Elapsed.TotalMilliseconds;
            }
        }
        return 0;
    }
    // Indexed in controller order, with coordinates in the installed TV layout.
    // Two circular box passes give a triangular blur in linear time.
    // During a fade to black, independent byte rounding can leave a
    // lone red or green channel visible for hundreds of milliseconds.
    internal static void EndFade(byte[] rgb,int i)
    {
        if((rgb[i]|rgb[i+1]|rgb[i+2])<=1)rgb[i]=rgb[i+1]=rgb[i+2]=0;
    }

    private sealed class OutputFilter
    {
        readonly double[] current, work, blurred;
        readonly int[] offsets;
        readonly double[] tint = new double[3];
        double previous;
        public int Length { get { return current.Length; } }
        public OutputFilter(byte[] pixels, double now)
        {
            current = new double[pixels.Length];
            Array.Copy(pixels, current, pixels.Length);
            work = new double[pixels.Length];
            blurred = new double[pixels.Length];
            offsets = new int[pixels.Length / 3];
            previous = now;
        }

        static void Blur(double[] src, double[] dst, int n, int width)
        {
            for (int c = 0; c < 3; c++)
            {
                double sum = 0;
                int left = n - width / 2;
                for (int j = 0; j < width; j++) sum += src[((left+j)%n)*3+c];
                for (int j = 0; j < n; j++, left++)
                {
                    dst[3*j+c] = sum / width;
                    sum += src[((left+width)%n)*3+c] - src[(left%n)*3+c];
                }
            }
        }

        public void Render(byte[] pixels, StripPixel[] layout, Tuning t, double now, double smoothing = -1)
        {
            if (smoothing < 0) smoothing = t.Smooth;
            double alpha = smoothing == 0 ? 1 : 1 - Math.Exp(-(now-previous)/smoothing);
            previous = now;
            int n = 0;
            for (int i = 0; i < layout.Length; i++)
            {
                if (layout[i].PictureSample < 0)
                {
                    Array.Clear(pixels, i*3, 3);
                    Array.Clear(current, i*3, 3);
                    continue;
                }
                offsets[n] = i*3;
                for (int c = 0; c < 3; c++) work[3*n+c] = pixels[3*i+c];
                n++;
            }
            if (n == 0) return;
            int width = Math.Min(n, 1 + 2*(n*t.Blend*t.Blend/20000));
            if (width > 1)
            {
                Blur(work, blurred, n, width);
                Blur(blurred, work, n, width);
            }
            double floor = 255.0*t.Brightness*t.Glow/10000;
            bool average = floor > 0 && t.GlowColor == "average";
            if (average)
            {
                // Measure once before filling dark spots. The mapped pixels already
                // include calibration and exclude disabled sides and corner gaps.
                tint[0] = tint[1] = tint[2] = 0;
                for (int j = 0; j < 3*n; j += 3)
                {
                    tint[0] += work[j]; tint[1] += work[j+1]; tint[2] += work[j+2];
                }
                double max = Math.Max(tint[0], Math.Max(tint[1], tint[2]));
                // Do not turn near-black chroma noise into a saturated glow.
                double confidence = Math.Max(0, Math.Min(1, (max/n - 2) / 10));
                confidence *= confidence * (3 - 2 * confidence);
                for (int c = 0; c < 3; c++)
                {
                    double white = (c == 0 ? t.Red : c == 1 ? t.Green : t.Blue) / 100.0;
                    tint[c] = white + confidence * (tint[c] / Math.Max(1, max) - white);
                }
            }
            for (int i = 0; i < n; i++)
            {
                int j = 3*i;
                double peak = Math.Max(work[j], Math.Max(work[j+1], work[j+2]));
                // Preserve local color and add only the missing light.
                double fill = Math.Max(0, floor-peak);
                for (int c = 0; c < 3; c++)
                {
                    int k = offsets[i]+c;
                    int gain = c == 0 ? t.Red : c == 1 ? t.Green : t.Blue;
                    double target = Math.Min(255, work[j+c] + (average ? fill*tint[c] : fill*gain/100));
                    current[k] += (target-current[k])*alpha;
                    pixels[k] = (byte)Math.Round(current[k]);
                }
                if(smoothing>0 && floor==0 && peak<0.5)EndFade(pixels,offsets[i]);
            }
        }
    }

    internal struct StripPixel
    {
        public int PictureSample;
        public double RadialPosition;
        public double PerimeterPosition;
    }

    internal static StripPixel[] MapStrip(Tuning config)
    {
        int[] counts = { config.TopCount, config.RightCount, config.BottomCount, config.LeftCount };
        bool?[] enabled = { config.Top, config.Right, config.Bottom, config.Left };
        int corner = config.StartCorner == "top-left" ? 0 :
            config.StartCorner == "top-right" ? counts[0] :
            config.StartCorner == "bottom-right" ? counts[0] + counts[1] : config.Leds - counts[3];
        bool reverse = config.Direction == "reverse";
        // Equal LED pitch makes opposite edge counts two estimates of one dimension.
        // A missing pair provides no estimate for that axis; use the TV aspect then.
        double width = MeanInstalledLength(config.TopCount, config.BottomCount);
        double height = MeanInstalledLength(config.RightCount, config.LeftCount);
        int gap = config.CornerGap;
        if (width > 0) width += 2 * gap;
        if (height > 0) height += 2 * gap;
        if (width == 0) width = height * 16 / 9;
        if (height == 0) height = width * 9 / 16;
        double nearestEdge = 0.5 * Math.Min(width, height);
        double cornerRadius = 0.5 * Math.Sqrt(width * width + height * height);
        var layout = new StripPixel[config.Leds];
        int logicalStart = 0, sampleStart = 0;
        for (int side = 0; side < counts.Length; side++)
        {
            for (int local = 0; local < counts[side]; local++)
            {
                int logical = logicalStart + local;
                int output = reverse ? corner + config.Offset - 1 - logical : logical - corner - config.Offset;
                output = ((output % config.Leds) + config.Leds) % config.Leds;
                double along = (gap + local + 0.5) / (counts[side] + 2 * gap);
                double x, y;
                switch (side)
                {
                    case 0: x = along; y = 0; break;
                    case 1: x = 1; y = along; break;
                    case 2: x = 1 - along; y = 1; break;
                    default: x = 0; y = 1 - along; break;
                }
                double dx = (x - 0.5) * width;
                double dy = (y - 0.5) * height;
                double radius = Math.Sqrt(dx * dx + dy * dy);
                layout[output].RadialPosition = (radius - nearestEdge) / (cornerRadius - nearestEdge);
                layout[output].PerimeterPosition = (logical + 0.5) / config.Leds;
                layout[output].PictureSample = enabled[side] == false ? -1 :
                    sampleStart + (gap == 0 ? local * SideLengths[side] / counts[side] : (int)(along * SideLengths[side]));
            }
            logicalStart += counts[side];
            sampleStart += SideLengths[side];
        }
        return layout;
    }

    private static double MeanInstalledLength(int first, int opposite)
    {
        if (first == 0 || opposite == 0) return Math.Max(first, opposite);
        return (first + opposite) * 0.5;
    }

    // Feather just inside each band's outer radius. Outside it the mask is exactly zero.
    private static double BandCoverage(double front, double radialPosition)
    {
        double t = Math.Max(0, Math.Min(1, (front - radialPosition) / 0.10));
        return t * t * (3 - 2 * t);
    }

    internal static double AudioAlpha(int ms,double elapsed,double variation)
    {
        if(ms==0 || elapsed<0)return 1;
        return 1-Math.Exp(-Math.Min(60,elapsed)/(ms*(0.36+0.42*variation)));
    }
    internal static void SmoothAudio(byte[] pixels,double[] state,StripPixel[] layout,double alpha)
    {
        for(int i=0;i<pixels.Length;i++){
            state[i]=layout[i/3].PictureSample<0?0:state[i]+alpha*(pixels[i]-state[i]);
            pixels[i]=(byte)Math.Round(state[i]);
        }
    }

    internal static void RenderReaction(byte[] pixels, StripPixel[] layout, double now, Tuning config, AudioAnalyzer.Frame audio, bool picture,
        double[] pictureGain = null, double[] gainFrom = null, double mix = 1, double audioAlpha = 1)
    {
        if (picture && config.AudioBlend == 0)
        {
            for (int i = 0; i < layout.Length; i++) pictureGain[i] = 1;
            return; // The screen renderer already mapped the pixels and cleared disabled sides.
        }
        // Precompute position-independent values once per output frame.
        double pulseFront = 0.10 + 1.02 * audio.Level;
        double flash = audio.Level;
        double blend = config.AudioBlend / 100.0;
        double strength = blend * (1.5 - 0.5 * blend);
        bool intensityOnly = picture && config.AudioReaction == "intensity";
        // Compute once per frame. Unlike spatial masks the whole strip
        // should retain contrast above the 55% coverage knee.
        double intensityGain = 1 - strength * (1 - audio.Intensity);
        double bassFront = 1.12 * Math.Sqrt(audio.Bass);
        double midFront = 1.12 * Math.Sqrt(audio.Mid);
        double trebleFront = 1.12 * Math.Sqrt(audio.Treble);
        double activity = Math.Min(1, 10 * Math.Max(audio.Bass, Math.Max(audio.Mid, audio.Treble)));
        for (int i = 0; i < layout.Length; i++)
        {
            if (layout[i].PictureSample < 0)
            {
                Array.Clear(pixels, 3*i, 3);
                continue;
            }
            double radius = layout[i].RadialPosition;
            double amount, r, g, b;
            if (intensityOnly) { amount = 0; r = g = b = 0; }
            else switch (config.AudioReaction)
            {
                case "pulse":
                    // Smooth the edge of a disk expanding from the center of the picture.
                    double cover = Math.Max(0, Math.Min(1, 0.5 + (pulseFront - radius) / 0.42));
                    amount = audio.Level * cover * cover * (3 - 2 * cover);
                    r = 42 * amount; g = 142 * amount; b = 172 * amount;
                    break;
                case "bass":
                    double wave = 0.5 + 0.5 * Math.Cos(4 * Math.PI * layout[i].PerimeterPosition - now / 650);
                    amount = audio.Bass * (0.20 + 0.80 * wave);
                    r = 24 * amount; g = 90 * amount; b = 145 * amount;
                    break;
                case "beat":
                    amount = flash;
                    r = 164 * amount; g = 196 * amount; b = 210 * amount;
                    break;
                case "ambient":
                    double glow = 0.5 + 0.5 * Math.Cos(2 * Math.PI * layout[i].PerimeterPosition - now / 2100);
                    amount = audio.Ambient * (0.12 + 0.88 * glow * glow);
                    r = 26 * amount; g = 112 * amount; b = 136 * amount;
                    break;
                default:
                    // Three concentric bands share the physical screen center.
                    double lowMask = BandCoverage(bassFront, radius);
                    double midMask = BandCoverage(midFront, radius);
                    double highMask = BandCoverage(trebleFront, radius);
                    amount = activity * Math.Max(lowMask, Math.Max(midMask, highMask));
                    double low = audio.Bass * lowMask;
                    double mid = audio.Mid * midMask;
                    double high = audio.Treble * highMask;
                    double scale = 1 / Math.Max(1, low + mid + high);
                    r = (55*low + 42*mid + 145*high) * scale;
                    g = (78*low + 148*mid + 177*high) * scale;
                    b = (126*low + 137*mid + 180*high) * scale;
                    break;
            }
            int j = 3*i;
            if (picture)
            {
                r = pixels[j]; g = pixels[j+1]; b = pixels[j+2];
                // At full blend, reveal only the area covered by the reaction.
                double gain = intensityOnly ? intensityGain : CombinedGain(amount, blend, strength);
                if (strength > 0 && mix < 1) gain = gainFrom[i] + (gain - gainFrom[i]) * mix;
                // Filter only gain. Never drag the previous picture into a new scene.
                gain=pictureGain[i]+audioAlpha*(gain-pictureGain[i]);
                pictureGain[i]=gain;
                if (config.Glow > 0)
                {
                    double peak = Math.Max(r, Math.Max(g, b));
                    double floor = 255.0 * config.Brightness * config.Glow / 10000;
                    if (peak > 0) gain = Math.Max(gain, Math.Min(1, floor / peak));
                }
                r *= gain; g *= gain; b *= gain;
            }
            pixels[j] = (byte)Math.Round(r);
            pixels[j+1] = (byte)Math.Round(g);
            pixels[j+2] = (byte)Math.Round(b);
        }
    }
    internal static double CombinedGain(double amount, double blend, double strength)
    {
        // At the upper end a moderate accent can reveal the full sampled color.
        // The soft knee preserves gradation below the peak and leaves silence dark.
        double x = Math.Min(1, amount / 0.55);
        double vivid = x * x * (3 - 2 * x);
        double response = amount + blend * blend * (vivid - amount);
        return 1 - strength * (1 - response);
    }
    // Nearest 8-bit PQ codes for 25, 50, 100, 203, 400 and 1000 nits.
    private static readonly byte[] HdrCodes=BuildHdrCodes();
    private static byte[] BuildHdrCodes()
    {
        var levels=new[]{25,50,100,203,400,1000};
        var codes=new byte[levels.Length];
        int code=0;
        for(int i=0;i<levels.Length;i++){
            while(code<255 && TizenAmbilight.VideoPlaneCapture.PqNits(code)+
                  TizenAmbilight.VideoPlaneCapture.PqNits(code+1)<2*levels[i])code++;
            codes[i]=(byte)code;
        }
        return codes;
    }
    private static byte[] HdrSteps(int reference)
    {
        var result=new byte[HdrCodes.Length];
        for(int i=0;i<result.Length;i++){
            byte r,g,b;
            TizenAmbilight.VideoPlaneCapture.YuvToRgb(HdrCodes[i],128,128,1,1,1,1,true,true,
                out r,out g,out b,reference);
            result[i]=g;
        }
        return result;
    }
    private static readonly byte[] GrayLevels={64,96,128,160,200,248};

    // Separate adjacent light pools on the wall, including the strip seam.
    private static byte GrayStep(int index,int count,byte[] levels=null)
    {
        int band=index*6/count;
        int start=(band*count+5)/6, end=((band+1)*count+5)/6;
        int gap=(end-start)/6;
        if(index-start<gap/2 || end-index<=gap-gap/2)return 0;
        return (levels??GrayLevels)[band];
    }

    private static void EdgeColor(byte[] rgb,int j,StripPixel pixel,Tuning config)
    {
        // Layout already accounts for physical direction, corner and offset.
        int logical=(int)(pixel.PerimeterPosition*config.Leds);
        int side=logical<config.TopCount?0:logical<config.TopCount+config.RightCount?1:
                 logical<config.Leds-config.LeftCount?2:3;
        if(side==0 || side==3)rgb[j]=160;
        if(side==1 || side==3)rgb[j+1]=160;
        if(side==2)rgb[j+2]=160;
    }

    // Left edge RGB, right edge CMY. Moderate chroma leaves headroom for the camera.
    internal static readonly byte[,] PhotoColors = {
        {160,80,80},{80,160,80},{80,80,160},
        {80,160,160},{160,80,160},{160,160,80}
    };
    private static byte[] ReadPattern(string path,Tuning config,StripPixel[] layout)
    {
        if(!File.Exists(path))return null;
        try{
            string[] parts=File.ReadAllText(path).Split(' ');
            long until, now=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            if((parts.Length!=7 && parts.Length!=8 && parts.Length!=15) || !long.TryParse(parts[0],out until) || until<=now || until>now+((parts[1]=="9"||parts[1]=="10")?60000:15000))return null;
            var v=new int[parts.Length-1];
            for(int i=0;i<v.Length;i++)if(!int.TryParse(parts[i+1],out v[i]) || v[i]<0)return null;
            if(v.Length==14){
                if(v[0]!=8 || v[6]>4096 || v[7]>4096 || v[8]>4096 || v[9]>4096 ||
                   v[10]>15 || v[11]>3 || v[12]>1 || v[13]>4095)return null;
                int total=v[6]+v[7]+v[8]+v[9];
                if(total<1 || total>4096)return null;
                // Only the temporary pattern uses this map. Capture keeps the saved layout.
                config=new Tuning {
                    Leds=total,TopCount=v[6],RightCount=v[7],BottomCount=v[8],LeftCount=v[9],
                    Top=(v[10]&1)!=0,Right=(v[10]&2)!=0,Bottom=(v[10]&4)!=0,Left=(v[10]&8)!=0,
                    StartCorner=new[]{"top-left","top-right","bottom-right","bottom-left"}[v[11]],
                    Direction=v[12]==1?"reverse":"normal",Offset=v[13],
                    Brightness=config.Brightness,Black=config.Black
                };
                layout=MapStrip(config);
            }
            else if(v[0]==7 ? (v.Length!=7 || v[6]<100 || v[6]>1000) : v.Length!=6)return null;
            int gainMax = v[0]==8 ? 150 : 225;
            if(v[0]<1 || v[0]>10 || v[1]>gainMax || v[2]>gainMax || v[3]>gainMax ||
               v[4]<50 || v[4]>250 || v[5]>200)return null;
            var test=new Tuning {Red=v[1],Green=v[2],Blue=v[3],Gamma=v[4],Saturation=v[5],
                                 Brightness=config.Brightness,Black=config.Black};
            test.BuildCurve();
            var levels=v[0]==7?HdrSteps(v[6]):GrayLevels;
            int enabled=0,index=0;
            foreach(var pixel in layout)if(pixel.PictureSample>=0)enabled++;
            var rgb=new byte[config.Leds*3];
            for(int i=0;i<config.Leds;i++){
                if(layout[i].PictureSample<0)continue;
                int j=i*3;
                if(v[0]>=9){
                    // Three white drive levels and an ambient reference per edge, left to right or top to bottom.
                    int logical=(int)(layout[i].PerimeterPosition*config.Leds);
                    int top=config.TopCount,right=top+config.RightCount,bottom=right+config.BottomCount;
                    int len=logical<top?top:logical<right?config.RightCount:logical<bottom?config.BottomCount:config.LeftCount;
                    int local=logical<top?logical:logical<right?logical-top:logical<bottom?bottom-1-logical:config.Leds-1-logical;
                    if(v[0]==10 && (logical>=bottom || (logical>=top && logical<right))){
                        int color=local*3/len+(logical>=bottom?0:3);
                        for(int c=0;c<3;c++)rgb[j+c]=PhotoColors[color,c];
                        continue;
                    }
                    int band=local*4/len;
                    rgb[j]=rgb[j+1]=rgb[j+2]=(byte)(band==0?48:band==1?192:band==2?0:108);
                }
                else if(v[0]==8){
                    EdgeColor(rgb,j,layout[i],config);
                }
                else if(v[0]<=3)rgb[j+v[0]-1]=160;
                else if(v[0]==6){
                    rgb[j]=160;rgb[j+1]=104;rgb[j+2]=72;
                }else rgb[j]=rgb[j+1]=rgb[j+2]=(byte)(v[0]==4?160:GrayStep(index++,enabled,levels));
            }
            // Primaries and edge markers must isolate channels even at zero picture saturation.
            if(v[0]>=9){
                for(int i=0;i<rgb.Length;i++)rgb[i]=(byte)((rgb[i]*config.Brightness+50)/100);
            }
            else if(v[0]<=3 || v[0]==8)test.ApplyAudio(rgb);else test.Apply(rgb);
            return rgb;
        }catch(IOException){return null;}
        catch(UnauthorizedAccessException){return null;}
    }

    private static int udpErrors;
    private static byte sequence = 1;

    internal const int ChannelsPerPacket = 1440;
    internal static void SendDdp(UdpClient udp, System.Net.IPEndPoint endpoint, byte[] rgb, Tuning config, byte[] preview, byte[] packet)
    {
        for (int offset = 0; offset < rgb.Length; offset += ChannelsPerPacket)
        {
            int count = Math.Min(ChannelsPerPacket, rgb.Length - offset);
            if (count <= 0) break;
            bool last = offset + count == rgb.Length;
            bool raw = config.Protocol=="dnrgb";
            int header = raw ? 4 : 10;
            if(raw) {
                packet[0]=4; packet[1]=2;
                packet[2]=(byte)((offset/3)>>8); packet[3]=(byte)(offset/3);
            } else {
            packet[0] = (byte)(last ? 0x41 : 0x40);
            packet[1] = sequence;
            sequence = (byte)(sequence % 15 + 1);
            packet[2] = 0x0B;
            packet[3] = 1;
            packet[4] = (byte)(offset >> 24);
            packet[5] = (byte)(offset >> 16);
            packet[6] = (byte)(offset >> 8);
            packet[7] = (byte)offset;
            packet[8] = (byte)(count >> 8);
            packet[9] = (byte)count;
            }
            Buffer.BlockCopy(rgb, offset, packet, header, count);
            udp.Send(packet, header + count, endpoint);
            if (preview != null) {
                for (int i = 0; i < preview.Length / 3; i++) {
                    int index = (i * rgb.Length / preview.Length) * 3 - offset;
                    if (index >= 0 && index < count) Buffer.BlockCopy(packet, header + index, preview, i * 3, 3);
                }
            }
        }
    }

}

// Separate process: a missing or incompatible EFL engine cannot take down capture.
internal static class ReferenceWindow {
 const string E="libecore_evas.so.1",V="libevas.so.1";
 [DllImport(E)] static extern int ecore_evas_init();
 [DllImport(E)] static extern IntPtr ecore_evas_new(string engine,int x,int y,int w,int h,string options);
 [DllImport(E)] static extern void ecore_evas_title_set(IntPtr win,string title);
 [DllImport(E)] static extern void ecore_evas_show(IntPtr win);
 [DllImport(E)] static extern void ecore_evas_free(IntPtr win);
 [DllImport(E)] static extern IntPtr ecore_evas_get(IntPtr win);

 [DllImport(V)] static extern IntPtr evas_object_rectangle_add(IntPtr canvas);
 [DllImport(V)] static extern void evas_object_color_set(IntPtr obj,int r,int g,int b,int a);
 [DllImport(V)] static extern void evas_object_move(IntPtr obj,int x,int y);
 [DllImport(V)] static extern void evas_object_resize(IntPtr obj,int w,int h);
 [DllImport(V)] static extern void evas_object_show(IntPtr obj);
 [DllImport("libecore.so.1")] static extern int ecore_main_loop_iterate_may_block(int wait);
 static void Patch(IntPtr canvas,int x,int y,int w,int h,int r,int g,int b)
 {
     var rect=evas_object_rectangle_add(canvas);
     evas_object_color_set(rect,r,g,b,255);
     evas_object_move(rect,x,y);
     evas_object_resize(rect,w,h);
     evas_object_show(rect);
 }
 public static int Run(string file)
 {
     IntPtr win=IntPtr.Zero;
     try {
         string session=File.ReadAllText(file);
         long until;
         bool chart=session.Split(' ')[1]=="10";
         if((!chart && !session.Contains(" 9 ")) || !long.TryParse(session.Split(' ')[0],out until))return 2;
         if(ecore_evas_init()<=0)return 3;
         win=ecore_evas_new("wayland_shm",0,0,1920,1080,null);
         if(win==IntPtr.Zero)return 4;
         ecore_evas_title_set(win,"AmbilightReference");
         var canvas=ecore_evas_get(win);
         Patch(canvas,0,0,1920,1080,0,0,0);
         // Marker centers at 15/85% across and 20/80% down.
         Patch(canvas,208,136,160,160,88,88,88);
         Patch(canvas,1552,136,160,160,88,88,88);
         Patch(canvas,208,784,160,160,88,88,88);
         Patch(canvas,1552,784,160,160,88,88,88);
         Patch(canvas,672,378,576,324,160,160,160);
         if(chart){
             Patch(canvas,720,232,96,96,48,48,48);
             Patch(canvas,912,232,96,96,108,108,108);
             Patch(canvas,1104,232,96,96,192,192,192);
             var colors=WledAmbiPpi.PhotoColors;
             for(int i=0;i<6;i++)
                 Patch(canvas,(i<3?432:1392),312+180*(i%3),96,96,colors[i,0],colors[i,1],colors[i,2]);
         }
         ecore_evas_show(win);
         var clock=Stopwatch.StartNew();
         while(clock.ElapsedMilliseconds<60000 && DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()<until){
             if(!File.Exists(file)||File.ReadAllText(file)!=session)break;
             ecore_main_loop_iterate_may_block(0);
             System.Threading.Thread.Sleep(45);
         }
         return 0;
     } catch(Exception){return 5;}
     finally {if(win!=IntPtr.Zero)ecore_evas_free(win);}
 }
}
