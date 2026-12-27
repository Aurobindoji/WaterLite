//! Projects as files in a folder the user picks, and a copy of unsaved work that outlives a crash.
//! The page only ever sends names; every path is made here, inside the chosen folder.
use serde::Serialize;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::Manager;

const EXT: &str = ".waterlite.json";
const MAX_PROJECT_BYTES: usize = 256 * 1024 * 1024;

#[derive(Serialize, Default)]
pub struct ProjectReply {
    ok: bool,
    /// A project of this name is there already and was left as it is
    exists: bool,
    name: Option<String>,
    text: Option<String>,
    error: Option<String>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct ProjectEntry {
    name: String,
    module: String,
    saved_at_ms: u64,
}

#[derive(Serialize)]
pub struct ProjectList {
    folder: String,
    projects: Vec<ProjectEntry>,
    error: Option<String>,
}

fn failed(error: impl std::fmt::Display) -> ProjectReply {
    ProjectReply { error: Some(error.to_string()), ..Default::default() }
}
fn done(name: &str) -> ProjectReply {
    ProjectReply { ok: true, name: Some(name.to_string()), ..Default::default() }
}

/// The name a project has as a file: without the characters Windows refuses.
fn file_stem(name: &str) -> String {
    let short: String = name.trim().chars().take(120).collect();
    super::sanitize_filename(&short, "project").trim_end_matches(['.', ' ']).to_string()
}
fn path_of(dir: &Path, stem: &str) -> PathBuf {
    dir.join(format!("{stem}{EXT}"))
}

/// Write the whole file beside its place first, so that a power cut leaves the old one or the new one, never a half.
fn write_whole(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut part = path.as_os_str().to_owned();
    part.push(".part");
    let part = PathBuf::from(part);
    let written = File::create(&part).and_then(|mut f| f.write_all(bytes).and_then(|_| f.sync_all()));
    written.and_then(|_| fs::rename(&part, path)).inspect_err(|_| {
        let _ = fs::remove_file(&part);
    })
}

fn save_in(dir: &Path, name: &str, text: &str, overwrite: bool, saved_at_ms: Option<u64>) -> ProjectReply {
    if text.len() > MAX_PROJECT_BYTES {
        return failed("The project is larger than 256 MB");
    }
    let stem = file_stem(name);
    let path = path_of(dir, &stem);
    if path.exists() {
        if !overwrite {
            return ProjectReply { exists: true, name: Some(stem), ..Default::default() };
        }
        // The version before this one, in case the save itself was the mistake
        let backup = dir.join("Backup");
        if let Err(e) = fs::create_dir_all(&backup).and_then(|_| fs::copy(&path, path_of(&backup, &stem))) {
            return failed(format!("The last version could not be put into Backup: {e}"));
        }
    }
    if let Err(e) = fs::create_dir_all(dir).and_then(|_| write_whole(&path, text.as_bytes())) {
        return failed(e);
    }
    if let Some(ms) = saved_at_ms {
        let _ = File::options().write(true).open(&path).and_then(|f| f.set_modified(UNIX_EPOCH + Duration::from_millis(ms)));
    }
    done(&stem)
}

fn list_in(dir: &Path) -> std::io::Result<Vec<ProjectEntry>> {
    let mut out = Vec::new();
    for e in fs::read_dir(dir)?.flatten() {
        let file = e.file_name().to_string_lossy().to_string();
        let Some(name) = file.strip_suffix(EXT) else { continue };
        let Ok(meta) = e.metadata() else { continue };
        if !meta.is_file() || name.is_empty() {
            continue;
        }
        // Written first in the file, so the list need not read whole networks
        let mut head = [0u8; 64];
        let n = File::open(e.path()).and_then(|mut f| f.read(&mut head)).unwrap_or(0);
        let head = String::from_utf8_lossy(&head[..n]).to_string();
        let module = if head.starts_with(r#"{"waterliteModule":"sewer""#) { "sewer" } else if head.starts_with(r#"{"waterliteModule":"water""#) { "water" } else { "" };
        let at = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
        out.push(ProjectEntry { name: name.to_string(), module: module.into(), saved_at_ms: at });
    }
    out.sort_by(|a, b| b.saved_at_ms.cmp(&a.saved_at_ms).then_with(|| a.name.cmp(&b.name)));
    Ok(out)
}

fn read_in(dir: &Path, name: &str) -> ProjectReply {
    let stem = file_stem(name);
    let path = path_of(dir, &stem);
    match fs::metadata(&path) {
        Ok(m) if m.len() as usize > MAX_PROJECT_BYTES => failed("The project is larger than 256 MB"),
        Err(e) => failed(e),
        Ok(_) => match fs::read_to_string(&path) {
            Ok(text) => ProjectReply { text: Some(text), ..done(&stem) },
            Err(e) => failed(e),
        },
    }
}

fn rename_in(dir: &Path, name: &str, to: &str) -> ProjectReply {
    let (old, new) = (file_stem(name), file_stem(to));
    let (from, dest) = (path_of(dir, &old), path_of(dir, &new));
    // "town" to "Town" is the same file for Windows
    if old != new && dest.exists() && old.to_lowercase() != new.to_lowercase() {
        return ProjectReply { exists: true, name: Some(new), ..Default::default() };
    }
    fs::rename(from, dest).map_or_else(failed, |_| done(&new))
}

/// Moved into "Deleted", from where the user can fetch it back.
fn remove_in(dir: &Path, name: &str) -> ProjectReply {
    let stem = file_stem(name);
    let bin = dir.join("Deleted");
    let mut dest = path_of(&bin, &stem);
    let mut n = 1;
    while dest.exists() {
        n += 1;
        dest = path_of(&bin, &format!("{stem} ({n})"));
    }
    fs::create_dir_all(&bin).and_then(|_| fs::rename(path_of(dir, &stem), dest)).map_or_else(failed, |_| done(&stem))
}

// --- Which folder ---
fn setting_file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path().app_config_dir().map(|d| d.join("projects_folder.txt")).map_err(|e| e.to_string())
}
fn folder(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let chosen = setting_file(app).ok().and_then(|f| fs::read_to_string(f).ok()).map(|s| PathBuf::from(s.trim()));
    if let Some(dir) = chosen.filter(|d| d.is_absolute()) {
        return Ok(dir);
    }
    app.path().document_dir().map(|d| d.join("WaterLite Projects")).map_err(|e| e.to_string())
}

/// Disk work away from the thread that draws the window.
async fn off_thread<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| e.to_string())
}
async fn in_folder(app: tauri::AppHandle, work: impl FnOnce(&Path) -> ProjectReply + Send + 'static) -> ProjectReply {
    match folder(&app) {
        Ok(dir) => off_thread(move || work(&dir)).await.unwrap_or_else(failed),
        Err(e) => failed(e),
    }
}

#[tauri::command]
pub async fn list_projects(app: tauri::AppHandle) -> ProjectList {
    let dir = match folder(&app) {
        Ok(d) => d,
        Err(e) => return ProjectList { folder: String::new(), projects: vec![], error: Some(e) },
    };
    let shown = dir.to_string_lossy().to_string();
    // Only the folder WaterLite makes itself is made here: a chosen one that is missing may be a drive that is not plugged in
    let listed = off_thread(move || {
        if dir.ends_with("WaterLite Projects") {
            fs::create_dir_all(&dir)?;
        }
        list_in(&dir)
    })
    .await;
    match listed {
        Ok(Ok(projects)) => ProjectList { folder: shown, projects, error: None },
        Ok(Err(e)) => ProjectList { folder: shown, projects: vec![], error: Some(e.to_string()) },
        Err(e) => ProjectList { folder: shown, projects: vec![], error: Some(e) },
    }
}
#[tauri::command]
pub async fn save_project(app: tauri::AppHandle, name: String, text: String, overwrite: bool, saved_at_ms: Option<u64>) -> ProjectReply {
    in_folder(app, move |dir| save_in(dir, &name, &text, overwrite, saved_at_ms)).await
}
#[tauri::command]
pub async fn read_project(app: tauri::AppHandle, name: String) -> ProjectReply {
    in_folder(app, move |dir| read_in(dir, &name)).await
}
#[tauri::command]
pub async fn rename_project(app: tauri::AppHandle, name: String, to: String) -> ProjectReply {
    in_folder(app, move |dir| rename_in(dir, &name, &to)).await
}
#[tauri::command]
pub async fn remove_project(app: tauri::AppHandle, name: String) -> ProjectReply {
    in_folder(app, move |dir| remove_in(dir, &name)).await
}

/// Let the user pick the folder. ok is false without an error when the window was closed without a choice.
#[tauri::command]
pub async fn choose_projects_folder(app: tauri::AppHandle, window: tauri::WebviewWindow) -> ProjectReply {
    let mut dialog = rfd::AsyncFileDialog::new().set_parent(&window);
    if let Some(now) = folder(&app).ok().filter(|d| d.is_dir()) {
        dialog = dialog.set_directory(now);
    }
    let Some(picked) = dialog.pick_folder().await else { return ProjectReply::default() };
    let shown = picked.path().to_string_lossy().to_string();
    let file = match setting_file(&app) {
        Ok(f) => f,
        Err(e) => return failed(e),
    };
    let saved = file.parent().map_or(Ok(()), fs::create_dir_all).and_then(|_| write_whole(&file, shown.as_bytes()));
    saved.map_or_else(failed, |_| done(&shown))
}

#[tauri::command]
pub fn open_projects_folder(app: tauri::AppHandle) -> ProjectReply {
    let dir = match folder(&app) {
        Ok(d) if d.is_dir() => d,
        Ok(d) => return failed(format!("{} is not there", d.display())),
        Err(e) => return failed(e),
    };
    #[cfg(target_os = "windows")]
    let started = std::process::Command::new(super::system32("rundll32.exe")).arg("url.dll,FileProtocolHandler").arg(&dir).spawn();
    #[cfg(target_os = "macos")]
    let started = std::process::Command::new("open").arg(&dir).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let started = std::process::Command::new("xdg-open").arg(&dir).spawn();
    started.map_or_else(failed, |_| done(&dir.to_string_lossy()))
}

// --- Unsaved work ---
// Each running window has its own copy "<id>.json" and holds "<id>.lock" locked. The lock goes with the process, however it
// ends, so a copy whose lock can be taken belongs to a window that is no more.
struct OwnCopy {
    path: PathBuf,
    _lock: File,
}
static OWN_COPY: OnceLock<Mutex<Option<OwnCopy>>> = OnceLock::new();

fn own_copy(dir: &Path) -> std::io::Result<OwnCopy> {
    fs::create_dir_all(dir)?;
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis());
    let id = format!("{now}_{}", std::process::id());
    let lock = File::create(dir.join(format!("{id}.lock")))?;
    lock.try_lock().map_err(std::io::Error::from)?;
    Ok(OwnCopy { path: dir.join(format!("{id}.json")), _lock: lock })
}
fn is_abandoned(json: &Path) -> bool {
    match File::options().write(true).open(json.with_extension("lock")) {
        Ok(f) => f.try_lock().is_ok(),
        Err(e) => e.kind() == std::io::ErrorKind::NotFound,
    }
}
/// The newest copy left by a window that is no more: its id and its text.
fn abandoned_in(dir: &Path) -> Option<(String, String)> {
    // Locks of windows that closed with nothing unsaved
    for lock in fs::read_dir(dir).ok()?.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "lock")) {
        let json = lock.with_extension("json");
        if !json.exists() && is_abandoned(&json) {
            let _ = fs::remove_file(lock);
        }
    }
    let mut found: Vec<(SystemTime, PathBuf)> = fs::read_dir(dir).ok()?.flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
        .collect();
    found.sort();
    found.into_iter().rev().filter(|(_, p)| is_abandoned(p)).find_map(|(_, p)| {
        Some((p.file_stem()?.to_string_lossy().to_string(), fs::read_to_string(&p).ok()?))
    })
}
fn forget_in(dir: &Path, id: &str) -> bool {
    let plain = !id.is_empty() && id.chars().all(|c| c.is_ascii_digit() || c == '_');
    let json = dir.join(format!("{id}.json"));
    if !plain || !is_abandoned(&json) {
        return false;
    }
    let _ = fs::remove_file(json.with_extension("lock"));
    fs::remove_file(json).is_ok()
}
fn unsaved_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map(|d| d.join("unsaved_work")).map_err(|e| e.to_string())
}

/// Keep a copy of the open work; no text: nothing is unsaved, remove the copy.
#[tauri::command]
pub async fn keep_unsaved_work(app: tauri::AppHandle, text: Option<String>) -> ProjectReply {
    let dir = match unsaved_dir(&app) {
        Ok(d) => d,
        Err(e) => return failed(e),
    };
    off_thread(move || {
        let mut own = OWN_COPY.get_or_init(|| Mutex::new(None)).lock().unwrap_or_else(|e| e.into_inner());
        let Some(text) = text else {
            if let Some(o) = own.as_ref() {
                if o.path.exists() {
                    return fs::remove_file(&o.path).map_or_else(failed, |_| done(""));
                }
            }
            return done("");
        };
        if own.is_none() {
            match own_copy(&dir) {
                Ok(o) => *own = Some(o),
                Err(e) => return failed(e),
            }
        }
        write_whole(&own.as_ref().unwrap().path, text.as_bytes()).map_or_else(failed, |_| done(""))
    })
    .await
    .unwrap_or_else(failed)
}
#[tauri::command]
pub async fn find_unsaved_work(app: tauri::AppHandle) -> ProjectReply {
    let Ok(dir) = unsaved_dir(&app) else { return ProjectReply::default() };
    match off_thread(move || abandoned_in(&dir)).await {
        Ok(Some((id, text))) => ProjectReply { text: Some(text), ..done(&id) },
        _ => ProjectReply::default(),
    }
}
#[tauri::command]
pub async fn forget_unsaved_work(app: tauri::AppHandle, id: String) -> bool {
    let Ok(dir) = unsaved_dir(&app) else { return false };
    off_thread(move || forget_in(&dir, &id)).await.unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("wl_projects_{name}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn a_project_is_saved_listed_renamed_and_removed() {
        let d = temp("life");
        let text = r#"{"waterliteModule":"sewer","nodes":[]}"#;
        assert!(save_in(&d, "वाराणसी ज़ोन 1/2", text, false, Some(1_700_000_000_000)).ok);
        assert_eq!(list_in(&d).unwrap(), vec![ProjectEntry { name: "वाराणसी ज़ोन 1_2".into(), module: "sewer".into(), saved_at_ms: 1_700_000_000_000 }]);
        let again = save_in(&d, "वाराणसी ज़ोन 1/2", "{}", false, None);
        assert!(again.exists && !again.ok, "never replaced without being told to");
        assert_eq!(read_in(&d, "वाराणसी ज़ोन 1_2").text.unwrap(), text);
        assert!(save_in(&d, "वाराणसी ज़ोन 1/2", "{}", true, None).ok);
        assert_eq!(read_in(&d.join("Backup"), "वाराणसी ज़ोन 1_2").text.unwrap(), text, "the version before");
        assert!(save_in(&d, "B", "{}", false, None).ok);
        assert!(rename_in(&d, "B", "वाराणसी ज़ोन 1_2").exists);
        assert!(rename_in(&d, "B", "b").ok && rename_in(&d, "b", "C v1.2").ok);
        assert!(remove_in(&d, "C v1.2").ok && save_in(&d, "C v1.2", "{}", false, None).ok && remove_in(&d, "C v1.2").ok);
        assert_eq!(list_in(&d.join("Deleted")).unwrap().len(), 2, "both can be fetched back");
        assert_eq!(list_in(&d).unwrap().len(), 1);
        assert!(!fs::read_dir(&d).unwrap().flatten().any(|e| e.file_name().to_string_lossy().ends_with(".part")));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_name_never_leaves_the_folder() {
        for bad in ["..\\..\\x", "../../x", "C:\\x", "\\\\server\\share\\x", "CON", "..", "", "x\0y", "a. "] {
            let p = path_of(Path::new("D:\\p"), &file_stem(bad));
            assert_eq!(p.parent().unwrap(), Path::new("D:\\p"), "{bad}");
            assert!(p.to_string_lossy().ends_with(EXT));
        }
    }

    #[test]
    fn unsaved_work_is_found_only_when_its_window_is_gone() {
        let d = temp("unsaved");
        let own = own_copy(&d).unwrap();
        write_whole(&own.path, b"work").unwrap();
        let id = own.path.file_stem().unwrap().to_string_lossy().to_string();
        let idle = own_copy(&d.join("idle")).unwrap();
        assert!(abandoned_in(&d.join("idle")).is_none() && fs::read_dir(d.join("idle")).unwrap().count() == 1, "in use");
        drop(idle);
        assert!(abandoned_in(&d.join("idle")).is_none() && fs::read_dir(d.join("idle")).unwrap().count() == 0);
        assert!(abandoned_in(&d).is_none() && !forget_in(&d, &id), "the window is still open");
        drop(own);
        assert_eq!(abandoned_in(&d), Some((id.clone(), "work".into())));
        assert!(!forget_in(&d, "../x") && forget_in(&d, &id) && abandoned_in(&d).is_none());
        let _ = fs::remove_dir_all(&d);
    }
}
