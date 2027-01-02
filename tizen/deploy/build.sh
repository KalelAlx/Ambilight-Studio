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
version="$(cat "$stage/version.txt")"
grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' "$stage/version.txt"

tpk=AmbilightStudio.tpk
tpk_stage="$stage/.tpk"
mkdir -p "$tpk_stage/bin" "$tpk_stage/shared/res"
for file in "${files[@]}"; do cp "$stage/$file" "$tpk_stage/bin/"; done
cp "$root/app/icon.png" "$tpk_stage/shared/res/icon.png"
python3 - "$root/tpk/tizen-manifest.xml" "$tpk_stage/tizen-manifest.xml" "$version" <<'PY'
import re, sys, xml.etree.ElementTree as ET
src, dst, ver = sys.argv[1], sys.argv[2], sys.argv[3]
xml_text = open(src, "r", encoding="utf-8").read()
updated, count = re.subn(r'(<manifest\b[^>]*\s+version=")[^"]+(")', rf'\g<1>{ver}\g<2>', xml_text, count=1)
if count != 1 or '<?xml version="1.0"' not in updated:
    sys.exit("Could not stamp TPK version into tizen/tpk/tizen-manifest.xml")
manifest = ET.fromstring(updated)
if manifest.attrib.get("api-version") != "4.0":
    sys.exit("TPK api-version must remain 4.0")
open(dst, "w", encoding="utf-8").write(updated)
PY
(
    cd "$tpk_stage"
    zip -q -X -r "$stage/$tpk" tizen-manifest.xml bin shared
)
python3 - "$stage/$tpk" "$version" <<'PY'
import sys, xml.etree.ElementTree as ET, zipfile
path, version = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(path) as package:
    names = set(package.namelist())
    required = {"tizen-manifest.xml", "bin/AmbilightTV.dll", "bin/AmbilightTV.runtimeconfig.json",
                "bin/AmbilightTV.deps.json", "shared/res/icon.png"}
    missing = required - names
    if missing:
        sys.exit("TPK is missing required files: " + ", ".join(sorted(missing)))
    root = ET.fromstring(package.read("tizen-manifest.xml"))
    if root.attrib.get("version") != version:
        sys.exit("TPK manifest version does not match the built daemon")
    if root.attrib.get("api-version") != "4.0":
        sys.exit("TPK API version was changed during package stamping")
PY
rm -rf "$tpk_stage"

wgt=AmbilightStudio.wgt
wgt_stage="$stage/.wgt"
mkdir -p "$wgt_stage"
cp "$root/app/index.html" "$root/app/icon.png" "$wgt_stage/"
python3 - "$root/app/config.xml" "$wgt_stage/config.xml" "$version" <<'PY'
import re, sys, xml.etree.ElementTree as ET
src, dst, ver = sys.argv[1], sys.argv[2], sys.argv[3]
xml_text = open(src, "r", encoding="utf-8").read()
updated, count = re.subn(r'(<widget\b[^>]*\bversion=")[^"]+(")', rf'\g<1>{ver}\g<2>', xml_text, count=1)
if count != 1 or '<?xml version="1.0"' not in updated:
    sys.exit("Could not stamp widget version into tizen/app/config.xml")
ET.fromstring(updated)
open(dst, "w", encoding="utf-8").write(updated)
PY
(
    cd "$wgt_stage"
    zip -q -X -r "$stage/$wgt" config.xml index.html icon.png
)
rm -rf "$wgt_stage"

archive=ambilight-tv-tizen-dotnet.tar.gz
tar -czf "$stage/$archive" -C "$stage" "${files[@]}" "$wgt" "$tpk" -C "$root/deploy" install-tv.sh uninstall-tv.sh ambilight-tv.service
(
    cd "$stage"
    for file in AmbilightTV.dll "$wgt" "$tpk" "$archive"; do shasum -a 256 "$file" > "$file.sha256"; done
    shasum -a 256 -c ./*.sha256
    tar -xOzf "$archive" AmbilightTV.dll | cmp - AmbilightTV.dll
    tar -xOzf "$archive" "$wgt" | cmp - "$wgt"
    tar -xOzf "$archive" "$tpk" | cmp - "$tpk"
)
mv "$stage"/* "$out/"
echo "Tizen $version ready in dist/tizen/ (daemon + $wgt + $tpk)"
