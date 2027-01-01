mod apps;
mod projects;

pub use apps::App;

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};
use url::Url;

static ALLOW_CLOSE: AtomicBool = AtomicBool::new(false);
static VISION_DL_ACTIVE: AtomicBool = AtomicBool::new(false);
static VISION_DL_CANCEL: AtomicBool = AtomicBool::new(false);
static UPDATE_DL_ACTIVE: AtomicBool = AtomicBool::new(false);
static UPDATE_DL_CANCEL: AtomicBool = AtomicBool::new(false);
static RECOVER_ACTIVE: AtomicBool = AtomicBool::new(false);
static SESSION_SEQ: AtomicU64 = AtomicU64::new(1);
/// Bumped by every "Cancel" click; an extraction started under an older value stops.
static EXTRACT_CANCEL_EPOCH: AtomicU64 = AtomicU64::new(0);
/// Extraction sessions created by this process (they hold copies of the user's drawings).
static OWN_SESSIONS: Mutex<Vec<std::path::PathBuf>> = Mutex::new(Vec::new());
/// Time of the first close request the web page has not acknowledged yet.
static CLOSE_ASKED_AT: Mutex<Option<Instant>> = Mutex::new(None);
const CLOSE_ACK_LIMIT: Duration = Duration::from_secs(8);
const WORKBOOK_TIMEOUT: Duration = Duration::from_secs(5 * 60);
const EXTRACT_TIMEOUT: Duration = Duration::from_secs(30 * 60);
const EXTRACT_VISION_TIMEOUT: Duration = Duration::from_secs(120 * 60);
const TILE_TIMEOUT: Duration = Duration::from_secs(60);
static RECOVER_CANCEL_FLAG: Mutex<Option<std::path::PathBuf>> = Mutex::new(None);
static VERIFIED_RELEASE_ASSETS: OnceLock<Mutex<HashMap<String, VerifiedReleaseAsset>>> = OnceLock::new();

#[derive(Clone)]
struct VerifiedReleaseAsset {
    expected_sha256: Option<String>,
    is_zip: bool,
}

/// Shared by all addresses of a server, so that one that never answers holds the update up for a few seconds only.
const UPDATE_CONNECT_TIMEOUT: Duration = Duration::from_secs(12);
const MAX_TILE_BYTES: usize = 2 * 1024 * 1024; // 2 MB hard safety cap per tile
const MAX_EXPORT_BYTES: usize = 256 * 1024 * 1024; // 256 MB hard safety cap per exported file
const MAX_INPUT_EXTRACT_BYTES: usize = 200 * 1024 * 1024; // 200 MB hard cap for PDF/DXF sidecar input
const UPDATE_REPO_OWNER: &str = "Aurobindoji";
const UPDATE_REPO_NAME: &str = "WaterLite";
const UPDATE_API_URL: &str = "https://api.github.com/repos/Aurobindoji/WaterLite/releases/latest";
const MAX_UPDATE_BYTES: usize = 512 * 1024 * 1024; // 512 MB hard safety cap for full self-contained offline installer
const MIN_UPDATE_BYTES: usize = 262_144; // 256 KB minimum plausible Windows PE executable / archive size
const ALLOWED_UPDATE_REDIRECT_HOSTS: &[&str] = &[
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "github-releases.githubusercontent.com",
];
const ALLOWED_EXPORT_EXTS: &[&str] = &[
    "dxf", "pdf", "xlsx", "csv", "inp", "kml", "kmz", "geojson", "json", "html", "svg", "png",
    "jpg", "jpeg", "txt",
];
const RESERVED_WINDOWS_NAMES: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

fn hex_lower(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn strip_windows_verbatim_prefix(path: &std::path::Path) -> String {
    let s = path.to_string_lossy().to_string();
    #[cfg(target_os = "windows")]
    {
        if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
            return format!(r"\\{rest}");
        }
        if let Some(rest) = s.strip_prefix(r"\\?\") {
            return rest.to_string();
        }
    }
    s
}

fn is_in_u4_session_subdir(root: &std::path::Path, target: &std::path::Path) -> bool {
    if !target.starts_with(root) {
        return false;
    }
    let rel = match target.strip_prefix(root) {
        Ok(r) => r,
        Err(_) => return false,
    };
    let mut comps = rel.components();
    let first = match comps.next() {
        Some(std::path::Component::Normal(os)) => os.to_string_lossy(),
        _ => return false,
    };
    first.starts_with("s_") && comps.next().is_some()
}

fn verified_assets_map() -> &'static Mutex<HashMap<String, VerifiedReleaseAsset>> {
    VERIFIED_RELEASE_ASSETS.get_or_init(|| Mutex::new(HashMap::new()))
}

#[cfg(target_os = "windows")]
mod win_job {
    use std::ffi::c_void;
    use std::os::windows::io::AsRawHandle;
    use std::sync::OnceLock;

    const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS: u32 = 9;
    const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: u32 = 0x0000_2000;

    #[repr(C)]
    #[derive(Default)]
    struct JobObjectBasicLimitInformation {
        per_process_user_time_limit: i64,
        per_job_user_time_limit: i64,
        limit_flags: u32,
        minimum_working_set_size: usize,
        maximum_working_set_size: usize,
        active_process_limit: u32,
        affinity: usize,
        priority_class: u32,
        scheduling_class: u32,
    }

    #[repr(C)]
    #[derive(Default)]
    struct IoCounters {
        read_operation_count: u64,
        write_operation_count: u64,
        other_operation_count: u64,
        read_transfer_count: u64,
        write_transfer_count: u64,
        other_transfer_count: u64,
    }

    #[repr(C)]
    #[derive(Default)]
    struct JobObjectExtendedLimitInformation {
        basic_limit_information: JobObjectBasicLimitInformation,
        io_info: IoCounters,
        process_memory_limit: usize,
        job_memory_limit: usize,
        peak_process_memory_used: usize,
        peak_job_memory_used: usize,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateJobObjectW(lp_job_attributes: *mut c_void, lp_name: *const u16) -> *mut c_void;
        fn SetInformationJobObject(
            h_job: *mut c_void,
            job_object_information_class: u32,
            lp_job_object_information: *const c_void,
            cb_job_object_information_length: u32,
        ) -> i32;
        fn AssignProcessToJobObject(h_job: *mut c_void, h_process: *mut c_void) -> i32;
        fn CloseHandle(h_object: *mut c_void) -> i32;
    }

    struct JobHandle(*mut c_void);
    unsafe impl Send for JobHandle {}
    unsafe impl Sync for JobHandle {}

    static KILL_JOB: OnceLock<Option<JobHandle>> = OnceLock::new();

    pub(crate) fn ensure_job_ready() -> bool {
        KILL_JOB
            .get_or_init(|| unsafe {
                let job = CreateJobObjectW(std::ptr::null_mut(), std::ptr::null());
                if job.is_null() {
                    return None;
                }
                let mut info = JobObjectExtendedLimitInformation::default();
                info.basic_limit_information.limit_flags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let ok = SetInformationJobObject(
                    job,
                    JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS,
                    (&info as *const JobObjectExtendedLimitInformation).cast::<c_void>(),
                    std::mem::size_of::<JobObjectExtendedLimitInformation>() as u32,
                );
                if ok == 0 {
                    let _ = CloseHandle(job);
                    return None;
                }
                Some(JobHandle(job))
            })
            .is_some()
    }

    pub(crate) fn assign_child(child: &std::process::Child) {
        if ensure_job_ready() {
            if let Some(Some(job)) = KILL_JOB.get() {
                unsafe {
                    let _ = AssignProcessToJobObject(job.0, child.as_raw_handle().cast::<c_void>());
                }
            }
        }
    }
}

fn assign_child_to_kill_job(child: &std::process::Child) {
    #[cfg(target_os = "windows")]
    win_job::assign_child(child);
    #[cfg(not(target_os = "windows"))]
    let _ = child;
}

fn run_cmd_managed(cmd: &mut std::process::Command) -> std::io::Result<std::process::Output> {
    cmd.stdout(std::process::Stdio::piped());
    cmd.stderr(std::process::Stdio::piped());
    let child = cmd.spawn()?;
    assign_child_to_kill_job(&child);
    child.wait_with_output()
}

/// Full path of a program that belongs to Windows. By its bare name a file of that name lying beside the app would start instead.
#[cfg(target_os = "windows")]
fn system32(program: &str) -> std::path::PathBuf {
    let sys = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
    std::path::Path::new(&sys).join("System32").join(program)
}

/// Kill a child together with the processes it started (PyInstaller runs the engine in a second process).
fn kill_process_tree(child: &mut std::process::Child) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new(system32("taskkill.exe"))
            .args(["/PID", &child.id().to_string(), "/T", "/F"])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
            .status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// Like `run_cmd_managed`, but stops after `timeout` or once the user cancels (epoch no longer `epoch`).
fn run_cmd_limited(
    cmd: &mut std::process::Command,
    timeout: Duration,
    epoch: Option<u64>,
) -> std::io::Result<std::process::Output> {
    type Said = std::sync::Arc<std::sync::Mutex<Vec<u8>>>;
    fn drain<R: std::io::Read + Send + 'static>(pipe: Option<R>) -> (std::thread::JoinHandle<()>, Said) {
        let said = Said::default();
        let into = said.clone();
        let reader = std::thread::spawn(move || {
            let Some(mut p) = pipe else { return };
            let mut part = [0u8; 65536];
            loop {
                match p.read(&mut part) {
                    Ok(0) => break,
                    Ok(n) => into.lock().unwrap_or_else(|e| e.into_inner()).extend_from_slice(&part[..n]),
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                    Err(_) => break,
                }
            }
        });
        (reader, said)
    }
    // A program that the child started (the licence client of WaterGEMS) can hold the pipes open for hours after the child has ended
    fn collect((reader, said): (std::thread::JoinHandle<()>, Said), until: Instant) -> Vec<u8> {
        while !reader.is_finished() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(10));
        }
        std::mem::take(&mut *said.lock().unwrap_or_else(|e| e.into_inner()))
    }
    cmd.stdout(std::process::Stdio::piped());
    cmd.stderr(std::process::Stdio::piped());
    let mut child = cmd.spawn()?;
    assign_child_to_kill_job(&child);
    let out_t = drain(child.stdout.take());
    let err_t = drain(child.stderr.take());
    let started = Instant::now();
    loop {
        if let Some(status) = child.try_wait()? {
            let until = Instant::now() + Duration::from_secs(3);
            return Ok(std::process::Output { status, stdout: collect(out_t, until), stderr: collect(err_t, until) });
        }
        if epoch.map_or(false, |e| EXTRACT_CANCEL_EPOCH.load(Ordering::SeqCst) != e) {
            kill_process_tree(&mut child);
            return Err(std::io::Error::new(std::io::ErrorKind::Interrupted, "[CANCELLED] Stopped by user"));
        }
        if started.elapsed() >= timeout {
            kill_process_tree(&mut child);
            return Err(std::io::Error::new(
                std::io::ErrorKind::TimedOut,
                format!("[TIMEOUT] Not finished within {} s", timeout.as_secs()),
            ));
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// True when an earlier close request has gone unanswered for too long (the page is frozen).
fn close_request_is_stuck(asked_at: &mut Option<Instant>, now: Instant) -> bool {
    match *asked_at {
        Some(t) => now.duration_since(t) >= CLOSE_ACK_LIMIT,
        None => {
            *asked_at = Some(now);
            false
        }
    }
}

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

fn tile_redirect_policy() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 5 {
            attempt.error("Too many redirects")
        } else if is_allowed_tile_url(attempt.url().as_str()) {
            attempt.follow()
        } else {
            attempt.error("Disallowed tile redirect host")
        }
    })
}

fn update_redirect_policy() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 8 {
            attempt.error("Too many redirects")
        } else if is_allowed_update_redirect_url(attempt.url().as_str()) {
            attempt.follow()
        } else {
            attempt.error("Disallowed update redirect host")
        }
    })
}

fn vision_redirect_policy() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 10 {
            attempt.error("Too many redirects")
        } else if is_allowed_vision_url(attempt.url().as_str()) {
            attempt.follow()
        } else {
            attempt.error("Disallowed vision model redirect host")
        }
    })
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
        .redirect(tile_redirect_policy())
        .user_agent(format!("WaterLite/{} (Hydraulic Network Studio)", env!("CARGO_PKG_VERSION")))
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
        Ok(mut resp) => {
            if !resp.status().is_success() {
                return TileFetchResponse {
                    ok: false,
                    mime: None,
                    bytes: None,
                    error: Some(format!("HTTP {}", resp.status().as_u16())),
                };
            }
            if !is_allowed_tile_url(resp.url().as_str()) {
                return TileFetchResponse {
                    ok: false,
                    mime: None,
                    bytes: None,
                    error: Some("Redirected to disallowed tile host".into()),
                };
            }
            if resp.content_length().unwrap_or(0) > MAX_TILE_BYTES as u64 {
                return TileFetchResponse {
                    ok: false,
                    mime: None,
                    bytes: None,
                    error: Some("Tile exceeds max size limit".into()),
                };
            }
            let mime = resp
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("image/png")
                .to_string();

            let mut buf: Vec<u8> = Vec::with_capacity(32 * 1024);
            loop {
                match resp.chunk().await {
                    Ok(Some(chunk)) => {
                        if buf.len() + chunk.len() > MAX_TILE_BYTES {
                            return TileFetchResponse {
                                ok: false,
                                mime: None,
                                bytes: None,
                                error: Some("Tile exceeds max size limit".into()),
                            };
                        }
                        buf.extend_from_slice(&chunk);
                    }
                    Ok(None) => break,
                    Err(e) => {
                        return TileFetchResponse {
                            ok: false,
                            mime: None,
                            bytes: None,
                            error: Some(format!("Read error: {e}")),
                        };
                    }
                }
            }
            TileFetchResponse {
                ok: true,
                mime: Some(mime),
                bytes: Some(buf),
                error: None,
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
struct WorkbookResponse {
    ok: bool,
    path: Option<String>,
    info: Option<String>,
    error: Option<String>,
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
    let mut base = clean.trim().trim_matches('.').to_string();
    if base.is_empty() {
        return fallback.to_string();
    }
    // Enforce safe length while preserving extension
    if base.chars().count() > 160 {
        if let Some(dot) = base.rfind('.') {
            let ext = &base[dot..];
            if ext.len() <= 12 {
                let stem: String = base[..dot].chars().take(145).collect();
                base = format!("{stem}{ext}");
            } else {
                base = base.chars().take(160).collect();
            }
        } else {
            base = base.chars().take(160).collect();
        }
    }
    // Guard Windows reserved device names (CON, NUL, PRN, AUX, COM1..9, LPT1..9)
    let stem_upper = base
        .split('.')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_uppercase();
    if RESERVED_WINDOWS_NAMES.iter().any(|r| *r == stem_upper) {
        base = format!("_{base}");
    }
    base
}

fn is_allowed_export_ext(filename: &str) -> bool {
    std::path::Path::new(filename)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| {
            let lower = e.to_ascii_lowercase();
            ALLOWED_EXPORT_EXTS.iter().any(|allowed| *allowed == lower)
        })
        .unwrap_or(false)
}

fn unique_dest_path(dir: &std::path::Path, safe_name: &str) -> std::path::PathBuf {
    let candidate = dir.join(safe_name);
    if !candidate.exists() {
        return candidate;
    }
    let p = std::path::Path::new(safe_name);
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("waterlite-export");
    let ext = p.extension().and_then(|s| s.to_str()).unwrap_or("");
    for idx in 1..=999 {
        let numbered = if ext.is_empty() {
            format!("{stem} ({idx})")
        } else {
            format!("{stem} ({idx}).{ext}")
        };
        let next = dir.join(numbered);
        if !next.exists() {
            return next;
        }
    }
    candidate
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

/// Strictly validates the initial release download URL — MUST belong to Aurobindoji/WaterLite releases!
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
    if host != "github.com" {
        return false;
    }
    let expected_prefix = format!(
        "/{}/{}/releases/download/",
        UPDATE_REPO_OWNER.to_ascii_lowercase(),
        UPDATE_REPO_NAME.to_ascii_lowercase()
    );
    parsed.path().to_ascii_lowercase().starts_with(&expected_prefix)
}

/// Validates redirect hops during a GitHub Release download (repo URL or signed GitHub CDN).
fn is_allowed_update_redirect_url(raw: &str) -> bool {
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
    if !ALLOWED_UPDATE_REDIRECT_HOSTS.iter().any(|allowed| *allowed == host) {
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

/// Fail closed: an update may only be downloaded when the release check supplied its SHA-256.
fn require_update_sha256(meta: Option<&VerifiedReleaseAsset>) -> Result<String, String> {
    let meta = meta.ok_or_else(|| {
        "This file is not part of the latest checked release. Check for updates again.".to_string()
    })?;
    meta.expected_sha256
        .as_deref()
        .filter(|h| h.len() == 64 && h.chars().all(|c| c.is_ascii_hexdigit()))
        .map(|h| h.to_ascii_lowercase())
        .ok_or_else(|| {
            "SHA-256 checksum for this update is unavailable, so it was not downloaded. Check for updates again later."
                .to_string()
        })
}

/// "sha256:<64 hex digits>" of a file in the release data
fn sha256_of_digest(raw: &str) -> Option<String> {
    let h = raw.trim().strip_prefix("sha256:")?;
    (h.len() == 64 && h.chars().all(|c| c.is_ascii_hexdigit())).then(|| h.to_ascii_lowercase())
}

fn parse_sha256_manifest(raw: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let mut parts = trimmed.split_whitespace();
        let hash = match parts.next() {
            Some(h) if h.len() == 64 && h.chars().all(|c| c.is_ascii_hexdigit()) => {
                h.to_ascii_lowercase()
            }
            _ => continue,
        };
        let fname_raw = match parts.next() {
            Some(f) => f.trim_start_matches('*'),
            None => continue,
        };
        let fname = std::path::Path::new(fname_raw)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(fname_raw)
            .to_ascii_lowercase();
        if !fname.is_empty() {
            map.insert(fname, hash);
        }
    }
    map
}

fn updates_root() -> std::path::PathBuf {
    if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
        let trimmed = local_app.trim();
        if !trimmed.is_empty() {
            return std::path::PathBuf::from(trimmed).join("WaterLite").join("updates");
        }
    }
    std::env::temp_dir().join("waterlite_updates")
}

/// Was this folder last changed before `max_age` ago?
fn older_than(entry: &std::fs::DirEntry, max_age: Duration) -> bool {
    entry
        .metadata()
        .and_then(|m| m.modified())
        .ok()
        .and_then(|m| m.elapsed().ok())
        .map_or(false, |age| age > max_age)
}

/// Remove the downloaded installers of versions up to the running one: they have done their work. Anything else left in the
/// folders the updater made, such as a download that broke off, goes after `max_age`. An installer still open stays until the
/// next start, because Windows does not let it be removed.
fn remove_used_installers(root: &std::path::Path, running: &str, max_age: Duration) {
    let Ok(entries) = std::fs::read_dir(root) else { return };
    for e in entries.flatten() {
        let ours = e.file_name().to_string_lossy().starts_with("u_");
        // file_type() does not follow links, so a link placed here is never entered
        if !ours || !e.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            continue;
        }
        let used = std::fs::read_dir(e.path())
            .map(|files| {
                files.flatten().any(|f| {
                    let name = f.file_name().to_string_lossy().to_ascii_lowercase();
                    name.strip_prefix("waterlite-tauri-setup-")
                        .and_then(|n| n.strip_suffix(".exe"))
                        .map_or(false, |version| !is_newer_version(version, running))
                })
            })
            .unwrap_or(false);
        if used || older_than(&e, max_age) {
            let _ = std::fs::remove_dir_all(e.path());
        }
    }
}

fn update_staging_dir() -> std::path::PathBuf {
    let base = updates_root();
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let seq = SESSION_SEQ.fetch_add(1, Ordering::Relaxed);
    base.join(format!("u_{ts}_{seq}"))
}

#[tauri::command]
async fn save_export_file(app: tauri::AppHandle, filename: String, bytes: Vec<u8>) -> SaveFileResponse {
    if bytes.len() > MAX_EXPORT_BYTES {
        return SaveFileResponse {
            ok: false,
            path: None,
            error: Some("Export file exceeds 256 MB safety cap".into()),
        };
    }
    // Sanitize to single safe filename (strip directory traversal, reserved names & invalid Windows chars)
    let safe_name = sanitize_filename(&filename, "waterlite-export.txt");
    if !is_allowed_export_ext(&safe_name) {
        return SaveFileResponse {
            ok: false,
            path: None,
            error: Some("Disallowed export file extension".into()),
        };
    }

    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().desktop_dir())
        .or_else(|_| app.path().home_dir())
        .unwrap_or_else(|_| std::env::temp_dir());

    tauri::async_runtime::spawn_blocking(move || {
        if let Err(e) = std::fs::create_dir_all(&dir) {
            return SaveFileResponse {
                ok: false,
                path: None,
                error: Some(format!("Cannot create export dir: {e}")),
            };
        }
        let out_path = unique_dest_path(&dir, &safe_name);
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
    })
    .await
    .unwrap_or_else(|e| SaveFileResponse {
        ok: false,
        path: None,
        error: Some(format!("Export write worker failed: {e}")),
    })
}

#[tauri::command]
fn show_main_window(window: tauri::WebviewWindow, dark: Option<bool>) {
    // For the moment between the window and its page: the colour of the page to come
    if dark == Some(true) {
        let _ = window.set_background_color(Some(tauri::window::Color(14, 17, 32, 255)));
    }
    show_once(&window);
}

/// The window is made hidden and shown one time, when its page is painted: shown earlier, it flashes an empty or light screen.
fn show_once(window: &tauri::WebviewWindow) {
    static SHOWN: AtomicBool = AtomicBool::new(false);
    if SHOWN.swap(true, Ordering::SeqCst) {
        return;
    }
    let _ = window.maximize();
    let _ = window.show();
    let _ = window.set_focus();
}

/// The switches that make the installer do an update by itself: a progress bar only, files replaced in place, app started again.
const UNATTENDED_UPDATE: [&str; 3] = ["/P", "/UPDATE", "/R"];
/// The page tells the user to close the other program first.
const OTHER_APP_OPEN: &str = "OTHER_APP_OPEN";

/// The page answers a close request, which proves it is not frozen.
#[tauri::command]
fn ack_close_request() {
    *CLOSE_ASKED_AT.lock().unwrap_or_else(|e| e.into_inner()) = None;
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
        .connect_timeout(UPDATE_CONNECT_TIMEOUT)
        .timeout(Duration::from_secs(15))
        .redirect(update_redirect_policy())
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
    let mut sha256_url: Option<String> = None;
    let mut checksums: HashMap<String, String> = HashMap::new();

    if let Some(assets) = json.get("assets").and_then(|v| v.as_array()) {
        for asset in assets {
            let name = asset.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let dl_url = asset
                .get("browser_download_url")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let size = asset.get("size").and_then(|v| v.as_u64());
            let lower = name.to_ascii_lowercase();
            if !is_allowed_update_download_url(dl_url) {
                continue;
            }
            if let Some(h) = asset.get("digest").and_then(|v| v.as_str()).and_then(sha256_of_digest) {
                checksums.insert(lower.clone(), h);
            }
            if lower == "sha256sums.txt" {
                sha256_url = Some(dl_url.to_string());
                continue;
            }
            if lower.ends_with(".exe") && setup_url.is_none() && lower.contains("setup") {
                setup_url = Some(dl_url.to_string());
                setup_name = Some(name.to_string());
                setup_size = size;
            } else if (lower.ends_with(".zip") || lower.ends_with(".exe")) && lower.contains("portable") {
                // Prefer Portable ZIP (current full-offline package) over legacy Portable EXE
                let replace = portable_url.is_none()
                    || (lower.ends_with(".zip")
                        && !portable_name
                            .as_deref()
                            .unwrap_or("")
                            .to_ascii_lowercase()
                            .ends_with(".zip"));
                if replace {
                    portable_url = Some(dl_url.to_string());
                    portable_name = Some(name.to_string());
                    portable_size = size;
                }
            }
        }
    }

    // The release data names the checksum of each file. Only where it does not is SHA256SUMS.txt fetched, from a second
    // server that may be slow to reach. Without a hash the download itself is refused later.
    let wanted = [&setup_name, &portable_name];
    let known = wanted.iter().filter_map(|n| n.as_ref()).all(|n| checksums.contains_key(&n.to_ascii_lowercase()));
    if let Some(sum_url) = sha256_url.filter(|_| !known) {
        if let Ok(sum_resp) = client.get(&sum_url).send().await {
            if sum_resp.status().is_success()
                && is_allowed_update_redirect_url(sum_resp.url().as_str())
                && sum_resp.content_length().unwrap_or(0) <= 256 * 1024
            {
                if let Ok(sum_bytes) = sum_resp.bytes().await {
                    if sum_bytes.len() <= 256 * 1024 {
                        for (name, hash) in parse_sha256_manifest(&String::from_utf8_lossy(&sum_bytes)) {
                            checksums.entry(name).or_insert(hash);
                        }
                    }
                }
            }
        }
    }

    // Cache verified assets server-side so download_and_install_update enforces checksum & repo provenance
    {
        let mut guard = verified_assets_map()
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        guard.clear();
        if let (Some(ref u), Some(ref n)) = (&setup_url, &setup_name) {
            guard.insert(
                u.clone(),
                VerifiedReleaseAsset {
                    expected_sha256: checksums.get(&n.to_ascii_lowercase()).cloned(),
                    is_zip: false,
                },
            );
        }
        if let (Some(ref u), Some(ref n)) = (&portable_url, &portable_name) {
            guard.insert(
                u.clone(),
                VerifiedReleaseAsset {
                    expected_sha256: checksums.get(&n.to_ascii_lowercase()).cloned(),
                    is_zip: n.to_ascii_lowercase().ends_with(".zip"),
                },
            );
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
    // The installer replaces both programs and would end the other one without asking about its work
    if launch && apps::other_is_running() {
        return err_resp(OTHER_APP_OPEN.into());
    }
    if UPDATE_DL_ACTIVE
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return err_resp("An update download is already in progress".into());
    }
    UPDATE_DL_CANCEL.store(false, Ordering::SeqCst);
    struct UpdGuard;
    impl Drop for UpdGuard {
        fn drop(&mut self) {
            UPDATE_DL_ACTIVE.store(false, Ordering::SeqCst);
        }
    }
    let _upd_guard = UpdGuard;

    let verified_meta = {
        let guard = verified_assets_map()
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        guard.get(&url).cloned()
    };

    let expected_sha256 = match require_update_sha256(verified_meta.as_ref()) {
        Ok(h) => h,
        Err(e) => return err_resp(e),
    };
    let is_zip = verified_meta.map(|m| m.is_zip).unwrap_or(false);

    let client = match reqwest::Client::builder()
        .connect_timeout(UPDATE_CONNECT_TIMEOUT)
        .read_timeout(Duration::from_secs(60))
        .redirect(update_redirect_policy())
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

    if !is_allowed_update_redirect_url(resp.url().as_str()) {
        return err_resp("Redirected to disallowed update host".into());
    }

    let total_bytes = resp.content_length().unwrap_or(0);
    if total_bytes > MAX_UPDATE_BYTES as u64 {
        return err_resp("Update binary exceeds 512 MB safety cap".into());
    }

    let fallback_name = if is_zip {
        "WaterLite-Portable-Update.zip"
    } else {
        "WaterLite-Update.exe"
    };
    let mut safe_name = sanitize_filename(&filename, fallback_name);
    if is_zip {
        if !safe_name.to_ascii_lowercase().ends_with(".zip") {
            safe_name.push_str(".zip");
        }
    } else if !safe_name.to_ascii_lowercase().ends_with(".exe") {
        safe_name.push_str(".exe");
    }

    // Security: NEVER launch an installer executable directly from the shared Downloads folder
    // (prevents Windows DLL Search Order Hijacking & TOCTOU swap). Stage launched EXEs in private LOCALAPPDATA!
    let will_launch_exe = launch && !is_zip;
    let dir = if will_launch_exe {
        update_staging_dir()
    } else {
        app.path()
            .download_dir()
            .or_else(|_| app.path().temp_dir())
            .unwrap_or_else(|_| std::env::temp_dir())
    };

    if let Err(e) = std::fs::create_dir_all(&dir) {
        return err_resp(format!("Cannot prepare download folder: {e}"));
    }

    let out_path = if will_launch_exe {
        dir.join(&safe_name)
    } else {
        unique_dest_path(&dir, &safe_name)
    };
    let part_path = dir.join(format!("{safe_name}.part"));
    let mut file = match std::fs::File::create(&part_path) {
        Ok(f) => f,
        Err(e) => return err_resp(format!("Failed creating update file: {e}")),
    };

    let started = Instant::now();
    let mut last_emit = Instant::now();
    let mut dl_bytes: u64 = 0;
    let mut header_buf: Vec<u8> = Vec::with_capacity(4);
    let mut hasher = Sha256::new();

    loop {
        if UPDATE_DL_CANCEL.load(Ordering::SeqCst) {
            drop(file);
            let _ = std::fs::remove_file(&part_path);
            return err_resp("Download cancelled by user".into());
        }
        match resp.chunk().await {
            Ok(Some(chunk)) => {
                if header_buf.len() < 4 {
                    let take = (4 - header_buf.len()).min(chunk.len());
                    header_buf.extend_from_slice(&chunk[..take]);
                    if !is_zip && header_buf.len() >= 2 && !header_buf.starts_with(b"MZ") {
                        drop(file);
                        let _ = std::fs::remove_file(&part_path);
                        return err_resp("Downloaded file is not a valid Windows executable".into());
                    }
                    if is_zip && header_buf.len() >= 4 && !header_buf.starts_with(b"PK\x03\x04") {
                        drop(file);
                        let _ = std::fs::remove_file(&part_path);
                        return err_resp("Downloaded file is not a valid Portable ZIP archive".into());
                    }
                }
                dl_bytes += chunk.len() as u64;
                if dl_bytes > MAX_UPDATE_BYTES as u64 {
                    drop(file);
                    let _ = std::fs::remove_file(&part_path);
                    return err_resp("Update binary exceeds 512 MB safety cap".into());
                }
                hasher.update(&chunk);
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

    if total_bytes > 0 && dl_bytes != total_bytes {
        let _ = std::fs::remove_file(&part_path);
        return err_resp(format!(
            "Incomplete update download ({dl_bytes} of {total_bytes} bytes)"
        ));
    }
    let magic_ok = if is_zip {
        header_buf.starts_with(b"PK\x03\x04")
    } else {
        header_buf.starts_with(b"MZ")
    };
    if (dl_bytes as usize) < MIN_UPDATE_BYTES || !magic_ok {
        let _ = std::fs::remove_file(&part_path);
        return err_resp(if is_zip {
            "Downloaded file is not a valid Portable ZIP archive".into()
        } else {
            "Downloaded file is not a valid Windows executable".into()
        });
    }
    if hex_lower(&hasher.finalize()) != expected_sha256 {
        let _ = std::fs::remove_file(&part_path);
        return err_resp("SHA-256 checksum mismatch — download rejected for security".into());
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
    if will_launch_exe {
        // It may have been opened during the download
        if apps::other_is_running() {
            return err_resp(OTHER_APP_OPEN.into());
        }
        let mut installer = std::process::Command::new(&out_path);
        installer.args(UNATTENDED_UPDATE);
        if apps::this() == App::Sewer {
            installer.args(["/ARGS", apps::START_SEWER]);
        }
        match installer.spawn() {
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
    let normalized = match Url::parse(&url) {
        Ok(u) => u.as_str().to_string(),
        Err(_) => {
            return SaveFileResponse {
                ok: false,
                path: None,
                error: Some("Invalid external URL".into()),
            }
        }
    };
    #[cfg(target_os = "windows")]
    let spawn_res = std::process::Command::new(system32("rundll32.exe"))
        .args(["url.dll,FileProtocolHandler", &normalized])
        .spawn();
    #[cfg(target_os = "macos")]
    let spawn_res = std::process::Command::new("open").arg(&normalized).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let spawn_res = std::process::Command::new("xdg-open").arg(&normalized).spawn();

    match spawn_res {
        Ok(_) => SaveFileResponse {
            ok: true,
            path: Some(normalized),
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

/// Remove session folders (copies of drawings) last changed before `max_age` ago, left by a crash or an older version.
fn remove_stale_u4_sessions(root: &std::path::Path, max_age: Duration) {
    let Ok(entries) = std::fs::read_dir(root) else { return };
    for e in entries.flatten() {
        let is_session = e.file_name().to_string_lossy().starts_with("s_");
        // file_type() does not follow links, so a link placed here is never entered
        let is_dir = e.file_type().map(|t| t.is_dir()).unwrap_or(false);
        if is_session && is_dir && older_than(&e, max_age) {
            let _ = std::fs::remove_dir_all(e.path());
        }
    }
}

fn remove_own_sessions() {
    EXTRACT_CANCEL_EPOCH.fetch_add(1, Ordering::SeqCst);
    let mut own = OWN_SESSIONS.lock().unwrap_or_else(|e| e.into_inner());
    for dir in own.drain(..) {
        let _ = std::fs::remove_dir_all(dir);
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
    ("dxf_pipes.py", include_str!("../../universal_extractor/dxf_pipes.py")),
    ("review.py", include_str!("../../universal_extractor/review.py")),
    ("tanks.py", include_str!("../../universal_extractor/tanks.py")),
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

#[derive(Clone, Copy)]
struct VisionAssetSpec {
    name: &'static str,
    rel_path: &'static str,
    url: &'static str,
    min_dl_bytes: u64,
    max_dl_bytes: u64,
    min_installed_bytes: u64,
    approx_bytes: u64,
    expected_sha256: &'static str,
    is_llama_zip: bool,
}

const DEFAULT_VISION_MODEL_ID: &str = "qwen3-4b";

const VISION_BASE_ASSETS: &[VisionAssetSpec] = &[
    VisionAssetSpec {
        name: "PP-OCRv4 Server Detector (108 MB)",
        rel_path: "ch_PP-OCRv4_det_server_infer.onnx",
        url: "https://huggingface.co/SWHL/RapidOCR/resolve/main/PP-OCRv4/ch_PP-OCRv4_det_server_infer.onnx",
        min_dl_bytes: 50_000_000,
        max_dl_bytes: 160_000_000,
        min_installed_bytes: 50_000_000,
        approx_bytes: 113_352_104,
        expected_sha256: "cfa39a3f298f6d3fc71789834d15da36d11a6c59b489fc16ea4733728012f786",
        is_llama_zip: false,
    },
    VisionAssetSpec {
        name: "PP-OCRv4 Server Recognizer (86 MB)",
        rel_path: "ch_PP-OCRv4_rec_server_infer.onnx",
        url: "https://huggingface.co/SWHL/RapidOCR/resolve/main/PP-OCRv4/ch_PP-OCRv4_rec_server_infer.onnx",
        min_dl_bytes: 40_000_000,
        max_dl_bytes: 140_000_000,
        min_installed_bytes: 40_000_000,
        approx_bytes: 90_530_732,
        expected_sha256: "6a2676219be9907c7fc9cf61ebaa843bf2898777def567925b78886fcd90c07a",
        is_llama_zip: false,
    },
    VisionAssetSpec {
        name: "llama.cpp Windows Runtime (26 MB)",
        rel_path: "llama/llama-server.exe",
        url: "https://github.com/ggml-org/llama.cpp/releases/download/b13435/llama-b13435-bin-win-cpu-x64.zip",
        min_dl_bytes: 5_000_000,
        max_dl_bytes: 80_000_000,
        min_installed_bytes: 4_096, // llama.cpp b13435 ships a 10 KB launcher stub + llama-server-impl.dll (10.5 MB)
        approx_bytes: 27_614_131,
        expected_sha256: "370cb8d2d0c1735a5fb83eec6d4a6916f39566b9fbb864baee9f0d409b47189c",
        is_llama_zip: true,
    },
];

struct VisionModelTierSpec {
    id: &'static str,
    label: &'static str,
    mmproj: VisionAssetSpec,
    model: VisionAssetSpec,
}

const VISION_MODEL_TIERS: &[VisionModelTierSpec] = &[
    VisionModelTierSpec {
        id: "qwen3-4b",
        label: "Qwen3-VL-4B-Instruct",
        mmproj: VisionAssetSpec {
            name: "Qwen3-VL-4B Vision Projector F16 (797 MB)",
            rel_path: "mmproj-Qwen3VL-4B-Instruct-F16.gguf",
            url: "https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct-GGUF/resolve/main/mmproj-Qwen3VL-4B-Instruct-F16.gguf",
            min_dl_bytes: 500_000_000,
            max_dl_bytes: 1_100_000_000,
            min_installed_bytes: 500_000_000,
            approx_bytes: 836_180_256,
            expected_sha256: "256f3a43bd4205ffef48d6b92715e1e70b5b0e9aef06522584967513a9985331",
            is_llama_zip: false,
        },
        model: VisionAssetSpec {
            name: "Qwen3-VL-4B-Instruct Q4_K_M (2.33 GB)",
            rel_path: "Qwen3VL-4B-Instruct-Q4_K_M.gguf",
            url: "https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct-GGUF/resolve/main/Qwen3VL-4B-Instruct-Q4_K_M.gguf",
            min_dl_bytes: 1_500_000_000,
            max_dl_bytes: 3_200_000_000,
            min_installed_bytes: 1_500_000_000,
            approx_bytes: 2_497_281_664,
            expected_sha256: "66358cb18bb6b3b1b6675aa412c7a88ef01d228f481184d13668e5201c730a0a",
            is_llama_zip: false,
        },
    },
    VisionModelTierSpec {
        id: "qwen3-8b",
        label: "Qwen3-VL-8B-Instruct",
        mmproj: VisionAssetSpec {
            name: "Qwen3-VL-8B Vision Projector Q8_0 (717 MB)",
            rel_path: "mmproj-Qwen3VL-8B-Instruct-Q8_0.gguf",
            url: "https://huggingface.co/Qwen/Qwen3-VL-8B-Instruct-GGUF/resolve/main/mmproj-Qwen3VL-8B-Instruct-Q8_0.gguf",
            min_dl_bytes: 500_000_000,
            max_dl_bytes: 1_100_000_000,
            min_installed_bytes: 500_000_000,
            approx_bytes: 752_289_728,
            expected_sha256: "c6ba85508d82f42590e6eb77d5340369ab6fecf107a7561d809523d8aa5f3bfd",
            is_llama_zip: false,
        },
        model: VisionAssetSpec {
            name: "Qwen3-VL-8B-Instruct Q4_K_M (4.68 GB)",
            rel_path: "Qwen3VL-8B-Instruct-Q4_K_M.gguf",
            url: "https://huggingface.co/Qwen/Qwen3-VL-8B-Instruct-GGUF/resolve/main/Qwen3VL-8B-Instruct-Q4_K_M.gguf",
            min_dl_bytes: 3_500_000_000,
            max_dl_bytes: 6_200_000_000,
            min_installed_bytes: 3_500_000_000,
            approx_bytes: 5_027_784_800,
            expected_sha256: "67d1659bfe71b89d50b45a4ad1a9e5b997e5bb16ce5da66a6a6167abd569e9e2",
            is_llama_zip: false,
        },
    },
    VisionModelTierSpec {
        id: "qwen25-3b",
        label: "Qwen2.5-VL-3B-Instruct",
        mmproj: VisionAssetSpec {
            name: "Qwen2.5-VL-3B Vision Projector Q8_0 (806 MB)",
            rel_path: "mmproj-Qwen2.5-VL-3B-Instruct-Q8_0.gguf",
            url: "https://huggingface.co/ggml-org/Qwen2.5-VL-3B-Instruct-GGUF/resolve/main/mmproj-Qwen2.5-VL-3B-Instruct-Q8_0.gguf",
            min_dl_bytes: 400_000_000,
            max_dl_bytes: 1_100_000_000,
            min_installed_bytes: 400_000_000,
            approx_bytes: 844_757_728,
            expected_sha256: "980c9b2f78c04e6cff93d277ada09e768394f112d75db3b4e9dea8a69f9fb904",
            is_llama_zip: false,
        },
        model: VisionAssetSpec {
            name: "Qwen2.5-VL-3B-Instruct Q4_K_M (1.84 GB)",
            rel_path: "Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf",
            url: "https://huggingface.co/ggml-org/Qwen2.5-VL-3B-Instruct-GGUF/resolve/main/Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf",
            min_dl_bytes: 1_000_000_000,
            max_dl_bytes: 2_600_000_000,
            min_installed_bytes: 1_000_000_000,
            approx_bytes: 1_929_901_056,
            expected_sha256: "d02fe9b69ad8cadbbd228e387667af66612c44bed29ffc8eb1e7caf9ac486c12",
            is_llama_zip: false,
        },
    },
];

fn find_vision_tier(model_id: &str) -> Option<&'static VisionModelTierSpec> {
    let clean = model_id.trim().to_ascii_lowercase();
    VISION_MODEL_TIERS.iter().find(|t| t.id == clean)
}

fn manifest_for_model(model_id: &str) -> Result<(&'static VisionModelTierSpec, Vec<VisionAssetSpec>), String> {
    let tier = find_vision_tier(model_id).ok_or_else(|| format!("Unknown Vision AI model tier: {model_id}"))?;
    let mut list: Vec<VisionAssetSpec> = VISION_BASE_ASSETS.to_vec();
    list.push(tier.mmproj);
    list.push(tier.model);
    Ok((tier, list))
}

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
    model_id: String,
}

#[derive(Serialize, Clone)]
struct VisionModelTierStatus {
    id: String,
    label: String,
    installed: bool,
    active: bool,
    model_mb: f64,
    total_pack_mb: f64,
    missing_mb: f64,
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
    active_model: Option<String>,
    active_model_label: Option<String>,
    recommended_model: String,
    installed_models: Vec<String>,
    models: Vec<VisionModelTierStatus>,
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

fn is_vision_tier_installed(root: &std::path::Path, tier: &VisionModelTierSpec) -> bool {
    is_vision_asset_installed(root, &VISION_BASE_ASSETS[2])
        && is_vision_asset_installed(root, &tier.mmproj)
        && is_vision_asset_installed(root, &tier.model)
}

fn read_active_vision_model(root: &std::path::Path) -> Option<&'static VisionModelTierSpec> {
    if let Ok(raw) = std::fs::read_to_string(root.join("active_model.txt")) {
        if let Some(tier) = find_vision_tier(raw.trim()) {
            if is_vision_tier_installed(root, tier) {
                return Some(tier);
            }
        }
    }
    // Auto-select highest-capability installed model when active_model.txt is unset
    for pref in ["qwen3-8b", "qwen3-4b", "qwen25-3b"] {
        if let Some(tier) = find_vision_tier(pref) {
            if is_vision_tier_installed(root, tier) {
                return Some(tier);
            }
        }
    }
    None
}

fn write_active_vision_model(root: &std::path::Path, model_id: &str) -> Result<(), String> {
    let tier = find_vision_tier(model_id).ok_or_else(|| format!("Invalid Vision AI model id: {model_id}"))?;
    std::fs::create_dir_all(root).map_err(|e| format!("Cannot create Vision Pack directory: {e}"))?;
    std::fs::write(root.join("active_model.txt"), tier.id.as_bytes())
        .map_err(|e| format!("Failed saving active Vision AI model selection: {e}"))
}

fn inspect_vision_pack_local() -> VisionPackStatusResponse {
    let root = vision_pack_root();
    let ocr_server_ready = is_vision_asset_installed(&root, &VISION_BASE_ASSETS[0])
        && is_vision_asset_installed(&root, &VISION_BASE_ASSETS[1]);
    let active_tier = read_active_vision_model(&root);
    let base_bytes: u64 = VISION_BASE_ASSETS.iter().map(|s| s.approx_bytes).sum();
    let base_missing: u64 = VISION_BASE_ASSETS
        .iter()
        .filter(|s| !is_vision_asset_installed(&root, s))
        .map(|s| s.approx_bytes)
        .sum();

    let mut installed_models: Vec<String> = Vec::new();
    let mut models: Vec<VisionModelTierStatus> = Vec::new();
    for tier in VISION_MODEL_TIERS {
        let inst = is_vision_tier_installed(&root, tier);
        if inst {
            installed_models.push(tier.id.to_string());
        }
        let m_bytes = tier.mmproj.approx_bytes + tier.model.approx_bytes;
        let m_missing = (if is_vision_asset_installed(&root, &tier.mmproj) { 0 } else { tier.mmproj.approx_bytes })
            + (if is_vision_asset_installed(&root, &tier.model) { 0 } else { tier.model.approx_bytes });
        let tot_missing = base_missing + m_missing;
        models.push(VisionModelTierStatus {
            id: tier.id.to_string(),
            label: tier.label.to_string(),
            installed: inst,
            active: active_tier.map(|a| a.id == tier.id).unwrap_or(false),
            model_mb: ((m_bytes as f64 / 1_048_576.0) * 10.0).round() / 10.0,
            total_pack_mb: (((base_bytes + m_bytes) as f64 / 1_048_576.0) * 10.0).round() / 10.0,
            missing_mb: ((tot_missing as f64 / 1_048_576.0) * 10.0).round() / 10.0,
        });
    }

    let vlm_ready = active_tier.is_some();
    let total_bytes = dir_size_bytes(&root);
    let default_tier = find_vision_tier(DEFAULT_VISION_MODEL_ID).unwrap_or(&VISION_MODEL_TIERS[0]);
    let expected_bytes = base_bytes + default_tier.mmproj.approx_bytes + default_tier.model.approx_bytes;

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
        active_model: active_tier.map(|t| t.id.to_string()),
        active_model_label: active_tier.map(|t| t.label.to_string()),
        recommended_model: DEFAULT_VISION_MODEL_ID.to_string(),
        installed_models,
        models,
        error: None,
    }
}

#[tauri::command]
async fn check_vision_pack_status() -> VisionPackStatusResponse {
    tauri::async_runtime::spawn_blocking(inspect_vision_pack_local)
        .await
        .unwrap_or_else(|e| VisionPackStatusResponse {
            ok: false,
            dir: vision_pack_root().to_string_lossy().to_string(),
            installed: false,
            ocr_server_ready: false,
            vlm_ready: false,
            downloading: VISION_DL_ACTIVE.load(Ordering::SeqCst),
            total_bytes: 0,
            total_mb: 0.0,
            expected_mb: 0.0,
            active_model: None,
            active_model_label: None,
            recommended_model: DEFAULT_VISION_MODEL_ID.to_string(),
            installed_models: vec![],
            models: vec![],
            error: Some(format!("Status worker failed: {e}")),
        })
}

#[tauri::command]
async fn set_active_vision_model(model_id: String) -> VisionPackStatusResponse {
    tauri::async_runtime::spawn_blocking(move || {
        let root = vision_pack_root();
        let tier = match find_vision_tier(&model_id) {
            Some(t) => t,
            None => {
                let mut st = inspect_vision_pack_local();
                st.ok = false;
                st.error = Some(format!("Unknown Vision AI model: {model_id}"));
                return st;
            }
        };
        if !is_vision_tier_installed(&root, tier) {
            let mut st = inspect_vision_pack_local();
            st.ok = false;
            st.error = Some(format!("Model {} is not installed yet", tier.label));
            return st;
        }
        if let Err(e) = write_active_vision_model(&root, tier.id) {
            let mut st = inspect_vision_pack_local();
            st.ok = false;
            st.error = Some(e);
            return st;
        }
        inspect_vision_pack_local()
    })
    .await
    .unwrap_or_else(|e| {
        let mut st = inspect_vision_pack_local();
        st.ok = false;
        st.error = Some(format!("Activate worker failed: {e}"));
        st
    })
}

#[tauri::command]
async fn remove_vision_model(model_id: String) -> VisionPackStatusResponse {
    if RECOVER_ACTIVE.load(Ordering::SeqCst) {
        let mut st = inspect_vision_pack_local();
        st.ok = false;
        st.error = Some("Stop active Qwen Vision AI analysis before removing a model".into());
        return st;
    }
    if VISION_DL_ACTIVE
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        let mut st = inspect_vision_pack_local();
        st.ok = false;
        st.error = Some("Cancel active download before removing a model".into());
        return st;
    }
    struct RmModelGuard;
    impl Drop for RmModelGuard {
        fn drop(&mut self) {
            VISION_DL_ACTIVE.store(false, Ordering::SeqCst);
        }
    }
    let _guard = RmModelGuard;

    tauri::async_runtime::spawn_blocking(move || {
        let root = vision_pack_root();
        let tier = match find_vision_tier(&model_id) {
            Some(t) => t,
            None => {
                let mut st = inspect_vision_pack_local();
                st.ok = false;
                st.error = Some(format!("Unknown Vision AI model: {model_id}"));
                return st;
            }
        };
        for rel in [tier.mmproj.rel_path, tier.model.rel_path] {
            let p = root.join(rel);
            if p.exists() {
                if let Err(e) = std::fs::remove_file(&p) {
                    let mut st = inspect_vision_pack_local();
                    st.ok = false;
                    st.error = Some(format!("Failed removing {rel}: {e}"));
                    return st;
                }
            }
            let part_p = root.join(format!("{rel}.part"));
            let _ = std::fs::remove_file(&part_p);
        }
        // Re-point active_model.txt to another installed model if the removed one was active
        if let Some(next_tier) = read_active_vision_model(&root) {
            let _ = write_active_vision_model(&root, next_tier.id);
        } else {
            let _ = std::fs::remove_file(root.join("active_model.txt"));
        }
        inspect_vision_pack_local()
    })
    .await
    .unwrap_or_else(|e| {
        let mut st = inspect_vision_pack_local();
        st.ok = false;
        st.error = Some(format!("Remove model worker failed: {e}"));
        st
    })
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
async fn remove_vision_pack() -> VisionPackStatusResponse {
    if RECOVER_ACTIVE.load(Ordering::SeqCst) {
        let mut st = inspect_vision_pack_local();
        st.ok = false;
        st.error = Some("Stop active Qwen2.5-VL analysis before removing Vision AI Pack".into());
        return st;
    }
    if VISION_DL_ACTIVE
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        let mut st = inspect_vision_pack_local();
        st.ok = false;
        st.error = Some("Cancel active download before removing Vision AI Pack".into());
        return st;
    }
    struct RmGuard;
    impl Drop for RmGuard {
        fn drop(&mut self) {
            VISION_DL_ACTIVE.store(false, Ordering::SeqCst);
        }
    }
    let _rm_guard = RmGuard;

    tauri::async_runtime::spawn_blocking(|| {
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
    })
    .await
    .unwrap_or_else(|e| {
        let mut st = inspect_vision_pack_local();
        st.ok = false;
        st.error = Some(format!("Remove worker failed: {e}"));
        st
    })
}

#[tauri::command]
async fn download_vision_pack(app: tauri::AppHandle, model_id: Option<String>) -> VisionPackStatusResponse {
    let req_model_id = model_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_VISION_MODEL_ID);
    let (tier, manifest) = match manifest_for_model(req_model_id) {
        Ok(v) => v,
        Err(e) => {
            let mut st = inspect_vision_pack_local();
            st.ok = false;
            st.error = Some(e);
            return st;
        }
    };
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
        .read_timeout(Duration::from_secs(90))
        .redirect(vision_redirect_policy())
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

    let total_files = manifest.len();
    let overall_total: u64 = manifest.iter().map(|s| s.approx_bytes).sum();
    let mut completed_before: u64 = 0;

    for (idx, spec) in manifest.iter().enumerate() {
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
                    total_files,
                    file_name: spec.name.to_string(),
                    downloaded_bytes: spec.approx_bytes,
                    total_bytes: spec.approx_bytes,
                    overall_downloaded: completed_before,
                    overall_total,
                    percent: (pct * 10.0).round() / 10.0,
                    stage: "skipped_existing".into(),
                    model_id: tier.id.to_string(),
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

        let expected_cl = resp.content_length();
        if let Some(cl) = expected_cl {
            if cl > spec.max_dl_bytes {
                let mut st = inspect_vision_pack_local();
                st.ok = false;
                st.error = Some(format!("Model file {} exceeds max safety size cap", spec.name));
                return st;
            }
        }
        let file_total = expected_cl.unwrap_or(spec.approx_bytes);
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
        let mut hasher = Sha256::new();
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
                    dl_bytes += chunk.len() as u64;
                    if dl_bytes > spec.max_dl_bytes {
                        drop(file);
                        let _ = std::fs::remove_file(&dl_dest);
                        let mut st = inspect_vision_pack_local();
                        st.ok = false;
                        st.error = Some(format!("Model file {} exceeded safety size limit", spec.name));
                        return st;
                    }
                    hasher.update(&chunk);
                    if let Err(e) = file.write_all(&chunk) {
                        drop(file);
                        let _ = std::fs::remove_file(&dl_dest);
                        let mut st = inspect_vision_pack_local();
                        st.ok = false;
                        st.error = Some(format!("Disk write error ({}): {e}", spec.name));
                        return st;
                    }
                    if last_emit.elapsed() >= Duration::from_millis(250) {
                        last_emit = Instant::now();
                        let ov_dl = completed_before + dl_bytes.min(spec.approx_bytes);
                        let pct = ((ov_dl as f64 / overall_total.max(1) as f64) * 100.0).min(99.9);
                        let _ = app.emit(
                            "vision-pack-progress",
                            VisionPackProgress {
                                file_index: idx + 1,
                                total_files,
                                file_name: spec.name.to_string(),
                                downloaded_bytes: dl_bytes,
                                total_bytes: file_total,
                                overall_downloaded: ov_dl,
                                overall_total,
                                percent: (pct * 10.0).round() / 10.0,
                                stage: "downloading".into(),
                                model_id: tier.id.to_string(),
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

        if dl_bytes < spec.min_dl_bytes || expected_cl.map(|cl| cl > 0 && dl_bytes != cl).unwrap_or(false) {
            let _ = std::fs::remove_file(&dl_dest);
            let mut st = inspect_vision_pack_local();
            st.ok = false;
            st.error = Some(format!("Downloaded file {} is incomplete ({} bytes)", spec.name, dl_bytes));
            return st;
        }
        if !spec.expected_sha256.is_empty() {
            let actual_hash = hex_lower(&hasher.finalize());
            if actual_hash != spec.expected_sha256 {
                let _ = std::fs::remove_file(&dl_dest);
                let mut st = inspect_vision_pack_local();
                st.ok = false;
                st.error = Some(format!(
                    "SHA-256 verification failed for {} — corrupted or modified download rejected",
                    spec.name
                ));
                return st;
            }
        }

        if spec.is_llama_zip {
            let _ = app.emit(
                "vision-pack-progress",
                VisionPackProgress {
                    file_index: idx + 1,
                    total_files,
                    file_name: spec.name.to_string(),
                    downloaded_bytes: dl_bytes,
                    total_bytes: file_total,
                    overall_downloaded: completed_before + spec.approx_bytes,
                    overall_total,
                    percent: (((completed_before + spec.approx_bytes) as f64 / overall_total.max(1) as f64) * 100.0).min(99.9),
                    stage: "extracting".into(),
                    model_id: tier.id.to_string(),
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
                let out = run_cmd_managed(&mut cmd).map_err(|e| format!("Failed extracting llama runtime: {e}"))?;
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
        } else {
            let _ = std::fs::remove_file(&target_path);
            if let Err(e) = std::fs::rename(&dl_dest, &target_path) {
                let _ = std::fs::remove_file(&dl_dest);
                let mut st = inspect_vision_pack_local();
                st.ok = false;
                st.error = Some(format!("Failed finalizing {}: {e}", spec.name));
                return st;
            }
        }

        completed_before += spec.approx_bytes;
    }

    // Automatically activate the newly downloaded model tier!
    let _ = write_active_vision_model(&root, tier.id);

    let _ = app.emit(
        "vision-pack-progress",
        VisionPackProgress {
            file_index: total_files,
            total_files,
            file_name: format!("{} Ready", tier.label),
            downloaded_bytes: overall_total,
            total_bytes: overall_total,
            overall_downloaded: overall_total,
            overall_total,
            percent: 100.0,
            stage: "done".into(),
            model_id: tier.id.to_string(),
        },
    );
    inspect_vision_pack_local()
}

fn ensure_embedded_u4_extracted() -> Result<std::path::PathBuf, String> {
    let base_root = if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
        let trimmed = local_app.trim();
        if !trimmed.is_empty() {
            std::path::PathBuf::from(trimmed).join("WaterLite").join("engine_cache")
        } else {
            u4_session_root()
        }
    } else {
        u4_session_root()
    };
    let base = base_root.join(format!("engine_{}", env!("CARGO_PKG_VERSION")));
    let pkg_dir = base.join("universal_extractor");
    std::fs::create_dir_all(&pkg_dir).map_err(|e| format!("Cannot create embedded engine dir: {e}"))?;
    for (name, content) in EMBEDDED_U4_FILES {
        let dst = pkg_dir.join(name);
        let need_write = match std::fs::read(&dst) {
            Ok(existing) => existing.as_slice() != content.as_bytes(),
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
            #[cfg(debug_assertions)]
            if let Some(p1) = dir.parent() {
                candidates.push(p1.to_path_buf());
                if let Some(p2) = p1.parent() {
                    candidates.push(p2.to_path_buf());
                }
            }
        }
    }
    #[cfg(debug_assertions)]
    {
        if let Ok(cwd) = std::env::current_dir() {
            candidates.push(cwd.clone());
            if let Some(p) = cwd.parent() {
                candidates.push(p.to_path_buf());
            }
        }
        if let Some(manifest_parent) = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).parent() {
            candidates.push(manifest_parent.to_path_buf());
        }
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
            #[cfg(debug_assertions)]
            if let Some(p1) = dir.parent() {
                dirs.push(p1.to_path_buf());
                if let Some(p2) = p1.parent() {
                    dirs.push(p2.to_path_buf());
                }
            }
        }
    }
    #[cfg(debug_assertions)]
    {
        if let Ok(cwd) = std::env::current_dir() {
            dirs.push(cwd);
        }
        let manifest_dir = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        dirs.push(manifest_dir);
    }

    for d in dirs {
        for rel in [
            "sidecar/universal_extractor/universal_extractor.exe",
            "resources/sidecar/universal_extractor/universal_extractor.exe",
            "universal_extractor/universal_extractor.exe",
            "universal_extractor.exe",
            #[cfg(debug_assertions)]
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

    // An installed app runs its own reader only: a python.exe found somewhere on the PC may be anybody's
    if !cfg!(debug_assertions) {
        return Err("ड्रॉइंग पढ़ने वाला हिस्सा (sidecar) app के फ़ोल्डर में नहीं मिला — app दोबारा इंस्टॉल करें। (The drawing reader that belongs to the app is missing: install the app again.)".into());
    }

    // 2. Development build: the Python modules of the source with a local Python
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
fn cancel_universal_extract() -> SaveFileResponse {
    EXTRACT_CANCEL_EPOCH.fetch_add(1, Ordering::SeqCst);
    SaveFileResponse {
        ok: true,
        path: None,
        error: None,
    }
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

    let epoch = EXTRACT_CANCEL_EPOCH.load(Ordering::SeqCst);
    tauri::async_runtime::spawn_blocking(move || {
        // Pre-validate size, extension & CLI flags before allocating/writing temp files
        if bytes_b64.len() > (MAX_INPUT_EXTRACT_BYTES / 3 + 1) * 4 + 64 {
            return err_out("Input file exceeds 200 MB safety limit".into());
        }
        let safe_name = sanitize_filename(&filename, "drawing.pdf");
        let name_lower = safe_name.to_ascii_lowercase();
        let is_pdf = name_lower.ends_with(".pdf");
        let is_dxf = name_lower.ends_with(".dxf");
        if !is_pdf && !is_dxf {
            return err_out("Only .pdf and .dxf files are supported".into());
        }
        let dom = match domain.as_deref().unwrap_or("auto") {
            "auto" | "water" | "sewer" => domain.unwrap_or_else(|| "auto".into()),
            _ => "auto".into(),
        };
        let ocr = match ocr_mode.as_deref().unwrap_or("auto") {
            "auto" | "on" | "off" => ocr_mode.unwrap_or_else(|| "auto".into()),
            _ => "auto".into(),
        };
        let smode = match scan_mode.as_deref().unwrap_or("auto") {
            "auto" | "off" => scan_mode.unwrap_or_else(|| "auto".into()),
            _ => "auto".into(),
        };

        let (bin, base_args, root, mode) = match resolve_u4_command() {
            Ok(v) => v,
            Err(e) => return err_out(e),
        };
        let raw_bytes = match decode_base64_bytes(&bytes_b64) {
            Ok(b) if !b.is_empty() => b,
            Ok(_) => return err_out("Empty input file".into()),
            Err(e) => return err_out(e),
        };
        drop(bytes_b64);
        if raw_bytes.len() > MAX_INPUT_EXTRACT_BYTES {
            return err_out("Input file exceeds 200 MB safety limit".into());
        }

        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let seq = SESSION_SEQ.fetch_add(1, Ordering::Relaxed);
        let sess_dir = u4_session_root().join(format!("s_{ts}_{seq}"));
        if let Err(e) = std::fs::create_dir_all(&sess_dir) {
            return err_out(format!("Failed creating temp session dir: {e}"));
        }
        OWN_SESSIONS.lock().unwrap_or_else(|e| e.into_inner()).push(sess_dir.clone());

        let in_path = sess_dir.join(&safe_name);
        if let Err(e) = std::fs::write(&in_path, &raw_bytes) {
            let _ = std::fs::remove_dir_all(&sess_dir);
            return err_out(format!("Failed writing temp input file: {e}"));
        }
        // Release raw PDF/DXF buffer immediately before launching Python sidecar!
        drop(raw_bytes);

        let wl_json_path = sess_dir.join("waterlite_extracted.json");
        let qa_html_path = sess_dir.join("visual_qa_overlay.html");
        let epanet_path = sess_dir.join("network_epanet.inp");
        let swmm_path = sess_dir.join("network_swmm.inp");
        let clean_dxf_path = sess_dir.join("network_clean.dxf");
        let geojson_path = sess_dir.join("network.geojson");
        let pip_img_path = sess_dir.join("pip_full.jpg");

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

        let limit = if use_vlm { EXTRACT_VISION_TIMEOUT } else { EXTRACT_TIMEOUT };
        let out = match run_cmd_limited(&mut cmd, limit, Some(epoch)) {
            Ok(o) => o,
            Err(e) => {
                let _ = std::fs::remove_dir_all(&sess_dir);
                return err_out(format!("Failed running universal_extractor: {e}"));
            }
        };
        if !is_pdf {
            let _ = std::fs::remove_file(&in_path);
        }

        if !out.status.success() {
            let _ = std::fs::remove_dir_all(&sess_dir);
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
            return err_out(if !stderr.is_empty() { stderr } else { stdout });
        }

        let summary_json = extract_last_json_line(&String::from_utf8_lossy(&out.stdout));
        let wl_json = match std::fs::read_to_string(&wl_json_path) {
            Ok(s) => s,
            Err(e) => {
                let _ = std::fs::remove_dir_all(&sess_dir);
                return err_out(format!("Missing extracted JSON output: {e}"));
            }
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
        if !is_in_u4_session_subdir(&root_dir, &target) || !is_pdf || !target.is_file() {
            return err_tile("Disallowed PDF tile path".into());
        }
        if !(x0.is_finite() && y0.is_finite() && x1.is_finite() && y1.is_finite()) {
            return err_tile("Non-finite PDF tile clip coordinates".into());
        }
        let cx0 = x0.max(0.0);
        let cy0 = y0.max(0.0);
        let cx1 = x1.max(0.0);
        let cy1 = y1.max(0.0);
        if (cx1 - cx0) < 0.2 || (cy1 - cy0) < 0.2 {
            return err_tile("Clip region too small".into());
        }
        let (bin, base_args, work_root, mode) = match resolve_u4_command() {
            Ok(v) => v,
            Err(e) => return err_tile(e),
        };
        let clip_flag = format!("--clip={cx0:.3},{cy0:.3},{cx1:.3},{cy1:.3}");
        let p_str = page_index.to_string();
        let w_str = width.clamp(64, 1800).to_string();
        let h_str = height.clamp(64, 1400).to_string();
        let mut cmd = configure_u4_cmd(&bin, &base_args, &work_root, mode == "bundled-offline");
        cmd.args([
            "render-tile",
            target.to_string_lossy().as_ref(),
            "--page",
            &p_str,
            &clip_flag,
            "--width",
            &w_str,
            "--height",
            &h_str,
        ]);
        match run_cmd_limited(&mut cmd, TILE_TIMEOUT, None) {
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
    let guard = RECOVER_CANCEL_FLAG.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(ref p) = *guard {
        let _ = std::fs::write(p, b"cancel");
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
    if RECOVER_ACTIVE
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return err_rec("A Qwen2.5-VL recovery task is already running".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        struct ActiveGuard;
        impl Drop for ActiveGuard {
            fn drop(&mut self) {
                RECOVER_ACTIVE.store(false, Ordering::SeqCst);
            }
        }
        let _active_guard = ActiveGuard;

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
        if !is_in_u4_session_subdir(&root_dir, &target) || !is_pdf || !target.is_file() {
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
        drop(waterlite_json);

        {
            let mut g = RECOVER_CANCEL_FLAG.lock().unwrap_or_else(|e| e.into_inner());
            *g = Some(cancel_flag.clone());
        }
        struct FlagGuard(std::path::PathBuf);
        impl Drop for FlagGuard {
            fn drop(&mut self) {
                let mut g = RECOVER_CANCEL_FLAG.lock().unwrap_or_else(|e| e.into_inner());
                *g = None;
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
        assign_child_to_kill_job(&child);

        // Drain stderr concurrently on a dedicated thread to prevent Windows pipe buffer deadlocks!
        let stderr_handle = child.stderr.take().map(|err_pipe| {
            std::thread::spawn(move || {
                let mut buf = String::new();
                let mut rdr = BufReader::new(err_pipe);
                let _ = std::io::Read::read_to_string(&mut rdr, &mut buf);
                buf
            })
        });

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

        let exit_status = match child.wait() {
            Ok(s) => s,
            Err(e) => return err_rec(format!("Qwen recovery process wait failed: {e}")),
        };
        let stderr_txt = stderr_handle
            .and_then(|h| h.join().ok())
            .unwrap_or_default();
        if !exit_status.success() {
            let stderr = stderr_txt.trim().to_string();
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
    if !target.starts_with(&root) || !is_in_u4_session_subdir(&root, &target) || !is_html || !target.is_file() {
        return SaveFileResponse { ok: false, path: None, error: Some("Disallowed QA report path".into()) };
    }
    let target_str = strip_windows_verbatim_prefix(&target);
    #[cfg(target_os = "windows")]
    let res = std::process::Command::new(system32("rundll32.exe"))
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
async fn save_session_artifact(app: tauri::AppHandle, src_path: String, filename: String) -> SaveFileResponse {
    let safe_name = sanitize_filename(&filename, "waterlite-artifact.txt");
    if !is_allowed_export_ext(&safe_name) {
        return SaveFileResponse {
            ok: false,
            path: None,
            error: Some("Disallowed export file extension".into()),
        };
    }
    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().desktop_dir())
        .or_else(|_| app.path().home_dir())
        .unwrap_or_else(|_| std::env::temp_dir());

    tauri::async_runtime::spawn_blocking(move || {
        let root = match u4_session_root().canonicalize() {
            Ok(p) => p,
            Err(_) => return SaveFileResponse { ok: false, path: None, error: Some("No extraction session found".into()) },
        };
        let src = match std::path::PathBuf::from(&src_path).canonicalize() {
            Ok(p) => p,
            Err(_) => return SaveFileResponse { ok: false, path: None, error: Some("Artifact file not found".into()) },
        };
        if !is_in_u4_session_subdir(&root, &src) || !src.is_file() {
            return SaveFileResponse { ok: false, path: None, error: Some("Disallowed artifact path".into()) };
        }
        let meta = match std::fs::metadata(&src) {
            Ok(m) => m,
            Err(e) => return SaveFileResponse { ok: false, path: None, error: Some(format!("Cannot stat artifact: {e}")) },
        };
        if meta.len() > MAX_EXPORT_BYTES as u64 {
            return SaveFileResponse { ok: false, path: None, error: Some("Artifact exceeds 256 MB safety cap".into()) };
        }
        if let Err(e) = std::fs::create_dir_all(&dir) {
            return SaveFileResponse { ok: false, path: None, error: Some(format!("Cannot create export dir: {e}")) };
        }
        let out_path = unique_dest_path(&dir, &safe_name);
        match std::fs::copy(&src, &out_path) {
            Ok(_) => SaveFileResponse { ok: true, path: Some(out_path.to_string_lossy().to_string()), error: None },
            Err(e) => SaveFileResponse { ok: false, path: None, error: Some(format!("Artifact copy failed: {e}")) },
        }
    })
    .await
    .unwrap_or_else(|e| SaveFileResponse {
        ok: false,
        path: None,
        error: Some(format!("Artifact save worker failed: {e}")),
    })
}

/// Writes the full water DPR (or, with `rates`, the rate list) of the project `job` with the Python part and puts it in Downloads.
/// `previous`: an earlier DPR (.xlsx) whose typed names are kept.
#[tauri::command]
async fn write_water_dpr(app: tauri::AppHandle, job: String, filename: String, rates: bool, previous: Option<String>) -> WorkbookResponse {
    let fail = |msg: String| WorkbookResponse { ok: false, path: None, info: None, error: Some(msg) };
    let safe_name = sanitize_filename(&filename, "water-dpr.xlsx");
    if !safe_name.to_ascii_lowercase().ends_with(".xlsx") || job.len() > MAX_EXPORT_BYTES {
        return fail("Only an .xlsx of a project of ordinary size can be written".into());
    }
    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().desktop_dir())
        .or_else(|_| app.path().home_dir())
        .unwrap_or_else(|_| std::env::temp_dir());
    tauri::async_runtime::spawn_blocking(move || {
        let (bin, base_args, root, mode) = match resolve_u4_command() {
            Ok(r) => r,
            Err(e) => return fail(e),
        };
        let ts = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
        let work = u4_session_root().join(format!("d_{ts}_{}", SESSION_SEQ.fetch_add(1, Ordering::Relaxed)));
        if let Err(e) = std::fs::create_dir_all(&work) {
            return fail(format!("Failed creating temp folder: {e}"));
        }
        let made = (|| -> Result<(String, String), String> {
            let (input, output) = (work.join("project.json"), work.join("out.xlsx"));
            std::fs::write(&input, job.as_bytes()).map_err(|e| e.to_string())?;
            let mut cmd = configure_u4_cmd(&bin, &base_args, &root, mode == "bundled-offline");
            cmd.arg("dpr").arg(&input).arg(&output);
            if rates {
                cmd.arg("--rates");
            }
            if let Some(p) = previous.filter(|p| p.to_ascii_lowercase().ends_with(".xlsx") && std::path::Path::new(p).is_file()) {
                cmd.arg("--previous").arg(p);
            }
            let out = run_cmd_limited(&mut cmd, WORKBOOK_TIMEOUT, None).map_err(|e| e.to_string())?;
            let info = extract_last_json_line(&String::from_utf8_lossy(&out.stdout));
            if !out.status.success() || !output.is_file() {
                let said = serde_json::from_str::<serde_json::Value>(&info).ok().and_then(|v| v.get("error").and_then(|e| e.as_str()).map(String::from));
                return Err(said.unwrap_or_else(|| String::from_utf8_lossy(&out.stderr).trim().to_string()));
            }
            std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            let dest = unique_dest_path(&dir, &safe_name);
            std::fs::copy(&output, &dest).map_err(|e| e.to_string())?;
            Ok((dest.to_string_lossy().to_string(), info))
        })();
        let _ = std::fs::remove_dir_all(&work);
        match made {
            Ok((path, info)) => WorkbookResponse { ok: true, path: Some(path), info: Some(info), error: None },
            Err(e) => fail(e),
        }
    })
    .await
    .unwrap_or_else(|e| WorkbookResponse { ok: false, path: None, info: None, error: Some(format!("Workbook worker failed: {e}")) })
}

/// The writer of WaterGEMS models lies beside the drawing reader (scripts/build-wtg-writer.ps1).
fn find_wtg_writer() -> Option<std::path::PathBuf> {
    let (_, dir) = find_bundled_u4_binary()?;
    let exe = dir.join("wtg_writer.exe");
    exe.is_file().then_some(exe)
}

/// Has the WaterGEMS of this PC write the network `job` as a model and puts it, with its .sqlite, in a folder of its own in Downloads.
/// `info`: the answer of wtg_writer, with the results of WaterGEMS or the code of a failure.
#[tauri::command]
async fn write_watergems(app: tauri::AppHandle, job: String, filename: String) -> WorkbookResponse {
    let fail = |msg: String, info: Option<String>| WorkbookResponse { ok: false, path: None, info, error: Some(msg) };
    let safe_name = sanitize_filename(&filename, "network.wtg");
    if !safe_name.to_ascii_lowercase().ends_with(".wtg") || job.len() > MAX_EXPORT_BYTES {
        return fail("Only a .wtg of a project of ordinary size can be written".into(), None);
    }
    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().desktop_dir())
        .or_else(|_| app.path().home_dir())
        .unwrap_or_else(|_| std::env::temp_dir());
    tauri::async_runtime::spawn_blocking(move || {
        let Some(writer) = find_wtg_writer() else { return fail("wtg_writer.exe is missing: install the app again".into(), None) };
        let ts = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
        let work = u4_session_root().join(format!("g_{ts}_{}", SESSION_SEQ.fetch_add(1, Ordering::Relaxed)));
        if let Err(e) = std::fs::create_dir_all(&work) {
            return fail(format!("Failed creating temp folder: {e}"), None);
        }
        let made = (|| -> Result<(String, String), (String, Option<String>)> {
            let plain = |e: std::io::Error| (e.to_string(), None);
            let (input, output) = (work.join("network.json"), work.join(&safe_name));
            std::fs::write(&input, job.as_bytes()).map_err(plain)?;
            let mut cmd = configure_u4_cmd(&writer.to_string_lossy(), &["write".into()], &Some(work.clone()), true);
            cmd.arg(&input).arg(&output);
            let out = run_cmd_limited(&mut cmd, WORKBOOK_TIMEOUT, None).map_err(plain)?;
            let info = extract_last_json_line(&String::from_utf8_lossy(&out.stdout));
            let data = work.join(format!("{safe_name}.sqlite"));
            if !out.status.success() || !output.is_file() || !data.is_file() {
                let said = serde_json::from_str::<serde_json::Value>(&info).ok().and_then(|v| v.get("error").and_then(|e| e.as_str()).map(String::from));
                return Err((said.unwrap_or_else(|| "WaterGEMS did not answer".into()), Some(info)));
            }
            let stem = safe_name[..safe_name.len() - 4].to_string();
            let folder = unique_dest_path(&dir, &format!("{stem}-WaterGEMS"));
            std::fs::create_dir_all(&folder).map_err(plain)?;
            std::fs::copy(&data, folder.join(format!("{safe_name}.sqlite"))).map_err(plain)?;
            let dest = folder.join(&safe_name);
            std::fs::copy(&output, &dest).map_err(plain)?;
            Ok((dest.to_string_lossy().to_string(), info))
        })();
        let _ = std::fs::remove_dir_all(&work);
        match made {
            Ok((path, info)) => WorkbookResponse { ok: true, path: Some(path), info: Some(info), error: None },
            Err((e, info)) => fail(e, info),
        }
    })
    .await
    .unwrap_or_else(|e| WorkbookResponse { ok: false, path: None, info: None, error: Some(format!("WaterGEMS worker failed: {e}")) })
}

/// Opens a file the app wrote (a workbook, drawing or PDF in Downloads, Desktop or home) in the program Windows has for it.
#[tauri::command]
fn open_written_file(app: tauri::AppHandle, path: String) -> SaveFileResponse {
    let no = |m: &str| SaveFileResponse { ok: false, path: None, error: Some(m.into()) };
    let Ok(file) = std::path::PathBuf::from(&path).canonicalize() else { return no("The file is no longer there") };
    let ext = file.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    if !file.is_file() || !["xlsx", "dxf", "pdf", "kml", "kmz", "inp", "wtg"].contains(&ext.as_str()) {
        return no("This kind of file is not opened from here");
    }
    let own = [app.path().download_dir(), app.path().desktop_dir()];
    if !own.iter().flatten().filter_map(|d| d.canonicalize().ok()).any(|d| file.starts_with(d)) {
        return no("Only files in Downloads or on the Desktop are opened from here");
    }
    let plain = file.to_string_lossy().trim_start_matches(r"\\?\").to_string();
    match std::process::Command::new("explorer.exe").arg(&plain).spawn() {
        Ok(_) => SaveFileResponse { ok: true, path: Some(plain), error: None },
        Err(e) => no(&e.to_string()),
    }
}

/// The context of the water program is the one in tauri.conf.json; the sewer program has its own page, title and icon.
fn context_of(this: App) -> tauri::Context<tauri::Wry> {
    let mut context = tauri::generate_context!();
    if this == App::Sewer {
        if let Some(window) = context.config_mut().app.windows.first_mut() {
            window.url = tauri::WebviewUrl::App(this.page().into());
            window.title = format!("WaterLite Sewer v{} — Gravity Sewer Engineering Studio", env!("CARGO_PKG_VERSION"));
        }
        context.set_default_window_icon(Some(tauri::include_image!("icons/sewer.png")));
    }
    context
}

pub fn run(this: App) {
    if apps::sewer_started_instead(this) {
        return;
    }
    apps::set_this(this);
    tauri::Builder::default()
        .setup(|app| {
            let handle = app.handle().clone();
            std::thread::spawn(move || apps::remove_old_notes(&handle));
            std::thread::spawn(|| {
                remove_stale_u4_sessions(&u4_session_root(), Duration::from_secs(24 * 3600));
                remove_used_installers(&updates_root(), env!("CARGO_PKG_VERSION"), Duration::from_secs(24 * 3600));
            });
            if let Some(win) = app.get_webview_window("main") {
                // The page asks for the window once it is painted. Should it never do so, the window comes up all the same
                let late = win.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(6));
                    show_once(&late);
                });
                let win_clone = win.clone();
                win.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        let mut asked = CLOSE_ASKED_AT.lock().unwrap_or_else(|e| e.into_inner());
                        // A frozen page cannot show its "exit?" dialog: let the next click on X close the window
                        if !ALLOW_CLOSE.load(Ordering::SeqCst) && !close_request_is_stuck(&mut asked, Instant::now()) {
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
            projects::list_projects,
            projects::save_project,
            projects::read_project,
            projects::rename_project,
            projects::remove_project,
            projects::choose_projects_folder,
            projects::open_projects_folder,
            projects::keep_unsaved_work,
            projects::find_unsaved_work,
            projects::forget_unsaved_work,
            apps::open_other_app,
            apps::take_handover,
            show_main_window,
            force_close_app,
            ack_close_request,
            check_app_update,
            download_and_install_update,
            cancel_update_download,
            open_external_url,
            check_universal_extractor,
            run_universal_extract,
            cancel_universal_extract,
            render_u4_pdf_tile,
            run_qwen_recover_missing,
            cancel_qwen_recover,
            open_local_qa_report,
            save_session_artifact,
            write_water_dpr,
            write_watergems,
            open_written_file,
            check_vision_pack_status,
            download_vision_pack,
            cancel_vision_pack_download,
            set_active_vision_model,
            remove_vision_model,
            remove_vision_pack
        ])
        .build(context_of(this))
        .expect("error while running WaterLite Tauri application")
        .run(|_app, event| {
            if let tauri::RunEvent::Exit = event {
                remove_own_sessions();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_update_download_fails_closed_without_sha256() {
        let asset = |h: Option<&str>| VerifiedReleaseAsset {
            expected_sha256: h.map(|s| s.to_string()),
            is_zip: false,
        };
        assert!(require_update_sha256(None).is_err());
        assert!(require_update_sha256(Some(&asset(None))).is_err());
        assert!(require_update_sha256(Some(&asset(Some("")))).is_err());
        assert!(require_update_sha256(Some(&asset(Some("abc123")))).is_err());
        let good = "AB".repeat(32);
        assert_eq!(require_update_sha256(Some(&asset(Some(&good)))).unwrap(), "ab".repeat(32));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn test_answer_comes_while_a_grandchild_holds_the_pipe() {
        // cmd ends at once; ping, started by it, keeps its output open for about 20 seconds
        let mut cmd = std::process::Command::new("cmd");
        cmd.args(["/c", "echo answer& start /b ping -n 20 127.0.0.1"]);
        let t = Instant::now();
        let out = run_cmd_limited(&mut cmd, Duration::from_secs(60), None).unwrap();
        assert!(String::from_utf8_lossy(&out.stdout).contains("answer"));
        assert!(t.elapsed() < Duration::from_secs(10), "waited {:?}", t.elapsed());
    }

    fn slow_cmd() -> std::process::Command {
        #[cfg(target_os = "windows")]
        let cmd = {
            let mut c = std::process::Command::new("ping");
            c.args(["-n", "30", "127.0.0.1"]);
            c
        };
        #[cfg(not(target_os = "windows"))]
        let cmd = {
            let mut c = std::process::Command::new("sleep");
            c.arg("30");
            c
        };
        cmd
    }

    #[test]
    fn test_extraction_timeout_and_cancel_stop_the_process() {
        let t0 = Instant::now();
        let e = run_cmd_limited(&mut slow_cmd(), Duration::from_millis(400), None).unwrap_err();
        assert!(e.to_string().contains("[TIMEOUT]"), "{e}");

        let epoch = EXTRACT_CANCEL_EPOCH.load(Ordering::SeqCst);
        let canceller = std::thread::spawn(|| {
            std::thread::sleep(Duration::from_millis(400));
            EXTRACT_CANCEL_EPOCH.fetch_add(1, Ordering::SeqCst);
        });
        let e = run_cmd_limited(&mut slow_cmd(), Duration::from_secs(25), Some(epoch)).unwrap_err();
        canceller.join().unwrap();
        assert!(e.to_string().contains("[CANCELLED]"), "{e}");
        assert!(t0.elapsed() < Duration::from_secs(15), "both must stop early");
    }

    #[test]
    fn test_frozen_page_can_be_closed_on_a_later_click() {
        let t0 = Instant::now();
        let mut asked = None;
        assert!(!close_request_is_stuck(&mut asked, t0), "first click asks the page");
        assert!(!close_request_is_stuck(&mut asked, t0 + Duration::from_secs(3)), "page still has time to answer");
        assert!(close_request_is_stuck(&mut asked, t0 + Duration::from_secs(9)), "no answer: close");
        asked = None; // page answered
        assert!(!close_request_is_stuck(&mut asked, t0 + Duration::from_secs(60)));
    }

    #[test]
    fn test_old_drawing_copies_are_removed() {
        let root = std::env::temp_dir().join(format!("wl_stale_test_{}", std::process::id()));
        for d in ["s_1_1", "keep_me"] {
            std::fs::create_dir_all(root.join(d)).unwrap();
        }
        remove_stale_u4_sessions(&root, Duration::from_secs(3600));
        assert!(root.join("s_1_1").is_dir(), "a recent session stays");
        std::thread::sleep(Duration::from_millis(60));
        remove_stale_u4_sessions(&root, Duration::from_millis(20));
        assert!(!root.join("s_1_1").exists() && root.join("keep_me").is_dir());
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn test_installers_that_did_their_work_are_removed() {
        let root = std::env::temp_dir().join(format!("wl_updates_test_{}", std::process::id()));
        for (dir, file) in [
            ("u_1_1", "WaterLite-Tauri-Setup-8.1.0.exe"),
            ("u_2_1", "WaterLite-Tauri-Setup-8.2.9.exe"),
            ("u_3_1", "WaterLite-Tauri-Setup-8.2.10.exe"),
            ("u_4_1", "WaterLite-Tauri-Setup-8.2.10.exe.part"),
            ("mine", "WaterLite-Tauri-Setup-8.1.0.exe"),
        ] {
            std::fs::create_dir_all(root.join(dir)).unwrap();
            std::fs::write(root.join(dir).join(file), b"MZ").unwrap();
        }
        remove_used_installers(&root, "8.2.9", Duration::from_secs(3600));
        assert!(!root.join("u_1_1").exists() && !root.join("u_2_1").exists(), "older and running version");
        assert!(root.join("u_3_1").is_dir(), "a newer one may be about to be installed");
        assert!(root.join("u_4_1").is_dir(), "a download may be under way");
        assert!(root.join("mine").is_dir(), "only folders the updater made");
        std::thread::sleep(Duration::from_millis(60));
        remove_used_installers(&root, "8.2.9", Duration::from_millis(20));
        assert!(!root.join("u_3_1").exists() && !root.join("u_4_1").exists() && root.join("mine").is_dir());
        std::fs::remove_dir_all(&root).unwrap();
        remove_used_installers(&root, "8.2.9", Duration::from_secs(1)); // no folder at all
    }

    #[test]
    fn test_update_url_strict_repo_scoping() {
        assert!(is_allowed_update_download_url(
            "https://github.com/Aurobindoji/WaterLite/releases/download/v3.7.2/WaterLite-Tauri-Setup-3.7.2.exe"
        ));
        assert!(is_allowed_update_download_url(
            "https://github.com/Aurobindoji/WaterLite/releases/download/v3.7.2/WaterLite-Full-Offline-Portable-3.7.2.zip"
        ));
        // Arbitrary third-party GitHub repo or direct CDN URL MUST be rejected as initial URL!
        assert!(!is_allowed_update_download_url(
            "https://objects.githubusercontent.com/attacker-asset/evil.exe"
        ));
        assert!(!is_allowed_update_download_url(
            "https://github.com/evil/repo/releases/download/v1.0/evil.exe"
        ));
        assert!(!is_allowed_update_download_url(
            "http://github.com/Aurobindoji/WaterLite/releases/download/v3.7.2/setup.exe"
        ));
        // Redirect helper allows signed GitHub CDN over HTTPS only
        assert!(is_allowed_update_redirect_url(
            "https://objects.githubusercontent.com/github-production-release-asset-2e65be/abc"
        ));
        assert!(!is_allowed_update_redirect_url(
            "http://objects.githubusercontent.com/github-production-release-asset-2e65be/abc"
        ));
        assert!(!is_allowed_update_redirect_url("https://evil.example.com/a.exe"));
    }

    #[test]
    fn test_export_extension_and_filename_sanitization() {
        assert!(is_allowed_export_ext("network.dxf"));
        assert!(is_allowed_export_ext("report.xlsx"));
        assert!(is_allowed_export_ext("QA.HTML"));
        assert!(!is_allowed_export_ext("evil.dll"));
        assert!(!is_allowed_export_ext("payload.exe"));
        assert!(!is_allowed_export_ext("run.bat"));
        assert!(!is_allowed_export_ext("shortcut.lnk"));
        assert!(!is_allowed_export_ext("noext"));

        assert_eq!(sanitize_filename("../../evil.dxf", "f.txt"), "_.._evil.dxf");
        assert_eq!(sanitize_filename("CON.txt", "f.txt"), "_CON.txt");
        assert_eq!(sanitize_filename("nul.dxf", "f.txt"), "_nul.dxf");
        assert!(sanitize_filename(&format!("{}.dxf", "a".repeat(250)), "f.txt").len() <= 160);
    }

    #[test]
    fn test_sha256_manifest_and_vision_manifest() {
        let good = "AB".repeat(32);
        assert_eq!(sha256_of_digest(&format!("sha256:{good}")), Some("ab".repeat(32)));
        for bad in [good.as_str(), "sha256:", "sha256:abc", "sha512:ab", ""] {
            assert_eq!(sha256_of_digest(bad), None);
        }
        let manifest = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855  WaterLite-Tauri-Setup-3.8.0.exe\n\
                        370cb8d2d0c1735a5fb83eec6d4a6916f39566b9fbb864baee9f0d409b47189c *dist/WaterLite-Full-Offline-Portable-3.8.0.zip\n\
                        badhash ignored.exe\n";
        let m = parse_sha256_manifest(manifest);
        assert_eq!(
            m.get("waterlite-tauri-setup-3.8.0.exe").map(String::as_str),
            Some("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855")
        );
        assert_eq!(
            m.get("waterlite-full-offline-portable-3.8.0.zip").map(String::as_str),
            Some("370cb8d2d0c1735a5fb83eec6d4a6916f39566b9fbb864baee9f0d409b47189c")
        );
        assert!(!m.contains_key("ignored.exe"));
        // Every Vision Pack base & model tier asset must carry a valid 64-char hex SHA-256 & max_dl_bytes > min_dl_bytes
        for spec in VISION_BASE_ASSETS {
            assert_eq!(spec.expected_sha256.len(), 64);
            assert!(spec.expected_sha256.chars().all(|c| c.is_ascii_hexdigit()));
            assert!(spec.max_dl_bytes > spec.min_dl_bytes);
            assert!(is_allowed_vision_url(spec.url));
        }
        assert!(find_vision_tier("qwen3-4b").is_some());
        assert!(find_vision_tier("qwen3-8b").is_some());
        assert!(find_vision_tier("qwen25-3b").is_some());
        assert!(find_vision_tier("unknown-model").is_none());
        for tier in VISION_MODEL_TIERS {
            for spec in [&tier.mmproj, &tier.model] {
                assert_eq!(spec.expected_sha256.len(), 64);
                assert!(spec.expected_sha256.chars().all(|c| c.is_ascii_hexdigit()));
                assert!(spec.max_dl_bytes > spec.min_dl_bytes);
                assert!(is_allowed_vision_url(spec.url));
            }
        }
    }

    #[test]
    fn test_session_subdir_and_verbatim_strip() {
        let root = std::path::PathBuf::from("C:/tmp/waterlite_u4");
        assert!(is_in_u4_session_subdir(&root, &root.join("s_1234_1/qa.html")));
        assert!(!is_in_u4_session_subdir(&root, &root.join("engine_3.7.2/universal_extractor/cli.py")));
        assert!(!is_in_u4_session_subdir(&root, &root.join("outside.html")));
        #[cfg(target_os = "windows")]
        {
            assert_eq!(
                strip_windows_verbatim_prefix(std::path::Path::new(r"\\?\C:\Temp\qa.html")),
                r"C:\Temp\qa.html"
            );
            assert!(win_job::ensure_job_ready());
        }
    }

    #[test]
    fn test_tile_url_and_semver() {
        assert!(is_allowed_tile_url("https://a.tile.openstreetmap.org/12/2990/1720.png"));
        assert!(!is_allowed_tile_url("http://a.tile.openstreetmap.org/12/2990/1720.png"));
        assert!(!is_allowed_tile_url("https://169.254.169.254/latest/meta-data/"));
        assert!(is_newer_version("v3.8.0", "3.7.2"));
        assert!(!is_newer_version("3.7.2", "3.7.2"));
    }
}
