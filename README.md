<p align="center">
  <img src="assets/Studio.png" width="84" alt="">
</p>

<h1 align="center">Ambilight Studio</h1>

<p align="center"><strong>WLED screen and audio sync for macOS, Windows and Samsung Tizen</strong><br>
Match your monitor and desk to the screen while your speakers pulse to music, all on one WLED strip. Samsung TVs can run the standalone daemon and optional Smart Hub launcher.</p>

<p align="center">
  <a href="https://github.com/KalelAlx/Ambilight-Studio/releases/download/v27.1.0-nightly.9/Ambilight-Studio-27.1.0-nightly.9-win-x64.zip"><strong>Download Windows x64</strong></a> ·
  <a href="https://github.com/KalelAlx/Ambilight-Studio/releases/download/v27.1.0-nightly.9/Ambilight-Studio-v27.1.0-nightly.9-macOS-arm64.zip"><strong>Download macOS Apple Silicon</strong></a><br>
  <a href="https://github.com/KalelAlx/Ambilight-Studio/releases/tag/v27.1.0-nightly.9">27.1.0-nightly.9 · Release notes &amp; checksums</a> ·
  <a href="https://github.com/KalelAlx/Ambilight-Studio/releases/tag/tizen-v27.1.41">Tizen 27.1.41 · TV packages</a> ·
  <a href="https://kalelalx.github.io/Ambilight-Studio/">Project site</a> ·
  <a href="docs/setup.md">Setup guide</a>
</p>

## Build and deploy

All three dashboards use [shared frontend components](ui/shared/) for live zones, backlight previews, strip wiring, setup, settings, WLED connections, calibration, diagnostics and styling. See the [frontend source map](docs/architecture.md#shared-dashboard). The desktop apps use the Rust engine in `native/`. The [Samsung app](tizen/README.md) embeds the dashboard in its .NET daemon.

| Target | From the repository root | Output |
| --- | --- | --- |
| All packages | `./studio build all` | `dist/` and `dist/tizen/` |
| macOS and Windows | `./studio build desktop` | Signed macOS app ZIP and Windows x64 ZIP |
| One desktop platform | `./studio build macos` or `./studio build windows` | Platform ZIP in `dist/` |
| Samsung TV | `./studio build tizen` | Rooted daemon, Smart Hub launcher `.wgt`, non-root service `.tpk`, installer archive and checksums in `dist/tizen/` |
| Update the configured TV | `./studio deploy tizen` | Verified local upload and restart |

Run `./studio help` for commands. The full build uses the existing Mac signing and Windows cross-compilation setup plus the [TV prerequisites](tizen/README.md#build-from-the-repository-root). Building does not install applications or publish releases.

## Desktop overview

[![Ambilight Studio live preview with a 32:9 monitor, desk lighting and two speaker downlights](docs/images/desk-live.png)](docs/images/desk-live.png)

*The live preview above uses sample LED data. The screen is an illustration.*

Ambilight Studio is an open-source desktop app for **WLED ambient lighting**. Use the Mac menu bar or Windows system tray to control capture, and open the local web app to adjust brightness, smoothing and color. Studio streams LED colors over your network using DDP or DNRGB.

## Recent changes

The desktop runtime now runs in Rust. Open the floating Simple pill for live output and controls. Switching capture modes keeps the WLED output session alive. Unchanged frames refresh every 250 ms to reduce traffic. Use **Pause output** before editing effects in WLED and **Resume** when finished.

**Mac update notifications now appear in open Studio tabs.** Studio checks GitHub at startup and hourly while no update is pending. Returning to the tab refreshes the icon. If you dismiss the installation prompt, the update stays available for later.

**Samsung Tizen supports rooted and non-rooted TVs.** Rooted installs retain native capture and audio; non-rooted TVs can run the sampler-only service package. Both can use the optional Smart Hub launcher and 10-foot dashboard.

## ESP32 connection

Automatic prefers Ethernet, switches to Wi-Fi when the wired address stops responding and returns to Ethernet when it recovers. **Advanced → Connections → ESP32 connection** is always available. Ethernet only and Wi-Fi only keep output in preview until Studio verifies the selected connection. The health pill shows the active connection.

Studio uses local WLED hostname resolution and the network neighbour cache to find matching addresses and remembers verified pairs. Both connections must be configured in WLED. If only one address is visible, open both controller addresses from this computer to populate the cache. Studio checks again every 30 seconds.

## Lighting and layout

- **Independent lighting for every segment.** Keep the monitor on screen sync, assign audio to both speakers and choose a separate mode for the desk.
- **A larger Simple view.** Change mode and brightness below the preview. Open **More controls** for the settings you use less often, or [expand the preview to fullscreen](docs/images/fullscreen.png).
- **A layout that matches your furniture.** Fit speakers to the corners, adjust the stems and bases, and switch between a floating monitor and a stand. The desk casts light behind the display and the speakers shine down onto the tabletop.
- **Display selection.** Follow the primary monitor or pin one display. Native picture capture pauses if that display disconnects and resumes when it returns.

## Choose your build

| Platform | Native capture | Installation |
| --- | --- | --- |
| **macOS 14+ · Apple Silicon** | ScreenCaptureKit and system audio. Optional HDR on macOS 15+. | Extract the ZIP and move **Ambilight Studio.app** to Applications. Open it and allow capture permissions. |
| **Windows x64 · Experimental** | Selected display in SDR and WASAPI system audio. | Extract the entire ZIP to a folder and run **Ambilight Studio.exe**. Double-click the tray icon to reopen Studio. |
| **Samsung Tizen · rooted TV** | Standalone daemon with native capture and audio; optional Smart Hub launcher tile. | Build the TV packages with `./studio build tizen`; see the [Tizen guide](tizen/README.md) for installation. |
| **Samsung Tizen · non-rooted TV** | Background service with TV color sampling; native capture and audio are not available. | Install the signed `.tpk` service package and launch it from the Smart Hub app. See the [Tizen guide](tizen/README.md). |

The desktop packages include the Rust server and lighting engine. Neither Node.js nor .NET is required. The Mac app is locally signed and unnotarized. The Windows app is unsigned. Your OS may warn or block launch. The earlier Windows engine and local web panel passed a smoke test on a GitHub Windows runner. The new Rust Windows host still needs a Windows run. Native Windows capture, audio and tray controls still need testing on Windows. [Build from source](docs/development.md) · [Report a problem](https://github.com/KalelAlx/Ambilight-Studio/issues/new)

## Connect your WLED strip

1. **Open Studio.** Launch the app for your platform. The control panel opens in your browser.
2. **Find your lights.** Power on your WLED controller and connect it to the same local network as your computer. Open **Guided setup** to discover it or enter its IPv4 address. Allow local network access when prompted.
3. **Map the strip.** Set the starting corner, direction and LED count for each edge. Run the edge test to check which side lights up first.
4. **Choose a lighting mode.** Follow the screen, react to system audio, or combine both. Apply your settings.

Use the menu bar or system tray to reopen the controls. Native sync keeps running when you close the browser tab. For Chrome sharing, keep the sharing tab open.

## Design your LED layout

Open **Advanced → Strip** to map up to 32 named segments on the four display edges. Drag speakers, desks, light bars, shelves and other objects into place. Enter the monitor diagonal, desk width and speaker heights in inches to see them at the same scale.

[![Layout editor showing an audio-only speaker, stem width, base toggle and monitor size](docs/images/segment-designer.png)](docs/images/segment-designer.png)

**Try the setup above.** The bottom run has 224 LEDs. The **Desk + speakers** preset assigns 22 to each speaker and 180 to the desk. You can edit those counts to match your strip.

1. Set the main mode to **Screen sync**. In **Advanced → Strip → Layout**, select the desk and choose **Screen only**.
2. Select one speaker, set **Lighting source** to **Audio only**, then choose **Use for both speakers**. The speakers can now react to music even when the screen goes black.
3. Choose **Fit corners** and adjust the speaker height, overhang and clearance. Check the direction in **Wiring** and choose **Apply settings**.

Choose **Follow main mode** to let an object follow future mode changes, or **Screen + audio** to mix the two sources on that object. Existing segments follow the main mode by default. [Read the segment setup guide](docs/setup.md#layout-segments).

## See how your display fits

The diagram follows your display’s aspect ratio. Changing capture resolution preserves the layout and LED counts. Select a preview to see its full Capture panel.

| 16:9 · 2560 × 1440 | 21:9 · 3440 × 1440 | 32:9 · 5120 × 1440 |
| :---: | :---: | :---: |
| [![Windows capture on a 16:9 QHD monitor](docs/images/display-2560.png)](docs/images/windows.png) | [![Ultrawide 3440 × 1440 capture on Mac](docs/images/display-3440.png)](docs/images/wide.png) | [![Super ultrawide 5120 × 1440 capture on Mac](docs/images/display-5120.png)](docs/images/capture.png) |

**Capture → Sync frame rate** sets a common target for capture, live previews and WLED streaming. Studio caps the target at 60 fps or the controller’s reported maximum, whichever is lower. Actual rates depend on the display, network and LED hardware.

## Inside the app

The output monitor shows the source resolution, measured capture rate and LED count alongside the preview. A fixed gradient keeps the controls steady as the strip colors change. Switching between screen, audio and combined modes preserves active WLED output if the controller’s status check times out.

| Screen capture | LED strip mapping |
| --- | --- |
| [![Capture settings for a 5120 × 1440 display with native resolution and a 60 fps target](docs/images/capture.png)](docs/images/capture.png) | [![Strip layout with color-coded edges, LED counts and the first LED marked at the bottom left](docs/images/mapping.png)](docs/images/mapping.png) |
| Choose a display or Chrome share. Adjust resolution, frame rate and sampling depth for standard or ultrawide monitors. | Match the diagram to your wiring, including the start offset, gaps at corners and unlit edges. |
| **Audio-reactive lighting** | **Color calibration** |
| [![Windows audio settings with bass, midrange and treble meters](docs/images/audio.png)](docs/images/audio.png) | [![RGB test pattern and controls for saturation, black cutoff, gamma and channel gains](docs/images/color.png)](docs/images/color.png) |
| [Preview screen and audio together](docs/images/lighting.png) or calibrate sensitivity with a familiar song or scene. Let sound drive the lights or add accents to the screen colors. | Use test patterns to balance white, tune shadows and match the strip to your display. |

*Screenshots show the Mac and Windows web panels with sample data. Select an image to see the controls at full size.*

## What does Studio capture?

**Windows display** reads enabled edge strips from the selected display. **Mac display** requests those strips through ScreenCaptureKit. The center stays outside those crops. Choose **Capture → Show live edges** to inspect the sampled area. Black-bar detection uses only those same strips. Studio uses the perpendicular strips to locate matching bars, then moves narrow strips to the active picture edges on either or both axes. These strips can be inside the physical display. With **Automatic black bar detection** enabled and all four edges dark on an ultrawide, Studio can briefly check the two expected 16:9 side positions and return to the perimeter if no picture is found. No wider scans are taken. Disable detection to lock capture to the physical perimeter. The preview marks excluded borders.

**Chrome share** gives Chrome access to the tab, window or screen you select. Studio’s sharing page sends only enabled edge strips and requested audio to the local lighting engine. Choose a single tab to limit what Chrome receives.

**Audio-only sync** uses system audio without video frames. Protected video may appear black in screen modes.

[Compare capture settings and performance](docs/setup.md#capture-settings) · [Set up Chrome sharing](docs/setup.md#chrome-capture)

## Common questions

**Can I use a 32:9 monitor?**<br>
Yes. The display diagram follows your aspect ratio. On a 5120 × 1440 display, 50% capture gives 2560 × 720 while keeping the same LED layout.

**What happens if WLED stops responding?**<br>
A missed status check leaves an active stream running. A confirmed power-off stops it. Use **Connections → Open WLED settings** to inspect your controller. [Troubleshoot connectivity](docs/setup.md#wled-connectivity)

**Does it work with Home Assistant?**<br>
Yes. Enable optional MQTT controls to manage Studio from Home Assistant. [Configure your broker](docs/setup.md#optional-home-assistant-controls)

**How do I update?**<br>
On Windows, quit Studio and extract the new ZIP to a fresh folder. Settings stay in `%LOCALAPPDATA%\Ambilight Studio`. On macOS from Beta 3 onward, choose **Check for Updates…** in the menu bar. The current Mac build checks GitHub Releases at startup and hourly when no update is pending. It verifies the download and signing identity before installation. Older public builds need a one-time manual upgrade. [How updates preserve capture permissions](docs/development.md#keeping-macos-capture-permission-across-updates)

## Development

[Build and test Studio](docs/development.md) · [Report an issue](https://github.com/KalelAlx/Ambilight-Studio/issues/new) · [MIT license](LICENSE)

For bug reports, include your Studio version, operating system, capture method and steps to reproduce. Remove private addresses and credentials from diagnostics before posting.

Bundled runtimes and dependencies retain their own license notices.
