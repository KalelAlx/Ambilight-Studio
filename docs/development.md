# Building Ambilight Studio

[Back to Ambilight Studio](../README.md)

## Build the Apple Silicon app

Install Xcode Command Line Tools, Node.js with npm, the .NET 8 SDK, Python 3 and OpenSSL 3. On a new development Mac, run `./setup-signing.sh` once to create the local signing identity. Then run `./build.sh`. The build downloads and verifies pinned Node.js and .NET ARM64 runtimes. Run `./release.sh` to package the app, generate a SHA-256 checksum and test the extracted ZIP.

The script compiles and tests the engine, signs the staged app using the existing local identity, and verifies it against the previous signed release before swapping bundles. Run it with access to the login Keychain. If signing fails, the current app stays in place.

## Build the Windows x64 package

Run `./build-windows.sh` on the development Mac configured above. It runs the shared build and version checks, then cross-compiles the Windows Forms tray host, capture helper and engine. The first run requires NuGet access. The script verifies the Windows Node.js runtime checksum and outputs a self-contained ZIP under `dist/`.

Extract the ZIP on Windows. Run `./smoke.ps1` in PowerShell from the extracted folder to check the engine and local web panel with a temporary profile. Separately test the tray menu, native screen capture, system audio, combined mode and Chrome sharing with a controller. Windows packaging currently produces an unsigned build.

## Versioning

Studio uses `YYYY.M.0-beta.N`. For example, `2026.12.0-beta.4` is the fourth beta in the sequence carried over from Beta 3. The macOS short version is `2026.12.0` and its build number is `2026.12.4`.

Run `./build.sh` from the workspace. It uses the local year and month, starts a new beta sequence at 1 when the month changes, and advances the beta for changed app inputs compared with the last workspace build. Rebuilding identical inputs in the same month keeps the same version. The packaging script checks the signed source fingerprint and rejects an existing local tag. The build leaves the installed Applications copy alone.

## Keeping macOS capture permission across updates

Choose **Check for Updates…** in the Studio menu bar. Checks run only when requested and include GitHub prereleases. Choose **Install and Restart** to download the ARM64 ZIP. Studio checks GitHub’s SHA-256 digest, the signed version, and the existing macOS signing identity before exchanging the app bundles in place. The app must be in a writable folder. Settings remain in Application Support. Chrome shares need to be selected again after restarting.

The same signing identity helps macOS recognize Studio across updates. macOS can still request permission again. A locally built copy signed with a different certificate will reject published builds. For source builds, update using `./build.sh`. Keep the bundle ID, login Keychain identity named `Ambilight Studio Local Code Signing`, and the public fingerprint in `~/Library/Application Support/Ambilight Studio/signing.sha1`. Never re-sign the app ad hoc. On a new Mac only, run `./setup-signing.sh` once before building. It creates a non-exportable signing key in your login Keychain. This local signature is for this Mac and is not a Developer ID distribution signature.

If the fingerprint file alone is lost, recover the certificate fingerprint with `security find-certificate -c "Ambilight Studio Local Code Signing" -Z` and compare its SHA-1 value with the certificate shown by `codesign -d -r- "Ambilight Studio.app"` before restoring the file. A lost private key requires a new identity and a fresh permission grant.

## Automated builds

Every push to `main` runs hosted JavaScript tests and, on a configured macOS ARM64 self-hosted runner, packages both Mac and Windows artifacts. Pull requests run the hosted tests. Builds are uploaded as GitHub Actions artifacts and are not published automatically.

Register an Apple Silicon Mac as a GitHub Actions runner in this repository with the labels `studio-macos`, `macOS`, and `ARM64`. Configure Xcode Command Line Tools, Node.js/npm, the .NET 8 SDK, Python 3 and OpenSSL 3. Restore the local signing identity and `~/Library/Application Support/Ambilight Studio/signing.sha1` before running workflow builds.

Pushing a `v*` tag or running the release workflow publishes the matching macOS and Windows packages as a GitHub prerelease. A tag workflow verifies that the manifest version matches the tag before uploading.

## Test the build

Run these commands from the project root after building. The capture tests use synthetic input and do not need a WLED controller.

```sh
npm ci --ignore-scripts
node --test tests/version.cjs tests/depth.cjs tests/power.cjs tests/wled-link.cjs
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
