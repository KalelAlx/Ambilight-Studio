using System;
using System.IO;
using System.Threading;
class Checks
{
    static void Require(bool value) { if (!value) throw new Exception("WLED helper regression"); }
    sealed class TestBinding : PlaybackBinding
    {
        public string Key = "original";
        public TestBinding() : base(null) {}
        internal override string Identity() { return Key; }
    }
    static void Identity(string root)
    {
        string card = Path.Combine(root,"card0");
        string file = Path.Combine(card,"pcm5c","info");
        Directory.CreateDirectory(Path.GetDirectoryName(file));
        File.WriteAllText(Path.Combine(card,"id"), "sdpaudio\n");
        string machine = Path.Combine(card,"device"), kernel = Path.Combine(root,"release");
        Directory.CreateDirectory(machine);
        File.WriteAllText(kernel,"5.4.77");
        File.WriteAllLines(Path.Combine(machine,"uevent"),new[]{"DRIVER=sdp-mc-audio","OF_COMPATIBLE_0=samsung,sdp-mc-audio","OF_FULLNAME=/sdp-mc-audio@00A00000"});
        for(int i=0;i<3;i++){
            string dump=Directory.CreateDirectory(Path.Combine(machine,"PCM DUMP"+i)).FullName;
            File.WriteAllText(Path.Combine(dump,"dapm_widget"),"");
            string pcm=Directory.CreateDirectory(Path.Combine(card,"pcmC0D"+(5+i)+"c")).FullName;
            File.WriteAllText(Path.Combine(pcm,"uevent"),"");
        }
        Require(TvAudioCapture.SdpDumpLayout(card,kernel));
        File.WriteAllText(kernel,"different");
        Require(!TvAudioCapture.SdpDumpLayout(card,kernel));
        File.WriteAllText(kernel,"5.4.77");
        Directory.CreateDirectory(Path.Combine(card,"pcmC0D8c"));
        Require(!TvAudioCapture.SdpDumpLayout(card,kernel));
        File.Delete(Path.Combine(machine,"PCM DUMP0","dapm_widget"));
        Require(!TvAudioCapture.SdpDumpLayout(card,kernel));
        string header = "card: 0\ndevice: 5\nstream: CAPTURE\n";
        foreach (var label in new[] { "id: 5\nname: ", "id: mic0 cap\nname: microphone",
            "id: pcm dump0 pcmdump0 codec-5\nname: microphone" })
        {
            File.WriteAllText(file, header + label);
            Require(TvAudioCapture.PlaybackDevice(root) == null);
        }
        File.WriteAllText(file,header + "id: pcm dump0 pcmdump0 codec-5\nname: ");
        Require(TvAudioCapture.PlaybackDevice(root) == "hw:0,5");
        var binding = new TestBinding();
        Require(TvAudioCapture.PlaybackDevice(root,binding) == "hw:0,5");
        File.WriteAllText(file,header + "id: 5\nname: ");
        Require(TvAudioCapture.PlaybackDevice(root,binding) == "hw:0,5");
        File.WriteAllText(file,header + "id: 5\nname: microphone");
        Require(TvAudioCapture.PlaybackDevice(root,binding) == null);
        File.WriteAllText(file,header + "id: 5\nname: ");
        binding.Key = "replacement";
        Require(TvAudioCapture.PlaybackDevice(root,binding) == null);
        File.Delete(file);
        file = Path.Combine(card,"pcm6c","info");
        Directory.CreateDirectory(Path.GetDirectoryName(file));
        File.WriteAllText(file,header.Replace("device: 5","device: 6")+"id: pcm dump1 pcmdump1 codec-6\nname: ");
        Require(TvAudioCapture.PlaybackDevice(root) == "hw:0,6");
        File.WriteAllText(Path.Combine(card,"id"),"USBMic");
        Require(TvAudioCapture.PlaybackDevice(root) == null);
    }
    static unsafe void PictureBorders()
    {
        const int w=320,h=180,stride=352;
        var border=new WledAmbiPpi.PictureBorder();
        var image=new byte[stride*h];
        fixed(byte* buf=image)
        {
            void Frame(int top,int bottom,int left,int right,byte black)
            {
                for(int y=0;y<h;y++) for(int x=0;x<w;x++)
                    image[y*stride+x]=y<top || y>=h-bottom || x<left || x>=w-right?black:(byte)100;
            }
            Frame(22,24,0,0,16);
            for(int i=0;i<2;i++)border.Scan(buf,stride,h,w,true);
            Require(border.Inset==0);
            border.Scan(buf,stride,h,w,true);
            Require(border.Inset==24);
            Frame(h,0,0,0,16);
            for(int i=0;i<5;i++)border.Scan(buf,stride,h,w,true);
            Require(border.Inset==24);
            Frame(0,0,0,0,16);
            for(int i=0;i<3;i++)border.Scan(buf,stride,h,w,true);
            Require(border.Inset==0);
            Frame(10,30,0,0,16);
            for(int i=0;i<5;i++)border.Scan(buf,stride,h,w,true);
            Require(border.Inset==0);
            Frame(0,0,35,38,28);
            for(int i=0;i<3;i++)border.Scan(buf,stride,w,h,false);
            Require(border.Inset==38);
        }
    }
    static void HybridChecks()
    {
        var plane=new byte[538*3];
        var output=new byte[plane.Length];
        var rgb=new int[12];
        var anchor=new int[12];
        Array.Fill(plane,(byte)100);
        rgb[0]=11;
        Require(!WledAmbiPpi.Fuse(plane,anchor,rgb,output,"average"));
        rgb[0]=64;
        Require(WledAmbiPpi.Fuse(plane,anchor,rgb,output,"average"));
        Require(output[85*3]>100 && output[0]==100 && output[172*3]==100);
        Require(!WledAmbiPpi.Fuse(plane,anchor,rgb,output,"side"));
        rgb[3]=64;
        int corner=100;
        for(int d=0;d<=255;d++)
        {
            rgb[6]=d;
            WledAmbiPpi.Fuse(plane,anchor,rgb,output,"average");
            Require(Math.Abs(output[0]-corner)<=1 && output[0]<=116);
            if(d<=12 || d>=120)Require(output[0]==100);
            corner=output[0];
        }
        Array.Fill(rgb,64);
        Require(WledAmbiPpi.Fuse(plane,anchor,rgb,output,"side") && output[0]==output[537*3]);
        Array.Fill(rgb,255);
        Require(!WledAmbiPpi.Fuse(plane,anchor,rgb,output,"average") && output[0]==100);
        Require(!WledAmbiPpi.Fuse(plane,rgb,anchor,output,"average") && output[0]==100);
        Require(!WledAmbiPpi.MajorTransition(plane,output));
        Array.Fill(output,(byte)0);
        Require(WledAmbiPpi.MajorTransition(plane,output) && WledAmbiPpi.MajorTransition(output,plane));
        Require(!WledAmbiPpi.Fuse(plane,rgb,rgb,output,"average"));
        var hybrid=new WledAmbiPpi.Hybrid();
        var scene=new byte[538*3];
        Array.Fill(scene,(byte)80);
        hybrid.Native(scene,0,0,960,540,1);
        int epoch=hybrid.SceneEpoch;
        hybrid.Native(scene,0,0,960,540,2);
        hybrid.CompleteSweep(epoch,new int[12],"average");
        var motion=(byte[])scene.Clone();
        Array.Fill(motion,(byte)88);
        hybrid.Native(motion,0,0,960,540,3);
        hybrid.Native(motion,0,0,960,540,4);
        hybrid.CompleteSweep(epoch,new int[]{64,0,0,0,0,0,0,0,0,0,0,0},"average");
        Require(hybrid.Sweeps==2 && hybrid.Corrections==1 && hybrid.Rebases==1);
        var cut=new byte[538*3];
        hybrid.Native(cut,0,0,960,540,5);
        hybrid.CompleteSweep(epoch,rgb,"average");
        epoch=hybrid.SceneEpoch;
        hybrid.Native(cut,0,.1,960,540,6);
        hybrid.CompleteSweep(epoch,rgb,"average");
        epoch=hybrid.SceneEpoch;
        hybrid.Native(cut,0,.1,640,360,7);
        hybrid.CompleteSweep(epoch,rgb,"average");
        Require(hybrid.Sweeps==2 && hybrid.Corrections==1 && hybrid.Rebases==4);
        hybrid.CompleteSweep(hybrid.SceneEpoch,rgb,"average");
        Require(hybrid.Sweeps==3 && hybrid.Corrections==1);
        Console.WriteLine("PASS Hybrid sweeps across frames, scene cuts and geometry changes");
        Console.WriteLine("PASS Hybrid noise, locality, agreement, bounds and reset");
    }
    static void SamplerBackoffAndInterpolation()
    {
        foreach (int n in new[] { 4, 8, 16 })
        {
            var clockwise = WledAmbiPpi.SamplerOrder(n, false);
            for (int i = 0; i < n; i++) Require(clockwise[i] == i);
            var edges = new int[n*3];
            Require(WledAmbiPpi.EdgePeak(edges,n,true) == 0);
            edges[0] = 19;
            edges[n*3-1] = 20;
            Require(WledAmbiPpi.EdgePeak(edges,n,true) == 19);
            Require(WledAmbiPpi.EdgePeak(edges,n,false) == 20);
            edges[n*3/2+1] = 20;
            Require(WledAmbiPpi.EdgePeak(edges,n,true) == 20);
            var order = WledAmbiPpi.SamplerOrder(n);
            var seen = new bool[n];
            Require(order.Length == n);
            for (int i = 0; i < n; i++)
            {
                Require(!seen[order[i]]);
                seen[order[i]] = true;
                if (i % 2 == 1) Require(order[i] == order[i-1] + n/2);
            }
            int top = n == 16 ? 5 : n/4;
            Require(order[0] < top && order[2] >= top && order[2] < n/2);
            if (n == 8) Require(order[4] < top && order[6] >= top && order[6] < n/2);
        }
        int[] rgb = { 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255 };
        int[] spots = { 2, 1, 1, 1 };
        var blocks = WledAmbiPpi.MapRegions(rgb, spots, false);
        var blend = WledAmbiPpi.MapRegions(rgb, spots, true);
        var reuse = new byte[blend.Length];
        Require(Object.ReferenceEquals(reuse,WledAmbiPpi.MapRegions(rgb,spots,true,reuse)));
        for(int j=0;j<reuse.Length;j++) Require(reuse[j]==blend[j]);
        Require(blocks[85*3] == 0 && blocks[86*3] == 255);
        Require(blend[85*3] > 0 && blend[86*3] < 255);
        Require(blend[171*3] == 255 && blend[172*3] == 0 && blend[172*3+1] == 255);
        Require(WledAmbiPpi.NativeRetryDelay(2, true) == 0);
        Require(WledAmbiPpi.NativeRetryDelay(3, true) == 5000);
        Require(WledAmbiPpi.NativeRetryDelay(4, true) == 10000);
        Require(WledAmbiPpi.NativeRetryDelay(10, true) == 20000);
        Require(WledAmbiPpi.NativeRetryDelay(10, false) == 500);
        Console.WriteLine("PASS sampler retry backoff and edge interpolation");
    }

    static void SamplerCompatibility()
    {
        foreach (string family in new[] { "ppi_ve", "ve", "cs_ve" })
        {
            var symbols = new System.Collections.Generic.Dictionary<string, IntPtr> {
                [family + "_get_rgb_measure_condition"] = new IntPtr(1),
                [family + "_set_rgb_measure_position"] = new IntPtr(2),
                [family + "_get_rgb_measure_pixel"] = new IntPtr(3)
            };
            var api = WledAmbiPpi.ResolveSampler(name => symbols.TryGetValue(name, out var ptr) ? ptr : IntPtr.Zero);
            Require(api.Family == family && api.Error == null);
            Require(api.Condition == new IntPtr(1) && api.Position == new IntPtr(2) && api.Pixel == new IntPtr(3));
        }
        Require(WledAmbiPpi.ResolveSampler(name => new IntPtr(1)).Family == "ppi_ve");
        var partial = WledAmbiPpi.ResolveSampler(name =>
            name == "ppi_ve_get_rgb_measure_pixel" ? IntPtr.Zero : new IntPtr(1));
        Require(partial.Family == "ve");
        var mixed = WledAmbiPpi.ResolveSampler(name =>
            name == "ppi_ve_get_rgb_measure_condition" || name == "ve_set_rgb_measure_position" ||
            name == "cs_ve_get_rgb_measure_pixel" ? new IntPtr(1) : IntPtr.Zero);
        Require(mixed.Family == null && mixed.Error.Contains("ppi_ve_set_rgb_measure_position"));
        Require(mixed.Condition == IntPtr.Zero && mixed.Position == IntPtr.Zero && mixed.Pixel == IntPtr.Zero);
        Require(!WledAmbiPpi.UseSampler(false, false, true, 2));
        Require(WledAmbiPpi.UseSampler(false, false, true, 3));
        Require(WledAmbiPpi.UseSampler(false, false, true, 15));
        Require(!WledAmbiPpi.UseSampler(false, true, true, 3));
        Require(WledAmbiPpi.UseSampler(true, true, true, 0));
        Require(WledAmbiPpi.UseSampler(false, false, false, 0));
        Console.WriteLine("PASS sampler family selection, partial APIs and picture fallback");
    }

    static void PrimaryChecks(string tmp)
    {
        var method=typeof(WledAmbiPpi).GetMethod("ReadPattern",System.Reflection.BindingFlags.NonPublic|System.Reflection.BindingFlags.Static);
        var map=typeof(WledAmbiPpi).GetMethod("MapStrip",System.Reflection.BindingFlags.NonPublic|System.Reflection.BindingFlags.Static);
        var config=new Tuning {Leds=4,TopCount=1,BottomCount=1,LeftCount=1,RightCount=1,Brightness=100};
        var layout=map.Invoke(null,new object[]{config});
        string path=System.IO.Path.Combine(tmp,"calibration");
        foreach(int saturation in new[]{0,10,100,200})
        for(int step=1;step<=3;step++){
            System.IO.File.WriteAllText(path,(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()+10000)+" "+step+" 100 100 100 100 "+saturation);
            var rgb=(byte[])method.Invoke(null,new object[]{path,config,layout});
            Require(rgb.Length==12);
            for(int i=0;i<rgb.Length;i++)Require(rgb[i]==(i%3==step-1?160:0));
        }
        System.IO.File.WriteAllText(path,(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()+10000)+" 8 100 100 100 100 100 2 1 1 1 13 0 0 0");
        var draft=(byte[])method.Invoke(null,new object[]{path,config,layout});
        Require(draft.Length==15 && draft[0]==160 && draft[3]==160 && draft[7]==0 &&
                draft[11]==160 && draft[12]==160 && draft[13]==160);
        Require(config.Leds==4 && config.TopCount==1);
        config.Leds=16;config.TopCount=config.BottomCount=config.LeftCount=config.RightCount=4;
        config.StartCorner="top-left";config.Direction="normal";config.Gamma=200;config.Red=150;
        layout=map.Invoke(null,new object[]{config});
        System.IO.File.WriteAllText(path,(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()+50000)+" 9 100 100 100 100 100");
        var photo=(byte[])method.Invoke(null,new object[]{path,config,layout});
        int[] expected={48,192,0,108,48,192,0,108,108,0,192,48,108,0,192,48};
        for(int i=0;i<48;i++)Require(photo[i]==expected[i/3]);
        System.IO.File.WriteAllText(path,(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()+50000)+" 10 100 100 100 100 100");
        var chart=(byte[])method.Invoke(null,new object[]{path,config,layout});
        Require(chart[3]==192 && chart[12]==80 && chart[13]==160 && chart[14]==160);
        Require(chart[45]==160 && chart[46]==80 && chart[47]==80);
        Console.WriteLine("PASS single photo grayscale and color bands");
        Console.WriteLine("PASS temporary strip mapping and disabled edges");
        Console.WriteLine("PASS isolated RGB tests independent of saturation");
    }
    static void OutputChecks()
    {
        var entry=typeof(WledAmbiPpi).GetMethod("Main",System.Reflection.BindingFlags.NonPublic|System.Reflection.BindingFlags.Static);
        Require((int)entry.Invoke(null,new object[]{new[]{"--check-output"}})==0);
    }
    static void Ownership()
    {
        ManualResetEventSlim inside=new ManualResetEventSlim(), finish=new ManualResetEventSlim(), released=new ManualResetEventSlim();
        int starts=0, releases=0, captureThread=0;
        var worker=new PictureWorker(wanted => {
            captureThread=Thread.CurrentThread.ManagedThreadId;
            Interlocked.Increment(ref starts);inside.Set();finish.Wait();
            // Even a rapid off/on cannot cancel the previous owner's stop.
            if(starts==1)Require(!wanted());
        }, () => {
            Require(captureThread==Thread.CurrentThread.ManagedThreadId);
            Interlocked.Increment(ref releases);released.Set();
        });
        worker.Update(true);Require(inside.Wait(2000));
        worker.Update(false);worker.Update(true);
        Require(starts==1 && releases==0);
        finish.Set();Require(released.Wait(2000));
        Require(SpinWait.SpinUntil(()=>{worker.Update(true);return Volatile.Read(ref starts)>=2;},2000));
        worker.Shutdown();
        Require(starts==2 && releases==2);
        worker.Update(true);
        Require(starts==2);
        inside.Reset();finish.Reset();released.Reset();
        var stoppedAudio=new ManualResetEventSlim();
        var blocked=new PictureWorker(wanted=>{inside.Set();finish.Wait();Require(!wanted());},
            ()=>released.Set(),()=>stoppedAudio.Set());
        blocked.Update(true);Require(inside.Wait(2000));
        var drain=new Thread(blocked.Shutdown);
        drain.Start();
        Require(stoppedAudio.Wait(2000) && !drain.Join(50) && !released.IsSet);
        finish.Set();Require(drain.Join(2000) && released.IsSet);
        blocked.Shutdown();
    }
    static unsafe void ProjectionChecks()
    {
        var projection=new WledAmbiPpi.EdgeProjection();
        var t=new Tuning { ExtensionDistance=12, LightDiffusion=0 };
        const int stride=128, size=96, inset=16;
        byte[] y=new byte[stride*stride],uv=new byte[stride*stride/2];
        Array.Fill(uv,(byte)128);
        fixed(byte* yp=y, cp=uv)
        for(int side=0;side<4;side++)
        foreach(int direction in new[]{-1,0,1})
        {
            // Bright narrow stripe inside black bars, clockwise on each side.
            Array.Clear(y,0,y.Length);
            for(int depth=0;depth<14;depth++)
            for(int i=0;i<size;i++){
                int x=side==0?i:side==1?size-1-depth:side==2?size-1-i:depth;
                int row=side==0?depth:side==1?i:side==2?size-1-depth:size-1-i;
                y[(row+inset)*stride+x+inset]=(byte)(Math.Abs(i-48-direction*(depth-1))<=3?210:16);
            }
            projection.Load(yp,cp,stride,stride,inset,inset,size,size,side);
            int projected=48-12*direction;
            t.ExtensionDistance=12;t.LightDiffusion=0;
            Require(projection.Sample(projected,t).Y==210 && projection.Sample(projected+6,t).Y==16);
            Require(projection.Sample(0,t).Y==16 && projection.Sample(size-1,t).Y==16);
            t.ExtensionDistance=0;
            Require(projection.Sample(48,t).Y==210);
            t.LightDiffusion=100;t.EdgeDefinition=0;
            int soft=projection.Sample(48,t).Y;
            Require(soft>16 && soft<210);
            t.EdgeDefinition=100;
            Require(projection.Sample(48,t).Y==210);
        }
        // Five lit LED centers on a 28px square become three. Corners
        // lose only the inner boundary. A one-LED highlight survives.
        fixed(byte* yp=y, cp=uv){
            for(int x=0;x<size;x++)y[(inset+1)*stride+inset+x]=(byte)(x<28 || x>=36&&x<64 || x==80?210:16);
            projection.Load(yp,cp,stride,stride,inset,inset,size,size,0);
            t.LightDiffusion=0;t.ExtensionDistance=0;t.Footprint=6;
            Require(projection.Sample(0,t).Y==210 && projection.Sample(22,t).Y==16);
            Require(projection.Sample(38,t).Y==16 && projection.Sample(61,t).Y==16);
            foreach(int x in new[]{44,50,55,80})Require(projection.Sample(x,t).Y==210);
            t.Footprint=16;
            Require(projection.Sample(80,t).Y==210 && projection.Sample(50,t).Y==210);
        }
        Console.WriteLine("PASS Screen Extension on four cropped edges, both slopes, width and diffusion");
    }
    static void CombinedDynamics()
    {
        Require(WledAmbiPpi.CombinedGain(0, 0, 0) == 1 && WledAmbiPpi.CombinedGain(1, 0, 0) == 1);
        Require(WledAmbiPpi.CombinedGain(0, 1, 1) == 0 && WledAmbiPpi.CombinedGain(0.55, 1, 1) == 1);
        Require(WledAmbiPpi.CombinedGain(0.4, 1, 1) > 0.8);
        var ramp = new WledAmbiPpi.PictureRamp(6);
        var colors = new byte[6];
        ramp.Render(colors,true,0,40,60);
        colors[0]=60;
        ramp.Render(colors,true,100,40,60);
        Require(ramp.Output[0]>0 && ramp.Output[0]<20);
        ramp.Render(colors,true,150,40,60);
        Require(ramp.Output[0]>=40 && ramp.Output[0]<45);
        ramp.Render(colors,false,199,40,60);
        Require(ramp.Output[0]==60);
        Array.Fill(colors,(byte)255);
        Require(ramp.Render(colors,true,200,40,60)==0 && ramp.Output[0]==255);
        Array.Clear(colors,0,colors.Length);
        Require(ramp.Render(colors,true,300,300,60)==300 && ramp.Output[0]==0);
        Array.Fill(colors,(byte)255);
        Require(ramp.Render(colors,true,400,300,60)==0);
        Array.Clear(colors,0,colors.Length);
        Require(ramp.Render(colors,true,1400,300,60)==300);
        var fadeTail=new byte[]{1,0,0,2,1,1};
        WledAmbiPpi.EndFade(fadeTail,0);
        WledAmbiPpi.EndFade(fadeTail,3);
        Require(fadeTail[0]==0 && fadeTail[3]==2 && fadeTail[4]==1);
        // Replay identical 10 Hz changes at 60 Hz with 40 ms smoothing.
        ramp.Reset();
        Array.Clear(colors,0,colors.Length);
        double baseline=0, peakBefore=0, peakAfter=0;
        int previous=0, halfBefore=0, halfAfter=0;
        for(int i=0;i<18;i++){
            if(i==6)colors[0]=60;
            ramp.Render(colors,i%2==0,i*1000.0/60,40,60);
            double old=baseline;
            baseline+=(colors[0]-baseline)*(1-Math.Exp(-1000.0/60/40));
            peakBefore=Math.Max(peakBefore,baseline-old);
            peakAfter=Math.Max(peakAfter,ramp.Output[0]-previous);
            previous=ramp.Output[0];
            if(baseline>=30 && halfBefore==0)halfBefore=i;
            if(previous>=30 && halfAfter==0)halfAfter=i;
        }
        Require(peakAfter<peakBefore && halfAfter<=halfBefore+1 && previous==60);
        Console.WriteLine("Replay peak step {0:F1} to {1:F1}, half-rise shift {2} frames",peakBefore,peakAfter,halfAfter-halfBefore);
        Console.WriteLine("PASS interpolation, duplicate samples, settling and cut bypass");
        var analyzer = new AudioAnalyzer();
        // Identical bass burst: longer smoothing preserves onset detection
        // while reducing the first step and extending the visible tail.
        double priorStep=2, priorTail=-1, priorBand=-1;
        foreach(int ms in new[]{0,80,500})
        {
            var input=new byte[AudioAnalyzer.BlockBytes];
            var tune=new Tuning { AudioSmoothing=ms };
            var detector=new AudioAnalyzer();
            for(int n=0;n<50;n++){
                for(int i=0;i<AudioAnalyzer.Frames;i++){
                    short v=(short)(n<10 ? 6000*Math.Sin(2*Math.PI*60*(480*n+i)/48000) : 0);
                    int k=4*i;input[k]=input[k+2]=(byte)v;input[k+1]=input[k+3]=(byte)(v>>8);
                }
                var f=detector.Analyze(input,tune);
                if(n==1){ Require(f.Beat>0.5 && f.Intensity<priorStep);priorStep=f.Intensity; }
                if(n==40){
                    Require(f.Intensity>priorTail && f.Bass>priorBand);
                    priorTail=f.Intensity;priorBand=f.Bass;
                    Console.WriteLine("Smoothing {0} ms: onset {1:F3}, tail {2:F3}",ms,priorStep,priorTail);
                }
            }
        }
        var config = new Tuning {AudioSensitivity=100, AudioSmoothing=0};
        var block = new byte[AudioAnalyzer.BlockBytes];
        double low=1, high=0;
        for (int n=0;n<1000;n++)
        {
            // Steady master with a modest bass accent every half second, then silence and one isolated hit.
            double amplitude=n<700 ? (n%50<12 ? 0.16 : 0.12) : n==990 ? 0.40 : 0;
            for(int i=0;i<AudioAnalyzer.Frames;i++)
            {
                short v=(short)(32767*amplitude*Math.Sin(2*Math.PI*100*i/48000));
                int k=i*4; block[k]=block[k+2]=(byte)v; block[k+1]=block[k+3]=(byte)(v>>8);
            }
            var frame=analyzer.Analyze(block, config);
            if(n==23)Require(frame.WindowId==0);
            if(n==24)Require(frame.WindowId>0 && frame.WindowRms>0 && frame.WindowAccent>0);
            if(n==949)Require(frame.WindowRms==0 && frame.WindowAccent==0);
            if(n>=500 && n<700){low=Math.Min(low,frame.Level);high=Math.Max(high,frame.Level);}
            if(n>=980 && n<990)Require(frame.Level<0.05);
        }
        Require(high-low>0.15);
        var active=new AudioAnalyzer.Frame {Intensity=1};
        var layout=WledAmbiPpi.MapStrip(config);
        config.AudioReaction="intensity";config.AudioBlend=100;
        foreach(int ms in new[]{0,80,243,500}){
            var pixels=new byte[layout.Length*3];
            Array.Fill(pixels,(byte)255);
            double alpha=WledAmbiPpi.AudioAlpha(ms,1000.0/60,0.5);
            WledAmbiPpi.RenderReaction(pixels,layout,0,config,active,true,new double[layout.Length],null,1,alpha);
            Require(pixels[0]==(byte)Math.Round(255*alpha));
            Console.WriteLine("Final gain onset {0} ms: {1}/255",ms,pixels[0]);
        }
        Console.WriteLine("Combined music accent range {0:F2} to {1:F2}", low,high);
    }
    static void TuningAndRuntimeSafety(string root)
    {
        // Minimal JSON with only IsRequired fields must preserve controls.json defaults via [OnDeserializing].
        string minJson = "{\"Hdr\":\"auto\",\"Saturation\":100,\"Brightness\":100,\"Gamma\":100,\"Reference\":203,\"Black\":0,\"Red\":100,\"Green\":100,\"Blue\":100,\"Smooth\":125,\"CaptureHz\":60,\"SendHz\":62,\"Source\":\"auto\",\"Fallback\":16,\"Bars\":\"both\",\"Depth\":16,\"SampleMode\":\"average\",\"Offset\":0,\"Direction\":\"normal\",\"Wled\":\"192.168.2.10\",\"Leds\":538,\"Zones\":512,\"ZonesMode\":\"match\",\"StartCorner\":\"bottom-left\"}";
        string cfgPath = Path.Combine(root, "tuning.json");
        File.WriteAllText(cfgPath, minJson);
        var fallback = new Tuning();
        var loaded = Tuning.ReadFrom(cfgPath, fallback);
        Require(loaded != fallback);
        Require(WledAmbiPpi.CanSendTo(loaded, "192.168.2.10"));
        Require(!WledAmbiPpi.CanSendTo(loaded, null));
        File.WriteAllText(cfgPath, minJson.Replace("192.168.2.10","192.168.2.11"));
        var switched = Tuning.ReadFrom(cfgPath, loaded);
        Require(switched.Wled == "192.168.2.11" && !WledAmbiPpi.CanSendTo(switched, loaded.Wled));
        File.WriteAllText(cfgPath, minJson);
        Require(loaded.InterleaveSampler != false);
        Require(loaded.Red==100 && loaded.AudioSmoothing==80);
        File.WriteAllText(cfgPath,minJson.Insert(1, "\"AudioSampling\":\"beats\",\"AudioReaction\":\"bass\","));
        var loadedBeat=Tuning.ReadFrom(cfgPath,fallback);
        Require(loadedBeat.AudioReaction=="bass");
        File.WriteAllText(cfgPath,minJson.Replace("\"Red\":100","\"Red\":99").Replace("\"Blue\":100","\"Blue\":75"));
        var calibrated = Tuning.ReadFrom(cfgPath,fallback);
        Require(calibrated.Red==99 && calibrated.Green==100 && calibrated.Blue==75);
        byte[] neutral={100,100,100};
        calibrated.Apply(neutral);
        Require(neutral[0]==99 && neutral[1]==100 && neutral[2]==75);
        File.WriteAllText(cfgPath,minJson.Replace("\"Red\":100","\"Red\":226"));
        Require(Tuning.ReadFrom(cfgPath,fallback)==fallback);
        File.WriteAllText(cfgPath, minJson.Insert(1, "\"InterleaveSampler\":false,"));
        Require(Tuning.ReadFrom(cfgPath, fallback).InterleaveSampler == false);
        Require(loaded.SamplerSpeed=="adaptive" && loaded.SamplerDelay(20)==33);
        Require(new Tuning {SamplerSpeed="compatible"}.SamplerDelay(20)==20);
        Require(new Tuning {SamplerSpeed="stable"}.SamplerDelay(20)==33);
        Require(new Tuning {SamplerSpeed="stable"}.SamplerDelay(40)==40);
        var v=new WledAmbiPpi.SlotValidator();
        Require(WledAmbiPpi.SlotValidator.Suspicious(1,70));
        Require(!WledAmbiPpi.SlotValidator.Suspicious(1,1));
        Require(WledAmbiPpi.SlotValidator.Suspicious(45,80));
        v.Observe(true,true);Require(v.Delay==16);
        v.Observe(true,true);Require(v.Delay==33 && v.Rejected==2);
        for(int j=0;j<127;j++)v.Observe(false,false);
        Require(v.Delay==33);
        v.Observe(false,false);Require(v.Delay==16);
        v.Reset();Require(v.Rejected==0 && v.Rechecks==0);
        Require(new Tuning { SamplerSpeed = "fast" }.SamplerDelay(20) == 16);
        Require(new Tuning { SamplerSpeed = "experimental" }.SamplerDelay(20) == 12);
        Require(new Tuning { SamplerSpeed = "fast" }.SamplerDelay(10) == 10);
        Require(new Tuning { SamplerSpeed = "unknown" }.SamplerDelay(30) == 30);
        Require(loaded.AudioBlend == 35);
        Require(loaded.AudioSensitivity == 100);
        Require(loaded.Protocol == "ddp");
        Require(loaded.HasTarget);

        File.WriteAllText(cfgPath, minJson.Replace("\"Brightness\":100", "\"Brightness\":50"));
        var dimmed = Tuning.ReadFrom(cfgPath, loaded);
        byte[] picture = {200, 100, 50}, audio = {200, 100, 50};
        dimmed.Apply(picture);
        dimmed.ApplyAudio(audio);
        Require(picture[0] == 100 && picture[1] == 50 && picture[2] == 25);
        Require(audio[0] == 100 && audio[1] == 50 && audio[2] == 25);

        // Out-of-range Depth, negative Smooth, and malformed/non-private Wled must be rejected or marked non-target.
        File.WriteAllText(cfgPath, minJson.Replace("\"Depth\":16", "\"Depth\":500"));
        Require(Tuning.ReadFrom(cfgPath, loaded) == loaded);
        File.WriteAllText(cfgPath, minJson.Replace("\"Smooth\":125", "\"Smooth\":-5"));
        Require(Tuning.ReadFrom(cfgPath, loaded) == loaded);
        File.WriteAllText(cfgPath, minJson.Replace("192.168.2.10", "not-an-ip"));
        Require(Tuning.ReadFrom(cfgPath, loaded) == loaded);
        File.WriteAllText(cfgPath, minJson.Replace("192.168.2.10", "192.0.2.10"));
        Require(!Tuning.ReadFrom(cfgPath, loaded).HasTarget);
        Require(!Tuning.IsPrivateTarget("0.0.0.0"));
        Require(!Tuning.IsPrivateTarget("127.0.0.1"));
        Require(!Tuning.IsPrivateTarget("169.254.1.1"));
        Require(!Tuning.IsPrivateTarget("224.0.0.1"));
        Require(!Tuning.IsPrivateTarget("255.255.255.255"));
        Require(!Tuning.IsPrivateTarget("172.32.0.1"));
        Require(!Tuning.IsPrivateTarget("192.168.1.01"));
        Require(Tuning.IsPrivateTarget("192.168.1.50"));
        Require(Tuning.IsPrivateTarget("10.3.1.13"));
        Require(Tuning.IsPrivateTarget("172.31.2.1"));

        // WriteRuntimeFile writes atomically and refuses symlink targets and symlink directories.
        string runtime = Path.Combine(root, "rt");
        Directory.CreateDirectory(runtime);
        Require(WledAmbiPpi.WriteRuntimeFile(runtime, "rate.txt", "ok"));
        Require(File.ReadAllText(Path.Combine(runtime, "rate.txt")) == "ok");
        string victim = Path.Combine(root, "victim.txt");
        File.WriteAllText(victim, "untouched");
        string symFile = Path.Combine(runtime, "preview.b64");
        File.CreateSymbolicLink(symFile, victim);
        Require(!WledAmbiPpi.WriteRuntimeFile(runtime, "preview.b64", "overwritten"));
        Require(File.ReadAllText(victim) == "untouched");
        string symDir = Path.Combine(root, "rt-link");
        Directory.CreateSymbolicLink(symDir, runtime);
        Require(!WledAmbiPpi.WriteRuntimeFile(symDir, "rate.txt", "bad"));
        Require(File.ReadAllText(Path.Combine(runtime, "rate.txt")) == "ok");

        string heartbeat = Path.Combine(runtime, "capture-heartbeat");
        DateTime now = DateTime.UtcNow;
        Require(!WledAmbiPpi.HasCaptureHeartbeat(runtime, now));
        File.WriteAllText(heartbeat, "");
        File.SetLastWriteTimeUtc(heartbeat, now.AddSeconds(-2));
        Require(WledAmbiPpi.HasCaptureHeartbeat(runtime, now));
        Require(!WledAmbiPpi.HasCaptureHeartbeat(symDir, now));
        Require(!WledAmbiPpi.HasCaptureHeartbeat(runtime, now.AddSeconds(7)));
        long second = System.Diagnostics.Stopwatch.Frequency;
        Require(WledAmbiPpi.HasCaptureHeartbeat(runtime, now.AddMinutes(-1), second));
        Require(!WledAmbiPpi.HasCaptureHeartbeat(runtime, now.AddMinutes(-1).AddSeconds(9), 10 * second));
        File.SetLastWriteTimeUtc(heartbeat, now.AddMinutes(-1).AddSeconds(9));
        Require(WledAmbiPpi.HasCaptureHeartbeat(runtime, now.AddMinutes(-1).AddSeconds(9), 10 * second));
        File.Delete(heartbeat);
        File.CreateSymbolicLink(heartbeat, victim);
        Require(!WledAmbiPpi.HasCaptureHeartbeat(runtime, now.AddSeconds(1)));
    }
    static void TransportChecks()
    {
        var config=new Tuning { Lighting="screen-audio",AudioBlend=0 };
        Require(!config.WantsAudio);
        config.AudioBlend=1;
        Require(config.WantsAudio);
        config.Lighting="screen";
        Require(!config.WantsAudio);
        config.Lighting="tv-audio";config.AudioBlend=0;
        Require(config.WantsAudio);
        var hybrid=new WledAmbiPpi.Hybrid();
        var scratch=new byte[538*3];
        hybrid.Native(scratch,0,0,960,540,1);
        Array.Fill(scratch,(byte)180);
        hybrid.Native(scratch,0,0,960,540,2);
        Require(hybrid.Rebases==2);
        using var rx=new System.Net.Sockets.UdpClient(new System.Net.IPEndPoint(System.Net.IPAddress.Loopback,0));
        using var tx=new System.Net.Sockets.UdpClient();
        rx.Client.ReceiveTimeout=2000;
        var target=(System.Net.IPEndPoint)rx.Client.LocalEndPoint;
        var sender=new System.Net.IPEndPoint(System.Net.IPAddress.Any,0);
        var packet=new byte[1450];
        var preview=new byte[144];
        foreach(var protocol in new[]{"ddp","dnrgb"})
        foreach(int n in new[]{538,480,1,481,4096}){
            config.Protocol=protocol;
            var rgb=new byte[3*n];
            for(int k=0;k<rgb.Length;k++)rgb[k]=(byte)(k%251);
            WledAmbiPpi.SendDdp(tx,target,rgb,config,preview,packet);
            for(int pos=0;pos<rgb.Length;pos+=1440){
                int count=Math.Min(1440,rgb.Length-pos),header=protocol=="ddp"?10:4;
                var data=rx.Receive(ref sender);
                Require(data.Length==header+count);
                if(header==10)Require(data[0]==(pos+count==rgb.Length?65:64) && data[8]*256+data[9]==count);
                else Require(data[0]==4 && data[2]*256+data[3]==pos/3);
                for(int k=0;k<count;k++)Require(data[k+header]==rgb[pos+k]);
            }
            for(int k=0;k<144;k++)Require(preview[k]==rgb[(k/3*n/48)*3+k%3]);
        }
        Console.WriteLine("PASS audio gating, Hybrid ownership, DDP and DNRGB payloads and preview");
    }
    static void Main()
    {
        string tmp=Directory.CreateTempSubdirectory().FullName;
        try {TransportChecks();PictureBorders();HybridChecks();SamplerBackoffAndInterpolation();SamplerCompatibility();OutputChecks();PrimaryChecks(tmp);ProjectionChecks();CombinedDynamics();Identity(tmp);Ownership();TuningAndRuntimeSafety(tmp);
            var dir=typeof(WledAmbiPpi).GetField("statusDir",System.Reflection.BindingFlags.Static|System.Reflection.BindingFlags.NonPublic);
            dir.SetValue(null,tmp);
            string log=Path.Combine(tmp,"capture-lifecycle.txt");
            File.WriteAllText(log,"previous session\n");
            var gap=new WledAmbiPpi.Gap();
            gap.Check(0,true,"test");gap.Check(499,true,"test");
            Require(File.ReadAllLines(log).Length==1);
            gap.Check(500,true,"test");gap.Check(700,true,"test");gap.Check(800,false,"test");
            var lines=File.ReadAllLines(log);
            Require(lines.Length==3 && lines[0]=="previous session" && lines[2].Contains("800 ms"));
            dir.SetValue(null,null);
            Console.WriteLine("PASS device identity, tuning safety, and single-owner capture lifecycle");}
        finally {Directory.Delete(tmp,true);}
    }
}
