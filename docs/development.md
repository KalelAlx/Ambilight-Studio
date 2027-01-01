# Building Ambilight Studio

[Back to Ambilight Studio](../README.md)

## Quick commands

Run `npm ci --ignore-scripts` in a clean checkout (Node.js is used for dev/test tooling only and is never shipped).

| Command | Result |
| --- | --- |
| `./studio` | Check version alignment across `manifest.json` and `package*.json`. |
| `./build.sh --dev` (`npm run dev`) | Assemble UI into `.cache/dev` and build/test the Rust engine. No signing or version bump. |
| `./studio check` (`npm run check`) | Static syntax, unit tests, dev build, synthetic input, MQTT/host integration, and macOS HDR tests. |
| `./studio preview` (`npm run test:preview`) | Run Playwright visual snapshots, route checks, and controller-switch checks. |
| `./build.sh macos` | Build, sign, verify, and package macOS ARM64 ZIP in `dist/`. |
| `./build.sh windows` | Cross-compile and package Windows x64 ZIP in `dist/`. |
| `./build.sh all` (`npm run build:all`) | Run all checks, preview tests, and build/verify both packages in `dist/`. |
| `./studio clean [--apply]` | Inspect or remove disposable packaging stages older than 30 minutes. |

Logs for each step are written to `.cache/logs/`. Only inspect logs for failed steps.

## macOS Apple Silicon build

Requires Xcode Command Line Tools, Node.js, stable Rust/Cargo, Python 3, and OpenSSL 3. On a new build Mac, run `scripts/setup-signing.sh` once to create the local signing identity (`Ambilight Studio Local Code Signing`) and pin its SHA-1 in `~/Library/Application Support/Ambilight Studio/signing.sha1`. Never re-sign ad hoc, or macOS capture permissions will reset across updates.

Run `./build.sh macos` to compile `macos/*.swift` and the Rust binaries, sign and verify the bundle against the previous release, swap `Ambilight Studio.app` atomically, and run `scripts/release.sh` to create and verify the ZIP + SHA-256 in `dist/`.

## Windows x64 build

Install `rustup target add x86_64-pc-windows-gnullvm` and put LLVM-MinGW (`x86_64-w64-mingw32-clang`, `x86_64-w64-mingw32-windres`) on `PATH` (or under `.sdk/mingw/bin`). Run `./build.sh windows` to generate `Studio.ico`, cross-compile `Ambilight Studio.exe` and `studio-engine.exe`, and write the verified ZIP + SHA-256 to `dist/`.

On Windows, extract the ZIP and run `./smoke.ps1` in PowerShell for an isolated smoke check, or double-click **Test Windows hardware.cmd** for interactive display/audio hardware validation.

## Versioning

Studio uses `YYYY.M.0-beta.N` (macOS short version `YYYY.M.0`, build `YYYY.M.N`). Running `./build.sh` updates `manifest.json`, `package.json`, `package-lock.json`, `macos/Info.plist`, and `RELEASE.md` automatically when tracked inputs change.

## Updater integration test

With a previous signed ZIP in `dist/`:

```sh
work=$(mktemp -d)
ditto -xk dist/Ambilight-Studio-v0.9.138-beta.2-macOS-arm64.zip "$work"
swiftc -target arm64-apple-macos14.0 macos/Updates.swift tests/UpdateTests.swift -o "$work/check"
"$work/check" "$work"
```
