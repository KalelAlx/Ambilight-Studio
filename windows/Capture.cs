using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using NAudio.Wave;
using NAudio.Wave.SampleProviders;

internal sealed class Capture : IDisposable
{
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr window);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr window,IntPtr dc);
    [DllImport("gdi32.dll")] static extern bool StretchBlt(IntPtr dest,int x,int y,int w,int h,IntPtr src,int sx,int sy,int sw,int sh,uint op);
    [DllImport("gdi32.dll")] static extern int SetStretchBltMode(IntPtr dc,int mode);
    [DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint period);
    [DllImport("winmm.dll")] static extern uint timeEndPeriod(uint period);
    readonly System.IO.Stream output=Console.OpenStandardOutput();
    readonly Bitmap[] edges=new Bitmap[4];
    readonly byte[] pcm=new byte[1924];
    WasapiLoopbackCapture audio;
    volatile bool failed;
    void Send(byte[] data){
        lock(output){output.Write(data);output.Flush();}
    }
    void Listen(){
        audio=new WasapiLoopbackCapture();
        var buffer=new BufferedWaveProvider(audio.WaveFormat){ReadFully=false};
        ISampleProvider source=buffer.ToSampleProvider();
        if(source.WaveFormat.Channels!=2){
            var mux=new MultiplexingSampleProvider(new[]{source},2);
            mux.ConnectInputToOutput(0,0);
            mux.ConnectInputToOutput(Math.Min(1,source.WaveFormat.Channels-1),1);
            source=mux;
        }
        if(source.WaveFormat.SampleRate!=48000)source=new WdlResamplingSampleProvider(source,48000);
        var wave=new SampleToWaveProvider16(source);
        int used=4;
        audio.DataAvailable+=(_,e)=>{
            buffer.AddSamples(e.Buffer,0,e.BytesRecorded);
            int n;
            while((n=wave.Read(pcm,used,pcm.Length-used))>0){
                used+=n;
                if(used==pcm.Length){Send(pcm);used=4;}
            }
        };
        audio.RecordingStopped+=(_,e)=>{failed=true;};
        audio.StartRecording();
    }
    internal static int Run(string[] args){
        using var capture=new Capture();
        if(args[1]=="tv-audio"||args[1]=="screen-audio"&&int.Parse(args[2])>0){
            try {capture.Listen();}
            catch(Exception e){Console.Error.WriteLine(e.Message);if(args[1]=="tv-audio")return 1;}
        }
        timeBeginPeriod(1);
        try {return capture.Stream(int.Parse(args[3]),int.Parse(args[4]),int.Parse(args[5]),args[1]=="tv-audio"?0:int.Parse(args[6]));}
        finally {timeEndPeriod(1);}
    }
    int Stream(int scale,int rate,int depth,int mask){
        var screen=Studio.Selected(mask==0?null:Environment.GetEnvironmentVariable("STUDIO_DISPLAY"));
        if(screen==null)throw new Exception("Selected display disconnected.");
        var b=screen.Bounds;
        int Even(int n)=>Math.Max(128,(int)Math.Round(n*scale/200.0,MidpointRounding.AwayFromZero)*2);
        int w=Even(b.Width),h=Even(b.Height),band=depth+(depth&1);
        if(w>8192||h>8192||w*h>8192*4320||band>Math.Min(w,h))throw new Exception("Choose a smaller capture resolution or depth.");
        int size=8;
        for(int i=0;i<4;i++){
            if((mask&(1<<i))==0)continue;
            edges[i]=new Bitmap(i%2==0?w:band,i%2==0?band:h,PixelFormat.Format32bppRgb);
            size+=edges[i].Width*edges[i].Height*3/2;
        }
        byte[] packet=new byte[size];
        Buffer.BlockCopy(new ushort[]{(ushort)w,(ushort)h,(ushort)depth,(ushort)mask},0,packet,0,8);
        var clock=Stopwatch.StartNew();
        double next=0;
        while(!failed){
            if(mask==0){Thread.Sleep(200);continue;}
            var dc=GetDC(IntPtr.Zero);
            if(dc==IntPtr.Zero)return 1;
            int offset=8;
            try {
                for(int i=0;i<4;i++){
                    var image=edges[i];
                    if(image==null)continue;
                    int sw=i%2==0?b.Width:(int)Math.Ceiling(b.Width*depth/(double)w);
                    int sh=i%2==0?(int)Math.Ceiling(b.Height*depth/(double)h):b.Height;
                    using(var g=Graphics.FromImage(image)){
                        var dest=g.GetHdc();
                        try {
                            SetStretchBltMode(dest,4);
                            if(!StretchBlt(dest,0,0,image.Width,image.Height,dc,b.Left+(i==1?b.Width-sw:0),b.Top+(i==2?b.Height-sh:0),sw,sh,0x00CC0020))return 1;
                        } finally {g.ReleaseHdc(dest);}
                    }
                    var rect=new Rectangle(0,0,image.Width,image.Height);
                    var data=image.LockBits(rect,ImageLockMode.ReadOnly,image.PixelFormat);
                    try {offset=Pack(data,packet,offset);}
                    finally {image.UnlockBits(data);}
                }
            } finally {ReleaseDC(IntPtr.Zero,dc);}
            Send(packet);
            next+=1000.0/rate;
            double delay=next-clock.Elapsed.TotalMilliseconds;
            if(delay>=1)Thread.Sleep((int)delay);
            else if(delay<0)next=clock.Elapsed.TotalMilliseconds;
        }
        return 1;
    }
    // BT.709 limited range NV12, in the same edge order as Chrome.
    static unsafe int Pack(BitmapData data,byte[] packet,int start){
        int w=data.Width,h=data.Height,uv=start+w*h;
        for(int y=0;y<h;y+=2)for(int x=0;x<w;x+=2){
            int r=0,g=0,b=0;
            for(int k=0;k<4;k++){
                int row=y+(k>>1),col=x+(k&1);
                byte* pixel=(byte*)data.Scan0+row*data.Stride+4*col;
                r+=pixel[2];g+=pixel[1];b+=pixel[0];
                packet[start+row*w+col]=(byte)(16.5+.182586*pixel[2]+.614231*pixel[1]+.062007*pixel[0]);
            }
            packet[uv++]=(byte)(128.5+(-.100644*r-.338572*g+.439216*b)/4);
            packet[uv++]=(byte)(128.5+(.439216*r-.398942*g-.040274*b)/4);
        }
        return uv;
    }
    public void Dispose(){
        audio?.Dispose();
        foreach(var edge in edges)edge?.Dispose();
        output.Dispose();
    }
}
