using System;
using System.Diagnostics;
using System.IO;
using System.Net.Sockets;
using System.Runtime.InteropServices;
internal static partial class WledAmbiPpi
{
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
        var soundPixels = new byte[pixels.Length];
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
                        soundPixels = new byte[pixels.Length];
                        gainFrom = new double[config.Leds];
                        lastLighting = null;
                        transitionStart = now;
                    }
                }
                bool filterOutput = (config.Blend > 0 || config.Glow > 0) && WantsPicture(config);
                if (!filterOutput) outputFilter = null;
                else if (outputFilter == null || outputFilter.Length != pixels.Length) outputFilter = new OutputFilter(pixels, now);
                string reaction = config.HasCombined?config.PictureAudioReaction:config.AudioReaction;
                if (config.Lighting != lastLighting || reaction != lastReaction)
                {
                    if (config.HasCombined)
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
                if (!config.WantsPicture)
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
                if (mix < 1 && !config.HasCombined)
                {
                    for (int i = 0; i < pixels.Length; i++)
                        pixels[i] = (byte)Math.Round(transitionFrom[i] + mix * (pixels[i] - transitionFrom[i]));
                }
                if (filterOutput) outputFilter.Render(pixels, layout, config, now, smoothing);
                // Keep picture smoothing out of the audio envelope.
                bool lit=inspect && config.HasCombined && Array.Exists(pixels,x=>x!=0);
                if (config.HasCombined)
                    RenderReaction(pixels, layout, now, config, audio, true, pictureGain, gainFrom, mix, audioAlpha);
                if(config.HasSoundOnly && config.WantsPicture)
                    MixSoundSegments(pixels,soundPixels,audioOutput,layout,now,config,audio,audioAlpha);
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
                        PublishStrip(preview,config.Segments?.Length>0?outgoing:null,pictureReadyForOutput,wantsAudio,audio);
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
                    double interval = !wantsAudio && config.Smooth == 0 && mix >= 1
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
}
