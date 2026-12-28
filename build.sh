#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
export DOTNET_CLI_HOME="$PWD/.sdk" DOTNET_CLI_TELEMETRY_OPTOUT=1
if [[ "${1:-}" == --dev ]]; then
    # Local checks only. Leave the signed release and version inputs intact.
    node scripts/ui.cjs .cache/dev
    dotnet build -c Release -p:UseSharedCompilation=false -v:q
    dotnet bin/Release/net8.0/Engine.dll --check-output
    exit 0
fi
pin="$HOME/Library/Application Support/Ambilight Studio/signing.sha1"
if [[ ! -r "$pin" ]]; then
    echo "Missing signing identity pin. Restore it on an existing Mac or run ./setup-signing.sh once on a new Mac." >&2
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
./runtimes.sh
cp package.json package-lock.json "$res/"
npm ci --prefix "$res" --ignore-scripts --omit=dev --no-audit --no-fund
dotnet build -c Release -p:UseSharedCompilation=false -v:q
dotnet bin/Release/net8.0/Engine.dll --check-output
swiftc -target arm64-apple-macos14.0 -O -module-cache-path .cache main.swift Capture.swift HDR.swift Updates.swift -o "$app/Contents/MacOS/Studio"
cp Info.plist "$app/Contents/"
cp .cache/source.sha256 "$res/"
cp *.js controls.json manifest.json bin/Release/net8.0/Engine.{dll,runtimeconfig.json,deps.json} "$res/"
node scripts/ui.cjs "$res"
cp assets/Studio.icns assets/favicon.png LICENSE "$res/"
ditto .cache/runtime "$res/runtime"
for binary in "$app/Contents/MacOS/Studio" "$res/runtime/node/bin/node" "$res/runtime/dotnet/dotnet"; do
    [[ "$(lipo -archs "$binary")" == arm64 ]]
done
"$res/runtime/node/bin/node" -e 'if(process.arch!=="arm64")process.exit(1)'
"$res/runtime/dotnet/dotnet" "$res/Engine.dll" --check-output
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
