#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
./build.sh
export DOTNET_CLI_HOME="$PWD/.sdk" DOTNET_CLI_TELEMETRY_OPTOUT=1
version=$(node -p 'require("./manifest.json").version')
cache="$PWD/.cache/windows"
mkdir -p "$cache" dist
stage=$(mktemp -d "$cache/build.XXXXXXXX")
app="$stage/Ambilight Studio"
if [[ ! -f "$cache/node.exe" ]]; then
  curl -fsSL --retry 3 https://nodejs.org/dist/v24.24.0/win-x64/node.exe -o "$cache/node.exe.part"
  mv "$cache/node.exe.part" "$cache/node.exe"
fi
echo "48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e  $cache/node.exe" | shasum -a 256 -c -
iconutil -c iconset assets/Studio.icns -o "$cache/icons.iconset"
python3 windows/package.py icon
dotnet publish windows/Studio.csproj -c Release -p:Version="$version" -p:UseSharedCompilation=false -p:DebugType=None -o "$app"
cp "$cache/node.exe" *.js controls.json manifest.json assets/favicon.png LICENSE windows/smoke.ps1 "$app/"
cp windows/hardware.cmd "$app/Test Windows hardware.cmd"
cp .cache/runtime/node/LICENSE "$app/LICENSE-node.txt"
cp .sdk/.nuget/packages/microsoft.netcore.app.runtime.win-x64/8.0.34/LICENSE.TXT "$app/LICENSE-dotnet.txt"
cp .sdk/.nuget/packages/microsoft.netcore.app.runtime.win-x64/8.0.34/THIRD-PARTY-NOTICES.TXT "$app/"
cp .sdk/.nuget/packages/microsoft.windowsdesktop.app.runtime.win-x64/8.0.34/LICENSE "$app/LICENSE-desktop.txt"
sed '2,3c\
\
Copyright (c) Mark Heath 2023
' LICENSE > "$app/LICENSE-NAudio.txt"
cp -R "Ambilight Studio.app/Contents/Resources/node_modules" "$app/"
cp "Ambilight Studio.app/Contents/Resources/panel.html" "Ambilight Studio.app/Contents/Resources/desk.js" "$app/"
python3 windows/package.py "$app"
file "$app/Ambilight Studio.exe" | grep 'PE32+.*x86-64'
node --check "$app/index.js"
target="$PWD/dist/Ambilight-Studio-$version-win-x64.zip"
(cd "$stage" && COPYFILE_DISABLE=1 zip -qr studio.zip 'Ambilight Studio' -x '*/.DS_Store' '*/.bin/*')
unzip -tq "$stage/studio.zip"
mv "$stage/studio.zip" "$target"
(cd dist && shasum -a 256 "${target##*/}" > "${target##*/}.sha256" && shasum -a 256 -c "${target##*/}.sha256")
