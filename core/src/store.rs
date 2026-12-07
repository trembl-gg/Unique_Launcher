use napi::{Error, Result};
use napi_derive::napi;
use serde_json::{json, Value};
use std::{
    fs,
    io::{ErrorKind, Write},
    path::PathBuf,
};
use tempfile::NamedTempFile;

// Read/modify/write one key, keeping all unknown fields from the existing Electron profile.
// The Node process remains the single owner. Atomic replacement never publishes partial JSON.
#[napi]
pub struct ProfileStore {
    path: PathBuf,
}
#[napi]
impl ProfileStore {
    #[napi(constructor)]
    pub fn new(path: String) -> Self {
        Self { path: path.into() }
    }
    fn read(&self) -> Result<Value> {
        let bytes = match fs::read(&self.path) {
            Ok(b) => b,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(json!({})),
            Err(e) => return Err(e.into()),
        };
        let data: Value = serde_json::from_slice(&bytes)
            .map_err(|e| Error::from_reason(format!("Invalid launcher profile: {e}")))?;
        if !data.is_object() {
            return Err(Error::from_reason(
                "Invalid launcher profile: expected an object",
            ));
        }
        Ok(data)
    }
    #[napi]
    pub fn read_key(&self, key: String) -> Result<Option<String>> {
        let data = self.read()?;
        Ok(key
            .split('.')
            .try_fold(&data, |obj, k| obj.get(k))
            .map(Value::to_string))
    }
    #[napi]
    pub fn write_key(&self, key: String, encoded: Option<String>) -> Result<()> {
        let mut data = self.read()?;
        let obj = data
            .as_object_mut()
            .ok_or_else(|| Error::from_reason("Invalid launcher profile"))?;
        // All writes in the launcher use top-level keys; dotted keys are read-only.
        if key.is_empty() || key.contains('.') {
            return Err(Error::from_reason("Invalid profile key"));
        }
        if let Some(raw) = encoded {
            let value =
                serde_json::from_str(&raw).map_err(|e| Error::from_reason(e.to_string()))?;
            if obj.get(&key) == Some(&value) {
                return Ok(());
            }
            obj.insert(key, value);
        } else if obj.remove(&key).is_none() {
            return Ok(());
        }
        let dir = self
            .path
            .parent()
            .ok_or_else(|| Error::from_reason("Invalid profile path"))?;
        fs::create_dir_all(dir)?;
        let mut temp = NamedTempFile::new_in(dir)?;
        serde_json::to_writer(&mut temp, &data).map_err(|e| Error::from_reason(e.to_string()))?;
        temp.flush()?;
        temp.as_file().sync_all()?;
        temp.persist(&self.path).map_err(|e| e.error)?;
        Ok(())
    }
}
