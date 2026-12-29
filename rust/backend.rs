use crate::{protocol, HostEvent};
use serde_json::Value;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::{
    env, fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{sync_channel, SyncSender},
        Arc,
    },
    thread,
};
use tao::event_loop::EventLoopProxy;

#[cfg(target_os = "macos")]
pub fn project_root() -> Result<PathBuf, String> {
    let exe = env::current_exe().map_err(|e| e.to_string())?;
    let contents = exe.parent().and_then(Path::parent).ok_or("Invalid application bundle")?;
    let root = contents.join("Resources/app");
    for name in ["main.js","renderer/index.html","webview2/node-backend.js","lib/launcher-core.node"] {
        if !root.join(name).is_file() { return Err(format!("Missing bundle resource {name}")); }
    }
    Ok(root)
}

#[cfg(target_os = "macos")]
fn node(root: &Path) -> Result<PathBuf, String> {
    let path = root.parent().and_then(Path::parent).ok_or("Missing Contents")?.join("MacOS/node");
    path.is_file().then_some(path).ok_or_else(|| "Missing bundled Node".into())
}

#[cfg(not(target_os = "macos"))]
pub fn project_root() -> Result<PathBuf, String> {
    #[cfg(target_os = "linux")]
    {
        let exe = env::current_exe().map_err(|e| e.to_string())?;
        let installed = Path::new("/usr/lib/unique-launcher");
        if exe.parent() == Some(installed) {
            for name in ["main.js", "node/node", "renderer/index.html", "lib/launcher-core.node"] {
                if !installed.join(name).is_file() {
                    return Err(format!("Incomplete Linux package: missing {name}"));
                }
            }
            return Ok(installed.to_path_buf());
        }
    }
    let mut candidates = Vec::new();
    if let Some(root) = env::var_os("UNIQUE_WEBVIEW2_ROOT") {
        candidates.push(PathBuf::from(root));
    }
    if let Ok(exe) = env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.extend(dir.ancestors().map(Path::to_path_buf));
        }
    }
    if let Ok(cwd) = env::current_dir() {
        candidates.push(cwd);
    }
    candidates
        .into_iter()
        .find(|dir| dir.join("main.js").is_file() && dir.join("renderer/index.html").is_file())
        .ok_or_else(|| "Launcher resources (main.js, renderer/index.html) were not found.".into())
}

#[cfg(windows)]
fn node(root: &Path) -> Result<PathBuf, String> {
    let mut candidates = Vec::new();
    if let Some(path) = env::var_os("UNIQUE_NODE_PATH") {
        candidates.push(PathBuf::from(path));
    }
    candidates.push(root.join("node/node.exe"));
    if let Some(paths) = env::var_os("PATH") {
        candidates.extend(env::split_paths(&paths).map(|p| p.join("node.exe")));
    }
    candidates
        .into_iter()
        .find(|path| path.is_file())
        .ok_or_else(|| "node.exe was not found. Install Node.js or set UNIQUE_NODE_PATH.".into())
}

#[cfg(target_os = "linux")]
fn node(root: &Path) -> Result<PathBuf, String> {
    let bundled = root.join("node/node");
    if bundled.is_file() { return Ok(bundled); }
    Ok(PathBuf::from("node"))
}

pub struct Backend {
    child: Child,
    input: SyncSender<Vec<u8>>,
    pub ready: Arc<AtomicBool>,
    pub migrating: Arc<AtomicBool>,
    #[cfg(windows)]
    _job: crate::native::ProcessJob,
}

impl Backend {
    pub fn start(root: &Path, proxy: EventLoopProxy<HostEvent>) -> Result<Self, String> {
        // Diagnostics must not prevent startup on a read-only installation.
        #[cfg(any(target_os = "linux",target_os = "macos"))]
        let log: Option<fs::File> = None;
        #[cfg(windows)]
        let log = [root.join("logs"), crate::native::data_dir().join("logs")]
            .into_iter()
            .find_map(|dir| {
                fs::create_dir_all(&dir).ok()?;
                fs::File::create(dir.join("rust-backend.log")).ok()
            });
        let mut command = Command::new(node(root)?);
        #[cfg(target_os = "macos")]
        {
            let home = env::var_os("HOME").map(PathBuf::from).filter(|p|p.is_absolute()).ok_or("Missing home")?;
            command.env("APPDATA",home.join("Library/Application Support/UNIQUE Guest Preview"))
                .env_remove("NODE_OPTIONS").env_remove("NODE_PATH").env_remove("NODE_EXTRA_CA_CERTS");
        }
        #[cfg(target_os = "linux")]
        {
            let data = env::var_os("XDG_DATA_HOME").map(PathBuf::from)
                .filter(|p| p.is_absolute())
                .or_else(|| env::var_os("HOME").map(PathBuf::from)
                    .filter(|p| p.is_absolute()).map(|p| p.join(".local/share")))
                .ok_or("Missing home directory")?;
            command.env("APPDATA", data)
                .env_remove("NODE_OPTIONS")
                .env_remove("NODE_PATH");
        }
        command
            .arg("--optimize-for-size")
            .arg(root.join("webview2/node-backend.js"))
            .current_dir(root)
            .env("UNIQUE_WEBVIEW2_ROOT", root)
            .env("UNIQUE_BACKEND_TRANSPORT", "stdio")
            .env("NODE_USE_SYSTEM_CA", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
        let mut child = command.spawn().map_err(|e| e.to_string())?;
        #[cfg(windows)]
        let job = match crate::native::ProcessJob::new(&child) {
            Ok(job) => job,
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(error);
            }
        };
        let mut stdin = child.stdin.take().ok_or("Missing backend input pipe")?;
        let stdout = child.stdout.take().ok_or("Missing backend output pipe")?;
        let stderr = child.stderr.take().ok_or("Missing backend error pipe")?;
        let ready = Arc::new(AtomicBool::new(false));
        let migrating = Arc::new(AtomicBool::new(false));
        let ready_reader = ready.clone();
        let migration_reader = migrating.clone();
        let (input, requests) = sync_channel::<Vec<u8>>(128);
        let writer_proxy = proxy.clone();
        thread::spawn(move || {
            for message in requests {
                if stdin
                    .write_all(&message)
                    .and_then(|_| stdin.write_all(b"\n"))
                    .and_then(|_| stdin.flush())
                    .is_err()
                {
                    let _ = writer_proxy.send_event(HostEvent::BackendStopped);
                    return;
                }
            }
        });
        thread::spawn(move || {
            let mut log = log;
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                #[cfg(target_os = "linux")]
                if line.starts_with("UNIQUE_LINUX:") { eprintln!("{line}"); }
                if let Some(file) = &mut log {
                    let _ = writeln!(file, "{line}");
                }
            }
        });
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if line == "UNIQUE_STORAGE_COPY_START" {
                    migration_reader.store(true, Ordering::Release);
                }
                if line == "UNIQUE_STORAGE_COPY_END" {
                    migration_reader.store(false, Ordering::Release);
                }
                if let Some(message) = protocol::decode(&line) {
                    if message["type"] == "ready" {
                        ready_reader.store(true, Ordering::Release);
                    }
                    if proxy.send_event(HostEvent::Message(message)).is_err() {
                        return;
                    }
                }
            }
            let _ = proxy.send_event(HostEvent::BackendStopped);
        });
        Ok(Self {
            child,
            input,
            ready,
            migrating,
            #[cfg(windows)]
            _job: job,
        })
    }

    pub fn invoke(&mut self, message: &Value) -> Result<(), String> {
        let bytes = serde_json::to_vec(message).map_err(|e| e.to_string())?;
        if bytes.len() > 50 * 1024 * 1024 {
            return Err("Request body is too large.".into());
        }
        self.input.try_send(bytes).map_err(|e| e.to_string())
    }
}

impl Drop for Backend {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
