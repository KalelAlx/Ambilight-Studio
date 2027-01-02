# Ambilight Studio

WLED ambilight for macOS, Windows and Samsung Tizen. Read `tizen/AGENTS.md` when changing TV code.

## Quick commands
- `./studio build all` — desktop packages plus Tizen
- `./studio build tizen` — offline TV build, tests and the standalone TV package
- `./studio deploy tizen` — build and update the configured TV
- `./studio check desktop` — desktop-only checks
- `./studio` — verify local version sync
- `./studio find desktop|mac|windows|tizen "phrase"` — scoped search (max 16 hits)
- `./studio check` — syntax, unit tests, Rust build + tests, synthetic input, MQTT/host integration, macOS HDR tests
- `./studio preview` — Playwright desktop UI & visual snapshot tests
- `./studio clean [--apply]` — inspect or prune old packaging stages
- `./build.sh --dev` — fast local dev build into `.cache/dev`
- `./build.sh [macos|windows|all]` — build verified release package(s) in `dist/`

## Layout
- `native/src/` — Rust engine (`main.rs`, `sample.rs`, `render.rs`, `layout.rs`, `wire.rs`, `audio.rs`, `pattern.rs`), loopback service (`service/`), Windows host (`win/`)
- `macos/` — Swift app, capture, HDR, pill, updater, `Info.plist`
- `windows/` — Windows packaging, smoke test, hardware check
- `ui/` — Browser UI (`panel.html`, `desk.js`, `chrome.js`, `processor.js`, `components/`, `calibration/`, `layout/`, `preview/`, `styles/`)
- `scripts/` — Build, UI assembly, versioning, packaging, cleanup
- `tests/` — Unit, integration (`native/`), synthetic (`test-input.py`), Swift (`HDRTests.swift`), Playwright (`visual/`)
- `controls.json`, `manifest.json` — Shared settings schema and version manifest

## Rules
- Read `PROJECT_STATE.md` and `docs/architecture.md` before broad searches. Read only matching sections; avoid logs unless a step fails.
- For changes to all dashboards, edit `ui/shared/` first. Keep device capabilities and transport in the platform templates. Bump the Tizen version for shared UI changes. Run `./studio build all` and verify live zones on all three targets.
- Edit UI fragments under `ui/`; never edit generated bundles in `.cache/dev`.
- Preserve physical LED order, edge-only capture, controller settings, automatic Ethernet preference, native pill behavior, and macOS signing identity.
- Leave `/Applications` alone unless explicitly asked. Keep `PROJECT_STATE.md` short and current.
