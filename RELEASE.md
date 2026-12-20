## Ambilight Studio · Beta 2

Bring screen colors and sound to your WLED strip. This desktop beta is available for **macOS 14+ on Apple Silicon (arm64)**. Windows support is planned.

### Install

Download **Ambilight-Studio-v0.9.138-beta.2-macOS-arm64.zip** from Assets. Extract the ZIP, move Ambilight Studio to Applications and open it. Use the gradient square in the menu bar to open the controls. Node.js and .NET are bundled.

The included SHA-256 file lets you check the ZIP. The app is locally signed and has not been notarized by Apple. macOS may block it. [Source build instructions](https://github.com/KalelAlx/Ambilight-Studio/tree/v0.9.138-beta.2#development) are available.

### What changed

- Mac display capture requests only enabled edge strips. The sampling depth sets their width at the selected resolution. Screen Extension uses a fixed 14-pixel strip.
- Choose **Capture → Show live edges** to see the strips at the correct proportions, including on ultrawide screens. The center stays blank.
- Chrome receives the shared surface and sends only the enabled edge strips to the local lighting engine.
- Preview can run while WLED power is unconfirmed. Connections now links directly to the controller’s configuration page.

Black-bar detection stays inside the sampled strips. Wider bars can leave an edge dark.

### Beta notes

Native capture uses the main display. Chrome sharing needs the Studio tab to stay open. Protected video may appear black. Tested on macOS 27 with Apple Silicon. No Intel or Windows binary is included in this release.
