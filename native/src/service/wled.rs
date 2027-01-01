use super::*;
use reqwest::Client;
use std::io::Read;
#[derive(Default)]
pub struct Health {
    points: Vec<V>,
    device: V,
    uptime: Option<u64>,
}
impl Health {
    fn record(&mut self, ms: u64, info: &V, ok: bool) {
        let at = now();
        let mut point = json!({"at":at,"ms":ok.then_some(ms),"rssi":null});
        if ok && info.is_object() {
            let rssi = info["wifi"]["rssi"]
                .as_i64()
                .filter(|x| (-120..0).contains(x));
            point["rssi"] = rssi.into();
            let up = info["uptime"].as_u64();
            if let Some(u) = up {
                if self.uptime.is_some_and(|last| last > u) {
                    point["restart"] = true.into()
                }
                self.uptime = Some(u)
            }
            self.device = json!({"at":at,"rssi":rssi,"signal":info["wifi"]["signal"].as_u64().filter(|s|*s<=100),"uptime":up,"heap":info["freeheap"].as_u64(),"fps":info["leds"]["fps"].as_f64().filter(|f|*f>=0.)})
        }
        self.points.push(point);
        if self.points.len() > 60 {
            self.points.remove(0);
        }
    }
    pub fn snapshot(&self, addr: &V) -> V {
        let (mut misses, mut gaps, mut restarts, mut sum, mut pairs) = (0, 0, 0, 0, 0);
        let mut prev = &V::Null;
        for p in &self.points {
            if p["restart"] == true {
                restarts += 1
            }
            if p["ms"].is_null() {
                misses += 1;
                if prev.is_null() || !prev["ms"].is_null() {
                    gaps += 1
                }
            } else if !prev["ms"].is_null() && n(p, "at").saturating_sub(n(prev, "at")) < 10000 {
                pairs += 1;
                sum += n(p, "ms").abs_diff(n(prev, "ms"))
            }
            prev = p
        }
        let age = |p: &V| p["at"].as_u64().map(|a| now().saturating_sub(a) / 1000);
        json!({"address":addr,"samples":self.points,"device":if self.device.is_null(){json!({})}else{self.device.clone()},"misses":misses,"gaps":gaps,"restarts":restarts,"jitter":(pairs>0).then(||(sum+pairs/2)/pairs),"age":age(prev),"deviceAge":age(&self.device)})
    }
}
async fn request(c: &Client, ip: &str, path: &str, off: bool) -> Result<Vec<u8>, String> {
    if !private(ip) {
        return Err("Enter a private IPv4 address for WLED".into());
    }
    #[cfg(test)]
    let url = format!(
        "http://127.0.0.1:{}{path}",
        std::env::var("STUDIO_TEST_PORT")
            .unwrap()
            .parse::<u16>()
            .unwrap()
    );
    #[cfg(not(test))]
    let url = format!("http://{ip}{path}");
    let req = if off {
        c.post(url).json(&json!({"on":false}))
    } else {
        c.get(url)
    };
    #[cfg(test)]
    let req = req.header("X-Test-Controller", ip);
    let error = |e: reqwest::Error| {
        if e.is_timeout() {
            "WLED timed out".to_owned()
        } else {
            e.without_url().to_string()
        }
    };
    let mut r = req
        .header("Connection", "close")
        .send()
        .await
        .map_err(error)?;
    if !r.status().is_success() {
        return Err(format!("WLED HTTP {}", r.status().as_u16()));
    }
    let mut data = vec![];
    while let Some(chunk) = r.chunk().await.map_err(error)? {
        if data.len() + chunk.len() > 65536 {
            return Err("WLED response exceeds 64 KB".into());
        }
        data.extend_from_slice(&chunk)
    }
    if r.headers()
        .get("content-encoding")
        .is_some_and(|h| h == "gzip")
    {
        let mut decoded = vec![];
        flate2::read::GzDecoder::new(data.as_slice())
            .take(262145)
            .read_to_end(&mut decoded)
            .map_err(|e| e.to_string())?;
        if decoded.len() > 262144 {
            return Err("WLED response exceeds 256 KB".into());
        }
        data = decoded
    }
    Ok(data)
}
async fn get(c: &Client, ip: &str, path: &str) -> Result<V, String> {
    serde_json::from_slice(&request(c, ip, path, false).await?).map_err(|e| e.to_string())
}
pub async fn info(c: &Client, ip: &str) -> Result<V, String> {
    let v = get(c, ip, "/json/info").await?;
    if v["brand"] != "WLED" || strv(&v["ver"]).is_empty() || n(&v["leds"], "count") == 0 {
        return Err("Invalid WLED response".into());
    }
    Ok(v)
}
pub async fn restore(app: &Shared, ip: &str) {
    let c = {
        let s = app.lock().unwrap();
        if s.cfg.v["Wled"] == ip || s.cfg.saved[ip]["on"] != false {
            return;
        }
        s.client.clone()
    };
    if info(&c, ip).await.is_err() || app.lock().unwrap().cfg.v["Wled"] == ip {
        return;
    }
    if let Ok(data) = request(&c, ip, "/json/state", true).await {
        if serde_json::from_slice::<V>(&data).unwrap_or_default()["success"] == true {
            let mut s = app.lock().unwrap();
            let mut cfg = s.cfg.clone();
            cfg.saved.as_object_mut().unwrap().remove(ip);
            if cfg.save().is_ok() {
                s.cfg = cfg
            }
        }
    }
}
pub async fn probe(app: &Shared, ip: &str) -> Result<V, String> {
    let c = app.lock().unwrap().client.clone();
    let start = Instant::now();
    let result = info(&c, ip).await;
    {
        let mut s = app.lock().unwrap();
        if s.route["ip"] == ip || (s.route.is_null() && s.cfg.v["Wled"] == ip) {
            s.health.record(
                start.elapsed().as_millis() as u64,
                result.as_ref().unwrap_or(&V::Null),
                result.is_ok(),
            )
        }
    }
    let v = result?;
    let cfg = get(&c, ip, "/json/cfg").await.unwrap_or_default();
    let outputs = cfg["hw"]["led"]["ins"]
        .as_array()
        .into_iter()
        .flatten()
        .take(32)
        .filter(|b| b["type"].is_u64() && n(b, "len") > 0)
        .map(|b| json!({"type":b["type"],"count":b["len"],"order":b["order"].as_u64()}))
        .collect::<Vec<_>>();
    Ok(
        json!({"address":ip,"name":v["name"].as_str().unwrap_or("WLED"),"leds":v["leds"]["count"],"version":v["ver"],"rgbw":v["leds"]["rgbw"].as_bool(),"outputs":outputs}),
    )
}
pub async fn check(app: Shared, epoch: u64, c: Client, ip: String, state_only: bool, mode: String) {
    let (ports, previous) = {
        let s = app.lock().unwrap();
        (s.cfg.ports.clone(), s.route.clone())
    };
    let dual = network::valid_pair(&ports, &ip);
    let path = if state_only && !dual {
        "/json/state"
    } else {
        "/json/si"
    };
    let mut started = Instant::now();
    let mut response = Err("ESP32 connection unavailable".to_string());
    let mut dest = ip.clone();
    let eth = if dual { strv(&ports["ethernet"]) } else { &ip };
    let wifi = strv(&ports["wifi"]);
    for addr in [eth, wifi] {
        if !private(addr)
            || (dual && ((addr == eth && mode == "wifi") || (addr == wifi && mode == "ethernet")))
        {
            continue;
        }
        started = Instant::now();
        response = if dual {
            tokio::time::timeout(Duration::from_millis(1250), get(&c, addr, path))
                .await
                .unwrap_or_else(|_| Err("WLED timed out".into()))
        } else {
            get(&c, addr, path).await
        };
        if let Ok(v) = &response {
            if !dual || (v["info"]["mac"] == ports["mac"] && v["state"]["on"].is_boolean()) {
                dest = addr.to_owned();
                break;
            }
            response = Err("Check ESP32 connection type and device ID".into());
        }
    }
    let ms = started.elapsed().as_millis() as u64;
    let mut route = V::Null;
    if let Ok(v) = &response {
        if previous["ip"] == dest
            && previous["mac"] == v["info"]["mac"]
            && previous["until"].as_u64().unwrap_or(0) > now()
        {
            route = previous;
        } else {
            let kind = if dual {
                if dest == eth {
                    "Ethernet"
                } else {
                    "Wi-Fi"
                }
            } else {
                network::label(&dest, &v["info"]).await
            };
            route = json!({"name":"ESP32","label":kind,"ip":dest,"mac":v["info"]["mac"],"until":now()+30000});
        }
    }
    {
        let mut s = app.lock().unwrap();
        if s.epoch != epoch {
            return;
        }
        s.checking = false;
        if response.is_err() {
            s.route = V::Null;
        }
        if response.is_err() && dual {
            s.dual = false;
            remove("output-target");
            s.output = false;
            s.status = "preview".into();
        }
        let v = response.as_ref().unwrap_or(&V::Null);
        if v["on"].is_boolean()
            || matches!(
                response.as_ref().err().map(String::as_str),
                Some("WLED HTTP 404" | "WLED HTTP 405" | "WLED HTTP 501")
            )
        {
            s.state_only = true
        }
        let on = v["state"]["on"].as_bool().or(v["on"].as_bool());
        let mut readings = v["info"].clone();
        if route["label"] == "Ethernet" && readings.is_object() {
            readings["wifi"] = V::Null;
        }
        s.health.record(ms, &readings, on.is_some());
        let Some(on) = on else {
            s.misses += 1;
            let action = if s.manual {
                "Sending directly · Power unconfirmed"
            } else if s.output {
                "Output continues"
            } else {
                "Preview only · Retrying automatically"
            };
            let err = response
                .err()
                .unwrap_or_else(|| "Missing power state".into());
            s.power = format!(
                "WLED {ip} unavailable · {err} · {} missed · {action}",
                s.misses
            );
            if s.misses == 1 {
                s.log(&format!(
                    "WLED status check failed after {ms} ms ({err}). {action}"
                ))
            }
            return;
        };
        if dual && dest == eth && !s.dual && s.route["ip"] == wifi {
            s.next_ports = 0;
        }
        if dual && dest == wifi && mode == "auto" {
            s.dual = false;
            s.next_ports = s.next_ports.min(now() + 5000);
        }
        s.route = route;
        let required = match mode.as_str() {
            "wifi" => "Wi-Fi",
            "ethernet" => "Ethernet",
            _ => "",
        };
        if on && !required.is_empty() && s.route["label"] != required {
            remove("output-target");
            s.output = false;
            s.manual = false;
            s.off = false;
            s.misses = 0;
            s.status = "preview".into();
            s.power = format!("Preview only · Waiting for a verified {required} address");
            return;
        }
        if !on {
            if s.output {
                s.log("WLED reported power off · Local capture continues")
            }
            remove("output-target");
            remove("calibration");
            s.off = true;
            s.output = false;
            s.manual = false;
            s.status = "preview".into();
            s.power = "WLED is off · Preview only".into()
        } else {
            if s.misses > 0 {
                s.log(&format!(
                    "WLED responded after {} missed power check(s).",
                    s.misses
                ))
            }
            if (!s.output || read("runtime/output-target") != dest)
                && store("runtime/output-target", &dest).is_err()
            {
                return;
            }
            s.output = true;
            s.off = false;
            s.manual = false;
            s.status = "running".into();
            s.power = format!("WLED power confirmed · HTTP {ms} ms")
        }
        s.misses = 0;
        if s.probe > now() {
            return;
        }
        s.probe = now() + 60000;
    }
    if let Ok(data) = request(&c, &dest, "/settings/leds", false).await {
        let text = String::from_utf8_lossy(&data);
        let tags = regex::Regex::new(r"(?i)<input\b[^>]*>").unwrap();
        let field = regex::Regex::new(r#"(?i)\sname\s*=\s*["']?FR["']?(?:\s|/?>)"#).unwrap();
        let max = regex::Regex::new(r#"(?i)\smax\s*=\s*["']?(\d+)"#).unwrap();
        if let Some(rate) = tags
            .find_iter(&text)
            .find(|x| field.is_match(x.as_str()))
            .and_then(|tag| max.captures(tag.as_str()))
            .and_then(|m| m[1].parse::<u64>().ok())
            .filter(|x| (5..=60).contains(x))
        {
            let mut s = app.lock().unwrap();
            if s.epoch == epoch {
                let mut cfg = s.cfg.clone();
                cfg.limits[&ip] = rate.into();
                cfg.v["SendHz"] = rate.min(n(&cfg.v, "SendHz")).into();
                if s.change(cfg).is_ok() {
                    s.probe = u64::MAX
                }
            }
        };
    };
}
fn name(buf: &[u8], mut pos: usize) -> Option<(String, usize)> {
    let mut out = vec![];
    let mut end = None;
    for _ in 0..64 {
        let len = *buf.get(pos)? as usize;
        pos += 1;
        if len == 0 {
            return Some((out.join("."), end.unwrap_or(pos)));
        }
        if len >= 192 {
            end.get_or_insert(pos + 1);
            pos = ((len & 63) << 8) + *buf.get(pos)? as usize;
            continue;
        }
        if len > 63 {
            return None;
        }
        out.push(std::str::from_utf8(buf.get(pos..pos + len)?).ok()?);
        pos += len
    }
    None
}
fn instance(b: &[u8]) -> Option<String> {
    let mut pos = 12;
    let service = "_wled._tcp.local";
    for _ in 0..u16::from_be_bytes(b.get(4..6)?.try_into().ok()?) {
        pos = name(b, pos)?.1 + 4
    }
    while pos < b.len() {
        let (owner, i) = name(b, pos)?;
        let r = b.get(i..i + 10)?;
        pos = i + 10 + u16::from_be_bytes([r[8], r[9]]) as usize;
        if pos > b.len() {
            return None;
        }
        if r[..2] == [0, 12] && r[4..8] != [0; 4] && owner.eq_ignore_ascii_case(service) {
            let target = name(b, i + 10)?.0;
            if target
                .to_ascii_lowercase()
                .ends_with(&format!(".{service}"))
            {
                return Some(target[..target.len() - service.len() - 1].into());
            }
        }
    }
    None
}
pub async fn discover() -> Result<V, String> {
    let socket = tokio::net::UdpSocket::bind("0.0.0.0:0")
        .await
        .map_err(|e| e.to_string())?;
    socket
        .send_to(
            b"\0\0\0\0\0\x01\0\0\0\0\0\0\x05_wled\x04_tcp\x05local\0\0\x0c\0\x01",
            "224.0.0.251:5353",
        )
        .await
        .map_err(|e| e.to_string())?;
    let mut devices = std::collections::BTreeMap::new();
    let mut buf = [0; 8192];
    let end = tokio::time::Instant::now() + Duration::from_secs(3);
    while let Ok(Ok((size, addr))) = tokio::time::timeout_at(end, socket.recv_from(&mut buf)).await
    {
        let ip = addr.ip().to_string();
        if addr.port() == 5353 && private(&ip) && devices.len() < 64 {
            if let Some(label) = instance(&buf[..size]) {
                devices.insert(ip, label);
            }
        }
    }
    Ok(
        json!({"devices":devices.into_iter().map(|(ip,name)|json!({"address":ip,"name":name})).collect::<Vec<_>>()}),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn health_history() {
        let mut h = Health::default();
        h.record(
            10,
            &json!({"uptime":210,"wifi":{"rssi":-52,"ssid":"private"}}),
            true,
        );
        h.record(4000, &V::Null, false);
        h.record(48, &json!({"uptime":4,"wifi":{"rssi":-77}}), true);
        let v = h.snapshot(&V::Null);
        assert_eq!(v["gaps"], 1);
        assert_eq!(v["misses"], 1);
        assert_eq!(v["restarts"], 1);
        assert_eq!(v["device"]["rssi"], -77);
        assert!(!v.to_string().contains("private"));
        for i in 0..70 {
            h.record(i, &V::Null, true)
        }
        assert_eq!(h.points.len(), 60);
        assert_eq!(h.snapshot(&V::Null)["jitter"], 1)
    }
    #[test]
    fn compressed_mdns() {
        let b=b"\0\0\x84\0\0\0\0\x01\0\0\0\0\x05_wled\x04_tcp\x05local\0\0\x0c\0\x01\0\0\0\x78\0\x07\x04Desk\xc0\x0c";
        assert_eq!(instance(b).as_deref(), Some("Desk"));
        for i in 0..b.len() {
            assert_eq!(instance(&b[..i]), None)
        }
    }
}
