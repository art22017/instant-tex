use serde_json::{json, Value};
use std::{fs, io::Write, path::Path, sync::Mutex};
static WRITES: Mutex<()> = Mutex::new(());
fn short(v: &Value, limit: usize) -> String {
    v.as_str().unwrap_or("").chars().take(limit).collect()
}
fn bounded(v: &Value, min: f64, max: f64, fallback: f64) -> f64 {
    v.as_f64()
        .filter(|n| n.is_finite())
        .unwrap_or(fallback)
        .round()
        .clamp(min, max)
}
fn palette_color(v: &Value) -> Option<&str> {
    v.as_str().filter(|s| {
        s.strip_prefix('#')
            .is_some_and(|h| h.len() == 6 && h.bytes().all(|b| b.is_ascii_hexdigit()))
    })
}
fn validate(key: &str, v: Value) -> Result<Value, String> {
    match key {
        "appearance" => {
            let choice = |key: &str, allowed: &[&str], fallback: &str| {
                v[key].as_str().filter(|value| allowed.contains(value)).unwrap_or(fallback).to_owned()
            };
            let theme = choice("theme", &["system","neutralLight","neutralDark","light","amber","ocean","lavender","dark","graphite","midnight","plum","custom"], "system");
            let incoming = &v["customPalette"];
            let mut custom = serde_json::Map::new();
            for key in ["surface", "ink", "muted", "accent"] {
                if let Some(color) = palette_color(&incoming[key]) {
                    custom.insert(key.into(), json!(color));
                }
            }
            // Legacy custom themes might keep different source/preview colors.
            // Retain the source color; only fall back to page when it was unset.
            if let Some(color) = palette_color(&incoming["code"]).or_else(|| palette_color(&incoming["page"])) {
                custom.insert("code".into(), json!(color));
            }
            if let Some(dark) = incoming["dark"].as_bool() {
                custom.insert("dark".into(), json!(dark));
            }
            Ok(json!({
                "editorSize":bounded(&v["editorSize"],9.,40.,14.),
                "editorWeight":bounded(&v["editorWeight"],400.,800.,400.),
                "previewSize":bounded(&v["previewSize"],12.,40.,19.),
                "previewZoom":bounded(&v["previewZoom"],50.,250.,100.),
                "instantMeasure":choice("instantMeasure",&["reading","print"],"reading"),
                "editorFont":choice("editorFont",&["jetbrains","system","classic"],"jetbrains"),
                "previewFont":choice("previewFont",&["cmu","book","sans"],"cmu"),
                "frost":bounded(&v["frost"],0.,100.,52.),
                "grain":bounded(&v["grain"],0.,100.,10.),
                "motion":choice("motion",&["reduced","system"],"system"),
                "theme":theme,"customPalette":custom
            }))
        }
        "dictionary" => {
            let list = v.as_array().ok_or("Invalid dictionary")?;
            let re = regex::Regex::new(
                r"^\\(?:[a-zA-Z]+\*?(?:\{[a-zA-Z]+\*?\}|\[[a-zA-Z]+\]|\[|\\\{)?|[()\[\]])$",
            )
            .map_err(|e| e.to_string())?;
            Ok(Value::Array(list.iter().take(5000).filter(|e|e["name"].as_str().is_some_and(|s|re.is_match(s))&&e["template"].as_str().is_some_and(|s|s.chars().count()<1000)).map(|e|json!({"name":e["name"],"template":e["template"],"detail":short(&e["detail"],120),"uses":bounded(&e["uses"],0.,1000000.,0.)})).collect()))
        }
        "chats" => {
            let list = v.as_array().ok_or("Invalid chat history")?;
            let mut result = Vec::new();
            for chat in list
                .iter()
                .take(60)
                .filter(|c| c["id"].is_string() && c["turns"].is_array())
            {
                let mut c = chat.clone();
                c["id"] = json!(short(&c["id"], 100));
                let turns = c["turns"].as_array().unwrap();
                let mut cleaned = Vec::new();
                for t in turns
                    .iter()
                    .skip(turns.len().saturating_sub(50))
                    .filter(|t| t["question"].is_string() && t["answer"].is_string())
                {
                    let mut t = t.clone();
                    t["question"] = json!(short(&t["question"], 20000));
                    t["answer"] = json!(short(&t["answer"], 100000));
                    t["finished"] = json!(true);
                    let status = short(&t["status"], 500);
                    // A backend/OS diagnostic may contain words such as “responding”.
                    // Only exact app-owned transient states are interrupted on reload.
                    t["status"] = json!(match status.as_str() {
                        "Waiting for ChatGPT…" | "Preparing an edit…" | "Stopping…"
                        | "ChatGPT отвечает…" | "Codex готовит предложение…" | "Останавливаем…"
                        => "Interrupted",
                        other => other,
                    });
                    if t["diff"].is_object() && t["diff"]["status"] == "pending" {
                        t["diff"]["status"] = json!("interrupted");
                    }
                    if let Some(trace) = t["trace"].as_array() {
                        let trace: Vec<_> = trace
                            .iter()
                            .take(300)
                            .filter(|b| {
                                matches!(
                                    b["kind"].as_str(),
                                    Some("text" | "thinking" | "tool" | "error")
                                )
                            })
                            .map(|b| {
                                let mut b = b.clone();
                                for (k, n) in [
                                    ("id", 120),
                                    ("text", 100000),
                                    ("name", 100),
                                    ("args", 6000),
                                    ("result", 6000),
                                    ("status", 30),
                                ] {
                                    b[k] = json!(short(&b[k], n));
                                }
                                if b["status"] == "running" {
                                    b["status"] = json!("interrupted");
                                }
                                b
                            })
                            .collect();
                        t["trace"] = json!(trace);
                    }
                    cleaned.push(t);
                }
                c["turns"] = json!(cleaned);
                if c["selection"].is_object() {
                    c["selection"]["text"] = json!(short(&c["selection"]["text"], 200000));
                    c["selection"]["html"] = json!(short(&c["selection"]["html"], 24000));
                }
                result.push(c);
            }
            while serde_json::to_vec(&result)
                .map_err(|e| e.to_string())?
                .len()
                > 20_000_000
            {
                result.pop();
            }
            Ok(json!(result))
        }
        _ => Err("Unknown preference".into()),
    }
}
pub fn dispatch(root: &Path, command: &str, value: Value) -> Result<Value, String> {
    let key = command
        .split('-')
        .next()
        .ok_or("Invalid preference command")?;
    let file = root.join(format!(
        "{}.json",
        if key == "dictionary" { "commands" } else { key }
    ));
    if command.ends_with("load") {
        let fallback = if key == "appearance" {
            json!({})
        } else {
            json!([])
        };
        let v = fs::metadata(&file)
            .ok()
            .filter(|m| m.len() <= 24_000_000)
            .and_then(|_| fs::read(&file).ok())
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or(fallback.clone());
        return validate(key, v).or_else(|_| validate(key, fallback));
    }
    let value = validate(key, value)?;
    let _guard = WRITES.lock().map_err(|e| e.to_string())?;
    fs::create_dir_all(root).map_err(|e| e.to_string())?;
    let temp = file.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| {
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)
            .map_err(|e| e.to_string())?;
        f.write_all(&serde_json::to_vec(&value).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        f.sync_all().map_err(|e| e.to_string())?;
        drop(f);
        fs::rename(&temp, &file).map_err(|e| e.to_string())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result?;
    Ok(Value::Null)
}

#[cfg(test)]
mod appearance_tests {
    use super::*;
    #[test]
    fn dictionary_round_trips_commands_and_delimiters() {
        let root = std::env::temp_dir().join(format!("instant-dictionary-{}", uuid::Uuid::new_v4()));
        let valid = [r"\alpha", r"\begin{align*}", r"\(", r"\)", r"\[", r"\]"];
        let entries: Vec<_> = valid.iter()
            .chain(["bad name", r"\bad[["].iter())
            .map(|name| json!({"name": name, "template": name, "uses": 1}))
            .collect();
        let load = || dispatch(&root, "dictionary-load", Value::Null).unwrap();
        assert_eq!(load(), json!([]));
        dispatch(&root, "dictionary-save", json!(entries)).unwrap();
        let restored = load();
        fs::remove_file(root.join("commands.json")).unwrap();
        fs::remove_dir(root).unwrap();
        let names: Vec<_> = restored.as_array().unwrap().iter()
            .map(|e| e["name"].as_str().unwrap()).collect();
        assert_eq!(names, valid);
    }

    #[test]
    fn restoring_chat_interrupts_known_busy_labels_but_preserves_external_text() {
        let cases = [
            ("ChatGPT отвечает…", "Interrupted"),
            ("Preparing an edit…", "Interrupted"),
            ("Сервер «Мой сервис» не отвечает: test-42", "Сервер «Мой сервис» не отвечает: test-42"),
            ("Path: /пользователь/работает/история", "Path: /пользователь/работает/история"),
        ];
        for (old, expected) in cases {
            let question = "А файл «Готово»?";
            let answer = "Мой ответ: Готово";
            let chats = json!([{"id":"test","turns":[{"question":question,"answer":answer,"status":old}]}]);
            let cleaned = validate("chats", chats).unwrap();
            let turn = &cleaned[0]["turns"][0];
            assert_eq!(turn["status"], expected);
            assert_eq!(turn["question"], question);
            assert_eq!(turn["answer"], answer);
        }
    }

    #[test]
    fn preserves_existing_themes_and_defaults_new_settings() {
        let r = validate("appearance", json!({"theme":"lavender","editorSize":18,"customPalette":{"surface":"#112233","accent":"oops"}})).unwrap();
        assert_eq!(r["theme"], "lavender");
        assert_eq!(r["editorSize"], 18.);
        assert_eq!(r["editorWeight"], 400.);
        assert_eq!(r["grain"], 10.);
        let explicit = validate("appearance", json!({"editorWeight":500,"grain":18})).unwrap();
        assert_eq!(explicit["editorWeight"], 500.);
        assert_eq!(explicit["grain"], 18.);
        assert_eq!(r["editorFont"], "jetbrains");
        assert_eq!(r["motion"], "system");
        assert_eq!(r["customPalette"], json!({"surface":"#112233"}));
    }
    #[test]
    fn migrates_a_legacy_preview_override_to_the_single_workspace() {
        let legacy = json!({"theme":"custom","instantAppearance":"paper","softenPdf":false,
            "customPalette":{"surface":"#2a2a29","code":"#20201f","page":"#ffffff","border":"#000000"}});
        let r = validate("appearance", legacy).unwrap();
        assert_eq!(r["theme"], "custom");
        assert_eq!(r["customPalette"], json!({"surface":"#2a2a29","code":"#20201f"}));
        assert!(r.get("instantAppearance").is_none());
        assert!(r.get("softenPdf").is_none());
        let r = validate("appearance", json!({"customPalette":{"page":"#fefefe","code":"#nonhex"}})).unwrap();
        assert_eq!(r["customPalette"], json!({"code":"#fefefe"}));
    }
    #[test]
    fn roundtrips_appearance_without_coupling_it_to_document_contents() {
        let root = std::env::temp_dir().join(format!("instant-tex-appearance-{}", uuid::Uuid::new_v4()));
        let old = json!({"theme":"ocean","customPalette":{"ink":"#203040"},"editorSize":17,"editorWeight":670});
        dispatch(&root, "appearance-save", old).unwrap();
        let first = dispatch(&root, "appearance-load", Value::Null).unwrap();
        assert_eq!(first["theme"], "ocean");
        assert_eq!(first["grain"], 10.);
        assert_eq!(first["editorWeight"], 670.);
        let mut new = first.clone();
        new["theme"] = json!("system");
        new["grain"] = json!(0.);
        new["previewFont"] = json!("book");
        new["instantMeasure"] = json!("print");
        dispatch(&root, "appearance-save", new.clone()).unwrap();
        let again = dispatch(&root, "appearance-load", Value::Null).unwrap();
        assert_eq!(again, new);
        assert_eq!(fs::read_dir(&root).unwrap().count(), 1);
        fs::remove_file(root.join("appearance.json")).unwrap();
        fs::remove_dir(root).unwrap();
    }
    #[test]
    fn accepts_named_appearance_values_only() {
        let r = validate("appearance", json!({"theme":"midnight","editorFont":"system","previewFont":"sans","frost":117,"grain":-9,"motion":"reduced"})).unwrap();
        assert_eq!(r["theme"], "midnight");
        assert_eq!(r["editorFont"], "system");
        assert_eq!(r["previewFont"], "sans");
        assert_eq!(r["frost"], 100.);
        assert_eq!(r["grain"], 0.);
        assert_eq!(r["motion"], "reduced");
        let r = validate("appearance", json!({"theme":"url(unknown)","editorFont":"unknown","previewFont":[],"motion":"invalid"})).unwrap();
        assert_eq!(r["theme"], "system");
        assert_eq!(r["editorFont"], "jetbrains");
        assert_eq!(r["previewFont"], "cmu");
        assert_eq!(r["motion"], "system");
    }
}
