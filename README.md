<p align="center">
  <img src="assets/Studio.png" width="84" alt="">
</p>

<h1 align="center">Ambilight Studio</h1>

<p align="center"><strong>Sync WLED backlighting with your screen and system audio.</strong><br>
Map the LEDs behind your monitor, match colors to each edge, and tune how the lights react to sound.</p>

<p align="center">
  <a href="https://github.com/KalelAlx/Ambilight-Studio/releases/download/v0.9.138-beta.3/Ambilight-Studio-v0.9.138-beta.3-macOS-arm64.zip"><strong>Download Beta 3 for Apple Silicon</strong></a> ·
  <a href="https://github.com/KalelAlx/Ambilight-Studio/releases">Release notes &amp; checksums</a> ·
  <a href="docs/setup.md">Setup guide</a>
</p>

![Ambilight Studio showing WLED screen sync, system audio meters and a live LED strip preview around an ultrawide monitor](docs/images/lighting.png)

Ambilight Studio is an open-source desktop app for **WLED ambient lighting**. Use the menu bar to pause or resume sync, and open the local web app to adjust brightness, smoothing and color. Studio streams LED colors over your network using DDP or DNRGB.

**Available now** · macOS 14 or later on Apple Silicon (ARM64). Windows support is planned. There is no Intel Mac build.

## Connect your WLED strip

1. **Install Studio.** Extract the ZIP, move **Ambilight Studio.app** to Applications and open it. The beta is locally signed and has not been notarized by Apple. macOS may block the download. [Build from source](docs/development.md) if you prefer.
2. **Find your lights.** Power on your WLED controller and connect it to the same local network as your computer. Open **Guided setup** to discover it or enter its IPv4 address. Allow local network access when prompted.
3. **Map the strip.** Set the starting corner, direction and LED count for each edge. Run the edge test to check which side lights up first.
4. **Choose a lighting mode.** Follow the screen, react to system audio, or combine both. Allow the requested macOS capture permissions and apply your settings.

The menu bar icon reopens the controls. Native sync keeps running when you close the browser tab. For Chrome sharing, keep the sharing tab open.

## Inside the app

| Screen capture | LED strip mapping |
| --- | --- |
| [![Capture settings for a 5120 × 1440 display with native resolution and a 60 fps target](docs/images/capture.png)](docs/images/capture.png) | [![Strip layout with color-coded edges, LED counts and the first LED marked at the bottom left](docs/images/mapping.png)](docs/images/mapping.png) |
| Choose a display or Chrome share. Adjust resolution, frame rate and sampling depth for standard or ultrawide monitors. | Match the diagram to your wiring, including the start offset, gaps at corners and unlit edges. |
| **Audio-reactive lighting** | **Color calibration** |
| [![System audio settings with bass, midrange and treble meters](docs/images/audio.png)](docs/images/audio.png) | [![RGB test pattern and controls for saturation, black cutoff, gamma and channel gains](docs/images/color.png)](docs/images/color.png) |
| Calibrate sensitivity with a familiar song or scene. Let sound drive the lights or add accents to the screen colors. | Use test patterns to balance white, tune shadows and match the strip to your display. |

*Screenshots show the app with sample data. Select an image to see the controls at full size.*

## What does Studio capture?

**Mac display** uses ScreenCaptureKit to request only the enabled strips along your screen edges. The center stays outside those crops. Choose **Capture → Show live edges** to inspect the sampled area. Black-bar detection works within the strips, so a wide border can leave an edge dark.

**Chrome share** gives Chrome access to the tab, window or screen you select. Studio’s sharing page sends only enabled edge strips and requested audio to the local lighting engine. Choose a single tab to limit what Chrome receives.

**Mac audio sync** uses system audio without video frames. Protected video may appear black in screen modes.

[Compare capture settings and performance](docs/setup.md#capture-settings) · [Set up Chrome sharing](docs/setup.md#chrome-capture)

## Common questions

**Can I use a 32:9 monitor?**<br>
Yes. The display diagram follows your aspect ratio. On a 5120 × 1440 display, 50% capture gives 2560 × 720 while keeping the same LED layout.

**What happens if WLED stops responding?**<br>
A missed status check leaves an active stream running. A confirmed power-off stops it. Use **Connections → Open WLED settings** to inspect your controller. [Troubleshoot connectivity](docs/setup.md#wled-connectivity)

**Does it work with Home Assistant?**<br>
Yes. Enable optional MQTT controls to manage Studio from Home Assistant. [Configure your broker](docs/setup.md#optional-home-assistant-controls)

**How do I update?**<br>
Starting with Beta 3, choose **Check for Updates…** in the menu bar. Studio checks GitHub Releases on request and verifies the download and signing identity before installation. Older public builds need a one-time manual upgrade. [How updates preserve capture permissions](docs/development.md#keeping-macos-capture-permission-across-updates)

## Development

[Build and test Studio](docs/development.md) · [Report an issue](https://github.com/KalelAlx/Ambilight-Studio/issues/new) · [MIT license](LICENSE)

For bug reports, include your Studio version, operating system, capture method and steps to reproduce. Remove private addresses and credentials from diagnostics before posting.

Bundled runtimes and dependencies retain their own license notices.
