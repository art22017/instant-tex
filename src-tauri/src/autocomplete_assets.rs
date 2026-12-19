use serde::Serialize;
use std::{
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
};

pub(super) fn model_path(root: &Path) -> PathBuf {
    root.join("qwen-base-q4_k_m.gguf")
}

fn tokenizer_paths(root: &Path) -> [PathBuf; 2] {
    [
        root.join("tokenizer.json"),
        root.join("ov-int4/tokenizer.json"),
    ]
}

pub(super) fn tokenizer_path(root: &Path) -> Option<PathBuf> {
    tokenizer_paths(root).into_iter().find(|p| p.is_file())
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum FilePresence {
    Present,
    Missing,
    Unknown,
}

fn presence(path: &Path) -> FilePresence {
    match fs::metadata(path) {
        Ok(meta) if meta.is_file() => FilePresence::Present,
        Ok(_) => FilePresence::Missing,
        Err(e) if e.kind() == ErrorKind::NotFound || e.kind() == ErrorKind::NotADirectory => {
            FilePresence::Missing
        }
        Err(_) => FilePresence::Unknown,
    }
}

fn either(a: FilePresence, b: FilePresence) -> FilePresence {
    match (a, b) {
        (FilePresence::Present, _) | (_, FilePresence::Present) => FilePresence::Present,
        (FilePresence::Missing, FilePresence::Missing) => FilePresence::Missing,
        _ => FilePresence::Unknown,
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
pub(super) struct AssetReadiness {
    model: FilePresence,
    tokenizer: FilePresence,
}

// CPU and Vulkan use the same files. No file is opened or decoded here;
// presence says nothing about usable weights, the tokenizer, or the adapter.
pub(super) fn probe(root: &Path) -> AssetReadiness {
    let [first, legacy] = tokenizer_paths(root);
    AssetReadiness {
        model: presence(&model_path(root)),
        tokenizer: either(presence(&first), presence(&legacy)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        process,
        time::{SystemTime, UNIX_EPOCH},
    };

    struct Scratch(PathBuf);
    impl Scratch {
        fn new() -> Self {
            let nonce = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let root =
                std::env::temp_dir().join(format!("instant-assets-{}-{nonce}", process::id()));
            fs::create_dir(&root).unwrap();
            Self(root)
        }
    }
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn metadata_only_accepts_both_exact_tokenizer_locations_in_runtime_order() {
        let scratch = Scratch::new();
        let root = &scratch.0;
        assert_eq!(
            probe(root),
            AssetReadiness {
                model: FilePresence::Missing,
                tokenizer: FilePresence::Missing
            }
        );
        // Intentionally invalid contents: the discovery step must not load
        // these files or claim that this is a working configuration.
        fs::write(model_path(root), b"").unwrap();
        fs::write(root.join("other-tokenizer.json"), b"").unwrap();
        assert_eq!(probe(root).tokenizer, FilePresence::Missing);
        fs::create_dir(root.join("ov-int4")).unwrap();
        let [first, legacy] = tokenizer_paths(root);
        fs::write(&legacy, b"not JSON").unwrap();
        assert_eq!(
            probe(root),
            AssetReadiness {
                model: FilePresence::Present,
                tokenizer: FilePresence::Present
            }
        );
        assert_eq!(tokenizer_path(root), Some(legacy));
        fs::write(&first, b"not JSON").unwrap();
        assert_eq!(tokenizer_path(root), Some(first));
    }

    #[test]
    fn a_directory_cannot_count_as_a_model_or_tokenizer() {
        let scratch = Scratch::new();
        fs::create_dir(model_path(&scratch.0)).unwrap();
        fs::create_dir(scratch.0.join("tokenizer.json")).unwrap();
        assert_eq!(
            probe(&scratch.0),
            AssetReadiness {
                model: FilePresence::Missing,
                tokenizer: FilePresence::Missing
            }
        );
    }

    #[test]
    fn inaccessible_alternatives_are_not_mistaken_for_missing_files() {
        use FilePresence::*;
        assert_eq!(either(Missing, Unknown), Unknown);
        assert_eq!(either(Unknown, Missing), Unknown);
        assert_eq!(either(Unknown, Unknown), Unknown);
        assert_eq!(either(Unknown, Present), Present);
    }
}
