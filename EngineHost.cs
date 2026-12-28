using System;
using System.Diagnostics;
using System.IO;
using System.Net.Sockets;
using System.Runtime.InteropServices;
internal static partial class WledAmbiPpi
{
    // The producer reuses its scratch buffer after publishing. The sender
    // takes a private snapshot under the same lock before applying smoothing.
    private static readonly object pictureLock = new object();
    private static readonly byte[] latestColors = new byte[LedCount * 3];
    private static long lastScanTicks;
    private static long pictureSequence, pictureReadyTicks;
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
        if (String.IsNullOrEmpty(dir)) return false;
        try
        {
            var dirAttrs = System.IO.File.GetAttributes(dir);
            if ((dirAttrs & System.IO.FileAttributes.Directory) == 0 || (dirAttrs & System.IO.FileAttributes.ReparsePoint) != 0)
                return false;
            string target = System.IO.Path.Combine(dir, filename);
            if (System.IO.File.Exists(target) && (System.IO.File.GetAttributes(target) & System.IO.FileAttributes.ReparsePoint) != 0)
                return false;
            string tmp = System.IO.Path.Combine(dir, "." + filename + "." + Guid.NewGuid().ToString("N") + ".tmp");
            byte[] bytes = System.Text.Encoding.UTF8.GetBytes(content ?? "");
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

    private static bool WantsPicture(Tuning config) { return config.WantsPicture; }

    private static volatile bool pictureFrameReady;
    private static readonly object lifecycleLock=new object();
    private static readonly System.Collections.Generic.Queue<string> lifecycle=new System.Collections.Generic.Queue<string>();
    private static readonly int ownerPid=System.Diagnostics.Process.GetCurrentProcess().Id;
    private static void RecordLifecycle(string message)
    {
        if(String.IsNullOrEmpty(statusDir))return;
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
    internal static int Main(string[] args)
    {
        string destination = null;
        for(int i=0;i<args.Length;i++)
        {
            if(args[i]=="--check-output")
            {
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
                // Unequal ultrawide sides, reverse wiring and a second DDP packet.
                var combined=new Tuning {Lighting="screen-audio",AudioReaction="intensity",
                    AudioBlend=59,Glow=4,GlowColor="average",Brightness=100,Blend=32,Smooth=0,
                    Leds=495,TopCount=173,RightCount=49,BottomCount=224,LeftCount=49,
                    StartCorner="bottom-left",Direction="reverse"};
                var all=MapStrip(combined);
                combined.Segments=new[]{
                    new Tuning.Segment{Edge="Bottom",Start=1,Count=22,Mode="First corner"},
                    new Tuning.Segment{Edge="Bottom",Start=23,Count=180,Mode="Full edge"},
                    new Tuning.Segment{Edge="Bottom",Start=203,Count=22,Mode="Last corner"}};
                var desk=MapStrip(combined);
                for(int led=0;led<495;led++)
                {
                    int expected=led>=224?all[led].PictureSample:
                        SideLengths[0]+SideLengths[1]+Math.Clamp(201-led,0,179)*SideLengths[2]/180;
                    if(desk[led].PictureSample!=expected)return 61;
                }
                combined.Bottom=false;
                if(MapStrip(combined)[110].PictureSample!=-1)return 63;
                combined.Bottom=true;
                combined.Segments=new[]{new Tuning.Segment{Edge="Right",Start=2,Count=3,Mode="Reverse edge"}};
                var reversed=MapStrip(combined);
                // Reverse wiring puts right-edge positions 2, 3, 4 at indexes 271, 270, 269.
                for(int offset=0;offset<3;offset++)
                    if(reversed[271-offset].PictureSample!=SideLengths[0]+(2-offset)*SideLengths[1]/3)return 62;
                combined.Segments=null;
                var baseline=new byte[3*all.Length];
                for(int led=0;led<all.Length;led++)if(all[led].PictureSample<40)baseline[3*led]=120;
                new OutputFilter(baseline,0).Render(baseline,all,combined,1);
                var colors=(byte[])baseline.Clone();
                var envelope=new double[all.Length];
                RenderReaction(colors,all,0,combined,default,true,envelope);
                if(!colors.AsSpan().SequenceEqual(baseline))return 31;
                var sound=new AudioAnalyzer.Frame {Intensity=.65};
                RenderReaction(colors,all,1,combined,sound,true,envelope);
                for(int led=0;led<all.Length;led++){
                    int j=led*3;
                    if(colors[j]<=baseline[j]||colors[j+1]<baseline[j+1]||colors[j+2]<baseline[j+2])return 32;
                }
                combined.Glow=0;
                combined.Left=false;
                var partial=MapStrip(combined);
                Array.Clear(colors);
                colors[3]=80;colors[4]=40;colors[5]=20;
                colors[^1]=100;
                RenderReaction(colors,partial,2,combined,sound,true,envelope);
                if(colors[0]!=0||colors[3]<=80||Math.Abs(colors[3]-2*colors[4])>1||colors[^1]!=0)return 33;
                combined.AudioBlend=0;
                colors=(byte[])baseline.Clone();
                RenderReaction(colors,all,3,combined,sound,true,envelope);
                if(!colors.AsSpan().SequenceEqual(baseline))return 34;
                // Check every LED, including both ends of the continuous bottom run.
                combined.Lighting="screen";
                combined.AudioReaction="beat";
                combined.PictureAudioReaction="intensity";
                combined.Bottom=combined.Top=combined.Left=combined.Right=true;
                combined.Segments=new[]{
                    new Tuning.Segment{Edge="Bottom",Start=1,Count=22,Source="Audio only",Mode="First corner"},
                    new Tuning.Segment{Edge="Bottom",Start=23,Count=180,Source="Screen only",Mode="Full edge"},
                    new Tuning.Segment{Edge="Bottom",Start=203,Count=22,Source="Audio only",Mode="Last corner"}};
                combined.ResolveSources();
                if(!combined.WantsPicture||!combined.WantsAudio||combined.HasCombined)return 64;
                var routed=MapStrip(combined);
                var isolated=new byte[colors.Length];
                var history=new double[colors.Length];
                Array.Fill(colors,(byte)72);
                MixSoundSegments(colors,isolated,history,routed,0,combined,default,1);
                for(int led=0;led<495;led++){
                    bool speaker=led<22||led>=202&&led<224;
                    if(colors[led*3]!=(speaker?0:72))return 65;
                }
                Array.Clear(colors);
                var beat=new AudioAnalyzer.Frame{Level=1,Intensity=1};
                MixSoundSegments(colors,isolated,history,routed,0,combined,beat,1);
                for(int led=0;led<495;led++){
                    bool speaker=led<22||led>=202&&led<224;
                    if((colors[led*3]>0)!=speaker)return 66;
                }
                combined.Lighting="screen-audio";combined.AudioBlend=100;
                combined.ResolveSources();
                routed=MapStrip(combined);
                Array.Fill(colors,(byte)40);
                RenderReaction(colors,routed,1,combined,beat,true,envelope);
                MixSoundSegments(colors,isolated,history,routed,1,combined,beat,1);
                if(colors[3*100]!=40||colors[3*300]<=40||colors[0]!=164)return 67;
                combined.Lighting="tv-audio";combined.Bottom=false;
                combined.ResolveSources();
                if(combined.WantsPicture||!combined.WantsAudio)return 68;
                Console.WriteLine("Independent speakers, desk and monitor passed across all 495 LEDs");
                Console.WriteLine("Combined intensity passed across 495 LEDs, silence, black and disabled edges");
                Console.WriteLine("Four edge colors passed");
                Console.WriteLine("Six gray bands and separators passed");
                Console.WriteLine("Gain shoulder and sampling passed");
                Console.WriteLine("Output fade, glow, blend and disabled edge passed");
                return 0;
            }
            if(args[i]=="--target" && i+1<args.Length) destination=args[++i];
            else if(args[i]=="--status-dir" && i+1<args.Length) statusDir=args[++i];
        }

        tuning=Tuning.Read(tuning);
        new System.Threading.Thread(Input){IsBackground=true}.Start();
        return RunOutput(destination);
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

}
