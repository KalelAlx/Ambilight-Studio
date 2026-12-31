use crate::layout::{val, Pixel};
use serde_json::Value;
use std::f64::consts::TAU;

#[derive(Default, Clone, Copy)]
pub struct Audio {
    pub level: f64,
    pub intensity: f64,
    pub bands: [f64; 3],
    pub ambient: f64,
    pub beat: f64,
    pub variation: f64,
    pub rms: u8,
    pub peak: u8,
    pub gain: f64,
    pub id: u64,
    pub window: f64,
    pub rise: f64,
}
#[derive(Default)]
pub struct Analyzer {
    channels: [[f64; 4]; 2],
    ref_level: f64,
    db: f64,
    fast: [f64; 2],
    bed: [f64; 2],
    energy: f64,
    rise: f64,
    count: u32,
    high: f64,
    stereo: f64,
    music: f64,
    cool: f64,
    hold: f64,
    disarmed: bool,
    out: Audio,
}
fn unit(x: f64) -> f64 {
    x.clamp(0., 1.)
}
pub fn meter(x: f64) -> u8 {
    (255. * unit(x)).round_ties_even() as u8
}
fn follow(v: &mut f64, t: f64, time: f64) {
    *v = t + (*v - t) * (-0.01 / time).exp()
}
fn envelope(v: &mut f64, t: f64, a: f64, r: f64) {
    follow(v, t, if t > *v { a } else { r })
}
fn display(x: f64, g: f64) -> f64 {
    1. - (-8. * x * g).exp()
}
pub fn smooth(x: f64) -> f64 {
    let x = unit(x);
    x * x * (3. - 2. * x)
}
impl Analyzer {
    pub fn analyze(&mut self, block: &[u8], t: &Value) -> Audio {
        let mut energy = [0.; 4];
        let mut side = 0.;
        let mut peak = 0f64;
        let [sub, lo, hi] = [22., 115., 2000.].map(|hz| 1. - (-TAU * hz / 48000.).exp());
        for pair in block.chunks_exact(4) {
            let lr = [0, 2].map(|j| i16::from_le_bytes([pair[j], pair[j + 1]]) as f64 / 32768.);
            side += (lr[0] - lr[1]).powi(2);
            for (x, [dc, l1, l2, m]) in lr.into_iter().zip(&mut self.channels) {
                *dc += sub * (x - *dc);
                let s = x - *dc;
                *l1 += lo * (s - *l1);
                *l2 += lo * (*l1 - *l2);
                *m += hi * (s - *m);
                for (e, y) in energy.iter_mut().zip([s, *l2, *m - *l1, s - *m]) {
                    *e += y * y
                }
                peak = peak.max(s.abs())
            }
        }
        let raw = (energy[0] / 960.).sqrt();
        if raw > 0.003 {
            if self.ref_level == 0. {
                self.ref_level = raw
            }
            envelope(&mut self.ref_level, raw, 0.65, 2.8);
            envelope(
                &mut self.db,
                (20. * (0.085 / self.ref_level).log10()).clamp(-20., 12.),
                3.,
                0.7,
            );
        }
        let gain = 10f64.powf(self.db / 20.);
        let [rms, low, mid, high] = energy.map(|e| (e / 960.).sqrt() * gain);
        let scale = val(t, "AudioSensitivity") / 100.;
        let gate = unit((rms - 0.0015) / 0.006);
        follow(&mut self.fast[0], rms, 0.022);
        follow(&mut self.fast[1], low, 0.028);
        let novelty = ((self.fast[0] - self.bed[0]) / (0.025 + self.bed[0]))
            .max((self.fast[1] - self.bed[1]) / (0.018 + self.bed[1]));
        let o = &mut self.out;
        self.energy += rms * rms;
        if rms > 0.013 {
            self.rise = self.rise.max(novelty)
        }
        self.count += 1;
        if self.count == 25 {
            let window = (1000. * unit((self.energy / 25.).sqrt())).round_ties_even();
            o.rise = (100. * unit(self.rise)).round_ties_even();
            let jump = (window - o.window).abs() / 20f64.max(window.max(o.window));
            let activity = if window < 4. {
                0.
            } else {
                unit(0.75 * jump + 0.45 * o.rise / 100.)
            };
            o.variation +=
                (activity - o.variation) * if activity > o.variation { 0.12 } else { 0.05 };
            o.window = window;
            o.id += 1;
            self.count = 0;
            self.energy = 0.;
            self.rise = 0.;
        }
        follow(&mut self.bed[0], self.fast[0], 0.16);
        follow(&mut self.bed[1], self.fast[1], 0.20);
        let treble = (high - self.high) / (0.012 + self.high);
        follow(&mut self.high, high, 0.12);
        follow(
            &mut self.stereo,
            unit((side / (2. * energy[0] + 1e-8)).sqrt()),
            0.07,
        );
        let base = rms.max(0.012);
        let air = unit((high / base - 0.32) * 3.);
        let width = unit((self.stereo - 0.07) * 3.);
        let texture = width.max(unit((low / base - 0.4) * 3.6)).max(air * 0.55);
        envelope(&mut self.music, texture * gate, 0.065, 0.23);
        let presence = self.music.max(unit((low / base - 0.32) * 4.5) * gate);
        let rise = novelty.max(treble * 0.45);
        let evidence = presence.max(air).max(width);
        self.cool -= 0.01;
        if rise < 0.075 {
            self.disarmed = false
        }
        if !self.disarmed && self.cool <= 0. && rms > 0.013 && rise > 0.15 && evidence > 0.15 {
            self.hold = 0.045;
            self.cool = 0.135;
            self.disarmed = true;
            o.beat = 0.;
        }
        if self.hold > 0. {
            o.beat = o
                .beat
                .max(unit((0.42 + 0.8 * rise) * scale) * gate * evidence);
            self.hold -= 0.01
        } else {
            follow(&mut o.beat, 0., 0.065)
        }
        let accent = o.beat.max(unit(novelty * 2.4) * gate * presence);
        let bed = display(rms, scale) * gate * self.music;
        let fade = val(t, "AudioSmoothing") * 0.001;
        let soft = fade * 0.1;
        envelope(
            &mut o.level,
            unit(0.75 * bed + 0.65 * accent),
            0.020 + soft,
            0.115 + fade,
        );
        envelope(
            &mut o.intensity,
            unit(0.30 * bed + 0.97 * accent),
            0.016 + soft,
            0.075 + fade,
        );
        let amp = gate * (0.90 * self.music + 1.65 * accent);
        for (i, (x, a, r)) in [
            (low, 0.018, 0.13),
            (mid, 0.022, 0.115),
            (high, 0.015, 0.085),
        ]
        .into_iter()
        .enumerate()
        {
            envelope(
                &mut o.bands[i],
                unit(amp * display(x, scale)),
                a + soft,
                r + fade,
            )
        }
        envelope(&mut o.ambient, o.level, 0.12, 0.20);
        o.gain = gain;
        o.rms = meter(rms * 4.);
        o.peak = meter(peak * gain);
        *o
    }
}
impl Audio {
    pub fn effect(&self, name: &str, p: &Pixel, now: f64) -> (f64, [u8; 3]) {
        let (amount, color) = match name {
            "pulse" => (
                self.level * smooth(0.5 + (0.10 + 1.02 * self.level - p.radius) / 0.42),
                [42., 142., 172.],
            ),
            "bass" => (
                self.bands[0] * (0.20 + 0.8 * (0.5 + 0.5 * (2. * TAU * p.pos - now / 650.).cos())),
                [24., 90., 145.],
            ),
            "beat" => (self.level, [164., 196., 210.]),
            "ambient" => {
                let glow = 0.5 + 0.5 * (TAU * p.pos - now / 2100.).cos();
                (
                    self.ambient * (0.12 + 0.88 * glow * glow),
                    [26., 112., 136.],
                )
            }
            _ => {
                let mask = self
                    .bands
                    .map(|b| smooth((1.12 * b.sqrt() - p.radius) / 0.10));
                let [l, m, h] = [0, 1, 2].map(|k| mask[k] * self.bands[k]);
                let scale = 1. / 1f64.max(l + m + h);
                let rgb = [
                    55. * l + 42. * m + 145. * h,
                    78. * l + 148. * m + 177. * h,
                    126. * l + 137. * m + 180. * h,
                ]
                .map(|v| (v * scale).round_ties_even() as u8);
                let max = |b: [f64; 3]| b.into_iter().fold(0f64, f64::max);
                return (unit(10. * max(self.bands)) * max(mask), rgb);
            }
        };
        (amount, color.map(|x| (amount * x).round_ties_even() as u8))
    }
    pub fn status(self) -> String {
        let [b, m, t] = self.bands.map(meter);
        format!("audio input {}, audio rms {}, audio peak {}, audio level {}, audio bands {b}/{m}/{t}, beat {}, audio normalization {:.2}x",if self.id>0{"receiving"}else{"waiting"},self.rms,self.peak,meter(self.level),meter(self.beat),self.gain)
    }
}
