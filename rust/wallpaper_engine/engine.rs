use serde::Serialize;
use serde_json::{json, Value};
use std::{
    fs,
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{self, Command},
    thread,
    time::{Duration, Instant},
};
use windows::{
    core::{w, Owned, HSTRING, PWSTR},
    Win32::{
        Foundation::{HWND, WAIT_TIMEOUT},
        System::{
            Com::{CoCreateInstance, CLSCTX_INPROC_SERVER},
            Diagnostics::ToolHelp::{
                CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
                TH32CS_SNAPPROCESS,
            },
            RemoteDesktop::ProcessIdToSessionId,
            Threading::{
                OpenProcess, QueryFullProcessImageNameW, WaitForSingleObject, PROCESS_NAME_WIN32,
                PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
            },
        },
        UI::{
            Shell::{ITaskbarList, TaskbarList},
            WindowsAndMessaging::*,
        },
    },
};

struct Engine {
    pid: u32,
    executable: PathBuf,
    workshop: PathBuf,
}

impl Engine {
    // Only talk to an already running Steam installation in our Windows session.
    // The WebView never supplies an executable, filesystem path or window handle.
    fn running() -> Option<Self> {
        unsafe {
            let mut session = 0;
            ProcessIdToSessionId(process::id(), &mut session).ok()?;
            let snapshot = Owned::new(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0).ok()?);
            let mut entry = PROCESSENTRY32W {
                dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
                ..Default::default()
            };
            Process32FirstW(*snapshot, &mut entry).ok()?;
            loop {
                let name = &entry.szExeFile;
                let length = name.iter().position(|&c| c == 0).unwrap_or(name.len());
                let name = String::from_utf16_lossy(&name[..length]);
                let pid = entry.th32ProcessID;
                let mut other_session = 0;
                if (name.eq_ignore_ascii_case("wallpaper64.exe")
                    || name.eq_ignore_ascii_case("wallpaper32.exe"))
                    && ProcessIdToSessionId(pid, &mut other_session).is_ok()
                    && session == other_session
                {
                    if let Some(engine) = Self::from_pid(pid) {
                        return Some(engine);
                    }
                }
                Process32NextW(*snapshot, &mut entry).ok()?;
            }
        }
    }

    fn from_pid(pid: u32) -> Option<Self> {
        let mut path = [0u16; 32768];
        let mut length = path.len() as u32;
        unsafe {
            let handle = Owned::new(
                OpenProcess(
                    PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
                    false,
                    pid,
                )
                .ok()?,
            );
            if WaitForSingleObject(*handle, 0) != WAIT_TIMEOUT {
                return None;
            }
            QueryFullProcessImageNameW(
                *handle,
                PROCESS_NAME_WIN32,
                PWSTR(path.as_mut_ptr()),
                &mut length,
            )
            .ok()?;
        }
        let executable = PathBuf::from(String::from_utf16_lossy(&path[..length as usize]));
        let directory = executable.parent()?;
        if !directory
            .to_str()?
            .to_ascii_lowercase()
            .ends_with(r"\steamapps\common\wallpaper_engine")
        {
            return None;
        }
        let workshop = directory
            .parent()?
            .parent()?
            .join("workshop/content/431960");
        Some(Self {
            pid,
            executable,
            workshop,
        })
    }

    fn control(&self, action: &str) -> Command {
        let mut command = Command::new(&self.executable);
        if let Some(directory) = self.executable.parent() {
            command.current_dir(directory);
        }
        command.args(["-control", action]);
        command
    }
}

#[derive(Serialize)]
struct Scene {
    id: String,
    title: String,
    #[serde(skip)]
    properties: Value,
}

pub(super) fn valid_id(id: &str) -> bool {
    (1..=20).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_digit())
}

fn scene(root: &Path, id: &str) -> Option<Scene> {
    if !valid_id(id) {
        return None;
    }
    let dir = root.join(id);
    let package = dir.join("scene.pkg");
    let project = dir.join("project.json");
    if !fs::symlink_metadata(&dir).ok()?.is_dir()
        || !fs::symlink_metadata(&package).ok()?.is_file()
        || !fs::symlink_metadata(&project).ok()?.is_file()
        || project.metadata().ok()?.len() > 2 * 1024 * 1024
    {
        return None;
    }
    let text = fs::read_to_string(project).ok()?;
    let mut data: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()?;
    if !data["type"].as_str()?.eq_ignore_ascii_case("scene")
        || !data["file"].as_str()?.eq_ignore_ascii_case("scene.json")
    {
        return None;
    }
    let title = data["title"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(id);
    Some(Scene {
        id: id.into(),
        title: title.chars().take(120).collect(),
        properties: data
            .get_mut("general")
            .and_then(|v| v.get_mut("properties"))
            .map(Value::take)
            .unwrap_or_default(),
    })
}

pub(super) fn properties(id: &str) -> Option<Value> {
    let engine = Engine::running()?;
    Some(scene(&engine.workshop, id)?.properties)
}

pub(super) fn list() -> Value {
    let engine = Engine::running();
    catalog(engine.as_ref().map(|engine| engine.workshop.as_path()))
}

fn catalog(workshop: Option<&Path>) -> Value {
    let Some(workshop) = workshop else {
        return json!({"available": false, "scenes": []});
    };
    let mut scenes = Vec::new();
    if let Ok(entries) = fs::read_dir(workshop) {
        for entry in entries.flatten() {
            if let Some(item) = scene(workshop, &entry.file_name().to_string_lossy()) {
                scenes.push(item);
            }
        }
    }
    scenes.sort_by_cached_key(|scene| scene.title.to_lowercase());
    json!({"available": true, "scenes": scenes})
}

pub(super) fn capture_window(token: &str) -> Option<HWND> {
    let (pid, nonce) = token.strip_prefix("UniqueLauncher-")?.split_once('-')?;
    pid.parse::<u32>().ok()?;
    nonce.parse::<u128>().ok()?;
    find_window(Engine::running()?.pid, &HSTRING::from(token))
}

fn find_window(engine_pid: u32, name: &HSTRING) -> Option<HWND> {
    unsafe {
        let hwnd = FindWindowW(w!("WPEOverlappedWallpaper"), name).ok()?;
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        (pid == engine_pid).then_some(hwnd)
    }
}

pub(super) struct Popout {
    engine: Engine,
    name: HSTRING,
    package: PathBuf,
    definitions: Value,
    applied: Value,
    pub hwnd: HWND,
}

impl Popout {
    pub fn open(id: &str, name: &str, economy: bool) -> Result<Self, &'static str> {
        let engine = Engine::running().ok_or("unavailable")?;
        let definitions = scene(&engine.workshop, id).ok_or("missing")?.properties;
        let package = engine.workshop.join(id).join("scene.pkg");
        engine
            .control("openWallpaper")
            .arg("-file")
            .arg(&package)
            .args([
                "-playInWindow",
                name,
                "-width",
                "160",
                "-height",
                "90",
                "-x",
                "0",
                "-y",
                "0",
                "-borderless",
            ])
            .spawn()
            .map_err(|_| "unavailable")?;

        let mut window = Self {
            engine,
            name: HSTRING::from(name),
            package,
            definitions,
            applied: Value::Null,
            hwnd: HWND::default(),
        };
        // The CLI hands off to the running engine. Even after cancellation, wait for
        // our specific pop-out so a late window gets closed by Drop as well.
        let deadline = Instant::now() + Duration::from_secs(8);
        while Instant::now() < deadline {
            if let Some(hwnd) = window
                .find()
                .filter(|&h| unsafe { IsWindowVisible(h).as_bool() })
            {
                window.hwnd = hwnd;
                window.prepare(economy).map_err(super::capture_error)?;
                return Ok(window);
            }
            thread::sleep(Duration::from_millis(25));
        }
        eprintln!("Wallpaper Engine: timed out waiting for the pop-out");
        Err("capture")
    }

    fn find(&self) -> Option<HWND> {
        find_window(self.engine.pid, &self.name)
    }

    pub fn apply(&mut self, settings: &Value) -> Result<(), &'static str> {
        let values = super::properties::validated(&self.definitions, settings, &self.applied);
        if self.applied == values {
            return Ok(());
        }
        if self.find() != Some(self.hwnd) {
            return Err("closed");
        }
        let argument = super::properties::argument(&values)?;
        self.engine
            .control("applyProperties")
            .arg("-location")
            .arg(self.name.to_os_string())
            .arg("-properties")
            .raw_arg(argument)
            .spawn()
            .map_err(|_| "properties")?;
        self.applied = values;
        Ok(())
    }

    fn prepare(&self, economy: bool) -> windows::core::Result<()> {
        unsafe {
            // Moving it off-screen, minimizing or using WS_EX_TOOLWINDOW stops WGC.
            // A transparent, click-through window behind the UI keeps rendering.
            let style = GetWindowLongW(self.hwnd, GWL_EXSTYLE);
            SetWindowLongW(
                self.hwnd,
                GWL_EXSTYLE,
                style | (WS_EX_LAYERED | WS_EX_TRANSPARENT).0 as i32,
            );
            SetLayeredWindowAttributes(self.hwnd, Default::default(), 0, LWA_ALPHA)?;
            SetWindowPos(
                self.hwnd,
                Some(HWND_BOTTOM),
                32,
                32,
                if economy { 960 } else { 1280 },
                if economy { 540 } else { 720 },
                SWP_NOACTIVATE | SWP_FRAMECHANGED,
            )?;
        }
        Ok(())
    }

    pub fn hide_taskbar_tab(&self) {
        // DeleteTab before CreateForWindow would make WGC reject the window.
        unsafe {
            if let Ok(taskbar) =
                CoCreateInstance::<_, ITaskbarList>(&TaskbarList, None, CLSCTX_INPROC_SERVER)
            {
                let _ = taskbar.HrInit().and_then(|_| taskbar.DeleteTab(self.hwnd));
            }
        }
    }

    pub fn check(&self) -> Result<(), &'static str> {
        if self.find() != Some(self.hwnd) {
            return Err("capture");
        }
        if !self.package.is_file() || !self.package.with_file_name("project.json").is_file() {
            return Err("missing");
        }
        Ok(())
    }
}

impl Drop for Popout {
    fn drop(&mut self) {
        if let Some(hwnd) = self.find() {
            if (self.hwnd.is_invalid() || self.hwnd == hwnd)
                && unsafe {
                    PostMessageW(Some(hwnd), WM_CLOSE, Default::default(), Default::default())
                }
                .is_ok()
            {
                return;
            }
        } else if !self.hwnd.is_invalid() {
            return;
        }
        // Only a named location is safe here; an unqualified close affects the desktop.
        if Engine::from_pid(self.engine.pid).is_some_and(|e| e.executable == self.engine.executable)
        {
            let _ = self
                .engine
                .control("closeWallpaper")
                .arg("-location")
                .arg(self.name.to_os_string())
                .spawn();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_workshop_ids_can_reach_the_filesystem() {
        assert!(valid_id("1271550451"));
        for id in [
            "",
            "..",
            "12/34",
            "5\\scene.pkg",
            "-control",
            "123456789012345678901",
            "٤",
        ] {
            assert!(!valid_id(id), "{id}");
        }
        assert_eq!(catalog(None), json!({"available": false, "scenes": []}));
    }

    #[test]
    fn catalog_excludes_web_projects_and_disappearing_packages() {
        let root = std::env::temp_dir().join(format!("unique-workshop-test-{}", process::id()));
        fs::create_dir(&root).unwrap();
        let folder = root.join("123");
        fs::create_dir(&folder).unwrap();
        let metadata = folder.join("project.json");
        let package = folder.join("scene.pkg");
        fs::write(&package, b"test").unwrap();
        for invalid in [
            r#"{"type":"web","file":"index.html"}"#,
            r#"{"type":"scene","file":"index.html"}"#,
            r#"{"type":"video","file":"scene.json"}"#,
            "{",
        ] {
            fs::write(&metadata, invalid).unwrap();
            assert!(scene(&root, "123").is_none());
        }
        fs::write(
            &metadata,
            "\u{feff}{\"type\":\"Scene\",\"file\":\"scene.json\",\"title\":\" Winter \"}",
        )
        .unwrap();
        assert_eq!(
            catalog(Some(&root)),
            json!({"available": true, "scenes": [{"id":"123", "title":"Winter"}]})
        );
        fs::remove_file(&package).unwrap();
        assert!(scene(&root, "123").is_none());
        fs::remove_file(metadata).unwrap();
        fs::remove_dir(folder).unwrap();
        fs::remove_dir(root).unwrap();
    }
}
