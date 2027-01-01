use axum::{
    body::{Body, Bytes},
    extract::{State, WebSocketUpgrade},
    http::{Request, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value as V};
use std::future::IntoFuture;
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::sync::{mpsc, watch};
mod capture;
mod config;
mod mqtt;
mod network;
mod routes;
mod wled;
use config::{plan, Config};
type Shared = Arc<Mutex<App>>;
fn n(v: &V, k: &str) -> u64 {
    v[k].as_u64().unwrap_or(0)
}
fn strv(v: &V) -> &str {
    v.as_str().unwrap_or_default()
}
fn private(s: &str) -> bool {
    s.parse::<std::net::Ipv4Addr>()
        .is_ok_and(|a| a.is_private())
}
fn now() -> u64 {
    chrono::Utc::now().timestamp_millis() as u64
}
fn read(p: &str) -> String {
    fs::read_to_string(p).unwrap_or_default()
}
fn json_file(p: &str) -> V {
    serde_json::from_str(&read(p)).unwrap_or(V::Null)
}
fn store(p: &str, value: &str) -> Result<(), String> {
    let tmp = format!("{p}.{}.tmp", std::process::id());
    let mut opts = fs::OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts
        .write(true)
        .create_new(true)
        .open(&tmp)
        .map_err(|e| e.to_string())?;
    let result = file.write_all(value.as_bytes());
    drop(file);
    result.and_then(|_| fs::rename(&tmp, p)).map_err(|e| {
        let _ = fs::remove_file(tmp);
        e.to_string()
    })
}
fn remove(k: &str) {
    let _ = fs::remove_file(format!("runtime/{k}"));
}
fn inventory(s: &str) -> V {
    let parts: Vec<_> = s.split(',').collect();
    if parts.len() >= 3 {
        return json!([{"id":"legacy","name":"Primary","primary":true,"width":parts[0].parse::<usize>().unwrap_or(0),"height":parts[1].parse::<usize>().unwrap_or(0),"hz":parts[2].parse::<usize>().unwrap_or(0),"hdr":parts.get(3).unwrap_or(&"unsupported")}]);
    }
    let x: V = serde_json::from_slice(&STANDARD.decode(s).unwrap_or_default()).unwrap_or_default();
    if x.as_array().is_some_and(|a| {
        a.iter().all(|d| {
            n(d, "width") > 0
                && n(d, "height") > 0
                && !strv(&d["id"]).is_empty()
                && strv(&d["id"])
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
    }) {
        x
    } else {
        V::Null
    }
}
struct App {
    root: PathBuf,
    host: String,
    prefix: String,
    helper: String,
    cfg: Config,
    displays: V,
    display: V,
    preferred: String,
    enabled: bool,
    status: String,
    message: String,
    power: String,
    manual: bool,
    output: bool,
    off: bool,
    misses: u32,
    source: u64,
    browser: Option<u64>,
    shared_size: V,
    chrome: watch::Sender<V>,
    job: Option<capture::Job>,
    retry: u64,
    hdr_failed: bool,
    edges: watch::Sender<String>,
    strip: watch::Sender<String>,
    rates: [usize; 2],
    health: wled::Health,
    mqtt: String,
    client: reqwest::Client,
    serial: Arc<tokio::sync::Mutex<()>>,
    epoch: u64,
    probe: u64,
    route: V,
    next_ports: u64,
    dual: bool,
    state_only: bool,
    next_check: u64,
    checking: bool,
}
impl App {
    fn log(&self, line: &str) {
        let log = read("runtime/supervisor.log");
        let mut lines: Vec<_> = log.lines().rev().take(63).collect();
        lines.reverse();
        let _ = store(
            "runtime/supervisor.log",
            &format!(
                "{}{} {}\n",
                if lines.is_empty() {
                    String::new()
                } else {
                    lines.join("\n") + "\n"
                },
                chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
                line.split_whitespace().collect::<Vec<_>>().join(" ")
            ),
        );
    }
    fn select(&mut self) {
        let ds = self.displays.as_array();
        let next = ds
            .and_then(|a| {
                if self.preferred == "primary" {
                    a.iter().find(|d| d["primary"] == true).or(a.first())
                } else {
                    a.iter().find(|d| d["id"] == self.preferred)
                }
            })
            .cloned()
            .unwrap_or_default();
        if next != self.display {
            self.display = next;
            self.hdr_failed = false;
            if self.browser.is_none() && plan(&self.cfg.v)["picture"] == true {
                self.close_job();
                self.retry = 0
            }
        }
    }
    fn live(&self) -> V {
        let mut controls = json!({"SendHz":self.cfg.v["SendHz"]});
        for (_, key, _) in mqtt::CONTROLS {
            controls[key] = self.cfg.v[key].clone()
        }
        let text = if self.job.is_some() {
            let rate = read("runtime/rate.txt");
            if rate.is_empty() {
                "Starting capture".to_string()
            } else {
                rate
            }
        } else {
            self.message.clone()
        };
        let mut health = self.health.snapshot(&self.cfg.v["Wled"]);
        let network = if self.route.is_null() {
            V::Null
        } else {
            json!({"label":self.route["label"],"name":"ESP32","ip":self.route["ip"]})
        };
        health["network"] = network.clone();
        health["dual"] = self.dual.into();
        health["preference"] = self.cfg.v["NetworkInterface"].clone();
        let active = if !self.output || self.cfg.v["Sync"] != true || self.job.is_none() {
            V::Null
        } else if self.cfg.ports.is_null() {
            network.clone()
        } else {
            let confirmed = json_file("runtime/active-route");
            if confirmed == self.route["ip"] {
                network
            } else {
                V::Null
            }
        };
        json!({"network":active,"state":self.status,"stdout":text,"powerStatus":self.power,"canTryOutput":self.cfg.v["NetworkInterface"]=="auto"&&self.cfg.ports.is_null()&&self.job.is_some()&&!self.off&&!self.output&&self.misses>0&&self.cfg.v["Sync"]==true,"unconfirmed":self.manual,"source":if self.browser.is_some(){"chrome"}else{"mac"},"display":self.display,"displays":self.displays,"preferred":self.preferred,"sharedSize":self.shared_size,"maxFPS":self.cfg.max(),"controls":controls,"mqtt":self.mqtt,"hdrFallback":self.hdr_failed&&self.wants_hdr(),"health":health})
    }
    fn change(&mut self, cfg: Config) -> Result<(), String> {
        cfg.save()?;
        let before = self.key();
        let old = std::mem::replace(&mut self.cfg, cfg);
        if self.cfg.v["Sync"] == false {
            remove("calibration")
        }
        if old.v["Wled"] != self.cfg.v["Wled"] {
            self.next_ports = 0;
            self.dual = false;
        }
        if old.ports != self.cfg.ports
            || ["Wled", "NetworkInterface"]
                .iter()
                .any(|k| old.v[*k] != self.cfg.v[*k])
        {
            self.reset();
            self.health = Default::default();
            self.probe = 0;
            self.state_only = false;
        }
        if before != self.key() {
            self.hdr_failed = false;
            remove("calibration");
            if let Err(e) = self.switch_input() {
                self.log(&format!("Capture switch failed, restarting session: {e}"));
                self.close_job();
            }
            self.retry = 0
        }
        self.chrome.send_replace(plan(&self.cfg.v));
        Ok(())
    }
}
async fn update(app: &Shared, patch: V, remote: bool) -> Result<V, String> {
    let lock = app.lock().unwrap().serial.clone();
    let _guard = lock.lock().await;
    let (old, client) = {
        let s = app.lock().unwrap();
        if remote && s.cfg.v["HaButtons"] != true {
            return Err("MQTT controls disabled".into());
        }
        (s.cfg.v["Wled"].clone(), s.client.clone())
    };
    let ip = strv(&patch["Wled"]);
    let switch = patch.get("Wled").is_some() && patch["Wled"] != old;
    let count = if switch && private(ip) {
        Some(n(&wled::info(&client, ip).await?["leds"], "count"))
    } else {
        None
    };
    let result = {
        let mut s = app.lock().unwrap();
        let mut cfg = s.cfg.clone();
        cfg.apply(&patch, count)?;
        s.change(cfg)?;
        s.cfg.v.clone()
    };
    if switch {
        wled::restore(app, strv(&old)).await
    }
    Ok(result)
}
pub async fn run(args: &[String]) -> Result<(), Box<dyn std::error::Error>> {
    let root = std::env::current_exe()?.parent().unwrap().to_owned();
    let helper = args.get(2).ok_or("Missing capture host")?.clone();
    let displays = inventory(args.get(3).map(String::as_str).unwrap_or(""));
    fs::create_dir_all("runtime")?;
    let meta = fs::symlink_metadata("runtime")?;
    if !meta.is_dir() || meta.is_symlink() {
        return Err("Invalid runtime directory".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions("runtime", fs::Permissions::from_mode(0o700))?;
    }
    let fields = serde_json::from_slice(&fs::read(root.join("controls.json"))?)?;
    let old = if Path::new("config.json").exists() {
        serde_json::from_slice(&fs::read("config.json")?)?
    } else {
        json!({})
    };
    let cfg = Config::load(fields, old);
    cfg.save()?;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    let host = listener.local_addr()?.to_string();
    let mut bytes = [0; 24];
    getrandom::fill(&mut bytes).map_err(|_| "Random source unavailable")?;
    let prefix = format!(
        "/{}/",
        bytes.iter().map(|b| format!("{b:02x}")).collect::<String>()
    );
    let url = format!("http://{host}{prefix}ui");
    let preferred = read("display.id").trim().to_string();
    let mut s = App {
        root,
        host,
        prefix,
        helper,
        chrome: watch::channel(plan(&cfg.v)).0,
        cfg,
        displays,
        display: V::Null,
        preferred: if preferred.is_empty() {
            "primary".into()
        } else {
            preferred
        },
        enabled: true,
        status: "waiting".into(),
        message: String::new(),
        power: String::new(),
        manual: false,
        output: false,
        off: false,
        misses: 0,
        source: 0,
        browser: None,
        shared_size: V::Null,
        job: None,
        retry: 0,
        hdr_failed: false,
        edges: watch::channel("null".into()).0,
        strip: watch::channel("null".into()).0,
        rates: [0; 2],
        health: Default::default(),
        mqtt: "Off".into(),
        client: reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(4))
            .build()?,
        serial: Default::default(),
        epoch: 0,
        probe: 0,
        route: V::Null,
        next_ports: 0,
        dual: false,
        state_only: false,
        next_check: 0,
        checking: false,
    };
    s.reset();
    s.select();
    let app = Arc::new(Mutex::new(s));
    let (quit, done) = tokio::sync::oneshot::channel();
    let input = app.clone();
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines().map_while(Result::ok) {
            let ds = inventory(&line);
            if ds.is_array() {
                let mut s = input.lock().unwrap();
                s.displays = ds;
                s.select()
            }
        }
        let _ = quit.send(());
    });
    let router = axum::Router::new()
        .fallback(routes::handle)
        .with_state(app.clone());
    tokio::spawn(capture::supervise(app.clone()));
    tokio::spawn(mqtt::run(app.clone()));
    let startup = app.clone();
    tokio::spawn(async move {
        let ips = startup.lock().unwrap().cfg.saved.clone();
        if let Some(map) = ips.as_object() {
            for ip in map.keys() {
                wled::restore(&startup, ip).await
            }
        }
    });
    println!("{url}");
    std::io::stdout().flush()?;
    tokio::select! {r=axum::serve(listener,router).into_future()=>r?,_=done=>(),_=tokio::signal::ctrl_c()=>()}
    let mut s = app.lock().unwrap();
    s.enabled = false;
    s.reset();
    Ok(())
}

// The HTTP integration harness copies this test binary next to a synthetic
// capture helper. It never ships with the desktop application.
#[cfg(all(test, unix))]
#[test]
#[ignore]
fn fixture() {
    let helper = std::env::var("STUDIO_TEST_HELPER").unwrap();
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap()
        .block_on(run(&[
            String::new(),
            "--server".into(),
            helper,
            "320,180,60,unsupported".into(),
        ]))
        .unwrap()
}
