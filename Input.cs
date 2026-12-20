using System;
using System.IO;
using System.Diagnostics;

internal static partial class WledAmbiPpi
{
    // The center is never supplied. Keep the existing sampler's coordinate system
    // with an empty interior, and copy only the incoming NV12 strips.
    static void CopyStrip(byte[] strip,byte[] image,int w,int h,int side,int band){
        int sw=side%2==0?w:band, sh=side%2==0?band:h;
        int x=side==1?w-band:0,y=side==2?h-band:0;
        for(int plane=0;plane<2;plane++){
            int start=plane*sw*sh,dest=plane*w*h+(y>>plane)*w+x;
            if(sw==w)Buffer.BlockCopy(strip,start,image,dest,sw*(sh>>plane));
            else for(int row=0;row<(sh>>plane);row++)
                Buffer.BlockCopy(strip,start+row*sw,image,dest+row*w,sw);
        }
    }
    static string Thumbnail(byte[] strip,int w,int h,int tw,int th){
        var rgb=new byte[tw*th*3];
        int pos=0;
        for(int j=0;j<th;j++)for(int i=0;i<tw;i++){
            int x=(2*i+1)*w/(2*tw),y=(2*j+1)*h/(2*th),uv=w*h+(y/2)*w+(x&~1);
            int l=298*(strip[y*w+x]-16),cb=strip[uv]-128,cr=strip[uv+1]-128;
            rgb[pos++]=Channel(4*(l+459*cr));
            rgb[pos++]=Channel(4*(l-55*cb-136*cr));
            rgb[pos++]=Channel(4*(l+541*cb));
        }
        return Convert.ToBase64String(rgb);
    }
    // One writer serializes NV12 frames and 10 ms stereo PCM blocks.
    static void Input()
    {
        var input=Console.OpenStandardInput();
        var header=new byte[4];
        byte[] image=Array.Empty<byte>(),strip=Array.Empty<byte>();
        int priorBand=0,priorMask=0;
        long nextPreview=0;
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
                int band=depth+(depth&1);
                if(depth<1||depth>48||mask<1||mask>15)break;
                bool reset=previousWidth!=width||previousHeight!=height||priorBand!=depth||priorMask!=mask;
                if(reset){
                    image=new byte[width*height*3/2];
                    image.AsSpan(width*height).Fill(128);
                    strip=new byte[Math.Max(width,height)*band*3/2];
                    priorBand=depth;priorMask=mask;
                }
                bool preview=reset||Environment.TickCount64>=nextPreview;
                // Match the monitor canvas at 3x density with a single scale for both axes.
                double scale=Math.Min(1,Math.Min(960.0/width,720.0/height));
                int Scaled(int n)=>Math.Max(1,(int)Math.Round(n*scale));
                int thumbWidth=Scaled(width),thumbHeight=Scaled(height),thumbBand=Scaled(depth);
                var edges=preview?new string[4]:null;
                for(int side=0;side<4;side++){
                    if((mask&(1<<side))==0)continue;
                    int sw=side%2==0?width:band,sh=side%2==0?band:height;
                    input.ReadExactly(strip.AsSpan(0,sw*sh*3/2));
                    CopyStrip(strip,image,width,height,side,band);
                    if(preview)edges[side]=Thumbnail(strip,sw,sh,side%2==0?thumbWidth:thumbBand,side%2==0?thumbBand:thumbHeight);
                }
                if(!WantsPicture(tuning))continue;
                if(preview){
                    nextPreview=Environment.TickCount64+120;
                    Console.WriteLine(System.Text.Json.JsonSerializer.Serialize(new {width,height,band=depth,thumbWidth,thumbHeight,thumbBand,edges}));
                }
                if(reset){
                    previousWidth=width;previousHeight=height;
                    PictureRows.Reset();PictureColumns.Reset();
                    frameStatus=$"{width}x{height} video plane, {tuning.EffectiveZones} regions, SDR BT.709";
                    clock.Restart();frames=changed=0;
                }
                var old=(byte[])latestColors.Clone();
                Frame(image,width,height,band,mask);
                if(!old.AsSpan().SequenceEqual(latestColors))changed++;
                frames++;
                if(clock.ElapsedMilliseconds>=1000){
                    double seconds=Math.Max(.01,clock.Elapsed.TotalSeconds);
                    frameStatus=$"{width}x{height} video plane, {tuning.EffectiveZones} regions, capture {frames/seconds:F1}/s, changed {changed/seconds:F1}/s, SDR BT.709";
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
