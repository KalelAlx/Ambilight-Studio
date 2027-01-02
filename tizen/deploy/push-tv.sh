#!/bin/bash
# Deploy standalone Ambilight TV (.NET bundle) from Mac/Linux to a rooted Samsung TV over SSH.
# Usage: ./deploy/push-tv.sh <TV_IP> [SSH_USER] [PORT]
set -eu

if [ $# -lt 1 ]; then
    echo "Usage: $0 <TV_IP> [SSH_USER=root] [WEB_PORT=8199]" >&2
    exit 1
fi

TV_IP="$1"
SSH_USER="${2:-root}"
WEB_PORT="${3:-8199}"
REPO_ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
TARBALL="$REPO_ROOT/../dist/tizen/ambilight-tv-tizen-dotnet.tar.gz"

if [ ! -f "$TARBALL" ]; then
    echo "Building .NET bundle first..."
    "$REPO_ROOT/deploy/build.sh"
fi

[[ "$TV_IP" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ && "$SSH_USER" =~ ^[a-zA-Z_][a-zA-Z0-9_-]*$ ]] || exit 2
[[ "$WEB_PORT" =~ ^[0-9]+$ ]] && (( WEB_PORT > 0 && WEB_PORT <= 65535 )) || exit 2
target="$SSH_USER@$TV_IP"
echo "Installing verified archive on $target"
ssh "$target" "set -eu
  work=\$(mktemp -d /tmp/ambilight-install.XXXXXX)
  trap 'rm -rf \"\$work\"' EXIT
  tar -xzf - -C \"\$work\"
  AMBILIGHT_PORT=$WEB_PORT sh \"\$work/install-tv.sh\"" < "$TARBALL"
for i in {1..30}; do
    if curl -fsS --max-time 2 "http://$TV_IP:$WEB_PORT/health" 2>/dev/null | python3 -c 'import sys,json; sys.exit(json.load(sys.stdin)["version"] != sys.argv[1])' "$(cat "$REPO_ROOT/../dist/tizen/version.txt")" 2>/dev/null; then
        echo "TV ready at http://$TV_IP:$WEB_PORT/"
        exit 0
    fi
    sleep 1
done
echo "Could not confirm the installed TV version." >&2
exit 1
