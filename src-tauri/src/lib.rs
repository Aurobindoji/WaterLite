use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::Manager;
use url::Url;

static ALLOW_CLOSE: AtomicBool = AtomicBool::new(false);

const MAX_TILE_BYTES: usize = 2 * 1024 * 1024; // 2 MB hard safety cap per tile
const UPDATE_REPO_OWNER: &str = "Aurobindoji";
const UPDATE_REPO_NAME: &str = "WaterLite";
const UPDATE_API_URL: &str = "https://api.github.com/repos/Aurobindoji/WaterLite/releases/latest";
const MAX_UPDATE_BYTES: usize = 64 * 1024 * 1024; // 64 MB hard safety cap for installer/portable exe
const MIN_UPDATE_BYTES: usize = 262_144; // 256 KB minimum plausible Windows PE executable size
const ALLOWED_UPDATE_HOSTS: &[&str] = &[
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "github-releases.githubusercontent.com",
];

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

fn sanitize_filename(filename: &str, fallback: &str) -> String {
    let clean: String = filename
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if c.is_control() => '_',
            _ => c,
        })
        .collect();
    let base = clean.trim().trim_matches('.').to_string();
    if base.is_empty() {
        fallback.to_string()
    } else {
        base
    }
}

fn parse_semver_tuple(raw: &str) -> (u64, u64, u64) {
    let trimmed = raw.trim();
    let stripped = trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed);
    let mut parts = stripped.split('.');
    let parse_part = |part: Option<&str>| -> u64 {
        let s = part.unwrap_or("0");
        let core = s.split(['-', '+']).next().unwrap_or("0").trim();
        core.parse::<u64>().unwrap_or(0)
    };
    (
        parse_part(parts.next()),
        parse_part(parts.next()),
        parse_part(parts.next()),
    )
}

fn is_newer_version(latest: &str, current: &str) -> bool {
    parse_semver_tuple(latest) > parse_semver_tuple(current)
}

fn is_allowed_update_download_url(raw: &str) -> bool {
    let parsed = match Url::parse(raw) {
        Ok(u) => u,
        Err(_) => return false,
    };
    if parsed.scheme() != "https" {
        return false;
    }
    let host = match parsed.host_str() {
        Some(h) => h.to_ascii_lowercase(),
        None => return false,
    };
    if !ALLOWED_UPDATE_HOSTS.iter().any(|allowed| *allowed == host) {
        return false;
    }
    if host == "github.com" {
        let expected_prefix = format!(
            "/{}/{}/",
            UPDATE_REPO_OWNER.to_ascii_lowercase(),
            UPDATE_REPO_NAME.to_ascii_lowercase()
        );
        return parsed.path().to_ascii_lowercase().starts_with(&expected_prefix);
    }
    true
}

fn is_allowed_github_repo_url(raw: &str) -> bool {
    let parsed = match Url::parse(raw) {
        Ok(u) => u,
        Err(_) => return false,
    };
    if parsed.scheme() != "https" {
        return false;
    }
    let host = match parsed.host_str() {
        Some(h) => h.to_ascii_lowercase(),
        None => return false,
    };
    if host != "github.com" {
        return false;
    }
    let path_lower = parsed.path().to_ascii_lowercase();
    let repo_root = format!(
        "/{}/{}",
        UPDATE_REPO_OWNER.to_ascii_lowercase(),
        UPDATE_REPO_NAME.to_ascii_lowercase()
    );
    let repo_prefix = format!("{repo_root}/");
    path_lower == repo_root || path_lower.starts_with(&repo_prefix)
}

fn detect_is_portable() -> bool {
    let exe_path = match std::env::current_exe() {
        Ok(p) => p,
        Err(_) => return true,
    };
    if let Some(parent) = exe_path.parent() {
        if parent.join("uninstall.exe").exists() || parent.join("Uninstall.exe").exists() {
            return false;
        }
    }
    let lower = exe_path.to_string_lossy().to_ascii_lowercase();
    !(lower.contains("\\appdata\\local\\waterlite\\") || lower.contains("\\program files"))
}

#[derive(Serialize)]
struct UpdateCheckResponse {
    ok: bool,
    current_version: String,
    latest_version: Option<String>,
    update_available: bool,
    is_portable: bool,
    release_name: Option<String>,
    release_notes: Option<String>,
    release_url: Option<String>,
    published_at: Option<String>,
    setup_url: Option<String>,
    setup_name: Option<String>,
    setup_size: Option<u64>,
    portable_url: Option<String>,
    portable_name: Option<String>,
    portable_size: Option<u64>,
    error: Option<String>,
}

#[derive(Serialize)]
struct UpdateInstallResponse {
    ok: bool,
    path: Option<String>,
    launched: bool,
    error: Option<String>,
}

#[tauri::command]
fn save_export_file(app: tauri::AppHandle, filename: String, bytes: Vec<u8>) -> SaveFileResponse {
    // Sanitize to single safe filename (strip directory traversal & invalid Windows chars)
    let safe_name = sanitize_filename(&filename, "waterlite-export.dat");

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

#[tauri::command]
async fn check_app_update() -> UpdateCheckResponse {
    let current_ver = env!("CARGO_PKG_VERSION").to_string();
    let is_portable = detect_is_portable();
    let err_resp = |msg: String| UpdateCheckResponse {
        ok: false,
        current_version: current_ver.clone(),
        latest_version: None,
        update_available: false,
        is_portable,
        release_name: None,
        release_notes: None,
        release_url: None,
        published_at: None,
        setup_url: None,
        setup_name: None,
        setup_size: None,
        portable_url: None,
        portable_name: None,
        portable_size: None,
        error: Some(msg),
    };

    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent(format!("WaterLite/{}", env!("CARGO_PKG_VERSION")))
        .build()
    {
        Ok(c) => c,
        Err(e) => return err_resp(format!("HTTP client error: {e}")),
    };

    let resp = match client
        .get(UPDATE_API_URL)
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => return err_resp(format!("Network error: {e}")),
    };

    if !resp.status().is_success() {
        return err_resp(format!("GitHub API HTTP {}", resp.status().as_u16()));
    }

    let raw_bytes = match resp.bytes().await {
        Ok(b) => b,
        Err(e) => return err_resp(format!("Failed reading GitHub response: {e}")),
    };
    let json: serde_json::Value = match serde_json::from_slice(&raw_bytes) {
        Ok(v) => v,
        Err(e) => return err_resp(format!("Invalid release JSON: {e}")),
    };

    let tag_raw = json
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let latest_clean = tag_raw
        .strip_prefix('v')
        .or_else(|| tag_raw.strip_prefix('V'))
        .unwrap_or(&tag_raw)
        .trim()
        .to_string();
    if latest_clean.is_empty() {
        return err_resp("Release tag missing in GitHub response".into());
    }

    let release_name = json
        .get("name")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let release_notes = json
        .get("body")
        .and_then(|v| v.as_str())
        .map(|s| s.chars().take(4000).collect::<String>());
    let release_url = json
        .get("html_url")
        .and_then(|v| v.as_str())
        .filter(|u| is_allowed_github_repo_url(u))
        .map(|s| s.to_string());
    let published_at = json
        .get("published_at")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    let mut setup_url = None;
    let mut setup_name = None;
    let mut setup_size = None;
    let mut portable_url = None;
    let mut portable_name = None;
    let mut portable_size = None;

    if let Some(assets) = json.get("assets").and_then(|v| v.as_array()) {
        for asset in assets {
            let name = asset.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let dl_url = asset
                .get("browser_download_url")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let size = asset.get("size").and_then(|v| v.as_u64());
            let lower = name.to_ascii_lowercase();
            if !lower.ends_with(".exe") || !is_allowed_update_download_url(dl_url) {
                continue;
            }
            if setup_url.is_none() && lower.contains("setup") {
                setup_url = Some(dl_url.to_string());
                setup_name = Some(name.to_string());
                setup_size = size;
            } else if portable_url.is_none() && lower.contains("portable") {
                portable_url = Some(dl_url.to_string());
                portable_name = Some(name.to_string());
                portable_size = size;
            }
        }
    }

    let update_available = is_newer_version(&latest_clean, &current_ver);
    UpdateCheckResponse {
        ok: true,
        current_version: current_ver,
        latest_version: Some(latest_clean),
        update_available,
        is_portable,
        release_name,
        release_notes,
        release_url,
        published_at,
        setup_url,
        setup_name,
        setup_size,
        portable_url,
        portable_name,
        portable_size,
        error: None,
    }
}

#[tauri::command]
async fn download_and_install_update(
    app: tauri::AppHandle,
    url: String,
    filename: String,
    launch: bool,
) -> UpdateInstallResponse {
    let err_resp = |msg: String| UpdateInstallResponse {
        ok: false,
        path: None,
        launched: false,
        error: Some(msg),
    };

    if !is_allowed_update_download_url(&url) {
        return err_resp("Disallowed update download URL".into());
    }

    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .user_agent(format!("WaterLite/{}", env!("CARGO_PKG_VERSION")))
        .build()
    {
        Ok(c) => c,
        Err(e) => return err_resp(format!("HTTP client error: {e}")),
    };

    let resp = match client.get(&url).send().await {
        Ok(r) => r,
        Err(e) => return err_resp(format!("Download failed: {e}")),
    };

    if !resp.status().is_success() {
        return err_resp(format!("Download HTTP {}", resp.status().as_u16()));
    }

    if !is_allowed_update_download_url(resp.url().as_str()) {
        return err_resp("Redirected to disallowed update host".into());
    }

    let data = match resp.bytes().await {
        Ok(b) => b,
        Err(e) => return err_resp(format!("Failed reading update bytes: {e}")),
    };

    if data.len() > MAX_UPDATE_BYTES {
        return err_resp("Update binary exceeds 64 MB safety cap".into());
    }
    if data.len() < MIN_UPDATE_BYTES || !data.starts_with(b"MZ") {
        return err_resp("Downloaded file is not a valid Windows executable".into());
    }

    let mut safe_name = sanitize_filename(&filename, "WaterLite-Update.exe");
    if !safe_name.to_ascii_lowercase().ends_with(".exe") {
        safe_name.push_str(".exe");
    }

    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().temp_dir())
        .unwrap_or_else(|_| std::env::temp_dir());

    if let Err(e) = std::fs::create_dir_all(&dir) {
        return err_resp(format!("Cannot prepare download folder: {e}"));
    }

    let out_path = dir.join(&safe_name);
    if let Err(e) = std::fs::write(&out_path, &data) {
        return err_resp(format!("Failed saving update file: {e}"));
    }

    let path_str = out_path.to_string_lossy().to_string();
    if launch {
        match std::process::Command::new(&out_path).spawn() {
            Ok(_) => {
                let app_handle = app.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(350));
                    ALLOW_CLOSE.store(true, Ordering::SeqCst);
                    app_handle.exit(0);
                });
                return UpdateInstallResponse {
                    ok: true,
                    path: Some(path_str),
                    launched: true,
                    error: None,
                };
            }
            Err(e) => {
                return UpdateInstallResponse {
                    ok: false,
                    path: Some(path_str),
                    launched: false,
                    error: Some(format!("Saved update, but failed to launch: {e}")),
                };
            }
        }
    }

    UpdateInstallResponse {
        ok: true,
        path: Some(path_str),
        launched: false,
        error: None,
    }
}

#[tauri::command]
fn open_external_url(url: String) -> SaveFileResponse {
    if !is_allowed_github_repo_url(&url) {
        return SaveFileResponse {
            ok: false,
            path: None,
            error: Some("Disallowed external URL".into()),
        };
    }
    #[cfg(target_os = "windows")]
    let spawn_res = std::process::Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", &url])
        .spawn();
    #[cfg(target_os = "macos")]
    let spawn_res = std::process::Command::new("open").arg(&url).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let spawn_res = std::process::Command::new("xdg-open").arg(&url).spawn();

    match spawn_res {
        Ok(_) => SaveFileResponse {
            ok: true,
            path: Some(url),
            error: None,
        },
        Err(e) => SaveFileResponse {
            ok: false,
            path: None,
            error: Some(format!("Failed opening URL: {e}")),
        },
    }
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
            force_close_app,
            check_app_update,
            download_and_install_update,
            open_external_url
        ])
        .run(tauri::generate_context!())
        .expect("error while running WaterLite Tauri application");
}
