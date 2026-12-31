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

internal static class TvAudioCapture
{
    private static readonly object Sync = new object();
    private static Thread worker;
    private static Process child;
    private static bool requested, suspended, intentionalStop;
    internal static PlaybackBinding Binding;
    private static string deviceLabel = "";
    private static AudioAnalyzer.Frame current;
    private static long updated, bytes;
    private static string state = "idle";
    private static Tuning config;
    private static double MillisecondsSince(long stamp)
    {
        return (Stopwatch.GetTimestamp() - stamp) * 1000.0 / Stopwatch.Frequency;
    }
    private static void TryKill(Process p)
    {
        if (p == null) return;
        try { if (!p.HasExited) p.Kill(); }
        catch (InvalidOperationException) {}
        catch (System.ComponentModel.Win32Exception) {}
    }

    // ProcessExit can race the output loop. Never let a later Update reopen ALSA.
    private static bool closing;
    internal static void Shutdown()
    {
        lock (Sync)
        {
            closing = true;
            requested = false;
            intentionalStop = true;
            TryKill(child);
            child = null;
            current = default(AudioAnalyzer.Frame);
        }
    }

    // Called by the output thread. Reuse the recorder between audio-enabled modes.
    public static AudioAnalyzer.Frame Update(bool enabled, Tuning settings, bool sourceChanged)
    {
        lock (Sync)
        {
            if (closing) return default(AudioAnalyzer.Frame);
            config = settings;
            if (!enabled || sourceChanged) suspended = false;
            requested = enabled;
            if (!enabled || sourceChanged || (child != null && MillisecondsSince(updated) > 3500))
            {
                if (child != null)
                {
                    intentionalStop = !enabled || sourceChanged;
                    TryKill(child);
                    child = null;
                }
                if (!enabled) current = default(AudioAnalyzer.Frame);
            }
            if (enabled && !suspended && worker == null)
            {
                worker = new Thread(ReadLoop) { IsBackground=true };
                worker.Start();
            }
            double age = MillisecondsSince(updated);
            if(age<=150)return current;
            var faded=current.Fade(Math.Exp(-(age-150)/100));
            if(age>350)faded.WindowId=0;
            return faded;
        }
    }

    public static string Status(Tuning settings)
    {
        lock (Sync)
        {
            double age = MillisecondsSince(updated);
            var f = age > 350 ? default(AudioAnalyzer.Frame) : current;
            string signal = state;
            if (child != null) signal = age > 350 ? "waiting for PCM" : f.Peak == 0 ? "quiet" : "receiving";
            return String.Format("audio input {0}, audio rms {1}, audio peak {2}, audio level {3}, audio bands {4}/{5}/{6}, beat {7}, audio normalization {8:F2}x, adaptive audio, audio bytes {9}, picture intensity {10}",
                signal + deviceLabel, f.Rms, f.Peak, AudioAnalyzer.Frame.Meter(f.Level), AudioAnalyzer.Frame.Meter(f.Bass),
                AudioAnalyzer.Frame.Meter(f.Mid), AudioAnalyzer.Frame.Meter(f.Treble), AudioAnalyzer.Frame.Meter(f.Beat),
                current.Gain, bytes, AudioAnalyzer.Frame.Meter(f.Intensity));
        }
    }

    // On this SDP driver opening a dump can replace its ALSA label with
    // its number. Require the independent kernel machine and link layout.
    internal static bool SdpDumpLayout(string card, string kernel)
    {
        try
        {
            if (File.ReadAllText(kernel).Trim() != "5.4.77") return false;
            string machine = Path.Combine(card, "device");
            var driver = File.ReadAllLines(Path.Combine(machine, "uevent"));
            if (Array.IndexOf(driver, "DRIVER=sdp-mc-audio") < 0 ||
                Array.IndexOf(driver, "OF_COMPATIBLE_0=samsung,sdp-mc-audio") < 0 ||
                Array.IndexOf(driver, "OF_FULLNAME=/sdp-mc-audio@00A00000") < 0) return false;
            for (int i = 0; i < 3; i++)
                if (!File.Exists(Path.Combine(machine, "PCM DUMP" + i, "dapm_widget"))) return false;
            return File.Exists(Path.Combine(card, "pcmC0D5c", "uevent")) &&
                   File.Exists(Path.Combine(card, "pcmC0D6c", "uevent")) &&
                   File.Exists(Path.Combine(card, "pcmC0D7c", "uevent")) &&
                   Directory.GetDirectories(card, "pcm*C*D*c").Length == 3;
        }
        catch (IOException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
    }

    private static bool KnownPrimary(string asound)
    {
        if (asound != "/proc/asound") return false;
        try
        {
            var pcm = File.ReadAllLines("/proc/asound/pcm");
            return Array.IndexOf(pcm, "00-05: 5 :  : capture 1") >= 0 &&
                (Array.IndexOf(pcm, "00-06: 6 :  : capture 1") >= 0 ||
                 Array.IndexOf(pcm, "00-06: pcm dump1 pcmdump1 codec-6 :  : capture 1") >= 0) &&
                Array.IndexOf(pcm, "00-07: pcm dump2 pcmdump2 codec-7 :  : capture 1") >= 0 &&
                SdpDumpLayout("/sys/class/sound/card0", "/proc/sys/kernel/osrelease");
        }
        catch (IOException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
    }

    internal static string PlaybackDevice(string asound, PlaybackBinding binding = null)
    {
        try
        {
            string card = Path.Combine(asound, "card0");
            if (File.ReadAllText(Path.Combine(card, "id")).Trim() != "sdpaudio") return null;
            string[] ids = { "pcm dump0 pcmdump0 codec-5", "pcm dump1 pcmdump1 codec-6" };
            for (int i = 0; i < ids.Length; i++)
            {
                int number = 5 + i;
                string path = Path.Combine(card, "pcm" + number + "c", "info");
                if (!File.Exists(path)) continue;
                string identity = binding == null || number != 5 ? null : binding.Identity();
                var fields = new System.Collections.Generic.Dictionary<string, string>();
                foreach (string line in File.ReadAllLines(path))
                {
                    int colon = line.IndexOf(':');
                    if (colon > 0) fields[line.Substring(0, colon)] = line.Substring(colon + 1).Trim();
                }
                string stream, index, device, id, name;
                if (fields.TryGetValue("stream", out stream) && stream == "CAPTURE"
                    && fields.TryGetValue("card", out index) && index == "0"
                    && fields.TryGetValue("device", out device) && device == number.ToString()
                    && fields.TryGetValue("id", out id) && fields.TryGetValue("name", out name)
                    && (id == ids[i] || id == "" || id == device)
                    && (name == "" || name == ids[i]))
                {
                    bool named = id == ids[i] || name == ids[i];
                    if (identity != null && identity == binding.Identity())
                    {
                        if (named) binding.Remember(identity);
                        else if (id == device && name == "" &&
                            (binding.Matches(identity) || (KnownPrimary(asound) && binding.Identity() == identity)))
                            return "hw:0," + number;
                    }
                    if (named) return "hw:0," + number;
                }
            }
        }
        catch (IOException) {}
        catch (UnauthorizedAccessException) {}
        return null;
    }

    private static void ReadLoop()
    {
        int retryMs = 250, failures = 0;
        bool useShortPeriods = true;
        try
        {
            while (true)
            {
                lock (Sync) { if (!requested) return; state = "opening"; }
                var analyzer = new AudioAnalyzer();
                var buffer = new byte[AudioAnalyzer.BlockBytes];
                string device = PlaybackDevice("/proc/asound", Binding);
                if (device == null)
                {
                    lock (Sync) { deviceLabel = ""; suspended = true; state = "refused: no identified TV playback dump"; }
                    return;
                }
                lock (Sync) { deviceLabel = " (" + device + ")"; }
                string arguments = "-q -D " + device + " -f S16_LE -r 48000 -c 2 -t raw";
                if (useShortPeriods) arguments += " -F 10000 -B 40000";
                var start = new ProcessStartInfo("/usr/bin/arecord", arguments)
                    { UseShellExecute=false, RedirectStandardOutput=true };
                bool received = false, interrupted = false, launched = false;
                int blocks = 0;
                using (var process = new Process { StartInfo=start })
                {
                    try
                    {
                        lock (Sync)
                        {
                            if (!requested) return;
                            process.Start();
                            launched = true;
                            child = process;
                            intentionalStop = false;
                            updated = Stopwatch.GetTimestamp();
                            current = default(AudioAnalyzer.Frame);
                        }
                        Stream stream = process.StandardOutput.BaseStream;
                        int used = 0;
                        while (true)
                        {
                            int read = stream.Read(buffer, used, buffer.Length - used);
                            if (read == 0) break;
                            used += read;
                            if (used < buffer.Length) continue;
                            Tuning settings;
                            lock (Sync) { if (!requested || child != process) break; settings = config; }
                            var frame = analyzer.Analyze(buffer, settings);
                            lock (Sync)
                            {
                                if (!requested || child != process) break;
                                received = true;
                                current = frame;
                                updated = Stopwatch.GetTimestamp();
                                bytes += used;
                            }
                            used = 0;
                            if (++blocks == 200) { retryMs = 250; failures = 0; useShortPeriods = true; }
                        }
                    }
                    catch (Exception e) { Console.Error.WriteLine("Audio capture: " + e.Message); }
                    finally
                    {
                        lock (Sync) { interrupted = !requested || (launched && intentionalStop); child = null; state = "reconnecting"; }
                        TryKill(process);
                    }
                }
                if (!interrupted && ++failures >= 5)
                {
                    lock (Sync) { suspended = true; state = "recorder failed five times; restart capture to retry"; }
                    return;
                }
                if (!received) useShortPeriods = false; // Some PCM devices require the driver defaults.
                // Back off on an unavailable device. Stop promptly on a mode change.
                for (int waited = 0; waited < retryMs; waited += 100)
                {
                    lock (Sync) { if (!requested) return; }
                    Thread.Sleep(100);
                }
                retryMs = Math.Min(8000, retryMs * 2);
            }
        }
        finally { lock (Sync) { worker = null; if (!suspended) state = "idle"; } }
    }
}
