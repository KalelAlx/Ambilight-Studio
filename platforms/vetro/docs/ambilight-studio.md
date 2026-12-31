# Ambilight Studio setup and calibration

## Settings and live output

Lighting and the setup review show live strip output. Capture, Color, Strip and Connections show illustrations inside the same TV frame. Color and Strip switch to live output during calibration. TV audio shows live band levels. It maps 48 output samples around the screen using the saved edge counts, starting corner, direction and offset. Paused or unavailable output clears the colors. Use Advanced → Capture diagnostics for capture rates, audio levels and clipping. On Strip, select Calibrate to test draft wiring until you stop the test or leave the tab. On Connections, Test connection checks the entered address without saving it. Reset edits on either tab restores its saved values and leaves the Home Assistant toggle alone.

## Guided setup

The panel opens Guided setup automatically on a fresh install. Existing installations keep their settings and can launch it from the header. Find or enter the WLED address, confirm the wiring and LED counts, and compare the automatic edge test with the front-view diagram in Map your strip. Changes to corner, direction, offset, counts and enabled sides preview live without saving. Facing the TV, look for red at the top, green on the right, blue on the bottom and yellow on the left. Disabled edges stay dark. Leaving the step or hiding the panel stops the test. If the panel disconnects, the pattern expires within 15 seconds of the last refresh.

Choose lighting and follow the picture or sound steps for that mode. Screen sync shows capture mode and active zones. Combined mode adds bass, mid and treble meters. TV audio sync shows only the meters. Audio previews refresh about four times per second, and picture-only previews refresh once per second. The sound meters show live TV audio levels. Color calibration starts on the strip when you enter the step. The diagram shows the expected LED order. Start with white balance, then adjust the individual channels and gamma. HDR reference white appears when available. The TV graphic keeps the live output around the edges while the center shows the reference target. Leaving the step or hiding the panel stops the pattern. The helper expires it after 15 seconds without a refresh. Review shows the latest 48 output samples around the TV using your wiring order. Continue saves each step. Back or Exit discards unsaved edits on the current step. Finish or Exit dismisses automatic setup for this installation.

## Strip calibration

With output running, open Advanced → Color → Calibrate. Set a neutral white on the strip first. White and individual channel tests edit the same direct RGB gains. Previous baseline and adjustment values are combined once on upgrade. Compare six gray bands for gamma. In picture modes, check the warm peach saturation target. Use the target selector to revisit any test. The illustration and live glow treat the saved RGB gains as neutral white. Draft changes appear relative to that white until saved. The strip still uses direct gains. The strip uses the draft RGB gains, gamma and saturation with saved brightness and black cutoff. Each step expires after 15 seconds. Finish or timeout keeps edits in the panel until Apply settings. Cancel restores the starting draft. No calibration data is written to WLED.

**HDR reference white** is the final step when full-picture or Hybrid capture is selected and HDR decoding is enabled or automatic. The six neutral HDR10 samples represent 25, 50, 100, 203, 400 and 1000 nits before tone mapping. The numbered panel is a guide. Judge the strip, raise reference white for more highlight separation or lower it for brighter midtones. Adjust the same slider under Advanced → Color outside calibration. HDR decoding remains under Capture. This adjusts LED tone mapping only and does not change the TV's HDR settings.

Capture diagnostics counts samples at 255 in the 48-point output preview. This indicates possible clipping, including intentionally bright colors. It cannot measure physical brightness or WLED power limiting. HDR processing decodes PQ per channel and maps the primaries in linear light. Gain correction compresses highlights together. Color-aware average rejects an isolated color when three samples agree.

In Advanced → Capture, **Adaptive frame interpolation** spreads slower changes across outgoing LED frames. It estimates timing from distinct edge colors and uses the existing smoothing budget. Zero smoothing disables it. Bright cuts bypass interpolation. Dark transitions retain picture smoothing. This does not increase native capture FPS.

## Lighting profiles

Choose a profile under Lighting in either screen mode, then apply settings. Profiles leave master brightness, calibration, capture and connections unchanged. Choose Custom to reveal blending, minimum glow and smoothing, starting with the current values. Brightness stays available for every profile. Your applied values survive restarts.

| Profile | Smoothing | Color blending | Minimum glow |
| --- | ---: | ---: | ---: |
| Standard | 125 ms | 0% | 0% |
| Gaming | 40 ms | 0% | 0% |
| Cinema | 300 ms | 32% | 4% |
| Zen | 850 ms | 60% | 12% |

Blending softens adjacent colors around corners. At 100% it averages all enabled LEDs after calibration. With Minimum glow above zero, choose Calibrated white (default) or Screen average. Screen average uses the active LED positions along the sampled edges, keeps bright areas unchanged and fades toward calibrated white when the picture is too dark to reliably estimate color. Set it to zero for true black. Picture smoothing runs before audio accents, which use their own response time. Existing Zen settings migrate to these three sliders.

### Calibration methods

Open Color → Calibrate or the color step in guided setup. Manual starts with white and includes individual channels, gamma and applicable picture tests. Camera estimates gains from a photo of the TV. Presets lets you select the installed strip from a list. No model is inferred from WLED. Preview on strip returns to Manual with draft gains. Apply settings or Save & continue commits them.

Presets use [FastLED color corrections](https://github.com/FastLED/FastLED/blob/3.6.0/src/color.h) for typical 5050 strips (100/69/94%) and 8 mm through-hole pixels (100/88/55%). WS2811, WS2812B, WS2813 and WS2815 strip choices share the 5050 assumption. Generic RGB and SK6812 RGBW use neutral RGB. WLED manages channel order and white extraction. These presets cannot measure the wall or identify the exact LED package. Gamma remains unchanged.

### Camera calibration

Connections reads WLED's configured outputs, pixel counts and color order when available. A shared WS281x output cannot identify the physical strip. WLED handles the wiring order. If configuration access is unavailable, basic controller discovery still works.

Choose Camera and frame the whole TV with the surrounding wall visible. Take photo requests the rear camera on supported phones. Select photos opens the library for one or more images of the same pattern. The panel combines consistent readings and lets you choose an individual sample. On compatible Tizen TVs, a 1920 × 1080 SDR window shows four gray markers, central white, three gray levels and six color patches. Top and bottom strip bands provide white balance, relative brightness and gamma samples. The side bands estimate saturation. Only sufficiently consistent measurements are offered. Uncheck Include measured adjustments for RGB alone. Preview before applying settings. The chart cannot determine HDR reference white or black cutoff.

The pattern closes when you select a photo, leave calibration or reach 60 seconds. If the reference cannot open, pause on a dark screen for wall-only white balance and optional gamma. Photos stay in the browser. Avoid flash and clipped highlights. Camera processing, wall color and LED spectra limit accuracy.


## Capture test history

The 0.9.5 three-mode run on the QN55QN85BAFXZC verified the 16-region fallback for picture sync and PCM input from the verified Samsung playback dump in both audio modes. Native capture was unavailable in that run (rc=-2), and the reviewer separately observed rc=-1. Earlier dashboard checks saw native frames on this model under different conditions. See the [per-mode observations and ALSA listings](../../tests/manual/wled-screen-sync-qn85b.md). Game Mode and source switching can make full-picture capture unavailable.

On the same TV, a 0.9.6 follow-up observed native 960 × 540 capture. The owner reports that full-picture capture works mainly on external inputs and switches to the TV color sampler on the Tizen Home screen and in built-in apps. The live status did not identify the active input during the follow-up.

The owner reported that all three modes worked on 0.9.10. DRM protected playback fell back to the TV color sampler. If full-picture capture returned `rc=-4` or became stuck, toggling Game Mode on and back off or restarting the TV restored capture. See the [0.9.10 manual results](../../tests/manual/wled-screen-sync-qn85b.md#0910-owner-mode-check-on-qn55qn85bafxzc).



## Capture settings

Choose **Match WLED LEDs** or a fixed count under **Full-picture zone count**. In sampler-only mode, four zones already give one color per side. Select eight or sixteen to choose how colors are combined or interpolated within a side. Hybrid uses four correction probes regardless of the fallback zone count.

Light diffusion softens color along the projected edge. Edge definition limits mixing during diffusion, so it appears only with diffusion enabled. Color blending works across the mapped strip after sampling. Picture smoothing and audio smoothing control separate signals.

## Dashboard and discovery

**Find WLED** sends one mDNS multicast query to `224.0.0.251:5353` only when requested. Manual entry needs no multicast. Use a private IPv4 address or clear the field and apply to disconnect. Loopback addresses are rejected.

Before starting and every two seconds during capture, `powerReady` checks `http://127.0.0.1:8001/api/v2/` and the controller’s `/json/state`. Both must report on before capture can start. **TVs without this local endpoint cannot start capture.** This power check has only been tested on the Samsung QN85B. TV standby, loss of TV power information or confirmed WLED off suspends output. A missed WLED HTTP check alone is logged and does not interrupt active output.

Selecting a discovered controller connects immediately. For manual IPv4 entry, use Apply. Reset defaults preserves the connected controller and strip layout. Manual IPv4 entry works when multicast is unavailable. Discovery was verified on a LAN with two controllers.

The strip monitor shows 48 samples from outgoing DDP or DNRGB packets in physical LED order. It refreshes once per second for picture sync and four times per second when audio is active. It shows the transmitted colors, without feedback from the LEDs. Capture diagnostics show scan rate, observed changes, active zones and crop insets.

**Screen Extension** under Advanced → Capture → Zone color sampling estimates the direction of boundaries from three rows 1, 7 and 13 pixels inside each active edge. Extension distance projects that direction beyond the edge in capture pixels. Edge definition limits mixing between contrasting colors. Light footprint compensation trims bright shapes next to near-black areas by up to 16 capture pixels per side. Start with 6 px and zero diffusion if the wall glow looks too wide. Light diffusion spreads color along the same side. Start at 12 px, 75% definition and 25% diffusion. For sharp details, use Match LED count and reduce global blending. The projection approximates shapes on the wall and cannot reproduce a detailed image. Full picture and Hybrid use it, including after black-bar cropping. TV sampler fallback uses per-zone colors until the picture returns.

Color accent picks the depth sample with the strongest chroma. Highlight picks the highest luma. With the fallback sampler, both choose among measured spots on each side (four-spot mode has only one choice per side). One color per side averages each entire edge. For one color across the strip, set blending to 100%. For outer-edge sampling, set depth to 0 px.

## Output and strip layout

Simple view provides daily lighting controls and controller discovery. Advanced groups picture and sampler options in Capture, calibration in Color, physical wiring in Strip, and WLED transport and MQTT in Connections. Reset affects only the current tab in Advanced or visible lighting and audio controls in Simple. Apply to save. Advanced view adds capture diagnostics and per-side LED counts and switches. Output supports 1–4096 RGB pixels over DDP or WLED DNRGB. Screen sync samples up to 538 zones. LED brightness scales the outgoing RGB values locally, preserving the controller's brightness and segment settings. Turn WLED on separately. See [power checks](#dashboard-and-discovery) for startup requirements. A manual Stop remains in effect. TVs without the local endpoint cannot start capture. Stopping UDP allows WLED to resume its own local effect after its configured realtime timeout.

## Audio response

Play a typical scene or song for ten seconds and select **Calibrate sound** in TV audio. Select **Use calibration** to preview sensitivity and smoothing, plus audio intensity for combined mode. Apply settings to save. Each mode keeps its own lighting effect. Smoothing softens rises and fades. Zero disables extra smoothing. Centered speech is attenuated, which can also affect mono music.

Center pulse expands radially from the center of the picture. Each LED is placed on the TV rectangle using its edge and its index on that edge. Opposite edge counts estimate width and height assuming equal LED spacing. A missing axis uses a 16∶9 estimate. In Spectrum, bass, midrange and treble each set a radius from that same center. The illuminated area grows and recedes with the bands. Bass wave follows low frequencies around the perimeter, Full strip flash follows the sound level, and Ambient uses a slower moving glow. Audio-only output uses blue, teal and cool white. At full combined intensity, Screen + TV audio shows the sampled picture colors only inside the reaction. Outside it the LEDs go dark, with a soft fade at the boundary. Mode transitions blend the brightness multiplier on the current picture. Combined audio intensity at zero gives the original picture output.

In Screen + TV audio, choose **Picture intensity only** to apply one audio-driven brightness multiplier to all sampled colors. At full combined intensity, silence goes dark unless minimum glow is enabled. At zero combined intensity the picture stays at its original brightness. TV audio sync keeps its own selected reaction.

The dashboard reports the signal state and received PCM bytes. Quiet audio fades out. A stalled recorder fades out and reopens with retry backoff. Switching between the two audio modes keeps the audio stream open. A change in the TV source identifier across two polls reopens capture on the new input.

## MQTT controls

| Control | Example payload | Range or options |
| --- | --- | --- |
| Sync | `sync=OFF` | ON, OFF |
| Capture buttons | `restart` | start, stop, restart |
| Lighting mode | `mode=screen-audio` | screen, screen-audio, tv-audio |
| Capture source | `source=hybrid` | auto, hybrid, sampler |
| Audio sensitivity | `audio_sensitivity=100` | 25–300% |
| Brightness | `brightness=70` | 0–100% |
| Saturation | `saturation=115` | 0–200% |
| Smoothing | `smoothing=300` | 0–3000 ms |
| Color blending | `blend=35` | 0–100% |
| Minimum glow | `glow=10` | 0–100% |
| Audio intensity | `audio_intensity=45` | 0–100% in combined mode |


## Home Assistant MQTT controls

Connect Vetro to your broker under Home Assistant in the TV dashboard and enable MQTT discovery in Home Assistant. In Ambilight Studio, turn on **Advanced → Connections → Home Assistant MQTT controls** and apply settings. Look under the Vetro TV device for **Ambilight Start**, **Ambilight Stop** and **Ambilight Restart**. The buttons run the same actions as the panel. Stop leaves the shard and command listener running. Restart restarts capture only. Check Advanced capture diagnostics for the MQTT connection state.

**Ambilight Sync** controls the outgoing LED stream independently of capture. OFF stops DDP and DNRGB packets, including calibration patterns. WLED exits realtime mode after its configured timeout and can resume a local effect. ON resumes sending from a running helper. It does not start stopped capture or change WLED power. Sync defaults to on and survives restarts. Use Pause output or Resume output beside the capture buttons for immediate control without applying pending settings.

Home Assistant discovers the three buttons, one switch, three selectors and six number controls. The base topic is `<Vetro prefix>/<Vetro identity>/ambilight`. Publish commands without retention to `<base>/set`. A retained JSON snapshot at `<base>/state` reports the saved settings. Availability at `<base>/availability` describes the MQTT connection. Selectors accept either the displayed option or its internal key.

See the [MQTT command table](#mqtt-controls).

Only trusted clients should publish commands. The client ignores retained replays and duplicate deliveries. Capture buttons have a 500 ms cooldown and ignore presses during another capture action. Setting changes use the panel's serialized validation and save path. Changing the lighting mode or source may reconfigure capture. Use Sync for output-only automation.

If buttons are turned off while the broker is unreachable, the running plugin retries removal every 10 seconds without handling commands. After a plugin restart, cleanup resumes when Vetro has the matching broker and device configured. Cleanup saves the original topic prefix and a broker/device fingerprint, so a later prefix change does not redirect removal. It does not save credentials or the broker address. When the shard stops, it waits up to three seconds for a broker response after publishing the retained removals. Failed connections retry every half second during that window. Unconfirmed jobs resume at the next start. Keep the plugin installed until cleanup finishes.

Vetro's shard API does not expose its MQTT connection. This optional integration depends on Vetro's installed service modules at `/opt/usr/apps/vetrotvapp/res/wgt/service/`. It opens a separate client using the TV’s saved broker and TLS settings with its own client ID. Credentials are never copied into shard settings. A Vetro update that moves or changes those modules could require an adapter update. Capture remains available without MQTT.

## Picture capture

Advanced → Capture → Capture mode → **Hybrid** combines the full picture with two simultaneous TV sampler slots. It alternates opposite edges, using active-picture insets. Between native updates, small changes are ignored. Isolated changes taper around the edge midpoint. Agreement across three edges gradually widens corrections. Large flashes defer to the native image. On a major native transition, Hybrid discards mixed sweeps and takes a new sampler reference before correcting again. Each correction is bounded and relative to the last native picture. One color per side requires agreement to preserve uniformity. Diagnostics count complete edge sweeps and corrections since activation. Hybrid delays polling briefly after a changed native frame. It uses native capture alone if the sampler is unavailable and retains the normal sampler fallback on native failures. Full picture with fallback remains the default.

Advanced → Capture → **Interleave sampler zones** reads opposite edges in pairs by default. Turn it off for clockwise sampling. Black-bar detection reuses fresh edge samples on uncropped edges. Uniformly dark edges trigger deeper checks. Ambiguous readings and existing crops still get dedicated probes. After the initial sweep, a two-slot TV updates at least one zone on each edge in two batches. This changes the order of updates without increasing complete sweeps per second.

Under Advanced → Capture, **Sampler speed** controls the wait after positioning the TV sampler, including during automatic fallback. Adaptive establishes a settled reference, then samples at 16 ms and rereads suspicious changes before publishing. Two mismatches trigger a stable wait for 128 batches before retrying fast sampling. Stable waits at least 33 ms. Adaptive also uses that stable wait for border probes and Hybrid edge checks. Compatible uses the TV delay (20 ms on the tested TV). Fast caps it at 16 ms and Experimental at 12 ms. Neither slows down a faster TV. Use Adaptive for a balance of speed and stability, or Stable if colors jump on a still image. Shorter waits can return the previous position’s color.

Full picture uses the native frame returned by the TV. The WLED stream target controls output pacing independently of the capture rate.

## Output and audio

See [dashboard and discovery](#dashboard-and-discovery), [strip layout](#output-and-strip-layout) and [audio response](#audio-response). In Screen + TV audio, zero intensity stops audio capture while picture sync continues. Raising intensity resumes audio. Match WLED LEDs and fixed counts share one full-picture zone selector.

## Building the helper

Run both commands with the pinned .NET SDK 8.0.100.

```
node scripts/build-wled-screen-sync-helper.cjs
node scripts/build-wled-screen-sync-helper.cjs --check
```

The C# sources live in `helpers/wled-screen-sync/` and stay out of the installed package. The build compiles `PlaybackBinding.cs`, `Audio.cs`, `Colour.cs`, `VideoPlaneCapture.cs`, and `Tuning.cs` through `helpers/wled-screen-sync/WledScreenSync.csproj`, then writes `payload.b64`, `Colour.runtimeconfig.json`, and `Colour.deps.json` beside the Shard source. CI rebuilds the helper and compares the generated DLL SHA-256 to the embedded payload.


## Commands it runs

The capture service runs as **root**. The shard checks `vetro-ambilight-studio.service` with `systemctl is-active` and `systemctl show` (ActiveState, MainPID and LoadState), uses `systemctl reset-failed`, and starts `/usr/bin/dotnet Colour.dll --status-dir <runtime> --target <private IPv4>` with `systemd-run`. Removing the heartbeat asks the helper to exit. The supervisor polls for shutdown with `sleep 0.1`.

- The helper reads the private Samsung video plane and sampler through `libvideo-capture` and `libvideoenhance`. It reads the input via vconf. The shard uses `busctl` for HDR and Game Mode status and to switch and restore Game Mode during recovery.
- In audio modes the helper runs `/usr/bin/arecord` as root to read Samsung playback PCM. It checks `/proc/asound` and uses `/usr/bin/stat` to identify the sound device. It reads and writes a privileged extended attribute on `runtime/` with `lgetxattr` and `lsetxattr` to remember the verified device binding. PCM stays in memory.
- Controller requests use HTTP port 80 for `GET /json/info`, `GET /json/cfg` and `GET /json/state`. Restoring legacy saved power states can use `POST /json/state`. Output uses DDP (UDP 4048) or DNRGB (UDP 21324).

Camera calibration can draw a **reference window on the TV as root**. The shard checks the Wayland socket and Ecore library, replaces the previous reference service, limits it to 62 seconds and checks the window title. The paths below use the installed plugin directory.

```sh
test -S /run/user/5001/wayland-0 && test -f /usr/lib/libecore_evas.so.1 || exit 1
systemctl stop vetro-ambilight-reference.service 2>/dev/null
systemctl reset-failed vetro-ambilight-reference.service 2>/dev/null
systemd-run --unit=vetro-ambilight-reference.service --property=RuntimeMaxSec=62 /usr/bin/env XDG_RUNTIME_DIR=/run/user/5001 WAYLAND_DISPLAY=wayland-0 /usr/bin/dotnet "$PLUGIN_DIR/Colour.dll" --reference "$PLUGIN_DIR/runtime/calibration" || exit 1
sleep 1
enlightenment_info -topvwins | grep AmbilightReference
```

### Runtime details

- The helper runs `arecord` as root in both audio modes to read stereo 48 kHz S16_LE PCM from an identified Samsung playback dump. Before each recorder launch the helper reads card 0's ID and capture info (including `/proc/asound/card0/pcm5c/info`). On `sdpaudio` it accepts the exact label `pcm dump0 pcmdump0 codec-5` at device 5 or `pcm dump1 pcmdump1 codec-6` at device 6. The helper checks for the primary label at startup and before each recorder launch. When it observes that label, it ties the device to the current Linux boot and the registered sound device. If Samsung later replaces the primary label with exactly `id: 5` and an empty name, the helper checks that binding before reopening it. A changed device invalidates the cached match. On kernel 5.4.77, if the cached match is unavailable, the helper can also recognize the primary dump by checking the Samsung SDP driver and device-tree path, exactly three capture devices at 5–7, all three PCM DUMP links, the named dump2 at 7, the expected neighboring ALSA entries, and stable primary device identity. A numeric ID by itself or a conflicting name is never sufficient. The helper uses `/usr/bin/stat` to read the sysfs and device-node identities. It keeps the verified binding in memory and saves it as a privileged extended attribute on `runtime/` when the filesystem supports it. The dump can return silence depending on the TV route. PCM is processed in memory. Only derived levels, byte counts, and lighting output are retained. Audio samples are never written to disk or sent to WLED.
- The helper is 32-bit-only. It refuses 64-bit runtimes before native pointer access. If startup fails, Vetro retries with backoff and gives up after five attempts until Start is pressed again.
- If WLED is unavailable during startup, the shard retries validation with backoff. Capture stays disabled until validation succeeds. After five failed validation attempts, press Start to begin a new set of attempts.
- After a supervision gap over 90 seconds, Ambilight Studio renews its timers, waits for the previous helper to exit and revalidates WLED before resuming. A manual Stop stays in effect. An active helper that goes 20 seconds without a fresh status report triggers recovery. Fresh fallback reports count even on a still picture.
- The private 0700 `runtime/` directory contains `rate.txt`, `preview.b64` and `capture-heartbeat`. The shard refuses a symlink at that directory. Vetro renews the heartbeat every two seconds during capture. Helper events use runtime/capture-lifecycle.txt and supervisor events use runtime/supervisor.log. On stop, Vetro removes the heartbeat and waits for the service to exit before restarting or restoring WLED power. The worker finishes its native call, joins the edge sampler and releases native memory before exiting. Ordinary picture settings and repeat Start requests keep the same helper. Native failures back off without repeatedly unloading the library. The helper exits when the heartbeat is removed or becomes more than eight seconds old, including after a Vetro crash. The shard folder contains `hdr-state`, `picture-recovery-until`, config, and the installed helper DLL and runtime manifests.
