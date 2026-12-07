use napi_derive::napi;
use regex::Regex;
use std::{
    env, fs,
    path::{Path, PathBuf},
    sync::LazyLock,
};

const JAVA: &str = if cfg!(windows) { "java.exe" } else { "java" };
#[napi]
pub fn normalize_java_candidate(candidate: String) -> Option<String> {
    let value = candidate.trim().trim_matches('"');
    if value.is_empty() {
        return None;
    }
    let path = Path::new(value);
    Some(if path.is_dir() {
        path.join("bin").join(JAVA).to_string_lossy().into()
    } else {
        value.into()
    })
}
#[napi]
pub fn java_major(output: String) -> u32 {
    static VERSION: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"(?i)\bversion\s+"(?:1\.)?(\d+)|\bopenjdk\s+(?:1\.)?(\d+)"#).unwrap()
    });
    VERSION
        .captures(&output)
        .and_then(|c| c.get(1).or_else(|| c.get(2)))
        .and_then(|m| m.as_str().parse().ok())
        .unwrap_or(0)
}
#[napi]
pub fn java_candidates(preferred: String) -> Vec<String> {
    let mut list = Vec::new();
    let mut add = |p: PathBuf| {
        if let Some(s) = normalize_java_candidate(p.to_string_lossy().into()) {
            if !list.iter().any(|old: &String| {
                if cfg!(windows) {
                    s.eq_ignore_ascii_case(old)
                } else {
                    s == *old
                }
            }) {
                list.push(s);
            }
        }
    };
    add(preferred.into());
    if let Some(home) = env::var_os("JAVA_HOME") {
        add(home.into());
    }
    let roots: Vec<PathBuf> = if cfg!(windows) {
        let base = env::var_os("ProgramFiles")
            .map(PathBuf::from)
            .unwrap_or_else(|| r"C:\Program Files".into());
        let mut roots: Vec<_> = [
            "Amazon Corretto",
            "Eclipse Adoptium",
            "Microsoft",
            "Java",
            "BellSoft",
            "Zulu",
        ]
        .iter()
        .map(|name| base.join(name))
        .collect();
        roots.push(
            env::var_os("ProgramFiles(x86)")
                .map(PathBuf::from)
                .unwrap_or_else(|| r"C:\Program Files (x86)".into())
                .join("Java"),
        );
        roots
    } else {
        vec![
            "/usr/lib/jvm".into(),
            "/Library/Java/JavaVirtualMachines".into(),
        ]
    };
    for root in roots {
        let Ok(entries) = fs::read_dir(root) else {
            continue;
        };
        let mut dirs: Vec<_> = entries.flatten().map(|e| e.path()).collect();
        dirs.sort();
        for d in dirs {
            for sub in ["bin", "Contents/Home/bin"] {
                let p = d.join(sub).join(JAVA);
                if p.is_file() {
                    add(p);
                }
            }
        }
    }
    if let Some(paths) = env::var_os("PATH") {
        for d in env::split_paths(&paths).filter(|p| p.is_absolute()) {
            let p = d.join(JAVA);
            if p.is_file() {
                add(p);
            }
        }
    }
    list
}
