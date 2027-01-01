use super::*;
const SIDES: [&str; 4] = ["Top", "Right", "Bottom", "Left"];
pub fn field<'a>(fields: &'a V, k: &str) -> Option<&'a V> {
    fields.as_array()?.iter().find(|f| f["key"] == k)
}
fn valid(f: &V, x: &V) -> bool {
    if f["type"] == "segments" {
        return segments(x, None).is_ok();
    }
    if f["type"] == "toggle" {
        return x.is_boolean();
    }
    if f["type"] == "ipv4" {
        return strv(x).parse::<std::net::Ipv4Addr>().is_ok();
    }
    if f["options"].is_object() {
        return f["options"].get(strv(x)).is_some();
    }
    if let Some(c) = f["choices"].as_array() {
        return c.contains(x);
    }
    if f["key"] != "MonitorInches" && x.as_u64().is_none() {
        return false;
    }
    let Some(n) = x.as_f64() else { return false };
    let step = if f["key"] == "MonitorInches" { 10. } else { 1. };
    (n * step).fract() == 0.
        && n >= f["min"].as_f64().unwrap_or(0.)
        && n <= f["max"].as_f64().unwrap_or(0.)
}
fn segments(list: &V, v: Option<&V>) -> Result<(), String> {
    let parts = list
        .as_array()
        .filter(|l| l.len() <= 32)
        .ok_or("Choose up to 32 segments.")?;
    for (i, s) in parts.iter().enumerate() {
        let within = |k: &str, min, max| s[k].as_u64().is_some_and(|x| x >= min && x <= max);
        let tenth = |k: &str, min, max| {
            s[k].as_f64()
                .is_some_and(|x| (x * 10.).fract() == 0. && x >= min && x <= max)
        };
        let edge = strv(&s["edge"]);
        let name = strv(&s["name"]);
        let start = n(s, "start");
        let count = n(s, "count");
        let allowed =
            "name edge start count icon x y size mode inches stem base source mount overhang lift";
        if !SIDES.contains(&edge)
            || !matches!(
                strv(&s["icon"]),
                "Desk" | "Speaker" | "Shelf" | "Light bar" | "Lamp" | "Panel" | "Tower" | "Custom"
            )
            || !matches!(
                strv(&s["mode"]),
                "Follow edge" | "Full edge" | "Reverse edge" | "First corner" | "Last corner"
            )
            || name.trim().is_empty()
            || name.encode_utf16().count() > 32
            || !within("x", 0, 100)
            || !within("y", 0, 100)
            || !within("size", 25, 160)
            || !within("start", 1, 4096)
            || !within("count", 1, 4096)
            || start + count > 4097
            || s.get("inches").is_some()
                && !tenth(
                    "inches",
                    1.,
                    if s["icon"] == "Speaker" { 60. } else { 240. },
                )
            || s.get("lift").is_some() && !tenth("lift", 0., 24.)
            || s.get("stem").is_some() && !within("stem", 5, 100)
            || s.get("overhang").is_some() && !within("overhang", 0, 80)
            || s.get("base").is_some() && !s["base"].is_boolean()
            || s.get("source").is_some()
                && !matches!(
                    strv(&s["source"]),
                    "Follow main mode" | "Screen only" | "Audio only" | "Screen + audio"
                )
            || s.get("mount").is_some()
                && !matches!(strv(&s["mount"]), "Free" | "Left corner" | "Right corner")
            || s.as_object()
                .unwrap()
                .keys()
                .any(|k| !allowed.split_whitespace().any(|a| a == k))
        {
            return Err(format!(
                "Check the name, size and LED range of segment {}.",
                i + 1
            ));
        }
        if let Some(v) = v {
            let size = n(v, &format!("{edge}Count"));
            if start + count - 1 > size {
                return Err(format!(
                    "{name} exceeds the {} edge of {size} LEDs.",
                    edge.to_lowercase()
                ));
            }
        }
        for a in &parts[..i] {
            if a["edge"] == edge
                && n(a, "start") < start + count
                && start < n(a, "start") + n(a, "count")
            {
                return Err(format!(
                    "{} and {name} overlap on the {} edge.",
                    strv(&a["name"]),
                    edge.to_lowercase()
                ));
            }
        }
    }
    Ok(())
}
fn adjust(t: &mut V, total: u64) {
    let mut prev = 0;
    for (side, end) in SIDES.iter().zip([172, 269, 441, 538]) {
        let pos = (total * end + 269) / 538;
        t[format!("{side}Count")] = (pos - prev).into();
        prev = pos
    }
    t["Leds"] = total.into()
}
fn total(t: &V) -> u64 {
    SIDES.iter().map(|e| n(t, &format!("{e}Count"))).sum()
}
pub fn plan(t: &V) -> V {
    let mut mask = 0;
    let mut audio = false;
    let mut active = false;
    for (i, e) in SIDES.iter().enumerate() {
        let mut left = n(t, &format!("{e}Count"));
        if t[*e] != true || left == 0 {
            continue;
        }
        active = true;
        let mut add = |mode: &str| {
            if mode != "tv-audio" {
                mask |= 1 << i
            }
            audio |= mode == "tv-audio" || mode == "screen-audio" && n(t, "AudioBlend") > 0
        };
        for s in t["Segments"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|s| s["edge"] == *e)
        {
            let m = match strv(&s["source"]) {
                "Audio only" => "tv-audio",
                "Screen only" => "screen",
                "Screen + audio" => "screen-audio",
                _ => continue,
            };
            left = left.saturating_sub(n(s, "count"));
            add(m)
        }
        if left > 0 {
            add(strv(&t["Lighting"]))
        }
    }
    // All disabled edges must not launch a picture helper with an invalid zero mask.
    if !active {
        mask = 15;
    }
    let picture = mask != 0;
    json!({"mask":mask,"audio":audio,"picture":picture,"mode":if picture{if audio{"screen-audio"}else{"screen"}}else{"tv-audio"},"scale":t["CaptureScale"],"fps":t["SendHz"],"band":if t["SampleMode"]=="extension"{14}else{n(t,"Depth").max(1)}})
}
#[derive(Clone)]
pub struct Config {
    pub fields: V,
    pub v: V,
    pub limits: V,
    layouts: V,
    pub saved: V,
    pub ports: V,
}
impl Config {
    pub fn load(fields: V, mut old: V) -> Self {
        let mut v = json!({});
        if let Some(list) = old.get_mut("Segments").and_then(V::as_array_mut) {
            for s in list {
                if let Some(m) = s.as_object_mut() {
                    m.remove("wall");
                }
            }
        }
        for f in fields.as_array().unwrap() {
            let k = strv(&f["key"]);
            v[k] = if valid(f, &old[k]) {
                old[k].clone()
            } else {
                f["default"].clone()
            }
        }
        if let Some(mode)=old["Bars"].as_str() {
            v["Bars"]=(mode!="off").into();
        }
        if !old["SetupDone"].is_boolean() {
            v["SetupDone"] = v
                .as_object()
                .unwrap()
                .keys()
                .any(|k| k != "SetupDone" && old.get(k).is_some())
                .into()
        }
        for k in ["Red", "Green", "Blue"] {
            if let Some(trim) = old[format!("Trim{k}")]
                .as_u64()
                .filter(|x| *x <= 150 && n(&v, k) <= 150)
            {
                v[k] = ((n(&v, k) * trim + 50) / 100).into()
            }
        }
        if old["Zen"] == true {
            for (k, key, default) in [
                ("Blend", "ZenBlend", 60),
                ("Glow", "ZenFloor", 12),
                ("Smooth", "ZenFade", 850),
            ] {
                v[k] = if valid(field(&fields, k).unwrap(), &old[key]) {
                    old[key].clone()
                } else {
                    default.into()
                }
            }
        }
        match strv(&old["SampleMode"]) {
            "edge" => v["Depth"] = 0.into(),
            "whole" => v["Blend"] = 100.into(),
            _ => (),
        }
        if ["CustomDetector", "RhythmFocus", "MusicEffect"]
            .iter()
            .any(|k| old.get(k).is_some())
            || matches!(strv(&old["AudioSampling"]), "impact" | "rhythm" | "custom")
        {
            let profile = match strv(&old["AudioSampling"]) {
                "impact" => "Impact",
                "rhythm" => "Rhythm",
                "music" => "Music",
                "custom" => "Custom",
                _ => "Balanced",
            };
            for prefix in ["", "Picture"] {
                let k = format!("{prefix}AudioReaction");
                let x = &old[format!("{prefix}{profile}Effect")];
                if valid(field(&fields, &k).unwrap(), x) {
                    v[k] = x.clone()
                }
            }
        }
        if old["TopCount"].is_null() || total(&v) != n(&v, "Leds") {
            let size = n(&v, "Leds");
            adjust(&mut v, size)
        }
        let (l, r, b) = (
            n(&old, "DeskLeft"),
            n(&old, "DeskRight"),
            n(&v, "BottomCount"),
        );
        if old["DeskEnabled"] == true && v["Segments"] == json!([]) && l.saturating_add(r) < b {
            let mut parts = json!([{"icon":"Desk","name":"Desk","inches":old["DeskWidth"].as_u64().unwrap_or(64),"edge":"Bottom","start":l+1,"count":b-l-r,"x":50,"y":84,"size":100,"mode":"Full edge"}]);
            for (side, count, x, start) in [("Left", l, 12, 1), ("Right", r, 88, b - r + 1)] {
                if count > 0 {
                    parts.as_array_mut().unwrap().push(json!({"icon":"Speaker","name":format!("{side} speaker"),"mount":format!("{side} corner"),"inches":8.5,"stem":68,"base":false,"lift":5,"overhang":35,"edge":"Bottom","start":start,"count":count,"x":x,"y":58,"size":100,"mode":format!("{} corner",if x==12{"First"}else{"Last"})}))
                }
            }
            v["Segments"] = parts;
        }
        let mut limits = json!({});
        if valid(field(&fields, "SendHz").unwrap(), &old["WledMaxFPS"]) {
            limits[strv(&v["Wled"])] = old["WledMaxFPS"].clone()
        }
        v["SendHz"] = n(&v, "SendHz")
            .min(old["CaptureFPS"].as_u64().unwrap_or(60).max(5))
            .min(limits[strv(&v["Wled"])].as_u64().unwrap_or(60))
            .into();
        let obj = |k: &str| {
            if old[k].is_object() {
                old[k].clone()
            } else {
                json!({})
            }
        };
        let mut ports = old["controllerPorts"].clone();
        if old["NetworkInterface"] == "fallback" {
            ports = json!({"ethernet":v["Wled"],"wifi":old["WifiAddress"],"mac":old["pairedMac"]});
        }
        if !network::valid_pair(&ports, strv(&v["Wled"])) {
            ports = V::Null;
        }
        Self {
            fields,
            v,
            limits,
            layouts: obj("controllerLayouts"),
            saved: obj("savedWledStates"),
            ports,
        }
    }
    pub fn max(&self) -> u64 {
        self.limits[strv(&self.v["Wled"])].as_u64().unwrap_or(60)
    }
    pub fn save(&self) -> Result<(), String> {
        let mut data = self.v.clone();
        data["controllerPorts"] = self.ports.clone();
        data["savedWledStates"] = self.saved.clone();
        data["controllerLayouts"] = self.layouts.clone();
        if self.limits.get(strv(&data["Wled"])).is_some() {
            data["WledMaxFPS"] = self.max().into()
        }
        store("config.json", &data.to_string())
    }
    pub fn apply(&mut self, patch: &V, count: Option<u64>) -> Result<(), String> {
        let mut v = self.v.clone();
        for (k, x) in patch.as_object().ok_or("Invalid settings")? {
            if !field(&self.fields, k).is_some_and(|f| valid(f, x)) {
                return Err(format!("Invalid setting: {k}"));
            }
            v[k] = x.clone()
        }
        let addr = strv(&v["Wled"]).to_owned();
        let previous = strv(&self.v["Wled"]);
        if addr != "127.0.0.1" && !private(&addr) {
            return Err("Enter a private IPv4 address for WLED".into());
        }
        if addr != previous {
            let strip = self
                .fields
                .as_array()
                .unwrap()
                .iter()
                .filter(|f| f["group"] == "Strip")
                .collect::<Vec<_>>();
            let mut last = json!({});
            for f in &strip {
                let k = strv(&f["key"]);
                last[k] = self.v[k].clone()
            }
            if private(previous) {
                self.layouts[previous] = last
            }
            if let Some(count) = count {
                let saved = &self.layouts[&addr];
                let restore = saved.is_object()
                    && strip.iter().all(|f| valid(f, &saved[strv(&f["key"])]))
                    && n(saved, "Leds") <= count
                    && total(saved) == n(saved, "Leds")
                    && segments(&saved["Segments"], Some(saved)).is_ok();
                for f in strip {
                    let k = strv(&f["key"]);
                    if restore {
                        v[k] = saved[k].clone()
                    } else if n(&self.v, "Leds") != count
                        && !matches!(k, "MonitorInches" | "MonitorMount")
                    {
                        v[k] = f["default"].clone()
                    }
                }
                if !restore && n(&self.v, "Leds") != count {
                    adjust(&mut v, count.min(4096))
                }
                for (k, x) in patch.as_object().unwrap() {
                    v[k] = x.clone()
                }
                if total(&v) > count {
                    return Err(format!("The selected WLED controller reports only {count} LEDs. Check Strip → Wiring."));
                }
            }
        }
        v["Leds"] = total(&v).into();
        if !(1..=4096).contains(&n(&v, "Leds")) {
            return Err("The four sides must total 1 to 4096 LEDs.".into());
        }
        segments(&v["Segments"], Some(&v))?;
        if addr != previous {
            self.ports = V::Null;
        }
        self.v = v;
        self.v["SendHz"] = self.max().min(n(&self.v, "SendHz")).into();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn config(old: V) -> Config {
        Config::load(
            serde_json::from_str(include_str!("../../../controls.json")).unwrap(),
            old,
        )
    }
    #[test]
    fn single_address_preference_survives_reload() {
        let mut c = config(json!({"Wled":"192.168.1.20"}));
        for mode in ["wifi", "ethernet", "auto"] {
            c.apply(&json!({"NetworkInterface":mode}), None).unwrap();
            c = config(c.v.clone());
            assert_eq!(c.v["NetworkInterface"], mode);
        }
    }
    #[test]
    fn automatic_bars_migrate() {
        for old in ["rows","columns","both","off"] {
            let c=config(json!({"Bars":old}));
            assert_eq!(c.v["Bars"],old!="off");
            assert_eq!(config(c.v.clone()).v["Bars"],c.v["Bars"]);
        }
    }
    #[test]
    fn default_values_and_persistence() {
        let c = config(json!({}));
        for f in c.fields.as_array().unwrap() {
            let k = strv(&f["key"]);
            assert_eq!(c.v[k], f["default"], "{k}");
            assert!(valid(f, &c.v[k]), "invalid default for {k}");
        }
        assert_eq!(config(c.v.clone()).v, c.v);
        assert_eq!(plan(&c.v)["mask"], 15);
    }
    #[test]
    fn invalid_engine_numbers_are_rejected_atomically() {
        let mut c = config(json!({}));
        let initial = c.v.clone();
        for patch in [
            json!({"Brightness":50.0}),
            json!({"SendHz":30.0}),
            json!({"Depth":3.5}),
        ] {
            assert!(c.apply(&patch, None).is_err());
            assert_eq!(c.v, initial);
        }
        c.apply(&json!({"MonitorInches":32.5}), None).unwrap();
    }
    #[test]
    fn profiles_and_segment_sources() {
        let mut c = config(
            json!({"Wled":"192.168.1.20","TopCount":173,"RightCount":49,"BottomCount":224,"LeftCount":49,"Leds":495,"DeskEnabled":true,"DeskLeft":22,"DeskRight":22}),
        );
        let mut parts = c.v["Segments"].clone();
        assert_eq!(parts.as_array().unwrap().len(), 3);
        parts[0]["source"] = "Screen only".into();
        for i in [1, 2] {
            parts[i]["source"] = "Audio only".into()
        }
        c.apply(&json!({"Segments":parts,"AudioBlend":0}), None)
            .unwrap();
        let p = plan(&c.v);
        assert_eq!(p["mask"], 15);
        assert_eq!(p["audio"], true);
        c.apply(&json!({"Bottom":false}), None).unwrap();
        let p = plan(&c.v);
        assert_eq!(p["mask"], 11);
        assert_eq!(p["audio"], false);
        c.apply(&json!({"Wled":"192.168.1.21"}), Some(80)).unwrap();
        assert_eq!(c.v["BottomCount"], 26);
        assert_eq!(c.v["Segments"], json!([]));
        c.apply(&json!({"Wled":"192.168.1.20"}), Some(495)).unwrap();
        assert_eq!(c.v["Segments"], parts);
        assert_eq!(c.v["Bottom"], false);
        assert!(c.apply(&json!({"BottomCount":26}), None).is_err());
        assert!(c.apply(&json!({"Wled":"1.2.3.4"}), None).is_err());
        assert!(c.apply(&json!({"SendHz":61}), None).is_err());
    }
}
