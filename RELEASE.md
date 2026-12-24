## Ambilight Studio · Beta 3

Bring screen colors and sound to your WLED strip. This desktop beta is available for **macOS 14+ on Apple Silicon (arm64)**. Windows support is planned.

### Install

Download **Ambilight-Studio-v0.9.138-beta.3-macOS-arm64.zip** from Assets. Extract the ZIP, move Ambilight Studio to Applications and open it. Use the gradient square in the menu bar to open the controls. Node.js and .NET are bundled.

The included SHA-256 file lets you check the ZIP. The app is locally signed and has not been notarized by Apple. macOS may block it. [Source build instructions](https://github.com/KalelAlx/Ambilight-Studio/tree/v0.9.138-beta.3#development) are available.

### Updating Studio

If you have the public Beta 1 or Beta 2, quit Studio and replace your existing app with this download once. Keep it in the same location. Your settings stay in Application Support.

Starting with Beta 3, choose **Check for Updates…** from the Studio menu bar. Checks include GitHub prereleases and run only when requested. Choose **Install and Restart** to update in place. Studio verifies the SHA-256 digest, version, Apple Silicon binary and signing identity before replacing the app.

The updater requires a writable installation folder and rejects builds signed with a different identity. Keeping the same identity helps preserve screen recording permission. macOS can still issue permission reminders. Lighting pauses during restart and Chrome shares must be selected again.

### Beta notes

Native capture uses the main display. Chrome sharing needs the Studio tab to stay open. Protected video may appear black. Tested on macOS 27 with Apple Silicon. No Intel or Windows binary is included in this release.
