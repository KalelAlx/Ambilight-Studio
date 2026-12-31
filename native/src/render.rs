use crate::{
    audio::{smooth, Audio},
    layout::*,
};
use serde_json::Value;
use std::array::from_fn;
fn peak(x: &[f64]) -> f64 {
    x.iter().copied().fold(0., f64::max)
}
fn byte(x: f64) -> u8 {
    x.round_ties_even() as u8
}
fn alpha(ms: f64, dt: f64) -> f64 {
    if ms <= 0. {
        1.
    } else {
        1. - (-dt / ms).exp()
    }
}
pub struct Curve {
    lut: [f64; 256],
    gains: [f64; 3],
    sat: f64,
    black: u8,
}
impl Curve {
    pub fn new(t: &Value) -> Self {
        let gamma = val(t, "Gamma") / 100.;
        let b = val(t, "Brightness");
        Self {
            lut: from_fn(|i| 255. * (i as f64 / 255.).powf(gamma) * b / 10000.),
            gains: ["Red", "Green", "Blue"].map(|k| val(t, k)),
            sat: val(t, "Saturation") / 100.,
            black: num(t, "Black") as u8,
        }
    }
    pub fn correct(&self, p: [u8; 3], audio: bool) -> [u8; 3] {
        let hi = *p.iter().max().unwrap();
        if hi <= self.black {
            return [0; 3];
        }
        let mut rgb = p;
        if !audio && self.sat != 1. {
            let [r, g, b] = p.map(f64::from);
            let y = (54. * r + 183. * g + 19. * b) / 256.;
            let mut s = self.sat;
            if s > 1. {
                let lo = r.min(g).min(b);
                if hi as f64 > y {
                    s = s.min((255. - y) / (hi as f64 - y))
                }
                if lo < y {
                    s = s.min(y / (y - lo))
                }
            }
            rgb = p.map(|x| byte(y + (x as f64 - y) * s));
        }
        let v: [f64; 3] = from_fn(|i| self.lut[rgb[i] as usize] * self.gains[i]);
        let m = peak(&v);
        let scale = if m > 220. && peak(&self.gains) > 100. {
            (255. - 1225. / (m - 185.)) / m
        } else {
            1.
        };
        v.map(|x| byte(x * scale))
    }
}
fn blur(src: &[f64], dst: &mut [f64], width: usize) {
    let n = src.len() / 3;
    for c in 0..3 {
        let mut left = n - width / 2;
        let mut sum: f64 = (0..width).map(|i| src[(left + i) % n * 3 + c]).sum();
        for j in 0..n {
            dst[3 * j + c] = sum / width as f64;
            sum += src[(left + width) % n * 3 + c] - src[left % n * 3 + c];
            left += 1
        }
    }
}
#[derive(Default)]
struct Filter {
    current: Vec<f64>,
    work: Vec<f64>,
    scratch: Vec<f64>,
    offsets: Vec<usize>,
}
impl Filter {
    fn render(&mut self, pixels: &mut [u8], map: &[Pixel], t: &Value, a: f64, white: [f64; 3]) {
        self.offsets.clear();
        self.work.clear();
        for (i, p) in map.iter().enumerate() {
            let j = i * 3;
            if p.sample.is_none() || p.feed == Feed::Sound {
                self.current[j..j + 3].fill(0.);
                pixels[j..j + 3].fill(0);
                continue;
            }
            self.offsets.push(j);
            self.work
                .extend(pixels[j..j + 3].iter().copied().map(f64::from))
        }
        let n = self.offsets.len();
        if n == 0 {
            return;
        }
        let width = n.min(1 + 2 * (n * num(t, "Blend").pow(2) / 20000));
        if width > 1 {
            self.scratch.resize(3 * n, 0.);
            blur(&self.work, &mut self.scratch, width);
            blur(&self.scratch, &mut self.work, width)
        }
        let floor = 255. * val(t, "Brightness") * val(t, "Glow") / 10000.;
        let mut tint = white.map(|x| x / 100.);
        if floor > 0. && t["GlowColor"] == "average" {
            let totals: [f64; 3] = from_fn(|k| self.work.iter().skip(k).step_by(3).sum());
            let m = peak(&totals);
            let confidence = smooth((m / n as f64 - 2.) / 10.);
            for k in 0..3 {
                tint[k] += confidence * (totals[k] / m.max(1.) - tint[k])
            }
        }
        for (&j, v) in self.offsets.iter().zip(self.work.chunks_exact(3)) {
            let m = peak(v);
            let fill = (floor - m).max(0.);
            for k in 0..3 {
                let target = (v[k] + fill * tint[k]).min(255.);
                let x = &mut self.current[j + k];
                *x += (target - *x) * a;
                pixels[j + k] = byte(*x)
            }
            if a < 1. && floor == 0. && m < 0.5 {
                end_fade(&mut pixels[j..j + 3])
            }
        }
    }
}
fn end_fade(p: &mut [u8]) {
    if p.iter().all(|&v| v <= 1) {
        p.fill(0)
    }
}
#[derive(Default)]
struct Ramp {
    start: f64,
    period: f64,
    duration: f64,
    origin: Vec<u8>,
    last: Vec<u8>,
    output: Vec<u8>,
}
impl Ramp {
    fn render(&mut self, frame: &[u8], now: f64, ms: f64, hz: f64) -> f64 {
        let step = 1000. / hz;
        if self.last != frame {
            let gap = now - self.start;
            let large = frame
                .iter()
                .zip(&self.last)
                .filter(|(a, b)| a.abs_diff(**b) >= 80)
                .count();
            let falling = frame
                .iter()
                .zip(&self.last)
                .map(|(&a, &b)| a as i32 - b as i32)
                .sum::<i32>()
                < 0;
            let cut = self.last.is_empty() || gap > 350. || large * 6 >= frame.len();
            self.start = now;
            self.last.clear();
            self.last.extend_from_slice(frame);
            if cut {
                self.period = 0.;
                self.duration = 0.;
                self.output.clone_from(&self.last);
                return if falling { ms } else { 0. };
            }
            self.period = if self.period == 0. {
                gap
            } else {
                self.period + 0.35 * (gap - self.period)
            };
            self.duration = if self.period > step * 2. {
                110f64.min(self.period).min(2. * ms + step)
            } else {
                0.
            };
            self.origin.clone_from(&self.output);
        }
        let a = if self.duration <= 0. {
            1.
        } else {
            ((now - self.start + step) / self.duration).min(1.)
        };
        if a >= 1. {
            self.output.clone_from(&self.last)
        } else {
            for (i, x) in self.output.iter_mut().enumerate() {
                *x = byte(self.origin[i] as f64 + a * (self.last[i] as f64 - self.origin[i] as f64))
            }
        }
        (ms - (self.duration - step).max(0.) * 0.5).max(0.)
    }
}
#[derive(Default)]
pub struct Render {
    pub pixels: Vec<u8>,
    picture: Vec<f64>,
    sound: Vec<f64>,
    gains: Vec<f64>,
    from: Vec<u8>,
    gain_from: Vec<f64>,
    previous: f64,
    transition: f64,
    last_mode: String,
    effect: String,
    filter: Option<Filter>,
    ramp: Ramp,
    first_audio: bool,
}
impl Render {
    pub fn configure(&mut self, t: &Value, map: &[Pixel], now: f64) {
        let n = map.len();
        let (picture, _, combined) = inputs(map);
        if self.pixels.len() != n * 3 {
            *self = Self {
                pixels: vec![0; n * 3],
                picture: vec![0.; 1614],
                sound: vec![0.; n * 3],
                gains: vec![0.; n],
                from: vec![0; n * 3],
                gain_from: vec![1.; n],
                previous: now,
                ..Self::default()
            };
        }
        self.ramp = Ramp::default();
        let mode = text(t, "Lighting");
        let effect = text(
            t,
            if combined {
                "PictureAudioReaction"
            } else {
                "AudioReaction"
            },
        );
        if mode != self.last_mode || effect != self.effect {
            self.from.clone_from(&self.pixels);
            if self.last_mode == "screen-audio" {
                self.gain_from.clone_from(&self.gains)
            } else {
                self.gain_from.fill(1.)
            }
            self.transition = now;
            self.last_mode = mode.into();
            self.effect = effect.into();
            self.first_audio = true;
        }
        if picture && (num(t, "Blend") > 0 || num(t, "Glow") > 0) {
            self.filter.get_or_insert_with(|| Filter {
                current: self.pixels.iter().copied().map(f64::from).collect(),
                ..Filter::default()
            });
        } else {
            self.filter = None
        }
    }
    pub fn draw(
        &mut self,
        t: &Value,
        curve: &Curve,
        map: &[Pixel],
        raw: &[u8; 1614],
        sound: Audio,
        now: f64,
    ) {
        let (picture, solo, combined) = inputs(map);
        let dt = now - self.previous;
        self.previous = now;
        let mut ms = val(t, "Smooth");
        let mix = smooth((now - self.transition) / 180.);
        let aa = if self.first_audio {
            1.
        } else {
            alpha(
                val(t, "AudioSmoothing") * (0.36 + 0.42 * sound.variation),
                dt.min(60.),
            )
        };
        self.first_audio = false;
        let mut calibrated = [0u8; 1614];
        if picture {
            let interpolate = t["FrameInterpolation"] == true && ms > 0.;
            if interpolate {
                for (dst, src) in calibrated.chunks_exact_mut(3).zip(raw.chunks_exact(3)) {
                    dst.copy_from_slice(&curve.correct(src.try_into().unwrap(), false))
                }
                ms = self.ramp.render(&calibrated, now, ms, val(t, "SendHz"));
            }
            let source = if interpolate {
                self.ramp.output.as_slice()
            } else {
                raw
            };
            let a = alpha(ms, dt);
            for (i, dst) in calibrated.chunks_exact_mut(3).enumerate() {
                let src = &source[i * 3..i * 3 + 3];
                let v = from_fn(|k| {
                    let cur = &mut self.picture[i * 3 + k];
                    let target = src[k] as f64;
                    if self.filter.is_some() || ms == 0. {
                        *cur = target
                    } else {
                        *cur += (target - *cur) * a
                    }
                    byte(*cur)
                });
                dst.copy_from_slice(&if interpolate {
                    v
                } else {
                    curve.correct(v, false)
                });
                if self.filter.is_none() && ms > 0. && src == [0, 0, 0] {
                    end_fade(dst)
                }
            }
            for (p, dst) in map.iter().zip(self.pixels.chunks_exact_mut(3)) {
                if let Some(j) = p.sample {
                    dst.copy_from_slice(&calibrated[3 * j..3 * j + 3])
                } else {
                    dst.fill(0)
                }
            }
        }
        if solo || !picture {
            let name = text(t, "AudioReaction");
            for (i, p) in map.iter().enumerate() {
                let col = if p.sample.is_some() {
                    curve.correct(sound.effect(name, p, now).1, true)
                } else {
                    [0; 3]
                };
                for (k, x) in col.into_iter().enumerate() {
                    let j = 3 * i + k;
                    let cur = &mut self.sound[j];
                    if p.sample.is_none() {
                        *cur = 0.
                    } else {
                        *cur += aa * (x as f64 - *cur)
                    }
                    if !picture || p.feed == Feed::Sound {
                        self.pixels[j] = byte(*cur)
                    }
                }
            }
        }
        if mix < 1. && !combined {
            for (x, &from) in self.pixels.iter_mut().zip(&self.from) {
                *x = byte(from as f64 + mix * (*x as f64 - from as f64))
            }
        }
        if let Some(f) = &mut self.filter {
            f.render(&mut self.pixels, map, t, alpha(ms, dt), curve.gains)
        }
        let blend = val(t, "AudioBlend") / 100.;
        let strength = blend * (1.5 - 0.5 * blend);
        let ceiling = 255. * val(t, "Brightness") / 100.;
        let floor = ceiling * val(t, "Glow") / 100.;
        let effect = t["PictureAudioReaction"].as_str().unwrap_or("intensity");
        for (i, p) in map.iter().enumerate() {
            let dst = &mut self.pixels[i * 3..i * 3 + 3];
            if p.sample.is_none() {
                dst.fill(0);
                continue;
            }
            if picture && p.feed == Feed::Sound {
                for k in 0..3 {
                    dst[k] = byte(self.sound[i * 3 + k])
                }
            }
            if !combined || p.feed != Feed::Combined || blend == 0. {
                self.gains[i] = 1.;
                continue;
            }
            let mut gain = if effect == "intensity" {
                1. + strength * sound.intensity
            } else {
                let amount = sound.effect(effect, p, now).0;
                let response = amount + blend * blend * (smooth(amount / 0.55) - amount);
                1. - strength * (1. - response)
            };
            if mix < 1. {
                gain = self.gain_from[i] + (gain - self.gain_from[i]) * mix
            }
            self.gains[i] += aa * (gain - self.gains[i]);
            gain = self.gains[i];
            let max = *dst.iter().max().unwrap() as f64;
            if max > 0. {
                if effect == "intensity" {
                    gain = 1. + (gain - 1.).clamp(0., 1.) * (ceiling / max - 1.).clamp(0., 3.)
                } else {
                    gain = gain.max((floor / max).min(1.))
                }
                for x in dst {
                    *x = byte(*x as f64 * gain)
                }
            }
        }
    }
}
