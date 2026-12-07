#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use std::{
    fs,
    path::PathBuf,
    process::Command,
    sync::{
        atomic::{AtomicBool, Ordering::SeqCst},
        Mutex,
    },
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, Monitor, PhysicalPosition, PhysicalSize, WebviewWindow,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

static OVERLAY: AtomicBool = AtomicBool::new(false);
static LAUNCHER_MOVED: AtomicBool = AtomicBool::new(false);
static LAST_POS: Mutex<Option<PhysicalPosition<i32>>> = Mutex::new(None);
const W: f64 = 780.0;
const H: f64 = 640.0;
const LAUNCHER: f64 = 84.0;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(target_os = "windows")]
mod win_api {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;

    type Hwnd = isize;
    type Bool = i32;

    #[link(name = "user32")]
    extern "system" {
        fn GetForegroundWindow() -> Hwnd;
        fn GetWindowTextW(hwnd: Hwnd, lp_string: *mut u16, n_max_count: i32) -> i32;
        fn IsWindowVisible(hwnd: Hwnd) -> Bool;
        fn EnumWindows(lp_enum_func: unsafe extern "system" fn(Hwnd, isize) -> Bool, l_param: isize) -> Bool;
    }

    fn hwnd_title(hwnd: Hwnd) -> String {
        if hwnd == 0 {
            return String::new();
        }
        let mut buf = [0u16; 512];
        let len = unsafe { GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
        if len <= 0 {
            return String::new();
        }
        OsString::from_wide(&buf[..len as usize]).to_string_lossy().trim().to_string()
    }

    pub fn foreground_title() -> String {
        let hwnd = unsafe { GetForegroundWindow() };
        hwnd_title(hwnd)
    }

    unsafe extern "system" fn enum_cb(hwnd: Hwnd, lparam: isize) -> Bool {
        if IsWindowVisible(hwnd) != 0 {
            let title = hwnd_title(hwnd);
            if !title.is_empty() && title != "Dopaminix" && title != "Program Manager" {
                let list = &mut *(lparam as *mut Vec<String>);
                if !list.contains(&title) {
                    list.push(title);
                }
            }
        }
        1
    }

    pub fn visible_windows() -> Vec<String> {
        let mut list = Vec::new();
        unsafe { EnumWindows(enum_cb, &mut list as *mut Vec<String> as isize) };
        list
    }
}

fn monitor(w: &WebviewWindow) -> Option<Monitor> {
    w.current_monitor().ok().flatten().or(w.primary_monitor().ok().flatten())
}

/// Позиционирует главное окно рядом с плавающей иконкой (или у правого края по умолчанию).
fn place_main_near_launcher(app: &AppHandle, w: &WebviewWindow) {
    let _ = w.set_ignore_cursor_events(false);
    let Some(m) = monitor(w) else { return };
    let f = m.scale_factor();
    let (ww, hh) = ((W * f) as i32, (H * f) as i32);
    let _ = w.set_size(PhysicalSize::new(ww as u32, hh as u32));

    let (ms, mp) = (m.size(), m.position());
    let pad = (12.0 * f) as i32;

    if let Some(l) = app.get_webview_window("launcher") {
        if LAUNCHER_MOVED.load(SeqCst) {
            if let (Ok(lpos), Ok(lsize)) = (l.outer_position(), l.outer_size()) {
                let l_cx = lpos.x + lsize.width as i32 / 2;
                let l_cy = lpos.y + lsize.height as i32 / 2;
                let m_cx = mp.x + ms.width as i32 / 2;
                let target_x = if l_cx >= m_cx {
                    (lpos.x + lsize.width as i32 - ww).max(mp.x + pad)
                } else {
                    (lpos.x).min(mp.x + ms.width as i32 - ww - pad)
                };
                let target_y = (l_cy - hh / 2)
                    .max(mp.y + pad)
                    .min(mp.y + ms.height as i32 - hh - pad);
                let _ = w.set_position(PhysicalPosition::new(target_x, target_y));
                return;
            }
        }
    }

    if let Ok(guard) = LAST_POS.lock() {
        if let Some(pos) = *guard {
            let _ = w.set_position(pos);
            return;
        }
    }

    let _ = w.set_position(PhysicalPosition::new(
        mp.x + ms.width as i32 - ww - pad,
        mp.y + (ms.height as i32 - hh) / 2,
    ));
}

fn save_current_pos(w: &WebviewWindow) {
    if !OVERLAY.load(SeqCst) {
        if let Ok(pos) = w.outer_position() {
            if let Ok(mut guard) = LAST_POS.lock() {
                *guard = Some(pos);
            }
        }
    }
}

fn dock_launcher_initial(l: &WebviewWindow) {
    if LAUNCHER_MOVED.load(SeqCst) {
        return;
    }
    if let Some(m) = monitor(l) {
        let f = m.scale_factor();
        let size = (LAUNCHER * f) as i32;
        let pad = (10.0 * f) as i32;
        let (s, p) = (m.size(), m.position());
        let _ = l.set_size(PhysicalSize::new(size as u32, size as u32));
        let _ = l.set_position(PhysicalPosition::new(
            p.x + s.width as i32 - size - pad,
            p.y + (s.height as i32 - size) / 2,
        ));
    }
}

fn show_main(app: &AppHandle) {
    OVERLAY.store(false, SeqCst);
    if let Some(l) = app.get_webview_window("launcher") {
        let _ = l.hide();
    }
    if let Some(w) = app.get_webview_window("main") {
        place_main_near_launcher(app, &w);
        let _ = w.emit("overlay-mode", "none");
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn collapse_to_launcher(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        save_current_pos(&w);
        OVERLAY.store(false, SeqCst);
        let _ = w.set_ignore_cursor_events(false);
        let _ = w.emit("overlay-mode", "none");
        let _ = w.hide();
    }
    if let Some(l) = app.get_webview_window("launcher") {
        dock_launcher_initial(&l);
        let _ = l.show();
    }
}

fn toggle(app: &AppHandle) {
    if OVERLAY.load(SeqCst) {
        show_main(app);
        return;
    }
    if let Some(w) = app.get_webview_window("main") {
        if w.is_visible().unwrap_or(false) {
            collapse_to_launcher(app);
        } else {
            show_main(app);
        }
    }
}

#[tauri::command]
fn open_main(app: AppHandle) {
    show_main(&app);
}

#[tauri::command]
fn mark_launcher_moved() {
    LAUNCHER_MOVED.store(true, SeqCst);
}

#[tauri::command]
fn hide_window(app: AppHandle) {
    collapse_to_launcher(&app);
}

#[tauri::command]
fn end_overlay(app: AppHandle) {
    if OVERLAY.load(SeqCst) {
        collapse_to_launcher(&app);
    }
}

#[tauri::command]
fn overlay(app: AppHandle, w: WebviewWindow, mode: Option<String>) {
    save_current_pos(&w);
    if let Some(m) = monitor(&w) {
        let _ = w.set_position(*m.position());
        let _ = w.set_size(*m.size());
        let _ = w.set_ignore_cursor_events(true);
        let _ = w.emit("overlay-mode", mode.unwrap_or_else(|| "remind".into()));
        let _ = w.show();
        OVERLAY.store(true, SeqCst);
        if let Some(l) = app.get_webview_window("launcher") {
            dock_launcher_initial(&l);
            let _ = l.show();
        }
    }
}

#[tauri::command]
fn set_shortcut(app: AppHandle, shortcut: String) -> Result<(), String> {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    if shortcut.trim().is_empty() {
        return Ok(());
    }
    gs.register(shortcut.as_str()).map_err(|e| e.to_string())
}

#[tauri::command]
fn sync_theme(app: AppHandle, theme: String) {
    if let Some(l) = app.get_webview_window("launcher") {
        let _ = l.emit("theme-sync", theme);
    }
}

#[tauri::command]
fn get_active_window_title() -> String {
    #[cfg(target_os = "windows")]
    {
        win_api::foreground_title()
    }
    #[cfg(not(target_os = "windows"))]
    {
        String::new()
    }
}

#[tauri::command]
fn list_open_windows() -> Vec<String> {
    #[cfg(target_os = "windows")]
    {
        win_api::visible_windows()
    }
    #[cfg(not(target_os = "windows"))]
    {
        Vec::new()
    }
}

#[tauri::command]
fn get_autostart() -> bool {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        Command::new("reg")
            .args(["query", r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run", "/v", "Dopaminix"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

#[tauri::command]
fn set_autostart(enabled: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        if enabled {
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            let val = format!("\"{}\"", exe.display());
            Command::new("reg")
                .args([
                    "add",
                    r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
                    "/v",
                    "Dopaminix",
                    "/t",
                    "REG_SZ",
                    "/d",
                    &val,
                    "/f",
                ])
                .creation_flags(CREATE_NO_WINDOW)
                .status()
                .map_err(|e| e.to_string())?;
        } else {
            let _ = Command::new("reg")
                .args(["delete", r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run", "/v", "Dopaminix", "/f"])
                .creation_flags(CREATE_NO_WINDOW)
                .status();
        }
    }
    Ok(())
}

#[tauri::command]
async fn pick_file() -> Option<String> {
    rfd::AsyncFileDialog::new()
        .pick_file()
        .await
        .map(|f| f.path().to_string_lossy().to_string())
}

#[tauri::command]
fn open_path(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        Command::new("cmd")
            .args(["/C", "start", "", &path])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        Command::new("xdg-open").arg(&path).spawn().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn create_idea_file(app: AppHandle) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("ideas");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let ts = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let path = dir.join(format!("idea_{ts}.txt"));
    fs::write(&path, "Идея:\r\n").map_err(|e| e.to_string())?;
    let s = path.to_string_lossy().to_string();
    open_path(s.clone())?;
    Ok(s)
}

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    fs::read_to_string(&path).map_err(|e| e.to_string())
}

fn state_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("state.json"))
}

#[tauri::command]
fn load_state(app: AppHandle) -> Result<String, String> {
    Ok(fs::read_to_string(state_path(&app)?).unwrap_or_default())
}

#[tauri::command]
fn save_state(app: AppHandle, data: String) -> Result<(), String> {
    serde_json::from_str::<serde_json::Value>(&data).map_err(|e| e.to_string())?;
    fs::write(state_path(&app)?, data).map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_shortcuts(["ctrl+alt+space"])
                .unwrap()
                .with_handler(|app, _sc, ev| {
                    if ev.state() == ShortcutState::Pressed {
                        toggle(app);
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            load_state,
            save_state,
            hide_window,
            open_main,
            mark_launcher_moved,
            overlay,
            end_overlay,
            set_shortcut,
            sync_theme,
            get_active_window_title,
            list_open_windows,
            get_autostart,
            set_autostart,
            pick_file,
            open_path,
            create_idea_file,
            read_text_file
        ])
        .setup(|app| {
            // Включаем автозапуск при первом запуске (если ещё не настроен)
            if !get_autostart() {
                let _ = set_autostart(true);
            }

            let w = app.get_webview_window("main").unwrap();
            place_main_near_launcher(app.handle(), &w);
            w.show()?;
            if let Some(l) = app.get_webview_window("launcher") {
                dock_launcher_initial(&l);
            }

            let open_item = MenuItem::with_id(app, "open", "Открыть Dopaminix", true, None::<&str>)?;
            let walk_item = MenuItem::with_id(app, "walk", "Пустить погулять", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Выход", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open_item, &walk_item, &quit_item])?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("Dopaminix")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, e| match e.id.as_ref() {
                    "open" => show_main(app),
                    "walk" => {
                        if let Some(w) = app.get_webview_window("main") {
                            overlay(app.clone(), w, Some("walk".into()));
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, e| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = e
                    {
                        toggle(tray.app_handle());
                    }
                })
                .build(app)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
