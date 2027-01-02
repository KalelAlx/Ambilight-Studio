#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
case "${1:-}" in
    tizen|tv) exec tizen/deploy/build.sh ;;
    desktop) exec node scripts/tasks.cjs build:desktop ;;
    windows) exec scripts/build-windows.sh ;;
    ""|all) exec node scripts/tasks.cjs build:all ;;
    macos) "$0" --app && exec scripts/release.sh ;;
    --app|--dev) ;;
    *) echo "Usage: ./build.sh [macos|windows|desktop|tizen|all|--dev]" >&2; exit 2 ;;
esac
if [[ "${1:-}" == --dev ]]; then
    # Local checks only. Leave the signed release and version inputs intact.
    node scripts/ui.cjs .cache/dev
    cp ui/chrome.js ui/processor.js controls.json manifest.json assets/favicon.png .cache/dev/
    scripts/engine.sh host .cache/dev/studio-engine
    exit 0
fi
pin="$HOME/Library/Application Support/Ambilight Studio/signing.sha1"
if [[ ! -r "$pin" ]]; then
    echo "Missing signing identity pin. Restore it on an existing Mac or run scripts/setup-signing.sh once on a new Mac." >&2
    exit 1
fi
identity=$(cat "$pin")
[[ "$identity" =~ ^[A-Fa-f0-9]{40}$ ]] || { echo 'Invalid signing fingerprint' >&2; exit 1; }
requirement="identifier \"com.kalelalx.ambilightstudio\" and certificate leaf = H\"$identity\""
target="Ambilight Studio.app"
mkdir -p .cache
node scripts/version.cjs build
stage=$(mktemp -d "$PWD/.cache/build.XXXXXXXX")
app="$stage/$target"
res="$app/Contents/Resources"
mkdir -p "$app/Contents/MacOS" "$res"
scripts/engine.sh host "$res/studio-engine"
swiftc -target arm64-apple-macos14.0 -O -module-cache-path .cache/swift/desktop-release macos/main.swift macos/SimplePill.swift macos/Capture.swift macos/HDR.swift macos/Updates.swift -o "$app/Contents/MacOS/Studio"
cp macos/Info.plist "$app/Contents/"
cp .cache/source.sha256 "$res/"
cp ui/chrome.js ui/processor.js controls.json manifest.json "$res/"
node scripts/ui.cjs "$res"
cp native/NOTICES.txt assets/Studio.icns assets/favicon.png LICENSE "$res/"
for binary in "$app/Contents/MacOS/Studio" "$res/studio-host" "$res/studio-engine"; do
    [[ "$(lipo -archs "$binary")" == arm64 ]]
done
"$res/studio-engine" --check-output
# Never fall back to ad hoc signing. A changed requirement loses privacy grants.
codesign --force --sign "$identity" --timestamp=none "$app"
codesign --verify --deep --strict -R="$requirement" "$app"
if [[ -d "$target" ]]; then
    old=$(codesign -d -r- "$target" 2>&1 | sed -n 's/^designated => //p')
    if [[ -n "$old" ]]; then
        codesign --verify --strict -R="$old" "$app"
    fi
fi
# Swap on the same volume only after signing and verification succeed.
python3 - "$app" "$target" <<'PY'
import ctypes, os, shutil, sys
new, current = sys.argv[1:]
if os.path.isdir(current):
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.renamex_np(os.fsencode(new), os.fsencode(current), 2): # RENAME_SWAP
        raise OSError(ctypes.get_errno(), 'Could not exchange application bundles')
    shutil.rmtree(new)
else:
    os.rename(new, current)
os.rmdir(os.path.dirname(new))
PY
codesign -d -r- "$target"
