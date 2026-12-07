use napi::{Error, Result};
use napi_derive::napi;
use serde_json::{json, Value};
use std::collections::HashSet;

#[napi]
pub fn parse_arguments(text: String) -> Result<Vec<String>> {
    if text.encode_utf16().count() > 8192 || text.contains('\0') {
        return Err(Error::from_reason("Некорректные параметры запуска."));
    }
    let mut out = Vec::new();
    let mut token = String::new();
    let mut quote = None;
    let mut started = false;
    for c in text.chars() {
        match c {
            '\'' | '"' if quote == Some(c) => quote = None,
            '\'' | '"' if quote.is_none() => {
                quote = Some(c);
                started = true;
            }
            c if quote.is_none() && (c.is_whitespace() || c == '\u{feff}') => {
                if started {
                    out.push(std::mem::take(&mut token));
                    started = false;
                }
            }
            c => {
                token.push(c);
                started = true;
            }
        }
    }
    if quote.is_some() {
        return Err(Error::from_reason("Закройте кавычки в параметрах запуска."));
    }
    if started {
        out.push(token);
    }
    Ok(out)
}
#[napi]
pub fn launch_options(jvm: String, game: String) -> Result<Value> {
    let jvm = parse_arguments(jvm)?;
    let game = parse_arguments(game)?;
    if !jvm.iter().all(|arg| {
        if let Some(prop) = arg.strip_prefix("-D") {
            return prop
                .split_once('=')
                .is_some_and(|(key, _)| !key.is_empty() && !key.chars().any(char::is_whitespace));
        }
        arg.strip_prefix("-XX:")
            .or_else(|| arg.strip_prefix("-Xss"))
            .is_some_and(|s| !s.is_empty() && !s.chars().any(char::is_whitespace))
    }) {
        return Err(Error::from_reason(
            "Используйте JVM-параметры -D, -XX или -Xss. ОЗУ задаётся в настройках.",
        ));
    }
    if game.iter().any(|arg| {
        arg.starts_with('@')
            || matches!(
                arg.split('=')
                    .next()
                    .unwrap_or("")
                    .to_ascii_lowercase()
                    .as_str(),
                "--accesstoken"
                    | "--username"
                    | "--uuid"
                    | "--usertype"
                    | "--userproperties"
                    | "--gamedir"
                    | "--assetsdir"
                    | "--assetindex"
                    | "--version"
                    | "--versiontype"
                    | "--clientid"
                    | "--xuid"
            )
    }) {
        return Err(Error::from_reason(
            "Нельзя переопределять аккаунт и служебные пути игры.",
        ));
    }
    Ok(json!({"jvm":jvm,"game":game}))
}
#[napi]
pub fn merge_jvm_arguments(mut defaults: Vec<String>, custom: Vec<String>) -> Vec<String> {
    fn key(arg: &str) -> String {
        let key = arg.split('=').next().unwrap_or(arg);
        key.replacen("-XX:+", "-XX:", 1)
            .replacen("-XX:-", "-XX:", 1)
    }
    fn collector(arg: &str) -> bool {
        arg.strip_prefix("-XX:+Use")
            .and_then(|s| s.strip_suffix("GC"))
            .is_some_and(|s| {
                !s.is_empty() && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
            })
    }
    let keys = custom.iter().map(|s| key(s)).collect::<HashSet<_>>();
    let gc = custom.iter().any(|s| collector(s));
    defaults.retain(|s| !keys.contains(&key(s)) && !(gc && collector(s)));
    defaults.extend(custom);
    defaults
}
