use serde::Serialize;
use std::io::{BufRead, BufReader, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};
use url::Url;

static ALLOW_CLOSE: AtomicBool = AtomicBool::new(false);
static VISION_DL_ACTIVE: AtomicBool = AtomicBool::new(false);
static VISION_DL_CANCEL: AtomicBool = AtomicBool::new(false);
static UPDATE_DL_CANCEL: AtomicBool = AtomicBool::new(false);
static RECOVER_CANCEL_FLAG: Mutex<Option<std::path::PathBuf>> = Mutex::new(None);

const MAX_TILE_BYTES: usize = 2 * 1024 * 1024; // 2 MB hard safety cap per tile
const UPDATE_REPO_OWNER: &str = "Aurobindoji";
const UPDATE_REPO_NAME: &str = "WaterLite";
const UPDATE_API_URL: &str = "https://api.github.com/repos/Aurobindoji/WaterLite/releases/latest";
const MAX_UPDATE_BYTES: usize = 512 * 1024 * 1024; // 512 MB hard safety cap for full self-contained offline installer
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

#[derive(Serialize, Clone)]
struct UpdateDownloadProgress {
    downloaded_bytes: u64,
    total_bytes: u64,
    percent: f64,
    speed_mbps: f64,
}

#[tauri::command]
fn cancel_update_download() -> SaveFileResponse {
    UPDATE_DL_CANCEL.store(true, Ordering::SeqCst);
    SaveFileResponse {
        ok: true,
        path: None,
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
    UPDATE_DL_CANCEL.store(false, Ordering::SeqCst);

    let client = match reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(30))
        .user_agent(format!("WaterLite/{}", env!("CARGO_PKG_VERSION")))
        .build()
    {
        Ok(c) => c,
        Err(e) => return err_resp(format!("HTTP client error: {e}")),
    };

    let mut resp = match client.get(&url).send().await {
        Ok(r) => r,
        Err(e) => return err_resp(format!("Download failed: {e}")),
    };

    if !resp.status().is_success() {
        return err_resp(format!("Download HTTP {}", resp.status().as_u16()));
    }

    if !is_allowed_update_download_url(resp.url().as_str()) {
        return err_resp("Redirected to disallowed update host".into());
    }

    let total_bytes = resp.content_length().unwrap_or(0);
    if total_bytes > MAX_UPDATE_BYTES as u64 {
        return err_resp("Update binary exceeds 512 MB safety cap".into());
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
    let part_path = dir.join(format!("{safe_name}.part"));
    let mut file = match std::fs::File::create(&part_path) {
        Ok(f) => f,
        Err(e) => return err_resp(format!("Failed creating update file: {e}")),
    };

    let started = Instant::now();
    let mut last_emit = Instant::now();
    let mut dl_bytes: u64 = 0;
    let mut header_buf: Vec<u8> = Vec::with_capacity(2);

    loop {
        if UPDATE_DL_CANCEL.load(Ordering::SeqCst) {
            drop(file);
            let _ = std::fs::remove_file(&part_path);
            return err_resp("Download cancelled by user".into());
        }
        match resp.chunk().await {
            Ok(Some(chunk)) => {
                if header_buf.len() < 2 {
                    let take = (2 - header_buf.len()).min(chunk.len());
                    header_buf.extend_from_slice(&chunk[..take]);
                    if header_buf.len() == 2 && !header_buf.starts_with(b"MZ") {
                        drop(file);
                        let _ = std::fs::remove_file(&part_path);
                        return err_resp("Downloaded file is not a valid Windows executable".into());
                    }
                }
                dl_bytes += chunk.len() as u64;
                if dl_bytes > MAX_UPDATE_BYTES as u64 {
                    drop(file);
                    let _ = std::fs::remove_file(&part_path);
                    return err_resp("Update binary exceeds 512 MB safety cap".into());
                }
                if let Err(e) = file.write_all(&chunk) {
                    drop(file);
                    let _ = std::fs::remove_file(&part_path);
                    return err_resp(format!("Failed saving update file: {e}"));
                }
                if last_emit.elapsed() >= Duration::from_millis(160) {
                    last_emit = Instant::now();
                    let elapsed_s = started.elapsed().as_secs_f64().max(0.05);
                    let speed_mbps = ((dl_bytes as f64 / 1_048_576.0) / elapsed_s * 10.0).round() / 10.0;
                    let pct = if total_bytes > 0 {
                        ((dl_bytes as f64 / total_bytes as f64) * 100.0).min(99.9)
                    } else {
                        0.0
                    };
                    let _ = app.emit(
                        "update-download-progress",
                        UpdateDownloadProgress {
                            downloaded_bytes: dl_bytes,
                            total_bytes,
                            percent: (pct * 10.0).round() / 10.0,
                            speed_mbps,
                        },
                    );
                }
            }
            Ok(None) => break,
            Err(e) => {
                drop(file);
                let _ = std::fs::remove_file(&part_path);
                return err_resp(format!("Failed reading update bytes: {e}"));
            }
        }
    }
    let _ = file.flush();
    drop(file);

    if (dl_bytes as usize) < MIN_UPDATE_BYTES || !header_buf.starts_with(b"MZ") {
        let _ = std::fs::remove_file(&part_path);
        return err_resp("Downloaded file is not a valid Windows executable".into());
    }

    let _ = std::fs::remove_file(&out_path);
    if let Err(e) = std::fs::rename(&part_path, &out_path) {
        let _ = std::fs::remove_file(&part_path);
        return err_resp(format!("Failed finalizing update file: {e}"));
    }

    let elapsed_s = started.elapsed().as_secs_f64().max(0.05);
    let _ = app.emit(
        "update-download-progress",
        UpdateDownloadProgress {
            downloaded_bytes: dl_bytes,
            total_bytes: total_bytes.max(dl_bytes),
            percent: 100.0,
            speed_mbps: ((dl_bytes as f64 / 1_048_576.0) / elapsed_s * 10.0).round() / 10.0,
        },
    );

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

// ============================================================================
// Universal v4 Hydraulic Network Extraction Sidecar (PDF + DXF + Local OCR)
// ============================================================================

#[derive(Serialize)]
struct UniversalStatusResponse {
    ok: bool,
    available: bool,
    mode: Option<String>,
    status_json: Option<String>,
    error: Option<String>,
}

#[derive(Serialize)]
struct UniversalExtractResponse {
    ok: bool,
    waterlite_json: Option<String>,
    summary_json: Option<String>,
    qa_html_path: Option<String>,
    epanet_path: Option<String>,
    swmm_path: Option<String>,
    clean_dxf_path: Option<String>,
    geojson_path: Option<String>,
    source_pdf_path: Option<String>,
    pip_image_data_url: Option<String>,
    error: Option<String>,
}

#[derive(Serialize)]
struct PdfTileResponse {
    ok: bool,
    data_url: Option<String>,
    clip: Option<[f64; 4]>,
    width: Option<u32>,
    height: Option<u32>,
    error: Option<String>,
}

fn encode_base64_bytes(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((bytes.len() + 2) / 3) * 4);
    let mut i = 0;
    while i < bytes.len() {
        let b0 = bytes[i] as u32;
        let b1 = if i + 1 < bytes.len() { bytes[i + 1] as u32 } else { 0 };
        let b2 = if i + 2 < bytes.len() { bytes[i + 2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if i + 1 < bytes.len() { TABLE[((n >> 6) & 63) as usize] as char } else { '=' });
        out.push(if i + 2 < bytes.len() { TABLE[(n & 63) as usize] as char } else { '=' });
        i += 3;
    }
    out
}

fn prune_old_u4_sessions(keep_latest: usize) {
    let root = u4_session_root();
    if let Ok(entries) = std::fs::read_dir(&root) {
        let mut sessions: Vec<std::path::PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                p.is_dir()
                    && p.file_name()
                        .and_then(|n| n.to_str())
                        .map(|s| s.starts_with("s_"))
                        .unwrap_or(false)
            })
            .collect();
        sessions.sort();
        if sessions.len() > keep_latest {
            for old in &sessions[..sessions.len() - keep_latest] {
                let _ = std::fs::remove_dir_all(old);
            }
        }
    }
}

fn decode_base64_bytes(input: &str) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity((input.len() * 3) / 4);
    let mut buf: u32 = 0;
    let mut bits: u8 = 0;
    for b in input.bytes() {
        let val = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' => break,
            b' ' | b'\n' | b'\r' | b'\t' => continue,
            _ => return Err("Invalid base64 character in input bytes".into()),
        };
        buf = (buf << 6) | (val as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xFF) as u8);
        }
    }
    Ok(out)
}

fn u4_session_root() -> std::path::PathBuf {
    std::env::temp_dir().join("waterlite_u4")
}

// Embed all 14 Universal v4.6 Python modules directly into the Rust binary
// so BOTH the Portable single-file EXE and the NSIS Installer ALWAYS carry the engine!
const EMBEDDED_U4_FILES: &[(&str, &str)] = &[
    ("__init__.py", include_str!("../../universal_extractor/__init__.py")),
    ("geometry.py", include_str!("../../universal_extractor/geometry.py")),
    ("matching.py", include_str!("../../universal_extractor/matching.py")),
    ("planar_graph.py", include_str!("../../universal_extractor/planar_graph.py")),
    ("scanned_extractor.py", include_str!("../../universal_extractor/scanned_extractor.py")),
    ("vision_ai.py", include_str!("../../universal_extractor/vision_ai.py")),
    ("schema.py", include_str!("../../universal_extractor/schema.py")),
    ("pdf_extractor.py", include_str!("../../universal_extractor/pdf_extractor.py")),
    ("dxf_extractor.py", include_str!("../../universal_extractor/dxf_extractor.py")),
    ("ocr_fallback.py", include_str!("../../universal_extractor/ocr_fallback.py")),
    ("certifier.py", include_str!("../../universal_extractor/certifier.py")),
    ("exporters.py", include_str!("../../universal_extractor/exporters.py")),
    ("cli.py", include_str!("../../universal_extractor/cli.py")),
    ("requirements.txt", include_str!("../../universal_extractor/requirements.txt")),
];

fn vision_pack_root() -> std::path::PathBuf {
    if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
        let trimmed = local_app.trim();
        if !trimmed.is_empty() {
            return std::path::PathBuf::from(trimmed)
                .join("WaterLite")
                .join("vision_pack");
        }
    }
    std::env::temp_dir().join("waterlite_vision_pack")
}

fn is_allowed_vision_url(raw: &str) -> bool {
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
            lower == "huggingface.co"
                || lower.ends_with(".huggingface.co")
                || lower == "hf.co"
                || lower.ends_with(".hf.co")
                || lower == "github.com"
                || lower.ends_with(".githubusercontent.com")
        }
        None => false,
    }
}

struct VisionAssetSpec {
    name: &'static str,
    rel_path: &'static str,
    url: &'static str,
    min_dl_bytes: u64,
    min_installed_bytes: u64,
    approx_bytes: u64,
    is_llama_zip: bool,
}

const VISION_PACK_MANIFEST: &[VisionAssetSpec] = &[
    VisionAssetSpec {
        name: "PP-OCRv4 Server Detector (108 MB)",
        rel_path: "ch_PP-OCRv4_det_server_infer.onnx",
        url: "https://huggingface.co/SWHL/RapidOCR/resolve/main/PP-OCRv4/ch_PP-OCRv4_det_server_infer.onnx",
        min_dl_bytes: 50_000_000,
        min_installed_bytes: 50_000_000,
        approx_bytes: 113_352_104,
        is_llama_zip: false,
    },
    VisionAssetSpec {
        name: "PP-OCRv4 Server Recognizer (86 MB)",
        rel_path: "ch_PP-OCRv4_rec_server_infer.onnx",
        url: "https://huggingface.co/SWHL/RapidOCR/resolve/main/PP-OCRv4/ch_PP-OCRv4_rec_server_infer.onnx",
        min_dl_bytes: 40_000_000,
        min_installed_bytes: 40_000_000,
        approx_bytes: 90_530_732,
        is_llama_zip: false,
    },
    VisionAssetSpec {
        name: "llama.cpp Windows Runtime (26 MB)",
        rel_path: "llama/llama-server.exe",
        url: "https://github.com/ggml-org/llama.cpp/releases/download/b13435/llama-b13435-bin-win-cpu-x64.zip",
        min_dl_bytes: 5_000_000,
        min_installed_bytes: 4_096, // llama.cpp b13435 ships a 10 KB launcher stub + llama-server-impl.dll (10.5 MB)
        approx_bytes: 27_614_131,
        is_llama_zip: true,
    },
    VisionAssetSpec {
        name: "Qwen2.5-VL-3B Vision Projector (806 MB)",
        rel_path: "mmproj-Qwen2.5-VL-3B-Instruct-Q8_0.gguf",
        url: "https://huggingface.co/ggml-org/Qwen2.5-VL-3B-Instruct-GGUF/resolve/main/mmproj-Qwen2.5-VL-3B-Instruct-Q8_0.gguf",
        min_dl_bytes: 400_000_000,
        min_installed_bytes: 400_000_000,
        approx_bytes: 844_757_728,
        is_llama_zip: false,
    },
    VisionAssetSpec {
        name: "Qwen2.5-VL-3B Instruct Q4_K_M (1.84 GB)",
        rel_path: "Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf",
        url: "https://huggingface.co/ggml-org/Qwen2.5-VL-3B-Instruct-GGUF/resolve/main/Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf",
        min_dl_bytes: 1_000_000_000,
        min_installed_bytes: 1_000_000_000,
        approx_bytes: 1_929_901_056,
        is_llama_zip: false,
    },
];

#[derive(Serialize, Clone)]
struct VisionPackProgress {
    file_index: usize,
    total_files: usize,
    file_name: String,
    downloaded_bytes: u64,
    total_bytes: u64,
    overall_downloaded: u64,
    overall_total: u64,
    percent: f64,
    stage: String,
}

#[derive(Serialize)]
struct VisionPackStatusResponse {
    ok: bool,
    dir: String,
    installed: bool,
    ocr_server_ready: bool,
    vlm_ready: bool,
    downloading: bool,
    total_bytes: u64,
    total_mb: f64,
    expected_mb: f64,
    error: Option<String>,
}

fn dir_size_bytes(dir: &std::path::Path) -> u64 {
    let mut sum = 0u64;
    if let Ok(entries) = std::fs::read_dir(dir) {
        for ent in entries.flatten() {
            let p = ent.path();
            if p.is_dir() {
                sum += dir_size_bytes(&p);
            } else if let Ok(m) = std::fs::metadata(&p) {
                sum += m.len();
            }
        }
    }
    sum
}

fn is_vision_asset_installed(root: &std::path::Path, spec: &VisionAssetSpec) -> bool {
    let p = root.join(spec.rel_path);
    let main_ok = std::fs::metadata(&p)
        .map(|m| m.is_file() && m.len() >= spec.min_installed_bytes)
        .unwrap_or(false);
    if !main_ok {
        return false;
    }
    if spec.is_llama_zip {
        // Also verify companion runtime DLL extracted cleanly alongside llama-server.exe stub
        let dll_ok = std::fs::metadata(root.join("llama/llama.dll"))
            .map(|m| m.is_file() && m.len() >= 100_000)
            .unwrap_or(false)
            || std::fs::metadata(root.join("llama/llama-server-impl.dll"))
                .map(|m| m.is_file() && m.len() >= 100_000)
                .unwrap_or(false);
        return dll_ok;
    }
    true
}

fn inspect_vision_pack_local() -> VisionPackStatusResponse {
    let root = vision_pack_root();
    let has_ok = |idx: usize| -> bool { is_vision_asset_installed(&root, &VISION_PACK_MANIFEST[idx]) };
    let ocr_server_ready = has_ok(0) && has_ok(1);
    let vlm_ready = has_ok(2) && has_ok(3) && has_ok(4);
    let total_bytes = dir_size_bytes(&root);
    let expected_bytes: u64 = VISION_PACK_MANIFEST.iter().map(|s| s.approx_bytes).sum();
    VisionPackStatusResponse {
        ok: true,
        dir: root.to_string_lossy().to_string(),
        installed: ocr_server_ready && vlm_ready,
        ocr_server_ready,
        vlm_ready,
        downloading: VISION_DL_ACTIVE.load(Ordering::SeqCst),
        total_bytes,
        total_mb: ((total_bytes as f64 / 1_048_576.0) * 10.0).round() / 10.0,
        expected_mb: ((expected_bytes as f64 / 1_048_576.0) * 10.0).round() / 10.0,
        error: None,
    }
}

#[tauri::command]
fn check_vision_pack_status() -> VisionPackStatusResponse {
    inspect_vision_pack_local()
}

#[tauri::command]
fn cancel_vision_pack_download() -> SaveFileResponse {
    VISION_DL_CANCEL.store(true, Ordering::SeqCst);
    SaveFileResponse {
        ok: true,
        path: None,
        error: None,
    }
}

#[tauri::command]
fn remove_vision_pack() -> VisionPackStatusResponse {
    if VISION_DL_ACTIVE.load(Ordering::SeqCst) {
        let mut st = inspect_vision_pack_local();
        st.ok = false;
        st.error = Some("Cancel active download before removing Vision AI Pack".into());
        return st;
    }
    let root = vision_pack_root();
    if root.exists() {
        if let Err(e) = std::fs::remove_dir_all(&root) {
            let mut st = inspect_vision_pack_local();
            st.ok = false;
            st.error = Some(format!("Failed removing Vision AI Pack: {e}"));
            return st;
        }
    }
    inspect_vision_pack_local()
}

#[tauri::command]
async fn download_vision_pack(app: tauri::AppHandle) -> VisionPackStatusResponse {
    if VISION_DL_ACTIVE
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        let mut st = inspect_vision_pack_local();
        st.ok = false;
        st.error = Some("Vision AI Pack download is already in progress".into());
        return st;
    }
    VISION_DL_CANCEL.store(false, Ordering::SeqCst);

    struct DlGuard;
    impl Drop for DlGuard {
        fn drop(&mut self) {
            VISION_DL_ACTIVE.store(false, Ordering::SeqCst);
        }
    }
    let _guard = DlGuard;

    let root = vision_pack_root();
    if let Err(e) = std::fs::create_dir_all(&root) {
        let mut st = inspect_vision_pack_local();
        st.ok = false;
        st.error = Some(format!("Cannot create Vision Pack directory: {e}"));
        return st;
    }

    let client = match reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(30))
        .user_agent(format!("WaterLite/{}", env!("CARGO_PKG_VERSION")))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            let mut st = inspect_vision_pack_local();
            st.ok = false;
            st.error = Some(format!("HTTP client error: {e}"));
            return st;
        }
    };

    let overall_total: u64 = VISION_PACK_MANIFEST.iter().map(|s| s.approx_bytes).sum();
    let mut completed_before: u64 = 0;

    for (idx, spec) in VISION_PACK_MANIFEST.iter().enumerate() {
        if VISION_DL_CANCEL.load(Ordering::SeqCst) {
            let mut st = inspect_vision_pack_local();
            st.ok = false;
            st.error = Some("Download cancelled by user".into());
            return st;
        }

        let target_path = root.join(spec.rel_path);
        // Resume-friendly: skip files that are already present and valid!
        if is_vision_asset_installed(&root, spec) {
            completed_before += spec.approx_bytes;
            let pct = ((completed_before as f64 / overall_total.max(1) as f64) * 100.0).min(100.0);
            let _ = app.emit(
                "vision-pack-progress",
                VisionPackProgress {
                    file_index: idx + 1,
                    total_files: VISION_PACK_MANIFEST.len(),
                    file_name: spec.name.to_string(),
                    downloaded_bytes: spec.approx_bytes,
                    total_bytes: spec.approx_bytes,
                    overall_downloaded: completed_before,
                    overall_total,
                    percent: (pct * 10.0).round() / 10.0,
                    stage: "skipped_existing".into(),
                },
            );
            continue;
        }

        if !is_allowed_vision_url(spec.url) {
            let mut st = inspect_vision_pack_local();
            st.ok = false;
            st.error = Some(format!("Disallowed model URL for {}", spec.name));
            return st;
        }

        let mut resp = match client.get(spec.url).send().await {
            Ok(r) => r,
            Err(e) => {
                let mut st = inspect_vision_pack_local();
                st.ok = false;
                st.error = Some(format!("Network error downloading {}: {e}", spec.name));
                return st;
            }
        };
        if !resp.status().is_success() {
            let mut st = inspect_vision_pack_local();
            st.ok = false;
            st.error = Some(format!("HTTP {} downloading {}", resp.status().as_u16(), spec.name));
            return st;
        }
        if !is_allowed_vision_url(resp.url().as_str()) {
            let mut st = inspect_vision_pack_local();
            st.ok = false;
            st.error = Some("Redirected to disallowed model CDN host".into());
            return st;
        }

        let file_total = resp.content_length().unwrap_or(spec.approx_bytes);
        let dl_dest = if spec.is_llama_zip {
            root.join("llama_runtime.zip.part")
        } else {
            if let Some(parent) = target_path.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            root.join(format!("{}.part", spec.rel_path))
        };

        let mut file = match std::fs::File::create(&dl_dest) {
            Ok(f) => f,
            Err(e) => {
                let mut st = inspect_vision_pack_local();
                st.ok = false;
                st.error = Some(format!("Failed creating file {}: {e}", spec.name));
                return st;
            }
        };

        let mut dl_bytes: u64 = 0;
        let mut last_emit = Instant::now();
        loop {
            if VISION_DL_CANCEL.load(Ordering::SeqCst) {
                drop(file);
                let _ = std::fs::remove_file(&dl_dest);
                let mut st = inspect_vision_pack_local();
                st.ok = false;
                st.error = Some("Download cancelled by user".into());
                return st;
            }
            match resp.chunk().await {
                Ok(Some(chunk)) => {
                    if let Err(e) = file.write_all(&chunk) {
                        drop(file);
                        let _ = std::fs::remove_file(&dl_dest);
                        let mut st = inspect_vision_pack_local();
                        st.ok = false;
                        st.error = Some(format!("Disk write error ({}): {e}", spec.name));
                        return st;
                    }
                    dl_bytes += chunk.len() as u64;
                    if last_emit.elapsed() >= Duration::from_millis(250) {
                        last_emit = Instant::now();
                        let ov_dl = completed_before + dl_bytes.min(spec.approx_bytes);
                        let pct = ((ov_dl as f64 / overall_total.max(1) as f64) * 100.0).min(99.9);
                        let _ = app.emit(
                            "vision-pack-progress",
                            VisionPackProgress {
                                file_index: idx + 1,
                                total_files: VISION_PACK_MANIFEST.len(),
                                file_name: spec.name.to_string(),
                                downloaded_bytes: dl_bytes,
                                total_bytes: file_total,
                                overall_downloaded: ov_dl,
                                overall_total,
                                percent: (pct * 10.0).round() / 10.0,
                                stage: "downloading".into(),
                            },
                        );
                    }
                }
                Ok(None) => break,
                Err(e) => {
                    drop(file);
                    let _ = std::fs::remove_file(&dl_dest);
                    let mut st = inspect_vision_pack_local();
                    st.ok = false;
                    st.error = Some(format!("Stream interrupted ({}): {e}", spec.name));
                    return st;
                }
            }
        }
        let _ = file.flush();
        drop(file);

        if dl_bytes < spec.min_dl_bytes {
            let _ = std::fs::remove_file(&dl_dest);
            let mut st = inspect_vision_pack_local();
            st.ok = false;
            st.error = Some(format!("Downloaded file {} is incomplete ({} bytes)", spec.name, dl_bytes));
            return st;
        }

        if spec.is_llama_zip {
            let _ = app.emit(
                "vision-pack-progress",
                VisionPackProgress {
                    file_index: idx + 1,
                    total_files: VISION_PACK_MANIFEST.len(),
                    file_name: spec.name.to_string(),
                    downloaded_bytes: dl_bytes,
                    total_bytes: file_total,
                    overall_downloaded: completed_before + spec.approx_bytes,
                    overall_total,
                    percent: (((completed_before + spec.approx_bytes) as f64 / overall_total.max(1) as f64) * 100.0).min(99.9),
                    stage: "extracting".into(),
                },
            );
            let llama_dir = root.join("llama");
            let zip_path_clone = dl_dest.clone();
            let llama_dir_clone = llama_dir.clone();
            let ex_res = tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
                let (bin, base_args, work_root, mode) = resolve_u4_command()?;
                let mut cmd = configure_u4_cmd(&bin, &base_args, &work_root, mode == "bundled-offline");
                cmd.args([
                    "extract-zip",
                    zip_path_clone.to_string_lossy().as_ref(),
                    llama_dir_clone.to_string_lossy().as_ref(),
                ]);
                let out = cmd.output().map_err(|e| format!("Failed extracting llama runtime: {e}"))?;
                if !out.status.success() {
                    return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
                }
                Ok(())
            })
            .await
            .unwrap_or_else(|e| Err(format!("Extract join error: {e}")));
            let _ = std::fs::remove_file(&dl_dest);
            if let Err(e) = ex_res {
                let mut st = inspect_vision_pack_local();
                st.ok = false;
                st.error = Some(e);
                return st;
            }
        } else if let Err(e) = std::fs::rename(&dl_dest, &target_path) {
            let _ = std::fs::remove_file(&dl_dest);
            let mut st = inspect_vision_pack_local();
            st.ok = false;
            st.error = Some(format!("Failed finalizing {}: {e}", spec.name));
            return st;
        }

        completed_before += spec.approx_bytes;
    }

    let _ = app.emit(
        "vision-pack-progress",
        VisionPackProgress {
            file_index: VISION_PACK_MANIFEST.len(),
            total_files: VISION_PACK_MANIFEST.len(),
            file_name: "Heavy Vision AI Pack Ready".into(),
            downloaded_bytes: overall_total,
            total_bytes: overall_total,
            overall_downloaded: overall_total,
            overall_total,
            percent: 100.0,
            stage: "done".into(),
        },
    );
    inspect_vision_pack_local()
}

fn ensure_embedded_u4_extracted() -> Result<std::path::PathBuf, String> {
    let base = u4_session_root().join(format!("engine_{}", env!("CARGO_PKG_VERSION")));
    let pkg_dir = base.join("universal_extractor");
    std::fs::create_dir_all(&pkg_dir).map_err(|e| format!("Cannot create embedded engine dir: {e}"))?;
    for (name, content) in EMBEDDED_U4_FILES {
        let dst = pkg_dir.join(name);
        let need_write = match std::fs::metadata(&dst) {
            Ok(m) => m.len() != content.len() as u64,
            Err(_) => true,
        };
        if need_write {
            std::fs::write(&dst, content.as_bytes())
                .map_err(|e| format!("Cannot write embedded {name}: {e}"))?;
        }
    }
    Ok(base)
}

fn find_u4_script_root() -> Result<std::path::PathBuf, String> {
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.to_path_buf());
            if let Some(p1) = dir.parent() {
                candidates.push(p1.to_path_buf());
                if let Some(p2) = p1.parent() {
                    candidates.push(p2.to_path_buf());
                }
            }
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.clone());
        if let Some(p) = cwd.parent() {
            candidates.push(p.to_path_buf());
        }
    }
    if let Some(manifest_parent) = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).parent() {
        candidates.push(manifest_parent.to_path_buf());
    }
    for root in candidates {
        if root.join("universal_extractor").join("cli.py").is_file() {
            return Ok(root);
        }
    }
    // Single-file Portable EXE fallback: auto-unpack embedded engine in <3 ms!
    ensure_embedded_u4_extracted()
}

fn python_candidates(root: &std::path::Path) -> Vec<(String, Vec<String>)> {
    let mut out: Vec<(String, Vec<String>)> = Vec::new();
    let embed_py = root.join("python_embed").join("python.exe");
    if embed_py.is_file() {
        out.push((embed_py.to_string_lossy().to_string(), vec![]));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let side_py = dir.join("python_embed").join("python.exe");
            if side_py.is_file() {
                out.push((side_py.to_string_lossy().to_string(), vec![]));
            }
        }
    }
    out.push(("python".to_string(), vec![]));
    #[cfg(target_os = "windows")]
    {
        out.push(("py".to_string(), vec!["-3".to_string()]));
        if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
            let py_dir = std::path::Path::new(&local_app).join("Programs").join("Python");
            if let Ok(entries) = std::fs::read_dir(py_dir) {
                let mut found: Vec<std::path::PathBuf> = entries
                    .flatten()
                    .map(|e| e.path().join("python.exe"))
                    .filter(|p| p.is_file())
                    .collect();
                found.sort();
                found.reverse(); // Prefer newest Python 3.x first
                for p in found {
                    out.push((p.to_string_lossy().to_string(), vec![]));
                }
            }
        }
        for root_dir in ["C:\\Python313", "C:\\Python312", "C:\\Python311", "C:\\Python310"] {
            let p = std::path::Path::new(root_dir).join("python.exe");
            if p.is_file() {
                out.push((p.to_string_lossy().to_string(), vec![]));
            }
        }
    }
    out
}

fn find_bundled_u4_binary() -> Option<(std::path::PathBuf, std::path::PathBuf)> {
    let mut dirs: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            dirs.push(dir.to_path_buf());
            if let Some(p1) = dir.parent() {
                dirs.push(p1.to_path_buf());
                if let Some(p2) = p1.parent() {
                    dirs.push(p2.to_path_buf());
                }
            }
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        dirs.push(cwd);
    }
    let manifest_dir = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    dirs.push(manifest_dir);

    for d in dirs {
        for rel in [
            "sidecar/universal_extractor/universal_extractor.exe",
            "resources/sidecar/universal_extractor/universal_extractor.exe",
            "universal_extractor/universal_extractor.exe",
            "universal_extractor.exe",
            "src-tauri/sidecar/universal_extractor/universal_extractor.exe",
        ] {
            let cand = d.join(rel);
            if cand.is_file() {
                let work = cand.parent().unwrap_or(&d).to_path_buf();
                return Some((cand, work));
            }
        }
    }
    None
}

fn resolve_u4_command() -> Result<(String, Vec<String>, Option<std::path::PathBuf>, &'static str), String> {
    // 1. Prefer bundled self-contained offline sidecar (own Python 3.12 + PyMuPDF + SciPy + ezdxf + RapidOCR ONNX)
    if let Some((bundled, work_dir)) = find_bundled_u4_binary() {
        return Ok((
            bundled.to_string_lossy().to_string(),
            vec![],
            Some(work_dir),
            "bundled-offline",
        ));
    }

    // 2. Dev / source fallback: use embedded Python modules with local Python
    let root = find_u4_script_root()?;
    let cands = python_candidates(&root);
    let mut last_err = String::from("Python 3.10+ with pymupdf/scipy/ezdxf not found");

    // Probe candidate Pythons to pick the one that has pymupdf + scipy + ezdxf installed!
    let mut fallback_working: Option<(String, Vec<String>)> = None;
    for (py_bin, mut pre_args) in cands {
        let mut args = pre_args.clone();
        args.push("-m".into());
        args.push("universal_extractor.cli".into());
        let mut cmd = configure_u4_cmd(&py_bin, &args, &Some(root.clone()), false);
        cmd.arg("status");
        if let Ok(out) = cmd.output() {
            if out.status.success() {
                let s = String::from_utf8_lossy(&out.stdout);
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(s.trim()) {
                    if v.get("ok").and_then(|b| b.as_bool()).unwrap_or(false) {
                        return Ok((py_bin, args, Some(root), "python-embedded"));
                    }
                    if fallback_working.is_none() {
                        fallback_working = Some((py_bin, args));
                    }
                    last_err = "Python found, but install required packages: pip install pymupdf numpy scipy ezdxf Pillow".into();
                }
            }
        }
        pre_args.clear();
    }
    if let Some((py_bin, args)) = fallback_working {
        return Ok((py_bin, args, Some(root), "python-missing-deps"));
    }
    Err(last_err)
}

fn configure_u4_cmd(
    bin: &str,
    base_args: &[String],
    work_root: &Option<std::path::PathBuf>,
    is_bundled_binary: bool,
) -> std::process::Command {
    let mut cmd = std::process::Command::new(bin);
    cmd.args(base_args);
    if is_bundled_binary {
        // Isolate frozen self-contained Python runtime from any external system Python env vars
        cmd.env_remove("PYTHONPATH");
        cmd.env_remove("PYTHONHOME");
        if let Some(root) = work_root {
            cmd.current_dir(root);
        }
    } else if let Some(root) = work_root {
        cmd.current_dir(root);
        cmd.env("PYTHONPATH", root);
    }
    cmd.env("PYTHONUTF8", "1");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd
}

fn extract_last_json_line(raw: &str) -> String {
    raw.lines()
        .rev()
        .map(|l| l.trim())
        .find(|l| l.starts_with('{') && l.ends_with('}'))
        .unwrap_or_else(|| raw.trim())
        .to_string()
}

#[tauri::command]
async fn check_universal_extractor() -> UniversalStatusResponse {
    tauri::async_runtime::spawn_blocking(|| {
        let (bin, base_args, root, mode) = match resolve_u4_command() {
            Ok(v) => v,
            Err(e) => {
                return UniversalStatusResponse {
                    ok: false,
                    available: false,
                    mode: None,
                    status_json: None,
                    error: Some(e),
                };
            }
        };
        let vp_dir = vision_pack_root();
        let mut cmd = configure_u4_cmd(&bin, &base_args, &root, mode == "bundled-offline");
        cmd.args(["status", "--vision-pack-dir", vp_dir.to_string_lossy().as_ref()]);
        match cmd.output() {
            Ok(out) if out.status.success() => {
                let s = extract_last_json_line(&String::from_utf8_lossy(&out.stdout));
                let parsed_ok = serde_json::from_str::<serde_json::Value>(&s)
                    .ok()
                    .and_then(|v| v.get("ok").and_then(|b| b.as_bool()))
                    .unwrap_or(false);
                UniversalStatusResponse {
                    ok: parsed_ok,
                    available: parsed_ok,
                    mode: Some(mode.to_string()),
                    status_json: Some(s),
                    error: if parsed_ok { None } else { Some("Required Python libraries missing".into()) },
                }
            }
            Ok(out) => UniversalStatusResponse {
                ok: false,
                available: false,
                mode: Some(mode.to_string()),
                status_json: None,
                error: Some(String::from_utf8_lossy(&out.stderr).trim().to_string()),
            },
            Err(e) => UniversalStatusResponse {
                ok: false,
                available: false,
                mode: None,
                status_json: None,
                error: Some(format!("Cannot launch Python sidecar: {e}")),
            },
        }
    })
    .await
    .unwrap_or_else(|e| UniversalStatusResponse {
        ok: false,
        available: false,
        mode: None,
        status_json: None,
        error: Some(format!("Task join error: {e}")),
    })
}

#[tauri::command]
async fn run_universal_extract(
    filename: String,
    bytes_b64: String,
    page_index: Option<u32>,
    domain: Option<String>,
    ocr_mode: Option<String>,
    use_vision_ai: Option<bool>,
    scan_mode: Option<String>,
) -> UniversalExtractResponse {
    let err_out = |msg: String| UniversalExtractResponse {
        ok: false,
        waterlite_json: None,
        summary_json: None,
        qa_html_path: None,
        epanet_path: None,
        swmm_path: None,
        clean_dxf_path: None,
        geojson_path: None,
        source_pdf_path: None,
        pip_image_data_url: None,
        error: Some(msg),
    };

    tauri::async_runtime::spawn_blocking(move || {
        let (bin, base_args, root, mode) = match resolve_u4_command() {
            Ok(v) => v,
            Err(e) => return err_out(e),
        };
        let raw_bytes = match decode_base64_bytes(&bytes_b64) {
            Ok(b) if !b.is_empty() => b,
            Ok(_) => return err_out("Empty input file".into()),
            Err(e) => return err_out(e),
        };

        let safe_name = sanitize_filename(&filename, "drawing.pdf");
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let sess_dir = u4_session_root().join(format!("s_{ts}"));
        if let Err(e) = std::fs::create_dir_all(&sess_dir) {
            return err_out(format!("Failed creating temp session dir: {e}"));
        }

        let in_path = sess_dir.join(&safe_name);
        if let Err(e) = std::fs::write(&in_path, &raw_bytes) {
            return err_out(format!("Failed writing temp input file: {e}"));
        }

        let wl_json_path = sess_dir.join("waterlite_extracted.json");
        let qa_html_path = sess_dir.join("visual_qa_overlay.html");
        let epanet_path = sess_dir.join("network_epanet.inp");
        let swmm_path = sess_dir.join("network_swmm.inp");
        let clean_dxf_path = sess_dir.join("network_clean.dxf");
        let geojson_path = sess_dir.join("network.geojson");
        let pip_img_path = sess_dir.join("pip_full.jpg");
        let is_pdf = safe_name.to_ascii_lowercase().ends_with(".pdf");

        let dom = domain.unwrap_or_else(|| "auto".into());
        let ocr = ocr_mode.unwrap_or_else(|| "auto".into());
        let smode = scan_mode.unwrap_or_else(|| "auto".into());
        let use_vlm = use_vision_ai.unwrap_or(false);
        let vp_dir = vision_pack_root();
        let p_idx = page_index.unwrap_or(0).to_string();

        let mut cmd = configure_u4_cmd(&bin, &base_args, &root, mode == "bundled-offline");
        cmd.args([
            "extract",
            in_path.to_string_lossy().as_ref(),
            "--page",
            &p_idx,
            "--domain",
            &dom,
            "--ocr",
            &ocr,
            "--scan-mode",
            &smode,
            "--vision-pack-dir",
            vp_dir.to_string_lossy().as_ref(),
            "--waterlite-json",
            wl_json_path.to_string_lossy().as_ref(),
            "--qa-html",
            qa_html_path.to_string_lossy().as_ref(),
            "--epanet",
            epanet_path.to_string_lossy().as_ref(),
            "--swmm",
            swmm_path.to_string_lossy().as_ref(),
            "--clean-dxf",
            clean_dxf_path.to_string_lossy().as_ref(),
            "--geojson",
            geojson_path.to_string_lossy().as_ref(),
        ]);
        if use_vlm {
            cmd.arg("--use-vision-ai");
        }
        if is_pdf {
            cmd.args(["--pip-image", pip_img_path.to_string_lossy().as_ref()]);
        }

        let out = match cmd.output() {
            Ok(o) => o,
            Err(e) => {
                let _ = std::fs::remove_file(&in_path);
                return err_out(format!("Failed running universal_extractor: {e}"));
            }
        };
        if !is_pdf {
            let _ = std::fs::remove_file(&in_path);
        }

        if !out.status.success() {
            let _ = std::fs::remove_file(&in_path);
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
            return err_out(if !stderr.is_empty() { stderr } else { stdout });
        }

        let summary_json = extract_last_json_line(&String::from_utf8_lossy(&out.stdout));
        let wl_json = match std::fs::read_to_string(&wl_json_path) {
            Ok(s) => s,
            Err(e) => return err_out(format!("Missing extracted JSON output: {e}")),
        };
        let pip_image_data_url = if pip_img_path.is_file() {
            std::fs::read(&pip_img_path)
                .ok()
                .filter(|b| !b.is_empty())
                .map(|b| format!("data:image/jpeg;base64,{}", encode_base64_bytes(&b)))
        } else {
            None
        };
        let kept_pdf = if is_pdf && in_path.is_file() {
            Some(in_path.to_string_lossy().to_string())
        } else {
            None
        };
        prune_old_u4_sessions(3);

        UniversalExtractResponse {
            ok: true,
            waterlite_json: Some(wl_json),
            summary_json: Some(summary_json),
            qa_html_path: if qa_html_path.is_file() { Some(qa_html_path.to_string_lossy().to_string()) } else { None },
            epanet_path: if epanet_path.is_file() { Some(epanet_path.to_string_lossy().to_string()) } else { None },
            swmm_path: if swmm_path.is_file() { Some(swmm_path.to_string_lossy().to_string()) } else { None },
            clean_dxf_path: if clean_dxf_path.is_file() { Some(clean_dxf_path.to_string_lossy().to_string()) } else { None },
            geojson_path: if geojson_path.is_file() { Some(geojson_path.to_string_lossy().to_string()) } else { None },
            source_pdf_path: kept_pdf,
            pip_image_data_url,
            error: None,
        }
    })
    .await
    .unwrap_or_else(|e| err_out(format!("Extraction worker failed: {e}")))
}

#[tauri::command]
async fn render_u4_pdf_tile(
    pdf_path: String,
    page_index: u32,
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
    width: u32,
    height: u32,
) -> PdfTileResponse {
    let err_tile = |msg: String| PdfTileResponse {
        ok: false,
        data_url: None,
        clip: None,
        width: None,
        height: None,
        error: Some(msg),
    };
    tauri::async_runtime::spawn_blocking(move || {
        let root_dir = match u4_session_root().canonicalize() {
            Ok(p) => p,
            Err(_) => return err_tile("No extraction session dir".into()),
        };
        let target = match std::path::PathBuf::from(&pdf_path).canonicalize() {
            Ok(p) => p,
            Err(_) => return err_tile("Source PDF not found".into()),
        };
        let is_pdf = target
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("pdf"))
            .unwrap_or(false);
        if !target.starts_with(&root_dir) || !is_pdf || !target.is_file() {
            return err_tile("Disallowed PDF tile path".into());
        }
        let (bin, base_args, work_root, mode) = match resolve_u4_command() {
            Ok(v) => v,
            Err(e) => return err_tile(e),
        };
        let clip_arg = format!("{x0:.3},{y0:.3},{x1:.3},{y1:.3}");
        let p_str = page_index.to_string();
        let w_str = width.clamp(64, 1800).to_string();
        let h_str = height.clamp(64, 1400).to_string();
        let mut cmd = configure_u4_cmd(&bin, &base_args, &work_root, mode == "bundled-offline");
        cmd.args([
            "render-tile",
            target.to_string_lossy().as_ref(),
            "--page",
            &p_str,
            "--clip",
            &clip_arg,
            "--width",
            &w_str,
            "--height",
            &h_str,
        ]);
        match cmd.output() {
            Ok(out) if out.status.success() => {
                let s = extract_last_json_line(&String::from_utf8_lossy(&out.stdout));
                match serde_json::from_str::<serde_json::Value>(&s) {
                    Ok(v) if v.get("ok").and_then(|b| b.as_bool()).unwrap_or(false) => {
                        let data_url = v.get("dataUrl").and_then(|x| x.as_str()).map(|x| x.to_string());
                        let clip = v.get("clip").and_then(|a| a.as_array()).and_then(|arr| {
                            if arr.len() == 4 {
                                Some([
                                    arr[0].as_f64()?,
                                    arr[1].as_f64()?,
                                    arr[2].as_f64()?,
                                    arr[3].as_f64()?,
                                ])
                            } else {
                                None
                            }
                        });
                        let tw = v.get("width").and_then(|x| x.as_u64()).map(|x| x as u32);
                        let th = v.get("height").and_then(|x| x.as_u64()).map(|x| x as u32);
                        PdfTileResponse { ok: data_url.is_some(), data_url, clip, width: tw, height: th, error: None }
                    }
                    Ok(v) => err_tile(v.get("error").and_then(|e| e.as_str()).unwrap_or("Tile render failed").into()),
                    Err(e) => err_tile(format!("Invalid tile JSON: {e}")),
                }
            }
            Ok(out) => err_tile(String::from_utf8_lossy(&out.stderr).trim().to_string()),
            Err(e) => err_tile(format!("Tile render spawn failed: {e}")),
        }
    })
    .await
    .unwrap_or_else(|e| err_tile(format!("Tile worker failed: {e}")))
}

#[derive(Serialize)]
struct QwenRecoverResponse {
    ok: bool,
    waterlite_json: Option<String>,
    summary_json: Option<String>,
    error: Option<String>,
}

#[tauri::command]
fn cancel_qwen_recover() -> SaveFileResponse {
    if let Ok(guard) = RECOVER_CANCEL_FLAG.lock() {
        if let Some(ref p) = *guard {
            let _ = std::fs::write(p, b"cancel");
        }
    }
    SaveFileResponse {
        ok: true,
        path: None,
        error: None,
    }
}

#[tauri::command]
async fn run_qwen_recover_missing(
    app: tauri::AppHandle,
    pdf_path: String,
    waterlite_json: String,
    page_index: u32,
    max_items: Option<u32>,
) -> QwenRecoverResponse {
    let err_rec = |msg: String| QwenRecoverResponse {
        ok: false,
        waterlite_json: None,
        summary_json: None,
        error: Some(msg),
    };
    tauri::async_runtime::spawn_blocking(move || {
        let root_dir = match u4_session_root().canonicalize() {
            Ok(p) => p,
            Err(_) => return err_rec("No extraction session dir".into()),
        };
        let target = match std::path::PathBuf::from(&pdf_path).canonicalize() {
            Ok(p) => p,
            Err(_) => return err_rec("Source PDF not found".into()),
        };
        let is_pdf = target
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("pdf"))
            .unwrap_or(false);
        if !target.starts_with(&root_dir) || !is_pdf || !target.is_file() {
            return err_rec("Disallowed PDF path for Qwen recovery".into());
        }
        let sess_dir = match target.parent() {
            Some(d) => d.to_path_buf(),
            None => return err_rec("Invalid session directory".into()),
        };
        let in_json = sess_dir.join("recover_in.json");
        let out_json = sess_dir.join("recover_out.json");
        let cancel_flag = sess_dir.join("cancel_recover.flag");
        let _ = std::fs::remove_file(&cancel_flag);
        let _ = std::fs::remove_file(&out_json);
        if let Err(e) = std::fs::write(&in_json, waterlite_json.as_bytes()) {
            return err_rec(format!("Failed writing recovery input JSON: {e}"));
        }

        if let Ok(mut g) = RECOVER_CANCEL_FLAG.lock() {
            *g = Some(cancel_flag.clone());
        }
        struct FlagGuard(std::path::PathBuf);
        impl Drop for FlagGuard {
            fn drop(&mut self) {
                if let Ok(mut g) = RECOVER_CANCEL_FLAG.lock() {
                    *g = None;
                }
                let _ = std::fs::remove_file(&self.0);
            }
        }
        let _guard = FlagGuard(cancel_flag.clone());

        let (bin, base_args, work_root, mode) = match resolve_u4_command() {
            Ok(v) => v,
            Err(e) => return err_rec(e),
        };
        let vp_dir = vision_pack_root();
        let p_str = page_index.to_string();
        let max_str = max_items.unwrap_or(60).clamp(1, 120).to_string();
        let mut cmd = configure_u4_cmd(&bin, &base_args, &work_root, mode == "bundled-offline");
        cmd.args([
            "recover-missing",
            target.to_string_lossy().as_ref(),
            "--waterlite-json",
            in_json.to_string_lossy().as_ref(),
            "--out-json",
            out_json.to_string_lossy().as_ref(),
            "--page",
            &p_str,
            "--vision-pack-dir",
            vp_dir.to_string_lossy().as_ref(),
            "--max-items",
            &max_str,
            "--cancel-flag",
            cancel_flag.to_string_lossy().as_ref(),
        ]);
        cmd.stdout(std::process::Stdio::piped());
        cmd.stderr(std::process::Stdio::piped());

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => return err_rec(format!("Failed spawning Qwen recovery worker: {e}")),
        };

        let mut last_summary = String::new();
        if let Some(stdout) = child.stdout.take() {
            let reader = BufReader::new(stdout);
            for line in reader.lines().flatten() {
                let trimmed = line.trim();
                if !trimmed.starts_with('{') || !trimmed.ends_with('}') {
                    continue;
                }
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
                    if val.get("progress").and_then(|b| b.as_bool()).unwrap_or(false) {
                        let _ = app.emit("qwen-recover-progress", val);
                    } else {
                        last_summary = trimmed.to_string();
                    }
                }
            }
        }

        let status = match child.wait_with_output() {
            Ok(o) => o,
            Err(e) => return err_rec(format!("Qwen recovery process wait failed: {e}")),
        };
        if !status.status.success() {
            let stderr = String::from_utf8_lossy(&status.stderr).trim().to_string();
            return err_rec(if !stderr.is_empty() { stderr } else if !last_summary.is_empty() { last_summary } else { "Qwen recovery failed".into() });
        }

        let updated_json = match std::fs::read_to_string(&out_json) {
            Ok(s) => s,
            Err(e) => return err_rec(format!("Missing updated recovery JSON: {e}")),
        };
        QwenRecoverResponse {
            ok: true,
            waterlite_json: Some(updated_json),
            summary_json: if last_summary.is_empty() { None } else { Some(last_summary) },
            error: None,
        }
    })
    .await
    .unwrap_or_else(|e| err_rec(format!("Qwen recovery worker failed: {e}")))
}

#[tauri::command]
fn open_local_qa_report(path: String) -> SaveFileResponse {
    let root = match u4_session_root().canonicalize() {
        Ok(p) => p,
        Err(_) => return SaveFileResponse { ok: false, path: None, error: Some("No QA session directory".into()) },
    };
    let target = match std::path::PathBuf::from(&path).canonicalize() {
        Ok(p) => p,
        Err(_) => return SaveFileResponse { ok: false, path: None, error: Some("QA report file not found".into()) },
    };
    let is_html = target
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("html"))
        .unwrap_or(false);
    if !target.starts_with(&root) || !is_html {
        return SaveFileResponse { ok: false, path: None, error: Some("Disallowed QA report path".into()) };
    }
    let target_str = target.to_string_lossy().to_string();
    #[cfg(target_os = "windows")]
    let res = std::process::Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", &target_str])
        .spawn();
    #[cfg(target_os = "macos")]
    let res = std::process::Command::new("open").arg(&target_str).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let res = std::process::Command::new("xdg-open").arg(&target_str).spawn();
    match res {
        Ok(_) => SaveFileResponse { ok: true, path: Some(target_str), error: None },
        Err(e) => SaveFileResponse { ok: false, path: None, error: Some(format!("Failed opening QA report: {e}")) },
    }
}

#[tauri::command]
fn save_session_artifact(app: tauri::AppHandle, src_path: String, filename: String) -> SaveFileResponse {
    let root = match u4_session_root().canonicalize() {
        Ok(p) => p,
        Err(_) => return SaveFileResponse { ok: false, path: None, error: Some("No extraction session found".into()) },
    };
    let src = match std::path::PathBuf::from(&src_path).canonicalize() {
        Ok(p) => p,
        Err(_) => return SaveFileResponse { ok: false, path: None, error: Some("Artifact file not found".into()) },
    };
    if !src.starts_with(&root) || !src.is_file() {
        return SaveFileResponse { ok: false, path: None, error: Some("Disallowed artifact path".into()) };
    }
    match std::fs::read(&src) {
        Ok(bytes) => save_export_file(app, filename, bytes),
        Err(e) => SaveFileResponse { ok: false, path: None, error: Some(format!("Cannot read artifact: {e}")) },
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
            cancel_update_download,
            open_external_url,
            check_universal_extractor,
            run_universal_extract,
            render_u4_pdf_tile,
            run_qwen_recover_missing,
            cancel_qwen_recover,
            open_local_qa_report,
            save_session_artifact,
            check_vision_pack_status,
            download_vision_pack,
            cancel_vision_pack_download,
            remove_vision_pack
        ])
        .run(tauri::generate_context!())
        .expect("error while running WaterLite Tauri application");
}
