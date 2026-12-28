//! The two programs: water and sewer. They stand side by side in one folder and hand work over to each other.
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::OnceLock;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::Manager;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum App {
    Water,
    Sewer,
}
static THIS: OnceLock<App> = OnceLock::new();

/// After an update the installer can start the water program only; with this switch it starts the sewer program instead.
pub(crate) const START_SEWER: &str = "--sewer";
const HANDOVER: &str = "--handover";
/// A slow PC needs a while for the first window; a program that is broken ends sooner than this.
const TAKEN_LIMIT: Duration = Duration::from_secs(25);

impl App {
    pub(crate) fn other(self) -> App {
        if self == App::Water { App::Sewer } else { App::Water }
    }
    pub(crate) fn page(self) -> &'static str {
        if self == App::Water { "index.html" } else { "sewer.html" }
    }
    fn exe(self) -> &'static str {
        if self == App::Water { "waterlite.exe" } else { "waterlite-sewer.exe" }
    }
    /// Where this program stands: beside the running one.
    fn path(self) -> Option<PathBuf> {
        let path = std::env::current_exe().ok()?.with_file_name(self.exe());
        path.is_file().then_some(path)
    }
}

pub(crate) fn set_this(app: App) {
    let _ = THIS.set(app);
}
pub(crate) fn this() -> App {
    *THIS.get().unwrap_or(&App::Water)
}

/// True when the sewer program was asked for and has been started in place of this one.
pub(crate) fn sewer_started_instead(app: App) -> bool {
    app == App::Water
        && std::env::args().nth(1).as_deref() == Some(START_SEWER)
        && App::Sewer.path().is_some_and(|exe| Command::new(exe).spawn().is_ok())
}

/// Windows does not let the file of a running program be opened for writing.
fn is_running(exe: &Path) -> bool {
    const SHARING_VIOLATION: i32 = 32;
    fs::OpenOptions::new().write(true).open(exe).is_err_and(|e| e.raw_os_error() == Some(SHARING_VIOLATION))
}
pub(crate) fn other_is_running() -> bool {
    this().other().path().is_some_and(|exe| is_running(&exe))
}

// --- Handing over: the note is a file, its name goes to the other program as an argument ---
fn note_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map(|d| d.join("handover")).map_err(|e| e.to_string())
}
fn note_file(dir: &Path, id: &str) -> Option<PathBuf> {
    let plain = !id.is_empty() && id.chars().all(|c| c.is_ascii_digit() || c == '_');
    plain.then(|| dir.join(format!("{id}.json")))
}
fn take_in(dir: &Path, id: &str) -> Option<String> {
    let file = note_file(dir, id)?;
    let text = fs::read_to_string(&file).ok()?;
    fs::remove_file(&file).ok()?;
    Some(text)
}
/// Until the other program has taken the note: from then on its page is there.
fn wait_until_taken(note: &Path, child: &mut Child, limit: Duration) -> Result<(), String> {
    let begun = Instant::now();
    while note.exists() {
        if let Ok(Some(status)) = child.try_wait() {
            return Err(format!("it ended at once ({status})"));
        }
        if begun.elapsed() > limit {
            return Err("it does not answer".into());
        }
        std::thread::sleep(Duration::from_millis(40));
    }
    Ok(())
}
/// Notes no program has taken, such as after a power cut: they can hold a whole network.
pub(crate) fn remove_old_notes(app: &tauri::AppHandle) {
    let Ok(entries) = note_dir(app).and_then(|d| fs::read_dir(d).map_err(|e| e.to_string())) else { return };
    for e in entries.flatten().filter(|e| super::older_than(e, Duration::from_secs(3600))) {
        let _ = fs::remove_file(e.path());
    }
}

#[derive(Serialize)]
pub struct SwitchReply {
    ok: bool,
    /// The other program is not in the folder of this one
    missing: bool,
    error: Option<String>,
}

/// Start the other program and give it the note. ok: it has taken the note, so this one can close.
#[tauri::command]
pub async fn open_other_app(app: tauri::AppHandle, note: String) -> SwitchReply {
    let failed = |missing: bool, error: String| SwitchReply { ok: false, missing, error: Some(error) };
    let Some(exe) = this().other().path() else {
        return failed(true, format!("{} is not there", this().other().exe()));
    };
    let dir = match note_dir(&app) {
        Ok(d) => d,
        Err(e) => return failed(false, e),
    };
    let done = tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis());
        let id = format!("{now}_{}", std::process::id());
        let file = dir.join(format!("{id}.json"));
        fs::create_dir_all(&dir).and_then(|_| fs::write(&file, note)).map_err(|e| e.to_string())?;
        let taken = Command::new(exe)
            .args([HANDOVER, &id])
            .spawn()
            .map_err(|e| e.to_string())
            .and_then(|mut child| {
                wait_until_taken(&file, &mut child, TAKEN_LIMIT).inspect_err(|_| {
                    // Started by this program a moment ago and without a page: nothing of the user's is in it
                    let _ = child.kill();
                })
            });
        if taken.is_err() {
            let _ = fs::remove_file(&file);
        }
        taken
    })
    .await
    .unwrap_or_else(|e| Err(e.to_string()));
    match done {
        Ok(()) => SwitchReply { ok: true, missing: false, error: None },
        Err(e) => failed(false, e),
    }
}

/// What the other program left for this one; read once.
#[tauri::command]
pub async fn take_handover(app: tauri::AppHandle) -> Option<String> {
    let args: Vec<String> = std::env::args().collect();
    let id = args.iter().position(|a| a == HANDOVER).and_then(|i| args.get(i + 1))?;
    take_in(&note_dir(&app).ok()?, id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn quick_child(line: &str) -> Child {
        Command::new(crate::system32("cmd.exe")).args(["/C", line]).stdout(std::process::Stdio::null()).spawn().unwrap()
    }

    #[test]
    fn test_note_is_read_once_and_only_by_a_plain_id() {
        let dir = std::env::temp_dir().join(format!("wl_note_test_{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("12_3.json"), "{\"to\":\"sewer\"}").unwrap();
        assert_eq!(take_in(&dir, "..\\12_3"), None);
        assert_eq!(take_in(&dir, ""), None);
        assert_eq!(take_in(&dir, "12_3").as_deref(), Some("{\"to\":\"sewer\"}"));
        assert_eq!(take_in(&dir, "12_3"), None);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn test_first_program_stays_when_the_other_does_not_take_over() {
        let note = std::env::temp_dir().join(format!("wl_wait_test_{}.json", std::process::id()));
        fs::write(&note, "x").unwrap();
        // Ends without taking the note
        assert!(wait_until_taken(&note, &mut quick_child("exit 3"), Duration::from_secs(20)).unwrap_err().contains("ended"));
        // Runs on without taking it
        let mut slow = quick_child("ping -n 20 127.0.0.1");
        assert!(wait_until_taken(&note, &mut slow, Duration::from_millis(200)).is_err());
        // Takes it
        fs::remove_file(&note).unwrap();
        assert!(wait_until_taken(&note, &mut slow, Duration::from_secs(5)).is_ok());
        let _ = slow.kill();
    }

    #[test]
    fn test_running_program_is_seen() {
        assert!(is_running(&std::env::current_exe().unwrap()));
        let file = std::env::temp_dir().join(format!("wl_run_test_{}.exe", std::process::id()));
        fs::write(&file, "x").unwrap();
        assert!(!is_running(&file));
        fs::remove_file(file).unwrap();
        assert_eq!((App::Water.other(), App::Sewer.other()), (App::Sewer, App::Water));
        assert_ne!(App::Water.page(), App::Sewer.page());
    }
}
