## Ambilight Studio · 27.1.0-nightly.9

Bring screen colors and sound to your WLED strip. Desktop packages support **Windows x64 (preview)** and **macOS 14+ on Apple Silicon**. Both include the Rust server and lighting engine; neither requires Node.js or .NET. The independent Samsung Tizen release includes the standalone daemon and an optional Smart Hub launcher.

### Samsung Tizen · 27.1.40

The TV package adds a Smart Hub launcher and a 10-foot status dashboard. The launcher connects to the standalone daemon on the TV; it is not a replacement for installing the daemon. Download the [Tizen release and checksums](https://github.com/KalelAlx/Ambilight-Studio/releases/tag/tizen-v27.1.40), including `AmbilightStudio.wgt` and `ambilight-tv-tizen-dotnet.tar.gz`. See the [Tizen installation guide](https://github.com/KalelAlx/Ambilight-Studio/blob/main/tizen/README.md).

Desktop validation and packages remain independent of the TV release stream. Run `./studio check`, `./studio preview`, and `./studio build all` to exercise the CLI checks and package targets.

### WLED streaming and mode switching

Studio sends changed frames at the selected rate and refreshes unchanged colors every 250 ms to reduce controller traffic. Switching between screen and audio modes keeps the renderer and UDP socket alive while capture changes. Pause output before editing colors or effects in WLED, then resume when finished. WLED realtime input can take priority over those edits.

### Floating Simple controls

Open the desktop pill for live output, mode selection, brightness and playback controls. Drag the preview or background to move it. Hide the preview for a compact controller or pin the window to keep it visible.

### Verification

Local tests covered repeated mode changes, helper recovery and DDP and DNRGB over loopback. Concurrent settings edits on physical WLED hardware and hands-on Windows capture still need verification.

### Native desktop runtime

Rust now serves the existing Studio interface, saves controller layouts, monitors WLED and manages capture, previews and Home Assistant. The Windows tray, screen capture, system audio and hardware test also run in Rust. The existing browser UI and configuration files carry over.

### Rust lighting engine

Screen sampling, audio analysis, calibration, segment effects and WLED output now run in Rust on both platforms. The Mac package no longer includes .NET.

### Switching WLED controllers

Studio saves strip wiring and objects by IP address. A new controller with a different LED count starts with a fresh edge split. Switch back to restore the previous layout when it fits. Check **Advanced → Strip → Wiring** after connecting a new device.

### Connection health

Open **Advanced → Connections** for a history of the last 60 WLED checks. See Wi-Fi strength, HTTP response time and jitter, missed checks, possible restarts, uptime, free heap and WLED FPS. The panel suggests what to investigate when the signal weakens or the controller stops responding. A missed status check alone cannot tell you whether an LED frame arrived.

### macOS update notifications

The update icon now appears in an open Studio tab as soon as the local check reports an available release. Returning to the tab refreshes the status. Dismissing the Mac installation prompt keeps the update available for later.

Studio checks GitHub at startup and hourly while no update is pending. Installation still requires your action. Windows updates remain manual.

### Independent segment lighting

Choose **Follow main mode**, **Screen only**, **Audio only** or **Screen + audio** for each object in **Advanced → Strip → Layout**. Set one speaker to **Audio only** and select **Use for both speakers** to keep the monitor and desk on screen sync. Existing segments follow the main mode until you assign a source.

### Live desk preview

The desk backlight stays behind the monitor and fades near the speakers. Speaker light falls onto the tabletop. The preview reads individual LED values for assigned objects so short segments keep their own colors.

[View the layout editor](https://github.com/KalelAlx/Ambilight-Studio/blob/v27.1.0-nightly.9/docs/images/segment-designer.png) · [View fullscreen lighting](https://github.com/KalelAlx/Ambilight-Studio/blob/v27.1.0-nightly.9/docs/images/fullscreen.png)

### Layout editor

In **Advanced → Strip**, use **Layout** to arrange objects and **Wiring** to set up and test the strip. Choose **Fit corners** to place two front-facing speakers on a desk. Adjust each stem width and base visibility independently or copy those settings across the pair. These adjustments preserve the LED assignments.

### Simple mode and monitor stand

Simple mode puts the live preview above the mode buttons and brightness slider. Open **More controls** for profiles, capture options, audio settings and WLED. Use **Monitor stand** in **Advanced → Strip** to switch between a floating display and a stand. The choice saves immediately and only changes the illustration.

### Custom strip layouts

Open **Advanced → Strip** to add and position up to 32 named segments across all four display edges. Choose icons, LED ranges and screen sampling for each object. The Lighting preview shows saved objects in live strip colors. The desk and speaker previews show diffuse reflected light. Set the monitor diagonal, desk width and speaker cabinet heights in inches to scale the illustration.

### Display selection and recovery

Choose a monitor under **Capture → Display**, or follow the primary display. A disconnected pinned screen pauses native picture capture. Reconnecting restores the selection. The Mac updater checks the requested version and allows retries after a failed download or verification.

The Windows ZIP includes an optional **Test Windows hardware.cmd** check for display edges and system audio. It shows a test pattern and plays a quiet tone after confirmation.

### Live previews

Bass, midrange and treble now show current levels and a 2.4-second history. The screen-sync illustration uses the strip’s live colors. The expanded monitor view supports fullscreen in compatible browsers and animates a smooth, theme-matched background: screen sync shifts continuously, combined mode blends screen and audio motion, and audio-only mode responds only to the live bands. Capture’s live edge view still shows only the sampled strips at their original proportions.

### Themes

Choose **Theme** in the header to switch between Studio, Glacier, Ember, Graphite, Titanium and Sandstone. Each palette updates the web logo, tab icon, controls and static gradient. The selection saves immediately without changing LED colors or applying pending lighting edits.

### Install

**Windows x64** — Download **Ambilight-Studio-27.1.0-nightly.9-win-x64.zip**. Extract the entire folder and launch **Ambilight Studio.exe**. Double-click the tray icon to reopen the controls. Right-click it to start, stop or restart capture, or quit Studio. The Windows executable is unsigned and Windows may warn when opening it.

Windows supports selected-display SDR edge capture, WASAPI system audio and Chrome sharing. The package was cross-compiled and its web panel tested on macOS. Native capture, audio and tray behavior still need testing on Windows. [Report a Windows issue](https://github.com/KalelAlx/Ambilight-Studio/issues/new) with your Windows version, display resolution and capture mode.

**macOS arm64** — Download **Ambilight-Studio-v27.1.0-nightly.9-macOS-arm64.zip** from Assets. Extract the ZIP, move Ambilight Studio to Applications and open it. Use the gradient square in the menu bar to open the controls.

Each ZIP has a matching SHA-256 file. The Mac app is locally signed and has not been notarized by Apple. macOS may block it. [Source build instructions](https://github.com/KalelAlx/Ambilight-Studio/tree/v27.1.0-nightly.9#development) are available.

### Combined screen and audio sync

Picture intensity now preserves screen brightness during quiet passages and lifts dim colors with sound. A nonzero minimum glow lets dark edges respond. Disabled edges and true black with zero glow stay off.

### Native HDR capture

On Apple Silicon with macOS 15 or later, choose **Advanced → Capture → HDR capture** to follow the display or request HDR. Adjust highlight mapping and reference white for your LED strip. The default remains SDR. Chrome sharing uses SDR.

### Sync frame rate and preview

Choose **Capture → Sync frame rate** for one target across screen capture, live previews and WLED streaming. Studio reads the controller’s maximum when available. Preview lighting now fades evenly around the monitor with extra space beyond each edge.

### Updating Studio

**Windows** — Quit Studio and extract the next release into a fresh folder. Settings stay in `%LOCALAPPDATA%\Ambilight Studio`.

**macOS** — Choose **Check for Updates…** from the Studio menu bar. Studio checks at startup and hourly while no update is pending. The update icon appears in open tabs automatically. Choose **Install and Restart** to update in place. Studio verifies the SHA-256 digest, version, Apple Silicon binary and signing identity before replacing the app. Older installs can upgrade manually with this download.

The updater requires a writable installation folder and rejects builds signed with a different identity. Keeping the same identity helps preserve screen recording permission. macOS can still issue permission reminders. Lighting pauses during restart and Chrome shares must be selected again.

### Compatibility notes

Native capture defaults to the primary display. Chrome sharing needs the Studio tab to stay open. Protected video may appear black. Tested on macOS 27 with Apple Silicon. Intel Macs are unsupported.
