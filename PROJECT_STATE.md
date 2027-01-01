# Ambilight Studio — State

Run `./studio` for the current local version (`manifest.json`).

- **Runtime**: Shared Rust engine and loopback host (`native/src/`), macOS Swift shell and ScreenCaptureKit/HDR capture (`macos/`), Windows native host and capture (`native/src/win/`), browser UI (`ui/`).
- **Invariants**: Preserve edge-only sampling, physical LED order, per-controller settings, automatic Ethernet preference, native pill behavior, and the macOS signing identity.
- **Verification**: Run `./studio check` and `./studio preview` locally. Physical failover and Windows hardware still require real-device tests.
