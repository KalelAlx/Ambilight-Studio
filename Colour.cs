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

}
