# AGENTS.md — Ambilight TV

Project guidance and operational rules for AI coding agents working in this repository.

## Project Overview

Standalone, self-hosted `.NET Core 3.1` Ambilight daemon and web UI (`AmbilightTV.dll`) for rooted Samsung Tizen TVs, plus a sampler-only service package for supported non-rooted TVs.
- **TV runtime**: `/usr/bin/dotnet /opt/ambilight-tv/AmbilightTV.dll serve --bind 0.0.0.0 --port 8199 --data-dir /opt/ambilight-tv/data`
- **Service**: `ambilight-tv.service` (`Restart=on-failure`, `RestartSec=3`) + cold-reboot autostart via `/opt/ambilight-tv/boot.awk` hooked into `/opt/etc/parseinfo.sh`
- **Web UI**: `http://<TV-IP>:8199/` (embedded `assets/panel.html` + `assets/controls.json`)
- **Persistent config**: `/opt/ambilight-tv/data/config.json`
- **Runtime status/preview (RAM `tmpfs`)**: `/tmp/ambilight-tv-runtime/`

## Standing Rules & Boundaries

1. **Always bump the version on every code change**: Increment `<MinorRelease>` (or `<MajorRelease>`) in `dotnet/AmbilightTV.csproj` whenever you modify code or embedded UI assets. Version format is `$(YY).$(MajorRelease).$(MinorRelease)`.
2. **Keep it standalone**: Standalone installs under `/opt/ambilight-tv/`.
3. **Shared source**: Work in this monorepo. Keep the original sibling folders as references only.
4. **Security & platform boundaries**: Never reverse-engineer Samsung's proprietary capture binaries (`libvideo-capture*.so*`) or attempt to bypass HDCP/DRM/TrustZone restrictions.
5. **Secrets hygiene**: `UpdateToken` (optional GitHub PAT for private repos) is stored in `/opt/ambilight-tv/data/config.json` and must never be returned by `/settings` or `/update/status` (only expose `hasToken: bool`).

## Repository Layout

- `dotnet/AmbilightTV.csproj` — Project file, version properties, embedded resource definitions.
- `dotnet/StandaloneServer.cs` — Embedded HTTP/SSE server, capture worker supervisor, WLED discovery/health, HDR/power polling, and self-updater (GitHub Releases + direct local DLL upload).
- `dotnet/Colour.cs`, `dotnet/VideoPlaneCapture.cs`, `dotnet/Tuning.cs` — Frame capture, color processing, WLED DDP/DNRGB output, and `--check-output` parity test suite.
- `assets/panel.html` — TV template. MSBuild runs `scripts/ui.cjs` to embed it together with `ui/shared/` from the repository root.
- `assets/controls.json` — Settings schema (embedded into `AmbilightTV.dll`).
- `deploy/build.sh` — Offline `.NET` build against `../.sdk/nuget/`, runs `--check-output`, and writes the daemon, rooted installer archive, Smart Hub `.wgt`, non-root `.tpk`, and checksums under `../dist/tizen/`.
- `deploy/release.sh` — Mac release script (build/test, publish committed source under tag `tizen-vX.Y.Z`, `gh release create`).
- `deploy/update-tv.sh` — One-command TV updater (`--local`, `--github`, `--ssh`, `--exec`).
- `../.sdk/nuget/` — Local offline NuGet package cache (do not delete).

## Build & Verification

Always build and verify offline before deploying or releasing:

```bash
./deploy/build.sh
for file in deploy/*.sh; do bash -n "$file" || exit 1; done
```

`deploy/build.sh` compiles in `Release` mode against `../.sdk/nuget` and runs `DOTNET_ROLL_FORWARD=Major dotnet bin/Release/netcoreapp3.1/AmbilightTV.dll --check-output`.

Always deploy code and embedded UI changes to the TV after successful verification using `./deploy/update-tv.sh --local`. Confirm the running version via `/update/status` after restart.

## Release & Deployment Workflows

- **Direct local update to TV (no SSH required)**:
  ```bash
  ./deploy/update-tv.sh --local --build
  ```
  Uploads `../dist/tizen/AmbilightTV.dll` with `X-SHA256` directly to `POST http://<TV-IP>:8199/update/upload`.
- **Publish GitHub Release (from Mac)**:
  ```bash
  ./deploy/release.sh
  ```
- **Update TV from GitHub Releases**:
  - Web UI: click **Update** in the header → **Check for updates** → **Install & restart**
  - CLI: `./deploy/update-tv.sh --github`
- **Fallback local push (if web server is down)**:
  - `./deploy/update-tv.sh --ssh root@192.168.1.177 --build`
  - `./deploy/update-tv.sh --exec http://192.168.1.177:8099/exec --build`

## Tizen & `.NET Core 3.1` Gotchas

- **Pre-signed host required**: Tizen kernel UEP blocks unsigned native ELFs; always run managed assemblies through Samsung's pre-signed `/usr/bin/dotnet`.
- **Staged self-test filename**: When running `--check-output` on a downloaded/uploaded DLL, `.NET Core 3.1` requires the file to be named `AmbilightTV.dll` alongside `AmbilightTV.runtimeconfig.json` and `AmbilightTV.deps.json`. Always stage into `/opt/ambilight-tv/.update-stage/AmbilightTV.dll`, verify, copy live DLL to `AmbilightTV.dll.bak`, atomically move into place, and remove `.update-stage`.
- **Self-restart exit code**: The in-app updater stops the capture worker (`StopWorker()`) and exits with code `42` so `systemd` (`Restart=on-failure`) restarts cleanly into the new DLL.
- **Exec shell (`:8099/exec`) limits**: If using the fallback exec shell, keep base64 upload chunks <= 24 KB (bodies > ~64 KB return HTTP 413), parse JSON `"output"` and `"stderr"` (not `"stdout"`), and never run `pkill -f 'AmbilightTV.dll'` (use `systemctl restart ambilight-tv.service` or `pkill -f '[A]mbilightTV.dll'`).
- **Script permissions**: After programmatic edits to `deploy/*.sh`, ensure executable bits (`chmod +x deploy/*.sh`) are preserved.
