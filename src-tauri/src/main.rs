#![cfg_attr(windows, windows_subsystem = "windows")]

use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::{Emitter, Manager};
mod ai;
mod autocomplete;
mod document;
mod export;
mod preferences;
mod watch;
struct State {
    tabs: Mutex<std::collections::HashMap<String, Option<(PathBuf,String,String)>>>,
    root: PathBuf,
    file: Mutex<Option<(PathBuf, String, String)>>,
    dirty: AtomicBool,
    closing: AtomicBool,
    ac: Arc<autocomplete::Autocomplete>,
}
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn revision(v: &Value) -> String {
    format!("{:x}", Sha256::digest(v.to_string()))
}
use document::open;
#[tauri::command]
async fn dispatch(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    command: String,
    value: Value,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("Unknown sender".into());
    }
    if command.starts_with("ai-") || command.starts_with("work-") {
        return ai::dispatch(app, &command, value).await;
    }
    if command == "export-draft" {
        return export::dispatch(app, value).await;
    }
    let state = app.state::<State>();
    match command.as_str() {
        "window-theme" => {
            #[cfg(windows)]
            {
                use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute,DWMWA_BORDER_COLOR,DWMWA_CAPTION_COLOR,DWMWA_TEXT_COLOR};
                let parse=|key:&str|->Result<u32,String>{let s=value[key].as_str().ok_or("Invalid window color")?;let s=s.strip_prefix('#').ok_or("Invalid window color")?;if s.len()!=6||!s.bytes().all(|b|b.is_ascii_hexdigit()){return Err("Invalid window color".into());}let rgb=u32::from_str_radix(s,16).map_err(err)?;Ok((rgb&0xff0000)>>16|(rgb&0x00ff00)|((rgb&0x0000ff)<<16))};
                let hwnd=window.hwnd().map_err(err)?;
                for (attribute,key) in [(DWMWA_CAPTION_COLOR,"caption"),(DWMWA_TEXT_COLOR,"text"),(DWMWA_BORDER_COLOR,"border")] { let color=parse(key)?; unsafe { let _=DwmSetWindowAttribute(hwnd.0 as _,attribute as u32,&color as *const u32 as _,std::mem::size_of::<u32>() as u32); } }
            }
            Ok(Value::Null)
        }
        "workspace-load" => { Ok(fs::read(state.root.join("workspace.json")).ok().and_then(|b|serde_json::from_slice::<Value>(&b).ok()).map(|mut v|{v.as_object_mut().map(|o|o.remove("nativeConnections"));v}).unwrap_or(Value::Null)) },
        "workspace-save" => { static WRITES: std::sync::Mutex<()> = std::sync::Mutex::new(()); let _guard=WRITES.lock().map_err(err)?; if !value["tabs"].is_array() || value["tabs"].as_array().unwrap().len()>100 {return Err("Invalid workspace".into());} let mut value=value; let mut connections=state.tabs.lock().unwrap().clone(); if let Some(id)=value["active"].as_str(){connections.insert(id.to_owned(),state.file.lock().unwrap().clone());} value["nativeConnections"]=serde_json::to_value(connections).map_err(err)?; let data=serde_json::to_vec(&value).map_err(err)?;if data.len()>100*1024*1024{return Err("Workspace exceeds 100 MB".into());} let temp=state.root.join("workspace.json.tmp");fs::write(&temp,data).map_err(err)?;fs::rename(temp,state.root.join("workspace.json")).map_err(err)?;Ok(Value::Null) },
        "file-tab" => { let mut tabs=state.tabs.lock().unwrap(); let mut file=state.file.lock().unwrap(); if let Some(from)=value["from"].as_str(){tabs.insert(from.to_owned(),file.clone());} *file=value["to"].as_str().and_then(|id|tabs.remove(id)).flatten(); Ok(Value::Null) },
        "autocomplete-status" => serde_json::to_value(state.ac.status()).map_err(err),
        "autocomplete-configure" => serde_json::to_value(
            state
                .ac
                .configure(serde_json::from_value(value).map_err(err)?)?,
        )
        .map_err(err),
        "autocomplete-cancel" => {
            state.ac.cancel();
            Ok(Value::Null)
        }
        "autocomplete-start" | "autocomplete-stop" | "autocomplete-complete" => {
            let ac = state.ac.clone();
            tauri::async_runtime::spawn_blocking(move || match command.as_str() {
                "autocomplete-start" => serde_json::to_value(ac.start()?).map_err(err),
                "autocomplete-stop" => serde_json::to_value(ac.stop()?).map_err(err),
                _ => {
                    serde_json::to_value(ac.complete(serde_json::from_value(value).map_err(err)?)?)
                        .map_err(err)
                }
            })
            .await
            .map_err(err)?
        }
        "autocomplete-folder" => {
            std::process::Command::new("explorer.exe")
                .arg(state.root.join("autocomplete"))
                .spawn()
                .map_err(err)?;
            Ok(Value::Null)
        }
        "dirty" => {
            state.dirty.store(value == true, Ordering::SeqCst);
            Ok(Value::Null)
        }
        "file-detach" => {
            *state.file.lock().unwrap() = None;
            Ok(Value::Null)
        }
        "confirm-replace" => Ok(json!(
            rfd::AsyncMessageDialog::new()
                .set_title("Заменить черновик?")
                .set_description("Текущий текст не сохранён.")
                .set_buttons(rfd::MessageButtons::OkCancel)
                .show()
                .await
                == rfd::MessageDialogResult::Ok
        )),
        "open-text" => {
            let Some(f) = rfd::AsyncFileDialog::new()
                .add_filter("Documents", &["itex", "tex", "txt", "md"])
                .pick_file()
                .await
            else {
                return Ok(Value::Null);
            };
            let p = f.path().to_owned();
            let mut d = open(&p)?;
            let r = revision(&d);
            let id = uuid::Uuid::new_v4().to_string();
            d["name"] = json!(p.file_name().unwrap().to_string_lossy());
            d["watch"] = json!({"id":id,"revision":r});
            *state.file.lock().unwrap() = Some((p, id, r));
            Ok(d)
        }
        "save-text" => {
            let existing = if value["saveAs"]==true {None} else {state.file.lock().unwrap().clone()};
            let p = if let Some((p, ref id, ref r)) = existing {
                let actual = revision(&open(&p)?);
                if value["fileRevision"].as_str() != Some(actual.as_str()) || actual != *r {
                    let mut d = open(&p)?;
                    d["type"] = json!("changed");
                    d["id"] = json!(id);
                    d["revision"] = json!(actual);
                    let _ = app.emit("file-event", d);
                    if let Some((_, _, r)) = state.file.lock().unwrap().as_mut() {
                        *r = actual;
                    }
                    return Err(
                        "Файл изменился извне. Дождись объединения правок и сохрани ещё раз."
                            .into(),
                    );
                }
                p
            } else {
                let Some(f) = rfd::AsyncFileDialog::new()
                    .set_file_name(if value["assets"].as_object().is_some_and(|a|!a.is_empty()) {"Draft.itex"} else {"Draft.tex"})
                    .add_filter("Instant TeX", &["itex"])
                    .add_filter("LaTeX / UTF-8", &["tex", "txt"])
                    .save_file()
                    .await
                else {
                    return Ok(Value::Null);
                };
                f.path().to_owned()
            };
            let doc = json!({"text":value["text"],"assets":value["assets"]});
            document::save(&p, doc.clone(), || {
 let current=state.file.lock().unwrap().clone();
 if let Some((ref path,ref id,_))=current {if path==&p && value["saveAs"]!=true {
 let mut actual_doc=open(&p)?;let actual=revision(&actual_doc);
 if value["fileRevision"].as_str()!=Some(actual.as_str()) {
 actual_doc["type"]=json!("changed");actual_doc["id"]=json!(id);actual_doc["revision"]=json!(actual);
 let _=app.emit("file-event",actual_doc);
 if let Some((_,_,r))=state.file.lock().unwrap().as_mut(){*r=actual;}
 return Err("File changed externally; merge before saving".into());
 }}}
 Ok(())
})?;
            let r = revision(&doc);
            let id = uuid::Uuid::new_v4().to_string();
            *state.file.lock().unwrap() = Some((p.clone(), id.clone(), r.clone()));
            state.dirty.store(false, Ordering::SeqCst);
            Ok(
                json!({"name":p.file_name().unwrap().to_string_lossy(),"watch":{"id":id,"revision":r}}),
            )
        }
        "dictionary-load" | "appearance-load" | "chats-load" | "dictionary-save"
        | "appearance-save" | "chats-save" => preferences::dispatch(&state.root, &command, value),
        "import-resources" => {
            let Some(files) = rfd::AsyncFileDialog::new()
                .add_filter(
                    "Images / BibTeX",
                    &["png", "jpg", "jpeg", "webp", "gif", "bib"],
                )
                .pick_files()
                .await
            else {
                return Ok(json!([]));
            };
            if files.len() > 200 {
                return Err("Too many attachments".into());
            }
            let mut values = Vec::new();
            for f in files {
                values.push(document::resource(f.path())?);
            }
            Ok(json!(values))
        }
        "copy-text" => {
            arboard::Clipboard::new()
                .map_err(err)?
                .set_text(value.as_str().ok_or("Invalid text")?)
                .map_err(err)?;
            Ok(json!(true))
        }
        _ => Err(format!("Command not yet integrated: {command}")),
    }
}
fn main() {
    let root = std::env::var_os("APPDATA").map(PathBuf::from).unwrap_or_else(|| std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join(".config"))).join("InstantTeX");
    fs::create_dir_all(&root).unwrap();
    let ac = Arc::new(autocomplete::Autocomplete::new(root.join("autocomplete")));
    tauri::Builder::default()
        .manage(State {
            tabs: Mutex::new(fs::read(root.join("workspace.json")).ok().and_then(|b|serde_json::from_slice::<Value>(&b).ok()).and_then(|v|serde_json::from_value(v["nativeConnections"].clone()).ok()).unwrap_or_default()),
            root,
            file: Mutex::new(None),
            dirty: AtomicBool::new(false),
            closing: AtomicBool::new(false),
            ac,
        })
        .setup(|app| {
            #[cfg(feature="preview-dev")]
            app.add_capability(json!({"identifier":"preview-local","windows":["main"],"remote":{"urls":["http://127.0.0.1:5173"]},"permissions":["allow-dispatch","core:event:allow-listen","core:event:allow-unlisten"]}).to_string())?;
            watch::start(app.handle().clone());
            #[cfg(feature="preview-dev")]
            if let Some(window)=app.get_webview_window("main") { window.navigate("http://127.0.0.1:5173".parse().unwrap())?; }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![dispatch])
        .on_window_event(|w, e| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                if w.state::<State>().dirty.load(Ordering::SeqCst) {
                    api.prevent_close();
                    if w.state::<State>().closing.swap(true, Ordering::SeqCst) {
                        return;
                    }
                    let w = w.clone();
                    tauri::async_runtime::spawn(async move {
                        match rfd::AsyncMessageDialog::new()
                            .set_title("Несохранённый черновик")
                            .set_description("Сохранить перед закрытием?")
                            .set_buttons(rfd::MessageButtons::YesNoCancel)
                            .show()
                            .await
                        {
                            rfd::MessageDialogResult::Yes => {
                                let _ = w.emit("save-request", ());
                            }
                            rfd::MessageDialogResult::No => {
                                w.state::<State>().dirty.store(false, Ordering::SeqCst);
                                let _ = w.close();
                            }
                            _ => {}
                        }
                        w.state::<State>().closing.store(false, Ordering::SeqCst);
                    });
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("Tauri startup failed");
}
