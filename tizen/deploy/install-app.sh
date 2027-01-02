#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WGT_PATH="$ROOT/../dist/tizen/AmbilightStudio.wgt"
TV_HOST="${AMBILIGHT_TV_HOST:-192.168.1.177}"
SSH_TARGET=""
EXEC_PORT="8099"
MODE=""
SIGN_PROFILE=""
CERT_MODE="tizen"
BUILD_FIRST=0
LAUNCH_AFTER=0

usage() {
  cat <<'EOF'
Usage: ./tizen/deploy/install-app.sh <mode> [options]

Install the Ambilight Studio TV app (AmbilightStudio.wgt) onto a Samsung Tizen TV
so it appears as its own tile in Smart Hub / Apps.

Modes (pick one):
  --apps2samsung          Sign and install using Apps2Samsung CLI (formerly Jellyfin2Samsung);
                          auto-downloads the macOS binary if needed
  --tizen-cli [PROFILE]   Sign AmbilightStudio.wgt with Tizen Studio CLI and install via SDB
  --ssh [user@host]       Push AmbilightStudio.wgt over SSH and install with pkgcmd
  --exec                  Push AmbilightStudio.wgt over the TV exec shell and install with pkgcmd

Options:
  --host IP               TV IP or hostname (default: 192.168.1.177)
  --samsung-cert          With --apps2samsung, sign with a Samsung account certificate instead of --tizen-cert
  --exec-port PORT        TV exec shell port (default: 8099)
  --wgt PATH              Path to AmbilightStudio.wgt (default: dist/tizen/AmbilightStudio.wgt)
  --build                 Run ./tizen/deploy/build.sh first
  --launch                Launch AmbiStudio.AmbilightTV on the TV after installation
  -h, --help              Show this help message
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --apps2samsung|--jellyfin2samsung)
      MODE="apps2samsung"
      shift
      ;;
    --tizen-cli)
      MODE="tizen-cli"
      if [ $# -ge 2 ] && [[ "${2:-}" != --* ]]; then
        SIGN_PROFILE="$2"
        shift 2
      else
        shift
      fi
      ;;
    --ssh)
      MODE="ssh"
      if [ $# -ge 2 ] && [[ "${2:-}" != --* ]]; then
        SSH_TARGET="$2"
        shift 2
      else
        shift
      fi
      ;;
    --exec)
      MODE="exec"
      shift
      ;;
    --host) TV_HOST="${2:-}"; shift 2 ;;
    --samsung-cert) CERT_MODE="samsung"; shift ;;
    --exec-port) EXEC_PORT="${2:-}"; shift 2 ;;
    --wgt) WGT_PATH="${2:-}"; shift 2 ;;
    --build) BUILD_FIRST=1; shift ;;
    --launch) LAUNCH_AFTER=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if [ -z "$MODE" ]; then
  usage >&2
  exit 2
fi

if [ "$BUILD_FIRST" -eq 1 ]; then
  "$ROOT/deploy/build.sh"
fi

if [ ! -f "$WGT_PATH" ]; then
  echo "Widget not found at $WGT_PATH. Run ./tizen/deploy/build.sh first or pass --build." >&2
  exit 1
fi

if [ "$MODE" = "apps2samsung" ]; then
  CLI_BIN="$(command -v apps2samsung-cli 2>/dev/null || true)"
  LOCAL_CLI="$ROOT/../dist/tizen/.tools/apps2samsung-cli"
  if [ -z "$CLI_BIN" ] && [ -x "$LOCAL_CLI" ]; then
    CLI_BIN="$LOCAL_CLI"
  fi
  if [ -z "$CLI_BIN" ]; then
    echo "==> Downloading latest Apps2Samsung CLI..."
    mkdir -p "$(dirname "$LOCAL_CLI")"
    python3 - "$(dirname "$LOCAL_CLI")" <<'PY'
import json, os, platform, shutil, stat, tarfile, urllib.request, zipfile, sys

dest_dir = sys.argv[1]
arch = "arm64" if platform.machine().lower() in ("arm64", "aarch64") else "x64"
api = "https://api.github.com/repos/Apps2Samsung/Apps2Samsung/releases/latest"
req = urllib.request.Request(api, headers={"User-Agent": "AmbilightStudio"})
with urllib.request.urlopen(req, timeout=20) as r:
    rel = json.loads(r.read().decode())

cli_asset = None
for a in rel.get("assets", []):
    name = a["name"].lower()
    if "cli" in name and ("macos" in name or "osx" in name) and arch in name and (name.endswith(".tar.gz") or name.endswith(".zip")):
        cli_asset = a
        break
if not cli_asset:
    raise SystemExit("No matching macOS Apps2Samsung CLI release found.")

archive_path = os.path.join(dest_dir, cli_asset["name"])
req = urllib.request.Request(cli_asset["browser_download_url"], headers={"User-Agent": "AmbilightStudio"})
with urllib.request.urlopen(req, timeout=60) as r, open(archive_path, "wb") as f:
    shutil.copyfileobj(r, f)

if archive_path.endswith(".tar.gz"):
    with tarfile.open(archive_path, "r:gz") as tf:
        tf.extractall(dest_dir)
else:
    with zipfile.ZipFile(archive_path, "r") as zf:
        zf.extractall(dest_dir)
os.remove(archive_path)

target = os.path.join(dest_dir, "apps2samsung-cli")
for root, _, files in os.walk(dest_dir):
    for fn in files:
        if fn == "apps2samsung-cli":
            p = os.path.join(root, fn)
            if p != target:
                shutil.move(p, target)
            os.chmod(target, os.stat(target).st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
            break
PY
    xattr -d com.apple.quarantine "$LOCAL_CLI" 2>/dev/null || true
    CLI_BIN="$LOCAL_CLI"
  fi

  echo "==> Checking TV $TV_HOST..."
  "$CLI_BIN" tv "$TV_HOST" || true

  args=(install "$WGT_PATH" --tv "$TV_HOST")
  if [ "$CERT_MODE" = "tizen" ]; then
    args+=(--tizen-cert)
  else
    args+=(--samsung-cert)
  fi
  if [ "$LAUNCH_AFTER" -eq 1 ]; then
    args+=(--launch)
  fi

  echo "==> Installing AmbilightStudio.wgt via Apps2Samsung CLI..."
  if ! "$CLI_BIN" "${args[@]}"; then
    if [ "$CERT_MODE" = "tizen" ]; then
      echo ""
      echo "Tizen SDK certificate was rejected or SDB is not ready."
      echo "If the TV rejected the Tizen cert, retry with a Samsung account certificate:"
      echo "  ./tizen/deploy/install-app.sh --apps2samsung --samsung-cert --host $TV_HOST --launch"
    fi
    exit 1
  fi
  exit 0
fi

if [ "$MODE" = "tizen-cli" ]; then
  if [ -z "$TV_HOST" ]; then
    echo "Pass --host <TV_IP> (or set AMBILIGHT_TV_HOST) when using --tizen-cli." >&2
    exit 2
  fi
  if ! command -v tizen >/dev/null 2>&1 || ! command -v sdb >/dev/null 2>&1; then
    echo "Tizen Studio CLI ('tizen' and 'sdb') not found in PATH." >&2
    echo "Use --apps2samsung instead, or install Tizen Studio." >&2
    exit 1
  fi
  work="$(mktemp -d)"
  trap 'rm -rf "$work"' EXIT
  unzip -q "$WGT_PATH" -d "$work/app"
  sign_args=()
  if [ -n "$SIGN_PROFILE" ]; then
    sign_args=(-s "$SIGN_PROFILE")
  fi
  tizen package -t wgt "${sign_args[@]}" -o "$work/out" -- "$work/app"
  signed_wgt="$(find "$work/out" -maxdepth 1 -name '*.wgt' | head -n 1)"
  if [ -z "$signed_wgt" ]; then
    echo "Failed to locate signed .wgt output from tizen package." >&2
    exit 1
  fi
  sdb connect "$TV_HOST"
  device="$(sdb devices | awk -v h="$TV_HOST" '$1 ~ h {print $1; exit}')"
  if [ -z "$device" ]; then
    echo "Could not find connected SDB device for $TV_HOST. Confirm Developer Mode is enabled on the TV." >&2
    exit 1
  fi
  tizen install -t "$device" -n "$(basename "$signed_wgt")" -- "$work/out"
  if [ "$LAUNCH_AFTER" -eq 1 ]; then
    tizen run -p AmbiStudio.AmbilightTV -t "$device"
  fi
  echo "Ambilight Studio TV app installed on $TV_HOST."
  exit 0
fi

if [ "$MODE" = "ssh" ]; then
  if [ -z "$SSH_TARGET" ]; then
    SSH_TARGET="root@${TV_HOST}"
  fi
  echo "==> Copying AmbilightStudio.wgt to ${SSH_TARGET}:/opt/ambilight-tv/..."
  ssh "$SSH_TARGET" "mkdir -p /opt/ambilight-tv"
  scp "$WGT_PATH" "${SSH_TARGET}:/opt/ambilight-tv/AmbilightStudio.wgt"
  echo "==> Installing AmbilightStudio.wgt via pkgcmd..."
  ssh "$SSH_TARGET" "set -e
    pkgcmd -i -t wgt -p /opt/ambilight-tv/AmbilightStudio.wgt -q
    pkgcmd -l | grep -i AmbiStudio || true
    if [ '$LAUNCH_AFTER' = '1' ] && command -v app_launcher >/dev/null 2>&1; then
      app_launcher -s AmbiStudio.AmbilightTV || true
    fi
  "
  echo "Ambilight Studio TV app installed via SSH."
  exit 0
fi

if [ "$MODE" = "exec" ]; then
  python3 - "$TV_HOST" "$EXEC_PORT" "$WGT_PATH" "$LAUNCH_AFTER" <<'PY'
import base64, json, sys, urllib.request

host, port, wgt_path, launch = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
exec_url = f"http://{host}:{port}/exec"

def run_remote(cmd: str) -> str:
    req = urllib.request.Request(
        exec_url,
        data=cmd.encode("utf-8"),
        headers={"Content-Type": "text/plain"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        body = resp.read().decode("utf-8", errors="replace")
    try:
        data = json.loads(body)
        out = data.get("output", "")
        err = data.get("stderr", "")
        return out + (("\n" + err) if err else "")
    except Exception:
        return body

raw = open(wgt_path, "rb").read()
b64 = base64.b64encode(raw).decode("ascii")
chunk_size = 24 * 1024
chunks = [b64[i:i + chunk_size] for i in range(0, len(b64), chunk_size)]

run_remote("mkdir -p /opt/ambilight-tv && rm -f /tmp/ambilight-app.wgt.b64")
for idx, chunk in enumerate(chunks, 1):
    op = ">" if idx == 1 else ">>"
    run_remote(f"printf '%s' '{chunk}' {op} /tmp/ambilight-app.wgt.b64")

install_cmd = """set -e
base64 -d /tmp/ambilight-app.wgt.b64 > /opt/ambilight-tv/AmbilightStudio.wgt
rm -f /tmp/ambilight-app.wgt.b64
pkgcmd -i -t wgt -p /opt/ambilight-tv/AmbilightStudio.wgt -q
pkgcmd -l | grep -i AmbiStudio || true
"""
if launch == "1":
    install_cmd += "command -v app_launcher >/dev/null 2>&1 && app_launcher -s AmbiStudio.AmbilightTV || true\n"
install_cmd += "echo APP_INSTALL_OK\n"
out = run_remote(install_cmd)
print(out.strip())
if "APP_INSTALL_OK" not in out:
    sys.exit("TV app installation via pkgcmd failed (if your firmware requires a signed .wgt, use --apps2samsung).")
PY
  exit 0
fi
