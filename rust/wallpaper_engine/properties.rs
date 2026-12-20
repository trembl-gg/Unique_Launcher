use serde_json::{json, Value};

// Workshop projects are untrusted. Never pass paths, application shortcuts,
// commands or arbitrary JSON from a project or renderer to the CLI.
fn supported(definition: &Value, value: &Value) -> bool {
    match definition["type"].as_str() {
        Some("bool") => value.is_boolean(),
        Some("slider") => value.as_f64().is_some_and(|number| {
            let min = definition["min"].as_f64().unwrap_or(0.);
            let max = definition["max"].as_f64().unwrap_or(100.);
            (min..=max).contains(&number)
        }),
        Some("combo") => {
            (value.is_string() || value.is_number())
                && definition["options"]
                    .as_array()
                    .is_some_and(|options| options.iter().any(|option| option["value"] == *value))
        }
        Some("color") => value.as_str().is_some_and(|color| {
            let mut channels = color.split_ascii_whitespace();
            channels.clone().count() == 3
                && channels.all(|n| n.parse::<f64>().is_ok_and(|v| (0.0..=1.0).contains(&v)))
        }),
        Some("textinput") => value.as_str().is_some_and(|s| s.chars().count() <= 256),
        _ => false,
    }
}

pub(super) fn validated(definitions: &Value, settings: &Value, previous: &Value) -> Value {
    let volume = settings["volume"].as_u64().unwrap_or(0).min(100);
    let rate = settings["rate"].as_u64().unwrap_or(100).clamp(10, 200);
    let mut result = json!({"volume":volume,"rate":rate});
    if let Some(items) = definitions.as_object() {
        for (key, definition) in items {
            if key.is_empty()
                || key.len() > 96
                || !key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
                || matches!(key.as_str(), "volume" | "rate")
            {
                continue;
            }
            // Reset only previously edited keys. Untouched properties keep their
            // original engine values, even in projects with hundreds of controls.
            let value = match settings["properties"].get(key) {
                Some(value) => value,
                None if previous.get(key).is_some() => &definition["value"],
                None => continue,
            };
            if supported(definition, value) {
                result[key] = value.clone();
            }
        }
    }
    result
}

pub(super) fn argument(properties: &Value) -> Result<String, &'static str> {
    // Wallpaper Engine expects literal JSON inside a RAW block, not Windows
    // argv escaping. Escape every delimiter in the values as a JSON codepoint.
    let json = properties.to_string().replace('~', "\\u007e");
    if json.len() > 24000 {
        return Err("properties");
    }
    Ok(format!("RAW~({json})~END"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scoped_options_reject_unlisted_controls_and_unsafe_values() {
        let definitions = json!({
            "clock":{"type":"bool","value":false}, "color":{"type":"color"},
            "gain":{"type":"slider","min":0,"max":10}, "game":{"type":"combo","options":[{"value":"1"}]},
            "file":{"type":"scenetexture"}, "label":{"type":"textinput"}
        });
        let options = json!({"volume":200,"rate":0,"properties":{"file":"other", "location":"monitor","clock":true,
            "game":"2","gain":999, "color":"1 0 0", "label":")~END -monitor 0"}});
        let applied = validated(&definitions, &options, &Value::Null);
        assert_eq!(
            applied,
            json!({"volume":100,"rate":10,"clock":true,"color":"1 0 0","label":")~END -monitor 0"})
        );
        assert_eq!(argument(&applied).unwrap().matches(")~END").count(), 1);
        assert_eq!(
            validated(&definitions, &Value::Null, &applied)["clock"],
            false
        );
    }
}
