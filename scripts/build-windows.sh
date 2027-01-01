#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ "${1:-}" != --reuse-mac ]]; then
    node scripts/version.cjs build
fi
version=$(node -p 'require("./manifest.json").version')
cache="$PWD/.cache/windows"
mkdir -p "$cache" dist
stage=$(mktemp -d "$cache/build.XXXXXXXX")
# Remove only this run's private packaging directory on success or failure.
trap 'cd / && /bin/rm -rf -- "${stage:?}"' EXIT
app="$stage/Ambilight Studio"
mkdir -p "$app"
iconutil -c iconset assets/Studio.icns -o "$cache/icons.iconset"
python3 windows/package.py icon
scripts/engine.sh windows "$app/studio-engine.exe"
cp native/NOTICES.txt ui/chrome.js ui/processor.js controls.json manifest.json assets/favicon.png LICENSE windows/smoke.ps1 "$app/"
cp windows/hardware.cmd "$app/Test Windows hardware.cmd"
python3 windows/package.py "$app"
file "$app/Ambilight Studio.exe" | grep 'PE32+.*x86-64'
file "$app/studio-engine.exe" | grep 'PE32+.*x86-64'
target="$PWD/dist/Ambilight-Studio-$version-win-x64.zip"
(cd "$stage" && COPYFILE_DISABLE=1 zip -qr studio.zip 'Ambilight Studio' -x '*/.DS_Store' '*/.bin/*')
unzip -tq "$stage/studio.zip"
mv "$stage/studio.zip" "$target"
(cd dist && shasum -a 256 "${target##*/}" > "${target##*/}.sha256" && shasum -a 256 -c "${target##*/}.sha256")
