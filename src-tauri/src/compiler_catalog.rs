//! Discovery is a bounded filesystem lookup. Never run a discovered program on startup,
//! while opening Settings, or while saving a preference. An explicit selection is never
//! replaced by a different engine merely because its executable stopped being available.
use crate::compile_core::{Driver, Engine, Program, LUA_ISOLATION_REQUIRED};
use serde_json::{json, Value};
use std::{
    env, ffi::{OsStr, OsString}, fs, io::{Read, Write},
    path::{Component, Path, PathBuf}, sync::Mutex,
};
use uuid::Uuid;

const KINDS: [Program; 4] = [Program::Tectonic, Program::Xe, Program::Lua, Program::Pdf];
static STORE: Mutex<()> = Mutex::new(());
#[derive(Clone, Debug)]
pub struct Choice { pub program: Program, pub path: Option<PathBuf> }
impl Default for Choice {
    fn default() -> Self { Self { program: Program::Tectonic, path: None } }
}
impl Choice {
    pub fn from(v:&Value) -> Result<Self,String> {
        let p=kind(v["kind"].as_str())?;
        let path=match &v["path"] {
            Value::Null=>None,
            Value::String(s) if s.len()<=16_384&&!s.chars().any(|c|c.is_control())=>{
                let path=PathBuf::from(s); validate_name(p,&path)?;Some(path)
            }
            _=>return Err("Use a local absolute executable path, without command-line arguments.".into()),
        };
        Ok(Self{program:p,path})
    }
    fn value(&self)->Value { json!({"kind":self.program.id(),"path":self.path}) }
}
pub fn kind(name:Option<&str>)->Result<Program,String> {
    KINDS.into_iter().find(|k|Some(k.id())==name).ok_or("Unknown TeX engine.".into())
}
fn program_name(p:Program)->String { format!("{}{}", p.id(),env::consts::EXE_SUFFIX) }
fn local_absolute(path:&Path)->bool {
    if !path.is_absolute() || path.components().any(|c|matches!(c,Component::ParentDir)) {return false;}
    #[cfg(windows)]
    if !matches!(path.components().next(),Some(Component::Prefix(p)) if matches!(p.kind(),std::path::Prefix::Disk(_)|std::path::Prefix::VerbatimDisk(_))) {return false;}
    true
}
fn validate_name(p:Program,path:&Path)->Result<(),String>{
    let expected=program_name(p);
    if !local_absolute(path)||!path.file_name().is_some_and(|x|if cfg!(windows){x.eq_ignore_ascii_case(&expected)}else{x==OsStr::new(&expected)}) {
        return Err(format!("Choose a local absolute path to {expected}, without arguments."));
    } Ok(())
}
fn binary(path:&Path)->bool{
    let Ok(meta)=fs::metadata(path) else{return false};
    if !meta.is_file(){return false;}
    #[cfg(unix)] {use std::os::unix::fs::PermissionsExt;if meta.permissions().mode()&0o111==0{return false;}}
    let mut magic=[0;4]; if fs::File::open(path).and_then(|mut f|f.read_exact(&mut magic)).is_err(){return false;}
    #[cfg(windows)] {magic[..2]==*b"MZ"}
    #[cfg(target_os="macos")] {matches!(u32::from_be_bytes(magic),0xfeedface|0xcefaedfe|0xfeedfacf|0xcffaedfe|0xcafebabe|0xbebafeca|0xcafebabf|0xbfbafeca)}
    #[cfg(not(any(windows,target_os="macos")))] {magic==*b"\x7fELF"}
}
fn sibling(bin:&Path,name:&str)->bool{bin.join(format!("{name}{}",env::consts::EXE_SUFFIX)).is_file()}
fn dist(p:Program,path:&Path)->Option<Driver>{
    if p==Program::Tectonic{return Some(Driver::Tectonic);}
    let bin=path.parent()?;
    // Check installation markers rather than guessing an engine's accepted flags
    // from its filename. Do not execute arbitrary binaries to learn their version.
    let real_bin=bin.canonicalize().ok()?;
    for bin in [bin,real_bin.as_path()] {
        if sibling(bin,"miktex") && (sibling(bin,"miktex-pdftex")||sibling(bin,"miktex-xetex")||sibling(bin,"initexmf")) {return Some(Driver::Miktex);}
        if !sibling(bin,"kpsewhich"){continue;}
        if bin.ancestors().skip(1).take(4).any(|p|p.join("texmf-dist/web2c/texmf.cnf").is_file()) {return Some(Driver::TexLive);}
        #[cfg(unix)]
        if (bin==Path::new("/usr/bin")||bin==Path::new("/bin"))&&Path::new("/usr/share/texlive/texmf-dist/web2c/texmf.cnf").is_file(){return Some(Driver::TexLive);}
    }
    None
}
pub struct Located {pub engine:Engine,pub program:Program,pub driver:Driver}
fn inspect(program:Program,path:PathBuf,source:&'static str)->Result<Located,String>{
    validate_name(program,&path)?;
    if !binary(&path){return Err(format!("{} is missing or is not a native executable.",program.label()));}
    let driver=dist(program,&path).ok_or_else(||"This executable is not in a recognized TeX Live or MiKTeX installation. Choose the executable from its bin folder.".to_string())?;
    Ok(Located{engine:Engine{path,source},program,driver})
}
#[derive(Default)]
pub struct Search { bundled:Vec<PathBuf>, paths:Vec<PathBuf>, installed:Vec<PathBuf> }
fn known()->Vec<PathBuf>{
    let mut dirs=Vec::new();let mut live=Vec::new();
    #[cfg(windows)] {
        for key in ["ProgramFiles","ProgramFiles(x86)","LOCALAPPDATA"] {
            if let Some(base)=env::var_os(key).map(PathBuf::from).filter(|p|local_absolute(p)){
                let base=if key=="LOCALAPPDATA"{base.join("Programs")}else{base};
                for sub in ["MiKTeX/miktex/bin/x64","MiKTeX/miktex/bin","Tectonic","Tectonic/bin"]{dirs.push(base.join(sub));}
                live.push(base.join("texlive"));
            }
        }
        let drive=env::var("SystemDrive").ok().filter(|s|s.len()==2&&s.as_bytes()[0].is_ascii_alphabetic()&&s.ends_with(':')).unwrap_or_else(||"C:".into());
        live.push(PathBuf::from(format!("{drive}\\texlive")));
    }
    #[cfg(unix)] {
        dirs.extend(["/Library/TeX/texbin","/usr/local/bin","/usr/bin","/opt/homebrew/bin"].into_iter().map(PathBuf::from));
        live.extend(["/usr/local/texlive","/opt/texlive"].into_iter().map(PathBuf::from));
    }
    for root in live{
        let Ok(entries)=fs::read_dir(root) else {continue};
        let mut years:Vec<_>=entries.flatten().take(128).filter(|e|e.file_name().to_str().is_some_and(|s|s.len()==4&&s.bytes().all(|c|c.is_ascii_digit()))).map(|e|e.path()).collect();
        years.sort_by(|a,b|b.cmp(a));for year in years{
            let targets:&[&str]=if cfg!(windows){&["windows","win32"]}else if cfg!(target_os="macos"){&["universal-darwin","x86_64-darwin","aarch64-darwin"]}else if cfg!(target_arch="aarch64"){&["aarch64-linux"]}else{&["x86_64-linux","i386-linux"]};
            dirs.extend(targets.iter().map(|arch|year.join("bin").join(arch)));
        }
    }
    dirs
}
impl Search{
    pub fn system(resources:Option<PathBuf>,exe_dir:Option<PathBuf>,path:Option<OsString>)->Self{
        Self{bundled:resources.into_iter().chain(exe_dir).filter(|p|local_absolute(p)).map(|d|d.join("tools")).collect(),
             paths:path.as_deref().into_iter().flat_map(env::split_paths).filter(|p|local_absolute(p)).take(256).collect(),installed:known()}
    }
    fn detect(&self,c:&Choice)->Result<Located,String>{
        if let Some(path)=&c.path{return inspect(c.program,path.clone(),"manual");}
        let mut rejected=None;
        let mut seen=std::collections::HashSet::new();
        for (dir,source) in self.bundled.iter().filter(|_|c.program==Program::Tectonic).map(|p|(p,"bundled")).chain(self.paths.iter().map(|p|(p,"path"))).chain(self.installed.iter().map(|p|(p,"installed"))){
            if !seen.insert(dir)||!local_absolute(dir){continue;}
            let candidate=dir.join(program_name(c.program));
            if !candidate.is_file(){continue;}
            match inspect(c.program,candidate,source){Ok(e)=>return Ok(e),Err(e)=>{rejected.get_or_insert(e);}}
        }
        Err(rejected.unwrap_or_else(||format!("{} not found. Choose its executable or install it and add it to PATH.",c.program.label())))
    }
    // Only an unconfigured profile can use automatic discovery. A missing
    // executable for an explicit choice must never select another program.
    fn initial_choice(&self) -> Choice {
        [Program::Tectonic, Program::Xe, Program::Pdf]
            .into_iter()
            .map(|program| Choice { program, path: None })
            .find(|choice| self.resolve(choice).is_ok())
            .unwrap_or_default()
    }
    pub fn load(&self, root: &Path) -> Result<Choice, String> {
        Ok(read_choice(root)?.unwrap_or_else(|| self.initial_choice()))
    }
    pub fn resolve(&self,c:&Choice)->Result<Located,String>{
        if c.program==Program::Lua{return Err(LUA_ISOLATION_REQUIRED.into());}
        self.detect(c)
    }
    fn row(&self,c:&Choice)->Value{
        let supported=c.program!=Program::Lua;
        let mut row=match self.detect(c) {
            Ok(e)=>json!({"kind":c.program.id(),"discovered":true,"available":supported,"source":e.engine.source,"path":e.engine.path,"reason":Value::Null,"allowDownloads":c.program==Program::Tectonic}),
            Err(reason)=>json!({"kind":c.program.id(),"discovered":false,"available":false,"source":c.path.as_ref().map(|_|"manual"),"path":c.path,"reason":reason,"allowDownloads":false}),
        };
        row["supported"]=json!(supported);
        if !supported{row["reason"]=json!(LUA_ISOLATION_REQUIRED);}
        row
    }
    pub fn info(&self,c:&Choice)->Value{self.row(c)}
    pub fn catalog(&self,c:&Choice)->Value{
        let rows:Vec<_>=KINDS.into_iter().map(|p|{
            let detected=self.row(&Choice{program:p,path:None});
            let mut selected=if c.program==p&&c.path.is_some(){self.row(c)}else{detected.clone()};
            selected["detectedPath"]=detected["path"].clone();
            selected["detectedAvailable"]=detected["available"].clone();selected
        }).collect();
        json!({"selected":c.value(),"allowDownloads":c.program==Program::Tectonic,"engines":rows})
    }
}
fn read_choice(root:&Path)->Result<Option<Choice>,String>{
    let path=root.join("compiler.json");
    match fs::symlink_metadata(&path){
        Ok(m) if !m.is_file() || m.len()>20_000=>return Err("Saved compiler setting is not a small local settings file.".into()),
        Ok(_)=>{},
        Err(e) if e.kind()==std::io::ErrorKind::NotFound=>return Ok(None),
        Err(_)=>return Err("Cannot read the saved compiler setting.".into()),
    }
    let file=match fs::File::open(path){
        Ok(f)=>f,Err(e) if e.kind()==std::io::ErrorKind::NotFound=>return Ok(None),
        Err(_)=>return Err("Cannot read the saved compiler setting.".into())};
    let mut data=Vec::new();file.take(20_001).read_to_end(&mut data).map_err(|_|"Cannot read the saved compiler setting.")?;
    if data.len()>20_000{return Err("Saved compiler setting is too large.".into());}
    let value=serde_json::from_slice(&data).map_err(|_|"Saved compiler setting is invalid. Apply a new choice in Compiler settings.")?;
    Choice::from(&value).map(Some)
}
pub fn save(root:&Path,c:&Choice)->Result<(),String>{
    let _guard=STORE.lock().map_err(|_|"Could not lock compiler settings.")?;
    fs::create_dir_all(root).map_err(|e|e.to_string())?;
    let tmp=root.join(format!(".compiler-{}.tmp",Uuid::new_v4()));
    let result=(||->Result<(),String>{
        let mut file=fs::OpenOptions::new().create_new(true).write(true).open(&tmp).map_err(|e|e.to_string())?;
        file.write_all(&serde_json::to_vec(&c.value()).map_err(|e|e.to_string())?).map_err(|e|e.to_string())?;
        file.sync_all().map_err(|e|e.to_string())?;drop(file);fs::rename(&tmp,root.join("compiler.json")).map_err(|e|e.to_string())
    })();if result.is_err(){let _=fs::remove_file(tmp);}result
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test] fn exact_local_named_binary_only(){
        for value in [json!({"kind":"cmd","path":null}),json!({"kind":"pdflatex","path":"pdflatex -shell-escape"}),
            json!({"kind":"pdflatex","path":"relative/pdflatex"}),json!({"kind":"tectonic","path":"/tmp/../other/tectonic"}),
            json!({"kind":"xelatex","path":"/tmp/pdflatex"}),json!({"kind":"xelatex","path":42})]{
            assert!(Choice::from(&value).is_err());
        }
    }
    #[test] fn saved_choice_survives_restart_and_removal_without_fallback(){
        let root=env::temp_dir().join(format!("instant-tex-engine-test-{}",Uuid::new_v4()));
        fs::create_dir(&root).unwrap();assert_eq!(Search::default().load(&root).unwrap().program,Program::Tectonic);
        let path=root.join(program_name(Program::Lua));
        let c=Choice{program:Program::Lua,path:Some(path.clone())};save(&root,&c).unwrap();
        let reread=Search::default().load(&root).unwrap();
        assert_eq!(reread.program,Program::Lua);assert_eq!(reread.path.as_deref(),Some(path.as_path()));
        let search=Search::default();let info=search.info(&reread);
        assert!(search.resolve(&reread).is_err());assert_eq!(info["available"],false);assert_eq!(info["source"],"manual");
        assert_eq!(info["path"],json!(path));assert_eq!(search.catalog(&reread)["engines"].as_array().unwrap().len(),4);
        fs::write(root.join("compiler.json"),b"broken").unwrap();assert!(Search::default().load(&root).is_err());
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn only_a_fresh_profile_discovers_an_installed_engine() {
        let root = env::temp_dir().join(format!("instant-tex-auto-{}", Uuid::new_v4()));
        fs::create_dir(&root).unwrap();
        let executable = root.join(program_name(Program::Xe));
        fs::write(&executable, if cfg!(windows) { b"MZ00" } else { b"\x7fELF" }).unwrap();
        #[cfg(unix)] {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&executable, fs::Permissions::from_mode(0o755)).unwrap();
        }
        for name in ["miktex", "initexmf"] {
            fs::write(root.join(format!("{name}{}", env::consts::EXE_SUFFIX)), b"").unwrap();
        }
        let search = Search { paths: vec![root.clone()], ..Default::default() };
        assert_eq!(search.load(&root).unwrap().program, Program::Xe);
        assert!(!root.join("compiler.json").exists());
        save(&root, &Choice::default()).unwrap();
        let choice = search.load(&root).unwrap();
        assert_eq!(choice.program, Program::Tectonic);
        assert!(search.resolve(&choice).is_err());
        fs::remove_dir_all(root).unwrap();
    }
    #[test] fn status_never_executes_a_wrapper(){
        let root=env::temp_dir().join(format!("instant-tex-no-probe-{}",Uuid::new_v4()));fs::create_dir(&root).unwrap();
        let p=root.join(program_name(Program::Pdf));fs::write(&p,b"#! /bin/sh\nexit 0\n").unwrap();
        #[cfg(unix)] {use std::os::unix::fs::PermissionsExt;fs::set_permissions(&p,fs::Permissions::from_mode(0o755)).unwrap();}
        let search=Search{paths:vec![root.clone()],..Default::default()};
        assert!(search.resolve(&Choice{program:Program::Pdf,path:None}).is_err());
        fs::remove_dir_all(root).unwrap();
    }
}
