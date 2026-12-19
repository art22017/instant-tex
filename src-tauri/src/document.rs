#[path = "atomic_file.rs"]
mod atomic_file;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{fs, path::Path};
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn safe(s: &str) -> bool {
    !s.contains(['\\', ':'])
        && s.len() < 200
        && s.split('/').all(|p| {
            !p.is_empty()
                && p != "."
                && p != ".."
                && p.chars().all(|c| c.is_alphanumeric() || "_. -".contains(c))
        })
}
pub fn resource(p: &Path) -> Result<Value, String> {
    if fs::metadata(p).map_err(err)?.len() > 16 * 1024 * 1024 {
        return Err("Attachment exceeds 16 MB".into());
    }
    let b = fs::read(p).map_err(err)?;
    if b.len() > 16 * 1024 * 1024 {
        return Err("Attachment exceeds 16 MB".into());
    }
    let mime = if p.extension().is_some_and(|e| e.eq_ignore_ascii_case("bib")) {
        "application/x-bibtex"
    } else if b.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if b.starts_with(b"\xff\xd8\xff") {
        "image/jpeg"
    } else if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") {
        "image/gif"
    } else if b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP") {
        "image/webp"
    } else {
        return Err("Unsupported attachment format".into());
    };
    let data = if mime == "application/x-bibtex" {
        String::from_utf8(b).map_err(err)?
    } else {
        STANDARD.encode(b)
    };
    Ok(json!({"name":p.file_name().unwrap().to_string_lossy(),"mime":mime,"data":data}))
}
pub fn open(p: &Path) -> Result<Value, String> {
    if fs::metadata(p).map_err(err)?.len() > 100 * 1024 * 1024 {
        return Err("Document too large".into());
    }
    let text = fs::read_to_string(p)
        .map_err(err)?
        .trim_start_matches('\u{feff}')
        .to_owned();
    if p.extension().is_some_and(|e| e.eq_ignore_ascii_case("itex")) {
        let v: Value = serde_json::from_str(&text).map_err(err)?;
        if v["format"] != "instant-tex" || v["version"] != 1 {
            return Err("Unknown document format".into());
        }
        return validate(json!({"text":v["text"],"assets":v["assets"]}));
    }
    let root = p.parent().unwrap().canonicalize().map_err(err)?;
    let re =
        regex::Regex::new(r"\\includegraphics(?:\[[^\]]*\])?\{([^}]+)\}|\\bibliography\{([^}]+)\}")
            .unwrap();
    let mut assets = serde_json::Map::new();
    for c in re.captures_iter(&text) {
        let names = if let Some(n) = c.get(1) {
            vec![n.as_str().to_owned()]
        } else {
            c[2].split(',')
                .map(|s| format!("{}.bib", s.trim().trim_end_matches(".bib")))
                .collect()
        };
        for n in names {
            if !safe(&n) {
                continue;
            }
            if let Ok(path) = root.join(&n).canonicalize() {
                if path.starts_with(&root) {
                    if let Ok(mut a) = resource(&path) {
                        a.as_object_mut().unwrap().remove("name");
                        assets.insert(n, a);
                    }
                }
            }
        }
    }
    validate(json!({"text":text,"assets":assets}))
}
pub fn validate(v: Value) -> Result<Value, String> {
    if v["text"].as_str().ok_or("Invalid document")?.len() > 2_000_000 {
        return Err("Text exceeds 2 MB".into());
    }
    let mut total = 0;
    let assets = v["assets"].as_object().ok_or("Invalid attachments")?;
    if assets.len() > 200 {
        return Err("Too many attachments".into());
    }
    for (n, a) in assets {
        if !safe(n) {
            return Err("Unsafe attachment name".into());
        }
        let s = a["data"].as_str().ok_or("Invalid attachment")?;
        let b = if a["mime"] == "application/x-bibtex" {
            s.as_bytes().to_vec()
        } else {
            if s.len() > 24 * 1024 * 1024 {
                return Err("Attachment too large".into());
            }
            let b = STANDARD.decode(s).map_err(err)?;
            let mime = if b.starts_with(b"\x89PNG\r\n\x1a\n") {
                "image/png"
            } else if b.starts_with(b"\xff\xd8\xff") {
                "image/jpeg"
            } else if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") {
                "image/gif"
            } else if b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP") {
                "image/webp"
            } else {
                return Err("Invalid image format".into());
            };
            if a["mime"].as_str() != Some(mime) {
                return Err("Image MIME mismatch".into());
            }
            b
        };
        if b.len() > 16 * 1024 * 1024 {
            return Err("Attachment too large".into());
        }
        total += b.len();
    }
    if total > 64 * 1024 * 1024 {
        return Err("Attachments exceed 64 MB".into());
    }
    Ok(v)
}
pub fn save(
    p: &Path,
    v: Value,
    before_write: impl Fn() -> Result<(), String>,
) -> Result<(), String> {
    let v = validate(v)?;
    if p.extension().is_some_and(|e| e.eq_ignore_ascii_case("itex")) {
        before_write()?;
        let bytes =
            json!({"format":"instant-tex","version":1,"text":v["text"],"assets":v["assets"]})
                .to_string();
        return atomic_file::replace(p, bytes.as_bytes(), before_write);
    }
    let root = p.parent().unwrap().canonicalize().map_err(err)?;
    before_write()?;
    let mut missing = Vec::new();
    for (n, a) in v["assets"].as_object().unwrap() {
        let target = root.join(n);
        fs::create_dir_all(target.parent().unwrap()).map_err(err)?;
        if !target
            .parent()
            .unwrap()
            .canonicalize()
            .map_err(err)?
            .starts_with(&root)
            || fs::symlink_metadata(&target).is_ok_and(|m| m.file_type().is_symlink())
        {
            return Err("Attachment escapes document directory".into());
        }
        let s = a["data"].as_str().unwrap();
        let bytes = if a["mime"] == "application/x-bibtex" {
            s.as_bytes().to_vec()
        } else {
            STANDARD.decode(s).map_err(err)?
        };
        // A new attachment must never consume the document's own file name.
        if target
            .parent()
            .and_then(|x| x.canonicalize().ok())
            .as_deref()
            == Some(root.as_path())
            && target.file_name().zip(p.file_name()).is_some_and(|(a, b)| {
                a == b
                    || (cfg!(windows)
                        && a.to_string_lossy()
                            .eq_ignore_ascii_case(&b.to_string_lossy()))
            })
        {
            return Err("An attachment has the same name as the document".into());
        }
        if target.exists() {
            if fs::read(&target).map_err(err)? != bytes {
                return Err(format!(
                    "Attachment {n} already exists with different content"
                ));
            }
        } else {
            missing.push((target, bytes));
        }
    }
    atomic_file::replace(p, v["text"].as_str().unwrap().as_bytes(), || {
        before_write()?;
        // Existing resources are never overwritten. Main document goes last;
        // a later failure can leave a complete orphan sidecar, not a truncated one.
        for (path, bytes) in &missing {
            atomic_file::create_only(path, bytes).map_err(err)?;
        }
        before_write()
    })
}

#[cfg(test)]
mod save_tests {
    use super::*;
    struct Area(std::path::PathBuf);
    impl Area {
        fn new() -> Self {
            let p = std::env::temp_dir().join(format!("instant-doc-test-{}", uuid::Uuid::new_v4()));
            fs::create_dir(&p).unwrap();
            Self(p)
        }
    }
    impl Drop for Area {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn bib(v: &str) -> Value {
        json!({"mime":"application/x-bibtex","data":v})
    }
    #[test]
    fn actual_tex_and_itex_roundtrip_with_bibliography() {
        let d = Area::new();
        for ext in ["tex", "itex"] {
            let p = d.0.join(format!("synthetic.{ext}"));
            let doc = json!({"text":"\\bibliography{synthetic}","assets":{"synthetic.bib":bib("@book{a,title={Test}}")}});
            save(&p, doc.clone(), || Ok(())).unwrap();
            assert_eq!(open(&p).unwrap(), doc);
        }
    }
    #[test]
    fn differing_existing_asset_fails_before_creating_any_new_sidecar() {
        let d = Area::new();
        let p = d.0.join("synthetic.tex");
        fs::write(&p, b"previous").unwrap();
        fs::write(d.0.join("z.bib"), b"other version").unwrap();
        let v = json!({"text":"new","assets":{"a.bib":bib("new one"),"z.bib":bib("different")}});
        assert!(save(&p, v, || Ok(())).is_err());
        assert_eq!(fs::read(&p).unwrap(), b"previous");
        assert!(!d.0.join("a.bib").exists());
        assert_eq!(fs::read(d.0.join("z.bib")).unwrap(), b"other version");
    }
    #[test]
    fn document_and_attachment_must_not_share_a_name() {
        let d = Area::new();
        let p = d.0.join("fixture.tex");
        let v = json!({"text":"new doc","assets":{"fixture.tex":bib("bib data")}});
        assert!(save(&p, v, || Ok(())).is_err());
        assert!(!p.exists());
    }
    #[test]
    fn abort_before_publication_leaves_previous_document() {
        let d = Area::new();
        for ext in ["itex", "tex"] {
            let p = d.0.join(format!("previous.{ext}"));
            fs::write(&p, b"old").unwrap();
            let doc = json!({"text":"new","assets":{"a.bib":bib("new sidecar")}});
            assert!(save(&p, doc, || Err("cancelled".into())).is_err());
            assert_eq!(fs::read(&p).unwrap(), b"old");
            assert!(!d.0.join("a.bib").exists());
        }
    }
}
