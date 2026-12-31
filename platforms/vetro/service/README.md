# Ambilight Studio 0.9.154

Samples TV picture colors and sends them to a configured WLED controller over DDP (UDP 4048). Configure the controller's private IPv4 address under Connections. Supported ranges are 10.0.0.0/8, 172.16.0.0/12 and 192.168.0.0/16. The default strip count is 538. Full-picture capture depends on firmware and input mode. The color sampler can provide lower resolution fallback.

See the [setup and calibration guide](../../docs/ambilight-studio.md) for guided setup, lighting profiles, camera calibration and capture test history.

**Find WLED** sends one mDNS multicast query to `224.0.0.251:5353` only when requested. Manual entry needs no multicast. Use a private IPv4 address or clear the field and apply to disconnect. Loopback addresses are rejected.

Before starting and every two seconds during capture, `powerReady` checks `http://127.0.0.1:8001/api/v2/` and the controller’s `/json/state`. Both must report on before capture can start. **TVs without this local endpoint cannot start capture.** This power check has only been tested on the Samsung QN85B. TV standby, loss of TV power information or confirmed WLED off suspends output. A missed WLED HTTP check alone is logged and does not interrupt active output.

## Home Assistant MQTT controls

This optional feature is off by default. The public shard API does not provide MQTT. Enabling the controls loads Vetro’s internal `mqtt-bridge.js` and `mqtt.js` service modules, reads the broker username, password and CA configuration, and opens a second MQTT connection to that broker. Vetro updates can break this integration.

## Capture diagnostics

Advanced → Capture diagnostics → Interruption history shows recent events in UTC, newest first. Monitoring runs on the TV without an open dashboard. Each log retains 64 entries across helper restarts. A send confirms local UDP submission only. See the [settings guide](../../docs/ambilight-studio.md) for MQTT, capture, audio and build details.

The TV color sampler checks three Samsung API families in order: `ppi_ve`, `ve`, then `cs_ve`. It uses the first family that exports all three required functions and shows it as **sampler API** in Capture statistics.

- `ppi_ve`: Ambilight Studio 0.9.13 sent the correct colors on the Samsung S92C (QE77S92CATXXH). [Issue #61 test results](https://github.com/andrearicci93/vetro-plugins/issues/61#issuecomment-7568287392)
- `ve`: Verified by TizenAmbilight on a 2023 Samsung S90C running Tizen 8. [TizenAmbilight 1.0.2 release notes](https://github.com/RitwickVerma/TizenAmbilight/blob/master/CHANGELOG.md)
- `cs_ve`: Ambilight Studio 0.9.13 verified sampler-only capture and automatic fallback on the Samsung QN85B (QN55QN85BAFXZC).

## Commands it runs

The capture service runs as **root**. The shard checks `vetro-ambilight-studio.service` with `systemctl is-active` and `systemctl show` (ActiveState, MainPID and LoadState), uses `systemctl reset-failed`, and starts `/usr/bin/dotnet Colour.dll --status-dir <runtime> --target <private IPv4>` with `systemd-run`. Removing the heartbeat asks the helper to exit. The supervisor polls for shutdown with `sleep 0.1`.

- The helper reads the private Samsung video plane and sampler through `libvideo-capture` and `libvideoenhance`. It reads the input via vconf. The shard uses `busctl` for HDR and Game Mode status and to switch and restore Game Mode during recovery.
- In audio modes the helper runs `/usr/bin/arecord` as root to read Samsung playback PCM. It checks `/proc/asound` and uses `/usr/bin/stat` to identify the sound device. It reads and writes a privileged extended attribute on `runtime/` with `lgetxattr` and `lsetxattr` to remember the verified device binding. PCM stays in memory.
- Controller requests use HTTP port 80 for `GET /json/info`, `GET /json/cfg` and `GET /json/state`. Restoring legacy saved power states can use `POST /json/state`. Output uses DDP (UDP 4048) or DNRGB (UDP 21324).

Camera calibration can draw a **reference window on the TV as root**. The shard checks the Wayland socket and Ecore library, replaces the previous reference service, limits it to 62 seconds and checks the window title. The paths below use the installed plugin directory.

```sh
test -S /run/user/5001/wayland-0 && test -f /usr/lib/libecore_evas.so.1 || exit 1
systemctl stop vetro-ambilight-reference.service 2>/dev/null
systemctl reset-failed vetro-ambilight-reference.service 2>/dev/null
systemd-run --unit=vetro-ambilight-reference.service --property=RuntimeMaxSec=62 /usr/bin/env XDG_RUNTIME_DIR=/run/user/5001 WAYLAND_DISPLAY=wayland-0 /usr/bin/dotnet "$PLUGIN_DIR/Colour.dll" --reference "$PLUGIN_DIR/runtime/calibration" || exit 1
sleep 1
enlightenment_info -topvwins | grep AmbilightReference
```

### Restore native capture

Select **Advanced → Capture → Restore native capture** while picture sync is running. Stay on the same input. Picture and audio can briefly cut out. On supported TVs the plugin reads the configured and active Game Mode, switches the active state, restores the original setting (including Auto), then restarts capture and checks for changing native frames. If restoration cannot be verified, check Game Mode in TV settings.

Restart capture skips Game Mode. Sampler speed defaults to Adaptive (validate readings). Automatic Game Mode recovery in Advanced → Capture is off by default. It requires three consecutive new reports of `vplane rc=-2` or `vplane rc=-4` (including a mix of both), tries once until native frames change again, and waits at least ten minutes between automatic attempts. Protected content may still require sampler fallback.
