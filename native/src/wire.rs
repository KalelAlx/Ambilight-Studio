use std::{
    io,
    net::{Ipv4Addr, UdpSocket},
};
pub fn destination(config: &str, allowed: &str, gate: &str) -> Option<Ipv4Addr> {
    let ip = config.parse::<Ipv4Addr>().ok()?;
    (ip.is_private() && config == allowed && gate == config).then_some(ip)
}
// Refresh static frames well inside WLED's realtime timeout. Never suppress
// a change, a protocol switch, a retry or the first frame after resume.
#[derive(Default)]
pub struct Refresh {
    last: Vec<u8>,
    sent: Option<(Ipv4Addr, bool, f64)>,
}
impl Refresh {
    pub fn due(&self, ip: Ipv4Addr, raw: bool, bytes: &[u8], now: f64) -> bool {
        self.sent.is_none_or(|(dest, protocol, at)| {
            dest != ip || protocol != raw || now - at >= 250. || self.last != bytes
        })
    }
    pub fn delivered(&mut self, ip: Ipv4Addr, raw: bool, bytes: &[u8], now: f64) {
        self.last.clear();
        self.last.extend_from_slice(bytes);
        self.sent = Some((ip, raw, now));
    }
    pub fn reset(&mut self) {
        self.sent = None;
    }
}

#[derive(Default)]
pub struct Sender {
    seq: u8,
}
impl Sender {
    pub fn send(
        &mut self,
        socket: &UdpSocket,
        ip: Ipv4Addr,
        raw: bool,
        bytes: &[u8],
    ) -> io::Result<()> {
        self.packets(raw, bytes, |packet| {
            socket
                .send_to(packet, (ip, if raw { 21324 } else { 4048 }))
                .map(|_| ())
        })
    }
    pub(super) fn packets(
        &mut self,
        raw: bool,
        bytes: &[u8],
        mut emit: impl FnMut(&[u8]) -> io::Result<()>,
    ) -> io::Result<()> {
        let mut packet = [0u8; 1450];
        for (i, chunk) in bytes.chunks(1440).enumerate() {
            let offset = i * 1440;
            let header = if raw {
                packet[..2].copy_from_slice(&[4, 2]);
                packet[2..4].copy_from_slice(&((offset / 3) as u16).to_be_bytes());
                4
            } else {
                self.seq = self.seq % 15 + 1;
                packet[..4].copy_from_slice(&[
                    64 + u8::from(offset + chunk.len() == bytes.len()),
                    self.seq,
                    11,
                    1,
                ]);
                packet[4..8].copy_from_slice(&(offset as u32).to_be_bytes());
                packet[8..10].copy_from_slice(&(chunk.len() as u16).to_be_bytes());
                10
            };
            packet[header..header + chunk.len()].copy_from_slice(chunk);
            emit(&packet[..header + chunk.len()])?;
        }
        Ok(())
    }
}
