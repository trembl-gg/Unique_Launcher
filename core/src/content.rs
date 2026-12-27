use crate::files::linked;
use base64::{engine::general_purpose::STANDARD, Engine};
use napi::{bindgen_prelude::AsyncTask, Env, Error, Result, Task};
use napi_derive::napi;
use serde_json::{json, Value};
use std::{
    fs::{self, File},
    io::{self, Read},
    path::{Path, PathBuf},
};
use zip::ZipArchive;

pub(crate) fn component(s: &str) -> Result<&str> {
    let device = s
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_uppercase();
    if s.is_empty()
        || s.ends_with(['.', ' '])
        || s.chars().any(|c| c < ' ' || "<>:\"/\\|?*".contains(c))
        || matches!(
            device.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
        )
        || ["COM", "LPT"].into_iter().any(|p| {
            device.strip_prefix(p).is_some_and(|x| {
                matches!(
                    x,
                    "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                )
            })
        })
    {
        return Err(Error::from_reason("Недопустимое имя файла."));
    }
    Ok(s)
}
pub(crate) fn relative_path(raw: &str) -> Result<PathBuf> {
    let mut path = PathBuf::new();
    for part in raw.trim_end_matches('/').split(['/', '\\']) {
        path.push(component(part)?);
    }
    Ok(path)
}
#[napi]
pub fn safe_child(root: String, relative: String) -> Result<String> {
    Ok(Path::new(&root)
        .join(relative_path(&relative)?)
        .to_string_lossy()
        .into())
}
#[napi]
pub fn safe_name(name: String) -> Result<String> {
    component(&name)?;
    Ok(name)
}
fn zip_err(e: zip::result::ZipError) -> Error {
    Error::from_reason(format!("Invalid ZIP: {e}"))
}
pub(crate) fn open_zip(path: &Path) -> Result<ZipArchive<File>> {
    ZipArchive::new(File::open(path)?).map_err(zip_err)
}
#[napi]
pub fn validate_pack(path: String, kind: String) -> Result<()> {
    let mut zip = open_zip(Path::new(&path))?;
    if kind == "resourcepack" && !zip.by_name("pack.mcmeta").is_ok_and(|f| f.is_file()) {
        return Err(Error::from_reason("В корне текстур-пака нет pack.mcmeta."));
    }
    if kind == "shader" && !zip.file_names().any(|n| n.is_ok_and(|s| s.starts_with("shaders/"))) {
        return Err(Error::from_reason("В архиве нет папки shaders."));
    }
    Ok(())
}
pub(crate) fn entry(zip: &mut ZipArchive<File>, name: &str, limit: u64) -> Option<Vec<u8>> {
    let f = zip.by_name(name).ok()?;
    if f.size() > limit {
        return None;
    }
    let mut out = Vec::new();
    f.take(limit + 1).read_to_end(&mut out).ok()?;
    (out.len() as u64 <= limit).then_some(out)
}
#[napi]
pub fn mod_metadata(file: String) -> Value {
    let Ok(mut zip) = open_zip(Path::new(&file)) else {
        return json!({});
    };
    let mut metadata = Value::Null;
    for (name, kind) in [
        ("fabric.mod.json", "fabric"),
        ("quilt.mod.json", "quilt"),
        ("mcmod.info", "legacy"),
    ] {
        if let Some(bytes) = entry(&mut zip, name, 256 * 1024) {
            let Ok(v) = serde_json::from_slice::<Value>(&bytes) else {
                return json!({});
            };
            metadata = match kind {
                "quilt" => {
                    let loader = &v["quilt_loader"];
                    json!({"id":loader["id"],"version":loader["version"],
                        "name":loader["metadata"]["name"],"icon":loader["metadata"]["icon"]})
                }
                "legacy" => v
                    .get(0)
                    .or_else(|| v["modList"].get(0))
                    .cloned()
                    .unwrap_or_default(),
                _ => v,
            };
            break;
        }
    }
    if metadata.is_null() {
        if let Some(bytes) = entry(&mut zip, "META-INF/neoforge.mods.toml", 256 * 1024)
            .or_else(|| entry(&mut zip, "META-INF/mods.toml", 256 * 1024))
        {
            let text = String::from_utf8_lossy(&bytes);
            let val = |name: &str| {
                text.lines()
                    .filter_map(|line| line.split_once('='))
                    .find_map(|(k, v)| {
                        (k.trim() == name)
                            .then(|| v.trim().strip_prefix('"')?.split('"').next())
                            .flatten()
                    })
            };
            metadata = json!({"name":val("displayName"),"icon":val("logoFile"),"id":val("modId"),"version":val("version")});
        }
    }
    let mut out = json!({});
    for (key, field) in [("id", "modId"), ("modid", "modId"), ("version", "modVersion")] {
        if let Some(value) = metadata[key].as_str() {
            if !value.is_empty() && value.len() <= 96
                && value.bytes().all(|c| c.is_ascii_alphanumeric() || b"_-+.".contains(&c))
            {
                out[field] = json!(value);
            }
        }
    }
    if let Some(s) = metadata["name"].as_str() {
        out["displayName"] = json!(s.chars().take(150).collect::<String>());
    }
    let icon = metadata.get("icon").unwrap_or(&metadata["logoFile"]);
    let name = icon.as_str().or_else(|| {
        icon.get("128")
            .or_else(|| icon.get("64"))
            .or_else(|| icon.as_object()?.values().next())?
            .as_str()
    });
    if let Some(name) = name.filter(|s| s.to_ascii_lowercase().ends_with(".png")) {
        if let Some(bytes) =
            entry(&mut zip, name, 128 * 1024).filter(|b| b.starts_with(b"\x89PNG\r\n\x1a\n"))
        {
            out["iconUrl"] = json!(format!("data:image/png;base64,{}", STANDARD.encode(bytes)));
        }
    }
    out
}
const WORLD_LIMIT: u64 = 4 * 1024 * 1024 * 1024;
fn copy_world(src: &Path, dst: &Path, count: &mut usize, left: &mut u64) -> Result<()> {
    for entry in fs::read_dir(src)? {
        *count += 1;
        if *count > 100000 {
            return Err(Error::from_reason("Слишком много файлов в мире."));
        }
        let entry = entry?;
        let from = entry.path();
        let name = entry.file_name();
        let target = dst
            .join(component(name.to_str().ok_or_else(|| {
                Error::from_reason("Недопустимое имя файла.")
            })?)?);
        let m = fs::symlink_metadata(&from)?;
        if linked(&m) {
            return Err(Error::from_reason(
                "Ссылки в папках миров не поддерживаются.",
            ));
        }
        if m.is_dir() {
            fs::create_dir(&target)?;
            copy_world(&from, &target, count, left)?;
        } else if m.is_file() {
            if m.len() > *left {
                return Err(Error::from_reason("Мир больше 4 ГБ."));
            }
            let n = io::copy(
                &mut File::open(from)?.take(*left + 1),
                &mut File::create_new(target)?,
            )?;
            *left = left
                .checked_sub(n)
                .ok_or_else(|| Error::from_reason("Мир больше 4 ГБ."))?;
        } else {
            return Err(Error::from_reason("Неподдерживаемый файл в мире."));
        }
    }
    Ok(())
}
pub struct World {
    src: PathBuf,
    dst: PathBuf,
}
impl Task for World {
    type Output = ();
    type JsValue = ();
    fn compute(&mut self) -> Result<()> {
        let stat = fs::symlink_metadata(&self.src)?;
        if linked(&stat) {
            return Err(Error::from_reason("Перетащите исходный файл, а не ссылку."));
        }
        if stat.is_dir() {
            if !self.src.join("level.dat").is_file() {
                return Err(Error::from_reason("В папке нет level.dat."));
            }
            if self
                .dst
                .canonicalize()?
                .starts_with(self.src.canonicalize()?)
            {
                return Err(Error::from_reason(
                    "Нельзя импортировать папку внутрь неё самой.",
                ));
            }
            let mut left = WORLD_LIMIT;
            return copy_world(&self.src, &self.dst, &mut 0, &mut left);
        }
        let mut zip = open_zip(&self.src)?;
        if zip.len() > 100000 {
            return Err(Error::from_reason("Слишком много файлов в архиве."));
        }
        let mut levels = Vec::new();
        for name in zip.file_names() {
            let name = name.map_err(zip_err)?;
            if name == "level.dat" || name.ends_with("/level.dat") {
                levels.push(name.into_owned());
            }
        }
        if levels.len() != 1 {
            return Err(Error::from_reason(
                "ZIP должен содержать ровно один мир с level.dat.",
            ));
        }
        let prefix = levels[0].strip_suffix("level.dat").unwrap_or("");
        let mut left = WORLD_LIMIT;
        for i in 0..zip.len() {
            let f = zip.by_index(i).map_err(zip_err)?;
            let name = f.name().map_err(zip_err)?;
            relative_path(&name)?;
            if f.is_symlink() {
                return Err(Error::from_reason("Ссылки в ZIP не поддерживаются."));
            }
            let Some(rel) = name.strip_prefix(prefix) else {
                continue;
            };
            if f.is_dir() {
                continue;
            }
            let target = self.dst.join(relative_path(rel)?);
            let limit = left.min(256 * 1024 * 1024);
            if f.size() > limit {
                return Err(Error::from_reason("Распакованный мир слишком большой."));
            }
            if let Some(p) = target.parent() {
                fs::create_dir_all(p)?;
            }
            let expected = f.size();
            let n = io::copy(&mut f.take(limit + 1), &mut File::create_new(target)?)?;
            if n != expected {
                return Err(Error::from_reason("Некорректный размер файла в ZIP."));
            }
            left -= n;
        }
        Ok(())
    }
    fn resolve(&mut self, _: Env, _: ()) -> Result<()> {
        Ok(())
    }
}
#[napi]
pub fn stage_world(src: String, dst: String) -> AsyncTask<World> {
    AsyncTask::new(World {
        src: src.into(),
        dst: dst.into(),
    })
}
