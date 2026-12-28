using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;

internal sealed class Studio : ApplicationContext
{
    readonly NotifyIcon tray;
    readonly Process server = new();
    readonly Control dispatch = new();
    string url;
    bool closing;

    [STAThread]
    static int Main(string[] args)
    {
        try {
            if(args.Length>0 && args[0]=="--engine") return WledAmbiPpi.Main(args[1..]);
            Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
            if(args.Length>0 && args[0]=="--capture") return Capture.Run(args);
            if(args.Length==1&&args[0]=="--hardware-test")return HardwareTest.Run();
            using var single = new Mutex(true, @"Local\AmbilightStudioDesktop",out bool first);
            if(!first){MessageBox.Show("Open Ambilight Studio from the system tray.");return 0;}
            Application.EnableVisualStyles();
            using var studio = new Studio();
            Application.Run(studio);
            return 0;
        } catch(Exception e){
            if(args.Length==0)MessageBox.Show(e.Message,"Ambilight Studio");
            else Console.Error.WriteLine(e.Message);
            return 1;
        }
    }

    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
    struct DisplayDevice {
        public int Size;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=32)] public string Name;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=128)] public string Description;
        public int Flags;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=128)] public string Interface;
        [MarshalAs(UnmanagedType.ByValTStr,SizeConst=128)] public string Key;
    }
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]
    static extern bool EnumDisplayDevices(string device,int index,ref DisplayDevice info,int flags);
    internal static string DisplayKey(Screen screen){
        var info=new DisplayDevice{Size=Marshal.SizeOf<DisplayDevice>()};
        var identity=EnumDisplayDevices(screen.DeviceName,0,ref info,1)&&!string.IsNullOrEmpty(info.Interface)
            ?info.Interface:screen.DeviceName;
        return Convert.ToHexString(Encoding.UTF8.GetBytes(identity));
    }
    internal static Screen Selected(string id){
        return string.IsNullOrEmpty(id)?Screen.PrimaryScreen:Screen.AllScreens.FirstOrDefault(s=>DisplayKey(s)==id);
    }
    static string Display(){
        var screens=Screen.AllScreens.Select(s=>new {id=DisplayKey(s),name=s.DeviceName.Split('.').Last(),
            primary=s.Primary,x=s.Bounds.Left,y=s.Bounds.Top,width=s.Bounds.Width,height=s.Bounds.Height,hz=0,hdr="unsupported"});
        return Convert.ToBase64String(JsonSerializer.SerializeToUtf8Bytes(screens));
    }
    Studio(){
        var root=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Ambilight Studio");
        Directory.CreateDirectory(root);
        Directory.SetCurrentDirectory(root);
        var bin=AppContext.BaseDirectory;
        dispatch.CreateControl();
        var menu=new ContextMenuStrip();
        menu.Items.Add("Open Ambilight Studio",null,(_,_)=>Open());
        foreach(var action in new[]{"start","stop","restart"}){
            menu.Items.Add(char.ToUpper(action[0])+action[1..]+" capture",null,async (_,_)=>{
                if(url==null)return;
                try {
                    using var client=new System.Net.Http.HttpClient();
                    using var body=new System.Net.Http.StringContent(System.Text.Json.JsonSerializer.Serialize(new{action}));
                    using var result=await client.PostAsync(new Uri(new Uri(url),"capture-action"),body);
                    result.EnsureSuccessStatusCode();
                } catch(Exception e){MessageBox.Show(e.Message,"Ambilight Studio");}
            });
        }
        menu.Items.Add("Quit",null,(_,_)=>ExitThread());
        tray=new NotifyIcon {Icon=Icon.ExtractAssociatedIcon(Environment.ProcessPath),Text="Ambilight Studio",ContextMenuStrip=menu,Visible=true};
        tray.DoubleClick+=(_,_)=>Open();
        server.StartInfo=new ProcessStartInfo(Path.Combine(bin,"node.exe")){
            WorkingDirectory=root, UseShellExecute=false, CreateNoWindow=true,
            RedirectStandardInput=true, RedirectStandardOutput=true, RedirectStandardError=true,
            ArgumentList={Path.Combine(bin,"index.js"),Environment.ProcessPath,Display()}
        };
        string error="";
        server.ErrorDataReceived+=(_,e)=>{if(e.Data!=null)error=e.Data;};
        server.OutputDataReceived+=(_,e)=>{
            if(closing||e.Data==null)return;
            dispatch.BeginInvoke(new Action(()=>{
                if(e.Data.StartsWith("chart "))Chart(e.Data.Substring(6));
                if(url==null&&e.Data.StartsWith("http://127.0.0.1:")){url=e.Data;Open();}
            }));
        };
        server.EnableRaisingEvents=true;
        server.Exited+=(_,_)=>{
            if(!closing)dispatch.BeginInvoke(new Action(()=>{
                MessageBox.Show("Studio stopped. "+error,"Ambilight Studio");ExitThread();
            }));
        };
        server.Start();
        server.BeginOutputReadLine();server.BeginErrorReadLine();
        SystemEvents.DisplaySettingsChanged+=Changed;
    }
    void Changed(object sender,EventArgs e){
        if(!closing&&!server.HasExited)server.StandardInput.WriteLine(Display());
    }
    void Open(){
        if(url!=null)Process.Start(new ProcessStartInfo(url){UseShellExecute=true});
    }
    protected override void ExitThreadCore(){
        closing=true;
        SystemEvents.DisplaySettingsChanged-=Changed;
        tray.Dispose();
        if(!server.HasExited){
            server.StandardInput.Close();
            if(!server.WaitForExit(3000))server.Kill(true);
        }
        server.Dispose();dispatch.Dispose();
        base.ExitThreadCore();
    }
    static void Chart(string id){
        var screen=Selected(id);
        if(screen==null)return;
        const string file="runtime/calibration";
        if(!File.Exists(file))return;
        var stamp=File.GetLastWriteTimeUtc(file);
        var form=new Form {StartPosition=FormStartPosition.Manual,FormBorderStyle=FormBorderStyle.None,
            Bounds=screen.Bounds,TopMost=true,BackColor=Color.Black};
        form.Paint+=(_,e)=>{
            var g=e.Graphics;
            g.ScaleTransform(form.Width/1920f,form.Height/1080f);
            void Patch(int x,int y,int w,int h,int r,int green,int b){
                using var brush=new SolidBrush(Color.FromArgb(r,green,b));
                g.FillRectangle(brush,x,y,w,h);
            }
            foreach(int x in new[]{208,1552})foreach(int y in new[]{136,784})Patch(x,y,160,160,88,88,88);
            Patch(672,378,576,324,160,160,160);
            int i=0;
            foreach(int v in new[]{48,108,192})Patch(720+192*i++,232,96,96,v,v,v);
            i=0;
            foreach(int c in new[]{4,2,1,3,5,6}){
                Patch(i<3?432:1392,312+180*(i%3),96,96,(c&4)>0?160:80,(c&2)>0?160:80,(c&1)>0?160:80);i++;
            }
        };
        var timer=new System.Windows.Forms.Timer{Interval=200};
        var end=DateTime.UtcNow.AddMinutes(2);
        timer.Tick+=(_,_)=>{if(DateTime.UtcNow>end||File.GetLastWriteTimeUtc(file)!=stamp)form.Close();};
        form.FormClosed+=(_,_)=>timer.Dispose();
        form.Click+=(_,_)=>form.Close();
        form.KeyDown+=(_,e)=>{if(e.KeyCode==Keys.Escape)form.Close();};
        form.Show();timer.Start();
    }
}
