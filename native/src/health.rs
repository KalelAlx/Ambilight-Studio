use std::sync::mpsc::SyncSender;
use std::time::{Duration, Instant};
#[derive(Default)]
struct Gap {
    start: Option<Instant>,
    reported: bool,
}
impl Gap {
    fn check(&mut self, tx: &SyncSender<String>, name: &str, missing: bool, threshold: u64) {
        if missing {
            if self.start.get_or_insert_with(Instant::now).elapsed()
                >= Duration::from_millis(threshold)
                && !self.reported
            {
                self.reported = tx.try_send(format!("!{name} started")).is_ok()
            }
        } else if let Some(s) = self.start.take() {
            if self.reported {
                let _ = tx.try_send(format!(
                    "!{name} ended after {} ms",
                    s.elapsed().as_millis()
                ));
            }
            self.reported = false;
        }
    }
}
#[derive(Default)]
pub struct Monitor {
    video: Gap,
    audio: Gap,
    black: Gap,
    failure: bool,
    last: Option<Instant>,
    previous: Vec<u8>,
    hist: Vec<usize>,
    since: f64,
    sends: usize,
    pub motion: String,
}
impl Monitor {
    pub fn check(&mut self, tx: &SyncSender<String>, video: bool, audio: bool, black: bool) {
        self.video.check(tx, "picture feed gap", video, 1800);
        self.audio.check(tx, "audio feed gap", audio, 1000);
        self.black.check(tx, "black output", black, 750)
    }
    pub fn idle(&mut self) {
        self.last = None
    }
    pub fn sent(
        &mut self,
        tx: &SyncSender<String>,
        now: f64,
        bytes: &[u8],
        result: std::io::Result<()>,
    ) {
        if let Err(e) = result {
            if !self.failure {
                let _ = tx.try_send(format!("!UDP send error {e}"));
            }
            self.failure = true;
            return;
        }
        if self.failure {
            let _ = tx.try_send("!UDP sending resumed".into());
            self.failure = false
        }
        if let Some(last) = self.last.replace(Instant::now()) {
            let ms = last.elapsed().as_millis();
            if ms > 500 {
                let _ = tx.try_send(format!("!UDP send gap {ms} ms"));
            }
        }
        self.hist.resize(256, 0);
        let step = bytes
            .iter()
            .zip(&self.previous)
            .map(|(a, b)| a.abs_diff(*b))
            .max()
            .unwrap_or(0);
        self.hist[step as usize] += 1;
        self.sends += 1;
        self.previous.clear();
        self.previous.extend_from_slice(bytes);
        if now - self.since >= 5000. {
            let mut total = 0;
            let p95 = self
                .hist
                .iter()
                .position(|n| {
                    total += n;
                    total * 100 >= self.sends * 95
                })
                .unwrap_or(255);
            self.motion = format!(
                ", LED changes {:.1}/s, peak channel step p95 {p95}/255",
                (self.sends - self.hist[0]) as f64 * 1000. / (now - self.since)
            );
            self.hist.fill(0);
            self.sends = 0;
            self.since = now;
        }
    }
}
