use crate::storage::Store;
use serde_json::Value;
use std::{fs, time::{SystemTime, UNIX_EPOCH}};

#[test]
fn fixture_import_reads_and_saves_settings_without_touching_source() {
    let suffix = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    let folder = std::env::temp_dir().join(format!(
        "unique-native-fixture-{}-{suffix}", std::process::id()
    ));
    fs::create_dir_all(&folder).unwrap();
    let source = folder.join("launcher-data.json");
    let fixture = br#"{
      "lastSession":{"nickname":"FixtureUser","mode":"offline"},
      "settings":{"language":"en","memory":{"max":4096}},
      "userSettings":{"FixtureUser":{"language":"uk","memory":{"max":6144}}},
      "buildInstances":{"FixtureUser":[{"id":"inst_fixture","name":"Fixture","minecraftVersion":"1.20.1","loader":"fabric","source":"custom"}]}
    }"#;
    fs::write(&source, fixture).unwrap();

    let result = (|| {
        let mut store = Store::open(folder.clone())?;
        assert!(store.imported);
        let initial = store.settings();
        assert_eq!(initial["language"], "uk");
        assert_eq!(initial["memory"]["max"], 6144);
        assert_eq!(store.instances().len(), 1);
        assert_eq!(store.instances()[0]["id"], "inst_fixture");

        store.set_settings(serde_json::json!({
            "language":"en", "memory":{"max":4096}, "appearance":{"reduceMotion":true}
        }))?;
        assert_eq!(fs::read(&source).map_err(|e| e.to_string())?, fixture);
        let saved = fs::read(folder.join("native-rust.json")).map_err(|e| e.to_string())?;
        let saved: Value = serde_json::from_slice(&saved).map_err(|e| e.to_string())?;
        assert_eq!(saved["userSettings"]["FixtureUser"]["language"], "en");
        assert_eq!(saved["userSettings"]["FixtureUser"]["memory"]["max"], 4096);
        assert_eq!(saved["lastSession"]["nickname"], "FixtureUser");

        let reopened = Store::open(folder.clone())?;
        assert!(!reopened.imported);
        assert_eq!(reopened.settings()["language"], "en");
        assert_eq!(reopened.instances().len(), 1);
        Ok::<(), String>(())
    })();
    let _ = fs::remove_dir_all(&folder);
    result.unwrap();
}
