use super::*;

// Both WLED IPs can return identical telemetry, including Wi-Fi RSSI.
// Match the LAN neighbour to WLED's station MAC in automatic mode.
fn classify(table: &str, ip: &str, mac: &str) -> Option<&'static str> {
    if mac.len() != 12 || !mac.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    for line in table.lines() {
        let mut words = line.split_whitespace();
        if !words.any(|s| s.trim_matches(['(', ')']) == ip) {
            continue;
        }
        let Some(addr) = words.find(|s| s.contains(':') || s.contains('-')) else {
            continue;
        };
        let bytes = addr
            .split(['-', ':'])
            .map(|x| u8::from_str_radix(x, 16))
            .collect::<Result<Vec<_>, _>>()
            .ok()?;
        if bytes.len() != 6 {
            continue;
        }
        let id = bytes.iter().map(|b| format!("{b:02x}")).collect::<String>();
        if id.eq_ignore_ascii_case(mac) {
            return Some("Wi-Fi");
        }
        if id[..10].eq_ignore_ascii_case(&mac[..10])
            && bytes[5] == u8::from_str_radix(&mac[10..], 16).ok()?.wrapping_add(3)
        {
            return Some("Ethernet");
        }
    }
    None
}
#[cfg(not(test))]
async fn neighbours() -> String {
    #[cfg(windows)]
    let mut cmd = {
        let path = PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_default())
            .join("System32")
            .join("arp.exe");
        if !path.is_absolute() {
            return String::new();
        }
        let mut cmd = tokio::process::Command::new(path);
        cmd.creation_flags(0x08000000).arg("-a");
        cmd
    };
    #[cfg(not(windows))]
    let mut cmd = {
        let mut cmd = tokio::process::Command::new("/usr/sbin/arp");
        cmd.arg("-an");
        cmd
    };
    if let Ok(Ok(out)) =
        tokio::time::timeout(Duration::from_millis(350), cmd.kill_on_drop(true).output()).await
    {
        return String::from_utf8_lossy(&out.stdout).into_owned();
    }
    String::new()
}
#[cfg(test)]
async fn neighbours() -> String {
    read("test-neighbours")
}
pub(super) async fn label(ip: &str, info: &V) -> &'static str {
    classify(&neighbours().await, ip, strv(&info["mac"])).unwrap_or("WLED")
}
pub(super) fn valid_pair(p: &V, ip: &str) -> bool {
    let mac = strv(&p["mac"]);
    private(strv(&p["ethernet"]))
        && private(strv(&p["wifi"]))
        && p["ethernet"] != p["wifi"]
        && (p["ethernet"] == ip || p["wifi"] == ip)
        && mac.len() == 12
        && mac != "000000000000"
        && mac.bytes().all(|b| b.is_ascii_hexdigit())
}
async fn identity(c: &reqwest::Client, ip: &str) -> Option<V> {
    tokio::time::timeout(Duration::from_millis(1250), wled::info(c, ip))
        .await
        .ok()?
        .ok()
        .map(|v| v["mac"].clone())
}
// Only probe matching station/board addresses in the local neighbour cache.
// Verify the WLED identity over HTTP before authorizing an alternate destination.
async fn pair(c: &reqwest::Client, ip: &str, known: &V) -> Option<V> {
    if valid_pair(known, ip) {
        let (a, b) = tokio::join!(
            identity(c, strv(&known["ethernet"])),
            identity(c, strv(&known["wifi"]))
        );
        if a.as_ref() == Some(&known["mac"]) && a == b {
            return Some(known.clone());
        }
    }
    let info = tokio::time::timeout(Duration::from_millis(1250), wled::info(c, ip))
        .await
        .ok()?
        .ok()?;
    let id = info["mac"].clone();
    if !known.is_null() && id != known["mac"] {
        return None;
    }
    let mac = strv(&id);
    let table = neighbours().await;
    // WLED advertises both addresses over Bonjour on dual-connected boards.
    // Its preferred IP is Ethernet when both links are up. Validate each
    // address independently, including on systems without neighbour access.
    #[cfg(not(test))]
    if mac.len() == 12 && mac.bytes().all(|b| b.is_ascii_hexdigit()) && private(strv(&info["ip"])) {
        let name = format!("wled-{}.local", &mac[6..]);
        if let Ok(Ok(list)) = tokio::time::timeout(
            Duration::from_secs(8),
            tokio::net::lookup_host((name, 80)),
        )
        .await
        {
            let ips = list
                .filter(|a| a.is_ipv4())
                .map(|a| a.ip().to_string())
                .filter(|s| private(s))
                .collect::<std::collections::BTreeSet<_>>();
            let preferred = strv(&info["ip"]);
            if ips.len() == 2 && ips.contains(ip) && ips.contains(preferred) {
                let peer = ips.iter().find(|s| s.as_str() != ip)?;
                if identity(c, peer).await.as_ref() == Some(&id) {
                    let wifi = ips.iter().find(|s| s.as_str() != preferred)?;
                    let ports = json!({"ethernet":preferred,"wifi":wifi,"mac":id});
                    if valid_pair(&ports, ip) {
                        return Some(ports);
                    }
                }
            }
        }
    }
    let kind = classify(&table, ip, mac)?;
    let mut seen = std::collections::BTreeSet::new();
    for line in table.lines() {
        let Some(addr) = line
            .split_whitespace()
            .map(|s| s.trim_matches(['(', ')']))
            .find(|s| private(s))
        else {
            continue;
        };
        if addr == ip || !classify(line, addr, mac).is_some_and(|k| k != kind) || !seen.insert(addr)
        {
            continue;
        }
        if seen.len() > 4 {
            break;
        }
        if identity(c, addr).await.as_ref() != Some(&id) {
            continue;
        }
        let (eth, wifi) = if kind == "Ethernet" {
            (ip, addr)
        } else {
            (addr, ip)
        };
        let ports = json!({"ethernet":eth,"wifi":wifi,"mac":id});
        if valid_pair(&ports, ip) {
            return Some(ports);
        }
    }
    None
}
pub(super) async fn detect(app: Shared, c: reqwest::Client, ip: String, known: V) {
    let found = pair(&c, &ip, &known).await;
    let mut s = app.lock().unwrap();
    if s.cfg.v["Wled"] != ip || s.cfg.ports != known {
        return;
    }
    s.dual = found.is_some();
    if let Some(p) = found {
        if p != known {
            let mut cfg = s.cfg.clone();
            cfg.ports = p;
            if s.change(cfg).is_err() {
                s.dual = false
            }
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn controller_identity() {
        let ports = json!({"ethernet":"192.168.1.20","wifi":"192.168.1.21","mac":"aabbccdde001"});
        assert!(valid_pair(&ports, "192.168.1.21"));
        assert!(!valid_pair(&ports, "192.168.1.22"));
        let mac = "aabbccdde001";
        assert_eq!(
            classify(
                "? (192.168.1.89) at aa:bb:cc:dd:e0:4 on en0",
                "192.168.1.89",
                mac
            ),
            Some("Ethernet")
        );
        assert_eq!(
            classify(
                "192.168.1.88 aa-bb-cc-dd-e0-01 dynamic",
                "192.168.1.88",
                mac
            ),
            Some("Wi-Fi")
        );
        assert_eq!(
            classify(
                "192.168.1.88 aa-bb-cc-dd-e0-01 dynamic",
                "192.168.1.89",
                mac
            ),
            None
        );
    }
}
