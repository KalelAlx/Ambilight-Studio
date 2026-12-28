#!/bin/bash
# Package and verify the signed build. Publishing is a separate step.
set -euo pipefail
cd "$(dirname "$0")"
app="Ambilight Studio.app"
node scripts/version.cjs release
version=$(node -p 'require("./manifest.json").version')
file="Ambilight-Studio-v$version-macOS-arm64.zip"
mkdir -p dist .cache
codesign --verify --deep --strict "$app"
cmp manifest.json "$app/Contents/Resources/manifest.json"
ditto -c -k --keepParent --norsrc "$app" "dist/$file"
(cd dist && shasum -a 256 "$file" > "$file.sha256" && shasum -a 256 -c "$file.sha256")
work=$(mktemp -d "$PWD/.cache/release.XXXXXXXX")
ditto -xk "dist/$file" "$work"
bundle="$work/$app"
res="$bundle/Contents/Resources"
codesign --verify --deep --strict "$bundle"
plutil -lint "$bundle/Contents/Info.plist"
test -s "$res/Studio.icns"
test "$(plutil -extract CFBundleIconFile raw "$bundle/Contents/Info.plist")" = Studio.icns
for binary in "$bundle/Contents/MacOS/Studio" "$res/runtime/node/bin/node" "$res/runtime/dotnet/dotnet" "$res"/runtime/dotnet/shared/*/*/*.dylib "$res"/runtime/dotnet/host/fxr/*/*.dylib; do
    test "$(lipo -archs "$binary")" = arm64
    if otool -L "$binary" | tail -n +2 | grep -qE '/opt/homebrew|/Users/'; then exit 1; fi
done
mkdir "$work/profile"
cd "$work/profile"
export HOME="$PWD" PATH=/usr/bin:/bin
unset DOTNET_ROOT NODE_PATH
"$res/runtime/dotnet/dotnet" "$res/Engine.dll" --check-output
"$res/runtime/node/bin/node" -e 'console.log(process.arch,process.version);require(process.argv[1]);require(process.argv[2])' "$res/node_modules/ws" "$res/node_modules/mqtt"
