use serde_json::Value;
pub const EDGES: [&str; 4] = ["Top", "Right", "Bottom", "Left"];
pub const SAMPLES: [usize; 4] = [172, 97, 172, 97];
#[derive(Copy, Clone, Debug, PartialEq, Default)]
pub enum Feed {
    #[default]
    Picture,
    Sound,
    Combined,
}
#[derive(Clone, Copy, Debug, Default)]
pub struct Pixel {
    pub sample: Option<usize>,
    pub feed: Feed,
    pub radius: f64,
    pub pos: f64,
}
pub fn num(t: &Value, k: &str) -> usize {
    t[k].as_u64().unwrap_or(0) as usize
}
pub fn val(t: &Value, k: &str) -> f64 {
    t[k].as_f64().unwrap_or(0.)
}
pub fn text<'a>(t: &'a Value, k: &str) -> &'a str {
    t[k].as_str().unwrap_or_default()
}
pub fn counts(t: &Value) -> [usize; 4] {
    EDGES.map(|e| num(t, &format!("{e}Count")))
}
pub fn map(t: &Value) -> Vec<Pixel> {
    use Feed::*;
    let sizes = counts(t);
    let n = sizes.iter().sum::<usize>();
    assert!((1..=4096).contains(&n));
    let gap = num(t, "CornerGap");
    let main = match text(t, "Lighting") {
        "tv-audio" => Sound,
        "screen-audio" => Combined,
        _ => Picture,
    };
    let corner = match text(t, "StartCorner") {
        "top-left" => 0,
        "top-right" => 1,
        "bottom-right" => 2,
        _ => 3,
    };
    let start = sizes[..corner].iter().sum::<usize>() + num(t, "Offset");
    let axis = |a: usize, b: usize| {
        let len = if a == 0 || b == 0 {
            a.max(b) as f64
        } else {
            (a + b) as f64 / 2.
        };
        if len > 0. {
            len + 2. * gap as f64
        } else {
            0.
        }
    };
    let mut w = axis(sizes[0], sizes[2]);
    let mut h = axis(sizes[1], sizes[3]);
    if w == 0. {
        w = h * 16. / 9.
    }
    if h == 0. {
        h = w * 9. / 16.
    }
    let near = w.min(h) / 2.;
    let far = (w * w + h * h).sqrt() / 2.;
    let mut pixels = vec![Pixel::default(); n];
    let mut logical = 0;
    for (side, &edge) in EDGES.iter().enumerate() {
        let count = sizes[side];
        for j in 0..count {
            let index = if t["Direction"] == "reverse" {
                start + n - 1 - logical
            } else {
                logical + n - start % n
            } % n;
            let mut feed = main;
            let (mut col, mut span) = (j, count);
            let position = if side >= 2 { count - j } else { j + 1 };
            let mut radius = None;
            for part in t["Segments"].as_array().into_iter().flatten() {
                let offset = num(part, "start");
                let len = num(part, "count");
                if part["edge"] != edge
                    || offset == 0
                    || offset > count
                    || len > count + 1 - offset
                    || position < offset
                    || position - offset >= len
                {
                    continue;
                }
                let i = position - offset;
                feed = match text(part, "source") {
                    "Audio only" => {
                        radius = Some((2. * (i as f64 + 0.5) / len as f64 - 1.).abs());
                        Sound
                    }
                    "Screen only" => Picture,
                    "Screen + audio" => Combined,
                    _ => main,
                };
                match text(part, "mode") {
                    "Full edge" => {
                        span = len;
                        col = i
                    }
                    "Reverse edge" => {
                        span = len;
                        col = len - 1 - i
                    }
                    "First corner" => col = 0,
                    "Last corner" => col = count - 1,
                    _ => break,
                }
                if side >= 2 {
                    col = span - 1 - col
                }
                break;
            }
            let along = ((gap + col) as f64 + 0.5) / (span + 2 * gap) as f64;
            let (x, y) = match side {
                0 => (along, 0.),
                1 => (1., along),
                2 => (1. - along, 1.),
                _ => (0., 1. - along),
            };
            let dx = (x - 0.5) * w;
            let dy = (y - 0.5) * h;
            let sample = if gap == 0 {
                col * SAMPLES[side] / span
            } else {
                (along * SAMPLES[side] as f64) as usize
            };
            pixels[index] = Pixel {
                sample: (t[edge] != false).then(|| SAMPLES[..side].iter().sum::<usize>() + sample),
                feed,
                radius: radius.unwrap_or(((dx * dx + dy * dy).sqrt() - near) / (far - near)),
                pos: (logical as f64 + 0.5) / n as f64,
            };
            logical += 1;
        }
    }
    pixels
}
pub fn inputs(pixels: &[Pixel]) -> (bool, bool, bool) {
    let mut modes = (false, false, false);
    for p in pixels.iter().filter(|p| p.sample.is_some()) {
        match p.feed {
            Feed::Picture => modes.0 = true,
            Feed::Sound => modes.1 = true,
            Feed::Combined => {
                modes.0 = true;
                modes.2 = true
            }
        }
    }
    modes
}
