# Studio source map

Find the relevant symbol with `rg -n 'name' ui`. The app uses a classic browser script and the canvas API. The smaller source files keep the original order and scope. No frontend framework or production bundler dependency is required.

| Area | Start here |
| --- | --- |
| Samsung TV target | `platforms/vetro/panel.html`, `platforms/vetro/ui/`, `platforms/vetro/service/`, `platforms/vetro/helpers/` |
| TV packaging and catalog export | `scripts/vetro.cjs`, `platforms/vetro/scripts/`, [build guide](development.md#vetro) |
| Shared calibration, profiles and health | `ui/calibration/`, `ui/components/profiles.js`, `ui/components/health-*.js`, `ui/components/icons.js` |
| Markup, script and style order | `panel.html`, `desk.js`, `scripts/ui.cjs` |
| Glass, themes, breakpoints | `ui/styles/`, `ui/components/themes.js` |
| Main and simple views, fields | `ui/components/lighting.js`, `settings.js` in that folder, `controls.json` |
| Layout validation, wiring and input selection | `desk.js` in the browser and `native/src/service/config.rs` in the host |
| Layout controls, sizing and dragging | `ui/layout/editor.js`, `ui/preview/objects.js` |
| Desk backlight and speaker downlights | `ui/preview/desk.js`, `speakers.js` in that folder |
| Output canvas and monitor glow | `ui/preview/scene.js`, `monitor.js`, `palette.js` |
| Capture controls and edge preview | `ui/components/capture.js`, `ui/preview/edges.js` |
| Sound controls and meter history | `ui/components/sound.js`, `ui/preview/audio.js`, `stream.js` |
| Guided setup, camera and test patterns | `ui/components/guide.js`, `ui/calibration/`, `native/src/pattern.rs` |
| Settings validation, device connection and power | `native/src/service/config.rs`, `wled.rs`, `capture.rs`, `ui/components/connections.js` |
| Controller health | `native/src/service/wled.rs` stores the last 60 checks, `ui/components/health.js` and `ui/styles/health.css` draw the panel |
| Native hosts, capture and updates | macOS Swift files at root, Windows sources under `native/src/win/` |
| Chrome sharing | `chrome.js`, `processor.js`, `native/src/service/capture.rs` |
| Capture input and color conversion | `native/src/main.rs`, `native/src/sample.rs`, `native/src/render.rs`, `HDR.swift` |
| WLED routing, smoothing and output | `native/src/layout.rs`, `native/src/render.rs`, `native/src/wire.rs`, `native/src/pattern.rs` |
| Audio analysis and segment effects | `native/src/audio.rs`, `native/src/render.rs` |
| Packaging and tests | `scripts/tasks.cjs`, [development guide](development.md) |

## Data flow

The native host launches the loopback Rust server. The server validates settings and starts the local preview. Power confirmation or an explicit manual override enables UDP output. A failed HTTP check leaves authorized output running until power-off is confirmed. Segment overrides determine which image edges and audio inputs are needed. Native helpers or Chrome provide edge data and PCM. The engine maps front-view positions to controller order and sends UDP. Preserve one-based segment positions and the offset and direction mapping.

The browser subscribes to preview data. The monitor uses 48 samples and can read full LED data when objects are present. Each object uses its own LED range. Keep the theme separate from live colors. Clip desk light to the rear span and speaker light to the cabinet and tabletop. Check fullscreen and simple mode together.

## Assembly

The development build expands `// @ui` lines in `.cache/dev`. The build writes the expanded HTML and layout script to the staging directory. The Windows build uses the same resources and applies `windows/package.py` for platform strings and SDR options. Keep browser source fragments out of the runtime dependency tree. The Rust engine builds from `native/Cargo.toml`. The root C# engine is kept for optional parity tests and is excluded from both packages. Windows uses the Rust host for the tray, native capture and hardware checks. The former JavaScript server modules remain available to development tests only.
