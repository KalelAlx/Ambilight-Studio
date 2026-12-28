# Studio source map

Find the relevant symbol with `rg -n 'name' ui`. The app uses a classic browser script and the canvas API. The smaller source files keep the original order and scope. No frontend framework or production bundler dependency is required.

| Area | Start here |
| --- | --- |
| Markup, script and style order | `panel.html`, `desk.js`, `scripts/ui.cjs` |
| Glass, themes, breakpoints | `ui/styles/`, `ui/components/themes.js` |
| Main and simple views, fields | `ui/components/lighting.js`, `settings.js` in that folder, `controls.json` |
| Layout validation, wiring and input selection | `desk.js` shared by Node and browser |
| Layout controls, sizing and dragging | `ui/layout/editor.js`, `ui/preview/objects.js` |
| Desk backlight and speaker downlights | `ui/preview/desk.js`, `speakers.js` in that folder |
| Output canvas and monitor glow | `ui/preview/scene.js`, `monitor.js`, `palette.js` |
| Capture controls and edge preview | `ui/components/capture.js`, `ui/preview/edges.js` |
| Sound controls and meter history | `ui/components/sound.js`, `ui/preview/audio.js`, `stream.js` |
| Guided setup, camera and test patterns | `ui/components/guide.js`, `ui/calibration/`, `Patterns.cs` |
| Settings validation, device connection and power | root `settings.js`, `controller.js`, `index.js`, `ui/components/connections.js` |
| Native hosts, capture and updates | macOS Swift files at root, Windows sources under `windows/` |
| Chrome sharing | `chrome.js`, `processor.js`, `share.js` |
| Capture input and color conversion | `EngineHost.cs`, `Input.cs`, `Colour.cs`, `HDR.swift` |
| WLED routing, smoothing and output | `Tuning.cs`, `StripMap.cs`, `Output.cs`, `Patterns.cs` |
| Audio analysis and segment effects | `Audio.cs`, `Reaction.cs` |
| Packaging and tests | `scripts/tasks.cjs`, [development guide](development.md) |

## Data flow

The native host launches the loopback Node server. The server validates settings, waits for power and starts the engine with an authorized destination. Segment overrides determine which image edges and audio inputs are needed. Native helpers or Chrome provide edge data and PCM. The engine maps front-view positions to controller order and sends UDP. Preserve one-based segment positions and the offset and direction mapping.

The browser subscribes to preview data. The monitor uses 48 samples and can read full LED data when objects are present. Each object uses its own LED range. Keep the theme separate from live colors. Clip desk light to the rear span and speaker light to the cabinet and tabletop. Check fullscreen and simple mode together.

## Assembly

The source server resolves `// @ui` lines on demand. The build writes the expanded HTML and layout script to the staging directory. The Windows build uses the same resources and applies `windows/package.py` for platform strings and SDR options. Keep browser source fragments out of the runtime dependency tree. The root .NET and Windows projects include root C# files automatically. Engine files share the same partial class.
