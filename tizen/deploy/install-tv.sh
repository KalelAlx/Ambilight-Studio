#!/bin/sh
# Install standalone Ambilight TV (.NET Core 3.1 daemon + built-in web app + TV launcher widget) on a rooted Samsung Tizen TV.
set -eu

PORT="${AMBILIGHT_PORT:-8199}"
SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
DLL_SRC="${1:-$SCRIPT_DIR/AmbilightTV.dll}"
WGT_SRC="$SCRIPT_DIR/AmbilightStudio.wgt"

if [ ! -f "$DLL_SRC" ]; then
    echo "Error: AmbilightTV.dll not found at $DLL_SRC" >&2
    exit 1
fi

if [ "$(id -u)" -ne 0 ]; then
    echo "Error: must run as root (uid 0)." >&2
    exit 1
fi

INSTALL_DIR="${AMBILIGHT_INSTALL_DIR:-/opt/ambilight-tv}"
DATA_DIR="$INSTALL_DIR/data"
mkdir -p "$INSTALL_DIR" "$DATA_DIR/runtime"

stage="$INSTALL_DIR/.update-stage"
mkdir "$stage"
trap 'rm -f "$stage"/AmbilightTV.*; rmdir "$stage"' EXIT
cp "$DLL_SRC" "$stage/AmbilightTV.dll"
cp "$SCRIPT_DIR/AmbilightTV.runtimeconfig.json" "$SCRIPT_DIR/AmbilightTV.deps.json" "$stage/"
/usr/bin/dotnet "$stage/AmbilightTV.dll" --check-output
if [ -f "$INSTALL_DIR/AmbilightTV.dll" ]; then cp "$INSTALL_DIR/AmbilightTV.dll" "$INSTALL_DIR/AmbilightTV.dll.bak"; fi
systemctl stop ambilight-tv.service 2>/dev/null || true
systemctl reset-failed ambilight-tv.service 2>/dev/null || true
sleep 0.5

mv "$stage/AmbilightTV.dll" "$INSTALL_DIR/AmbilightTV.dll"
for f in AmbilightTV.runtimeconfig.json AmbilightTV.deps.json; do
    [ -f "$SCRIPT_DIR/$f" ] && cp "$SCRIPT_DIR/$f" "$INSTALL_DIR/$f"
done

UNIT_FILE="/etc/systemd/system/ambilight-tv.service"
PERSISTENT="no"
if [ -d /etc/systemd/system ] && [ -w /etc/systemd/system ]; then
    cat > "$UNIT_FILE" <<EOF
[Unit]
Description=Ambilight TV Standalone Daemon & Web App
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/bin/dotnet $INSTALL_DIR/AmbilightTV.dll serve --bind 0.0.0.0 --port $PORT --data-dir $DATA_DIR
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
    if systemctl daemon-reload 2>/dev/null && systemctl enable --now ambilight-tv.service 2>/dev/null; then
        PERSISTENT="systemd"
    fi
fi

if [ "$PERSISTENT" = "no" ]; then
    systemd-run --unit=ambilight-tv.service \
        --property=Restart=on-failure \
        --property=RestartSec=3 \
        /usr/bin/dotnet "$INSTALL_DIR/AmbilightTV.dll" serve --bind 0.0.0.0 --port "$PORT" --data-dir "$DATA_DIR"
fi

TV_APP_STATUS="not bundled"
if [ -f "$WGT_SRC" ]; then
    cp "$WGT_SRC" "$INSTALL_DIR/AmbilightStudio.wgt"
    if command -v pkgcmd >/dev/null 2>&1; then
        if pkgcmd -i -t wgt -p "$INSTALL_DIR/AmbilightStudio.wgt" -q 2>/dev/null; then
            TV_APP_STATUS="installed on TV Apps (AmbiStudio.AmbilightTV)"
        else
            TV_APP_STATUS="saved to $INSTALL_DIR/AmbilightStudio.wgt (unsigned .wgt rejected by pkgcmd; sign and install with ./tizen/deploy/install-app.sh --tizen-cli or Jellyfin2Samsung)"
        fi
    else
        TV_APP_STATUS="saved to $INSTALL_DIR/AmbilightStudio.wgt (pkgcmd not found)"
    fi
fi

TV_IP="$(ip route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}' || echo '<TV-IP>')"
echo "Ambilight TV installed at: $INSTALL_DIR/AmbilightTV.dll"
echo "Persistence mode:          $PERSISTENT"
echo "TV App (Smart Hub):        $TV_APP_STATUS"
echo "Web App URL:               http://${TV_IP}:${PORT}/"
