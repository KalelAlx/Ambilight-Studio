using System;
using System.Diagnostics;
using System.IO;
using System.Net.Sockets;
using System.Runtime.InteropServices;
internal static partial class WledAmbiPpi
{
    private static volatile Tuning tuning = new Tuning();
    private const int LedCount = TopN + RightN + BottomN + LeftN;
    private const int TopN = 172, RightN = 97, BottomN = 172, LeftN = 97;

    private static volatile string frameStatus;
    private static readonly PictureBorder PictureRows = new PictureBorder();
    private static readonly PictureBorder PictureColumns = new PictureBorder();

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

        public unsafe void Scan(byte* luma, int stride, int length, int across, bool rows,int band)
        {
            int step = rows ? stride : 1, pitch = rows ? 1 : stride;
            int nearY, farY;
            Near = Boundary(luma, step, across, pitch, Math.Min(length,4*band), out nearY);
            Far = Boundary(luma + (length - 1) * step, -step, across, pitch, Math.Min(length,4*band), out farY);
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
        Color[] rows = Array.Empty<Color>();
        int length;
        internal unsafe void Load(byte* y,byte* uv,int stride,int chromaStride,
                                  int left,int top,int width,int height,int side,int available)
        {
            length = side%2==0 ? width : height;
            if(rows.Length<length*3)rows=new Color[length*3];
            for(int row=0;row<3;row++)
            {
                int depth=Math.Min(available-1,1+6*row);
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

    static unsafe void Frame(byte[] data,int pictureWidth,int pictureHeight,int band,int mask){
        var config=tuning;
        fixed(byte* luma=data){
        byte* chroma=luma+pictureWidth*pictureHeight;
        bool cropRows = config.Bars == "both" || config.Bars == "rows";
        bool cropColumns = config.Bars == "both" || config.Bars == "columns";
        cropRows &= (mask&5)==5; cropColumns &= (mask&10)==10;
        if (cropRows) PictureRows.Scan(luma, pictureWidth, pictureHeight, pictureWidth, true,band);
        else PictureRows.Reset();
        if (cropColumns) PictureColumns.Scan(luma, pictureWidth, pictureWidth, pictureHeight, false,band);
        else PictureColumns.Reset();
        int left = cropColumns ? Math.Min(PictureColumns.Inset, pictureWidth / 4) : 0;
        int top = cropRows ? Math.Min(PictureRows.Inset, pictureHeight / 4) : 0;
        int width = pictureWidth - 2 * left, height = pictureHeight - 2 * top;
        int effectiveZones = config.EffectiveZones;
        var pixels = nativePixels;
        bool extend=config.SampleMode=="extension";
        int loadedSide=-1;

        for (int zone = 0; zone < effectiveZones; zone++)
        {
            int i = zone * LedCount / effectiveZones;
            bool horizontal = i < TopN || (i >= TopN + RightN && i < LedCount - LeftN);
            int x, y, dx = 0, dy = 0;
            if (i < TopN) { x = left + (2*i+1)*width/(2*TopN); y = top+1; dy = 1; }
            else if (i < TopN+RightN) { y = top+(2*(i-TopN)+1)*height/(2*RightN); x = left+width-2; dx = -1; }
            else if (horizontal) { x = left+width-1-(2*(i-TopN-RightN)+1)*width/(2*BottomN); y = top+height-2; dy = -1; }
            else { y = top+height-1-(2*(i-LedCount+LeftN)+1)*height/(2*LeftN); x = left+1; dx = 1; }
            int lum=0, u=0, v=0;
            if(extend)
            {
                int side=horizontal?(dy>0?0:2):(dx<0?1:3);
                if(loadedSide!=side)
                {
                    projection.Load(luma,chroma,pictureWidth,pictureWidth,left,top,width,height,side,band-(horizontal?top:left));
                    loadedSide=side;
                }
                int pos=side==0?x-left:side==1?y-top:side==2?left+width-1-x:top+height-1-y;
                var color=projection.Sample(pos,config);
                lum=4*color.Y;u=4*color.U;v=4*color.V;
            }
            else
            {
                for (int sample=0; sample<4; sample++)
                {
                    // x/y start one pixel in. Include both endpoints of the cropped plane.
                    int last = band-1-(horizontal?top:left);
                    int depth = (sample*last+1)/3-1;
                    int px=Math.Max(0,Math.Min(pictureWidth-1,x+dx*depth));
                    int py=Math.Max(0,Math.Min(pictureHeight-1,y+dy*depth));
                    int uv=(py/2)*pictureWidth+(px & ~1);
                    int yValue=luma[py*pictureWidth+px];
                    int uValue=chroma[uv], vValue=chroma[uv+1];
                    sampleY[sample]=yValue;sampleU[sample]=uValue;sampleV[sample]=vValue;
                }
                AggregateSamples(config.SampleMode,sampleY,sampleU,sampleV,out lum,out u,out v);
            }
            int l=298*(lum-64), cb=u-512, cr=v-512;
            {
                zoneColors[3*zone]=Channel(l+459*cr);
                zoneColors[3*zone+1]=Channel(l-55*cb-136*cr);
                zoneColors[3*zone+2]=Channel(l+541*cb);
            }
        }
        if(effectiveZones==LedCount)pixels=zoneColors;
        else for (int i=0;i<LedCount;i++)
        {
            int src = (i * effectiveZones / LedCount) * 3;
            pixels[3*i]=zoneColors[src];pixels[3*i+1]=zoneColors[src+1];pixels[3*i+2]=zoneColors[src+2];
        }
        if(config.SampleMode=="side") ApplySides(pixels);

        Publish(pixels);
        lastScanTicks=Stopwatch.GetTimestamp();
        pictureFrameReady=true;
        }}
    private static void AggregateSamples(string sampleMode,int[] ys,int[] us,int[] vs,out int y,out int u,out int v)
    {
        bool accent = sampleMode == "accent";
        if (accent || sampleMode == "highlight")
        {
            int best = 0, bestScore = -1;
            for (int i = 0; i < ys.Length; i++) {
                int cb = us[i] - 128, cr = vs[i] - 128;
                int score = accent ? cb * cb + cr * cr : ys[i];
                if (score > bestScore) { bestScore = score; best = i; }
            }
            y = ys[best] * 4; u = us[best] * 4; v = vs[best] * 4;
            return;
        }
        if(sampleMode=="inner")
        {
            const int i=3;
            y=ys[i]*4;u=us[i]*4;v=vs[i]*4;
            return;
        }
        if(sampleMode=="median")
        {
            y=Median4(ys[0],ys[1],ys[2],ys[3])*4;
            u=Median4(us[0],us[1],us[2],us[3])*4;
            v=Median4(vs[0],vs[1],vs[2],vs[3])*4;
            return;
        }
        if(sampleMode=="weighted")
        {
            y=(ys[0]*4+ys[1]*3+ys[2]*2+ys[3]+5)/10*4;
            u=(us[0]*4+us[1]*3+us[2]*2+us[3]+5)/10*4;
            v=(vs[0]*4+vs[1]*3+vs[2]*2+vs[3]+5)/10*4;
            return;
        }
        if(sampleMode=="average"){
            // Reject an isolated, differently colored sample only when the other
            // three agree. Keep the ordinary mean for gradients and two-way splits.
            for(int odd=0;odd<4;odd++){
                int a=(odd+1)%4,b=(odd+2)%4,c=(odd+3)%4;
                int du=us[a]+us[b]+us[c], dv=vs[a]+vs[b]+vs[c];
                int x=3*us[odd]-du, z=3*vs[odd]-dv;
                if(x*x+z*z<9*32*32)continue;
                if(Math.Max(us[a],Math.Max(us[b],us[c]))-Math.Min(us[a],Math.Min(us[b],us[c]))>12 ||
                   Math.Max(vs[a],Math.Max(vs[b],vs[c]))-Math.Min(vs[a],Math.Min(vs[b],vs[c]))>12)continue;
                y=(4*(ys[a]+ys[b]+ys[c])+1)/3;
                u=(4*du+1)/3;v=(4*dv+1)/3;
                return;
            }
        }
        y=ys[0]+ys[1]+ys[2]+ys[3];
        u=us[0]+us[1]+us[2]+us[3];
        v=vs[0]+vs[1]+vs[2]+vs[3];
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

    private static bool WantsPicture(Tuning config) { return config.Lighting == "screen" || config.Lighting == "screen-audio"; }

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

    private static volatile string motionReport = "";
    // Configuration is hot-reloaded. Only the supervisor may authorize a new target.
    internal static bool CanSendTo(Tuning config, string destination)
    {
        return config.Wled == destination && destination != "127.0.0.1" && destination != null;
    }

    private static int RunOutput(string destination)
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
        double nextPreview = 0, nextStrip = 0;
        string patternFile=Path.Combine(statusDir,"calibration");
        byte[] pattern=null;
        double previous = 0;
        double next = 0;
        double nextConfigRead = 0;
        double nextHeartbeatCheck = 0;
        bool outputEnabled=false;
        var outputFile=Path.Combine(statusDir,"output-target");
        double nextAudioStatus = 0;
        double transitionStart = -1000;
        string lastLighting = null, lastReaction = null;
        var transitionFrom = new byte[pixels.Length];
        var pictureGain = new double[tuning.Leds];
        var audioOutput = new double[pixels.Length];
        double audioAt=-1,lastSend=-1,watchAt=0,nextSend=0;
        var videoGap=new Gap();var audioGap=new Gap();var black=new Gap();
        bool sendError=false;
        var gainFrom = new double[tuning.Leds];
        using (var udp = new UdpClient())
        {
            System.Net.IPEndPoint endpoint = null;
            while (true)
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
                    try { outputEnabled=destination!=null && File.Exists(outputFile) && File.ReadAllText(outputFile)==destination; }
                    catch(IOException){outputEnabled=false;}
                    catch(UnauthorizedAccessException){outputEnabled=false;}
                    if(!outputEnabled)lastSend=-1;
                    tuning = Tuning.Read(tuning);
                    pattern=ReadPattern(patternFile,tuning,tuning==mappedConfig?layout:MapStrip(tuning));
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
                if (!hasTarget)
                {

                    System.Threading.Thread.Sleep(250);
                    continue;
                }
                bool wantsAudio = config.WantsAudio;

                var audio=Sound.Get();
                if(now>=nextAudioStatus){
                    WriteStatus((WantsPicture(config)?frameStatus:"Mac audio sync active")+", "+Sound.Status(config)+motionReport);
                    nextAudioStatus=now+1000;
                }
                bool monitor=pattern==null && config.Sync;
                bool inspect=monitor && now>=watchAt;
                if(now>=watchAt){
                    watchAt=now+100;
                    videoGap.Check(now,monitor && WantsPicture(config) && (!pictureFrameReady ||
                        Stopwatch.GetTimestamp()-System.Threading.Interlocked.Read(ref lastScanTicks)>Stopwatch.Frequency/4),"picture feed gap",frameStatus,1800);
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
                        WriteStatus("Mac audio sync active, " + Sound.Status(config));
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
                    bool previewDue = now >= nextPreview;
                    int rate=stripFps;
                    bool stripDue=rate>0 && now>=nextStrip;
                    byte[] preview = previewBuffer;
                    bool pictureReadyForOutput = config.Sync && (pattern!=null || !WantsPicture(config) || pictureFrameReady);
                    var outgoing=pattern??pixels;
                    if((previewDue||stripDue) && pictureReadyForOutput)
                        for(int i=0;i<preview.Length/3;i++)
                            Buffer.BlockCopy(outgoing,(i*outgoing.Length/preview.Length)*3,preview,i*3,3);
                    if (outputEnabled && pictureReadyForOutput && (!config.ImmediatePicture || now>=nextSend) && CanSendTo(config,destination))
                    {
                        if (endpoint == null || endpoint.Port != port)
                        {
                            endpoint = new System.Net.IPEndPoint(System.Net.IPAddress.Parse(destination),port);
                        }
                        // Keep the actual capture and smoothing buffers warm during calibration.
                        SendDdp(udp, endpoint, outgoing, config, packet);
                        if(sendError)RecordLifecycle("UDP sending resumed");
                        sendError=false;
                        if(lastSend>=0 && now-lastSend>500)RecordLifecycle("UDP send gap "+(int)(now-lastSend)+" ms");
                        lastSend=now;
                        // Immediate capture wakes can interleave with audio timers.
                        // Carry forward fractional milliseconds without sending bursts.
                        double sendInterval=1000.0/config.SendHz;
                        nextSend=now-nextSend>=sendInterval ? now+sendInterval : nextSend+sendInterval;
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
                    if(stripDue){
                        double interval=1000.0/rate;
                        nextStrip=nextStrip<=now-interval ? now+interval : nextStrip+interval;
                        PublishStrip(preview,pictureReadyForOutput,wantsAudio,audio);
                    }
                    if (previewDue) {
                        nextPreview = now + (wantsAudio ? 250 : 1000);
                        string snapshot = pictureReadyForOutput ? Convert.ToBase64String(preview) : "";
                        if (wantsAudio)
                            snapshot += "\n" + AudioAnalyzer.Frame.Meter(audio.Bass) + "," +
                                AudioAnalyzer.Frame.Meter(audio.Mid) + "," + AudioAnalyzer.Frame.Meter(audio.Treble);
                        if(wantsAudio && audio.WindowId>0)
                            snapshot += "\n" + audio.WindowId + "," + audio.WindowRms + "," + audio.WindowAccent;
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
                    // A frame arriving a little early must not postpone the scheduled
                    // send by another full interval.
                    double deadline=nextSend>now ? Math.Min(now+interval,nextSend) : now+interval;
                    int timeout = (int)Math.Ceiling(deadline - clock.Elapsed.TotalMilliseconds);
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
            string edge = side switch { 0=>"Top",1=>"Right",2=>"Bottom",_=>"Left" };
            for (int local = 0; local < counts[side]; local++)
            {
                int logical = logicalStart + local;
                int output = reverse ? corner + config.Offset - 1 - logical : logical - corner - config.Offset;
                output = ((output % config.Leds) + config.Leds) % config.Leds;
                int column=local,span=counts[side];
                // Object ranges use front view. Bottom and left run backwards in the sampler.
                int position=side>=2 ? span-local : local+1;
                if(config.Segments!=null)foreach(var part in config.Segments)
                {
                    if(part==null || part.Edge!=edge || part.Start<1 || part.Count<1 ||
                        part.Count>span || part.Start>span-part.Count+1 ||
                        position<part.Start || position>=part.Start+part.Count)continue;
                    switch(part.Mode)
                    {
                        case "Full edge":
                        case "Reverse edge":
                            span=part.Count;
                            column=position-part.Start;
                            if(part.Mode=="Reverse edge")column=span-1-column;
                            break;
                        case "First corner": column=0;break;
                        case "Last corner": column=span-1;break;
                        default: continue;
                    }
                    if(side>=2)column=span-1-column;
                    break;
                }
                double along = (gap + column + 0.5) / (span + 2 * gap);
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
                    sampleStart + (gap == 0 ? column * SideLengths[side] / span : (int)(along * SideLengths[side]));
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
        // Keep the calibrated screen as the baseline. Store a normalized accent
        // in the gain envelope so a dim scene cannot overdrive the next bright one.
        double intensityGain = 1 + strength * audio.Intensity;
        double ceiling = 255.0 * config.Brightness / 100;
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
                if (intensityOnly)
                {
                    // Lift low-level colors (including minimum glow) along with bright
                    // ones. A common RGB multiplier preserves hue and leaves black off.
                    double peak = Math.Max(r, Math.Max(g, b));
                    double headroom = peak > 0 ? Math.Clamp(ceiling/peak-1,0,3) : 0;
                    gain = 1 + Math.Clamp(gain-1,0,1)*headroom;
                }
                else if (config.Glow > 0)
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
            if((parts.Length!=7 && parts.Length!=9 && parts.Length!=15) || !long.TryParse(parts[0],out until) || until<=now || until>now+((parts[1]=="9"||parts[1]=="10")?60000:15000))return null;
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
            else if(v[0]==7 ? (v.Length!=8 || v[6]<100 || v[6]>1000 || v[7]>2) : v.Length!=6)return null;
            int gainMax = v[0]==8 ? 150 : 225;
            if(v[0]<1 || v[0]>10 || v[1]>gainMax || v[2]>gainMax || v[3]>gainMax ||
               v[4]<50 || v[4]>250 || v[5]>200)return null;
            var test=new Tuning {Red=v[1],Green=v[2],Blue=v[3],Gamma=v[4],Saturation=v[5],
                                 Brightness=config.Brightness,Black=config.Black};
            test.BuildCurve();
            var levels=GrayLevels;
            if(v[0]==7){
                double knee=v[7]==1?.4:v[7]==2?1:.75;
                levels=Array.ConvertAll(new[]{25,50,100,203,400,1000},nits=>{
                    double light=(double)nits/v[6];
                    double x=light<=knee?light:1-(1-knee)*(1-knee)/(light+1-2*knee);
                    return (byte)Math.Round(255*(x<=.0031308?12.92*x:1.055*Math.Pow(x,1/2.4)-.055));
                });
            }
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
    internal static void SendDdp(UdpClient udp, System.Net.IPEndPoint endpoint, byte[] rgb, Tuning config, byte[] packet)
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

        }
    }

}
