//! Built by build-installer.ps1 for the NSIS temporary directory.
#![windows_subsystem = "windows"]
use std::{
    env, fs, io,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

fn plain(path: &Path) -> io::Result<bool> {
    let meta = match path.symlink_metadata() {
        Ok(m) => m,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(e),
    };
    use std::os::windows::fs::MetadataExt;
    if meta.file_attributes() & 0x400 != 0 {
        return Err(io::Error::other("reparse point"));
    }
    Ok(true)
}

fn prepare(
    source: &Path,
    root: &Path,
    stage: &Path,
    backup: &Path,
    rel: &Path,
    files: &mut Vec<PathBuf>,
) -> io::Result<()> {
    for item in fs::read_dir(source.join(rel))? {
        let item = item?;
        let next = rel.join(item.file_name());
        let target = root.join(&next);
        let exists = plain(&target)?;
        plain(&item.path())?;
        if item.file_type()?.is_dir() {
            for dir in [stage, backup] {
                fs::create_dir(dir.join(&next))?;
            }
            if !exists {
                fs::create_dir(&target)?;
            }
            if !target.is_dir() {
                return Err(io::Error::other("directory conflict"));
            }
            prepare(source, root, stage, backup, &next, files)?;
        } else {
            if exists && !target.is_file() {
                return Err(io::Error::other("file conflict"));
            }
            fs::copy(item.path(), stage.join(&next))?;
            files.push(next);
        }
    }
    Ok(())
}

fn install(source: &Path, root: &Path, fail: Option<usize>) -> io::Result<()> {
    if !plain(root)? || !plain(source)? || !source.join("UNIQUE LAUNCHER.exe").is_file() {
        return Err(io::Error::other("invalid payload"));
    }
    let id = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let work = root.join(format!(".unique-update-{id}"));
    fs::create_dir(&work)?;
    let stage = work.join("incoming");
    let backup = work.join("backup");
    let mut journal = Vec::new();
    let result = (|| {
        fs::create_dir(&stage)?;
        fs::create_dir(&backup)?;
        let mut files = Vec::new();
        prepare(source, root, &stage, &backup, Path::new(""), &mut files)?;
        // Keep the launcher unavailable until every dependency is in place.
        files.sort_by_key(|p| p != Path::new("UNIQUE LAUNCHER.exe"));
        for name in &files {
            let dest = root.join(name);
            let old = backup.join(name);
            let exists = plain(&dest)?;
            if exists {
                fs::rename(&dest, &old)?;
            }
            journal.push((dest, old, exists, false));
        }
        for (index, (dest, _, _, installed)) in journal.iter_mut().enumerate().rev() {
            if fail == Some(index) {
                return Err(io::Error::other("test interruption"));
            }
            fs::rename(stage.join(&files[index]), dest)?;
            *installed = true;
        }
        Ok(())
    })();
    if result.is_err() {
        let mut restored = true;
        for (dest, old, exists, installed) in journal.into_iter().rev() {
            if installed && fs::remove_file(&dest).is_err() {
                restored = false;
                continue;
            }
            if exists && (dest.exists() || fs::rename(old, dest).is_err()) {
                restored = false;
            }
        }
        if !restored {
            return Err(io::Error::other("backup retained"));
        }
    }
    let _ = fs::remove_dir_all(work);
    result
}

mod legacy_idle;

fn main() {
    let args: Vec<_> = env::args_os().collect();
    if args.len() == 4 && args[1] == "--idle" {
        let idle = args[3]
            .to_str()
            .and_then(|s| s.parse().ok())
            .and_then(|pid| legacy_idle::idle(Path::new(&args[2]), pid));
        std::process::exit(if idle.is_some() { 0 } else { 2 });
    }
    if args.len() != 3 || install(Path::new(&args[1]), Path::new(&args[2]), None).is_err() {
        std::process::exit(1);
    }
}

#[test]
fn upgrade_and_rollback() -> io::Result<()> {
    let base = env::temp_dir().join(format!("unique-test-{}", std::process::id()));
    fs::create_dir(&base)?;
    let old = base.join("old");
    let new = base.join("new");
    let exe = "UNIQUE LAUNCHER.exe";
    for (dir, v) in [(&old, "1.1.0"), (&new, "1.2.0")] {
        fs::create_dir_all(dir.join("lib"))?;
        fs::write(dir.join(exe), v)?;
        fs::write(dir.join("lib/runtime"), v)?;
    }
    fs::write(old.join("settings"), "keep")?;
    fs::write(new.join("extra"), "new")?;
    assert!(install(&new, &old, Some(0)).is_err());
    assert_eq!(fs::read_to_string(old.join(exe))?, "1.1.0");
    assert_eq!(fs::read_to_string(old.join("lib/runtime"))?, "1.1.0");
    assert!(!old.join("extra").exists());
    use std::os::windows::fs::OpenOptionsExt;
    let lock = fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(old.join("lib/runtime"))?;
    assert!(install(&new, &old, None).is_err());
    drop(lock);
    assert_eq!(fs::read_to_string(old.join(exe))?, "1.1.0");
    install(&new, &old, None)?;
    assert_eq!(fs::read_to_string(old.join(exe))?, "1.2.0");
    assert_eq!(fs::read_to_string(old.join("settings"))?, "keep");
    fs::remove_dir_all(base)
}
