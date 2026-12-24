# Building Ambilight Studio

[Back to Ambilight Studio](../README.md)

## Build the Apple Silicon app

Install Xcode Command Line Tools, Node.js with npm, the .NET 8 SDK, Python 3 and OpenSSL 3. On a new development Mac, run `./setup-signing.sh` once to create the local signing identity. Then run `./build.sh`. The build downloads and verifies pinned Node.js and .NET ARM64 runtimes. Run `./release.sh` to package the app, generate a SHA-256 checksum and test the extracted ZIP.

The script compiles and tests the engine, signs the staged app using the existing local identity, and verifies it against the previous signed release before swapping bundles. Run it with access to the login Keychain. If signing fails, the current app stays in place.

## Keeping macOS capture permission across updates

Choose **Check for Updates…** in the Studio menu bar. Checks run only when requested and include GitHub prereleases. Choose **Install and Restart** to download the ARM64 ZIP. Studio checks GitHub’s SHA-256 digest, the signed version, and the existing macOS signing identity before exchanging the app bundles in place. The app must be in a writable folder. Settings remain in Application Support. Chrome shares need to be selected again after restarting.

The same signing identity helps macOS recognize Studio across updates. macOS can still request permission again. A locally built copy signed with a different certificate will reject published builds. For source builds, update using `./build.sh`. Keep the bundle ID, login Keychain identity named `Ambilight Studio Local Code Signing`, and the public fingerprint in `~/Library/Application Support/Ambilight Studio/signing.sha1`. Never re-sign the app ad hoc. On a new Mac only, run `./setup-signing.sh` once before building. It creates a non-exportable signing key in your login Keychain. This local signature is for this Mac and is not a Developer ID distribution signature.

If the fingerprint file alone is lost, recover the certificate fingerprint with `security find-certificate -c "Ambilight Studio Local Code Signing" -Z` and compare its SHA-1 value with the certificate shown by `codesign -d -r- "Ambilight Studio.app"` before restoring the file. A lost private key requires a new identity and a fresh permission grant.

## Test the build

Run these commands from the project root after building. The capture tests use synthetic input and do not need a WLED controller.

```sh
npm ci --ignore-scripts
node --test tests/depth.cjs tests/power.cjs tests/wled-link.cjs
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
