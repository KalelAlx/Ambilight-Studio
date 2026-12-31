use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::json;
use std::{
    io::{BufRead, BufReader, Write},
    mem::{size_of, zeroed},
    os::windows::process::CommandExt,
    process::{Command, Stdio},
    ptr::{null, null_mut},
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::*,
    Graphics::Gdi::*,
    System::{LibraryLoader::GetModuleHandleW, Threading::CreateMutexW},
    UI::{HiDpi::*, Shell::*, WindowsAndMessaging::*},
};
mod capture;
mod hardware;
mod pill;
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}
fn text(a: &[u16]) -> String {
    String::from_utf16_lossy(&a[..a.iter().position(|&x| x == 0).unwrap_or(a.len())])
}
struct Screen {
    id: String,
    name: String,
    bounds: RECT,
    primary: bool,
}
fn screens() -> Vec<Screen> {
    unsafe extern "system" fn visit(m: HMONITOR, _: HDC, _: *mut RECT, list: LPARAM) -> BOOL {
        let mut info: MONITORINFOEXW = zeroed();
        info.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
        if GetMonitorInfoW(m, &mut info.monitorInfo) == 0 {
            return 1;
        }
        let mut dev: DISPLAY_DEVICEW = zeroed();
        dev.cb = size_of::<DISPLAY_DEVICEW>() as u32;
        let name = text(&info.szDevice);
        let key = if EnumDisplayDevicesW(info.szDevice.as_ptr(), 0, &mut dev, 1) != 0
            && dev.DeviceID[0] != 0
        {
            text(&dev.DeviceID)
        } else {
            name.clone()
        };
        let id = key.bytes().map(|b| format!("{b:02X}")).collect();
        (*(list as *mut Vec<Screen>)).push(Screen {
            id,
            name: name.rsplit('.').next().unwrap_or(&name).into(),
            bounds: info.monitorInfo.rcMonitor,
            primary: info.monitorInfo.dwFlags & 1 != 0,
        });
        1
    }
    let mut list = vec![];
    unsafe {
        EnumDisplayMonitors(
            null_mut(),
            null(),
            Some(visit),
            &mut list as *mut _ as isize,
        );
    }
    list
}
fn displays() -> String {
    let list=screens().into_iter().map(|s|{let b=s.bounds;json!({"id":s.id,"name":s.name,"primary":s.primary,"x":b.left,"y":b.top,"width":b.right-b.left,"height":b.bottom-b.top,"hz":0,"hdr":"unsupported"})}).collect::<Vec<_>>();
    STANDARD.encode(serde_json::to_vec(&list).unwrap())
}
fn alert(msg: &str) {
    unsafe {
        MessageBoxW(
            null_mut(),
            wide(msg).as_ptr(),
            wide("Ambilight Studio").as_ptr(),
            MB_OK,
        );
    }
}
const SCREENS_CHANGED: u32 = WM_APP + 3;
const EXPLORER_RESTARTED: u32 = WM_APP + 4;
static RECREATE: std::sync::OnceLock<u32> = std::sync::OnceLock::new();
const TRAY: u32 = WM_APP + 1;
const ACTION: u32 = WM_APP + 2;
unsafe extern "system" fn proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    // Broadcast messages may be delivered synchronously to the window
    // procedure without passing through the queued message loop.
    if GetWindowLongPtrW(hwnd, GWLP_USERDATA) == 0 {
        if msg == WM_DISPLAYCHANGE {
            PostMessageW(hwnd, SCREENS_CHANGED, 0, 0);
        }
        if RECREATE.get() == Some(&msg) {
            PostMessageW(hwnd, EXPLORER_RESTARTED, 0, 0);
        }
    }
    match msg {
        TRAY => {
            if l as u32 == WM_LBUTTONDBLCLK {
                PostMessageW(hwnd, ACTION, 1, 0);
            }
            if l as u32 == WM_RBUTTONUP {
                let menu = CreatePopupMenu();
                for (i, title) in [
                    "Open Ambilight Studio",
                    "Start capture",
                    "Stop capture",
                    "Restart capture",
                    "Quit",
                ]
                .iter()
                .enumerate()
                {
                    AppendMenuW(menu, MF_STRING, i + 1, wide(title).as_ptr());
                }
                let mut pos: POINT = zeroed();
                GetCursorPos(&mut pos);
                SetForegroundWindow(hwnd);
                let id = TrackPopupMenu(
                    menu,
                    TPM_RETURNCMD | TPM_RIGHTBUTTON,
                    pos.x,
                    pos.y,
                    0,
                    hwnd,
                    null(),
                );
                DestroyMenu(menu);
                PostMessageW(hwnd, ACTION, id as usize, 0);
            }
            0
        }
        WM_CLOSE => {
            DestroyWindow(hwnd);
            0
        }
        WM_LBUTTONDOWN | WM_KEYDOWN if msg == WM_LBUTTONDOWN || w == 27 => {
            if GetWindowLongPtrW(hwnd, GWLP_USERDATA) != 0 {
                DestroyWindow(hwnd);
            }
            0
        }
        WM_PAINT if GetWindowLongPtrW(hwnd, GWLP_USERDATA) != 0 => {
            paint(hwnd, GetWindowLongPtrW(hwnd, GWLP_USERDATA) == 2);
            0
        }
        _ => DefWindowProcW(hwnd, msg, w, l),
    }
}
unsafe fn paint(hwnd: HWND, test: bool) {
    let mut ps: PAINTSTRUCT = zeroed();
    let dc = BeginPaint(hwnd, &mut ps);
    let mut r: RECT = zeroed();
    GetClientRect(hwnd, &mut r);
    let (w, h) = (r.right, r.bottom);
    let patch = |x: i32, y: i32, a: i32, b: i32, color: u32| {
        let rect = RECT {
            left: x,
            top: y,
            right: x + a,
            bottom: y + b,
        };
        let brush = CreateSolidBrush(color);
        FillRect(dc, &rect, brush);
        DeleteObject(brush);
    };
    patch(0, 0, w, h, 0);
    if test {
        patch(0, 0, w, 32, 255);
        patch(w - 32, 0, 32, h, 0xff00);
        patch(0, h - 32, w, 32, 0xff0000);
        patch(0, 0, 32, h, 0xffffff)
    } else {
        let draw = |x: i32, y: i32, a: i32, b: i32, color: u32| {
            patch(
                x * w / 1920,
                y * h / 1080,
                a * w / 1920,
                b * h / 1080,
                color,
            )
        };
        for x in [208, 1552] {
            for y in [136, 784] {
                draw(x, y, 160, 160, 0x585858)
            }
        }
        draw(672, 378, 576, 324, 0xa0a0a0);
        for (i, v) in [48, 108, 192].into_iter().enumerate() {
            draw(720 + 192 * i as i32, 232, 96, 96, v * 0x010101)
        }
        for (i, c) in [4, 2, 1, 3, 5, 6].into_iter().enumerate() {
            let ch = |mask| if c & mask != 0 { 160u32 } else { 80 };
            draw(
                if i < 3 { 432 } else { 1392 },
                312 + 180 * (i as i32 % 3),
                96,
                96,
                ch(4) + 256 * ch(2) + 65536 * ch(1),
            )
        }
    }
    EndPaint(hwnd, &ps);
}
unsafe fn window(screen: Option<&Screen>, test: bool) -> HWND {
    let class = wide("AmbilightStudioHost");
    let module = GetModuleHandleW(null());
    let mut wc: WNDCLASSW = zeroed();
    wc.hInstance = module;
    wc.lpfnWndProc = Some(proc);
    wc.lpszClassName = class.as_ptr();
    wc.hCursor = LoadCursorW(null_mut(), IDC_ARROW);
    RegisterClassW(&wc);
    let b = screen.map(|s| s.bounds).unwrap_or_else(|| zeroed());
    let hwnd = CreateWindowExW(
        if screen.is_some() { WS_EX_TOPMOST } else { 0 },
        class.as_ptr(),
        wide("Ambilight Studio").as_ptr(),
        WS_POPUP,
        b.left,
        b.top,
        b.right - b.left,
        b.bottom - b.top,
        null_mut(),
        null_mut(),
        module,
        null(),
    );
    if screen.is_some() {
        SetWindowLongPtrW(hwnd, GWLP_USERDATA, if test { 2 } else { 1 });
        ShowWindow(hwnd, SW_SHOW);
        SetForegroundWindow(hwnd);
        UpdateWindow(hwnd);
    }
    hwnd
}
unsafe fn tray() -> Result<(), String> {
    let mutex = CreateMutexW(null(), 1, wide("Local\\AmbilightStudioDesktop").as_ptr());
    if mutex.is_null() || GetLastError() == ERROR_ALREADY_EXISTS {
        return Err("Open Ambilight Studio from the system tray.".into());
    }
    let root = std::path::PathBuf::from(
        std::env::var_os("LOCALAPPDATA").ok_or("Local app data unavailable")?,
    )
    .join("Ambilight Studio");
    std::fs::create_dir_all(&root)
        .and_then(|_| std::env::set_current_dir(&root))
        .map_err(|e| e.to_string())?;
    let hwnd = window(None, false);
    if hwnd.is_null() {
        return Err("Could not create tray window".into());
    }
    let mut icon: NOTIFYICONDATAW = zeroed();
    icon.cbSize = size_of::<NOTIFYICONDATAW>() as u32;
    icon.hWnd = hwnd;
    icon.uID = 1;
    icon.uCallbackMessage = TRAY;
    icon.uFlags = NIF_ICON | NIF_MESSAGE | NIF_TIP;
    icon.hIcon = LoadIconW(GetModuleHandleW(null()), 1usize as _);
    let tip = wide("Ambilight Studio");
    icon.szTip[..tip.len()].copy_from_slice(&tip);
    if Shell_NotifyIconW(NIM_ADD, &icon) == 0 {
        return Err("Could not create tray icon".into());
    }
    let _ = RECREATE.set(RegisterWindowMessageW(wide("TaskbarCreated").as_ptr()));
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut server = Command::new(&exe)
        .arg("--server")
        .arg(&exe)
        .arg(displays())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(0x08000000)
        .spawn()
        .map_err(|e| e.to_string())?;
    let (tx, rx) = std::sync::mpsc::channel();
    let input = server.stdout.take().unwrap();
    std::thread::spawn(move || {
        for x in BufReader::new(input).lines().map_while(Result::ok) {
            if tx.send(x).is_err() {
                break;
            }
        }
    });
    let err = server.stderr.take().unwrap();
    let last = std::sync::Arc::new(std::sync::Mutex::new(String::new()));
    let note = last.clone();
    std::thread::spawn(move || {
        for x in BufReader::new(err).lines().map_while(Result::ok) {
            *note.lock().unwrap() = x
        }
    });
    let mut url = String::new();
    let mut pill = pill::Window::default();
    let mut chart: Option<(HWND, _, Instant)> = None;
    let stamp = || {
        std::fs::metadata("runtime/calibration")
            .and_then(|m| m.modified())
            .ok()
    };
    let open = |url: &str| {
        if !url.is_empty() {
            ShellExecuteW(
                null_mut(),
                wide("open").as_ptr(),
                wide(url).as_ptr(),
                null(),
                null(),
                SW_SHOW,
            );
        }
    };
    let mut msg: MSG = zeroed();
    'main: loop {
        while PeekMessageW(&mut msg, null_mut(), 0, 0, PM_REMOVE) != 0 {
            if msg.message == EXPLORER_RESTARTED {
                Shell_NotifyIconW(NIM_ADD, &icon);
            }
            if msg.message == SCREENS_CHANGED {
                if let Some(input) = server.stdin.as_mut() {
                    let _ = writeln!(input, "{}", displays());
                }
            }
            if msg.message == ACTION {
                match msg.wParam {
                    1 => open(&url),
                    2..=4 if !url.is_empty() => {
                        let url = url.replace("/ui", "/capture-action");
                        let action = ["start", "stop", "restart"][msg.wParam - 2];
                        std::thread::spawn(move || {
                            let rt = tokio::runtime::Builder::new_current_thread()
                                .enable_all()
                                .build()
                                .unwrap();
                            rt.block_on(async move {
                                let client = reqwest::Client::builder()
                                    .no_proxy()
                                    .timeout(Duration::from_secs(8))
                                    .build()
                                    .unwrap();
                                if let Err(e) = client
                                    .post(url)
                                    .json(&json!({"action":action}))
                                    .send()
                                    .await
                                    .and_then(|r| r.error_for_status())
                                {
                                    alert(&e.without_url().to_string())
                                }
                            });
                        });
                    }
                    5 => break 'main,
                    _ => (),
                }
            }
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        if IsWindow(hwnd) == 0 {
            break;
        }
        while let Ok(line) = rx.try_recv() {
            if line.starts_with("http://127.0.0.1:") && url.is_empty() {
                url = line.clone();
                open(&url)
            }
            if line=="simple-pill" {pill.show(&url);}
            if let Some(id) = line.strip_prefix("chart ") {
                if let Some(s) = screens().iter().find(|s| s.id == id) {
                    if let Some((old, _, _)) = chart.take() {
                        DestroyWindow(old);
                    }
                    chart = Some((window(Some(s), false), stamp(), Instant::now()))
                }
            }
        }
        if let Some((w, mtime, start)) = chart {
            if IsWindow(w) == 0 || start.elapsed().as_secs() > 120 || stamp() != mtime {
                DestroyWindow(w);
                chart = None
            }
        }
        if server.try_wait().ok().flatten().is_some() {
            alert(&format!("Studio stopped. {}", last.lock().unwrap()));
            break;
        }
        MsgWaitForMultipleObjects(0, null(), 0, 150, QS_ALLINPUT);
    }
    Shell_NotifyIconW(NIM_DELETE, &icon);
    drop(server.stdin.take());
    for _ in 0..30 {
        if server.try_wait().ok().flatten().is_some() {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(100))
    }
    let _ = server.kill();
    let _ = server.wait();
    Ok(())
}
pub fn main(args: &[String]) {
    unsafe {
        SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
    let result = match args.get(1).map(String::as_str) {
        Some("--capture") => capture::run(args),
        Some("--hardware-test") => unsafe { hardware::test() },
        _ => unsafe { tray() },
    };
    if let Err(e) = result {
        if args.get(1).is_some_and(|s| s == "--capture") {
            eprintln!("{e}")
        } else {
            alert(&e)
        }
        std::process::exit(1)
    }
}
