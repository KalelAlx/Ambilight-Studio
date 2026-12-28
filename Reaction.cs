using System;
using System.Diagnostics;
using System.IO;
using System.Net.Sockets;
using System.Runtime.InteropServices;
internal static partial class WledAmbiPpi
{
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

    // Render sound independently of picture filtering, minimum glow and blend.
    // Only copy assigned pixels into the final WLED frame and live preview.
    internal static void MixSoundSegments(byte[] pixels, byte[] sound, double[] state,
        StripPixel[] layout,double now,Tuning config,AudioAnalyzer.Frame audio,double alpha)
    {
        RenderReaction(sound,layout,now,config,audio,false);
        config.ApplyAudio(sound);
        SmoothAudio(sound,state,layout,alpha);
        for(int i=0;i<layout.Length;i++)
            if(layout[i].Feed==Tuning.Feed.Sound)
                Buffer.BlockCopy(sound,i*3,pixels,i*3,3);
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
        string effect=picture?(config.PictureAudioReaction??"intensity"):config.AudioReaction;
        bool intensityOnly = picture && effect == "intensity";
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
            if(picture && layout[i].Feed!=Tuning.Feed.Combined){pictureGain[i]=1;continue;}
            double radius = layout[i].RadialPosition;
            double amount, r, g, b;
            if (intensityOnly) { amount = 0; r = g = b = 0; }
            else switch (effect)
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
}
