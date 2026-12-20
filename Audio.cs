using System;
using System.Diagnostics;
using System.IO;
using System.Threading;

// One instance per PCM stream. All envelopes advance on exact 10 ms stereo windows.
internal sealed class AudioAnalyzer
{
    internal const int Frames = 480;
    internal const int BlockBytes = Frames * 4;
    private const double Dt = Frames / 48000.0;
    private static double Coefficient(double hz) { return 1 - Math.Exp(-2 * Math.PI * hz / 48000); }
    private static readonly double Sub = Coefficient(22), Low = Coefficient(115), High = Coefficient(2000);

    private struct Channel
    {
        private double dc, low1, low2, middle;
        public void Add(double sample, ref Energy e)
        {
            dc += Sub * (sample - dc);
            sample -= dc;
            low1 += Low * (sample - low1);
            low2 += Low * (low1 - low2);
            middle += High * (sample - middle);
            double mid = middle - low1, high = sample - middle;
            e.Total += sample * sample;
            e.Bass += low2 * low2;
            e.Mid += mid * mid;
            e.Treble += high * high;
            e.Peak = Math.Max(e.Peak, Math.Abs(sample));
        }
    }
    private struct Energy { public double Total, Bass, Mid, Treble, Peak; }
    private Channel left, right;
    private double reference, gainDb, fast, background, lowFast, lowBackground;
    private double cooldown, hit, hitHold, intensity, level, bass, mid, treble, ambient;
    private double highBed, stereo, musicalBed;
    private bool armed = true;

    // Aggregate 25 PCM blocks. The panel receives only normalized level and
    // maximum onset strength, independent of the selected lighting effect.
    private double windowEnergy, windowRise, variation, priorRms;
    private int windowCount, windowRms, windowAccent;
    private long windowId;
    internal struct Frame
    {
        public double Intensity, Level, Bass, Mid, Treble, Beat, Ambient, Gain, Variation;
        public int Rms, Peak, WindowRms, WindowAccent;
        public long WindowId;
        public static int Meter(double value) { return (int)Math.Round(255 * Unit(value)); }
        public Frame Fade(double amount)
        {
            Frame f = this;
            f.Intensity *= amount; f.Level *= amount; f.Bass *= amount; f.Mid *= amount;
            f.Treble *= amount; f.Beat *= amount; f.Ambient *= amount;
            return f;
        }
    }
    private static double Unit(double x) { return Math.Max(0, Math.Min(1, x)); }
    private static double Follow(double value, double target, double seconds)
    {
        return target + (value - target) * Math.Exp(-Dt / seconds);
    }
    private static double Envelope(double value, double target, double attack, double release)
    {
        return Follow(value, target, target > value ? attack : release);
    }
    private static double Display(double rms, double gain)
    {
        return 1 - Math.Exp(-8 * rms * gain);
    }

    public Frame Analyze(byte[] block, Tuning config)
    {
        Energy e = new Energy();
        double sideEnergy = 0;
        for (int i = 0; i < BlockBytes; i += 4)
        {
            double l = (short)(block[i] | block[i+1] << 8) / 32768.0;
            double r = (short)(block[i+2] | block[i+3] << 8) / 32768.0;
            left.Add(l, ref e);
            right.Add(r, ref e);
            sideEnergy += (l-r)*(l-r);
        }
        const double samples = Frames * 2;
        double raw = Math.Sqrt(e.Total / samples);
        // Freeze the reference in silence. Adapt in dB over seconds so individual
        // beats retain their contrast and a pause does not amplify the next word.
        if (raw > 0.003)
        {
            reference = reference == 0 ? raw : Follow(reference, raw, raw > reference ? 0.65 : 2.8);
            double wantedDb = Math.Max(-20, Math.Min(12, 20 * Math.Log10(0.085 / reference)));
            gainDb = Follow(gainDb, wantedDb, wantedDb < gainDb ? 0.7 : 3.0);
        }
        double gain = Math.Pow(10, gainDb / 20);
        double rms = raw * gain, low = Math.Sqrt(e.Bass / samples) * gain;
        double scale = config.AudioSensitivity / 100.0;
        double gate = Unit((rms - 0.0015) / 0.006);
        double full = Display(rms, scale) * gate;

        // Detect rising energy relative to its recent bed, independently of LED FPS.
        fast = Follow(fast, rms, 0.022);
        lowFast = Follow(lowFast, low, 0.028);
        double novelty = Math.Max((fast - background) / (0.025 + background),
                                  (lowFast - lowBackground) / (0.018 + lowBackground));
        windowEnergy += rms*rms;
        if(rms>0.013)windowRise=Math.Max(windowRise,novelty);
        if(++windowCount==25){
            windowRms=(int)Math.Round(1000*Unit(Math.Sqrt(windowEnergy/windowCount)));
            windowAccent=(int)Math.Round(100*Unit(windowRise));
            // Learn the envelope over several seconds, outside the beat detector.
            double jump=Math.Abs(windowRms-priorRms)/Math.Max(20,Math.Max(windowRms,priorRms));
            double activity=windowRms<4 ? 0 : Unit(0.75*jump+0.45*windowAccent/100);
            variation+=(activity-variation)*(activity>variation?0.12:0.05);
            priorRms=windowRms;
            windowId=Stopwatch.GetTimestamp();
            windowCount=0;windowEnergy=windowRise=0;
        }
        background = Follow(background, fast, 0.16);
        lowBackground = Follow(lowBackground, lowFast, 0.20);
        double high = Math.Sqrt(e.Treble / samples) * gain;
        double middle = Math.Sqrt(e.Mid / samples) * gain;
        double trebleRise = (high - highBed) / (0.012 + highBed);
        highBed = Follow(highBed, high, 0.12);
        // Centered voices tend to have little L-R energy. Keep independent
        // low and high evidence for mono soundtracks and centered effects.
        stereo = Follow(stereo, Unit(Math.Sqrt(sideEnergy / (2*e.Total + 1e-8))), 0.07);
        double energy = Math.Max(0.012, rms);
        double depth = Unit((low / energy - 0.40) * 3.6);
        double air = Unit((high / energy - 0.32) * 3);
        double width = Unit((stereo - 0.07) * 3);
        // Use continuous weights rather than switching detectors mid-song.
        // A centered midrange voice has little side energy or deep bass.
        // Require stronger evidence from isolated treble (speech sibilants).
        double bassShare = low / energy;
        double bassWeight = Unit((bassShare - 0.32) * 4.5);
        double texture = Math.Max(width, Math.Max(depth, air * 0.55));
        musicalBed = Envelope(musicalBed, texture * gate, 0.065, 0.23);
        double presence = Math.Max(musicalBed, bassWeight * gate);
        double rise = Math.Max(novelty, trebleRise * 0.45);
        double evidence = Math.Max(presence, Math.Max(air, width));
        cooldown -= Dt;
        if (rise < 0.075) armed = true;
        if (armed && cooldown <= 0 && rms > 0.013 && rise > 0.15 && evidence > 0.15)
        {
            hitHold = 0.045;
            cooldown = 0.135;
            armed = false;
            hit = 0;
        }
        if (hitHold > 0)
        {
            hit = Math.Max(hit, Unit((0.42 + 0.8 * rise) * scale) * gate * evidence);
            hitHold -= Dt;
        }
        else hit = Follow(hit, 0, 0.065);

        // Carry a subdued bed under the attacks. Smaller rises still move
        // the lights on compressed music without a tempo lock.
        double motion = Unit(novelty * 2.4) * gate * presence;
        double accent = Math.Max(hit, motion);
        double bed = full * musicalBed;
        // Extend the existing envelopes once, after detection. Keep attacks
        // short enough that even maximum smoothing still registers a kick.
        double fade = config.AudioSmoothing * 0.001;
        double soften = fade * 0.10;
        level = Envelope(level, Unit(0.75 * bed + 0.65 * accent), 0.020 + soften, 0.115 + fade);
        intensity = Envelope(intensity, Unit(0.30 * bed + 0.97 * accent), 0.016 + soften, 0.075 + fade);
        double bandGain = gate * (0.90 * musicalBed + 1.65 * accent);
        bass = Envelope(bass, Unit(bandGain * Display(low, scale)), 0.018 + soften, 0.13 + fade);
        mid = Envelope(mid, Unit(bandGain * Display(middle, scale)), 0.022 + soften, 0.115 + fade);
        treble = Envelope(treble, Unit(bandGain * Display(high, scale)), 0.015 + soften, 0.085 + fade);
        ambient = Envelope(ambient, level, 0.12, 0.20); // Inherits smoothing from level.
        return new Frame { WindowId=windowId, WindowRms=windowRms, WindowAccent=windowAccent,
            Intensity=intensity, Level=level, Bass=bass, Mid=mid, Treble=treble, Beat=hit, Ambient=ambient,
            Variation=variation, Gain=gain, Rms=Frame.Meter(rms * 4), Peak=Frame.Meter(e.Peak * gain) };
    }
}
