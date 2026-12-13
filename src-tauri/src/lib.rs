use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::Manager;
use url::Url;

static ALLOW_CLOSE: AtomicBool = AtomicBool::new(false);

const MAX_TILE_BYTES: usize = 2 * 1024 * 1024; // 2 MB hard safety cap per tile

const ALLOWED_TILE_HOSTS: &[&str] = &[
    "tile.openstreetmap.org",
    "a.tile.openstreetmap.org",
    "b.tile.openstreetmap.org",
    "c.tile.openstreetmap.org",
    "basemaps.cartocdn.com",
    "a.basemaps.cartocdn.com",
    "b.basemaps.cartocdn.com",
    "c.basemaps.cartocdn.com",
    "tile.opentopomap.org",
    "server.arcgisonline.com",
    "mt0.google.com",
    "mt1.google.com",
    "mt2.google.com",
    "mt3.google.com",
];

#[derive(Serialize)]
struct TileFetchResponse {
    ok: bool,
    mime: Option<String>,
    bytes: Option<Vec<u8>>,
    error: Option<String>,
}

fn is_allowed_tile_url(raw: &str) -> bool {
    let parsed = match Url::parse(raw) {
        Ok(u) => u,
        Err(_) => return false,
    };
    if parsed.scheme() != "https" {
        return false;
    }
    match parsed.host_str() {
        Some(h) => {
            let lower = h.to_ascii_lowercase();
            ALLOWED_TILE_HOSTS.iter().any(|allowed| *allowed == lower)
        }
        None => false,
    }
}

#[tauri::command]
async fn fetch_tile_bytes(url: String) -> TileFetchResponse {
    if !is_allowed_tile_url(&url) {
        return TileFetchResponse {
            ok: false,
            mime: None,
            bytes: None,
            error: Some("Disallowed tile host".into()),
        };
    }

    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .user_agent("WaterLite/2.1 (Hydraulic Network Studio)")
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return TileFetchResponse {
                ok: false,
                mime: None,
                bytes: None,
                error: Some(format!("HTTP client error: {e}")),
            }
        }
    };

    match client.get(&url).send().await {
        Ok(resp) => {
            if !resp.status().is_success() {
                return TileFetchResponse {
                    ok: false,
                    mime: None,
                    bytes: None,
                    error: Some(format!("HTTP {}", resp.status().as_u16())),
                };
            }
            let mime = resp
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("image/png")
                .to_string();

            match resp.bytes().await {
                Ok(data) => {
                    if data.len() > MAX_TILE_BYTES {
                        return TileFetchResponse {
                            ok: false,
                            mime: None,
                            bytes: None,
                            error: Some("Tile exceeds max size limit".into()),
                        };
                    }
                    TileFetchResponse {
                        ok: true,
                        mime: Some(mime),
                        bytes: Some(data.to_vec()),
                        error: None,
                    }
                }
                Err(e) => TileFetchResponse {
                    ok: false,
                    mime: None,
                    bytes: None,
                    error: Some(format!("Read error: {e}")),
                },
            }
        }
        Err(e) => TileFetchResponse {
            ok: false,
            mime: None,
            bytes: None,
            error: Some(format!("Fetch error: {e}")),
        },
    }
}

#[derive(Serialize)]
struct SaveFileResponse {
    ok: bool,
    path: Option<String>,
    error: Option<String>,
}

#[tauri::command]
fn save_export_file(app: tauri::AppHandle, filename: String, bytes: Vec<u8>) -> SaveFileResponse {
    // Sanitize to single safe filename (strip directory traversal & invalid Windows chars)
    let clean: String = filename
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if c.is_control() => '_',
            _ => c,
        })
        .collect();
    let base = clean.trim().trim_matches('.').to_string();
    let safe_name = if base.is_empty() {
        "waterlite-export.dat".to_string()
    } else {
        base
    };

    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().desktop_dir())
        .or_else(|_| app.path().home_dir())
        .unwrap_or_else(|_| std::env::temp_dir());

    if let Err(e) = std::fs::create_dir_all(&dir) {
        return SaveFileResponse {
            ok: false,
            path: None,
            error: Some(format!("Cannot create export dir: {e}")),
        };
    }

    let out_path = dir.join(&safe_name);
    match std::fs::write(&out_path, &bytes) {
        Ok(_) => SaveFileResponse {
            ok: true,
            path: Some(out_path.to_string_lossy().to_string()),
            error: None,
        },
        Err(e) => SaveFileResponse {
            ok: false,
            path: None,
            error: Some(format!("File write error: {e}")),
        },
    }
}

#[tauri::command]
fn show_main_window(window: tauri::WebviewWindow) {
    let _ = window.maximize();
    let _ = window.show();
    let _ = window.set_focus();
}

#[tauri::command]
fn force_close_app(app: tauri::AppHandle) {
    ALLOW_CLOSE.store(true, Ordering::SeqCst);
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.maximize();
                let _ = win.show();
                let _ = win.set_focus();
                let win_clone = win.clone();
                win.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        if !ALLOW_CLOSE.load(Ordering::SeqCst) {
                            api.prevent_close();
                            let _ = win_clone.eval("window.__wlRequestClose && window.__wlRequestClose();");
                        }
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            fetch_tile_bytes,
            save_export_file,
            show_main_window,
            force_close_app
        ])
        .run(tauri::generate_context!())
        .expect("error while running WaterLite Tauri application");
}
