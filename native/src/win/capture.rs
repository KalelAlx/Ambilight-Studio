use super::*;
use cpal::{
    traits::{DeviceTrait, HostTrait, StreamTrait},
    SampleFormat, Stream, StreamConfig,
};
use std::io::Write;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};

fn send(bytes: &[u8]) {
    let mut out = std::io::stdout().lock();
    if out.write_all(bytes).and_then(|_| out.flush()).is_err() {
        std::process::exit(0)
    }
}
struct Resampler {
    phase: f64,
    prev: [f32; 2],
    packet: Vec<u8>,
    rate: f64,
    channels: usize,
}
impl Resampler {
    fn feed<T: Copy>(&mut self, buf: &[T], convert: impl Fn(T) -> f32) {
        for frame in buf.chunks_exact(self.channels) {
            let pair = [convert(frame[0]), convert(frame[1.min(self.channels - 1)])];
            while self.phase < 1. {
                for (i, &value) in pair.iter().enumerate() {
                    let x = self.prev[i] + (value - self.prev[i]) * self.phase as f32;
                    self.packet
                        .extend_from_slice(&((x.clamp(-1., 1.) * 32767.) as i16).to_le_bytes());
                }
                if self.packet.len() == 1924 {
                    send(&self.packet);
                    self.packet.truncate(4)
                }
                self.phase += self.rate / 48000.;
            }
            self.phase -= 1.;
            self.prev = pair;
        }
    }
}
fn audio(failed: Arc<AtomicBool>) -> Result<Stream, String> {
    let device = cpal::default_host()
        .default_output_device()
        .ok_or("No playback device")?;
    let config = device.default_output_config().map_err(|e| e.to_string())?;
    let format = config.sample_format();
    let cfg: StreamConfig = config.into();
    let mut rate = Resampler {
        phase: 1.,
        prev: [0.; 2],
        packet: vec![0; 4],
        rate: cfg.sample_rate.0 as f64,
        channels: cfg.channels as usize,
    };
    let error = move |e| {
        eprintln!("WASAPI: {e}");
        failed.store(true, Ordering::Release)
    };
    // Opening the playback endpoint as an input activates WASAPI loopback.
    let stream = match format {
        SampleFormat::F32 => {
            device.build_input_stream(&cfg, move |x: &[f32], _| rate.feed(x, |v| v), error, None)
        }
        SampleFormat::I16 => device.build_input_stream(
            &cfg,
            move |x: &[i16], _| rate.feed(x, |v| v as f32 / 32768.),
            error,
            None,
        ),
        SampleFormat::I32 => device.build_input_stream(
            &cfg,
            move |x: &[i32], _| rate.feed(x, |v| v as f32 / 2147483648.),
            error,
            None,
        ),
        _ => return Err("Unsupported Windows audio format".into()),
    }
    .map_err(|e| e.to_string())?;
    stream.play().map_err(|e| e.to_string())?;
    Ok(stream)
}
struct Edge {
    dc: HDC,
    bmp: HBITMAP,
    previous: HGDIOBJ,
    ptr: *mut u8,
    w: usize,
    h: usize,
    src: RECT,
}
impl Drop for Edge {
    fn drop(&mut self) {
        unsafe {
            SelectObject(self.dc, self.previous);
            DeleteObject(self.bmp);
            DeleteDC(self.dc);
        }
    }
}
impl Edge {
    unsafe fn new(w: usize, h: usize, src: RECT) -> Result<Self, String> {
        let mut info: BITMAPINFO = zeroed();
        let header = &mut info.bmiHeader;
        header.biSize = size_of::<BITMAPINFOHEADER>() as u32;
        header.biWidth = w as i32;
        header.biHeight = -(h as i32);
        header.biPlanes = 1;
        header.biBitCount = 32;
        header.biCompression = BI_RGB;
        let dc = CreateCompatibleDC(null_mut());
        if dc.is_null() {
            return Err("No capture context".into());
        }
        let mut ptr = null_mut();
        let bmp = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut ptr, null_mut(), 0);
        if bmp.is_null() {
            DeleteDC(dc);
            return Err("Cannot allocate edge buffer".into());
        }
        let previous = SelectObject(dc, bmp);
        SetStretchBltMode(dc, HALFTONE);
        SetBrushOrgEx(dc, 0, 0, null_mut());
        Ok(Self {
            dc,
            bmp,
            previous,
            ptr: ptr.cast(),
            w,
            h,
            src,
        })
    }
    unsafe fn grab(&self, screen: HDC, out: &mut [u8]) -> Result<(), String> {
        let b = self.src;
        let (w, h) = (self.w, self.h);
        if StretchBlt(
            self.dc,
            0,
            0,
            w as i32,
            h as i32,
            screen,
            b.left,
            b.top,
            b.right - b.left,
            b.bottom - b.top,
            SRCCOPY,
        ) == 0
        {
            return Err("Edge capture failed".into());
        }
        GdiFlush();
        let buf = std::slice::from_raw_parts(self.ptr, w * h * 4);
        let mut uv = w * h;
        for y in (0..h).step_by(2) {
            for x in (0..w).step_by(2) {
                let (mut r, mut g, mut b) = (0., 0., 0.);
                for i in [
                    y * w + x,
                    y * w + x + 1,
                    (y + 1) * w + x,
                    (y + 1) * w + x + 1,
                ] {
                    let p = &buf[i * 4..];
                    let (red, green, blue) = (p[2] as f64, p[1] as f64, p[0] as f64);
                    r += red;
                    g += green;
                    b += blue;
                    out[i] = (16.5 + 0.182586 * red + 0.614231 * green + 0.062007 * blue) as u8;
                }
                out[uv] = (128.5 + (-0.100644 * r - 0.338572 * g + 0.439216 * b) / 4.) as u8;
                out[uv + 1] = (128.5 + (0.439216 * r - 0.398942 * g - 0.040274 * b) / 4.) as u8;
                uv += 2;
            }
        }
        Ok(())
    }
}
pub fn run(args: &[String]) -> Result<(), String> {
    let number = |i: usize| {
        args.get(i)
            .and_then(|v| v.parse::<usize>().ok())
            .ok_or("Invalid capture arguments")
    };
    let mode = args.get(2).ok_or("Missing capture mode")?;
    let (scale, fps, d, mask) = (number(4)?, number(5)?, number(6)?, number(7)?);
    if !(1..=100).contains(&scale)
        || !(1..=60).contains(&fps)
        || !(1..=48).contains(&d)
        || mask > 15
    {
        return Err("Invalid capture settings".into());
    }
    let failed = Arc::new(AtomicBool::new(false));
    let _audio = if mode == "tv-audio" || mode == "screen-audio" && number(3)? > 0 {
        match audio(failed.clone()) {
            Ok(stream) => Some(stream),
            Err(e) if mode != "tv-audio" => {
                eprintln!("{e}");
                None
            }
            Err(e) => return Err(e),
        }
    } else {
        None
    };
    let id = std::env::var("STUDIO_DISPLAY").unwrap_or_default();
    let screen = screens()
        .into_iter()
        .find(|s| {
            if id.is_empty() || mask == 0 {
                s.primary
            } else {
                s.id == id
            }
        })
        .ok_or("Selected display disconnected.")?;
    let b = screen.bounds;
    let (sw, sh) = ((b.right - b.left) as usize, (b.bottom - b.top) as usize);
    let even = |v: usize| 128.max(2 * ((v * scale + 100) / 200));
    let (w, h, band) = (even(sw), even(sh), d.next_multiple_of(2));
    if w > 8192 || h > 8192 || w * h > 8192 * 4320 {
        return Err("Choose a smaller capture resolution or depth.".into());
    }
    let mut packet = Vec::new();
    for x in [w, h, d, mask] {
        packet.extend_from_slice(&(x as u16).to_le_bytes())
    }
    let mut edges = Vec::new();
    for i in 0..4 {
        if mask & (1 << i) == 0 {
            continue;
        }
        let horizontal = i % 2 == 0;
        let (ew, eh) = if horizontal { (w, band) } else { (band, h) };
        let mut crop = b;
        match i {
            0 => crop.bottom = b.top + (sh * d).div_ceil(h) as i32,
            1 => crop.left = b.right - (sw * d).div_ceil(w) as i32,
            2 => crop.top = b.bottom - (sh * d).div_ceil(h) as i32,
            _ => crop.right = b.left + (sw * d).div_ceil(w) as i32,
        }
        edges.push(unsafe { Edge::new(ew, eh, crop)? });
        packet.resize(packet.len() + ew * eh * 3 / 2, 0)
    }
    let initial: Vec<_> = edges.iter().map(|e| e.src).collect();
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        for line in std::io::stdin().lines().map_while(Result::ok) {
            let a: Vec<usize> = line
                .split_whitespace()
                .filter_map(|v| v.parse().ok())
                .collect();
            if let [x, y, cw, ch] = a[..] {
                if (cw, ch) == (w, h)
                    && x <= w * 46 / 100
                    && y <= h * 46 / 100
                    && tx.send((x, y)).is_err()
                {
                    break;
                }
            }
        }
    });
    let mut header = 8;
    let mut next = Instant::now();
    unsafe {
        windows_sys::Win32::Media::timeBeginPeriod(1);
    }
    while !failed.load(Ordering::Acquire) {
        if mask == 0 {
            std::thread::sleep(Duration::from_millis(100));
            continue;
        }
        if let Some((x, y)) = rx.try_iter().last() {
            let dx = ((sw * x + w / 2) / w) as i32;
            let dy = ((sh * y + h / 2) / h) as i32;
            for ((edge, base), i) in edges
                .iter_mut()
                .zip(&initial)
                .zip((0..4).filter(|i| mask & (1 << i) != 0))
            {
                let (a, b) = match i {
                    0 => (0, dy),
                    1 => (-dx, 0),
                    2 => (0, -dy),
                    _ => (dx, 0),
                };
                edge.src = RECT {
                    left: base.left + a,
                    right: base.right + a,
                    top: base.top + b,
                    bottom: base.bottom + b,
                };
            }
            if header == 8 {
                packet.resize(packet.len() + 4, 0);
                header = 12;
            }
            packet[7] |= 0x40;
            packet[8..10].copy_from_slice(&(x as u16).to_le_bytes());
            packet[10..12].copy_from_slice(&(y as u16).to_le_bytes());
        }
        unsafe {
            let dc = GetDC(null_mut());
            if dc.is_null() {
                return Err("No desktop context".into());
            }
            let mut offset = header;
            let result = edges.iter().try_for_each(|edge| {
                let r = edge.grab(dc, &mut packet[offset..]);
                offset += edge.w * edge.h * 3 / 2;
                r
            });
            ReleaseDC(null_mut(), dc);
            result?;
        }
        send(&packet);
        next += Duration::from_secs_f64(1. / fps as f64);
        if next < Instant::now() {
            next = Instant::now()
        } else {
            std::thread::sleep(next.saturating_duration_since(Instant::now()))
        }
    }
    Err("Audio device disconnected".into())
}
