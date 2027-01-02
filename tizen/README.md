# Ambilight Studio for Samsung Tizen

The standalone TV daemon serves the dashboard and drives WLED.

## Build from the repository root

Use Node.js 22 or newer, Python 3, Bash and the .NET 8 SDK. The TV runs the resulting .NET Core 3.1 assembly through Samsung’s installed /usr/bin/dotnet.

~~~sh
npm ci --ignore-scripts
./tizen/deploy/setup.sh   # First checkout only. Downloads reference packs.
./studio build tizen
~~~

After setup, the offline build runs capture and color tests and verifies the DLL inside the installer archive. Find the archive, DLL, runtime files and checksums in dist/tizen/.

## Deploy to a trusted network

| Task | Command or action |
| --- | --- |
| First installation over SSH as root | `./studio install tizen TV_IP` |
| Build, update and verify a running TV | `./studio deploy tizen --host TV_IP` |
| Update the configured TV | `./studio deploy tizen` |
| Update over SSH if the dashboard is offline | `./studio deploy tizen --ssh root@TV_IP --host TV_IP` |
| Install the Smart Hub TV app (`.wgt`) | `./tizen/deploy/install-app.sh --ssh root@TV_IP --build --launch` (or `--tizen-cli --host TV_IP` if signing is required) |

The update target defaults to 192.168.1.177. Set AMBILIGHT_TV_HOST or pass --host to override it. Open http://TV_IP:8199/ to configure the lights. Keep the service on a trusted LAN. The upload endpoint is unauthenticated.

Updates preserve /opt/ambilight-tv/data/config.json. The normal update verifies the SHA-256 digest, stages the DLL with its runtime files, runs --check-output, backs up the installed DLL, swaps it and checks the running version. Never add config.json, tokens or device data to a package.

The SSH installer uses a persistent systemd unit where writable. On read-only systems its transient unit lasts until reboot. The existing boot.awk hook on configured TVs is preserved.

## Source and release workflow

- dotnet/ holds the only TV capture engine and server. assets/ holds the TV template and settings schema. The project assembles the template with ../ui/shared/ during every build and embeds the result. Edit shared features there so they also reach macOS and Windows.
- Increment MinorRelease in dotnet/AmbilightTV.csproj for TV changes. The installer derives its version from the built DLL.
- Run `./tizen/deploy/release.sh --no-push` for a local dry run. After committing reviewed changes, `./tizen/deploy/release.sh` pushes a tizen-vYY.Major.Minor tag and publishes the DLL and installer archive with checksums. It never stages or commits source files. Desktop tags remain independent.
- The updater checks the newest 100 releases of KalelAlx/Ambilight-Studio for the highest stable tizen-v tag at startup and every six hours. Older installations pointing at Ambilight-Studio-Tizen need one direct update.
