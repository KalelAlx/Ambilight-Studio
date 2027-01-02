#!/bin/sh
# Uninstall standalone Ambilight TV from a Samsung Tizen TV.
set -eu

root=/opt/ambilight-tv
if [ ! -f "$root/AmbilightTV.dll" ] && [ ! -f "$root/AmbilightStudio.wgt" ]; then
    echo "Standalone Ambilight TV is not installed."
    exit 0
fi
systemctl stop ambilight-tv.service 2>/dev/null || true
systemctl disable ambilight-tv.service 2>/dev/null || true
systemctl reset-failed ambilight-tv.service 2>/dev/null || true
rm -f /etc/systemd/system/ambilight-tv.service
systemctl daemon-reload 2>/dev/null || true
if command -v pkgcmd >/dev/null 2>&1; then
    pkgcmd -u -t wgt -n AmbiStudio -q 2>/dev/null || true
fi
rm -f "$root/AmbilightTV.dll" "$root/AmbilightTV.dll.bak" "$root/AmbilightTV.runtimeconfig.json" "$root/AmbilightTV.deps.json" "$root/AmbilightStudio.wgt"
echo "Standalone binaries and TV app removed. Settings retained in $root/data."
