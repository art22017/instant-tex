use crate::{
    compile_core as core,
    compile_session::{prepare, Session},
};
use serde_json::{json, Value};
use std::{
    env, fs,
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::Manager;
use uuid::Uuid;

static SESSION: Session = Session::new();

struct Temp(PathBuf);
impl Temp {
    fn create() -> Result<Self, String> {
        let dir = env::temp_dir().join(format!("instant-tex-{}", Uuid::new_v4()));
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder
            .create(&dir)
            .map_err(|e| format!("Could not prepare the build folder: {e}"))?;
        Ok(Self(dir))
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn id(v: &Value) -> Result<Uuid, String> {
    v["id"]
        .as_str()
        .and_then(|s| Uuid::parse_str(s).ok())
        .ok_or_else(|| "Unknown build ID.".into())
}
fn token(v: &Value) -> Result<Uuid, String> {
    v["acceptToken"]
        .as_str()
        .and_then(|s| Uuid::parse_str(s).ok())
        .ok_or_else(|| "Unknown build confirmation.".into())
}
#[path = "compiler_catalog.rs"]
mod catalog;
fn search(app:&tauri::AppHandle)->catalog::Search{
    catalog::Search::system(app.path().resource_dir().ok(),env::current_exe().ok().and_then(|p|p.parent().map(Path::to_owned)),env::var_os("PATH"))
}
fn filename(s: &str) -> String {
    let stem = Path::new(s)
        .file_stem()
        .and_then(|p| p.to_str())
        .unwrap_or("Document");
    let clean: String = stem
        .chars()
        .filter(|c| c.is_alphanumeric() || " -_".contains(*c))
        .take(80)
        .collect();
    let clean = clean.trim();
    if clean.is_empty() {
        "Document.pdf".into()
    } else {
        format!("{clean}.pdf")
    }
}
// Derive the folder from the native file binding, never a path sent by the webview.
fn lua_folder(app: &tauri::AppHandle) -> Result<Option<PathBuf>,String> {
    let state=app.state::<crate::State>();
    let file=state.file.lock().map_err(|e|e.to_string())?.as_ref().map(|f|f.0.clone());
    file.map(|p| {
        let path=p.canonicalize().map_err(|e|format!("Cannot resolve the saved document: {e}"))?;
        path.parent().map(Path::to_owned).ok_or_else(||"No document folder".to_string())
    }).transpose()
}

fn lua_marker(root:&Path, folder:&Path)->PathBuf {
    use sha2::{Digest,Sha256};
    let key=Sha256::digest(folder.as_os_str().as_encoded_bytes());
    root.join("lua-trust").join(format!("{key:x}"))
}

pub async fn dispatch(app: tauri::AppHandle, command: &str, v: Value) -> Result<Value, String> {
    match command {
        "tex-lua-scope" => {
            let folder=lua_folder(&app)?;
            let trusted=folder.as_ref().is_some_and(|p|lua_marker(&app.state::<crate::State>().root,p).is_file());
            Ok(json!({"folder":folder,"trusted":trusted}))
        }
        "tex-lua-forget" => {
            let dir=app.state::<crate::State>().root.join("lua-trust");
            if dir.is_dir(){
                for entry in fs::read_dir(dir).map_err(|e|e.to_string())? {
                    let entry=entry.map_err(|e|e.to_string())?;
                    let name=entry.file_name();
                    let name=name.to_string_lossy();
                    if name.len()==64 && name.bytes().all(|b|b.is_ascii_hexdigit()){
                        fs::remove_file(entry.path()).map_err(|e|e.to_string())?;
                    }
                }
            }
            Ok(Value::Null)
        }
        "tex-info" | "tex-engines" => {
            let root=app.state::<crate::State>().root.clone();let lookup=search(&app);let list=command=="tex-engines";
            tauri::async_runtime::spawn_blocking(move||{
                match lookup.load(&root){
                    Ok(choice)=>Ok(if list{lookup.catalog(&choice)}else{lookup.info(&choice)}),
                    Err(message) if list=>{
                        // Let the owner repair corrupt settings. Actual builds fail closed
                        // until an explicit Apply replaces the saved choice.
                        let mut state=lookup.catalog(&catalog::Choice::default());
                        state["selectionError"]=json!(message);state["allowDownloads"]=json!(false);Ok(state)
                    },
                    Err(e)=>Err(e)
                }
            }).await.map_err(|e|e.to_string())?
        }
        "tex-engine-select" => {
            let root=app.state::<crate::State>().root.clone();let lookup=search(&app);let choice=catalog::Choice::from(&v)?;
            tauri::async_runtime::spawn_blocking(move||{
                lookup.resolve(&choice)?;catalog::save(&root,&choice)?;Ok(lookup.catalog(&choice))
            }).await.map_err(|e|e.to_string())?
        }
        "tex-engine-browse" => {
            let kind=catalog::kind(v["kind"].as_str())?;
            let dialog=rfd::AsyncFileDialog::new().set_title(format!("Choose {}{}",kind.id(),env::consts::EXE_SUFFIX));
            let dialog=if let Some(window)=app.get_webview_window("main"){dialog.set_parent(&window)}else{dialog};
            #[cfg(windows)] let dialog=dialog.add_filter("TeX compiler executable",&["exe"]);
            Ok(dialog.pick_file().await.map(|p|json!(p.path())).unwrap_or(Value::Null))
        }
        "tex-cancel" => {
            let target = id(&v)?;
            SESSION.cancel(target)?;
            Ok(Value::Null)
        }
        "tex-build" => {
            let target = id(&v)?;
            let allow_downloads = v["allowDownloads"].as_bool().unwrap_or(false);
            let replaced = v["replacesId"]
                .as_str()
                .and_then(|s| Uuid::parse_str(s).ok());
            let root=app.state::<crate::State>().root.clone();let lookup=search(&app);
            let folder=if v["luaScope"].is_object(){lua_folder(&app)?}else{None};
            let job = SESSION.begin(target)?;
            tauri::async_runtime::spawn_blocking(move || -> Result<Value, String> {
                let mut v = v;
                let choice=lookup.load(&root)?;
                let selected=lookup.resolve(&choice)?;
                if selected.program==core::Program::Lua {
                    if !v["luaScope"].is_object() || v["luaScope"]["folder"]!=json!(folder) {
                        return Err("The document folder changed. Try building again.".into());
                    }
                    let marker=folder.as_ref().map(|p|lua_marker(&root,p));
                    if !marker.as_ref().is_some_and(|m|m.is_file()){
                        if v["trustLua"]!=true {return Err("Confirm LuaLaTeX access before building.".into());}
                        if let Some(path)=marker {
                            fs::create_dir_all(root.join("lua-trust")).map_err(|e|e.to_string())?;
                            fs::File::create_new(path).map_err(|e|format!("Could not save folder trust: {e}"))?;
                        }
                    }
                }
                if allow_downloads&&selected.program!=core::Program::Tectonic{return Err("System LaTeX engines use only local packages.".into());}
                let text = v["text"].take();
                let source_lines = text.as_str().map_or(0, |s| s.lines().count());
                let assets = v["assets"].take();
                let temp = Temp::create()?;
                prepare(&temp.0, json!({"text": text, "assets": assets}))?;
                if selected.program==core::Program::Lua {
                    if let Some(folder)=folder {crate::compile_session::stage_lua_project(&folder,&temp.0)?;}
                }
                let limit = Duration::from_secs(if allow_downloads || selected.program==core::Program::Lua { 360 } else { 120 });
                let result=core::run_selected(&selected.engine,selected.program,selected.driver,&temp.0,allow_downloads,&job.cancelled,limit)?;
                let size = result.bytes.len();
                let map = crate::pdf_sync::read_job(&temp.0, source_lines);
                let has_source_map = map.is_some();
                let token = job.stage_synced(result.bytes, replaced, map)?;
                Ok(json!({"id": target.to_string(), "acceptToken": token.to_string(), "bytes": size, "sourceSync":has_source_map, "elapsedMs": result.elapsed_ms, "log": result.log,"engine":selected.program.id()}))
            }).await.map_err(|e|e.to_string())?
        }
        "tex-accept" => {
            let ids = SESSION.accept(id(&v)?, token(&v)?)?;
            Ok(json!({"evictedIds": ids.into_iter().map(|u| u.to_string()).collect::<Vec<_>>() }))
        }
        "tex-discard" => {
            SESSION.discard(id(&v)?, token(&v)?)?;
            Ok(Value::Null)
        }
        "tex-preview" => {
            let target = id(&v)?;
            let bytes = SESSION.artifact(target)?;
            if bytes.len() > 16 * 1024 * 1024 {
                return Err("The viewer supports PDFs up to 16 MiB. Save this PDF and open it in your system viewer.".into());
            }
            let file_name = filename(v["name"].as_str().unwrap_or("Document"));
            tauri::async_runtime::spawn_blocking(move || {
                use base64::{engine::general_purpose::STANDARD, Engine};
                json!({"data": STANDARD.encode(bytes.as_slice()), "fileName": file_name})
            })
            .await
            .map_err(|e| e.to_string())
        }
        "tex-forward" | "tex-inverse" => {
            let Some(map) = SESSION.source_map(id(&v)?)? else { return Ok(Value::Null) };
            let forward = command == "tex-forward";
            tauri::async_runtime::spawn_blocking(move || {
                if forward {
                    let line = u32::try_from(v["line"].as_u64()?).ok()?;
                    map.forward(line)
                } else {
                    let page = u32::try_from(v["page"].as_u64()?).ok()?;
                    let (x,y) = (v["x"].as_f64()? as f32,v["y"].as_f64()? as f32);
                    map.inverse(page,x,y).map(|line| json!({"line":line}))
                }
            }).await.map(|p| p.unwrap_or(Value::Null)).map_err(|e|e.to_string())
        }
        "tex-save" => {
            let target = id(&v)?;
            let bytes = SESSION.artifact(target)?;
            let name = filename(v["name"].as_str().unwrap_or("Document"));
            let Some(file) = rfd::AsyncFileDialog::new()
                .set_title("Save compiled PDF")
                .set_file_name(&name)
                .add_filter("PDF", &["pdf"])
                .save_file()
                .await
            else {
                return Ok(Value::Null);
            };
            let path = file.path().to_owned();
            if !path
                .extension()
                .is_some_and(|x| x.eq_ignore_ascii_case("pdf"))
            {
                return Err("Choose a filename ending in .pdf.".into());
            }
            tauri::async_runtime::spawn_blocking(move || {
                fs::write(&path, bytes.as_ref()).map_err(|e| e.to_string())?;
                Ok(json!(path.to_string_lossy()))
            })
            .await
            .map_err(|e| e.to_string())?
        }
        _ => Err("Unknown build command.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::filename;
    #[test]
    fn existing_source_names_suggest_a_pdf_not_another_source_file() {
        assert_eq!(filename("Предел и дельта.tex"), "Предел и дельта.pdf");
        assert_eq!(filename("Лабораторная.itex"), "Лабораторная.pdf");
        assert_eq!(filename("Мой черновик"), "Мой черновик.pdf");
        assert_eq!(filename("📐.tex"), "Document.pdf");
    }
}
