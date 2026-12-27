use crate::{first, number, text};
use napi_derive::napi;
use serde_json::{json, Value};
const VERSION_KEYS: [&str; 4] = [
    "fabricLoaderVersion",
    "forgeVersion",
    "neoforgeVersion",
    "quiltLoaderVersion",
];
fn loader_versions(v: &Value, out: &mut Value) {
    let base = first(&[text(v, "loaderVersion"), "latest"]);
    out["loaderVersion"] = json!(base);
    for key in VERSION_KEYS {
        out[key] = json!(first(&[text(v, key), base]));
    }
}
#[napi]
pub fn normalize_instance(v: Value, id: String, loader: String, now: String) -> Value {
    let game = first(&[text(&v, "minecraftVersion"), text(&v, "version"), "1.20.1"]);
    let default_name = format!("{} {game}", loader.to_uppercase());
    let name = first(&[text(&v, "name"), &default_name]);
    let created = first(&[text(&v, "createdAt"), &now]);
    let icon = v["icon"].as_str().unwrap_or("");
    let valid_icon = icon.len() <= 180000
        && icon
            .strip_prefix("data:image/png;base64,")
            .is_some_and(|s| {
                !s.is_empty()
                    && s.bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"+/=".contains(&c))
            });
    let src = text(&v, "iconSource");
    let args = |key: &str| {
        v[key]
            .as_str()
            .unwrap_or("")
            .chars()
            .scan(0usize, |n, c| {
                *n += c.len_utf16();
                (*n <= 8192).then_some(c)
            })
            .collect::<String>()
    };
    let engine = match text(&v, "engine") {
        "horizon" => "horizon",
        _ => "java",
    };
    let mut out = json!({"engine":engine,"id":id.trim(),"name":name,"minecraftVersion":game,"loader":loader,"favorite":v["favorite"]==true,"icon":if valid_icon{icon}else{""},"iconSource":if src.starts_with("https://cdn.modrinth.com/") || src.starts_with("https://cdn-raw.modrinth.com/"){src}else{""},"jvmArguments":args("jvmArguments"),"gameArguments":args("gameArguments"),"source":match text(&v,"source"){s @ ("modrinth"|"server"|"imported")=>s,_=>"custom"},"projectId":text(&v,"projectId"),"modrinthProjectId":text(&v,"modrinthProjectId"),"modrinthSlug":text(&v,"modrinthSlug"),"packName":first(&[text(&v,"packName"),name]),"createdAt":created,"updatedAt":first(&[text(&v,"updatedAt"),created])});
    loader_versions(&v, &mut out);
    out
}
fn overlay(dst: &mut Value, src: &Value) {
    if let (Some(a), Some(b)) = (dst.as_object_mut(), src.as_object()) {
        a.extend(b.clone());
    }
}
#[napi]
pub fn merge_settings(defaults: Value, base: Value, settings: Value, budget: u32) -> Value {
    let mut next = defaults.clone();
    overlay(&mut next, &base);
    overlay(&mut next, &settings);
    for key in ["appearance", "experiments", "server"] {
        let mut nested = defaults[key].clone();
        overlay(&mut nested, &base[key]);
        overlay(&mut nested, &settings[key]);
        next[key] = nested;
    }
    let max = number(&settings["memory"]["max"])
        .or_else(|| number(&base["memory"]["max"]))
        .filter(|n| *n != 0.)
        .unwrap_or(defaults["memory"]["max"].as_f64().unwrap_or(4096.));
    next["memory"] = json!({"min":1024,"max":max.clamp(1024.,budget.max(1024) as f64)});
    next
}
#[napi]
pub fn prepare_settings(v: Value, loader: String, budget: u32) -> Value {
    // Input includes the previous profile; partial saves must not reset unrelated controls.
    let mut out = v.clone();
    let a = &v["appearance"];
    let e = &v["experiments"];
    let accent = text(a, "accent").to_ascii_lowercase();
    let valid_accent = matches!(accent.as_str(), "violet" | "cyan" | "emerald" | "rose")
        || (accent.len() == 7
            && accent.starts_with('#')
            && accent[1..].bytes().all(|b| b.is_ascii_hexdigit()));
    out["appearance"] = json!({"theme":match text(a,"theme"){s @ ("light"|"deep"|"contrast"|"oled")=>s,_=>"cosmic"},"accent":if valid_accent{&accent}else{"emerald"},"transparency":number(&a["transparency"]).unwrap_or(0.).clamp(0.,70.),"reduceMotion":a["reduceMotion"]==true,"snowSpeed":number(&a["snowSpeed"]).unwrap_or(100.).clamp(0.,300.),"newYear":a["newYear"]==true,"starBackground":a["starBackground"]==true,"sidebarCollapsed":a["sidebarCollapsed"]==true});
    if let mode @ ("normal" | "winter" | "halloween" | "auto") = text(a, "season") {
        out["appearance"]["season"] = json!(mode);
    }
    let period = text(a, "seasonOffer");
    if !period.is_empty() && period.len() <= 20 {
        out["appearance"]["seasonOffer"] = json!(period);
    }
    out["experiments"] = json!({"rustMinecraft":e["rustMinecraft"]==true,"visualizer":e["visualizer"]==true,"spotifyTheme":e["spotifyTheme"]==true,"streamerMode":e["streamerMode"]==true});
    out["maxFps"] = json!(number(&v["maxFps"])
        .filter(|n| *n != 0.)
        .unwrap_or(60.)
        .max(30.));
    out["memory"] = json!({"min":1024,"max":number(&v["memory"]["max"]).unwrap_or(4096.).floor().clamp(1024.,budget.max(1024) as f64)});
    out["skinModel"] = json!(match text(&v, "skinModel") {
        s @ ("default" | "slim") => s,
        _ => "auto",
    });
    out["language"] = json!(match text(&v, "language").to_ascii_lowercase().as_str() {
        "en" => "en",
        "es" => "es",
        "de" => "de",
        "fr" => "fr",
        "nl" => "nl",
        "kk" => "kk",
        "uk" => "uk",
        _ => "ru",
    });
    out["hideLauncherDuringGame"] = json!(v["hideLauncherDuringGame"] == true);
    out["showSnapshots"] = json!(v["showSnapshots"] == true);
    out["useUniqueMods"] = json!(v["useUniqueMods"] != false);
    out["activeInstanceId"] = json!(text(&v, "activeInstanceId"));
    out["loader"] = json!(if loader == "fabric" {
        "Fabric"
    } else {
        &loader
    });
    out["modLoader"] = json!(loader);
    out["projectId"] = json!(first(&[text(&v, "projectId"), "unique"]));
    loader_versions(&v, &mut out);
    out
}
