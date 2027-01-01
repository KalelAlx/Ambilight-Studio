use super::*;
use axum::{
    extract::FromRequestParts,
    response::{sse::Event, Sse},
};
use futures_util::StreamExt;

fn error(code: StatusCode, text: &str) -> Response {
    (code, Json(json!({"error":text}))).into_response()
}
fn preview(s: &App) -> V {
    if s.job.is_none() {
        return json!({"rgb":""});
    }
    let path = "runtime/preview.b64";
    let age = fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.elapsed().ok())
        .map(|d| d.as_millis())
        .unwrap_or(9999);
    let text = read(path);
    let mut lines = text.lines();
    let rgb = lines.next().unwrap_or("");
    let mut result = json!({"rgb":if age<=3000&&rgb.len()==192&&STANDARD.decode(rgb).is_ok(){rgb}else{""},"bands":null});
    if age <= 1000 {
        let triple = |line: &str| {
            line.split(',')
                .filter_map(|x| x.parse::<u64>().ok())
                .collect::<Vec<_>>()
        };
        let bands = triple(lines.next().unwrap_or(""));
        if bands.len() == 3 && bands.iter().all(|&n| n <= 255) {
            result["bands"] = json!(bands);
            let x = triple(lines.next().unwrap_or(""));
            if x.len() == 3 && x[1] <= 1000 && x[2] <= 100 {
                result["meter"] = json!({"id":x[0].to_string(),"rms":x[1],"rise":x[2]})
            }
        }
    }
    result
}
fn calibrate(s: &App, data: &V) -> Result<V, String> {
    let step = data["step"].as_u64().ok_or("Invalid calibration")?;
    if step == 0 {
        remove("calibration");
        return Ok(json!({"ok":true}));
    }
    if s.job.is_none() || !s.output {
        return Err("Connect and turn on WLED before calibration".into());
    }
    if s.cfg.v["Sync"] != true {
        return Err("Enable Sync output before calibration".into());
    }
    let max = if step == 8 { 150 } else { 225 };
    let mut limits = vec![(0, max), (0, max), (0, max), (50, 250), (0, 200)];
    if step == 7 {
        limits.extend([(100, 1000), (0, 2)])
    }
    let mut values = if step >= 9 {
        vec![100; 5]
    } else {
        serde_json::from_value::<Vec<u64>>(data["values"].clone())
            .map_err(|_| "Invalid calibration")?
    };
    if step > 10
        || limits.len() != values.len()
        || values
            .iter()
            .zip(limits)
            .any(|(v, (a, b))| *v < a || *v > b)
    {
        return Err("Invalid calibration".into());
    }
    if let Some(layout) = data.get("layout") {
        let a = serde_json::from_value::<[u64; 8]>(layout.clone())
            .map_err(|_| "Invalid strip layout")?;
        if step != 8
            || a.iter()
                .zip([4096, 4096, 4096, 4096, 15, 3, 1, 4095])
                .any(|(x, m)| *x > m)
            || a[..4].iter().sum::<u64>() > 4096
            || !(0..4).any(|i| a[i] > 0 && a[4] & (1 << i) != 0)
        {
            return Err("Invalid strip layout".into());
        }
        values.extend(a);
    }
    let until = now() + if step >= 9 { 60000 } else { 15000 };
    store(
        "runtime/calibration",
        &format!(
            "{until} {step} {}",
            values
                .iter()
                .map(u64::to_string)
                .collect::<Vec<_>>()
                .join(" ")
        ),
    )?;
    if step >= 9 && data["reference"] == true {
        if s.display.is_null() {
            return Err("Display unavailable".into());
        }
        println!("chart {}", strv(&s.display["id"]));
        let _ = std::io::stdout().flush();
        return Ok(json!({"ok":true,"reference":true}));
    }
    Ok(json!({"ok":true}))
}
async fn route(app: Shared, sub: &str, method: &str, body: V, tag: &str) -> Result<V, String> {
    match (method, sub) {
        ("POST", "settings") => Ok(json!({"values":update(&app,body,false).await?})),
        ("POST", "discover") => wled::discover().await,
        ("POST", "wled-probe") => wled::probe(&app, strv(&body["address"])).await,
        _ => {
            let mut s = app.lock().unwrap();
            match (method, sub) {
                ("GET", "settings") => {
                    let mut fields = s.cfg.fields.clone();
                    for f in fields.as_array_mut().unwrap() {
                        if f["key"] == "SendHz" {
                            f["max"] = s.cfg.max().into()
                        }
                    }
                    let manifest: V = serde_json::from_slice(
                        &fs::read(s.root.join("manifest.json")).unwrap_or_default(),
                    )
                    .unwrap_or_default();
                    Ok(json!({"version":manifest["version"],"fields":fields,"values":s.cfg.v}))
                }
                ("GET", "preview") => Ok(preview(&s)),
                ("GET", "live") => Ok(s.live()),
                ("GET", "interruptions") => {
                    let mut events = read("runtime/supervisor.log")
                        .lines()
                        .map(String::from)
                        .chain(
                            read("runtime/capture-lifecycle.txt")
                                .lines()
                                .map(String::from),
                        )
                        .collect::<Vec<_>>();
                    events.sort();
                    events.reverse();
                    Ok(json!({"events":events}))
                }
                ("GET", "update-status") | ("POST", "update-install") => {
                    let v = json_file("runtime/update-status.json");
                    let current = strv(&v["current"]);
                    let available = strv(&v["tag"]);
                    let phase = v["phase"].as_str().unwrap_or("ready");
                    if method == "POST" {
                        if cfg!(windows)
                            || tag.is_empty()
                            || tag != available
                            || phase == "installing"
                        {
                            return Err("Update unavailable or already installing".into());
                        }
                        store("runtime/update-install.request", tag)?;
                        return Ok(json!({"ok":true,"tag":tag}));
                    }
                    Ok(
                        json!({"supported":!cfg!(windows),"phase":phase,"tag":available,"current":current,"available":!available.is_empty(),"url":(!available.is_empty()).then(||format!("https://github.com/KalelAlx/Ambilight-Studio/releases/tag/{available}"))}),
                    )
                }
                ("POST", "simple-pill") => {
                    println!("simple-pill");
                    std::io::stdout().flush().map_err(|e| e.to_string())?;
                    Ok(json!({"ok":true}))
                }
                ("POST", "capture-action") => s.action(strv(&body["action"])),
                ("POST", "calibrate") => calibrate(&s, &body),
                ("POST", p) if p.starts_with("native-display/") => {
                    let id = &p[15..];
                    if id != "primary"
                        && !s
                            .displays
                            .as_array()
                            .is_some_and(|a| a.iter().any(|d| d["id"] == id))
                    {
                        return Err("Display disconnected".into());
                    }
                    store("display.id", id)?;
                    s.preferred = id.into();
                    s.select();
                    Ok(json!({"ok":true}))
                }
                _ => Err("Unknown route".into()),
            }
        }
    }
}
pub async fn handle(State(app): State<Shared>, req: Request<Body>) -> Response {
    let (mut parts, body) = req.into_parts();
    let method = parts.method.as_str().to_owned();
    let (host, prefix) = {
        let s = app.lock().unwrap();
        (s.host.clone(), s.prefix.clone())
    };
    let Some(sub) = parts.uri.path().strip_prefix(&prefix).map(str::to_owned) else {
        return StatusCode::FORBIDDEN.into_response();
    };
    let origin = parts.headers.get("origin");
    if !parts.headers.get("host").is_some_and(|h| h == &host)
        || origin.is_some_and(|h| h != &format!("http://{host}"))
        || sub == "share" && origin.is_none()
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    if method == "GET" {
        if sub == "share" {
            return match WebSocketUpgrade::from_request_parts(&mut parts, &()).await {
                Ok(ws) => ws
                    .max_message_size(12 + 4 * 8192 * 48 * 3 / 2)
                    .max_frame_size(12 + 4 * 8192 * 48 * 3 / 2)
                    .on_upgrade(move |socket| capture::share(app, socket)),
                Err(e) => e.into_response(),
            };
        }
        let s = app.lock().unwrap();
        if matches!(sub.as_str(), "edge-preview" | "strip-preview") {
            let rx = if sub == "edge-preview" {
                s.edges.subscribe()
            } else {
                s.strip.subscribe()
            };
            let stream = tokio_stream::wrappers::WatchStream::new(rx)
                .map(|x| Ok::<_, std::convert::Infallible>(Event::default().data(x)));
            return (
                [
                    ("cache-control", "no-store"),
                    ("cross-origin-resource-policy", "same-origin"),
                ],
                Sse::new(stream),
            )
                .into_response();
        }
        if matches!(
            sub.as_str(),
            "ui" | "favicon.png" | "chrome.js" | "processor.js" | "desk.js"
        ) {
            let name = if sub == "ui" { "panel.html" } else { &sub };
            let Ok(mut bytes) = fs::read(s.root.join(name)) else {
                return StatusCode::NOT_FOUND.into_response();
            };
            let mime = match sub.as_str() {
                "ui" => {
                    bytes = String::from_utf8_lossy(&bytes)
                        .replacen(
                            "data-palette=\"studio\"",
                            &format!("data-palette=\"{}\"", strv(&s.cfg.v["Theme"])),
                            1,
                        )
                        .into_bytes();
                    "text/html; charset=utf-8"
                }
                "favicon.png" => "image/png",
                _ => "application/javascript",
            };
            return (
                [("content-type", mime), ("cache-control", "no-store")],
                bytes,
            )
                .into_response();
        }
    }
    let max = match sub.as_str() {
        "settings" => 32768,
        "wled-probe" => 4096,
        "calibrate" => 512,
        _ => 128,
    };
    let Ok(data) = axum::body::to_bytes(body, max).await else {
        return error(StatusCode::PAYLOAD_TOO_LARGE, "Request too large");
    };
    let tag = parts
        .headers
        .get("x-studio-version")
        .and_then(|h| h.to_str().ok())
        .unwrap_or("");
    let value = serde_json::from_slice(&data).unwrap_or_default();
    match route(app, &sub, &method, value, tag).await {
        Ok(v) => ([("cache-control", "no-store")], Json(v)).into_response(),
        Err(e) => error(
            if e == "Unknown route" {
                StatusCode::NOT_FOUND
            } else if sub == "update-install" || sub.starts_with("native-display/") {
                StatusCode::CONFLICT
            } else {
                StatusCode::BAD_REQUEST
            },
            &e,
        ),
    }
}
