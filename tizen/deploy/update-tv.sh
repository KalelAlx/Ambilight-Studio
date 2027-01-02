#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"

MODE=""
TV_HOST="${AMBILIGHT_TV_HOST:-192.168.1.177}"
TV_PORT="8199"
EXEC_PORT="8099"
EXEC_URL=""
SSH_TARGET=""
GH_TOKEN=""
DLL_PATH="$ROOT/../dist/tizen/AmbilightTV.dll"
BUILD_FIRST=0
CHECK_ONLY=0

usage() {
  cat <<'EOF'
Usage: ./deploy/update-tv.sh <mode> [options]

Streamlined updater for Ambilight TV on Samsung Tizen.

Modes (pick one):
  --local                 Push local dist/tizen/AmbilightTV.dll directly to the TV's
                          built-in port 8199 updater (no SSH required)
  --github                Trigger the TV's built-in GitHub Releases updater
  --exec [url]            Push local dist/tizen/AmbilightTV.dll via TV exec shell
                          (default: http://<host>:8099/exec)
  --ssh [user@host]       Push local dist/tizen/AmbilightTV.dll via SSH/SCP
                          (default: root@<host>)

Options:
  --host IP               TV IP or hostname (default: 192.168.1.177)
  --port PORT             TV Ambilight web UI port (default: 8199)
  --exec-port PORT        TV exec shell port (default: 8099)
  --dll PATH              Path to AmbilightTV.dll (default: dist/tizen/AmbilightTV.dll)
  --token PAT             Optional GitHub token (for private repos with --github)
  --check-only            With --github, only check for updates without installing
  --build                 Run ./deploy/build.sh before local --exec or --ssh push
  -h, --help              Show this help message
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --local)
      MODE="local"
      shift
      ;;
    --github)
      MODE="github"
      shift
      ;;
    --exec)
      MODE="exec"
      if [ $# -ge 2 ] && [[ "${2:-}" != --* ]]; then
        EXEC_URL="$2"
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
    --host) TV_HOST="${2:-}"; shift 2 ;;
    --port) TV_PORT="${2:-}"; shift 2 ;;
    --exec-port) EXEC_PORT="${2:-}"; shift 2 ;;
    --dll) DLL_PATH="${2:-}"; shift 2 ;;
    --token) GH_TOKEN="${2:-}"; shift 2 ;;
    --check-only) CHECK_ONLY=1; shift ;;
    --build) BUILD_FIRST=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if [ -z "$MODE" ]; then
  usage >&2
  exit 2
fi

HEALTH_URL="http://${TV_HOST}:${TV_PORT}/health"
BASE_URL="http://${TV_HOST}:${TV_PORT}"

wait_for_health() {
  local expect_ver="${1:-}"
  echo "==> Waiting for TV Ambilight service at ${HEALTH_URL}..."
  local i resp ver
  for i in $(seq 1 30); do
    if resp="$(curl -fsS --max-time 2 "$HEALTH_URL" 2>/dev/null)"; then
      ver="$(python3 -c 'import json,sys; d=json.loads(sys.stdin.read()); print(d.get("version",""))' <<<"$resp" 2>/dev/null || true)"
      if [ -z "$expect_ver" ] || [ "$ver" = "$expect_ver" ]; then
        echo "==> TV is online: ${resp}"
        return 0
      fi
    fi
    sleep 1
  done
  echo "Timed out waiting for ${HEALTH_URL}${expect_ver:+ (expected version $expect_ver)}" >&2
  return 1
}

if [ "$MODE" = "github" ]; then
  if [ -n "$GH_TOKEN" ]; then
    PAYLOAD="$(printf '%s' "$GH_TOKEN" | python3 -c 'import json,sys; print(json.dumps({"token":sys.stdin.read()}))')"
    curl -fsS --connect-timeout 5 --max-time 45 -X POST -H 'Content-Type: application/json' -d "$PAYLOAD" "${BASE_URL}/update/config" >/dev/null
  fi

  echo "==> Checking GitHub Releases from TV..."
  CHECK_JSON="$(curl -fsS --connect-timeout 5 --max-time 45 -X POST "${BASE_URL}/update/check")"
  python3 - "$CHECK_JSON" <<'PY'
import json, sys
d = json.loads(sys.argv[1])
print(f"    Current: {d.get('currentVersion', '?')}")
print(f"    Latest:  {d.get('latestVersion', '?')} (updateAvailable={d.get('updateAvailable')})")
if d.get("error"):
    print(f"    Error:   {d['error']}")
    sys.exit(1)
PY

  if [ "$CHECK_ONLY" -eq 1 ]; then
    exit 0
  fi

  UPDATE_AVAIL="$(python3 -c 'import json,sys; d=json.loads(sys.argv[1]); print("1" if d.get("updateAvailable") else "0")' "$CHECK_JSON")"
  TARGET_VER="$(python3 -c 'import json,sys; d=json.loads(sys.argv[1]); print(d.get("latestVersion",""))' "$CHECK_JSON")"
  if [ "$UPDATE_AVAIL" != "1" ]; then
    echo "==> TV is already up to date."
    exit 0
  fi

  echo "==> Triggering in-app update to ${TARGET_VER}..."
  curl -fsS --connect-timeout 5 --max-time 45 -X POST "${BASE_URL}/update/apply" | cat
  echo ""
  sleep 2
  wait_for_health "$TARGET_VER"
  exit 0
fi

if [ "$BUILD_FIRST" -eq 1 ]; then
  echo "==> Building AmbilightTV.dll..."
  "$ROOT/deploy/build.sh"
fi

if [ ! -f "$DLL_PATH" ]; then
  echo "DLL not found at $DLL_PATH. Run ./deploy/build.sh first or pass --build." >&2
  exit 1
fi

if command -v shasum >/dev/null 2>&1; then
  LOCAL_SHA="$(shasum -a 256 "$DLL_PATH" | awk '{print $1}')"
else
  LOCAL_SHA="$(sha256sum "$DLL_PATH" | awk '{print $1}')"
fi
echo "==> Local DLL: $DLL_PATH (SHA-256: $LOCAL_SHA)"

EXPECTED=""
if [ "$DLL_PATH" = "$ROOT/../dist/tizen/AmbilightTV.dll" ]; then
  EXPECTED="$(cat "$ROOT/../dist/tizen/version.txt")"
  (cd "$ROOT/../dist/tizen" && shasum -a 256 -c AmbilightTV.dll.sha256)
fi
if [ "$MODE" = "local" ]; then
  if ! curl -fsS --connect-timeout 4 --max-time 6 "$HEALTH_URL" > /dev/null; then
    echo "TV unavailable at $HEALTH_URL. Check power and network, then retry with --host TV_IP. The verified files remain in dist/tizen/." >&2
    exit 1
  fi
  echo "==> Uploading directly to ${BASE_URL}/update/upload..."
  RESP="$(curl -fsS --connect-timeout 5 --max-time 45 -X POST \
    -H 'Content-Type: application/octet-stream' \
    -H "X-SHA256: ${LOCAL_SHA}" \
    --data-binary "@${DLL_PATH}" \
    "${BASE_URL}/update/upload")"
  echo "    ${RESP}"
  echo "==> Waiting for TV self-test and restart..."
  for i in $(seq 1 25); do
    STATUS_JSON="$(curl -fsS --max-time 2 "${BASE_URL}/update/status" 2>/dev/null || true)"
    if [ -z "$STATUS_JSON" ]; then
      break
    fi
    STATE="$(python3 -c 'import json,sys; d=json.loads(sys.argv[1]); print(d.get("state",""))' "$STATUS_JSON" 2>/dev/null || true)"
    if [ "$STATE" = "error" ]; then
      ERR="$(python3 -c 'import json,sys; d=json.loads(sys.argv[1]); print(d.get("error","unknown"))' "$STATUS_JSON" 2>/dev/null || true)"
      echo "TV update failed: ${ERR}" >&2
      exit 1
    fi
    if [ "$STATE" = "restarting" ]; then
      sleep 2
      break
    fi
    sleep 0.5
  done
  wait_for_health "$EXPECTED"
  exit 0
fi

if [ "$MODE" = "ssh" ]; then
  SSH_TARGET="${SSH_TARGET:-root@${TV_HOST}}"
  echo "==> Uploading via SCP to ${SSH_TARGET}..."
  ssh "$SSH_TARGET" "mkdir -p /opt/ambilight-tv/.update-stage && cp -f /opt/ambilight-tv/AmbilightTV.runtimeconfig.json /opt/ambilight-tv/AmbilightTV.deps.json /opt/ambilight-tv/.update-stage/"
  scp "$DLL_PATH" "${SSH_TARGET}:/opt/ambilight-tv/.update-stage/AmbilightTV.dll"
  echo "==> Verifying and restarting ambilight-tv.service..."
  ssh "$SSH_TARGET" "set -e
    /usr/bin/dotnet /opt/ambilight-tv/.update-stage/AmbilightTV.dll --check-output
    cp -f /opt/ambilight-tv/AmbilightTV.dll /opt/ambilight-tv/AmbilightTV.dll.bak 2>/dev/null || true
    mv -f /opt/ambilight-tv/.update-stage/AmbilightTV.dll /opt/ambilight-tv/AmbilightTV.dll
    rm -rf /opt/ambilight-tv/.update-stage
    systemctl restart ambilight-tv.service
  "
  wait_for_health "$EXPECTED"
  exit 0
fi

if [ "$MODE" = "exec" ]; then
  EXEC_URL="${EXEC_URL:-http://${TV_HOST}:${EXEC_PORT}/exec}"
  echo "==> Uploading via TV exec shell (${EXEC_URL}) in 24 KB chunks..."
  python3 - "$EXEC_URL" "$DLL_PATH" "$LOCAL_SHA" <<'PY'
import base64, json, sys, urllib.request

exec_url, dll_path, expected_sha = sys.argv[1], sys.argv[2], sys.argv[3]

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
        if err and not out:
            return err
        return out + (("\n" + err) if err else "")
    except Exception:
        return body

raw = open(dll_path, "rb").read()
b64 = base64.b64encode(raw).decode("ascii")
chunk_size = 24 * 1024
chunks = [b64[i:i + chunk_size] for i in range(0, len(b64), chunk_size)]

run_remote("rm -rf /tmp/ambilight-tv-upload.b64 /opt/ambilight-tv/AmbilightTV.dll.new /opt/ambilight-tv/AmbilightTV.new.dll /opt/ambilight-tv/.update-stage && mkdir -p /opt/ambilight-tv/.update-stage")
for idx, chunk in enumerate(chunks, 1):
    op = ">" if idx == 1 else ">>"
    run_remote(f"printf '%s' '{chunk}' {op} /tmp/ambilight-tv-upload.b64")
    if idx % 5 == 0 or idx == len(chunks):
        print(f"    Uploaded chunk {idx}/{len(chunks)}")

verify_cmd = f"""set -e
cp -f /opt/ambilight-tv/AmbilightTV.runtimeconfig.json /opt/ambilight-tv/AmbilightTV.deps.json /opt/ambilight-tv/.update-stage/
base64 -d /tmp/ambilight-tv-upload.b64 > /opt/ambilight-tv/.update-stage/AmbilightTV.dll
rm -f /tmp/ambilight-tv-upload.b64
if command -v sha256sum >/dev/null 2>&1; then
  GOT=$(sha256sum /opt/ambilight-tv/.update-stage/AmbilightTV.dll | awk '{{print $1}}')
  if [ "$GOT" != "{expected_sha}" ]; then
    echo "SHA256_MISMATCH:$GOT"
    exit 1
  fi
fi
/usr/bin/dotnet /opt/ambilight-tv/.update-stage/AmbilightTV.dll --check-output
cp -f /opt/ambilight-tv/AmbilightTV.dll /opt/ambilight-tv/AmbilightTV.dll.bak 2>/dev/null || true
mv -f /opt/ambilight-tv/.update-stage/AmbilightTV.dll /opt/ambilight-tv/AmbilightTV.dll
rm -rf /opt/ambilight-tv/.update-stage
systemctl restart ambilight-tv.service
echo "UPDATE_OK"
"""
out = run_remote(verify_cmd)
print(out.strip())
if "UPDATE_OK" not in out:
    sys.exit("Remote install failed")
PY
  wait_for_health "$EXPECTED"
  exit 0
fi
