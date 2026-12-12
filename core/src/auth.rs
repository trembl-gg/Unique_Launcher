use crate::{network::Metadata, number, text};
use napi::{bindgen_prelude::AsyncTask, Env, Error, Result, Task};
use napi_derive::napi;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    time::{SystemTime, UNIX_EPOCH},
};

const XBL: &str = "https://user.auth.xboxlive.com/user/authenticate";
const XSTS: &str = "https://xsts.auth.xboxlive.com/xsts/authorize";
const LOGIN: &str = "https://api.minecraftservices.com/authentication/login_with_xbox";
const ENTITLEMENTS: &str = "https://api.minecraftservices.com/entitlements/mcstore";
const PROFILE: &str = "https://api.minecraftservices.com/minecraft/profile";

fn call(url: &str, body: Option<Value>, bearer: Option<&str>) -> Result<Value> {
    let mut headers = HashMap::from([("Accept".into(), "application/json".into())]);
    if body.is_some() {
        headers.insert("Content-Type".into(), "application/json".into());
    }
    if let Some(token) = bearer {
        headers.insert("Authorization".into(), format!("Bearer {token}"));
    }
    let (status, response) = Metadata::new(
        if body.is_some() { "POST" } else { "GET" },
        url,
        headers,
        body.map(|v| v.to_string()),
        30000,
    )
    .compute()
    .map_err(|error| Error::from_reason(format!("{url}: {}", error.reason)))?;
    if url == LOGIN && status == 403 {
        return Err(Error::from_reason("Minecraft Services отклонил регистрацию приложения (HTTP 403). Client ID должен быть разрешён Minecraft/Xbox для этого API; настройка callback или лицензия игрока это не исправит. Подробнее: https://aka.ms/AppRegInfo"));
    }
    let value: Value = serde_json::from_str(&response)
        .map_err(|_| Error::from_reason(format!("Invalid service JSON from {url} (HTTP {status})")))?;
    if !(200..300).contains(&status) {
        let code = value
            .get("XErr")
            .or_else(|| value.get("xerr"))
            .and_then(Value::as_u64)
            .map(|v| format!(" (Xbox XErr {v})"))
            .unwrap_or_default();
        let detail = crate::first(&[
            text(&value, "Message"),
            text(&value, "message"),
            text(&value, "error_description"),
            text(&value["error"], "message"),
        ]);
        return Err(Error::from_reason(format!(
            "Microsoft/Xbox request to {url} failed: HTTP {status} {detail}{code}"
        )));
    }
    Ok(value)
}
fn exchange(
    token: &Value,
    client: &str,
    now: u64,
    mut request: impl FnMut(&str, Option<Value>, Option<&str>) -> Result<Value>,
) -> Result<Value> {
    let access = text(token, "access_token");
    if access.is_empty() {
        return Err(Error::from_reason("Missing Microsoft access token"));
    }
    let xbl = request(
        XBL,
        Some(
            json!({"Properties":{"AuthMethod":"RPS","SiteName":"user.auth.xboxlive.com","RpsTicket":format!("d={access}")},"RelyingParty":"http://auth.xboxlive.com","TokenType":"JWT"}),
        ),
        None,
    )?;
    let xbl = text(&xbl, "Token");
    if xbl.is_empty() {
        return Err(Error::from_reason(
            "Xbox Live authentication did not return a user token.",
        ));
    }
    let xsts = request(
        XSTS,
        Some(
            json!({"Properties":{"SandboxId":"RETAIL","UserTokens":[xbl]},"RelyingParty":"rp://api.minecraftservices.com/","TokenType":"JWT"}),
        ),
        None,
    )?;
    let user = text(&xsts["DisplayClaims"]["xui"][0], "uhs");
    let xsts = text(&xsts, "Token");
    if user.is_empty() || xsts.is_empty() {
        return Err(Error::from_reason(
            "Xbox Live authentication did not return XSTS token.",
        ));
    }
    let login = request(
        LOGIN,
        Some(json!({"identityToken":format!("XBL3.0 x={user};{xsts}")})),
        None,
    )?;
    let access = text(&login, "access_token");
    if access.is_empty() {
        return Err(Error::from_reason(
            "Minecraft Services did not return access token.",
        ));
    }
    let items = request(ENTITLEMENTS, None, Some(access))?;
    if !items["items"].as_array().is_some_and(|items| {
        items.iter().any(|v| {
            matches!(
                text(v, "name").to_ascii_lowercase().as_str(),
                "game_minecraft" | "product_minecraft"
            )
        })
    }) {
        return Err(Error::from_reason(
            "This Microsoft account has no Minecraft Java license.",
        ));
    }
    let profile = request(PROFILE, None, Some(access))?;
    let id = text(&profile, "id");
    let name = text(&profile, "name");
    if id.is_empty() || name.is_empty() {
        return Err(Error::from_reason(
            "Minecraft Java profile was not found on this Microsoft account.",
        ));
    }
    let ttl = number(&login["expires_in"])
        .or_else(|| number(&token["expires_in"]))
        .unwrap_or(3600.);
    Ok(
        json!({"profile":profile,"minecraftAccessToken":access,"auth":{"access_token":access,"client_token":client,"uuid":id,"name":name,"selected_profile":{"id":id,"name":name},"user_properties":"{}"},"refreshToken":text(token,"refresh_token"),"expiresAt":now.saturating_add(((ttl-60.).max(0.)*1000.) as u64)}),
    )
}
pub struct MinecraftLogin {
    token: Value,
    client: String,
}
impl Task for MinecraftLogin {
    type Output = Value;
    type JsValue = String;
    fn compute(&mut self) -> Result<Value> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|e| Error::from_reason(e.to_string()))?
            .as_millis() as u64;
        exchange(&self.token, &self.client, now, call)
    }
    fn resolve(&mut self, _: Env, result: Value) -> Result<String> {
        Ok(result.to_string())
    }
}
#[napi]
pub fn minecraft_login(token: Value, client: String) -> AsyncTask<MinecraftLogin> {
    AsyncTask::new(MinecraftLogin { token, client })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exchange_enforces_entitlement_and_uses_game_token_expiry() {
        for owned in [false, true] {
            let mut visited = Vec::new();
            let result = exchange(
                &json!({"access_token":"msa","refresh_token":"refresh","expires_in":3600}),
                "client",
                1000,
                |url, body, bearer| {
                    visited.push(url.to_owned());
                    Ok(match url {
                        XBL => {
                            assert_eq!(body.unwrap()["Properties"]["RpsTicket"], "d=msa");
                            json!({"Token":"xbl"})
                        }
                        XSTS => {
                            assert_eq!(body.unwrap()["Properties"]["UserTokens"][0], "xbl");
                            json!({"Token":"xsts","DisplayClaims":{"xui":[{"uhs":"user"}]}})
                        }
                        LOGIN => {
                            assert_eq!(body.unwrap()["identityToken"], "XBL3.0 x=user;xsts");
                            json!({"access_token":"game","expires_in":300})
                        }
                        ENTITLEMENTS => {
                            assert_eq!(bearer, Some("game"));
                            json!({"items":if owned{json!([{"name":"product_minecraft"}])}else{json!([])}})
                        }
                        PROFILE => {
                            assert!(owned);
                            assert_eq!(bearer, Some("game"));
                            json!({"id":"uuid","name":"Player"})
                        }
                        _ => panic!("unexpected endpoint"),
                    })
                },
            );
            if owned {
                let result = result.unwrap();
                assert_eq!(result["expiresAt"], 241000);
                assert_eq!(result["auth"]["selected_profile"]["id"], "uuid");
                assert_eq!(result["refreshToken"], "refresh");
            } else {
                assert!(result.unwrap_err().reason.contains("license"));
                assert_eq!(visited.last().unwrap(), ENTITLEMENTS);
            }
        }
    }
}
