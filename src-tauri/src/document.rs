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
    let mime = if p.extension().is_some_and(|e| e == "bib") {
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
    if p.extension().is_some_and(|e| e == "itex") {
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
pub fn save(p: &Path, v: Value, before_write: impl Fn() -> Result<(),String>) -> Result<(), String> {
    let v = validate(v)?;
    if p.extension().is_some_and(|e| e == "itex") {
        before_write()?;
        return fs::write(
            p,
            json!({"format":"instant-tex","version":1,"text":v["text"],"assets":v["assets"]})
                .to_string(),
        )
        .map_err(err);
    }
    let root = p.parent().unwrap().canonicalize().map_err(err)?;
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
        if target.exists() {
            if fs::read(&target).map_err(err)? != bytes {
                return Err(format!(
                    "Attachment {n} already exists with different content"
                ));
            }
        } else {
            use std::io::Write;
            fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&target)
                .map_err(err)?
                .write_all(&bytes)
                .map_err(err)?;
        }
    }
    before_write()?;
    fs::write(p, v["text"].as_str().unwrap()).map_err(err)
}
