use super::*;
use axum::extract::ws::{Message, WebSocket};
use futures_util::StreamExt;
use std::io::{self, Read};
use std::process::{Child, ChildStdin, Command, Stdio};

// Never splice a partial NV12 or PCM record into the next helper's stream.
fn relay(mut src: impl Read, dst: &Mutex<impl Write>) -> io::Result<()> {
    let mut buf = vec![0; 12];
    loop {
        src.read_exact(&mut buf[..4])?;
        let (start, size) = if buf[..4] == [0; 4] {
            (4, 1924)
        } else if buf[..4] == [255; 4] {
            (4, 28)
        } else {
            src.read_exact(&mut buf[4..8])?;
            // The optional coordinates precede NV12. Never validate against
            // the previous record's pixels in the reusable buffer.
            let start = if buf[7] & 0x40 != 0 {
                src.read_exact(&mut buf[8..12])?;
                12
            } else {
                8
            };
            (
                start,
                video_size(&buf[..start]).ok_or(io::ErrorKind::InvalidData)?,
            )
        };
        if buf.len() < size {
            buf.resize(size, 0);
        }
        src.read_exact(&mut buf[start..size])?;
        dst.lock().unwrap().write_all(&buf[..size])?;
    }
}

fn pipe_capture(child: &mut Child, dst: Arc<Mutex<ChildStdin>>) -> std::thread::JoinHandle<()> {
    let src = child.stdout.take().unwrap();
    std::thread::spawn(move || {
        if let Err(e) = relay(src, &dst) {
            if e.kind() != io::ErrorKind::UnexpectedEof {
                eprintln!("Capture relay stopped: {e}");
            }
        }
    })
}

pub struct Job {
    engine: Child,
    pipe: Option<Arc<Mutex<ChildStdin>>>,
    reader: Option<std::thread::JoinHandle<()>>,
    capture: Option<Child>,
    input: Option<mpsc::Sender<Bytes>>,
    hdr: bool,
    started: Instant,
    diagnostic: Arc<Mutex<String>>,
}
impl Drop for Job {
    fn drop(&mut self) {
        for p in self
            .capture
            .iter_mut()
            .chain(std::iter::once(&mut self.engine))
        {
            let _ = p.kill();
            let _ = p.wait();
        }
    }
}
fn process(path: impl AsRef<Path>) -> Command {
    let mut cmd = Command::new(path.as_ref());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    cmd
}
impl App {
    pub fn wants_hdr(&self) -> bool {
        let v = &self.cfg.v;
        self.browser.is_none()
            && plan(v)["picture"] == true
            && matches!(strv(&self.display["hdr"]), "edr" | "sdr")
            && (v["Hdr"] == "on" || v["Hdr"] == "auto" && self.display["hdr"] == "edr")
    }
    pub fn key(&self) -> V {
        let v = &self.cfg.v;
        let hdr = self
            .wants_hdr()
            .then(|| json!([v["Reference"], v["HdrCurve"]]));
        // Reset strip coordinates even when a static desktop emits no frames.
        json!([hdr, plan(v), v["Wled"],v["Bars"]])
    }
    pub fn close_job(&mut self) {
        self.job = None;
        self.edges.send_replace("null".into());
        self.strip.send_replace("null".into());
        self.rates = [0; 2];
        for f in [
            "active-route",
            "strip-fps",
            "preview-fps",
            "preview.b64",
            "rate.txt",
            "calibration",
        ] {
            remove(f)
        }
    }
    pub fn reset(&mut self) {
        self.epoch += 1;
        self.checking = false;
        self.next_check = 0;
        self.close_job();
        self.route = V::Null;
        remove("output-target");
        remove("capture-heartbeat");
        self.misses = 0;
        self.off = false;
        self.output = false;
        self.manual = false;
        self.power.clear();
        self.status = "stopped".into();
        self.message = "Capture stopped".into()
    }
    pub fn action(&mut self, a: &str) -> Result<V, String> {
        match a {
            "try-output" => {
                if self.cfg.v["NetworkInterface"] != "auto" || !self.cfg.ports.is_null()
                    || self.job.is_none()
                    || self.off
                    || self.output
                    || self.misses == 0
                    || self.cfg.v["Sync"] != true
                {
                    return Err("The controller state changed. Check its status.".into());
                }
                store("runtime/output-target", strv(&self.cfg.v["Wled"]))?;
                self.output = true;
                self.manual = true;
                self.status = "running".into();
                self.power = "Sending directly · WLED power unconfirmed".into();
                self.log("Manual output requested while WLED status was unavailable")
            }
            "start" | "stop" | "restart" | "mac" => {
                self.hdr_failed = false;
                self.retry = 0;
                self.enabled = a != "stop";
                if !self.enabled || a == "mac" {
                    self.browser = None;
                    self.shared_size = V::Null;
                    self.chrome.send_replace(plan(&self.cfg.v));
                }
                if a == "mac" && self.job.is_some() {
                    self.close_job()
                } else {
                    self.reset()
                }
                if self.enabled {
                    self.status = "waiting".into()
                }
            }
            _ => return Err("Unknown action".into()),
        }
        Ok(json!({"ok":true,"state":self.status}))
    }
    fn helper_process(&self, p: &V, hdr: bool) -> io::Result<Child> {
        let v = &self.cfg.v;
        let mut host = process(&self.helper);
        if let Some(id) = self.display["id"]
            .as_str()
            .filter(|x| *x != "legacy" && p["picture"] == true)
        {
            host.env("STUDIO_DISPLAY", id);
        }
        let audio = if p["audio"] == true {
            n(v, "AudioBlend").max(1)
        } else {
            0
        };
        host.stdin(Stdio::piped())
            .arg("--capture")
            .arg(strv(&p["mode"]))
            .arg(audio.to_string())
            .arg(v["CaptureScale"].to_string())
            .arg(v["SendHz"].to_string())
            .arg(p["band"].to_string())
            .arg(p["mask"].to_string())
            .arg(if hdr { "hdr" } else { "sdr" })
            .arg(v["Reference"].to_string())
            .arg(strv(&v["HdrCurve"]))
            .spawn()
    }
    // Keep one renderer, DDP sequence and socket per controller session.
    pub fn switch_input(&mut self) -> io::Result<()> {
        if self.browser.is_some() || self.job.is_none() {
            return Ok(());
        }
        let hdr = self.wants_hdr() && !self.hdr_failed;
        let job = self.job.as_mut().unwrap();
        if let Some(mut child) = job.capture.take() {
            let _ = child.kill();
            child.wait()?;
        }
        // Never block the supervisor waiting for a stalled engine pipe.
        if let Some(reader) = job.reader.take() {
            for _ in 0..20 {
                if reader.is_finished() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(1));
            }
            if !reader.is_finished() || reader.join().is_err() {
                return Err(io::ErrorKind::TimedOut.into());
            }
        }
        let next = plan(&self.cfg.v);
        let mut child = self.helper_process(&next, hdr)?;
        let job = self.job.as_mut().unwrap();
        job.reader = Some(pipe_capture(&mut child, job.pipe.as_ref().unwrap().clone()));
        let err = child.stderr.take().unwrap();
        let note = job.diagnostic.clone();
        note.lock().unwrap().clear();
        std::thread::spawn(move || {
            for line in BufReader::new(err).lines().map_while(Result::ok) {
                *note.lock().unwrap() = line.chars().take(600).collect();
            }
        });
        job.capture = Some(child);
        job.started = Instant::now();
        job.hdr = hdr;
        self.edges.send_replace("null".into());
        self.log(&format!(
            "Capture input switched to {} · output session retained",
            strv(&next["mode"])
        ));
        Ok(())
    }
    fn launch(&mut self, app: &Shared) -> std::io::Result<()> {
        let v = &self.cfg.v;
        let p = plan(v);
        let hdr = !self.hdr_failed && self.wants_hdr();
        store("runtime/capture-heartbeat", "1").map_err(std::io::Error::other)?;
        let mut cmd = process(self.root.join(if cfg!(windows) {
            "studio-engine.exe"
        } else {
            "studio-engine"
        }));
        cmd.args(["--status-dir", "runtime", "--target", strv(&v["Wled"])]);
        if self.cfg.v["NetworkInterface"] != "auto" || !self.cfg.ports.is_null() {
            cmd.args([
                "--ethernet-target",
                strv(&self.cfg.ports["ethernet"]),
                "--wifi-target",
                strv(&self.cfg.ports["wifi"]),
            ]);
        }
        let mut capture = if self.browser.is_none() {
            Some(self.helper_process(&p, hdr)?)
        } else {
            None
        };
        cmd.stdin(Stdio::piped());
        let mut engine = match cmd.spawn() {
            Ok(e) => e,
            Err(e) => {
                if let Some(mut c) = capture {
                    let _ = c.kill();
                    let _ = c.wait();
                }
                return Err(e);
            }
        };
        let pipe = capture
            .as_ref()
            .map(|_| Arc::new(Mutex::new(engine.stdin.take().unwrap())));
        let reader = capture
            .as_mut()
            .map(|child| pipe_capture(child, pipe.as_ref().unwrap().clone()));
        let input = engine.stdin.take().map(|mut stdin| {
            let (tx, mut rx) = mpsc::channel::<Bytes>(6);
            std::thread::spawn(move || {
                while let Some(data) = rx.blocking_recv() {
                    if stdin.write_all(&data).is_err() {
                        break;
                    }
                }
            });
            tx
        });
        let diagnostic = Arc::new(Mutex::new(String::new()));
        for child in capture.iter_mut().chain(std::iter::once(&mut engine)) {
            let err = child.stderr.take().unwrap();
            let note = diagnostic.clone();
            std::thread::spawn(move || {
                for line in BufReader::new(err).lines().map_while(Result::ok) {
                    *note.lock().unwrap() = line.chars().take(600).collect()
                }
            });
        }
        let stdout = engine.stdout.take().unwrap();
        let weak = Arc::downgrade(app);
        let pid = engine.id();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                let Some(app) = weak.upgrade() else { break };
                let mut s = app.lock().unwrap();
                if s.job.as_ref().is_none_or(|j| j.engine.id() != pid) {
                    break;
                }
                if let Some(cmd) = line.strip_prefix('C') {
                    let args: Vec<usize> = cmd
                        .split_whitespace()
                        .filter_map(|v| v.parse().ok())
                        .collect();
                    if let [x, y, w, h] = args[..] {
                        if w > 8192 || h > 8192 || x > w * 46 / 100 || y > h * 46 / 100 {
                            continue;
                        }
                        if s.cfg.v["Bars"]==false && (x!=0 || y!=0) {continue;}
                        if s.browser.is_some() {
                            s.chrome.send_modify(|p| p["crop"] = json!(args));
                        } else if let Some(input) = s
                            .job
                            .as_mut()
                            .and_then(|j| j.capture.as_mut())
                            .and_then(|p| p.stdin.as_mut())
                        {
                            let _ = writeln!(input, "{cmd}");
                        }
                    }
                } else if let Some(event) = line.strip_prefix('!') {
                    s.log(event)
                } else if line.starts_with("S{") && s.strip.receiver_count() > 0 {
                    s.strip.send_replace(line[1..].to_owned());
                } else if line.starts_with('{') && s.edges.receiver_count() > 0 {
                    s.edges.send_replace(line);
                }
            }
        });
        self.job = Some(Job {
            engine,
            pipe,
            reader,
            capture,
            input,
            hdr,
            started: Instant::now(),
            diagnostic,
        });
        self.status = if self.output { "running" } else { "preview" }.into();
        if self.power.is_empty() {
            self.power = format!("Checking WLED at {} · Preview only", strv(&v["Wled"]))
        }
        Ok(())
    }
    fn fail(&mut self, note: String, hdr: bool) {
        let denied = ["declined tcc", "permission denied", "not authorized"]
            .iter()
            .any(|x| note.to_lowercase().contains(x));
        if hdr && !denied {
            self.hdr_failed = true;
            self.log(&format!("HDR unavailable, switching to SDR. {note}"));
            self.close_job();
            return;
        }
        self.reset();
        self.status = "failed".into();
        self.message = note;
        self.log(&self.message);
        self.retry = if denied { u64::MAX } else { now() + 1500 }
    }
    fn tick(&mut self, app: &Shared, heartbeat: bool) {
        if private(strv(&self.cfg.v["Wled"])) && now() >= self.next_ports {
            self.next_ports = now() + 30000;
            tokio::spawn(network::detect(
                app.clone(),
                self.client.clone(),
                strv(&self.cfg.v["Wled"]).to_owned(),
                self.cfg.ports.clone(),
            ));
        }
        if !self.enabled || now() < self.retry {
            return;
        }
        if !self.displays.is_null()
            && self.display.is_null()
            && self.browser.is_none()
            && plan(&self.cfg.v)["picture"] == true
        {
            if self.status != "display-missing" {
                self.reset();
                self.status = "display-missing".into();
                self.message =
                    "Selected display disconnected. Reconnect it or choose a display in Capture."
                        .into()
            }
            return;
        }
        if !private(strv(&self.cfg.v["Wled"])) {
            self.status = "waiting".into();
            return;
        }
        if self.job.is_none() {
            if let Err(e) = self.launch(app) {
                self.fail(e.to_string(), false);
                return;
            }
        }
        if heartbeat {
            let _ = store("runtime/capture-heartbeat", "1");
        }
        let job = self.job.as_mut().unwrap();
        let hdr = job.hdr;
        let stopped = job.reader.as_ref().is_some_and(|r| r.is_finished())
            || job.engine.try_wait().ok().flatten().is_some()
            || job
                .capture
                .as_mut()
                .is_some_and(|c| c.try_wait().ok().flatten().is_some());
        if stopped
            || hdr
                && job.started.elapsed().as_secs() >= 10
                && !read("runtime/rate.txt").contains("HDR EDR")
        {
            let note = job.diagnostic.lock().unwrap().clone();
            let stalled = note.starts_with("Edge pipeline stalled");
            self.fail(
                if !note.is_empty() {
                    note
                } else if stopped {
                    "Capture process stopped".into()
                } else {
                    "No HDR edges received".into()
                },
                hdr && !stalled,
            );
            return;
        }
        for (i, (key, tx)) in [("preview-fps", &self.edges), ("strip-fps", &self.strip)]
            .iter()
            .enumerate()
        {
            let rate = if tx.receiver_count() > 0 && (i == 1 || n(&plan(&self.cfg.v), "mask") > 0) {
                n(&self.cfg.v, "SendHz") as usize
            } else {
                0
            };
            if rate != self.rates[i] {
                if rate == 0 {
                    remove(key);
                    tx.send_replace("null".into());
                } else {
                    let _ = store(&format!("runtime/{key}"), &rate.to_string());
                }
                self.rates[i] = rate
            }
        }
        if !self.checking && now() >= self.next_check {
            self.checking = true;
            self.next_check = now() + 2000;
            tokio::spawn(wled::check(
                app.clone(),
                self.epoch,
                self.client.clone(),
                strv(&self.cfg.v["Wled"]).into(),
                self.state_only,
                strv(&self.cfg.v["NetworkInterface"]).into(),
            ));
        }
    }
}
pub async fn supervise(app: Shared) {
    let mut timer = tokio::time::interval(Duration::from_millis(80));
    let mut i = 0;
    loop {
        timer.tick().await;
        app.lock().unwrap().tick(&app, i == 0);
        i = (i + 1) % 12;
    }
}
fn header(data: &[u8]) -> Option<(usize, usize)> {
    if data.len() < 4 {
        return None;
    }
    let word = |i: usize| u16::from_le_bytes([data[i], data[i + 1]]) as usize;
    let (w, h) = (word(0), word(2));
    if w == 0 {
        return (h == 0 && data.len() == 1924).then_some((0, 0));
    }
    (video_size(data)? == data.len() && word(6) < 32768).then(|| (word(4), word(6) & 15))
}
fn video_size(data: &[u8]) -> Option<usize> {
    let word = |i: usize| u16::from_le_bytes([data[i], data[i + 1]]) as usize;
    if data.len() < 8 {
        return None;
    }
    let (w, h) = (word(0), word(2));
    if w == 0
        || !(128..=8192).contains(&w)
        || !(128..=8192).contains(&h)
        || w * h > 8192 * 4320
        || (w | h) & 1 != 0
    {
        return None;
    }
    let (d, m) = (word(4), word(6) & 0x3fff);
    let extra = if word(6) & 0x4000 != 0 { 4 } else { 0 };
    if extra != 0 && (data.len() < 12 || word(8) > w * 46 / 100 || word(10) > h * 46 / 100) {
        return None;
    }
    let span: usize = [w, h, w, h]
        .iter()
        .enumerate()
        .filter(|(i, _)| m & (1 << i) != 0)
        .map(|(_, x)| x)
        .sum();
    ((1..=48).contains(&d) && (1..=15).contains(&m))
        .then(|| 8 + extra + span * d.next_multiple_of(2) * 3 / 2)
}
pub async fn share(app: Shared, mut socket: WebSocket) {
    let (id, mut config) = {
        let mut s = app.lock().unwrap();
        s.source += 1;
        s.browser = Some(s.source);
        s.shared_size = V::Null;
        s.enabled = true;
        s.retry = 0;
        s.close_job();
        s.chrome.send_replace(plan(&s.cfg.v));
        (s.source, s.chrome.subscribe())
    };
    let mut timer = tokio::time::interval(Duration::from_secs(5));
    timer.tick().await;
    let mut pong = true;
    let mut send = true;
    loop {
        if send {
            if app.lock().unwrap().browser != Some(id) {
                break;
            }
            let text = config.borrow_and_update().to_string();
            if socket.send(Message::Text(text.into())).await.is_err() {
                break;
            }
            send = false
        }
        let msg = tokio::select! {
            _=timer.tick()=>{
                if !pong||socket.send(Message::Ping(Bytes::new())).await.is_err(){break}
                pong=false;continue
            }
            _=config.changed()=>{send=true;continue},
            msg=socket.next()=>msg
        };
        let Some(Ok(msg)) = msg else { break };
        let mut s = app.lock().unwrap();
        if s.browser != Some(id) {
            break;
        }
        match msg {
            Message::Pong(_) => pong = true,
            Message::Ping(_) => (),
            Message::Close(_) => break,
            Message::Text(x) => {
                if x.len() > 96 {
                    break;
                }
                let Ok(v) = serde_json::from_str::<V>(&x) else {
                    break;
                };
                if !["width", "height"]
                    .iter()
                    .all(|k| (1..=32768).contains(&n(&v, k)))
                {
                    break;
                }
                s.shared_size = json!({"width":v["width"],"height":v["height"]});
            }
            Message::Binary(data) => {
                let Some((d, m)) = header(&data) else { break };
                let p = config.borrow();
                if (m == 0 && p["audio"] == true)
                    || (m != 0 && n(&p, "mask") == m as u64 && n(&p, "band") == d as u64)
                {
                    if let Some(tx) = s.job.as_ref().and_then(|j| j.input.as_ref()) {
                        let _ = tx.try_send(data);
                    }
                }
            }
        }
    }
    let _ = socket.send(Message::Close(None)).await;
    let mut s = app.lock().unwrap();
    if s.browser == Some(id) {
        s.browser = None;
        s.enabled = false;
        s.shared_size = V::Null;
        s.reset();
        s.log("Chrome sharing ended")
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn relay_discards_partial_records() {
        let mut video = vec![128; 8 + 320 * 14 * 3 / 2];
        video[..8].copy_from_slice(&[64, 1, 180, 0, 13, 0, 1, 128]);
        let audio = vec![0; 1924];
        let output = Mutex::new(Vec::new());
        let report = vec![255; 28];
        for data in [&video, &audio, &report] {
            for end in [1, 4, 8, data.len() - 1] {
                assert!(relay(&data[..end], &output).is_err());
                assert!(output.lock().unwrap().is_empty());
            }
        }
        let records = [video.clone(), report, audio, video].concat();
        assert!(relay(records.as_slice(), &output).is_err());
        assert_eq!(output.into_inner().unwrap(), records);
    }
    #[test]
    fn relay_reads_fresh_offsets_on_fullscreen_changes() {
        // Old pixel bytes (0x8080) are never valid offsets.
        let mut frame = vec![128; 8 + (320 + 180) * 16 * 3];
        frame[..8].copy_from_slice(&[64, 1, 180, 0, 16, 0, 15, 0]);
        let mut records = frame.clone();
        frame[7] = 64;
        for (x, y) in [(80u16, 0u16), (80, 30), (0, 30), (0, 0)]
            .into_iter()
            .cycle()
            .take(100)
        {
            records.extend_from_slice(&frame[..8]);
            records.extend_from_slice(&x.to_le_bytes());
            records.extend_from_slice(&y.to_le_bytes());
            records.extend_from_slice(&frame[8..]);
            records.extend_from_slice(&[0; 1924]);
        }
        let out = Mutex::new(Vec::new());
        assert_eq!(
            relay(records.as_slice(), &out).unwrap_err().kind(),
            io::ErrorKind::UnexpectedEof
        );
        assert!(out.into_inner().unwrap() == records);
        let mut bad = frame[..8].to_vec();
        bad.extend_from_slice(&[80, 0, 90, 0]);
        let out = Mutex::new(Vec::new());
        assert_eq!(
            relay(bad.as_slice(), &out).unwrap_err().kind(),
            io::ErrorKind::InvalidData
        );
        assert!(out.into_inner().unwrap().is_empty());
    }
    #[test]
    fn chrome_validation() {
        let mut packet = vec![0; 8 + 500 * 14 * 3 / 2];
        packet[..8].copy_from_slice(&[64, 1, 180, 0, 13, 0, 9, 0]);
        assert_eq!(header(&packet), Some((13, 9)));
        packet.push(0);
        assert!(header(&packet).is_none());
        assert_eq!(header(&[0; 1924]), Some((0, 0)));
        assert!(header(&[0; 8]).is_none());
    }
}
