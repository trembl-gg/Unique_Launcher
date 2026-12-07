use crate::{first, number, text};
use napi_derive::napi;
use serde_json::{json, Value};

fn map(v: &Value, f: fn(&Value) -> Value) -> Value {
    json!(v
        .as_array()
        .into_iter()
        .flatten()
        .map(f)
        .collect::<Vec<_>>())
}
fn strings(v: &Value) -> Value {
    map(v, |x| {
        if x.is_string() {
            x.clone()
        } else {
            json!(x.to_string())
        }
    })
}
fn kind(raw: &str) -> &'static str {
    match raw
        .to_ascii_lowercase()
        .replace(['_', ' ', '-'], "")
        .as_str()
    {
        "resourcepacks" | "resourcepack" => "resourcepack",
        "shaderpack" | "shaderpacks" | "shader" => "shader",
        "modpack" | "modpacks" => "modpack",
        _ => "mod",
    }
}
#[napi]
pub fn normalize_modrinth_project(hit: Value) -> Value {
    let t = kind(first(&[text(&hit, "project_type"), text(&hit, "type")]));
    let slug = text(&hit, "slug");
    let license = &hit["license"];
    json!({"id":first(&[text(&hit,"project_id"),text(&hit,"id")]), "type":t, "slug":slug,
    "title":first(&[text(&hit,"title"),slug,"Modrinth project"]), "description":first(&[text(&hit,"description"),text(&hit,"summary")]),
    "author":text(&hit,"author"),"iconUrl":text(&hit,"icon_url"),"downloads":number(&hit["downloads"]).unwrap_or(0.),"follows":number(&hit["follows"]).or_else(|| number(&hit["followers"])).unwrap_or(0.),
    "dateCreated":first(&[text(&hit,"date_created"),text(&hit,"published")]),"dateModified":first(&[text(&hit,"date_modified"),text(&hit,"updated")]),"clientSide":text(&hit,"client_side"),"serverSide":text(&hit,"server_side"),
    "license":first(&[license.as_str().unwrap_or(""),text(license,"id"),text(license,"name")]),"sourceUrl":text(&hit,"source_url"),"issuesUrl":text(&hit,"issues_url"),"wikiUrl":text(&hit,"wiki_url"),"discordUrl":text(&hit,"discord_url"),
    "projectUrl": if slug.is_empty(){String::new()}else{format!("https://modrinth.com/{t}/{slug}")},"latestVersion":text(&hit,"latest_version"),"versions":strings(&hit["versions"]),"categories":strings(hit.get("display_categories").filter(|v|v.is_array()).unwrap_or(&hit["categories"])),"loaders":strings(&hit["loaders"]),"gameVersions":strings(&hit["game_versions"])})
}
#[napi]
pub fn normalize_modrinth_version(v: Value) -> Value {
    json!({"id":text(&v,"id"),"projectId":text(&v,"project_id"),"authorId":text(&v,"author_id"),"name":first(&[text(&v,"name"),text(&v,"version_number"),"Version"]),"versionNumber":text(&v,"version_number"),"versionType":text(&v,"version_type"),"datePublished":text(&v,"date_published"),"downloads":number(&v["downloads"]).unwrap_or(0.),"featured":v["featured"]==true,"gameVersions":strings(&v["game_versions"]),"loaders":strings(&v["loaders"]),"files":map(&v["files"],|f|json!({"filename":text(f,"filename"),"url":text(f,"url"),"primary":f["primary"]==true,"size":number(&f["size"]).unwrap_or(0.),"fileType":text(f,"file_type"),"hashes":f.get("hashes").filter(|h|h.is_object()).cloned().unwrap_or(json!({}))})),"dependencies":map(&v["dependencies"],|d|json!({"projectId":text(d,"project_id"),"versionId":text(d,"version_id"),"fileName":text(d,"file_name"),"dependencyType":text(d,"dependency_type")}))})
}
#[napi]
pub fn compatible_versions(game: String) -> Vec<String> {
    let game = game.trim();
    if game.is_empty() {
        return vec![];
    }
    let mut out = vec![game.to_owned()];
    let p: Vec<_> = game.split('.').collect();
    if let [a, b, c] = p.as_slice() {
        if let (Ok(major), Ok(minor), Ok(patch)) =
            (a.parse::<u32>(), b.parse::<u32>(), c.parse::<u32>())
        {
            // A custom version id must not expand into millions of catalogue requests.
            if patch <= 128 {
                for n in (1..patch).rev() {
                    out.push(format!("{major}.{minor}.{n}"));
                }
                out.push(format!("{major}.{minor}"));
            }
        }
    }
    out
}
#[napi]
pub fn catalogue_query(payload: Value, project_type: String, loader: String) -> Option<Value> {
    let query = text(&payload, "query");
    let mut facets = vec![vec![format!("project_type:{project_type}")]];
    let games = compatible_versions(text(&payload, "minecraftVersion").into());
    if !games.is_empty() {
        facets.push(games.iter().map(|v| format!("versions:{v}")).collect());
    }
    if matches!(project_type.as_str(), "mod" | "modpack") && !loader.is_empty() {
        facets.push(vec![format!("categories:{loader}")]);
    } else if project_type == "mod" {
        return None;
    }
    if project_type == "mod" {
        facets.push(vec![
            "client_side:required".into(),
            "client_side:optional".into(),
        ]);
    }
    if let t @ ("release" | "beta" | "alpha") = text(&payload, "versionType") {
        facets.push(vec![format!("version_type:{t}")]);
    }
    let license = text(&payload, "license");
    if !license.is_empty() {
        facets.push(vec![format!("license:{license}")]);
    }
    for group in payload["facets"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_array)
    {
        let f: Vec<_> = group
            .iter()
            .filter_map(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .collect();
        if !f.is_empty() {
            facets.push(f);
        }
    }
    let index = match text(&payload, "index") {
        s @ ("relevance" | "downloads" | "follows" | "newest" | "updated") => s,
        _ if query.is_empty() => "downloads",
        _ => "relevance",
    };
    Some(
        json!({"query":query,"facets":json!(facets).to_string(),"index":index,"limit":number(&payload["limit"]).filter(|n|*n!=0.).unwrap_or(12.).clamp(1.,24.) as u32,"offset":number(&payload["offset"]).unwrap_or(0.).max(0.) as u32}),
    )
}
#[napi]
pub fn select_version_file(version: Value, extensions: Vec<String>) -> Option<Value> {
    let ext: Vec<_> = extensions
        .iter()
        .filter(|s| !s.is_empty())
        .map(|s| s.to_ascii_lowercase())
        .collect();
    let candidates = version["files"].as_array()?.iter().filter(|file| {
        let name = text(file, "filename").to_ascii_lowercase();
        (ext.is_empty() || ext.iter().any(|s| name.ends_with(s)))
            && !matches!(
                text(file, "file_type"),
                "sources-jar" | "dev-jar" | "javadoc-jar" | "signature"
            )
    });
    candidates
        .clone()
        .find(|f| f["primary"] == true)
        .or_else(|| candidates.into_iter().next())
        .cloned()
}
