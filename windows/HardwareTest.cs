using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using NAudio.Wave;
using NAudio.Wave.SampleProviders;

// Optional interactive test. Only pass/fail results leave memory.
internal static class HardwareTest
{
    public static int Run(){
        if(MessageBox.Show("Temporarily show a test pattern on each monitor and play a quiet test tone? Close other audio apps first. No frames or audio are saved or sent to WLED. Press Escape to cancel.",
            "Studio hardware test",MessageBoxButtons.OKCancel)!=DialogResult.OK)return 2;
        var report=new StringBuilder();
        int failures=0;
        foreach(var screen in Screen.AllScreens){
            using var form=new Form {StartPosition=FormStartPosition.Manual,FormBorderStyle=FormBorderStyle.None,
                Bounds=screen.Bounds,TopMost=true,BackColor=Color.Black};
            form.Paint+=(_,e)=>{
                var g=e.Graphics;
                g.FillRectangle(Brushes.Red,0,0,form.Width,32);
                g.FillRectangle(Brushes.Lime,form.Width-32,0,32,form.Height);
                g.FillRectangle(Brushes.Blue,0,form.Height-32,form.Width,32);
                g.FillRectangle(Brushes.White,0,0,32,form.Height);
            };
            bool cancelled=false;
            form.KeyDown+=(_,e)=>{if(e.KeyCode==Keys.Escape)cancelled=true;};
            form.Show();form.Activate();form.Refresh();
            try{
                foreach(var mode in new[]{"screen","screen-audio","tv-audio"}){
                    if(mode=="tv-audio"&&!screen.Primary)continue;
                    using var child=new Process();
                    var info=child.StartInfo;
                    info.FileName=Environment.ProcessPath;
                    info.UseShellExecute=false;info.CreateNoWindow=true;
                    info.RedirectStandardOutput=true;info.RedirectStandardError=true;
                    info.Environment["STUDIO_DISPLAY"]=Studio.DisplayKey(screen);
                    foreach(string arg in new[]{"--capture",mode,"60","100","30","16",mode=="tv-audio"?"0":"15"})
                        info.ArgumentList.Add(arg);
                    bool started=false;
                    try{
                        started=child.Start();
                        var read=Task.Run(()=>Read(child.StandardOutput.BaseStream,screen.Bounds,mode));
                        var clock=Stopwatch.StartNew();
                        using var player=mode=="screen"?null:new WasapiOut();
                        if(player!=null){
                            var tone=new SignalGenerator(48000,2){Frequency=600,Gain=.035,Type=SignalGeneratorType.Sin};
                            player.Init(new SampleToWaveProvider16(tone.Take(TimeSpan.FromSeconds(2))));
                            player.Play();
                        }
                        while(!read.IsCompleted&&clock.ElapsedMilliseconds<5000){
                            Application.DoEvents();
                            if(cancelled||form.IsDisposed)return 2;
                            System.Threading.Thread.Sleep(20);
                        }
                        if(!read.IsCompleted)throw new Exception("Timed out waiting for edges or loopback tone");
                        read.GetAwaiter().GetResult();
                        report.AppendLine($"{screen.DeviceName} {mode} PASS");
                    }catch(Exception e){
                        failures++;report.AppendLine($"{screen.DeviceName} {mode} FAIL — {e.Message}");
                    }finally{
                        if(started&&!child.HasExited){child.Kill();child.WaitForExit();}
                    }
                }
            }finally{form.Close();}
        }
        Console.WriteLine(report);
        MessageBox.Show(report.ToString(),"Studio hardware test");
        return failures==0?0:1;
    }
    static void Read(Stream stream,Rectangle bounds,string mode){
        using var input=new BinaryReader(stream);
        int frames=0,tones=0;
        var pcm=new byte[1920];
        var expected=new[]{63,173,32,235};
        while((mode!="tv-audio"&&frames<6)||(mode!="screen"&&tones<6)){
            int w=input.ReadUInt16(),h=input.ReadUInt16();
            if(w==0){
                stream.ReadExactly(pcm);
                double x=0,y=0;
                for(int n=0;n<480;n++){
                    double phase=n*Math.PI/40;
                    int level=BitConverter.ToInt16(pcm,n*4);
                    x+=level*Math.Cos(phase);y+=level*Math.Sin(phase);
                }
                if(Math.Sqrt(x*x+y*y)/240>8)tones++;
                continue;
            }
            if(w!=(bounds.Width+1)/2*2||h!=(bounds.Height+1)/2*2||input.ReadUInt16()!=16||input.ReadUInt16()!=15)
                throw new Exception("Unexpected resolution, depth or edge mask");
            for(int side=0;side<4;side++){
                int length=side%2==0?w:h;
                var bytes=input.ReadBytes(length*16*3/2);
                int center=side%2==0?8*w+w/2:8+16*(h/2);
                if(Math.Abs(bytes[center]-expected[side])>18)throw new Exception($"Edge {side+1} color mismatch");
            }
            frames++;
        }
    }
}
