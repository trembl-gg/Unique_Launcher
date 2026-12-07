use crate::{number, text};
use napi::{Error, Result};
use napi_derive::napi;
use serde_json::Value;
use std::{
    collections::HashSet,
    fs::{self, File},
    io::{self, Read, Write},
    path::Path,
};
use tempfile::NamedTempFile;
use valence_nbt::{compound, from_binary, to_binary, Compound, List, Value as Tag};

fn replace(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut tmp = NamedTempFile::new_in(
        path.parent()
            .ok_or_else(|| Error::from_reason("Invalid game directory"))?,
    )?;
    tmp.write_all(bytes)?;
    tmp.as_file().sync_all()?;
    tmp.persist(path).map_err(|e| e.error)?;
    Ok(())
}
#[napi]
pub fn write_performance_options(root: String, max_fps: u32) -> Result<()> {
    let path = Path::new(&root).join("options.txt");
    let original = match fs::read_to_string(&path) {
        Ok(s) => s,
        Err(e) if e.kind() == io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(e.into()),
    };
    let fps = max_fps.to_string();
    let wanted = [
        ("enableVsync", "true"),
        ("maxFps", fps.as_str()),
        ("renderDistance", "8"),
        ("simulationDistance", "6"),
        ("entityDistanceScaling", "1.0"),
    ];
    let mut seen = HashSet::new();
    let mut lines = Vec::new();
    for line in original.lines() {
        if let Some((key, value)) = line
            .split_once(':')
            .and_then(|(key, _)| wanted.iter().copied().find(|(k, _)| *k == key))
        {
            if seen.insert(key) {
                lines.push(format!("{key}:{value}"));
            }
        } else {
            lines.push(line.to_owned());
        }
    }
    for (key, value) in wanted {
        if !seen.contains(key) {
            lines.push(format!("{key}:{value}"));
        }
    }
    let eol = if original.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let mut next = lines.join(eol);
    if original.ends_with('\n') {
        next.push_str(eol);
    }
    if next != original {
        replace(&path, next.as_bytes())?;
    }
    Ok(())
}

fn merge_servers(old: &[u8], servers: &[Value], default_name: &str) -> Result<Vec<u8>> {
    let (mut doc, name): (Compound, String) = if old.is_empty() {
        (Compound::new(), String::new())
    } else {
        let mut bytes = old;
        let root = from_binary(&mut bytes)
            .map_err(|e| Error::from_reason(format!("Invalid servers.dat: {e}")))?;
        if !bytes.is_empty() {
            return Err(Error::from_reason("Invalid servers.dat: trailing bytes"));
        }
        root
    };
    let mut seen = HashSet::new();
    let mut list = Vec::new();
    let mut managed: Vec<_> = servers
        .iter()
        .filter(|v| !text(v, "host").is_empty())
        .collect();
    managed.sort_by(|a, b| {
        number(&b["priority"])
            .unwrap_or(0.)
            .total_cmp(&number(&a["priority"]).unwrap_or(0.))
    });
    for v in managed {
        let host = text(v, "host");
        let port = number(&v["port"]).unwrap_or(25565.) as u32;
        let address = match text(v, "ip") {
            "" if port != 0 && port != 25565 => format!("{host}:{port}"),
            "" => host.to_owned(),
            ip => ip.to_owned(),
        };
        if seen.insert(address.to_lowercase()) {
            list.push(compound!{"ip"=>address,"name"=>crate::first(&[text(v,"name"),default_name]),"uniqueManaged"=>1i8,"acceptTextures"=>i8::from(number(&v["acceptTextures"])!=Some(0.))});
        }
    }
    match doc.remove("servers") {
        Some(Tag::List(List::Compound(entries))) => {
            for entry in entries {
                if matches!(entry.get("uniqueManaged"),Some(Tag::Byte(n)) if *n!=0) {
                    continue;
                }
                if let Some(Tag::String(ip)) = entry.get("ip") {
                    if !seen.insert(ip.trim().to_lowercase()) {
                        continue;
                    }
                }
                list.push(entry);
            }
        }
        Some(Tag::List(List::End)) | None => {}
        _ => {
            return Err(Error::from_reason(
                "Invalid servers.dat: expected a list of servers",
            ))
        }
    }
    doc.insert("servers", List::Compound(list));
    let mut bytes = Vec::new();
    to_binary(&doc, &mut bytes, &name).map_err(|e| Error::from_reason(e.to_string()))?;
    Ok(bytes)
}
#[napi]
pub fn write_servers(
    root: String,
    servers: Vec<Value>,
    default_name: String,
    repair: bool,
) -> Result<()> {
    let path = Path::new(&root).join("servers.dat");
    let old = match File::open(&path) {
        Ok(file) => {
            if file.metadata()?.len() > 32 * 1024 * 1024 {
                return Err(Error::from_reason(
                    "servers.dat exceeds size limit; original unchanged",
                ));
            }
            let mut b = Vec::new();
            file.take(32 * 1024 * 1024 + 1).read_to_end(&mut b)?;
            Some(b)
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => None,
        Err(e) => return Err(e.into()),
    };
    let result = if old.as_deref() == Some(&[]) {
        Err(Error::from_reason("Invalid empty servers.dat"))
    } else {
        merge_servers(old.as_deref().unwrap_or_default(), &servers, &default_name)
    };
    let next = match result {
        Err(_) if repair => merge_servers(&[], &servers, &default_name)?,
        other => other?,
    };
    if let Some(old) = old {
        if old == next {
            return Ok(());
        }
        let backup = path.with_file_name("servers.dat.unique-backup");
        if !backup.try_exists()? {
            let mut tmp = NamedTempFile::new_in(Path::new(&root))?;
            tmp.write_all(&old)?;
            tmp.as_file().sync_all()?;
            if let Err(e) = tmp.persist_noclobber(backup) {
                if e.error.kind() != io::ErrorKind::AlreadyExists {
                    return Err(e.error.into());
                }
            }
        }
    }
    replace(&path, &next)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn merge_preserves_user_tags_and_root_name() {
        let user = compound! {"ip"=>"first","name"=>"мир🌍","icon"=>"saved-image","hidden"=>1i8};
        let original = compound! {"custom"=>123i32,"servers"=>List::Compound(vec![user.clone(),compound!{"ip"=>"old","uniqueManaged"=>1i8}])};
        let mut bytes = vec![];
        to_binary(&original, &mut bytes, "root").unwrap();
        let next = merge_servers(
            &bytes,
            &[serde_json::json!({"host":"new","priority":2})],
            "Launcher",
        )
        .unwrap();
        let (doc, name): (Compound, String) = from_binary(&mut &next[..]).unwrap();
        assert_eq!(name, "root");
        assert_eq!(doc.get("custom"), original.get("custom"));
        let Some(Tag::List(List::Compound(entries))) = doc.get("servers") else {
            panic!("missing servers")
        };
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[1], user);
    }
}
