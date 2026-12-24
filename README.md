<img src="assets/Studio.png" width="92" alt="Ambilight Studio gradient icon">

# Ambilight Studio

Sync WLED lights with your desktop, system audio, or both. Map a strip around your display, tune its color and motion, and preview the output in a local web app.

[Download the beta](https://github.com/KalelAlx/Ambilight-Studio/releases/tag/v0.9.138-beta.3) · [Report an issue](https://github.com/KalelAlx/Ambilight-Studio/issues)

| Platform | Availability |
| --- | --- |
| macOS 14 or later on Apple Silicon (arm64) | Beta |
| Windows | Planned |

## What you can do

- Follow screen edges with black-bar detection, adjustable sampling depth and smoothing.
- Choose sound-reactive effects or combine picture and audio.
- Map LED counts, strip direction, start corner and offset. Preview the wiring on an illustration that follows the display aspect ratio.
- Calibrate color, gamma and white balance using test patterns and optional photos.
- Stream over DDP or DNRGB and optionally expose controls to Home Assistant over MQTT.

## Start using the beta

1. Download the **macOS-arm64.zip** release asset, extract it and move **Ambilight Studio.app** to Applications. Node.js and .NET are included.
2. Open the app. Click the gradient square in the menu bar to reopen the web controls, pause sync, restart capture or quit.
3. Allow local network access for WLED discovery and screen and system audio capture for native sync when prompted.
4. Choose a powered WLED controller on your local network, confirm your wiring with the edge test, then save the setup.

The beta is locally signed and has not been notarized by Apple. macOS may block the downloaded app. Building from source is an alternative. The deployment target is macOS 14. Testing so far has been on Apple Silicon with macOS 27. Protected content may appear black.

The web app listens on a random loopback port. Native capture continues when you close the tab. The macOS host uses ScreenCaptureKit with SDR BT.709 video and 48 kHz stereo audio. Settings and diagnostics are stored under `~/Library/Application Support/Ambilight Studio`. The runtime folder contains the strip preview, capture rates and interruption history.

## Capture settings

Choose **Capture** to switch between Mac display and Chrome sharing. Source buttons act immediately. Apply settings to save the resolution and FPS target. Native uses the source pixel dimensions. At 5120 × 1440, the 75%, 50% and 25% options give 3840 × 1080, 2560 × 720 and 1280 × 360. The preview follows the source aspect ratio and the strip layout retains your saved LED counts. The engine accepts even dimensions up to 8192 pixels per side and 8192 × 4320 pixels total.

Select **Capture → Show live edges** for a local preview of the sampled area before lighting effects. The center stays blank. The preview scales strip thickness and length together, so shallow strips can appear very thin. Leaving Capture or hiding the tab returns to the illustration. Studio holds the latest edge thumbnail in memory for the active capture session. The disk strip preview contains LED colors only.

For the narrowest capture scope use **Mac display**. Studio requests a separate ScreenCaptureKit crop for each enabled edge with LEDs. The sampling mode and depth determine the strip thickness (1–48 pixels at the chosen resolution, with 0 selecting the outermost pixel). Four samples span the selected strip from the outermost pixel to the innermost. Odd widths are scaled into even NV12 buffers without widening the source crop. Screen Extension uses 14 pixels. Black-bar detection stays inside these strips, so a wider border can leave the LEDs dark. Audio-only mode registers no screen output.

Capture targets 60 fps by default, adjustable from 5 to 240. The display refresh rate, measured capture rate and WLED send rate are independent. Static screens, browser limits and processing load may reduce measured FPS. Reduce the capture resolution to prioritize frame rate.

## Chrome capture

Open the local web app in Chrome and click **Capture → Chrome share…**. Select a tab, window or entire screen. To use sound modes, select a tab and include tab audio in the chooser. A shared window or screen may have no audio. Chrome needs its own macOS permission for window and screen sharing.

Keep the sharing Studio tab open. Switching tabs is fine. **Change Chrome share…** replaces the source. **Mac display** returns to native capture. Chrome’s Stop sharing button or closing the Studio tab stops browser capture and lighting output. The next app launch starts with the Mac display. Chrome capture uses the same local lighting engine. Chrome grants access to the entire selected surface. The sharing page reads only the enabled strips into pixel buffers and sends those strips and any requested audio over loopback. Choose a single tab or window to limit the surface Chrome shares.

## WLED connectivity

In **Connections**, choose **Open WLED settings ↗** to open the controller’s configuration in a new tab. The link uses the address currently in the field, even before you save it. It works independently of Studio’s status check.

Capture and local preview start independently of WLED. Studio waits for the controller to report power on before sending lighting data. When status is unavailable, **Send without power confirmation** tries direct streaming for the current session. This may turn the strip on. A reported power-off always stops transmission. During streaming, a missing HTTP reply leaves the existing DDP or DNRGB stream running. A confirmed power-off stops the stream. Studio keeps checking and resumes once WLED reports power on. If HTTP is unreachable, use Pause Sync or Stop Capture to stop sending immediately. Capture diagnostics shows HTTP response time, missed checks and recovery events. UDP has no delivery acknowledgement. Run `node --test tests/power.cjs` to verify the power transitions without a controller. Run `node tests/share.cjs` to check the local browser input path with synthetic data.

## Optional Home Assistant controls

Create a private mqtt.json file in the application support folder with your own broker settings. Use a unique clientId for this Mac. Add username and password if required and restrict file permissions to your account. Enable Home Assistant MQTT controls in Connections.

```json
{"host":"broker.example.com","port":8883,"tls":true,"clientId":"studio-mac","deviceName":"Ambilight Studio Mac","topicPrefix":"vetro"}
```

## Development

### Build the Apple Silicon app

Install Xcode Command Line Tools, Node.js with npm, the .NET 8 SDK, Python 3 and OpenSSL 3. On a new development Mac, run `./setup-signing.sh` once to create the local signing identity. Then run `./build.sh`. The build downloads and verifies pinned Node.js and .NET ARM64 runtimes. Run `./release.sh` to package the app, generate a SHA-256 checksum and test the extracted ZIP.

The script compiles and tests the engine, signs the staged app using the existing local identity, and verifies it against the previous signed release before swapping bundles. Run it with access to the login Keychain. If signing fails, the current app stays in place.

### Keeping macOS capture permission across updates

Choose **Check for Updates…** in the Studio menu bar. Checks run only when requested and include GitHub prereleases. Choose **Install and Restart** to download the ARM64 ZIP. Studio checks GitHub’s SHA-256 digest, the signed version, and the existing macOS signing identity before exchanging the app bundles in place. The app must be in a writable folder. Settings remain in Application Support. Chrome shares need to be selected again after restarting.

The same signing identity helps macOS recognize Studio across updates. macOS can still request permission again. A locally built copy signed with a different certificate will reject published builds. For source builds, update using `./build.sh`. Keep the bundle ID, login Keychain identity named `Ambilight Studio Local Code Signing`, and the public fingerprint in `~/Library/Application Support/Ambilight Studio/signing.sha1`. Never re-sign the app ad hoc. On a new Mac only, run `./setup-signing.sh` once before building. It creates a non-exportable signing key in your login Keychain. This local signature is for this Mac and is not a Developer ID distribution signature.

If the fingerprint file alone is lost, recover the certificate fingerprint with `security find-certificate -c "Ambilight Studio Local Code Signing" -Z` and compare its SHA-1 value with the certificate shown by `codesign -d -r- "Ambilight Studio.app"` before restoring the file. A lost private key requires a new identity and a fresh permission grant.

Run `python3 test-input.py` to check combined capture using synthetic NV12 and stereo PCM without a network output target.


## Credits

Adapted from the Ambilight Studio shard in [Vetro plugins](https://github.com/KalelAlx/vetro-plugins/tree/d4b96db/plugins/wled-screen-sync). See the [MIT license](LICENSE). Bundled runtimes and npm dependencies retain their own license notices.
