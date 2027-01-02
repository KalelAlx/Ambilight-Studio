#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
out="$root/../dist/tizen"
export NUGET_PACKAGES="$root/../.sdk/nuget"
export DOTNET_CLI_TELEMETRY_OPTOUT=1
export COPYFILE_DISABLE=1
dotnet="${DOTNET:-dotnet}"
if [[ ! -d "$NUGET_PACKAGES/microsoft.netcore.app.ref/3.1.0" || ! -d "$NUGET_PACKAGES/microsoft.aspnetcore.app.ref/3.1.10" ]]; then
    echo "Run ./tizen/deploy/setup.sh once from the repository root to cache the .NET reference packs." >&2
    exit 1
fi
for script in deploy/*.sh; do bash -n "$script"; done
node -e 'JSON.parse(require("fs").readFileSync("assets/controls.json"))'
mkdir -p "$out"
stage=$(mktemp -d "$out/.build.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
"$dotnet" build dotnet/AmbilightTV.csproj -c Release --source "$NUGET_PACKAGES" -p:UseSharedCompilation=false
files=(AmbilightTV.dll AmbilightTV.runtimeconfig.json AmbilightTV.deps.json)
for file in "${files[@]}"; do cp "dotnet/bin/Release/netcoreapp3.1/$file" "$stage/"; done
export DOTNET_ROLL_FORWARD=Major
"$dotnet" "$stage/AmbilightTV.dll" --check-output
"$dotnet" "$stage/AmbilightTV.dll" --version > "$stage/version.txt"
grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' "$stage/version.txt"
archive=ambilight-tv-tizen-dotnet.tar.gz
tar -czf "$stage/$archive" -C "$stage" "${files[@]}" -C "$root/deploy" install-tv.sh uninstall-tv.sh ambilight-tv.service
(
    cd "$stage"
    for file in AmbilightTV.dll "$archive"; do shasum -a 256 "$file" > "$file.sha256"; done
    shasum -a 256 -c ./*.sha256
    tar -xOzf "$archive" AmbilightTV.dll | cmp - AmbilightTV.dll
)
mv "$stage"/* "$out/"
echo "Tizen $(cat "$out/version.txt") ready in dist/tizen/"
