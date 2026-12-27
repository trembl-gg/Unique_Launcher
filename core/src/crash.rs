use napi_derive::napi;
use serde_json::{json, Value};

// Only runtime diagnostics, not a list of version-specific mod bugs.
// A matched exception is evidence of the error, not attribution to a mod.
const RULES: &[(&str, &str, &str, &str)] = &[
    ("java.lang.OutOfMemoryError", "memory", "JVM", "confirmed"),
    (
        "java.lang.UnsupportedClassVersionError",
        "java",
        "JVM",
        "confirmed",
    ),
    (
        "net.fabricmc.loader.impl.FormattedException: Incompatible mods found",
        "dependency",
        "Fabric Loader",
        "confirmed",
    ),
    (
        "Missing mandatory dependencies:",
        "dependency",
        "Forge",
        "probable",
    ),
    (
        "java.lang.NoClassDefFoundError",
        "dependency",
        "JVM",
        "probable",
    ),
    (
        "org.spongepowered.asm.mixin.transformer.throwables.MixinTransformerError",
        "mixin",
        "Sponge Mixin",
        "probable",
    ),
    (
        "org.spongepowered.asm.mixin.injection.throwables.InjectionError",
        "mixin",
        "Sponge Mixin",
        "probable",
    ),
    ("java.util.zip.ZipException", "archive", "JVM", "probable"),
    ("GLFW error 65542", "graphics", "GLFW", "probable"),
];

#[napi]
pub fn analyze_crash(code: u32, text: String) -> Value {
    let mut report =
        json!({"revision":1,"range":"runtime","kind":"unknown","confidence":"unknown"});
    if code == 0xc0000005 {
        report["kind"] = json!("native");
        report["confidence"] = json!("confirmed");
        report["signature"] = json!("0xC0000005");
        let mut lines = text.lines();
        while let Some(line) = lines.next() {
            if line.trim().starts_with("# Problematic frame:") || line == "WER_MODULE" {
                let Some(frame) = lines.next() else { break };
                if let Some(module) = frame.split(['[', ']', '+', ' ', '\t']).find(|part| {
                    part.len() <= 96
                        && part.to_ascii_lowercase().ends_with(".dll")
                        && part
                            .bytes()
                            .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
                }) {
                    report["module"] = json!(module);
                    break;
                }
            }
        }
        return report;
    }
    if code == 0 {
        return report;
    }
    for line in text.lines().rev() {
        let trimmed = line.trim();
        if trimmed.contains("[WARN")
            || trimmed.contains("/WARN")
            || trimmed.contains("[INFO")
            || trimmed.contains("/INFO")
        {
            continue;
        }
        for &(pattern, kind, source, confidence) in RULES {
            if trimmed.contains(pattern) {
                return json!({"revision":1,"range":"runtime","kind":kind,"confidence":confidence,"source":source,"signature":pattern});
            }
        }
    }
    report
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ignores_warning_and_unknown() {
        for line in [
            "[main/WARN] java.lang.OutOfMemoryError",
            "Last mod in log: Example",
            "",
        ] {
            assert_eq!(analyze_crash(1, line.into())["kind"], "unknown");
        }
    }
    #[test]
    fn diagnoses_without_returning_secrets() {
        for (input, expected) in [
            ("java.lang.OutOfMemoryError", "memory"),
            ("java.lang.UnsupportedClassVersionError", "java"),
            ("java.lang.NoClassDefFoundError", "dependency"),
            (
                "org.spongepowered.asm.mixin.injection.throwables.InjectionError",
                "mixin",
            ),
        ] {
            let result = analyze_crash(1, format!("Caused by: {input}: private-token"));
            assert_eq!(result["kind"], expected);
            assert!(!result.to_string().contains("private-token"));
        }
    }
    #[test]
    fn native_crash_needs_frame_for_attribution() {
        assert!(analyze_crash(0xc0000005, "Last: suspect.dll".into())["module"].is_null());
        assert_eq!(
            analyze_crash(
                0xc0000005,
                "# Problematic frame:\n# C [test.dll+0xabc]".into()
            )["module"],
            "test.dll"
        );
    }
}
