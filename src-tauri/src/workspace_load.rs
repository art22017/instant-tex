use serde_json::{json, Value};
use std::{fs, io::ErrorKind, path::Path};

pub fn load(root: &Path) -> Value {
    match fs::read(root.join("workspace.json")) {
        Ok(bytes) => {
            let Ok(mut saved) = serde_json::from_slice::<Value>(&bytes) else {
                return Value::Null;
            };
            if let Some(data) = saved.as_object_mut() {
                data.remove("nativeConnections");
                // Only the native profile check can establish this signal.
                data.remove("firstRun");
            }
            saved
        }
        // An empty app profile is the only positive evidence. Missing or
        // damaged workspace data is not a fresh launch if there are settings,
        // any other old or partial data, or we could not inspect the directory.
        Err(error)
            if error.kind() == ErrorKind::NotFound
                && fs::read_dir(root).is_ok_and(|mut entries| entries.next().is_none()) =>
        {
            json!({"firstRun":true})
        }
        Err(_) => Value::Null,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    struct Profile(PathBuf);
    impl Profile {
        fn new() -> Self {
            let root = std::env::temp_dir()
                .join(format!("instant-workspace-load-{}", uuid::Uuid::new_v4()));
            fs::create_dir(&root).unwrap();
            Self(root)
        }
    }
    impl Drop for Profile {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn only_confirmed_empty_profile_reports_first_run() {
        let root = Profile::new();
        assert_eq!(load(&root.0), json!({"firstRun":true}));
        assert_eq!(load(&root.0.join("unknown")), Value::Null);
        assert!(fs::read_dir(&root.0).unwrap().next().is_none());
    }

    #[test]
    fn other_or_partial_state_disqualifies_an_absent_workspace() {
        for filename in ["appearance.json", "commands.json", "workspace.json.tmp"] {
            let root = Profile::new();
            fs::write(root.0.join(filename), b"{}").unwrap();
            assert_eq!(load(&root.0), Value::Null);
        }
    }

    #[test]
    fn broken_or_unreadable_workspace_is_not_a_first_run() {
        let root = Profile::new();
        let file = root.0.join("workspace.json");
        fs::write(&file, b"{truncated").unwrap();
        assert_eq!(load(&root.0), Value::Null);
        fs::remove_file(&file).unwrap();
        fs::create_dir(&file).unwrap();
        assert_eq!(load(&root.0), Value::Null);
    }

    #[test]
    fn existing_workspaces_are_preserved_and_cannot_forge_first_run() {
        let root = Profile::new();
        let path = root.0.join("workspace.json");
        let tabs = json!([{"id":"test","text":"preserve this","selection":{"ranges":[{"anchor":2,"head":2}],"main":0}}]);
        let saved = json!({"version":1,"tabs":tabs,"nativeConnections":{},"firstRun":true});
        let bytes = serde_json::to_vec(&saved).unwrap();
        fs::write(&path, &bytes).unwrap();
        assert_eq!(load(&root.0), json!({"version":1,"tabs":tabs}));
        assert_eq!(fs::read(&path).unwrap(), bytes);

        fs::write(&path, br#"{"version":1,"tabs":[]}"#).unwrap();
        assert_eq!(load(&root.0), json!({"version":1,"tabs":[]}));
    }
}
