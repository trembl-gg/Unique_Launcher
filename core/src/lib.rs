mod auth;
mod catalog;
mod crash;
mod content;
mod files;
mod game_config;
mod java;
mod launch;
mod loaders;
mod network;
mod profiles;
mod store;

use serde_json::Value;
fn text<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap_or("").trim()
}
fn first<'a>(options: &[&'a str]) -> &'a str {
    options
        .iter()
        .copied()
        .find(|s| !s.is_empty())
        .unwrap_or("")
}
fn number(v: &Value) -> Option<f64> {
    v.as_f64()
        .or_else(|| v.as_str()?.trim().parse().ok())
        .filter(|n| n.is_finite())
}

#[cfg(windows)]
#[napi_derive::napi]
pub fn spotify_vault(data: String, seal: bool) -> napi::Result<String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB},
    };
    let failed = || napi::Error::from_reason("Windows credential protection failed");
    if data.is_empty() || data.len() > 262144 { return Err(failed()); }
    let mut bytes = if seal { data.into_bytes() } else { STANDARD.decode(data).map_err(|_| failed())? };
    let input = CRYPT_INTEGER_BLOB { cbData: bytes.len() as u32, pbData: bytes.as_mut_ptr() };
    let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
    // DPAPI allocates the result with LocalAlloc. Copy it before LocalFree.
    unsafe {
        let ok = if seal {
            CryptProtectData(&input, null(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        } else {
            CryptUnprotectData(&input, null_mut(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        };
        if ok == 0 || output.pbData.is_null() { return Err(failed()); }
        let result = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        LocalFree(output.pbData.cast());
        if seal { Ok(STANDARD.encode(result)) } else { String::from_utf8(result).map_err(|_| failed()) }
    }
}
