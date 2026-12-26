// Legacy WebView2 hosts cannot veto WM_CLOSE. Fail closed if we cannot
// account for the packaged backend or it has any child (including a game).
use std::{ffi::OsString, os::windows::ffi::OsStringExt, path::Path};
type Handle = isize;

#[repr(C)]
struct Entry {
    size: u32,
    usage: u32,
    pid: u32,
    heap: usize,
    module: u32,
    threads: u32,
    parent: u32,
    priority: i32,
    flags: u32,
    name: [u16; 260],
}
#[link(name = "kernel32")]
extern "system" {
    fn GetSystemDirectoryW(path: *mut u16, size: u32) -> u32;
    fn CreateToolhelp32Snapshot(flags: u32, pid: u32) -> Handle;
    fn Process32FirstW(snapshot: Handle, entry: *mut Entry) -> i32;
    fn Process32NextW(snapshot: Handle, entry: *mut Entry) -> i32;
    fn OpenProcess(access: u32, inherit: i32, pid: u32) -> Handle;
    fn QueryFullProcessImageNameW(
        process: Handle,
        flags: u32,
        name: *mut u16,
        length: *mut u32,
    ) -> i32;
    fn CloseHandle(handle: Handle) -> i32;
}
struct Owned(Handle);
impl Drop for Owned {
    fn drop(&mut self) {
        unsafe {
            CloseHandle(self.0);
        }
    }
}
fn image(pid: u32) -> Option<OsString> {
    unsafe {
        let handle = Owned(OpenProcess(0x1000, 0, pid));
        if handle.0 == 0 {
            return None;
        }
        let mut buf = vec![0u16; 32768];
        let mut len = buf.len() as u32;
        if QueryFullProcessImageNameW(handle.0, 0, buf.as_mut_ptr(), &mut len) == 0 {
            return None;
        }
        Some(OsString::from_wide(&buf[..len as usize]))
    }
}
pub fn idle(root: &Path, pid: u32) -> Option<()> {
    if Path::new(&image(pid)?) != root.join("UNIQUE LAUNCHER.exe") {
        return None;
    }
    let mut tree = Vec::new();
    unsafe {
        let snap = Owned(CreateToolhelp32Snapshot(2, 0));
        if snap.0 == -1 {
            return None;
        }
        let mut item: Entry = std::mem::zeroed();
        item.size = std::mem::size_of::<Entry>() as u32;
        if Process32FirstW(snap.0, &mut item) == 0 {
            return None;
        }
        loop {
            tree.push((item.pid, item.parent));
            if Process32NextW(snap.0, &mut item) == 0 {
                if std::io::Error::last_os_error().raw_os_error() != Some(18) {
                    return None;
                }
                break;
            }
        }
    }
    let mut backend = None;
    for &(child, parent) in &tree {
        if parent != pid {
            continue;
        }
        let exe = image(child)?;
        let path = Path::new(&exe);
        if path == root.join("node/node.exe") && backend.is_none() {
            backend = Some(child);
        } else if !path.file_name()?.eq_ignore_ascii_case("msedgewebview2.exe") {
            return None;
        }
    }
    let node = backend?;
    let mut buf = [0u16; 1024];
    let n = unsafe { GetSystemDirectoryW(buf.as_mut_ptr(), buf.len() as u32) } as usize;
    if n == 0 || n >= buf.len() {
        return None;
    }
    let console = Path::new(&OsString::from_wide(&buf[..n])).join("conhost.exe");
    for &(child, parent) in &tree {
        if parent == node
            && (!image(child)?.eq_ignore_ascii_case(console.as_os_str())
                || tree.iter().any(|&(_, p)| p == child))
        {
            return None;
        }
    }
    Some(())
}
