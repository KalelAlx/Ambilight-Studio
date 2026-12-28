using System;
using System.IO;
using System.Diagnostics;
using System.Threading;

internal static partial class WledAmbiPpi
{
    // The center is never supplied. Keep the existing sampler's coordinate system
    // with an empty interior, and copy only the incoming NV12 strips.
    static void CopyStrip(byte[] strip,byte[] image,int w,int h,int side,int band,int offset){
        int sw=side%2==0?w:band, sh=side%2==0?band:h;
        int x=side==1?w-band:0,y=side==2?h-band:0;
        for(int plane=0;plane<2;plane++){
            int start=offset+plane*sw*sh,dest=plane*w*h+(y>>plane)*w+x;
            if(sw==w)Buffer.BlockCopy(strip,start,image,dest,sw*(sh>>plane));
            else for(int row=0;row<(sh>>plane);row++)
                Buffer.BlockCopy(strip,start+row*sw,image,dest+row*w,sw);
        }
    }
    static byte[] Thumbnail(byte[] strip,int w,int h,int tw,int th,int offset){
        var rgb=new byte[tw*th*3];
        int pos=0;
        for(int j=0;j<th;j++)for(int i=0;i<tw;i++){
            int x=(2*i+1)*w/(2*tw),y=(2*j+1)*h/(2*th),uv=offset+w*h+(y/2)*w+(x&~1);
            int l=298*(strip[offset+y*w+x]-16),cb=strip[uv]-128,cr=strip[uv+1]-128;
            rgb[pos++]=Channel(4*(l+459*cr));
            rgb[pos++]=Channel(4*(l-55*cb-136*cr));
            rgb[pos++]=Channel(4*(l+541*cb));
        }
        return rgb;
    }
    // Three reusable slots: input, latest complete frame and preview worker.
    // Only references change under the lock. Slow stdout never holds up lighting.
    sealed class EdgeFrame {
        public byte[] data=Array.Empty<byte>();
        public int width,height,depth,mask;
        public long sequence;

        public void Send(Stream output){
            int band=depth+(depth&1),offset=0;
            double scale=Math.Min(1,Math.Min(960.0/width,720.0/height));
            int Scaled(int n)=>Math.Max(1,(int)Math.Round(n*scale));
            int thumbWidth=Scaled(width),thumbHeight=Scaled(height),thumbBand=Scaled(depth);
            var edges=new byte[4][];
            for(int side=0;side<4;side++){
                if((mask&(1<<side))==0)continue;
                int sw=side%2==0?width:band,sh=side%2==0?band:height;
                edges[side]=Thumbnail(data,sw,sh,side%2==0?thumbWidth:thumbBand,side%2==0?thumbBand:thumbHeight,offset);
                offset+=sw*sh*3/2;
            }
            var json=System.Text.Json.JsonSerializer.SerializeToUtf8Bytes(new {width,height,band=depth,thumbWidth,thumbHeight,thumbBand,edges});
            lock(previewOutput){
                output.Write(json);
                output.WriteByte(10);
            }
        }
    }
    // Never write to the preview pipe on the LED sender thread. Drop a sample
    // if the previous one is still in flight instead of queuing old colors.
    static readonly object previewOutput=new();
    static volatile int stripFps;
    static int stripBusy;
    static readonly Stream stripPipe=Console.OpenStandardOutput();
    static void PublishStrip(byte[] preview,byte[] objects,bool ready,bool sound,AudioAnalyzer.Frame audio){
        if(Interlocked.Exchange(ref stripBusy,1)!=0)return;
        var leds=ready && objects!=null?Convert.ToBase64String(objects):null;
        var rgb=ready?Convert.ToBase64String(preview):"";
        ThreadPool.QueueUserWorkItem(_=>{
            try {
                var bands=sound?new[]{AudioAnalyzer.Frame.Meter(audio.Bass),AudioAnalyzer.Frame.Meter(audio.Mid),AudioAnalyzer.Frame.Meter(audio.Treble)}:null;
                var meter=sound&&audio.WindowId>0?new {id=audio.WindowId.ToString(),rms=audio.WindowRms,rise=audio.WindowAccent}:null;
                var bytes=System.Text.Json.JsonSerializer.SerializeToUtf8Bytes(new {rgb,bands,meter,leds});
                lock(previewOutput){
                    stripPipe.WriteByte((byte)'S');
                    stripPipe.Write(bytes);
                    stripPipe.WriteByte(10);
                }
            } catch(IOException){} finally {Volatile.Write(ref stripBusy,0);}
        });
    }
    static readonly object previewLock=new();
    static EdgeFrame pendingEdge=new();
    static bool waitingForEdge;
    static void PreviewWorker(){
        var current=new EdgeFrame();
        using var output=Console.OpenStandardOutput();
        string path=Path.Combine(statusDir??AppContext.BaseDirectory,"preview-fps");
        string stripPath=Path.Combine(statusDir??AppContext.BaseDirectory,"strip-fps");
        DateTime lastRequest=DateTime.MinValue;
        long poll=0,sent=0;
        int fps=0;
        double next=0;
        var timer=Stopwatch.StartNew();
        while(true){
            if(timer.ElapsedMilliseconds>=poll){
                poll=timer.ElapsedMilliseconds+200;
                int requested=0,stripRate=0;
                try {
                    if(File.Exists(stripPath))int.TryParse(File.ReadAllText(stripPath),out stripRate);
                }catch(IOException){}
                catch(UnauthorizedAccessException){}
                stripFps=Math.Clamp(stripRate,0,60);
                try {
                    var request=new FileInfo(path);
                    if(request.Exists){
                        if(request.LastWriteTimeUtc!=lastRequest)sent=0;
                        lastRequest=request.LastWriteTimeUtc;
                        int.TryParse(File.ReadAllText(path),out requested);
                    }
                }catch(IOException){}
                catch(UnauthorizedAccessException){}
                requested=Math.Clamp(requested,0,60);
                if(fps!=requested){fps=requested;next=0;sent=0;}
            }
            if(fps==0){Thread.Sleep(200);continue;}
            double now=timer.Elapsed.TotalMilliseconds;
            if(now<next){Thread.Sleep(Math.Max(1,(int)Math.Ceiling(next-now)));continue;}
            lock(previewLock){
                if(pendingEdge.sequence<=current.sequence && current.sequence==sent){
                    // If a capture is just late, wake on arrival instead of skipping a whole interval.
                    waitingForEdge=true;
                    Monitor.Wait(previewLock,100);
                    waitingForEdge=false;
                }
                if(pendingEdge.sequence>current.sequence)(current,pendingEdge)=(pendingEdge,current);
            }
            if(current.sequence==sent)continue;
            now=timer.Elapsed.TotalMilliseconds;
            try{current.Send(output);}catch(IOException){return;}
            sent=current.sequence;
            double interval=1000.0/fps;
            next=next==0 ? now+interval : Math.Max(next+interval,now+interval*.5);
        }
    }
    // One writer serializes NV12 frames and 10 ms stereo PCM blocks.
    static void Input()
    {
        var input=Console.OpenStandardInput();
        var header=new byte[4];
        byte[] image=Array.Empty<byte>();
        var incoming=new EdgeFrame();
        new Thread(PreviewWorker){IsBackground=true,Priority=ThreadPriority.BelowNormal}.Start();
        int priorBand=0,priorMask=0;
        long sequence=0;
        var pcm=new byte[AudioAnalyzer.BlockBytes];
        var clock=Stopwatch.StartNew();
        int frames=0, changed=0, previousWidth=0, previousHeight=0;
        try {
            while(true){
                input.ReadExactly(header);
                int width=BitConverter.ToUInt16(header), height=BitConverter.ToUInt16(header,2);
                if(width==0){
                    input.ReadExactly(pcm);
                    if(tuning.WantsAudio) Sound.Push(pcm,tuning);
                    continue;
                }
                if(width<128||height<128||width>8192||height>8192||width*height>8192*4320||(width|height)%2!=0)break;
                input.ReadExactly(header);
                int depth=BitConverter.ToUInt16(header),mask=BitConverter.ToUInt16(header,2);
                // The native helper sets bit 15 only after mapping linear HDR edge buffers.
                string colorMode=(mask&0x8000)!=0?"HDR EDR mapped to BT.709":"SDR BT.709";
                mask &= 0x7fff;
                int band=depth+(depth&1);
                if(depth<1||depth>48||mask<1||mask>15)break;
                bool reset=previousWidth!=width||previousHeight!=height||priorBand!=depth||priorMask!=mask;
                if(reset){
                    image=new byte[width*height*3/2];
                    image.AsSpan(width*height).Fill(128);

                    priorBand=depth;priorMask=mask;
                }
                int span=0;
                for(int side=0;side<4;side++)
                    if((mask&(1<<side))!=0)span+=side%2==0?width:height;
                int size=span*band*3/2;
                if(incoming.data.Length!=size)incoming.data=new byte[size];
                input.ReadExactly(incoming.data);
                if(!WantsPicture(tuning))continue;
                int offset=0;
                for(int side=0;side<4;side++){
                    if((mask&(1<<side))==0)continue;
                    CopyStrip(incoming.data,image,width,height,side,band,offset);
                    offset+=(side%2==0?width:height)*band*3/2;
                }
                incoming.width=width;incoming.height=height;incoming.depth=depth;incoming.mask=mask;
                incoming.sequence=++sequence;
                lock(previewLock){
                    (incoming,pendingEdge)=(pendingEdge,incoming);
                    if(waitingForEdge)Monitor.Pulse(previewLock);
                }
                if(reset){
                    previousWidth=width;previousHeight=height;
                    PictureRows.Reset();PictureColumns.Reset();
                    frameStatus=$"{width}x{height} video plane, {tuning.EffectiveZones} regions, {colorMode}";
                    clock.Restart();frames=changed=0;
                }
                var old=(byte[])latestColors.Clone();
                Frame(image,width,height,band,mask);
                if(!old.AsSpan().SequenceEqual(latestColors))changed++;
                frames++;
                if(clock.ElapsedMilliseconds>=1000){
                    double seconds=Math.Max(.01,clock.Elapsed.TotalSeconds);
                    frameStatus=$"{width}x{height} video plane, {tuning.EffectiveZones} regions, capture {frames/seconds:F1}/s, changed {changed/seconds:F1}/s, {colorMode}";
                    clock.Restart();frames=changed=0;
                }
            }
        }catch(IOException){}
        Environment.Exit(0);
    }
    static class Sound {
        static readonly AudioAnalyzer analyzer=new();
        static AudioAnalyzer.Frame current;
        static long updated;
        public static void Push(byte[] pcm,Tuning config){
            lock(analyzer){current=analyzer.Analyze(pcm,config);updated=Environment.TickCount64;}
        }
        public static AudioAnalyzer.Frame Get(){
            lock(analyzer)return Environment.TickCount64-updated>350?default:current;
        }
        public static string Status(Tuning config){
            if(!config.WantsAudio)return "audio off";
            var f=Get();
            return $"audio input {(f.WindowId==0?"waiting":"receiving")}, audio rms {f.Rms}, audio peak {f.Peak}, audio level {AudioAnalyzer.Frame.Meter(f.Level)}, audio bands {AudioAnalyzer.Frame.Meter(f.Bass)}/{AudioAnalyzer.Frame.Meter(f.Mid)}/{AudioAnalyzer.Frame.Meter(f.Treble)}, beat {AudioAnalyzer.Frame.Meter(f.Beat)}, audio normalization {f.Gain:F2}x";
        }
    }
}
