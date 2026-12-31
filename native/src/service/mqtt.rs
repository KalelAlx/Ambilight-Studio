use super::*;
use rumqttc::{
    AsyncClient, Event, LastWill, MqttOptions, Packet, QoS, TlsConfiguration, Transport,
};
use sha2::{Digest, Sha256};
pub const CONTROLS: [(&str, &str, &str); 9] = [
    ("sync", "Sync", "Sync"),
    ("mode", "Lighting", "Lighting mode"),
    ("audio_sensitivity", "AudioSensitivity", "Audio sensitivity"),
    ("brightness", "Brightness", "Brightness"),
    ("saturation", "Saturation", "Saturation"),
    ("smoothing", "Smooth", "Smoothing"),
    ("blend", "Blend", "Color blending"),
    ("glow", "Glow", "Minimum glow"),
    ("audio_intensity", "AudioBlend", "Audio intensity"),
];
const FILE: &str = "runtime/mqtt-cleanup.json";
fn hash(s: &str) -> String {
    format!("{:x}", Sha256::digest(s.as_bytes()))
}
fn state(cfg: &Config) -> String {
    let mut v = json!({});
    for (slug, k, _) in CONTROLS {
        let f = config::field(&cfg.fields, k).unwrap();
        let x = &cfg.v[k];
        v[slug] = if k == "Sync" {
            if x == true {
                "ON".into()
            } else {
                "OFF".into()
            }
        } else if f["options"].is_object() {
            f["options"][strv(x)].clone()
        } else {
            x.clone()
        };
    }
    v.to_string()
}
fn patch(cfg: &Config, s: &str) -> Option<V> {
    let (item, raw) = s.split_once('=')?;
    let (_, key, _) = CONTROLS.into_iter().find(|(slug, _, _)| item == *slug)?;
    let f = config::field(&cfg.fields, key)?;
    let val: V = if key == "Sync" {
        match raw {
            "ON" => true.into(),
            "OFF" => false.into(),
            _ => return None,
        }
    } else if let Some(options) = f["options"].as_object() {
        options
            .iter()
            .find(|(k, v)| *k == raw || **v == raw)?
            .0
            .clone()
            .into()
    } else {
        let num = raw.parse::<f64>().ok()?;
        if num.fract() != 0. || num < 0. {
            return None;
        }
        (num as u64).into()
    };
    Some(json!({(key):val}))
}
fn entities(cfg: &Config, id: &str, base: &str, name: &str) -> Vec<(String, String)> {
    let mut out = vec![];
    let mut add = |kind: &str, slug: &str, label: &str, mut v: V| {
        v["name"] = format!("Ambilight {label}").into();
        v["unique_id"] = format!("{id}_ambilight_{slug}").into();
        v["command_topic"] = format!("{base}/set").into();
        v["availability_topic"] = format!("{base}/availability").into();
        v["retain"] = false.into();
        v["device"] = json!({"identifiers":[id],"name":name});
        out.push((
            format!("homeassistant/{kind}/{id}/ambilight_{slug}/config"),
            v.to_string(),
        ))
    };
    for (a, label) in [("start", "Start"), ("stop", "Stop"), ("restart", "Restart")] {
        add("button", a, label, json!({"payload_press":a}))
    }
    for (slug, key, label) in CONTROLS {
        let f = config::field(&cfg.fields, key).unwrap();
        let mut v = json!({"state_topic":format!("{base}/state"),"value_template":format!("{{{{ value_json.{slug} }}}}")});
        let kind = if key == "Sync" {
            v["payload_on"] = "sync=ON".into();
            v["payload_off"] = "sync=OFF".into();
            v["state_on"] = "ON".into();
            v["state_off"] = "OFF".into();
            "switch"
        } else {
            v["command_template"] = format!("{slug}={{{{ value }}}}").into();
            if let Some(o) = f["options"].as_object() {
                v["options"] = json!(o.values().collect::<Vec<_>>());
                "select"
            } else {
                for k in ["min", "max"] {
                    v[k] = f[k].clone()
                }
                v["step"] = 1.into();
                if !f["unit"].is_null() {
                    v["unit_of_measurement"] = f["unit"].clone()
                }
                "number"
            }
        };
        add(kind, slug, label, v)
    }
    out.push((
        format!("homeassistant/select/{id}/ambilight_audio_profile/config"),
        String::new(),
    ));
    out
}
fn record(app: &Shared, text: &str) {
    app.lock().unwrap().mqtt = text.into()
}
async fn session(app: &Shared, opts: V, enabled: bool) -> Result<(), String> {
    let host = strv(&opts["host"]);
    if host.is_empty() || opts["enabled"] == false {
        return Err("Configure mqtt.json in Application Support/Ambilight Studio".into());
    }
    let raw = strv(&opts["clientId"]);
    if raw.is_empty() {
        return Err("Set clientId in mqtt.json".into());
    }
    let id: String = raw
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
                (b as char).to_string()
            } else {
                format!("_{b:02X}")
            }
        })
        .collect();
    let prefix = opts["topicPrefix"].as_str().unwrap_or("vetro");
    let base = format!("{prefix}/{id}/ambilight");
    let tls = opts["tls"] == true;
    let port = opts["port"]
        .as_u64()
        .unwrap_or(if tls { 8883 } else { 1883 });
    let broker = hash(&json!([host, port, tls, id]).to_string());
    let mut known = json_file(FILE).as_array().cloned().unwrap_or_default();
    let owned = json!({"broker":broker,"prefix":prefix});
    let old = hash(&json!([broker, prefix]).to_string());
    if !enabled && !known.iter().any(|v| v["broker"] == broker || *v == old) {
        return Err("Waiting to remove MQTT buttons".into());
    }
    if !(1..=65535).contains(&port) {
        return Err("Invalid MQTT port".into());
    }
    let mut settings = MqttOptions::new(format!("amb-{}", &hash(&id)[..18]), host, port as u16);
    if tls {
        settings.set_transport(Transport::Tls(if let Some(ca) = opts["ca"].as_str() {
            TlsConfiguration::SimpleNative {
                ca: ca.as_bytes().to_owned(),
                client_auth: None,
            }
        } else {
            TlsConfiguration::Native
        }));
    }
    if let Some(name) = opts["username"].as_str() {
        settings.set_credentials(name, strv(&opts["password"]));
    }
    let available = format!("{base}/availability");
    let command = format!("{base}/set");
    settings.set_last_will(LastWill::new(&available, "offline", QoS::AtLeastOnce, true));
    settings.set_keep_alive(Duration::from_secs(15));
    let (client, mut eventloop) = AsyncClient::new(settings, 128);
    let mut tick = tokio::time::interval(Duration::from_millis(500));
    tick.tick().await;
    let mut connected = false;
    let mut ready = false;
    let mut last = String::new();
    let mut action_at = 0;
    let mut closing = false;
    let mut cleanup = None;
    let mut outstanding = 0usize;
    let publish = |topic: &str, body: &str| {
        client
            .try_publish(topic, QoS::AtLeastOnce, true, body.as_bytes())
            .map_err(|_| "MQTT state publish failed")
    };
    record(app, "Connecting");
    loop {
        let event = tokio::select! {
            _=tick.tick(),if connected=>None,
            result=eventloop.poll()=>Some(result.map_err(|_|"Reconnecting")?),
        };
        match event {
            None => {
                let s = app.lock().unwrap();
                if !closing && (s.cfg.v["HaButtons"] != enabled || json_file("mqtt.json") != opts) {
                    if !ready {
                        return Ok(());
                    }
                    closing = true;
                    cleanup = Some(Instant::now());
                    publish(&available, "offline")?;
                    outstanding += 1;
                    for (topic, _) in entities(&s.cfg, &id, &base, "") {
                        publish(&topic, "")?;
                        outstanding += 1
                    }
                    publish(&format!("{base}/state"), "")?;
                    outstanding += 1;
                }
                if cleanup.is_some_and(|t: Instant| t.elapsed() > Duration::from_secs(10)) {
                    return Err("Waiting to remove MQTT buttons".into());
                }
                if ready && !closing {
                    let text = state(&s.cfg);
                    if last != text {
                        publish(&format!("{base}/state"), &text)?;
                        outstanding += 1;
                        last = text
                    }
                }
            }
            Some(Event::Incoming(Packet::ConnAck(_))) => {
                connected = true;
                tick.reset();
                client
                    .try_subscribe(&command, QoS::AtMostOnce)
                    .map_err(|_| "MQTT connection error")?;
            }
            Some(Event::Incoming(Packet::SubAck(sub))) => {
                if sub
                    .return_codes
                    .iter()
                    .any(|r| matches!(r, rumqttc::SubscribeReasonCode::Failure))
                {
                    return Err("Broker refused the command subscription".into());
                }
                let mut s = app.lock().unwrap();
                if (s.cfg.v["HaButtons"] == true) != enabled {
                    return Ok(());
                }
                for entry in &known {
                    if entry["broker"] != broker && *entry != old {
                        continue;
                    }
                    let other = entry["prefix"].as_str().unwrap_or(prefix);
                    if enabled && other == prefix {
                        continue;
                    }
                    let b = format!("{other}/{id}/ambilight");
                    publish(&format!("{b}/availability"), "offline")?;
                    publish(&format!("{b}/state"), "")?;
                    outstanding += 2;
                    if !enabled {
                        for (topic, _) in entities(&s.cfg, &id, &b, "") {
                            publish(&topic, "")?;
                            outstanding += 1
                        }
                    }
                }
                if enabled {
                    if !known.contains(&owned) {
                        known.push(owned.clone());
                        store(FILE, &json!(known).to_string())?;
                    }
                    for (topic, payload) in entities(
                        &s.cfg,
                        &id,
                        &base,
                        opts["deviceName"].as_str().unwrap_or("Vetro"),
                    ) {
                        publish(&topic, &payload)?;
                        outstanding += 1
                    }
                    last = state(&s.cfg);
                    publish(&format!("{base}/state"), &last)?;
                    publish(&available, "online")?;
                    outstanding += 2;
                    ready = true;
                    s.mqtt = "Connected".into();
                } else {
                    closing = true
                }
                cleanup = Some(Instant::now());
            }
            Some(Event::Incoming(Packet::PubAck(_))) => {
                // Retain ownership until all queued discovery updates are acknowledged.
                outstanding = outstanding.saturating_sub(1);
                if outstanding == 0 && cleanup.is_some() {
                    known.retain(|v| v["broker"] != broker && *v != old);
                    if !closing {
                        known.push(owned.clone())
                    }
                    store(FILE, &json!(known).to_string())?;
                    cleanup = None;
                    if closing {
                        return Ok(());
                    }
                }
            }
            Some(Event::Incoming(Packet::Publish(p)))
                if ready
                    && !closing
                    && p.topic == command
                    && !p.retain
                    && !p.dup
                    && p.payload.len() <= 100 =>
            {
                let text = String::from_utf8_lossy(&p.payload);
                let cmd = text.trim();
                let change = {
                    let s = app.lock().unwrap();
                    if s.cfg.v["HaButtons"] != true {
                        return Ok(());
                    }
                    patch(&s.cfg, cmd)
                };
                if let Some(v) = change {
                    if update(app, v, true).await.is_err() {
                        last.clear();
                        record(app, "Setting failed")
                    }
                } else if matches!(cmd, "start" | "stop" | "restart")
                    && now().saturating_sub(action_at) >= 500
                {
                    action_at = now();
                    let mut s = app.lock().unwrap();
                    if s.action(cmd).is_ok() {
                        s.mqtt = format!("Connected · {cmd} accepted")
                    }
                }
            }
            _ => (),
        }
    }
}
pub async fn run(app: Shared) {
    loop {
        let enabled = app.lock().unwrap().cfg.v["HaButtons"] == true;
        if !enabled && json_file(FILE).as_array().is_none_or(|a| a.is_empty()) {
            record(&app, "Off")
        } else if let Err(e) = session(&app, json_file("mqtt.json"), enabled).await {
            record(&app, &e);
            tokio::time::sleep(Duration::from_secs(3)).await
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn controls_only() {
        let c = Config::load(
            serde_json::from_str(include_str!("../../../controls.json")).unwrap(),
            json!({}),
        );
        assert_eq!(patch(&c, "sync=OFF").unwrap(), json!({"Sync":false}));
        assert_eq!(
            patch(&c, "mode=Screen sync").unwrap(),
            json!({"Lighting":"screen"})
        );
        for k in [
            "Wled=10.0.0.5",
            "HaButtons=ON",
            "brightness=-1",
            "sync=true",
        ] {
            assert!(patch(&c, k).is_none())
        }
        let list = entities(&c, "desk", "vetro/desk/ambilight", "Studio");
        assert_eq!(list.len(), 13);
        assert_eq!(list[3].0, "homeassistant/switch/desk/ambilight_sync/config");
    }
}
