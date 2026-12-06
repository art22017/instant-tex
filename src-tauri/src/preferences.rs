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
fn validate(key: &str, v: Value) -> Result<Value, String> {
    match key {
        "appearance" => {
            let theme=match v["theme"].as_str(){Some("dark"|"ocean"|"lavender"|"amber"|"custom")=>v["theme"].as_str().unwrap(),_=>"light"};
            let mut custom=serde_json::Map::new();
            for key in ["surface","page","ink","muted","border","hover","code","selected","chat","chatInput","chatBorder","accent"] {
                if let Some(color)=v["customPalette"][key].as_str().filter(|s|s.len()==7&&s.starts_with('#')&&s[1..].bytes().all(|b|b.is_ascii_hexdigit())){custom.insert(key.into(),json!(color));}
            }
            if v["customPalette"]["dark"].is_boolean(){custom.insert("dark".into(),v["customPalette"]["dark"].clone());}
            Ok(json!({"editorSize":bounded(&v["editorSize"],9.,40.,14.),"editorWeight":bounded(&v["editorWeight"],400.,800.,670.),"previewSize":bounded(&v["previewSize"],12.,40.,19.),"previewZoom":bounded(&v["previewZoom"],50.,250.,100.),"theme":theme,"customPalette":custom}))
        }
        "dictionary" => {
            let list = v.as_array().ok_or("Invalid dictionary")?;
            let re = regex::Regex::new(
                r"^\\(?:[a-zA-Z]+\*?(?:\{[a-zA-Z]+\*?\}|\[[a-zA-Z]+\]|\[|\\\{)?|[()[\]])$",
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
                    t["status"] = json!(if status.contains("работает")
                        || status.contains("отвечает")
                    {
                        "Прервано"
                    } else {
                        &status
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
