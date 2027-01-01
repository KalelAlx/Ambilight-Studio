use super::*;
#[test]
fn gated() {
    let ip = "192.168.1.2";
    assert!(wire::destination(ip, ip, ip).is_some());
    for other in ["", "192.168.1.3", "127.0.0.1", "8.8.8.8"] {
        assert!(wire::destination(ip, ip, other).is_none());
        assert!(wire::destination(ip, other, ip).is_none());
    }
    assert!(wire::destination("8.8.8.8", "8.8.8.8", "8.8.8.8").is_none());
}
#[test]
fn packet_boundaries() {
    let data = (0..495 * 3).map(|i| i as u8).collect::<Vec<_>>();
    for raw in [true, false] {
        let mut packets = Vec::new();
        wire::Sender::default()
            .packets(raw, &data, |p| {
                packets.push(p.to_owned());
                Ok(())
            })
            .unwrap();
        assert_eq!(packets.len(), 2);
        let n = if raw { 4 } else { 10 };
        if raw {
            assert_eq!(&packets[0][..n], &[4, 2, 0, 0]);
            assert_eq!(&packets[1][..n], &[4, 2, 1, 224]);
        } else {
            assert_eq!(&packets[0][..n], &[64, 1, 11, 1, 0, 0, 0, 0, 5, 160]);
            assert_eq!(&packets[1][..n], &[65, 2, 11, 1, 0, 0, 5, 160, 0, 45]);
        }
        assert_eq!([&packets[0][n..], &packets[1][n..]].concat(), data)
    }
}
#[test]
fn every_edge_mask() {
    let fields: Vec<Value> = serde_json::from_str(include_str!("../../controls.json")).unwrap();
    let mut cfg = json!({});
    for field in fields {
        cfg[text(&field, "key")] = field["default"].clone()
    }
    for mask in 1..16 {
        for depth in [1, 13, 48] {
            let f = Format {
                offset: [0, 0],
                w: 320,
                h: 180,
                depth,
                mask,
            };
            let bytes = vec![128; f.bytes()];
            let edges = f.preview(&bytes);
            let mut sampler = Sampler::default();
            for i in 0..4 {
                assert_eq!(
                    edges["edges"][i].as_str().is_some_and(|x| !x.is_empty()),
                    mask & (1 << i) != 0
                )
            }
            for mode in [
                "average",
                "highlight",
                "inner",
                "side",
                "extension",
                "accent",
            ] {
                cfg["SampleMode"] = mode.into();
                cfg["Depth"] = depth.into();
                let _ = sampler.sample(&cfg, f, &bytes);
            }
        }
    }
}
#[test]
fn markers() {
    let cfg = json!({"Brightness":100,"TopCount":1,"RightCount":1,"BottomCount":1,"LeftCount":1,"StartCorner":"top-left"});
    let now = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap()
        .as_millis();
    let run = |stamp| pattern::calibration(&format!("{stamp} 8 100 100 100 100 0"), &cfg);
    assert!(run(now - 1).is_none());
    assert!(run(now + 20000).is_none());
    assert_eq!(
        run(now + 5000).unwrap(),
        [160, 0, 0, 0, 160, 0, 0, 0, 160, 160, 160, 0]
    );
}

#[test]
fn loopback_mode_cycles() {
    let rx = UdpSocket::bind("127.0.0.1:0").unwrap();
    rx.set_read_timeout(Some(Duration::from_secs(1))).unwrap();
    let tx = UdpSocket::bind("127.0.0.1:0").unwrap();
    let mut sender = wire::Sender::default();
    let mut engine = Render::default();
    let mut cfg = json!({});
    let fields: Vec<Value> = serde_json::from_str(include_str!("../../controls.json")).unwrap();
    for field in fields {
        cfg[text(&field, "key")] = field["default"].clone();
    }
    let curve = Curve::new(&cfg);
    let mut seq = 0;
    for size in [1, 479, 480, 481, 495, 4096] {
        cfg["Leds"] = size.into();
        for edge in EDGES {
            cfg[format!("{edge}Count")] = if edge == "Top" { size } else { 0 }.into();
        }
        for step in 0..30 {
            cfg["Lighting"] = ["screen", "screen-audio", "tv-audio"][step % 3].into();
            let pixels = map(&cfg);
            let now = step as f64 * 40.;
            engine.configure(&cfg, &pixels, now);
            engine.draw(
                &cfg,
                &curve,
                &pixels,
                &[190; 1614],
                Audio::default(),
                now + 20.,
            );
            for raw in [false, true] {
                let mut frame = Vec::new();
                sender
                    .packets(raw, &engine.pixels, |packet| {
                        tx.send_to(packet, rx.local_addr()?)?;
                        let mut buf = [0; 1450];
                        let (len, from) = rx.recv_from(&mut buf)?;
                        assert_eq!(from, tx.local_addr()?);
                        if raw {
                            assert_eq!(
                                u16::from_be_bytes([buf[2], buf[3]]) as usize * 3,
                                frame.len()
                            );
                            frame.extend_from_slice(&buf[4..len]);
                        } else {
                            seq = seq % 15 + 1;
                            assert_eq!(buf[1], seq);
                            assert_eq!(
                                u32::from_be_bytes(buf[4..8].try_into().unwrap()) as usize,
                                frame.len()
                            );
                            assert_eq!(u16::from_be_bytes([buf[8], buf[9]]) as usize, len - 10);
                            frame.extend_from_slice(&buf[10..len]);
                            assert_eq!(buf[0] & 1 != 0, frame.len() == engine.pixels.len());
                        }
                        Ok(())
                    })
                    .unwrap();
                assert_eq!(frame, engine.pixels);
            }
        }
    }
}

#[test]
fn static_output_refresh_and_resume() {
    let mut refresh = wire::Refresh::default();
    let ip = "192.168.1.20".parse().unwrap();
    let mut frame = vec![42; 495 * 3];
    let mut sends = 0;
    for i in 0..600 {
        let now = i as f64 * 1000. / 60.;
        if refresh.due(ip, false, &frame, now) {
            sends += 1;
            refresh.delivered(ip, false, &frame, now);
        }
    }
    assert_eq!(sends, 40);
    assert!(!refresh.due(ip, false, &frame, 9999.));
    assert!(refresh.due(ip, true, &frame, 9999.));
    assert!(refresh.due("192.168.1.21".parse().unwrap(), false, &frame, 9999.));
    refresh.reset();
    assert!(refresh.due(ip, false, &frame, 9999.));
    for i in 0..600 {
        frame[1484] ^= 1;
        let now = 10000. + i as f64 * 1000. / 60.;
        assert!(refresh.due(ip, false, &frame, now));
        refresh.delivered(ip, false, &frame, now);
    }
}
