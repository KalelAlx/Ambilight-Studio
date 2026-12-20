using System;
using System.IO;
using System.Diagnostics;

internal static partial class WledAmbiPpi
{
    // One writer serializes NV12 frames and 10 ms stereo PCM blocks.
    static void Input()
    {
        var input=Console.OpenStandardInput();
        var header=new byte[4];
        var image=Array.Empty<byte>();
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
                int size=width*height*3/2;
                if(image.Length!=size)image=new byte[size];
                input.ReadExactly(image);
                if(!WantsPicture(tuning))continue;
                if(previousWidth!=width||previousHeight!=height){
                    previousWidth=width;previousHeight=height;
                    PictureRows.Reset();PictureColumns.Reset();
                    frameStatus=$"{width}x{height} video plane, {tuning.EffectiveZones} regions, SDR BT.709";
                    clock.Restart();frames=changed=0;
                }
                var old=(byte[])latestColors.Clone();
                Frame(image,width,height);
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
