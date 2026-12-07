use crate::{
    content::{component, relative_path},
    text,
};
use napi::{Error, Result};
use napi_derive::napi;
use regex::Regex;
use serde_json::{json, Value};
use std::{
    fs,
    io::{self, Write},
    path::Path,
    sync::LazyLock,
};
use tempfile::NamedTempFile;

fn stable(version: &str) -> bool {
    let lower = version.to_ascii_lowercase();
    !["alpha", "beta", "snapshot"]
        .iter()
        .any(|tag| lower.contains(tag))
}
#[napi]
pub fn parse_maven_versions(xml: String) -> Vec<String> {
    static VERSION: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"<version>([^<]+)</version>").unwrap());
    VERSION
        .captures_iter(&xml)
        .map(|c| c[1].trim().to_owned())
        .filter(|s| !s.is_empty())
        .collect()
}
fn neo_prefix(game: &str) -> Option<String> {
    let mut parts = game.split('.');
    let major = parts.next()?.parse::<u32>().ok()?;
    let minor = parts.next()?.parse::<u32>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u32>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    match major {
        1 => Some(format!("{minor}.{patch}.")),
        26.. => Some(format!("{major}.{minor}.{patch}.")),
        _ => None,
    }
}
#[napi]
pub fn forge_version(game: String, requested: String, neo: bool, xml: String) -> Result<String> {
    component(&game)?;
    let legacy = !neo || game == "1.20.1";
    let version = if !requested.trim().is_empty() && requested.trim() != "latest" {
        let requested = requested.trim();
        if legacy && !requested.starts_with(&format!("{game}-")) {
            format!("{game}-{requested}")
        } else {
            requested.into()
        }
    } else {
        let prefix = if legacy {
            Some(format!("{game}-"))
        } else {
            neo_prefix(&game)
        };
        let versions = parse_maven_versions(xml);
        let candidates = versions
            .iter()
            .rev()
            .filter(|v| prefix.as_ref().is_some_and(|p| v.starts_with(p)));
        candidates
            .clone()
            .find(|v| stable(v))
            .or_else(|| candidates.into_iter().next())
            .cloned()
            .ok_or_else(|| {
                Error::from_reason(format!(
                    "{} was not found for Minecraft {game}.",
                    if neo { "NeoForge" } else { "Forge" }
                ))
            })?
    };
    component(&version)?;
    Ok(version)
}
#[napi]
pub fn meta_loader_version(entries: Value, kind: String, game: String) -> Result<String> {
    let list = entries.as_array().map(Vec::as_slice).unwrap_or_default();
    let version = |v: &Value| {
        v["loader"]["version"]
            .as_str()
            .or_else(|| v["version"].as_str())
            .unwrap_or("")
            .trim()
            .to_owned()
    };
    let chosen = list
        .iter()
        .find(|v| {
            if kind == "fabric" {
                v["loader"]["stable"] == true && !version(v).is_empty()
            } else {
                !version(v).is_empty() && stable(&version(v))
            }
        })
        .or_else(|| list.iter().find(|v| !version(v).is_empty()));
    let v = chosen.map(version).ok_or_else(|| {
        Error::from_reason(format!(
            "{} Loader was not found for Minecraft {game}.",
            if kind == "fabric" { "Fabric" } else { "Quilt" }
        ))
    })?;
    component(&v)?;
    Ok(v)
}
fn arch(name: &str) -> &str {
    match name {
        "amd64" | "x86_64" => "x64",
        "x86" | "i386" | "i686" => "ia32",
        "aarch64" => "arm64",
        _ => name,
    }
}
fn allows(rules: &Value, platform: &Value) -> bool {
    let Some(list) = rules.as_array().filter(|v| !v.is_empty()) else {
        return true;
    };
    let mut allowed = false;
    for rule in list {
        let os = &rule["os"];
        let wanted = text(os, "name");
        if !wanted.is_empty() && wanted != text(platform, "name") {
            continue;
        }
        let wanted = text(os, "arch");
        if !wanted.is_empty() && arch(wanted) != arch(text(platform, "arch")) {
            continue;
        }
        let pattern = text(os, "version");
        if !pattern.is_empty()
            && !Regex::new(pattern).is_ok_and(|r| r.is_match(text(platform, "release")))
        {
            continue;
        }
        // No optional launcher features are enabled for a custom loader profile.
        if rule["features"]
            .as_object()
            .is_some_and(|f| f.values().any(|v| v != false))
        {
            continue;
        }
        allowed = rule["action"] == "allow";
    }
    allowed
}
#[napi]
pub fn loader_rules_allow(rules: Value, platform: Value) -> bool {
    allows(&rules, &platform)
}
#[napi]
pub fn maven_path(name: String, include_classifier: bool) -> Result<String> {
    let (coordinate, extension) = name.split_once('@').unwrap_or((&name, "jar"));
    let parts: Vec<_> = coordinate.split(':').collect();
    let [group, artifact, version, ..] = parts.as_slice() else {
        return Err(Error::from_reason(format!(
            "Invalid Maven library name: {name}"
        )));
    };
    if !(3..=4).contains(&parts.len()) {
        return Err(Error::from_reason(format!(
            "Invalid Maven library name: {name}"
        )));
    }
    for s in group
        .split('.')
        .chain(parts[1..].iter().copied())
        .chain([extension])
    {
        component(s)?;
    }
    let suffix = parts
        .get(3)
        .filter(|_| include_classifier)
        .map(|s| format!("-{s}"))
        .unwrap_or_default();
    Ok(format!(
        "{}/{artifact}/{version}/{artifact}-{version}{suffix}.{extension}",
        group.replace('.', "/")
    ))
}
fn arguments(value: &Value, libs: &str, id: &str, platform: &Value) -> Vec<String> {
    let mut out = Vec::new();
    let sep = if platform["name"] == "windows" {
        ";"
    } else {
        ":"
    };
    for arg in value.as_array().into_iter().flatten() {
        if !allows(&arg["rules"], platform) {
            continue;
        }
        let v = if arg.is_string() { arg } else { &arg["value"] };
        let values = v
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_else(|| std::slice::from_ref(v));
        out.extend(values.iter().filter_map(Value::as_str).map(|s| {
            s.replace("${library_directory}", libs)
                .replace("${classpath_separator}", sep)
                .replace("${version_name}", id)
        }));
    }
    out
}
#[napi]
pub fn loader_plan(
    root: String,
    game: String,
    mut profile: Value,
    vanilla: Value,
    kind: String,
    version: String,
    platform: Value,
) -> Result<Value> {
    component(&game)?;
    component(&version)?;
    if !profile.is_object()
        || (!profile["arguments"].is_null() && !profile["arguments"].is_object())
    {
        return Err(Error::from_reason("Invalid loader profile"));
    }
    let mut id = text(&profile, "id").to_owned();
    if id.is_empty() && kind == "fabric" {
        id = format!("fabric-loader-{version}-{game}");
    }
    component(&id)?;
    if id.eq_ignore_ascii_case(&game) {
        return Err(Error::from_reason(
            "Loader id conflicts with the vanilla profile.",
        ));
    }
    let libs = Path::new(&root).join("libraries");
    let libpath = libs.to_string_lossy().replace('\\', "/");
    let mut downloads = Vec::new();
    let jvm = if kind == "fabric" {
        profile["arguments"]["jvm"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect()
    } else {
        let mut included = Vec::new();
        for lib in profile["libraries"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|lib| allows(&lib["rules"], &platform))
        {
            included.push(lib);
            let artifact = &lib["downloads"]["artifact"];
            let name = text(lib, "name");
            let alias = if name.is_empty() {
                None
            } else {
                Some(libs.join(maven_path(name.into(), false)?))
            };
            let (url, rel, sha1) =
                if !text(artifact, "url").is_empty() && !text(artifact, "path").is_empty() {
                    (
                        text(artifact, "url").to_owned(),
                        text(artifact, "path").to_owned(),
                        text(artifact, "sha1"),
                    )
                } else if !name.is_empty() {
                    let rel = maven_path(name.into(), true)?;
                    let base = lib["url"]
                        .as_str()
                        .filter(|s| !s.is_empty())
                        .unwrap_or("https://libraries.minecraft.net")
                        .trim_end_matches('/');
                    (format!("{base}/{rel}"), rel, "")
                } else {
                    continue;
                };
            let target = libs.join(relative_path(&rel)?);
            downloads.push(
                json!({"url":url,"path":target,"sha1":sha1,"alias":alias.filter(|a|a!=&target)}),
            );
        }
        let mut game_args = arguments(&profile["arguments"]["game"], &libpath, &id, &platform);
        if !game_args.is_empty() {
            let legacy;
            let base = if let Some(raw) = vanilla["minecraftArguments"].as_str() {
                legacy = json!(raw.split_whitespace().collect::<Vec<_>>());
                &legacy
            } else {
                &vanilla["arguments"]["game"]
            };
            game_args.extend(arguments(base, &libpath, &id, &platform));
        }
        let jvm = arguments(&profile["arguments"]["jvm"], &libpath, &id, &platform);
        profile["libraries"] = json!(included);
        profile["arguments"]["jvm"] = json!([]);
        profile["arguments"]["game"] = json!(game_args);
        jvm
    };
    Ok(json!({"id":id,"jvmArgs":jvm,"profile":profile,"downloads":downloads}))
}
#[napi]
pub fn installer_profile(path: String) -> Result<Value> {
    let mut zip = crate::content::open_zip(Path::new(&path))?;
    let bytes = crate::content::entry(&mut zip, "version.json", 16 * 1024 * 1024)
        .ok_or_else(|| Error::from_reason("Installer has no readable version.json."))?;
    serde_json::from_slice(&bytes)
        .map_err(|e| Error::from_reason(format!("Invalid installer version.json: {e}")))
}
#[napi]
pub fn publish_loader(root: String, id: String, profile: Value, jar: String) -> Result<()> {
    component(&id)?;
    let dir = Path::new(&root).join("versions").join(&id);
    fs::create_dir_all(&dir)?;
    let mut binary = NamedTempFile::new_in(&dir)?;
    io::copy(&mut fs::File::open(jar)?, &mut binary)?;
    let mut manifest = NamedTempFile::new_in(&dir)?;
    serde_json::to_writer_pretty(&mut manifest, &profile)
        .map_err(|e| Error::from_reason(e.to_string()))?;
    manifest.flush()?;
    binary
        .persist(dir.join(format!("{id}.jar")))
        .map_err(|e| e.error)?;
    manifest
        .persist(dir.join(format!("{id}.json")))
        .map_err(|e| e.error)?;
    Ok(())
}
