# Ambilight Studio — State

Run `./studio` for desktop and TV versions. `./studio build all` builds macOS, Windows and standalone Tizen.

- **Tizen**: One .NET daemon in `tizen/dotnet/`, TV template in `tizen/assets/` and cross-platform frontend in `ui/shared/`. See `tizen/AGENTS.md` for TV deployments.

- **Runtime**: Shared Rust engine and loopback host (`native/src/`), macOS Swift shell and ScreenCaptureKit/HDR capture (`macos/`), Windows native host and capture (`native/src/win/`), browser UI (`ui/`).
- **Invariants**: Preserve edge-only sampling, physical LED order, per-controller settings, automatic Ethernet preference, native pill behavior, and the macOS signing identity.
- **Verification**: Run `./studio check` and `./studio preview` locally. Physical failover and Windows hardware still require real-device tests.
