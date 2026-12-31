// Work directly on cropped NV12 planes. The highest numbered edge wins at
// shared corners, matching the capture helper's clockwise copy order.
use crate::layout::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::array::from_fn;
type Yuv = [i32; 3];
fn rgb([y, u, v]: Yuv) -> [u8; 3] {
    let (l, b, r) = (298 * (y - 64), u - 512, v - 512);
    [l + 459 * r, l - 55 * b - 136 * r, l + 541 * b].map(|a| ((a + 512) >> 10).clamp(0, 255) as u8)
}
fn diff(a: Yuv, b: Yuv) -> i32 {
    (a[0] - b[0]).abs() + (a[1] - b[1]).abs() + (a[2] - b[2]).abs()
}
fn combine(p: [Yuv; 4], mode: &str) -> Yuv {
    if matches!(mode, "highlight" | "accent" | "inner") {
        let best = if mode == "inner" {
            3
        } else {
            (0..4)
                .rev()
                .max_by_key(|&i| {
                    if mode == "highlight" {
                        p[i][0]
                    } else {
                        (p[i][1] - 128).pow(2) + (p[i][2] - 128).pow(2)
                    }
                })
                .unwrap()
        };
        return p[best].map(|v| 4 * v);
    }
    let sum: Yuv = from_fn(|k| p.iter().map(|a| a[k]).sum());
    if mode == "average" {
        for i in 0..4 {
            let [a, b, c] = [1, 2, 3].map(|j| p[(i + j) % 4]);
            if (1..3).map(|k| (4 * p[i][k] - sum[k]).pow(2)).sum::<i32>() >= 9 * 32 * 32
                && (1..3).all(|k| a[k].max(b[k]).max(c[k]) - a[k].min(b[k]).min(c[k]) <= 12)
            {
                return from_fn(|k| (4 * (sum[k] - p[i][k]) + 1) / 3);
            }
        }
    }
    from_fn(|k| {
        let mut v = p.map(|a| a[k]);
        match mode {
            "median" => {
                v.sort_unstable();
                4 * ((v[1] + v[2] + 1) / 2)
            }
            "weighted" => 4 * ((4 * v[0] + 3 * v[1] + 2 * v[2] + v[3] + 5) / 10),
            _ => sum[k],
        }
    })
}
#[derive(Default)]
struct Border {
    candidate: usize,
    votes: u8,
    inset: usize,
}
impl Border {
    fn scan(&mut self, limit: usize, n: usize, across: usize, read: impl Fn(usize, usize) -> i32) {
        let boundary = |far: bool| {
            let y = |d: usize, i: usize| read(if far { n - 1 - d } else { d }, i * across / 16);
            let t = ((1..=15).map(|i| y(0, i)).sum::<i32>() / 15 + 6).clamp(24, 36);
            let mut prior = false;
            for d in 0..limit.min(n / 4) {
                let bright = (1..=15).filter(|&i| y(d, i) > t).take(4).count() == 4;
                if prior && bright {
                    return Some(d - 1);
                }
                prior = bright;
            }
            None
        };
        let observed = match (boundary(false), boundary(true)) {
            (Some(0..=1), _) | (_, Some(0..=1)) => 0,
            (Some(a), Some(b)) if a.abs_diff(b) <= 4.max(n / 50) => a.max(b),
            _ => {
                self.votes = 0;
                return;
            }
        };
        if (self.candidate == 0) != (observed == 0) || self.candidate.abs_diff(observed) > 2 {
            self.candidate = observed;
            self.votes = 0
        }
        if self.votes < 3 {
            self.votes += 1;
            if self.votes == 3 {
                self.inset = observed
            }
        }
    }
}
#[derive(Clone, Copy)]
pub struct Format {
    pub w: usize,
    pub h: usize,
    pub depth: usize,
    pub mask: usize,
}
impl Format {
    fn band(self) -> usize {
        self.depth.next_multiple_of(2)
    }
    fn shape(self, i: usize) -> (usize, usize) {
        if i % 2 == 0 {
            (self.w, self.band())
        } else {
            (self.band(), self.h)
        }
    }
    fn size(self, i: usize) -> usize {
        let (w, h) = self.shape(i);
        if self.mask & (1 << i) == 0 {
            0
        } else {
            w * h * 3 / 2
        }
    }
    pub fn bytes(self) -> usize {
        (0..4).map(|i| self.size(i)).sum()
    }
    fn planes<'a>(self, mut data: &'a [u8]) -> [&'a [u8]; 4] {
        from_fn(|i| {
            let (a, b) = data.split_at(self.size(i));
            data = b;
            a
        })
    }
    pub fn preview(self, data: &[u8]) -> Value {
        let scale = 1f64.min(960. / self.w as f64).min(720. / self.h as f64);
        let [tw, th, td] = [self.w, self.h, self.depth]
            .map(|n| ((n as f64 * scale).round_ties_even() as usize).max(1));
        let edges = self
            .planes(data)
            .into_iter()
            .enumerate()
            .map(|(i, buf)| {
                if buf.is_empty() {
                    return Value::Null;
                }
                let (w, h) = self.shape(i);
                let (a, b) = if i % 2 == 0 { (tw, td) } else { (td, th) };
                let mut out = Vec::with_capacity(a * b * 3);
                for y in 0..b {
                    for x in 0..a {
                        out.extend(rgb(pixel(
                            buf,
                            w,
                            h,
                            (2 * x + 1) * w / (2 * a),
                            (2 * y + 1) * h / (2 * b),
                        )
                        .map(|v| 4 * v)))
                    }
                }
                Value::String(STANDARD.encode(out))
            })
            .collect::<Vec<_>>();
        json!({"width":self.w,"height":self.h,"band":self.depth,"thumbWidth":tw,"thumbHeight":th,"thumbBand":td,"edges":edges})
    }
}
fn pixel(buf: &[u8], w: usize, h: usize, x: usize, y: usize) -> Yuv {
    let c = w * h + y / 2 * w + (x & !1);
    [buf[y * w + x] as i32, buf[c] as i32, buf[c + 1] as i32]
}
#[derive(Default)]
pub struct Sampler {
    rows: Border,
    cols: Border,
    projection: Vec<Yuv>,
}
pub fn zones(t: &Value) -> usize {
    if t["ZonesMode"] == "match" {
        num(t, "Leds").min(538)
    } else {
        num(t, "Zones").clamp(4, 512)
    }
}
impl Sampler {
    pub fn sample(&mut self, t: &Value, f: Format, data: &[u8]) -> [u8; 1614] {
        let edges = f.planes(data);
        let band = f.band();
        let read = |x: usize, y: usize| {
            let i = if x < band && !edges[3].is_empty() {
                3
            } else if y >= f.h - band && !edges[2].is_empty() {
                2
            } else if x >= f.w - band && !edges[1].is_empty() {
                1
            } else if y < band && !edges[0].is_empty() {
                0
            } else {
                return [0, 128, 128];
            };
            let (w, h) = f.shape(i);
            pixel(
                edges[i],
                w,
                h,
                if i == 1 { x + w - f.w } else { x },
                if i == 2 { y + h - f.h } else { y },
            )
        };
        let bars = text(t, "Bars");
        if f.mask & 5 == 5 && matches!(bars, "both" | "rows") {
            self.rows.scan(band, f.h, f.w, |y, x| read(x, y)[0])
        } else {
            self.rows = Border::default()
        }
        if f.mask & 10 == 10 && matches!(bars, "both" | "columns") {
            self.cols.scan(band, f.w, f.h, |x, y| read(x, y)[0])
        } else {
            self.cols = Border::default()
        }
        let (l, u) = (self.cols.inset.min(band - 1), self.rows.inset.min(band - 1));
        let (w, h) = (f.w - 2 * l, f.h - 2 * u);
        let n = zones(t);
        let mode = text(t, "SampleMode");
        let mut colors = [[0; 3]; 538];
        let mut loaded = 4;
        for (zone, color) in colors.iter_mut().enumerate().take(n) {
            let i = zone * 538 / n;
            let (side, j) = match i {
                0..172 => (0, i),
                172..269 => (1, i - 172),
                269..441 => (2, i - 269),
                _ => (3, i - 441),
            };
            let len = if side % 2 == 0 { w } else { h };
            let pos = (2 * j + 1) * len / (2 * SAMPLES[side]);
            let last = band - 1 - if side % 2 == 0 { u } else { l };
            let at = |x: usize, d: usize| match side {
                0 => read(l + x, u + d),
                1 => read(l + w - 1 - d, u + x),
                2 => read(l + w - 1 - x, u + h - 1 - d),
                _ => read(l + d, u + h - 1 - x),
            };
            *color = rgb(if mode == "extension" {
                if loaded != side {
                    loaded = side;
                    self.projection.clear();
                    for row in 0..3 {
                        for x in 0..len {
                            self.projection.push(at(x, last.min(1 + row * 6)))
                        }
                    }
                }
                extension(&self.projection, len as i32, pos as i32, t).map(|v| 4 * v)
            } else {
                combine(from_fn(|k| at(pos, (k * last + 1) / 3)), mode)
            });
        }
        let mut out = from_fn(|i| colors[(i / 3) * n / 538][i % 3]);
        if mode == "side" {
            let mut off = 0;
            for count in SAMPLES {
                for k in 0..3 {
                    let sum: usize = (off..off + count).map(|i| out[3 * i + k] as usize).sum();
                    for i in off..off + count {
                        out[3 * i + k] = ((sum + count / 2) / count) as u8
                    }
                }
                off += count;
            }
        }
        out
    }
}
fn extension(rows: &[Yuv], len: i32, pos: i32, t: &Value) -> Yuv {
    let clamp = |x: i32| x.clamp(0, len - 1);
    let at = |x: i32| rows[clamp(x) as usize];
    let distance = num(t, "ExtensionDistance") as i32;
    let mut center = pos;
    if distance > 0 {
        let (mut best, mut shift, mut base) = (i32::MAX, 0, 0);
        for s in (-6i32..=6).step_by(2) {
            let mut cost = s.abs() * 6;
            for x in (pos - distance - 4..=pos + distance + 4).step_by(2) {
                if !(0..len).contains(&x) {
                    continue;
                }
                cost += diff(at(x), rows[(len + clamp(x + s)) as usize])
                    + diff(at(x), rows[(2 * len + clamp(x + 2 * s)) as usize]);
            }
            if s == 0 {
                base = cost
            }
            if cost < best {
                best = cost;
                shift = s
            }
        }
        if base >= 48 {
            let confidence = (2. * (base - best) as f64 / base as f64).min(1.);
            center = clamp(pos + ((shift * distance) as f64 * confidence / 6. + 0.5).floor() as i32)
        }
    }
    let a = at(center);
    let span = num(t, "Footprint") as i32;
    let signal = |v: Yuv| v[0] - 16 + (v[1] - 128).abs() + (v[2] - 128).abs();
    if span > 0 && signal(a) > 24 && center >= 3 && center < len - 3 {
        let limit = 2 * span + 7;
        let [l, r] = [-1, 1].map(|s| {
            (1..limit)
                .find(|i| signal(at(center + i * s)) <= 14)
                .unwrap_or(limit)
        });
        if l.min(r) <= span.min((l + r - 7) / 2) {
            return [16, 128, 128];
        }
    }
    let radius = ((num(t, "LightDiffusion") * 18 + 50) / 100) as i32;
    let sharp = val(t, "EdgeDefinition") * 0.01;
    let mut sum = [0.; 3];
    let mut total = 0.;
    for k in -radius..=radius {
        let b = at(center + k);
        let weight =
            (radius + 1 - k.abs()) as f64 * (1. - sharp * (diff(a, b) as f64 / 96.).min(1.));
        total += weight;
        for j in 0..3 {
            sum[j] += b[j] as f64 * weight
        }
    }
    sum.map(|v| (v / total + 0.5) as i32)
}
