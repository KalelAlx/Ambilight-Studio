# Architecture & Source Map

All three apps assemble a dashboard from `ui/shared/` and platform templates. The desktop edition uses a classic browser script + Canvas UI (`ui/`), a shared Rust engine and loopback HTTP/WebSocket host (`native/src/`), a Swift macOS host (`macos/`), and a Rust Windows host (`native/src/win/`). No frontend framework or runtime Node.js/.NET dependency is shipped.

| Area | Location |
| --- | --- |
| UI entry, layout & assembly | `ui/panel.html`, `ui/desk.js`, `scripts/ui.cjs`, `scripts/targets.cjs` |
| Styles, glass & themes | `ui/shared/styles/`, `ui/shared/components/themes.js`, `ui/styles/` |
| Controls, profiles & views | `controls.json`, `ui/shared/settings/`, `ui/components/lighting.js`, `ui/components/settings.js`, `tizen/assets/platform.js` |
| Layout editor & desk/speakers | `ui/layout/editor.js`, `ui/preview/objects.js`, `ui/preview/desk.js`, `ui/preview/speakers.js` |
| Output canvas & edge preview | `ui/shared/preview/`, `ui/preview/scene.js`, `ui/preview/edges.js`, `tizen/assets/scene.js` |
| Capture, sound & calibration | `ui/components/capture.js`, `ui/components/sound.js`, `ui/preview/audio.js`, `ui/preview/stream.js`, `ui/shared/calibration/`, `ui/shared/layout/guide.js` |
| Chrome tab/screen sharing | `ui/chrome.js`, `ui/processor.js`, `native/src/service/capture.rs` |
| Connections & WLED health | `ui/components/connections.js`, `ui/shared/connections/`, `native/src/service/wled.rs`, `native/src/service/network.rs` |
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

## TV distribution

The Tizen daemon and embedded UI live under [tizen/](../tizen/README.md). Its .NET runtime is specific to the TV. The TV build accepts no desktop UI or Rust engine inputs. The root studio CLI coordinates builds, with independent desktop and TV version streams.

## Shared dashboard

Edit common features in [ui/shared](../ui/shared/). Both [desktop](../ui/panel.html) and [Tizen](../tizen/assets/panel.html) use the same assembler. A directive such as `// @ui shared/preview/zones.html` includes a fragment at that position, preserving script scope and CSS order. The TV shell uses `// @tv stream.js` for local files under `tizen/assets/`. Desktop templates cannot include TV files. MSBuild generates the complete TV panel inside its intermediate output directory before embedding it. No Node.js runtime is needed on the TV.

- `ui/shared/settings/settings.js` builds fields from each platform’s schema. Each dashboard supplies its own section setup through `prepareSetting`.
- `zones.html`, `zones.css`, `zone-controls.js`, `zone-map.js` and `zone-screen.js` implement the live inspector. The input is base64 RGB triples in clockwise order starting at the top left. The center is interpolated. The inspector reads the original sample.
- Desktop requests live data only when the user selects Live zones or live edges. The Rust preview worker attaches the original zone readings to the corresponding edge frame. Tizen supplies them through its existing strip preview. Both use `receiveZoneSamples`.
- `capture-example.js` draws the example with platform-specific dimensions, depth and footprint rules. Photo calibration, color transforms, fullscreen, diagnostic markup, and common styles are shared too.

Run `node --test tests/unified.cjs` to verify every shared module reaches all three panels. Run `./studio preview` for browser checks including known white and colored readings. Rebuild each package to ship changes. The TV and desktop apps update independently.


### Adding a feature

Start in the appropriate directory under `ui/shared/`. If a feature needs more data, define the common representation there and supply values from the platform adapters. The desktop capability object lives in `ui/components/shell.js` and the TV counterpart in `tizen/assets/platform.js`. Keep TV access checks in that adapter, including non-root behavior.

| Shared source | What it controls |
| --- | --- |
| `components/` and `styles/` | Theme picker, icons, common controls and responsive rules |
| `settings/` | Visibility, profiles, audio tuning, validation, save and reset |
| `preview/` | Wall glow, zone inspection, sample geometry, audio meters and black bars |
| `layout/` | Guided setup, physical strip wiring and LED tests |
| `connections/` | WLED discovery, probe results and health |
| `calibration/` | Patterns, camera calibration and LED presets |
| `status/` | Capture actions, live data, diagnostics and update badge accessibility |

The desktop segment designer, screen sharing, monitor selection and native pill have no TV equivalents. Samsung recovery, screen polling and DLL upload remain in the TV build. The update workflows use different protocols. The desktop theme is saved through settings and the TV theme is stored in the browser.

After a shared edit, bump the TV version, run `./studio build all`, then `./studio deploy tizen`. The generated packages have separate release streams.
