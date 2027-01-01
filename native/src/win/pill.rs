use windows_sys::Win32::UI::Input::KeyboardAndMouse::{SetCapture,ReleaseCapture};
use super::*;
use std::sync::atomic::{AtomicBool,Ordering};
use serde_json::Value;
use std::sync::{mpsc, Arc, Mutex};
const MODES: [&str; 3] = ["screen", "screen-audio", "tv-audio"];
type Command = (&'static str, Value);
struct Panel {
    data: Arc<Mutex<Value>>,
    frame:Arc<Mutex<Vec<u8>>>,
    tx: mpsc::Sender<Command>,
    slider: Option<i64>,
    pinned: bool,
    expanded: Arc<AtomicBool>,
    scale: f64,
}
#[derive(Default)]
pub(super) struct Window {
    hwnd: Option<HWND>,
}
impl Window {
    pub(super) unsafe fn show(&mut self, url: &str) {
        if let Some(w) = self.hwnd {
            if IsWindow(w) != 0 && GetWindowLongPtrW(w, GWLP_USERDATA) != 0 {
                ShowWindow(w, SW_SHOW);
                SetForegroundWindow(w);
                return;
            }
        }
        let class = wide("StudioSimplePill");
        let module = GetModuleHandleW(null());
        let mut wc: WNDCLASSW = zeroed();
        wc.hInstance = module;
        wc.lpfnWndProc = Some(handle);
        wc.lpszClassName = class.as_ptr();
        wc.hCursor = LoadCursorW(null_mut(), IDC_ARROW);
        RegisterClassW(&wc);
        let w = CreateWindowExW(
            WS_EX_TOOLWINDOW,
            class.as_ptr(),
            wide("Ambilight Simple").as_ptr(),
            WS_POPUP,
            0,
            0,
            404,
            288,
            null_mut(),
            null_mut(),
            module,
            null(),
        );
        if w.is_null() {
            return;
        }
        let scale = GetDpiForWindow(w) as f64 / 96.;
        let (tx, rx) = mpsc::channel::<Command>();
        let data = Arc::new(Mutex::new(Value::Null));
        let pinned = std::fs::read_to_string("pill-pin")
            .as_deref()
            .unwrap_or("1")
            != "0";
        let frame=Arc::new(Mutex::new(Vec::new()));
        let expanded=Arc::new(AtomicBool::new(std::fs::read_to_string("pill-preview").as_deref().unwrap_or("1")!="0"));
        let state = Box::new(Panel {
            data: data.clone(),
            frame:frame.clone(),
            tx,
            slider: None,
            pinned,
            expanded:expanded.clone(),
            scale,
        });
        SetWindowLongPtrW(w, GWLP_USERDATA, Box::into_raw(state) as isize);
        self.hwnd = Some(w);
        resize(
            w,
            scale,
            GetSystemMetrics(SM_CXSCREEN) / 2 - (202. * scale) as i32,
            60,
        );
        pin(w, pinned);
        ShowWindow(w, SW_SHOWNOACTIVATE);
        let base = url.trim_end_matches("ui").to_owned();
        let id = w as usize;
        let stream=format!("{base}strip-preview");
        std::thread::spawn(move || {
            let rt=tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
            let client=reqwest::Client::builder().no_proxy().build().unwrap();
            rt.block_on(async {
                while Arc::strong_count(&frame)>1 {
                    if !expanded.load(Ordering::Relaxed) {
                        tokio::time::sleep(Duration::from_millis(150)).await;
                        continue;
                    }
                    if let Ok(mut response)=client.get(&stream).send().await {
                        let mut buf=Vec::new();
                        while Arc::strong_count(&frame)>1 && expanded.load(Ordering::Relaxed) {
                            let Ok(Ok(Some(chunk)))=tokio::time::timeout(Duration::from_secs(3),response.chunk()).await else {break};
                            buf.extend_from_slice(&chunk);
                            while let Some(end)=buf.iter().position(|&c|c==b'\n'){
                                if let Some(line)=buf[..end].strip_prefix(b"data:"){
                                    let rgb=serde_json::from_slice::<Value>(line).ok()
                                        .and_then(|v|STANDARD.decode(v["rgb"].as_str()?).ok())
                                        .filter(|v|v.len()==144).unwrap_or_default();
                                    *frame.lock().unwrap()=rgb;
                                    PostMessageW(id as HWND, WM_APP+51,0,0);
                                }
                                buf.drain(..=end);
                            }
                        }
                    }
                    frame.lock().unwrap().clear();
                    tokio::time::sleep(Duration::from_secs(1)).await;
                }
            });
        });
        std::thread::spawn(move || {
            let rt = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            let client = reqwest::Client::builder()
                .no_proxy()
                .timeout(Duration::from_secs(5))
                .build()
                .unwrap();
            let mut next = None;
            loop {
                let result = rt.block_on(async {
                    if let Some((route, body)) = next.take() {
                        client
                            .post(format!("{base}{route}"))
                            .json(&body)
                            .send()
                            .await?
                            .error_for_status()?;
                    }
                    client
                        .get(format!("{base}live"))
                        .send()
                        .await?
                        .error_for_status()?
                        .json::<Value>()
                        .await
                });
                *data.lock().unwrap() = result.unwrap_or(Value::Null);
                PostMessageW(id as HWND, WM_APP + 51, 0, 0);
                match rx.recv_timeout(Duration::from_secs(1)) {
                    Ok(cmd) => next = Some(cmd),
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                    _ => (),
                }
            }
        });
    }
}
unsafe fn pin(w: HWND, on: bool) {
    SetWindowPos(
        w,
        if on { HWND_TOPMOST } else { HWND_NOTOPMOST },
        0,
        0,
        0,
        0,
        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
    );
}
unsafe fn resize(w: HWND, s: f64, x: i32, y: i32) {
    let ptr=GetWindowLongPtrW(w,GWLP_USERDATA) as *mut Panel;
    let height=if (*ptr).expanded.load(Ordering::Relaxed){288.0}else{92.0};
    let (a, b, r) = ((404. * s) as i32, (height * s) as i32, (60. * s) as i32);
    SetWindowPos(w, null_mut(), x, y, a, b, SWP_NOZORDER | SWP_NOACTIVATE);
    SetWindowRgn(w, CreateRoundRectRgn(0, 0, a + 1, b + 1, r, r), 1);
}
unsafe extern "system" fn handle(w: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    let ptr = GetWindowLongPtrW(w, GWLP_USERDATA) as *mut Panel;
    if ptr.is_null() {
        return DefWindowProcW(w, msg, wp, lp);
    }
    if msg == WM_NCDESTROY {
        SetWindowLongPtrW(w, GWLP_USERDATA, 0);
        drop(Box::from_raw(ptr));
        return DefWindowProcW(w, msg, wp, lp);
    }
    let s = (*ptr).scale;
    if msg == WM_DPICHANGED {
        let r = *(lp as *const RECT);
        (*ptr).scale = (wp & 65535) as f64 / 96.;
        resize(w, (*ptr).scale, r.left, r.top);
        return 0;
    }
    if msg == WM_APP + 51 {
        InvalidateRect(w, null(), 0);
        return 0;
    }
    let brightness_at = |lp: LPARAM| {
        let x = (lp as i16 as f64 / s).round() as i64;
        ((x - 22).clamp(0, 141) * 100 + 70) / 141
    };
    if (*ptr).slider.is_some() {
        match msg {
            WM_MOUSEMOVE => {
                (*ptr).slider = Some(brightness_at(lp));
                InvalidateRect(w, null(), 0);
                return 0;
            }
            WM_LBUTTONUP => {
                (*ptr).slider = None;
                let _ = (*ptr).tx.send(("settings", json!({"Brightness":brightness_at(lp)})));
                ReleaseCapture();
                return 0;
            }
            WM_CAPTURECHANGED => {
                (*ptr).slider = None;
                InvalidateRect(w, null(), 0);
            }
            _ => {}
        }
    }
    if msg != WM_PAINT && msg != WM_LBUTTONDOWN {
        return DefWindowProcW(w, msg, wp, lp);
    }
    let data = (*ptr).data.lock().unwrap().clone();
    let v = &data["controls"];
    let stopped = matches!(
        data["state"].as_str(),
        Some("stopped" | "failed" | "validation-backoff")
    );
    let sync = v["Sync"] == true;
    let bright = (*ptr).slider.or_else(|| v["Brightness"].as_i64()).unwrap_or(0);
    let expanded=(*ptr).expanded.load(Ordering::Relaxed);
    let offset=if expanded {196}else{0};
    if msg == WM_LBUTTONDOWN {
        let x = ((lp & 65535) as f64 / s) as i32;
        let y = ((lp >> 16) as f64 / s) as i32 - offset;
        if (49..81).contains(&y) && (22..=163).contains(&x) {
            if !data.is_null() {
                (*ptr).slider = Some(brightness_at(lp));
                SetCapture(w);
                InvalidateRect(w, null(), 0);
            }
            return 0;
        }
        if (49..81).contains(&y) && (220..267).contains(&x) {
            let mut rect:RECT=zeroed();
            GetWindowRect(w,&mut rect);
            (*ptr).expanded.store(!expanded,Ordering::Relaxed);
            let _=std::fs::write("pill-preview",if expanded{"0"}else{"1"});
            resize(w,s,rect.left,(rect.bottom-((288-offset) as f64*s) as i32).max(GetSystemMetrics(SM_YVIRTUALSCREEN)));
            InvalidateRect(w,null(),0);
            return 0;
        }
        if (12..42).contains(&y) && (343..383).contains(&x) {
            DestroyWindow(w);
            return 0;
        }
        if (12..42).contains(&y) && (278..342).contains(&x) {
            let on = !(*ptr).pinned;
            (*ptr).pinned = on;
            let _ = std::fs::write("pill-pin", if on { "1" } else { "0" });
            pin(w, on);
            InvalidateRect(w, null(), 0);
            return 0;
        }
        let cmd = match (x, y) {
            (22..=271, 12..=41) => Some((
                "settings",
                json!({"Lighting":MODES[if x<98{0}else if x<204{1}else{2}]}),
            )),
            (267..=321, 49..=80) => Some((
                "capture-action",
                json!({"action":if stopped{"start"}else{"stop"}}),
            )),
            (322..=387, 49..=80) => Some(("settings", json!({"Sync":!sync}))),
            _ => None,
        };
        if let Some(command) = cmd {
            if !data.is_null() {
                let _ = (*ptr).tx.send(command);
            }
        } else {
            SendMessageW(w, WM_NCLBUTTONDOWN, HTCAPTION as usize, GetMessagePos() as LPARAM);
        }
        return 0;
    }
    let mut ps: PAINTSTRUCT = zeroed();
    let target = BeginPaint(w, &mut ps);
    let px = |x: i32| (x as f64 * s).round() as i32;
    let dc=CreateCompatibleDC(target);
    let buffer=CreateCompatibleBitmap(target,px(404),px(92+offset));
    let prev=SelectObject(dc,buffer);
    let fill = |x, y, width, height, color| {
        let b = CreateSolidBrush(color);
        FillRect(
            dc,
            &RECT {
                left: px(x),
                top: px(y),
                right: px(x + width),
                bottom: px(y + height),
            },
            b,
        );
        DeleteObject(b);
    };
    fill(0, 0, 404, 92+offset, 0x251b19);
    let font = CreateFontW(
        -px(13),
        0,
        0,
        0,
        500,
        0,
        0,
        0,
        1,
        0,
        0,
        5,
        0,
        wide("Segoe UI").as_ptr(),
    );
    let old = SelectObject(dc, font);
    SetBkMode(dc, TRANSPARENT as i32);
    let label = |x, y, width, t: &str, on: bool| {
        let mut r = RECT {
            left: px(x),
            top: px(y),
            right: px(x + width),
            bottom: px(y + 28),
        };
        SetTextColor(dc, if on { 0xd7f491 } else { 0xf9efec });
        DrawTextW(
            dc,
            wide(t).as_ptr(),
            -1,
            &mut r,
            DT_CENTER | DT_VCENTER | DT_SINGLELINE,
        );
    };
    if expanded {
    let rgb=(*ptr).frame.lock().unwrap().clone();
    label(20,6,125,"OUTPUT MONITOR",false);
    let streaming=sync&&!stopped&&rgb.len()==144;
    label(264,6,120,if streaming{data["network"]["label"].as_str().unwrap_or("Streaming")}else if !sync{"Paused"}else{"Standby"},streaming);
    // Place the 48 output samples around the monitor, fading into the glass.
    if streaming {
        for d in (1..=18).rev(){
            for (i,c) in rgb.chunks_exact(3).enumerate(){
                let blend=|i:usize,b:i32| (b+(c[i] as i32-b)*(19-d)/22) as u32;
                let color=blend(0,25)|(blend(1,27)<<8)|(blend(2,37)<<16);
                let j=i as i32;
                let (x,y)=match j{
                    0..=15=>(50+j*19,50),
                    16..=23=>(354,50+(j-16)*12),
                    24..=39=>(354-(j-24)*19,146),
                    _=>(50,146-(j-40)*12),
                };
                fill(x-d,y-d,2*d+6,2*d+6,color);
            }
        }
    }
    fill(36,171,332,7,0xe6dcd6);
    fill(194,142,16,23,0xa69892);
    fill(166,165,72,6,0xe6dcd6);
    fill(47,47,310,102,0x100b09);
    for y in 0..94 {
        let v=(y as u32)/3;
        fill(51,51+y,302,1,0x302119+v*0x010101);
    }
    let status=data["stdout"].as_str().unwrap_or("");
    let inset=|key:&str|status.split_once(key).and_then(|(_,tail)|tail.split_whitespace().next()?.parse::<f64>().ok()).unwrap_or(0.).clamp(0.,46.)/100.;
    let x=(302.*inset("side inset ")).round() as i32;
    let y=(94.*inset("top/bottom inset ")).round() as i32;
    if streaming && (x>0 || y>0) {
        if x>0 {for left in [51,353-x]{fill(left,51,x,94,0x090504);}}
        if y>0 {for top in [51,145-y]{fill(51,top,302,y,0x090504);}}
        if x>0 {for left in [51+x,352-x]{fill(left,51+y,2,94-2*y,0xd7f491);}}
        if y>0 {for top in [51+y,144-y]{fill(51+x,top,302-2*x,2,0xd7f491);}}
        let position=status.split_once("strip offset ").and_then(|(_,v)|v.split_whitespace().next()).unwrap_or("0");
        if x>0 && y>0 {
            let axes=status.split_once("axis offsets ").and_then(|(_,v)|v.split_whitespace().next()).unwrap_or("");
            label(95,88,214,&format!("Sides / top + bottom · {axes} px"),true);
        }else{label(95,88,214,&format!("{} · {position} px",if x>0{"Left + right"}else{"Top + bottom"}),true);}
    } else {
    label(132,88,140,match v["Lighting"].as_str(){Some("tv-audio")=>"Audio",Some("screen-audio")=>"Screen + Audio",_=>"Screen"},false);
    }
    }
    SetViewportOrgEx(dc,0,px(offset),null_mut());
    for (i, (x, width, t)) in [
        (22, 76, "Screen"),
        (98, 106, "Screen + Audio"),
        (204, 68, "Audio"),
    ]
    .into_iter()
    .enumerate()
    {
        let active = v["Lighting"] == MODES[i];
        if active {
            fill(x, 13, width, 28, 0x484032);
        }
        label(x, 13, width, t, active);
    }
    label(
        278,
        13,
        64,
        if (*ptr).pinned { "Pinned" } else { "Pin" },
        (*ptr).pinned,
    );
    label(343, 13, 40, "×", false);
    fill(22, 62, 141, 5, 0x665756);
    fill(22, 62, (bright * 141 / 100) as i32, 5, 0xd7f491);
    label(220,50,47,if expanded{"Hide"}else{"Show"},expanded);
    label(164, 50, 54, &format!("{bright}%"), false);
    label(267, 50, 55, if stopped { "Start" } else { "Stop" }, false);
    label(322, 50, 65, if sync { "Pause" } else { "Resume" }, false);
    SelectObject(dc, old);
    DeleteObject(font);
    SetViewportOrgEx(dc,0,0,null_mut());
    BitBlt(target,0,0,px(404),px(92+offset),dc,0,0,SRCCOPY);
    SelectObject(dc,prev);
    DeleteObject(buffer);
    DeleteDC(dc);
    EndPaint(w, &ps);
    0
}
