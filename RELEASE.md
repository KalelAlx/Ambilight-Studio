## Ambilight Studio · Beta 1

Bring screen colors and sound to your WLED strip. This first desktop beta is available for **macOS 14+ on Apple Silicon (arm64)**. Windows support is planned.

### Install

Download **Ambilight-Studio-v0.9.138-beta.1-macOS-arm64.zip** from Assets. Extract the ZIP, move Ambilight Studio to Applications and open it. Use the gradient square in the menu bar to open the controls. Node.js and .NET are bundled.

The included SHA-256 file lets you check the ZIP. The app is locally signed and has not been notarized by Apple. macOS may block it. [Source build instructions](https://github.com/KalelAlx/Ambilight-Studio/tree/v0.9.138-beta.1#development) are available.

### Included

- Native screen and audio sync, plus Chrome tab, window and screen sharing
- Guided WLED setup, strip mapping, calibration and live preview
- Ultrawide layouts, adjustable resolution and frame-rate targets
- DDP and DNRGB streaming, optional Home Assistant controls
- Continued lighting through missed controller status checks

### Beta notes

Native capture uses the main display. Chrome sharing needs the Studio tab to stay open. Protected video may appear black. Tested on macOS 27 with Apple Silicon. No Intel or Windows binary is included in this release.
