# Building Ambilight Studio

[Back to Ambilight Studio](../README.md)

## Build targets

Run `./build.sh` or `npm run build` on the configured build Mac. This runs the shared checks, browser tests, TV helper tests, packaging and archive verification. Outputs go to `dist/`. The command does not publish or install them. For a single platform use `./build.sh macos`, `./build.sh windows` or `./build.sh vetro`. The Windows cross-build can run without signing a Mac app.

## Short development loop

Run `npm ci --ignore-scripts` in a clean checkout. See the [source map](architecture.md) for the files to edit.

| Command | Result |
| --- | --- |
| `npm run dev` | Assemble UI under `.cache/dev` and build and test the shared engine. No signing, version bump or change to the installed app. |
| `npm run check` | Syntax, unit tests, dev build, synthetic video and audio, Chrome sharing and macOS HDR tests. |
| `npm run test:preview` | Compare four Chrome screenshots and exercise persistent settings and responsive controls against the local server. |
| `npm run build:all` | Build and verify all three packages with checksums on the signing Mac. |
| `npm run release` | Run all checks, package locally and test both packaged web interfaces on the Mac. Uploading to GitHub remains separate. |

Each step writes a separate log in `.cache/logs`. Open only the failed step. The preview suite needs local Chrome and installs its pinned Playwright driver under `tests/visual` on first use. The driver and screenshot fixtures stay outside both app bundles.

Visual checks use synthetic signals, stable fixture text and a fixed viewport. Designer, simple 32:9, fullscreen and Graphite 16:9 screenshots must match exactly within three attempts. Fonts, OS and Chrome versions can affect rendering. Inspect `.cache/visual` against `tests/visual` when a comparison fails. Only after reviewing an intentional design change, run `node tests/visual/run.cjs --update`, inspect the changed PNGs and rerun the suite.

## Build the Apple Silicon app

Install Xcode Command Line Tools, Node.js with npm, stable Rust with Cargo, Python 3 and OpenSSL 3. On a new development Mac, run `./setup-signing.sh` once to create the local signing identity. For macOS alone run `./build.sh macos`. Cargo builds the locked Rust host and engine. Node.js is used for development scripts and browser tests only. That runs `./release.sh` to package the app, generate a SHA-256 checksum and test the extracted ZIP.

The script compiles and tests the engine, signs the staged app using the existing local identity, and verifies it against the previous signed release before swapping bundles. Run it with access to the login Keychain. If signing fails, the current app stays in place.

## Build the Windows x64 package

Install the Rust target with `rustup target add x86_64-pc-windows-gnullvm`. Put LLVM-MinGW’s `x86_64-w64-mingw32-clang` and `x86_64-w64-mingw32-windres` on PATH. Run `./build-windows.sh` on the development Mac. The script extracts the app icon, cross-compiles the Rust tray application and engine, and creates a ZIP under `dist/`. The Windows CI job builds with the native Rust MSVC toolchain and Python. Neither package requires Node.js or .NET at runtime.

Extract the ZIP on Windows. Run `./smoke.ps1` in PowerShell from the extracted folder to check the engine and local web panel with a temporary profile. Separately test the tray menu, native screen capture, system audio, combined mode and Chrome sharing with a controller. Windows packaging currently produces an unsigned build.

## Versioning

Studio uses `YYYY.M.0-beta.N`. For example, `2026.12.0-beta.4` is the fourth beta in the sequence carried over from Beta 3. The macOS short version is `2026.12.0` and its build number is `2026.12.4`.

Run `./build.sh` from the workspace. It uses the local year and month, starts a new beta sequence at 1 when the month changes, and advances the beta for changed app inputs compared with the last workspace build. Rebuilding identical inputs in the same month keeps the same version. The packaging script checks the signed source fingerprint and rejects an existing local tag. The build leaves the installed Applications copy alone.

## Keeping macOS capture permission across updates

Choose **Check for Updates…** in the Studio menu bar. Studio checks at startup and hourly while no update is pending. Checks include GitHub prereleases. The update icon appears in open tabs automatically. Choose **Install and Restart** to download the ARM64 ZIP. Studio checks GitHub’s SHA-256 digest, the signed version, and the existing macOS signing identity before exchanging the app bundles in place. The app must be in a writable folder. Settings remain in Application Support. Chrome shares need to be selected again after restarting.

The same signing identity helps macOS recognize Studio across updates. macOS can still request permission again. A locally built copy signed with a different certificate will reject published builds. For source builds, update using `./build.sh`. Keep the bundle ID, login Keychain identity named `Ambilight Studio Local Code Signing`, and the public fingerprint in `~/Library/Application Support/Ambilight Studio/signing.sha1`. Never re-sign the app ad hoc. On a new Mac only, run `./setup-signing.sh` once before building. It creates a non-exportable signing key in your login Keychain. This local signature is for this Mac and is not a Developer ID distribution signature.

If the fingerprint file alone is lost, recover the certificate fingerprint with `security find-certificate -c "Ambilight Studio Local Code Signing" -Z` and compare its SHA-1 value with the certificate shown by `codesign -d -r- "Ambilight Studio.app"` before restoring the file. A lost private key requires a new identity and a fresh permission grant.

## Automated tests

Pushes to `main` and pull requests run JavaScript tests and a Windows smoke job. The job builds the engine without the shipping icon, launches a temporary server and checks the localized panel. macOS and Windows packaging is performed locally and is not run automatically by GitHub Actions.

## Test the build

Run these commands from the project root after building. The capture tests use synthetic input and do not need a WLED controller.

```sh
npm ci --ignore-scripts
node --test tests/version.cjs tests/depth.cjs tests/power.cjs tests/wled-link.cjs tests/segments.cjs
python3 test-input.py
node tests/share.cjs
```

The updater integration test needs a previous signed ZIP in `dist` and access to GitHub. It downloads the newest compatible build, swaps a temporary copy, restores it and checks that a modified bundle fails verification. Never point the test at your installed app.

```sh
work=$(mktemp -d)
ditto -xk dist/Ambilight-Studio-v0.9.138-beta.2-macOS-arm64.zip "$work"
swiftc -target arm64-apple-macos14.0 Updates.swift tests/UpdateTests.swift -o "$work/check"
"$work/check" "$work"
```

## Windows hardware validation

Extract the Windows ZIP on an interactive Windows desktop with a working default audio output. Close Studio and pause other media. Double-click **Test Windows hardware.cmd** and accept the test prompt. It uses the packaged capture process in isolation, with no controller or network connection required. It shows a full-screen four-color border on each display and plays a quiet 600 Hz tone. Press Escape to cancel.

The test checks resolution, edge order and luminance for six frames per monitor in screen and combined modes. It checks for the tone in at least six loopback audio blocks in combined and audio-only modes. Only test results are printed. If an edge fails, check for overlays or display filters. For a missing tone, check the default playback endpoint. Repeat with a secondary display left of the primary, mixed scaling and the playback devices you intend to support.

Separately open Studio, switch displays in Capture, check live edges and the calibration chart on the selected monitor, disconnect it and verify that Studio waits. Reconnect and check recovery. Record Windows version, monitor arrangement, scaling, audio output and individual results. A successful cross-build does not establish hardware compatibility.

## Compare the Rust engine with the previous implementation

On the development Mac with the .NET 8 SDK installed, run `dotnet build -c Release`, `npm run dev` and `python3 tests/parity.py`. This optional test runs both engines in temporary profiles with synthetic edge strips and stereo samples. It compares the LED channels, preview thumbnails, band levels and audio meters after the final input has settled. Neither engine receives an output address. Live timing, physical output and native capture still need hardware validation.

## Vetro

Use Node 20 or later, `npm ci --ignore-scripts` and .NET SDK 8.0.100 exactly. Install the SDK on PATH or under `.sdk/vetro` at the project root. The first restore needs NuGet access for the TV reference assemblies. Run `npm run build:vetro`. No signing identity, TV, or separate catalog checkout is needed.

- All platforms render the root `panel.html` with `scripts/ui.cjs`. Edit shared components under `ui/`. Use line directives `// @if desktop`, `// @else`, `// @end` for differences. Flags live in `scripts/targets.cjs`. Use `// @ui` for common includes and `// @tv` for Samsung overrides. Samsung capture, MQTT and root-agent integration remain in the TV service and helper.
- Define settings in the root `controls.json`. New fields are inherited automatically. Put only TV attribute differences in `platforms/vetro/controls.json`. Exclusions and ordering live in `scripts/targets.cjs`. Implement support in each applicable engine before enabling new features.
- The TV build fingerprints the packaged files excluding the version fields and advances the numeric patch when content changes. Keep `platforms/vetro/version.json`, the service manifest and README together in source control. A higher manual version takes precedence. The build checks ES5, package size and helper behavior and writes the plugin and checksum.
- `dist/vetro-catalog/` contains only Ambilight files arranged for the Vetro catalog. To publish, merge that tree into a clean catalog branch, run `npm run build`, `npm run check` and `npm run test:runtime` there, and compare the packaged checksum before submitting. Keep other catalog entries intact. Never edit the generated export as source.
- Build logs are under `.cache/logs/`. The isolated TV stage is `.cache/vetro/`. No build uploads, installs, pushes or publishes.
