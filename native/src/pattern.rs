use crate::{layout::*, render::Curve};
use serde_json::Value;
use std::time::{SystemTime, UNIX_EPOCH};
pub fn calibration(s: &str, t: &Value) -> Option<Vec<u8>> {
    let mut words = s.split_whitespace();
    let until = words.next()?.parse::<u64>().ok()?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()?
        .as_millis() as u64;
    let v = words
        .map(str::parse::<usize>)
        .collect::<Result<Vec<_>, _>>()
        .ok()?;
    let mode = *v.first()?;
    if until <= now
        || until - now > if mode >= 9 { 60000 } else { 15000 }
        || !(1..=10).contains(&mode)
        || !matches!(v.len(), 6 | 8 | 14)
    {
        return None;
    }
    if v[1..4]
        .iter()
        .any(|&g| g > if mode == 8 { 150 } else { 225 })
        || !(50..=250).contains(&v[4])
        || v[5] > 200
    {
        return None;
    }
    let mut cfg = t.clone();
    for (i, k) in ["Red", "Green", "Blue", "Gamma", "Saturation"]
        .iter()
        .enumerate()
    {
        cfg[*k] = v[i + 1].into()
    }
    let mut levels = [64, 96, 128, 160, 200, 248];
    if mode == 7 {
        if v.len() != 8 || !(100..=1000).contains(&v[6]) || v[7] > 2 {
            return None;
        }
        let knee = [0.75, 0.4, 1.][v[7]];
        levels = [25., 50., 100., 203., 400., 1000.].map(|n| {
            let l = n / v[6] as f64;
            let x = if l <= knee {
                l
            } else {
                1. - (1. - knee) * (1. - knee) / (l + 1. - 2. * knee)
            };
            (255.
                * if x <= 0.0031308 {
                    12.92 * x
                } else {
                    1.055 * x.powf(1. / 2.4) - 0.055
                })
            .round_ties_even() as u8
        });
    } else if mode == 8 && v.len() == 14 {
        if v[6..10].iter().any(|&n| n > 4096)
            || !(1..=4096).contains(&v[6..10].iter().sum::<usize>())
            || v[10] > 15
            || v[11] > 3
            || v[12] > 1
            || v[13] > 4095
        {
            return None;
        }
        for (i, e) in EDGES.iter().enumerate() {
            cfg[format!("{e}Count")] = v[6 + i].into();
            cfg[*e] = (v[10] & (1 << i) != 0).into()
        }
        cfg["StartCorner"] = ["top-left", "top-right", "bottom-right", "bottom-left"][v[11]].into();
        cfg["Direction"] = ["normal", "reverse"][v[12]].into();
        cfg["Offset"] = v[13].into();
        cfg["Segments"] = Value::Null;
    } else if v.len() != 6 {
        return None;
    }
    let curve = Curve::new(&cfg);
    let pixels = map(&cfg);
    let sizes = counts(&cfg);
    let count = pixels.iter().filter(|p| p.sample.is_some()).count();
    let mut index = 0;
    let mut out = vec![0; pixels.len() * 3];
    for (p, d) in pixels.iter().zip(out.chunks_exact_mut(3)) {
        if p.sample.is_none() {
            continue;
        }
        let mut local = (p.pos * pixels.len() as f64) as usize;
        let side = sizes.iter().position(|&n| {
            if local < n {
                true
            } else {
                local -= n;
                false
            }
        })?;
        let len = sizes[side];
        if side >= 2 {
            local = len - 1 - local
        }
        let rgb = match mode {
            1..=3 => {
                let mut c = [0; 3];
                c[mode - 1] = 160;
                c
            }
            4 => [160; 3],
            6 => [160, 104, 72],
            8 => [[160, 0, 0], [0, 160, 0], [0, 0, 160], [160, 160, 0]][side],
            10 if side % 2 == 1 => [
                [160, 80, 80],
                [80, 160, 80],
                [80, 80, 160],
                [80, 160, 160],
                [160, 80, 160],
                [160, 160, 80],
            ][local * 3 / len + if side == 3 { 0 } else { 3 }],
            9 | 10 => [[48, 192, 0, 108][local * 4 / len]; 3],
            _ => {
                let i = index;
                index += 1;
                let b = i * 6 / count;
                let start = (b * count).div_ceil(6);
                let end = ((b + 1) * count).div_ceil(6);
                let gap = (end - start) / 6;
                [if i - start < gap / 2 || end - i <= gap - gap / 2 {
                    0
                } else {
                    levels[b]
                }; 3]
            }
        };
        d.copy_from_slice(&if mode >= 9 {
            rgb.map(|x| ((x as usize * num(t, "Brightness") + 50) / 100) as u8)
        } else {
            curve.correct(rgb, mode <= 3 || mode == 8)
        });
    }
    Some(out)
}
