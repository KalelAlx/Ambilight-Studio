# Architecture & Source Map

Ambilight Studio uses a classic browser script + Canvas UI (`ui/`), a shared Rust engine and loopback HTTP/WebSocket host (`native/src/`), a Swift macOS host (`macos/`), and a Rust Windows host (`native/src/win/`). No frontend framework or runtime Node.js/.NET dependency is shipped.

| Area | Location |
| --- | --- |
| UI entry, layout & assembly | `ui/panel.html`, `ui/desk.js`, `scripts/ui.cjs`, `scripts/targets.cjs` |
| Styles, glass & themes | `ui/styles/`, `ui/components/themes.js` |
| Controls, profiles & views | `controls.json`, `ui/components/lighting.js`, `ui/components/settings.js`, `ui/components/profiles.js` |
| Layout editor & desk/speakers | `ui/layout/editor.js`, `ui/preview/objects.js`, `ui/preview/desk.js`, `ui/preview/speakers.js` |
| Output canvas & edge preview | `ui/preview/scene.js`, `ui/preview/monitor.js`, `ui/preview/palette.js`, `ui/preview/edges.js` |
| Capture, sound & calibration | `ui/components/capture.js`, `ui/components/sound.js`, `ui/preview/audio.js`, `ui/preview/stream.js`, `ui/calibration/`, `ui/components/guide.js` |
| Chrome tab/screen sharing | `ui/chrome.js`, `ui/processor.js`, `native/src/service/capture.rs` |
| Connections & WLED health | `ui/components/connections.js`, `ui/components/health*.js`, `ui/components/wled-link.js`, `native/src/service/wled.rs`, `native/src/service/network.rs` |
| Rust host & settings | `native/src/service/mod.rs`, `config.rs`, `routes.rs`, `capture.rs`, `wled.rs`, `mqtt.rs` |
| Rust engine & WLED output | `native/src/main.rs`, `sample.rs`, `render.rs`, `layout.rs`, `wire.rs`, `audio.rs`, `pattern.rs` |
| macOS native app & capture | `macos/main.swift`, `Capture.swift`, `HDR.swift`, `SimplePill.swift`, `Updates.swift`, `Info.plist` |
| Windows host & packaging | `native/src/win/`, `windows/package.py`, `windows/smoke.ps1`, `windows/hardware.cmd` |
| Build, test & release | `build.sh`, `studio`, `scripts/`, `tests/` |

## Data Flow

1. The native host (`macos/` or `native/src/win/`) launches the loopback Rust server (`studio-host`).
2. The server validates `controls.json` settings and starts the local preview. Power confirmation or an explicit manual override enables UDP output; failed HTTP checks leave authorized output running until power-off is confirmed.
3. Native capture or Chrome sharing streams edge strips and PCM audio into `studio-engine`, which maps front-view positions to physical controller order and sends UDP packets.
4. `scripts/ui.cjs` expands `// @ui` includes into `.cache/dev/` (dev) or the staged app bundle (release). Windows builds apply platform label substitutions via `windows/package.py`.
