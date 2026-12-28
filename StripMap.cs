using System;
using System.Diagnostics;
using System.IO;
using System.Net.Sockets;
using System.Runtime.InteropServices;
internal static partial class WledAmbiPpi
{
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
                if (layout[i].PictureSample < 0 || layout[i].Feed==Tuning.Feed.Sound)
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
        public Tuning.Feed Feed;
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
                layout[output].Feed=config.MainFeed;
                double localRadius=-1;
                // Object ranges use front view. Bottom and left run backwards in the sampler.
                int position=side>=2 ? span-local : local+1;
                if(config.Segments!=null)foreach(var part in config.Segments)
                {
                    if(part==null || part.Edge!=edge || part.Start<1 || part.Count<1 ||
                        part.Count>span || part.Start>span-part.Count+1 ||
                        position<part.Start || position>=part.Start+part.Count)continue;
                    layout[output].Feed=config.SourceFor(part);
                    // A small speaker at a corner must respond even when the
                    // global radial effect has not reached the outermost LEDs.
                    if(part.Source=="Audio only")
                        localRadius=part.Count==1?0:Math.Abs(2.0*(position-part.Start+.5)/part.Count-1);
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
                layout[output].RadialPosition = localRadius>=0?localRadius:(radius - nearestEdge) / (cornerRadius - nearestEdge);
                layout[output].PerimeterPosition = (logical + 0.5) / config.Leds;
                layout[output].PictureSample = enabled[side] == false ? -1 :
                    sampleStart + (gap == 0 ? column * SideLengths[side] / span : (int)(along * SideLengths[side]));
            }
            logicalStart += counts[side];
            sampleStart += SideLengths[side];
        }
        return layout;
    }

}
