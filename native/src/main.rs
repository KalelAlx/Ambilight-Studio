mod audio;
mod health;
mod layout;
mod pattern;
mod render;
mod sample;
mod wire;
use audio::{meter, Analyzer, Audio};
use base64::{engine::general_purpose::STANDARD, Engine};
use layout::*;
use render::{Curve, Render};
use sample::{Format, Sampler};
use serde_json::{json, Value};
use std::{
    env, fs,
    io::{self, Read, Write},
    net::UdpSocket,
    path::Path,
    sync::{mpsc::sync_channel, Arc, Mutex},
    thread,
    time::{Duration, Instant, SystemTime},
};

struct State {
    cfg: Arc<Value>,
    raw: [u8; 1614],
    video: String,
    frames: u32,
    changes: u32,
    edge_report: Option<(Instant, [u32; 6])>,
    bars: [usize; 4],
    video_at: Option<Instant>,
    sound: Audio,
    audio_at: Option<Instant>,
    sound_on: bool,
    preview: usize,
    immediate: bool,
    ended: bool,
}
fn read_input(
    shared: Arc<Mutex<State>>,
    tx: std::sync::mpsc::SyncSender<String>,
    output: thread::Thread,
) -> io::Result<()> {
    // A slow browser may drop a preview. It must never hold up LED sampling.
    let (frames_tx, frames_rx) = sync_channel::<(Format, Vec<u8>, Vec<[u8; 3]>)>(1);
    let (free_tx, free_rx) = sync_channel(2);
    let control = tx.clone();
    let mut requested = None;
    let mut last_command = Instant::now();
    thread::spawn(move || {
        for (format, data, readings) in frames_rx {
            let mut frame = format.preview(&data);
            frame["samples"] = json!(STANDARD.encode(readings.as_flattened()));
            let _ = tx.try_send(frame.to_string());
            let _ = free_tx.try_send(data);
        }
    });
    let mut input = io::stdin().lock();
    let mut data = vec![];
    let mut analyzer = Analyzer::default();
    let mut sampler = Sampler::default();
    let mut preview = Instant::now();
    let mut header = [0; 4];
    let pair = |h: [u8; 4]| {
        (
            u16::from_le_bytes([h[0], h[1]]) as usize,
            u16::from_le_bytes([h[2], h[3]]) as usize,
        )
    };
    loop {
        input.read_exact(&mut header)?;
        let (w, h) = pair(header);
        if header == [255; 4] {
            let mut report = [0u32; 6];
            for word in &mut report {
                input.read_exact(&mut header)?;
                *word = u32::from_le_bytes(header);
            }
            shared.lock().unwrap().edge_report = Some((Instant::now(), report));
            continue;
        }
        if w == 0 {
            let mut block = [0; 1920];
            input.read_exact(&mut block)?;
            let cfg = {
                let s = shared.lock().unwrap();
                if !s.sound_on {
                    continue;
                }
                s.cfg.clone()
            };
            let sound = analyzer.analyze(&block, &cfg);
            let mut s = shared.lock().unwrap();
            s.sound = sound;
            s.audio_at = Some(Instant::now());
            continue;
        }
        input.read_exact(&mut header)?;
        let (depth, flags) = pair(header);
        let mask = flags & 0x3fff;
        if !(128..=8192).contains(&w)
            || !(128..=8192).contains(&h)
            || w * h > 8192 * 4320
            || (w | h) & 1 != 0
            || !(1..=48).contains(&depth)
            || !(1..=15).contains(&mask)
        {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let offset = if flags & 0x4000 != 0 {
            input.read_exact(&mut header)?;
            let (x, y) = pair(header);
            if x > w * 46 / 100 || y > h * 46 / 100 {
                return Err(io::ErrorKind::InvalidData.into());
            }
            [x, y]
        } else {
            [0, 0]
        };
        let f = Format {
            w,
            h,
            depth,
            mask,
            offset,
        };
        data.resize(f.bytes(), 0);
        input.read_exact(&mut data)?;
        let (cfg, fps) = {
            let s = shared.lock().unwrap();
            (s.cfg.clone(), s.preview)
        };
        let raw = sampler.sample(&cfg, f, &data);
        let desired = sampler.insets();
        if desired == offset {
            requested = None;
        } else if requested != Some((desired, w, h, offset))
            || last_command.elapsed() >= Duration::from_secs(2)
        {
            last_command = Instant::now();
            let [x, y] = desired;
            if control.send(format!("C{x} {y} {w} {h}")).is_ok() {
                requested = Some((desired, w, h, offset));
            }
        }
        let color = if flags > 32767 {
            "HDR EDR mapped to BT.709"
        } else {
            "SDR BT.709"
        };
        {
            let mut s = shared.lock().unwrap();
            s.frames += 1;
            if raw != s.raw {
                s.changes += 1;
            }
            s.video_at = Some(Instant::now());
            s.raw = raw;
            let [x, y] = offset;
            s.bars = [x, y, w, h];
            s.video = format!(
                "{w}x{h} video plane, {} regions, {color}, side inset {:.3} %, top/bottom inset {:.3} %, strip offset {} px, axis offsets {x}/{y} px",
                sample::zones(&cfg),100.*x as f64/w as f64,100.*y as f64/h as f64,x.max(y)
            );
            if s.immediate {
                output.unpark()
            }
        }
        if fps > 0 && Instant::now() >= preview {
            preview = Instant::now() + Duration::from_secs_f64(0.95 / fps as f64);
            let recycled = free_rx.try_recv().unwrap_or_default();
            if let Err(e) = frames_tx.try_send((
                f,
                std::mem::replace(&mut data, recycled),
                sampler.readings.clone(),
            )) {
                data = match e {
                    std::sync::mpsc::TrySendError::Full(item)
                    | std::sync::mpsc::TrySendError::Disconnected(item) => item.1,
                };
            }
        }
    }
}
fn safe(path: &Path) -> bool {
    let Ok(meta) = path.symlink_metadata() else {
        return false;
    };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 1024 != 0 {
            return false;
        }
    }
    !meta.is_symlink()
}
fn read(dir: &Path, key: &str) -> String {
    let p = dir.join(key);
    if !safe(&p) {
        return String::new();
    }
    fs::read_to_string(p).unwrap_or_default()
}
fn write(dir: &Path, key: &str, text: &str) {
    let tmp = dir.join(format!("{key}.{}.tmp", std::process::id()));
    if let Ok(mut file) = fs::File::create_new(&tmp) {
        let ok = file.write_all(text.as_bytes()).is_ok();
        drop(file);
        if !ok || fs::rename(&tmp, dir.join(key)).is_err() {
            let _ = fs::remove_file(tmp);
        }
    }
}
fn config() -> Option<Value> {
    let mut t: Value = serde_json::from_slice(&fs::read("config.json").ok()?).ok()?;
    if !t.is_object() {
        return None;
    }
    for (k, min, max) in [
        ("AudioSensitivity", 25, 300),
        ("AudioBlend", 0, 100),
        ("AudioSmoothing", 0, 500),
    ] {
        if let Some(x) = t[k].as_i64() {
            t[k] = x.clamp(min, max).into()
        }
    }
    for (k, min, max) in [
        ("Depth", 0, 48),
        ("ExtensionDistance", 0, 32),
        ("EdgeDefinition", 0, 100),
        ("Footprint", 0, 16),
        ("LightDiffusion", 0, 100),
        ("Blend", 0, 100),
        ("Glow", 0, 100),
        ("Smooth", 0, 3000),
        ("Gamma", 50, 250),
        ("Brightness", 0, 100),
        ("Saturation", 0, 200),
        ("Reference", 100, 1000),
        ("Black", 0, 40),
        ("Red", 0, 225),
        ("Green", 0, 225),
        ("Blue", 0, 225),
        ("Zones", 4, 512),
    ] {
        if !(min..=max).contains(&t[k].as_u64()?) {
            return None;
        }
    }
    let sizes = counts(&t);
    if sizes.iter().any(|&x| x > 4096)
        || sizes.iter().sum::<usize>() != num(&t, "Leds")
        || !(1..=4096).contains(&num(&t, "Leds"))
        || num(&t, "CornerGap") > 100
        || num(&t, "Offset") > 4095
        || !(5..=60).contains(&num(&t, "SendHz"))
    {
        return None;
    }
    Some(t)
}
fn active(dir: &Path, future: &mut Option<(SystemTime, Instant)>) -> bool {
    let p = dir.join("capture-heartbeat");
    if !safe(dir) || !safe(&p) || !p.is_file() {
        return false;
    }
    let Ok(stamp) = p.metadata().and_then(|m| m.modified()) else {
        return false;
    };
    let age = stamp.elapsed().unwrap_or_else(|_| {
        if future.map(|x| x.0) != Some(stamp) {
            *future = Some((stamp, Instant::now()))
        }
        future.unwrap().1.elapsed()
    });
    age <= Duration::from_secs(8)
}
fn main() -> io::Result<()> {
    let args: Vec<_> = env::args().collect();
    if args.iter().any(|a| a == "--check-output") {
        return smoke();
    }
    let arg = |key: &str| {
        args.windows(2)
            .find(|a| a[0] == key)
            .map(|a| a[1].as_str())
            .unwrap_or("")
    };
    let dir = Path::new(arg("--status-dir"));
    let target = arg("--target");
    let mut future = None;
    if !active(dir, &mut future) {
        return Ok(());
    }
    let mut cfg = Arc::new(config().ok_or(io::ErrorKind::InvalidData)?);
    let mut pixels = map(&cfg);
    let mut curve = Curve::new(&cfg);
    let mut engine = Render::default();
    engine.configure(&cfg, &pixels, 0.);
    let shared = Arc::new(Mutex::new(State {
        cfg: cfg.clone(),
        raw: [0; 1614],
        video: String::new(),
        frames: 0,
        changes: 0,
        edge_report: None,
        bars: [0; 4],
        video_at: None,
        sound: Audio::default(),
        audio_at: None,
        sound_on: true,
        preview: 0,
        immediate: false,
        ended: false,
    }));
    let (tx, rx) = sync_channel::<String>(3);
    thread::spawn(move || {
        let mut out = io::stdout().lock();
        for line in rx {
            if writeln!(out, "{line}").is_err() {
                break;
            }
        }
    });
    let input = shared.clone();
    let previews = tx.clone();
    let output = thread::current();
    thread::spawn(move || {
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            read_input(input.clone(), previews, output.clone())
        }));
        if let Ok(Err(ref e)) = result {
            eprintln!("Capture input ended: {e}");
        }
        if result.is_err() {
            std::process::exit(1);
        }
        input.lock().unwrap().ended = true;
        output.unpark()
    });
    let clock = Instant::now();
    let mut socket = None;
    let mut reported = Value::Null;
    let mut sender = wire::Sender::default();
    let mut refresh = wire::Refresh::default();
    let (mut poll, mut status, mut snapshot, mut strip, mut send) = (0., 0., 0., 0., 0.);
    let mut address = None;
    let mut pattern = None;
    let mut window = Instant::now();
    let mut feed_state = "";
    let mut monitor = health::Monitor::default();
    let mut awaiting = None;
    let mut feeds = inputs(&pixels);
    let mut fps = 0;
    loop {
        let now = clock.elapsed().as_secs_f64() * 1000.;
        if now >= poll {
            if !active(dir, &mut future) {
                break;
            }
            poll = now + 200.;
            if let Some(t) = config().filter(|v| v != cfg.as_ref()) {
                cfg = Arc::new(t);
                pixels = map(&cfg);
                curve = Curve::new(&cfg);
                let next = inputs(&pixels);
                if feeds.0 != next.0 {
                    awaiting = Some(Instant::now());
                }
                feeds = next;
                engine.configure(&cfg, &pixels, now);
            }
            let gate = read(dir, "output-target");
            let ports = &cfg["controllerPorts"];
            address = if ports.is_object() && target == text(&cfg, "Wled") {
                let mode = text(&cfg, "NetworkInterface");
                let ethernet =
                    wire::destination(text(ports, "ethernet"), arg("--ethernet-target"), &gate);
                let wifi = wire::destination(text(ports, "wifi"), arg("--wifi-target"), &gate);
                match mode {
                    "ethernet" => ethernet,
                    "wifi" => wifi,
                    _ => ethernet.or(wifi),
                }
            } else {
                wire::destination(text(&cfg, "Wled"), target, &gate)
            };
            pattern = pattern::calibration(&read(dir, "calibration"), &cfg);
            let rate = |k| read(dir, k).trim().parse::<usize>().unwrap_or(0).min(120);
            fps = rate("strip-fps");
            let mut s = shared.lock().unwrap();
            s.cfg = cfg.clone();
            s.preview = rate("preview-fps");
            let (_, solo, mixed) = feeds;
            s.sound_on = solo || mixed && num(&cfg, "AudioBlend") > 0;
            s.immediate = cfg["ImmediatePicture"] == true;
        }
        let (raw, sound, audio_on, ready, video_gap, bars) = {
            let mut s = shared.lock().unwrap();
            if s.ended {
                break;
            }
            let audio = if s.audio_at.is_some_and(|a| a.elapsed().as_millis() < 350) {
                s.sound
            } else {
                Audio::default()
            };
            let picture = feeds.0;
            if let Some(start) = awaiting {
                let last = if picture { s.video_at } else { s.audio_at };
                if last.is_some_and(|at| at >= start)
                    || start.elapsed() >= Duration::from_millis(750)
                {
                    awaiting = None;
                }
            }
            let report = s.edge_report.filter(|(at, _)| at.elapsed() < Duration::from_millis(2500));
            let quiet = report.is_some_and(|(_, [_, incoming, _, _, invalid, sent])| {
                incoming == 0 && invalid == 0 && sent == 0
            });
            if now >= status {
                let dt = window.elapsed().as_secs_f64().max(0.001);
                window = Instant::now();
                let frames = std::mem::take(&mut s.frames);
                let changes = std::mem::take(&mut s.changes);
                let mut rates = String::new();
                if picture {
                    rates = format!(", capture {:.1}/s, changed {:.1}/s", frames as f64 / dt, changes as f64 / dt);
                    if let Some((_, [ms, incoming, idle, dropped, invalid, sent])) = report {
                        let scale = 1000. / ms.max(1) as f64;
                        let state = if sent > 0 {
                            "receiving"
                        } else if incoming > 0 {
                            "waiting for complete edge set"
                        } else if invalid > 0 {
                            "incomplete callbacks"
                        } else if idle > 0 {
                            "idle"
                        } else {
                            "no callbacks"
                        };
                        if state != feed_state {
                            if tx.try_send(format!("!Edge input {state} · incoming {incoming}, idle {idle}, invalid {invalid}, emitted {sent}")).is_ok() {
                                feed_state = state;
                            }
                        }
                        rates.push_str(&format!(", {state}, incoming {:.1} fps (busiest edge), dropped {:.1}/s (worst edge), idle callbacks {idle}, invalid {invalid}", incoming as f64 * scale, dropped as f64 * scale));
                    }
                }
                let video = if picture {
                    s.video.as_str()
                } else {
                    "Mac audio sync active"
                };
                let audio_text = if s.sound_on {
                    audio.status()
                } else {
                    "audio off".into()
                };
                write(
                    dir,
                    "rate.txt",
                    &format!("{video}{rates}, {audio_text}{}", monitor.motion),
                );
                status = now + 1000.;
            }
            (
                s.raw,
                audio,
                s.sound_on,
                cfg["Sync"] != false && (pattern.is_some() || !picture || !s.video.is_empty()),
                picture && !quiet && s.video_at.is_none_or(|v| v.elapsed().as_millis() > 250),
                if picture { s.bars } else { [0; 4] },
            )
        };
        // Hold the last frame briefly during input startup. The normal power,
        // pause and calibration gates still apply on every output tick.
        if awaiting.is_none() || cfg["Sync"] == false || num(&cfg, "Brightness") == 0 {
            engine.draw(&cfg, &curve, &pixels, &raw, sound, now);
        }
        let bytes = pattern.as_ref().unwrap_or(&engine.pixels);
        let period = 1000. / val(&cfg, "SendHz");
        let watch = pattern.is_none() && cfg["Sync"] != false;
        monitor.check(
            &tx,
            watch && video_gap,
            watch && audio_on && sound.id == 0,
            watch && ready && address.is_some() && bytes.iter().all(|x| *x == 0),
        );
        if !ready || address.is_none() {
            refresh.reset();
            monitor.idle()
        }
        if (!ready || address.is_none()) && !reported.is_null() {
            write(dir, "active-route", "null");
            reported = Value::Null;
        }
        if now >= send {
            if let Some(ip) = address.filter(|_| ready) {
                if socket.is_none() {
                    socket = Some(UdpSocket::bind("0.0.0.0:0")?);
                }
                let raw = cfg["Protocol"] == "dnrgb";
                if refresh.due(ip, raw, bytes, now) {
                    let result = sender.send(socket.as_ref().unwrap(), ip, raw, bytes);
                    if result.is_ok() {
                        refresh.delivered(ip, raw, bytes, now);
                        let bound_route = json!(ip);
                        if reported != bound_route {
                            write(dir, "active-route", &bound_route.to_string());
                            reported = bound_route.clone();
                        }
                    } else {
                        if !reported.is_null() {
                            write(dir, "active-route", "null");
                            reported = Value::Null;
                        }
                        socket = None;
                        address = None;
                        // A partial multi-packet frame must be repaired even if
                        // the next color matches the last successful frame.
                        refresh.reset();
                    }
                    monitor.sent(&tx, now, bytes, result);
                }
            }
            send = (send + period).max(now + period * 0.5);
        }
        if now >= snapshot || fps > 0 && now >= strip {
            let mut preview = [0; 144];
            for (i, p) in preview.chunks_exact_mut(3).enumerate() {
                let j = i * bytes.len() / 144 * 3;
                p.copy_from_slice(&bytes[j..j + 3])
            }
            let rgb = if ready {
                STANDARD.encode(preview)
            } else {
                String::new()
            };
            let bands = audio_on.then(|| sound.bands.map(meter));
            let window = audio_on && sound.id > 0;
            if now >= snapshot {
                let mut text = rgb.clone();
                if let Some([a, b, c]) = bands {
                    text += &format!("\n{a},{b},{c}")
                }
                if window {
                    text += &format!("\n{},{},{}", sound.id, sound.window, sound.rise)
                }
                write(dir, "preview.b64", &text);
                snapshot = now + if audio_on { 250. } else { 1000. };
            }
            if (ready || cfg["Sync"] == false) && fps > 0 && now >= strip {
                let leds = (ready && cfg["Segments"].as_array().is_some_and(|s| !s.is_empty()))
                    .then(|| STANDARD.encode(bytes));
                let meter = window.then(
                    || json!({"id":sound.id.to_string(),"rms":sound.window,"rise":sound.rise}),
                );
                let _ = tx.try_send(format!(
                    "S{}",
                    json!({"rgb":rgb,"bands":bands,"meter":meter,"leds":leds,"bars":bars})
                ));
                let interval = 1000. / fps as f64;
                strip = (strip + interval).max(now + interval * 0.5);
            }
        }
        let wait = send - clock.elapsed().as_secs_f64() * 1000.;
        if wait > 0. {
            thread::park_timeout(Duration::from_secs_f64(wait / 1000.))
        }
    }
    Ok(())
}
fn smoke() -> io::Result<()> {
    let fields: Vec<Value> = serde_json::from_str(include_str!("../../controls.json"))?;
    let mut t = json!({});
    for field in fields {
        t[text(&field, "key")] = field["default"].clone()
    }
    let pixels = map(&t);
    assert_eq!(pixels.len(), num(&t, "Leds"));
    let mut renderer = Render::default();
    renderer.configure(&t, &pixels, 0.);
    renderer.draw(
        &t,
        &Curve::new(&t),
        &pixels,
        &[128; 1614],
        Audio::default(),
        500.,
    );
    assert!(renderer.pixels.iter().all(|&x| x > 0));
    println!("Rust lighting engine passed");
    Ok(())
}

#[cfg(test)]
mod tests;
