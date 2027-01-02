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
    fn scan(&mut self, near: Option<usize>, far: Option<usize>, n: usize, paired: bool) {
        let observed = match (near, far) {
            (Some(0), _) | (_, Some(0)) => 0,
            (Some(a), Some(b)) if a.abs_diff(b) <= 4.max(n / 50) => a.max(b),
            (Some(a), None) | (None, Some(a)) if !paired => a,
            (None, None) => {
                self.votes = 0;
                return;
            }
            _ => {
                self.votes = 0;
                return;
            }
        };
        if (self.candidate == 0) != (observed == 0)
            || self.candidate.abs_diff(observed) > 2.max(n / 200)
        {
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
    pub offset: [usize; 2],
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
        (0..4).map(|i| self.size(i)).sum::<usize>()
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
        json!({"offset":self.offset,"width":self.w,"height":self.h,"band":self.depth,"thumbWidth":tw,"thumbHeight":th,"thumbBand":td,"edges":edges})
    }
}
fn pixel(buf: &[u8], w: usize, h: usize, x: usize, y: usize) -> Yuv {
    let c = w * h + y / 2 * w + (x & !1);
    [buf[y * w + x] as i32, buf[c] as i32, buf[c + 1] as i32]
}
fn boundary(limit: usize, read: impl Fn(usize, usize) -> i32) -> Option<usize> {
    let mut prior = false;
    for d in 0..limit {
        // Two consecutive active lines reject isolated compression noise.
        let lit = (1..32).filter(|&j| read(d, j) > 27).take(4).count() == 4;
        if prior && lit {
            return Some(d - 1);
        }
        prior = lit;
    }
    None
}
#[derive(Default)]
pub struct Sampler {
    geometry: (usize, usize, usize, usize),
    rows: Border,
    cols: Border,
    projection: Vec<Yuv>,
    pub readings: Vec<[u8; 3]>,
    checking: Option<usize>,
    last_check: Option<std::time::Instant>,
}
pub fn zones(t: &Value) -> usize {
    if t["ZonesMode"] == "match" {
        num(t, "Leds").min(538)
    } else {
        num(t, "Zones").clamp(4, 512)
    }
}
impl Sampler {
    pub fn insets(&self) -> [usize; 2] {
        [self.cols.inset, self.rows.inset]
    }
    pub fn sample(&mut self, t: &Value, f: Format, data: &[u8]) -> [u8; 1614] {
        let geometry = (f.w, f.h, f.mask, f.depth);
        if self.geometry != geometry {
            self.rows = Border::default();
            self.cols = Border::default();
            self.geometry = geometry;
            self.checking = None;
            self.last_check = None;
        }
        let edges = f.planes(data);
        let band = f.band();
        // Coordinates are local to the strip actually returned by the helper.
        let read = |side: usize, p: usize, d: usize| {
            if edges[side].is_empty() {
                return [16, 128, 128];
            }
            let (w, h) = f.shape(side);
            let (x, y) = match side {
                0 => (p, d),
                1 => (w - 1 - d, p),
                2 => (p, h - 1 - d),
                _ => (d, p),
            };
            pixel(edges[side], w, h, x, y)
        };
        let bars = t["Bars"]
            .as_bool()
            .unwrap_or_else(|| matches!(text(t, "Bars"), "both" | "rows" | "columns"));
        let scan = |side: usize| -> (Option<usize>, bool) {
            let (n, across) = if side % 2 == 0 {
                (f.h, f.w)
            } else {
                (f.w, f.h)
            };
            let moved = f.offset[if side % 2 == 0 { 1 } else { 0 }] != 0;
            if !moved && !edges[side].is_empty() {
                if let Some(d) = boundary(band, |d, j| read(side, across * j / 32, d)[0]) {
                    if d < 2 {
                        return (Some(0), false);
                    }
                }
            }
            // Look along the perpendicular strips. Only inspect bytes already
            // delivered for LEDs. A covered edge has no interior image data.
            let mut hits = [None; 2];
            for (j, hit) in hits.iter_mut().enumerate() {
                let other = (side + 1 + 2 * j) % 4;
                if edges[other].is_empty() {
                    continue;
                }
                let (w, h) = f.shape(other);
                // Reject tiny overlays such as the four-pixel fullscreen
                // corner highlight. Keep the first pixel of a sustained run.
                let run = (n / 256).clamp(6, 24);
                let mut consecutive = 0;
                for d in 0..n * 46 / 100 {
                    let p = if side == 1 || side == 2 { n - 1 - d } else { d };
                    let lit = (0..band)
                        .filter(|&k| {
                            let idx = if side % 2 == 0 { p * w + k } else { k * w + p };
                            edges[other][..w * h][idx] > 27
                        })
                        .take(band.div_ceil(3))
                        .count()
                        >= band.div_ceil(3);
                    consecutive = if lit { consecutive + 1 } else { 0 };
                    if consecutive == run {
                        *hit = Some(d + 1 - run);
                        break;
                    }
                }
            }
            // Require evidence from both perpendicular strips when available.
            let both = if side % 2 == 0 {
                f.mask & 10 == 10
            } else {
                f.mask & 5 == 5
            };
            match hits {
                [Some(a), Some(b)] if a.abs_diff(b) <= 4.max(n / 100) => (Some(a.max(b)), a == b),
                [Some(a), None] | [None, Some(a)] if !both => (Some(a), false),
                _ => (None, false),
            }
        };
        // A dark video may be dimmer than the player's ambient glow.
        // Search from both ends of the existing perpendicular strips for
        // a symmetric discontinuity, independent of contrast polarity.
        let transition = |first: usize, n: usize| -> Option<usize> {
            let pair = if first == 0 { [3, 1] } else { [0, 2] };
            if pair.iter().any(|&i| edges[i].is_empty()) {
                return None;
            }
            let level = |i: usize, p: usize| -> i32 {
                let s = pair[i / 2];
                let p = if i % 2 == 0 { p } else { n - 1 - p };
                let w = f.shape(s).0;
                (0..band)
                    .map(|k| edges[s][if first == 0 { p * w + k } else { k * w + p }] as i32)
                    .sum()
            };
            let scale = band as i32;
            // Skip small corner overlays. A sustained bright outer region
            // means this is picture content, not a black border.
            let start = (n / 128).clamp(4, 40);
            // A desktop can have a dark menu bar above a bright background.
            // Look inside the old margins on the two unchanged strips. A
            // single overlay or a fade to black must not release the crop.
            let inset = f.offset[if first == 0 { 1 } else { 0 }];
            if inset > start + band + 8 {
                let end = inset - band;
                let mut detail = [0; 4];
                let mut bright = [0; 4];
                let mut last: [i32; 4] = from_fn(|i| level(i, start - 1));
                for d in start..end {
                    for i in 0..4 {
                        let v = level(i, d);
                        if (v - last[i]).abs() >= 3 * scale {
                            detail[i] += 1;
                        }
                        if v > 44 * scale {
                            bright[i] += 1;
                        }
                        last[i] = v;
                    }
                    if detail.iter().filter(|&&v| v >= 8).count() >= 3 {
                        return Some(0);
                    }
                }
                if bright.iter().all(|&v| v * 4 >= (end - start) * 3) {
                    return Some(0);
                }
            }
            let mut prev: [i32; 4] = from_fn(|i| level(i, start - 1));
            if prev.iter().any(|&v| v > 40 * scale) {
                return None;
            }
            let mut texture = 0;
            for d in start..n * 46 / 100 {
                let now: [i32; 4] = from_fn(|i| level(i, d));
                let delta: [i32; 4] = from_fn(|i| (now[i] - prev[i]).abs());
                if delta.iter().any(|&v| v >= 4 * scale) {
                    let mut votes = 0;
                    let mut strong = 0;
                    for i in 0..4 {
                        if delta[i] < scale || prev[i] > 112 * scale {
                            continue;
                        }
                        let inside: i32 = (0..3).map(|k| level(i, d + k)).sum();
                        if (inside - 3 * prev[i]).abs() >= 3 * scale {
                            votes += 1;
                            if delta[i] >= 4 * scale {
                                strong += 1;
                            }
                        }
                    }
                    if votes >= 3 && strong >= 2 {
                        return Some(d);
                    }
                }
                // Ambient mode produces a smooth gradient, even above video
                // black. Stop at textured content, not a fixed brightness.
                if delta.iter().any(|&v| v >= 3 * scale) {
                    texture += 1;
                }
                if texture > 8 {
                    return None;
                }
                prev = now;
            }
            None
        };
        // ScreenCaptureKit can go idle after one frame of solid bars.
        // Four matching transitions are independent spatial confirmation.
        let update = |border: &mut Border, first: usize, second: usize, n: usize, paired: bool| {
            let (a, strong_a) = scan(first);
            let (b, strong_b) = scan(second);
            let confirmed = if strong_a && strong_b && a == b && a.is_some_and(|d| d < band) {
                a
            } else if (a == Some(0) || b == Some(0)) && border.inset == 0 {
                None
            } else {
                transition(first, n).or_else(|| {
                    // With the other pair already at a picture boundary,
                    // allow small disagreements from scaling/compression.
                    let translated = f.offset[if first == 0 { 0 } else { 1 }] > 0;
                    match (a, b) {
                        (Some(l), Some(r)) if translated && l.abs_diff(r) <= 3 => Some(l.max(r)),
                        _ => None,
                    }
                })
            };
            if let Some(d) = confirmed {
                *border = Border {
                    inset: d,
                    candidate: d,
                    votes: 3,
                };
            } else {
                // Do not chase the point where an ambient gradient crosses
                // the luma threshold. A valid deep crop needs an edge.
                if a == Some(0)
                    || b == Some(0)
                    || !paired
                    || f.mask != 15
                    || a.is_some_and(|v| v < band)
                {
                    border.scan(a, b, n, paired);
                } else {
                    border.votes = 0;
                }
            }
        };
        if bars {
            update(
                &mut self.rows,
                0,
                2,
                f.h,
                f.mask & 5 == 5 || f.mask & 5 == 0,
            )
        } else {
            self.rows = Border::default()
        }
        if bars {
            update(
                &mut self.cols,
                3,
                1,
                f.w,
                f.mask & 10 == 10 || f.mask & 10 == 0,
            )
        } else {
            self.cols = Border::default()
        }
        // Each physical strip spans its full axis even after translation.
        // The unused ends still show where the perpendicular bars stop.
        if f.mask & 10 == 0 {
            self.cols = Border::default();
        }
        if f.mask & 5 == 0 {
            self.rows = Border::default();
        }
        // If no physical edge sees the picture, try just the two side
        // strips at the centered 16:9 boundary. Never sweep the interior.
        let guess = f.w.saturating_sub((f.h * 16 + 4) / 9) / 2;
        let eligible = bars && f.mask == 15 && guess >= band && guess <= f.w * 46 / 100;
        if !eligible {
            self.checking = None;
        } else if let Some(x) = self.checking {
            if f.offset[0] == x {
                self.checking = None;
                let picture = [1, 3].iter().all(|&side| {
                    (f.h / 8..f.h * 7 / 8)
                        .filter(|&p| read(side, p, band / 2)[0] > 22)
                        .take(8)
                        .count()
                        == 8
                });
                if !picture {
                    self.cols = Border::default();
                    self.rows = Border::default();
                }
            }
        } else if f.offset == [0, 0]
            && self.insets() == [0, 0]
            && self.last_check.is_none_or(|at| at.elapsed().as_secs() >= 4)
        {
            let dark = (0..4).all(|side| {
                let n = if side % 2 == 0 { f.w } else { f.h };
                (0..n)
                    .filter(|&p| read(side, p, band / 2)[0] > 24)
                    .take(12)
                    .count()
                    < 12
            });
            if dark {
                self.last_check = Some(std::time::Instant::now());
                self.checking = Some(guess);
                self.cols = Border {
                    candidate: guess,
                    inset: guess,
                    votes: 3,
                };
            }
        }
        let [l, u] = f.offset;
        let (w, h) = (f.w - 2 * l, f.h - 2 * u);
        let n = zones(t);
        let mode = text(t, "SampleMode");
        self.readings.resize(n, [0; 3]);
        let colors = &mut self.readings;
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
            let last = band - 1;
            let at = |x: usize, d: usize| {
                read(
                    side,
                    match side {
                        0 => l + x,
                        1 => u + x,
                        2 => l + w - 1 - x,
                        _ => u + h - 1 - x,
                    },
                    d,
                )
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

#[cfg(test)]
mod border_tests {
    use super::*;
    fn frame(f: Format, x: usize, y: usize) -> Vec<u8> {
        let mut data = Vec::new();
        for s in 0..4 {
            if f.mask & (1 << s) == 0 {
                continue;
            }
            let (w, h) = f.shape(s);
            let (cw, ch) = (w, h);
            for row in 0..h {
                let py = row
                    + match s {
                        0 => f.offset[1],
                        2 => f.h - ch - f.offset[1],
                        _ => 0,
                    };
                for col in 0..w {
                    let px = col
                        + match s {
                            3 => f.offset[0],
                            1 => f.w - cw - f.offset[0],
                            _ => 0,
                        };
                    data.push(if px >= x && px < f.w - x && py >= y && py < f.h - y {
                        180
                    } else {
                        16
                    });
                }
            }
            data.resize(data.len() + w * h / 2, 128);
        }
        data
    }
    #[test]
    fn desktop_after_fullscreen() {
        let cfg = json!({"Bars":true,"Zones":495});
        let mut s = Sampler::default();
        for (x, y) in [(1280, 0), (0, 320)] {
            let mut f = Format {
                w: 5120,
                h: 1440,
                depth: 16,
                mask: 15,
                offset: [0, 0],
            };
            let video = frame(f, x, y);
            s.sample(&cfg, f, &video);
            assert_eq!(s.insets(), [x, y]);
            f.offset = [x, y];
            let mut desktop = frame(f, 2560, 720);
            let pair = if x > 0 { [0, 2] } else { [3, 1] };
            let dark = desktop.clone();
            for _ in 0..6 {
                s.sample(&cfg, f, &dark);
            }
            assert_eq!(s.insets(), [x, y]);
            for side in pair {
                let start: usize = (0..side).map(|i| f.size(i)).sum();
                let (w, h) = f.shape(side);
                for row in 0..h {
                    for col in 0..w {
                        let p = if x > 0 { col } else { row };
                        let n = if x > 0 { w } else { h };
                        let d = p.min(n - p - 1);
                        desktop[start + row * w + col] = if side == pair[0] && d < 64 {
                            21
                        } else if d % 4 == 0 {
                            90
                        } else {
                            45
                        };
                    }
                }
                s.sample(&cfg, f, &desktop);
                if side == pair[0] {
                    assert_eq!(s.insets(), [x, y]);
                }
            }
            assert_eq!(s.insets(), [0, 0]);
        }
    }
    #[test]
    fn dark_boundary_with_dim_ambient_bars() {
        let f = Format {
            w: 5120,
            h: 1440,
            depth: 16,
            mask: 15,
            offset: [0, 0],
        };
        let mut sampler = Sampler::default();
        let mut data = frame(f, 2560, 720);
        for side in [0, 2] {
            let base = if side == 0 { 0 } else { f.size(0) + f.size(1) };
            for row in 0..16 {
                let line = &mut data[base + row * f.w..base + (row + 1) * f.w];
                line.fill(20);
                line[1280..3840].fill(if side == 0 { 21 } else { 17 });
                line[1280..1286].fill(34);
            }
        }
        sampler.sample(&json!({"Bars":true,"Zones":495}), f, &data);
        assert_eq!(sampler.insets(), [1280, 0]);
    }
    #[test]
    fn dark_video_over_ambient_glow() {
        let t = json!({"Bars":true,"Zones":495});
        let mut sampler = Sampler::default();
        let mut f = Format {
            w: 5120,
            h: 1440,
            depth: 16,
            mask: 15,
            offset: [0, 0],
        };
        let mut data = frame(f, 2560, 720);
        for side in [0, 2] {
            let base = if side == 0 { 0 } else { f.size(0) + f.size(1) };
            for row in 0..16 {
                let line = &mut data[base + row * f.w..base + (row + 1) * f.w];
                for i in 0..1280 {
                    line[i] = 16 + (i / 52) as u8;
                    line[5119 - i] = 16 + (i / 52) as u8;
                }
                line[1280..3840].fill(if side == 0 { 21 } else { 17 });
                line[1280..1286].fill(65);
                line[5110..5114].fill(109);
            }
        }
        let full = frame(f, 0, 0);
        for _ in 0..8 {
            sampler.sample(&t, f, &data);
            assert_eq!(sampler.insets(), [1280, 0]);
            f.offset = sampler.insets();
            sampler.sample(&t, f, &full);
            assert_eq!(sampler.insets(), [0, 0]);
            f.offset = sampler.insets();
        }
    }
    #[test]
    fn static_fullscreen_with_corner_highlight() {
        let mut sampler = Sampler::default();
        let mut f = Format {
            w: 5120,
            h: 1440,
            depth: 16,
            mask: 15,
            offset: [0, 0],
        };
        let t = json!({"Bars":true,"Zones":495});
        let mut data = frame(f, 1280, 0);
        for row in 6..10 {
            data[row * f.w + 5110..row * f.w + 5114].fill(127);
            let start = f.size(0) + row * 16 + 6;
            data[start..start + 4].fill(127);
        }
        sampler.sample(&t, f, &data);
        assert_eq!(sampler.insets(), [1280, 0]);
        f.offset = sampler.insets();
        sampler.sample(&t, f, &frame(f, 0, 0));
        assert_eq!(sampler.insets(), [0, 0]);
    }
    #[test]
    fn start_inside_letterboxed_video() {
        let cfg = json!({"Bars":true,"Zones":495});
        for (x, y) in [(1280, 80), (2560, 720)] {
            let mut f = Format {
                w: 5120,
                h: 1440,
                depth: 16,
                mask: 15,
                offset: [0, 0],
            };
            let mut s = Sampler::default();
            s.sample(&cfg, f, &frame(f, x, y));
            assert_eq!(s.insets(), [1280, 0]);
            for _ in 0..4 {
                f.offset = s.insets();
                s.sample(&cfg, f, &frame(f, x, y));
                assert_eq!(s.insets(), if x == 1280 { [1280, 80] } else { [0, 0] });
            }
        }
    }
    #[test]
    fn nested_bars_and_exit() {
        let t = json!({"Bars":true,"Zones":495});
        let mut s = Sampler::default();
        let mut f = Format {
            w: 5120,
            h: 1440,
            depth: 16,
            mask: 15,
            offset: [0, 0],
        };
        for expected in [
            [1280, 0],
            [1280, 80],
            [1280, 80],
            [1280, 0],
            [1280, 80],
            [0, 0],
        ] {
            let data = frame(f, expected[0], expected[1]);
            assert_eq!(data.len(), 3 * (5120 + 1440) * 16);
            let output = s.sample(&t, f, &data);
            assert_eq!(s.insets(), expected);
            if f.offset == expected {
                assert!(output.iter().all(|&v| v > 100));
            }
            f.offset = s.insets();
        }
    }
    #[test]
    fn changed_axis() {
        let t = json!({"Bars":true,"Zones":512});
        let mut sampler = Sampler::default();
        let mut f = Format {
            w: 320,
            h: 180,
            depth: 14,
            mask: 15,
            offset: [0, 0],
        };
        for (x, y) in [(80, 0), (0, 30), (60, 0), (0, 0)] {
            for _ in 0..3 {
                let data = frame(f, x, y);
                sampler.sample(&t, f, &data);
                f.offset = sampler.insets();
            }
            assert_eq!(sampler.insets(), [x, y]);
            f.offset = [x, y];
        }
    }
    #[test]
    fn adaptive_picture() {
        let mut sampler = Sampler::default();
        for (w, h, x, y) in [
            (5120, 1440, 1280, 0),
            (3440, 1440, 440, 0),
            (1080, 1920, 0, 656),
            (3840, 2160, 0, 280),
            (1440, 1440, 0, 8),
            (320, 180, 0, 6),
            (5120, 1440, 2155, 0),
        ] {
            let f = Format {
                w,
                h,
                depth: 14,
                mask: 15,
                offset: [0, 0],
            };
            let data = frame(f, x, y);
            assert_eq!(data.len(), 3 * (w + h) * f.band());
            assert_eq!(data.len(), f.bytes());
            let mut cfg = json!({"Bars":true,"Zones":512,"SampleMode":"average"});
            for _ in 0..3 {
                sampler.sample(&cfg, f, &data);
            }
            let [a, b] = sampler.insets();
            assert!(
                a.abs_diff(x) <= w / 200 + 1 && b.abs_diff(y) <= h / 200 + 1,
                "{w}x{h}: {a} {b}"
            );
            let moved = Format {
                offset: [a, b],
                ..f
            };
            let mut actual = frame(f, 0, 0);
            // Keep the perpendicular strips, replace only the moved pair.
            let mut start = 0;
            for side in 0..4 {
                let end = start + f.size(side);
                if (side % 2 == 0) == (a > 0) {
                    actual[start..end].copy_from_slice(&data[start..end]);
                } else {
                    let (sw, sh) = f.shape(side);
                    for y in 0..sh {
                        for x in 0..sw {
                            if (side % 2 == 0 && !(sw / 3..2 * sw / 3).contains(&x))
                                || (side % 2 == 1 && !(sh / 3..2 * sh / 3).contains(&y))
                            {
                                continue;
                            }
                            actual[start + y * sw + x] = 110;
                        }
                    }
                }
                start = end;
            }
            for method in ["average", "extension", "weighted", "inner"] {
                cfg["SampleMode"] = method.into();
                let raw = sampler.sample(&cfg, moved, &actual);
                assert_eq!(sampler.insets(), [a, b]);
                for mid in [86, 220, 355, 489] {
                    if (a > 0) == (mid == 220 || mid == 489) {
                        assert!(
                            raw[mid * 3] < 145,
                            "interior strip sample must differ from the corners"
                        );
                    }
                    assert!(raw[mid * 3] > 60, "{w}x{h} {method} {mid}");
                }
            }
            // An opaque perimeter contains no evidence about the interior.
            let black = frame(f, w / 2, h / 2);
            let dark = sampler.sample(&cfg, moved, &black);
            assert_eq!(sampler.insets(), [a, b]);
            assert!(dark.iter().all(|&v| v == 0));
            for _ in 0..3 {
                sampler.sample(&cfg, f, &data);
            }
            for _ in 0..3 {
                sampler.sample(&cfg, moved, &frame(f, 0, 0));
            }
            assert_eq!(sampler.insets(), [0, 0]);
            cfg["Bars"] = false.into();
            for _ in 0..4 {
                sampler.sample(&cfg, f, &data);
            }
            assert_eq!(sampler.insets(), [0, 0]);
        }
    }
}
