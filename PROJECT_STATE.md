# Studio handoff

- Run `./build.sh` for all three local packages and checks. One panel, renderer and settings base serve every target. TV packaging tracks normalized content in platforms/vetro/version.json. Desktop beta 58 and unchanged Vetro 0.9.141. See docs/development.md.

- Vetro 0.9.141 installed with shared Simple view, fullscreen preview, WLED link and per-controller TV wiring. Run ./build.sh vetro and node tests/visual/vetro.cjs. Desktop HTML stayed identical.

- At migration, desktop beta 57 uses Rust for both host and engine. Vetro 0.9.140 uses the ES5 Shard and C# helper. One workspace now builds all three targets with `./build.sh all`. See [Vetro development](docs/development.md#vetro).
- Mac signing, Windows cross-build, both packaged browser interfaces, Vetro JS and C# tests passed. The TV package matches the installed 0.9.140 build byte for byte. The catalog checkout remains a publishing destination.
- Beta 53 adds per-address WLED layouts and retains beta 52 Connection health. The last 60 checks stay in memory per active controller. For the current version use `node -p "require('./manifest.json').version"`.
- Public prerelease and README downloads are on beta 51. The Windows CI smoke test passed. Recheck GitHub before publishing. Packaging does not publish or install.
- The shared designer supports fixed segment sources, fitted speakers and a desk. Keep monitor glow, downward speaker light and the flat desk surface. Simple mode prioritizes the preview. Stand controls belong in Layout.
- The reference images in `tests/visual` came from beta 50 with synthetic input on macOS Chrome. Source locations are in [the architecture map](docs/architecture.md).
- Remaining validation needs an interactive Windows PC for native display capture, WASAPI and device switching. See [hardware checks](docs/development.md). Live WLED output and update installation need separate end-to-end checks.
- Windows uses SDR. Preserve the existing macOS signing identity and capture permissions. Leave installed apps alone.

- Desktop float icon opens a native Simple pill with a persistent pin, three modes, brightness and transport controls. The local service signals the Mac or Windows host over stdout.
- Beta 64 masks the macOS glass and embeds the desktop #pill monitor at 384×188 above native controls. Windows uses a double-buffered monitor with 48 live strip samples. Native Windows visual checks and hardware streaming remain outstanding.
- Beta 65 adds native drag handling and a persisted preview toggle (404×288 to 404×92). Mac keeps the brightness slider draggable for adjustment and fits the canvas more tightly without a Desk.
- The desk-free pill now reserves space for the full halo and uses the vertical room between readouts. Glow calculations and window dimensions are unchanged.
- Beta 67 routes presses by their starting position. Buttons, mode selection and brightness own their gestures. Preview, labels and empty space drag the window. Windows captures the slider until release.
- Beta 68 keeps the Rust renderer and output socket across mode changes. Native capture uses a complete-record relay. A source change can hold the last frame for up to 750 ms while waiting for input. Controller changes and Stop still tear down the job. See tests/native/host.cjs and native/src/tests.rs for failure injection and UDP loopback coverage. Hardware soak testing remains outstanding.
- Unchanged WLED frames refresh at 250 ms intervals. Changed frames, resume and send failures bypass deduplication. Physical concurrent browser editing still needs testing.
