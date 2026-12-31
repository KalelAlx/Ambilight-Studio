use super::*;
use std::io::Read;
use windows_sys::Win32::Media::Audio::{PlaySoundW, SND_ASYNC, SND_MEMORY, SND_NODEFAULT};
fn validate(mut input: impl Read, w: usize, h: usize, mode: &str) -> Result<(), String> {
    let (mut frames, mut tones) = (0, 0);
    let mut read = |buf: &mut [u8]| input.read_exact(buf).map_err(|_| "Capture ended early");
    while mode != "tv-audio" && frames < 6 || mode != "screen" && tones < 6 {
        let mut header = [0; 4];
        read(&mut header)?;
        if header == [0; 4] {
            let mut pcm = [0; 1920];
            read(&mut pcm)?;
            let (mut x, mut y) = (0., 0.);
            for (i, p) in pcm.chunks_exact(4).enumerate() {
                let angle = i as f64 * std::f64::consts::PI / 40.;
                let level = i16::from_le_bytes([p[0], p[1]]) as f64;
                x += level * angle.cos();
                y += level * angle.sin()
            }
            if x.hypot(y) / 240. > 8. {
                tones += 1
            }
        } else {
            if u16::from_le_bytes([header[0], header[1]]) as usize != w
                || u16::from_le_bytes([header[2], header[3]]) as usize != h
            {
                return Err("Unexpected capture size".into());
            }
            read(&mut header)?;
            if header != [16, 0, 15, 0] {
                return Err("Unexpected edge mask or depth".into());
            }
            for (i, expected) in [63u8, 173, 32, 235].into_iter().enumerate() {
                let mut edge = vec![0; 24 * if i % 2 == 0 { w } else { h }];
                read(&mut edge)?;
                let center = if i % 2 == 0 {
                    8 * w + w / 2
                } else {
                    8 + 16 * (h / 2)
                };
                if edge[center].abs_diff(expected) > 18 {
                    return Err(format!("Edge {} color mismatch", i + 1));
                }
            }
            frames += 1
        }
    }
    Ok(())
}
fn tone() -> Vec<u8> {
    let mut wav = b"RIFF".to_vec();
    wav.extend(192036u32.to_le_bytes());
    wav.extend(b"WAVEfmt ");
    wav.extend(16u32.to_le_bytes());
    wav.extend([1, 0, 1, 0]);
    wav.extend(48000u32.to_le_bytes());
    wav.extend(96000u32.to_le_bytes());
    wav.extend([2, 0, 16, 0]);
    wav.extend(b"data");
    wav.extend(192000u32.to_le_bytes());
    for i in 0..96000 {
        wav.extend(((1146. * (i as f64 * std::f64::consts::PI / 40.).sin()) as i16).to_le_bytes())
    }
    wav
}
pub unsafe fn test() -> Result<(), String> {
    if MessageBoxW(null_mut(),wide("Temporarily show a test pattern on each monitor and play a quiet test tone? Close other audio apps first. No frames or audio are saved or sent to WLED. Press Escape to cancel.").as_ptr(),wide("Studio hardware test").as_ptr(),MB_OKCANCEL)!=IDOK{return Err("Test cancelled".into())}
    let mut report = String::new();
    let mut failed = false;
    let wav = tone();
    let list = screens();
    if list.is_empty() {
        return Err("No displays available".into());
    }
    for screen in list {
        let hwnd = window(Some(&screen), true);
        let b = screen.bounds;
        let w = ((b.right - b.left) as usize).next_multiple_of(2);
        let h = ((b.bottom - b.top) as usize).next_multiple_of(2);
        for mode in ["screen", "screen-audio", "tv-audio"] {
            if mode == "tv-audio" && !screen.primary {
                continue;
            }
            std::thread::sleep(Duration::from_millis(180));
            let mut child = Command::new(std::env::current_exe().unwrap())
                .args([
                    "--capture",
                    mode,
                    "60",
                    "100",
                    "30",
                    "16",
                    if mode == "tv-audio" { "0" } else { "15" },
                ])
                .env("STUDIO_DISPLAY", &screen.id)
                .stdout(Stdio::piped())
                .creation_flags(0x08000000)
                .spawn()
                .map_err(|e| e.to_string())?;
            let stream = child.stdout.take().unwrap();
            let result = std::thread::spawn(move || validate(stream, w, h, mode));
            if mode != "screen" {
                PlaySoundW(
                    wav.as_ptr().cast(),
                    null_mut(),
                    SND_MEMORY | SND_ASYNC | SND_NODEFAULT,
                );
            }
            let start = Instant::now();
            let mut msg = zeroed();
            while !result.is_finished() && start.elapsed().as_secs() < 8 && IsWindow(hwnd) != 0 {
                while PeekMessageW(&mut msg, null_mut(), 0, 0, PM_REMOVE) != 0 {
                    TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
                std::thread::sleep(Duration::from_millis(15))
            }
            let timeout = !result.is_finished();
            let _ = child.kill();
            let _ = child.wait();
            if mode != "screen" {
                PlaySoundW(null(), null_mut(), 0);
            }
            if IsWindow(hwnd) == 0 {
                return Err("Test cancelled".into());
            }
            let r = if timeout {
                Err("Timed out".into())
            } else {
                result.join().unwrap_or_else(|_| Err("Read failed".into()))
            };
            failed |= r.is_err();
            report += &format!(
                "{} · {mode} · {}\n",
                screen.name,
                r.err().unwrap_or_else(|| "Passed".into())
            );
        }
        DestroyWindow(hwnd);
    }
    if failed {
        Err(report)
    } else {
        alert(&report);
        Ok(())
    }
}
