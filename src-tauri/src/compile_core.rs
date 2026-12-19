//! Runs one actual, bounded Tectonic process in a private job directory.
//! This module has no UI dependencies and can be compiled/tested independently.
use std::{
    env,
    ffi::OsStr,
    fs,
    io::{self, Read},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};

#[path = "offline_bundle.rs"]
mod offline_bundle;

const LOG_LIMIT: usize = 8192;
pub const MAX_PDF: u64 = 32 * 1024 * 1024;
const PROGRAM: &str = if cfg!(windows) {
    "tectonic.exe"
} else {
    "tectonic"
};

#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub enum Program { Tectonic, Xe, Lua, Pdf }
impl Program {
    pub fn id(self)->&'static str{match self{Self::Tectonic=>"tectonic",Self::Xe=>"xelatex",Self::Lua=>"lualatex",Self::Pdf=>"pdflatex"}}
    pub fn label(self)->&'static str{match self{Self::Tectonic=>"Tectonic",Self::Xe=>"XeLaTeX",Self::Lua=>"LuaLaTeX",Self::Pdf=>"pdfLaTeX"}}
}
#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub enum Driver { Tectonic, TexLive, Miktex }
pub const LUA_ISOLATION_REQUIRED: &str = "LuaLaTeX needs filesystem isolation to read standard classes safely. Use Tectonic, XeLaTeX or pdfLaTeX.";
pub struct Engine {
    pub path: PathBuf,
    pub source: &'static str,
}
pub fn find_engine(
    resources: Option<&Path>,
    exe_parent: Option<&Path>,
    search: Option<&OsStr>,
) -> Option<Engine> {
    let packaged = resources
        .into_iter()
        .chain(exe_parent)
        .filter(|p| p.is_absolute())
        .map(|p| p.join("tools").join(PROGRAM));
    let system = search
        .into_iter()
        .flat_map(env::split_paths)
        .filter(|p| p.is_absolute())
        .map(|p| p.join(PROGRAM));
    packaged
        .map(|path| (path, "bundled"))
        .chain(system.map(|path| (path, "path")))
        .find_map(|(path, source)| {
            let info = fs::metadata(&path).ok()?;
            if !info.is_file() {
                return None;
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                if info.permissions().mode() & 0o111 == 0 {
                    return None;
                }
            }
            Some(Engine { path, source })
        })
}

pub fn valid_asset(name: &str, mime: &str) -> bool {
    if name.len() > 199
        || name.contains(['\\', ':'])
        || name.split('/').any(|p| {
            let stem = p.split('.').next().unwrap_or("").to_ascii_lowercase();
            p.is_empty()
                || p.starts_with('.')
                || p.ends_with(['.', ' '])
                || !p.chars().all(|c| c.is_alphanumeric() || "_. -".contains(c))
                || matches!(
                    stem.as_str(),
                    "con" | "prn" | "aux" | "nul" | "conin$" | "conout$"
                )
                || ["com", "lpt"].iter().any(|pre| {
                    stem.strip_prefix(pre).is_some_and(|n| {
                        matches!(
                            n,
                            "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                        )
                    })
                })
        })
    {
        return false;
    }
    let ext = Path::new(name)
        .extension()
        .and_then(OsStr::to_str)
        .unwrap_or("")
        .to_ascii_lowercase();
    matches!(
        (ext.as_str(), mime),
        ("png", "image/png")
            | ("jpg" | "jpeg", "image/jpeg")
            | ("gif", "image/gif")
            | ("webp", "image/webp")
            | ("bib", "application/x-bibtex")
    )
}

pub struct Output {
    pub bytes: Vec<u8>,
    pub log: String,
    pub elapsed_ms: u64,
}
fn log_tail(mut stream: impl Read) -> Vec<u8> {
    let mut tail = Vec::with_capacity(LOG_LIMIT);
    let mut part = [0u8; 4096];
    loop {
        match stream.read(&mut part) {
            Ok(0) => break,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(_) => break,
            Ok(n) => {
                let excess = (tail.len() + n).saturating_sub(LOG_LIMIT);
                tail.drain(..excess);
                tail.extend_from_slice(&part[..n]);
            }
        }
    }
    tail
}
fn child_env(cmd: &mut Command, allow_downloads: bool) {
    // Never pass application/API credentials to the typesetter. Tectonic uses these OS
    // directories for fonts, its TeX bundle and platform libraries; not the document's path.
    cmd.env_clear();
    for key in [
        "PATH",
        "SystemRoot",
        "WINDIR",
        "USERPROFILE",
        "APPDATA",
        "LOCALAPPDATA",
        "HOME",
        "TMPDIR",
        "TMP",
        "TEMP",
        "XDG_CACHE_HOME",
        "TECTONIC_CACHE_DIR",
        "XDG_CONFIG_HOME",
        "XDG_DATA_HOME",
        "XDG_DATA_DIRS",
        "LANG",
        "LC_ALL",
        "LC_CTYPE",
        "FONTCONFIG_PATH",
        "FONTCONFIG_FILE",
        "SSL_CERT_FILE",
        "SSL_CERT_DIR",
    ] {
        if let Some(value) = env::var_os(key) {
            cmd.env(key, value);
        }
    }
    if allow_downloads {
        // Package retrieval honours the operating environment's explicitly configured
        // proxy. No application tokens/keys are passed through.
        for key in [
            "HTTPS_PROXY",
            "https_proxy",
            "HTTP_PROXY",
            "http_proxy",
            "ALL_PROXY",
            "all_proxy",
            "NO_PROXY",
            "no_proxy",
        ] {
            if let Some(value) = env::var_os(key) {
                cmd.env(key, value);
            }
        }
    }
    cmd.env("TECTONIC_UNTRUSTED_MODE", "1");
}
fn first_error(log: &str) -> String {
    log.lines()
        .find(|s| s.starts_with("error:"))
        .unwrap_or("")
        .trim_start_matches("error:")
        .trim()
        .chars()
        .take(380)
        .collect()
}
pub fn run(
    engine: &Engine,
    dir: &Path,
    allow_downloads: bool,
    cancel: &AtomicBool,
    limit: Duration,
) -> Result<Output, String> {
    if cancel.load(Ordering::Acquire) {
        return Err("Build stopped.".into());
    }
    let now = Instant::now();
    let mut command = Command::new(&engine.path);
    child_env(&mut command, allow_downloads);
    command
        .current_dir(dir)
        .args(["--untrusted", "--color", "never", "--synctex"]);
    if !engine.path.is_file() { return Err("Could not start Tectonic: executable not found.".into()); }
    let local = if allow_downloads { None } else {
        Some(offline_bundle::prepare(dir,cancel,now,limit)?)
    };
    if let Some(local) = &local { command.arg("--only-cached").arg("--bundle").arg(&local.arg); }
    command
        .args(["--outdir", ".", "main.tex"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    let mut child = command
        .spawn()
        .map_err(|e| format!("Could not start Tectonic: {e}"))?;
    let stdout = child.stdout.take().expect("piped stdout");
    let stderr = child.stderr.take().expect("piped stderr");
    let out = thread::spawn(move || log_tail(stdout));
    let err = thread::spawn(move || log_tail(stderr));
    let outcome = loop {
        if cancel.load(Ordering::Acquire) || now.elapsed() >= limit {
            let stopped = cancel.load(Ordering::Acquire);
            let _ = child.kill();
            let _ = child.wait();
            break Err(if stopped {
                "Build stopped.".into()
            } else {
                format!("Build timed out after {} s.", limit.as_secs())
            });
        }
        match child.try_wait() {
            Ok(Some(s)) => break Ok(s),
            Ok(None) => thread::sleep(Duration::from_millis(65)),
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                break Err(format!("Could not wait for Tectonic: {e}"));
            }
        }
    };
    let a = out.join().unwrap_or_default();
    let b = err.join().unwrap_or_default();
    let log = format!(
        "{}\n{}",
        String::from_utf8_lossy(&a),
        String::from_utf8_lossy(&b)
    )
    .trim()
    .to_owned();
    let exit = outcome?;
    if !exit.success() {
        let first = first_error(&log);
        let hint = if !allow_downloads {
            "\nEnable package downloads only if a required file is missing from the local cache."
        } else {
            ""
        };
        return Err(format!(
            "{}{}\n{}{}",
            if first.is_empty() {
                "Tectonic could not build the PDF."
            } else {
                "TeX error: "
            },
            first,
            log,
            hint
        ));
    }
    Ok(Output{bytes:pdf_bytes(dir,"Tectonic")?,log,elapsed_ms:now.elapsed().as_millis() as u64})
}
fn pdf_bytes(dir:&Path,label:&str)->Result<Vec<u8>,String>{
    let path = dir.join("main.pdf");
    let meta = fs::symlink_metadata(&path).map_err(|_| {
        format!("{label} produced no PDF. Check that the document contains at least one printable page.")
    })?;
    if !meta.is_file() || meta.len() > MAX_PDF {
        return Err("The result is not a regular PDF file of 32 MiB or less.".into());
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .and_then(|f| f.take(MAX_PDF + 1).read_to_end(&mut bytes))
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_PDF
        || !bytes.starts_with(b"%PDF-")
        || !bytes[bytes.len().saturating_sub(2048)..]
            .windows(5)
            .any(|s| s == b"%%EOF")
    {
        return Err(format!("{label} did not return a complete PDF."));
    }
    Ok(bytes)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn supported_staging_names() {
        for (n, m) in [
            ("рисунки/График 1.PNG", "image/png"),
            ("refs.bib", "application/x-bibtex"),
            ("фото.jpg", "image/jpeg"),
        ] {
            assert!(valid_asset(n, m));
        }
        for n in [
            "draft.tex",
            ".",
            "foo/../a.png",
            "C:/doc.png",
            "NUL.png",
            "foo/.data.png",
            "folder /a.png",
            "LPT1.png",
            "t.png.",
        ] {
            assert!(!valid_asset(n, "image/png"), "{n}");
        }
        assert!(!valid_asset("photo.png", "application/x-bibtex"));
    }
    #[test]
    fn tail_is_bounded() {
        let data = "abcdef".repeat(4000);
        assert_eq!(
            log_tail(data.as_bytes()),
            data.as_bytes()[data.len() - LOG_LIMIT..]
        );
    }
    #[test]
    fn clipped_unicode_log_stays_printable() {
        // The retained byte boundary can cut into a UTF-8 code point.
        let data = "Жλ☀".repeat(3000) + "\nerror: main.tex:7: конец";
        let raw = log_tail(data.as_bytes());
        assert_eq!(raw.len(), LOG_LIMIT);
        let decoded = String::from_utf8_lossy(&raw);
        assert_eq!(first_error(&decoded), "main.tex:7: конец");
        assert!(decoded.ends_with("конец"));
    }
    #[test]
    fn rejects_relative_search() {
        assert!(find_engine(
            Some(Path::new("./not-resources")),
            None,
            Some(OsStr::new("."))
        )
        .is_none());
    }
    #[test]
    fn missing_binary_is_clear() {
        let res = run(
            &Engine {
                path: PathBuf::from("/nonexistent/instant-tex-no-such-engine"),
                source: "path",
            },
            Path::new("."),
            false,
            &AtomicBool::new(false),
            Duration::from_secs(1),
        );
        assert!(res.err().unwrap().contains("start Tectonic"));
    }
}

// These are fixed argument vectors, not a document-supplied command line.
// System TeX is a trusted-document workflow. TeX file policies and no-shell-escape
// reduce capabilities but do not constitute an operating-system filesystem sandbox.
fn external_options(p:Program,driver:Driver)->Vec<&'static str>{
    let mut args=match driver{
        Driver::Miktex=>vec!["--disable-installer","--disable-write18","--dont-parse-first-line","--c-style-errors"],
        Driver::TexLive=>vec!["-no-shell-escape","-file-line-error"],
        Driver::Tectonic=>unreachable!(),
    };
    if driver==Driver::TexLive&&p!=Program::Lua{args.push("-no-parse-first-line");}
    // On Windows XeTeX's PDF pipe relies on a command interpreter. Generate
    // XDV and invoke the converter directly in the same private workspace.
    if cfg!(windows)&&driver==Driver::TexLive&&p==Program::Xe{args.push("-no-pdf");}
    if p==Program::Lua{args.extend(["--safer","--nosocket"]);}
    args.extend(["-interaction=nonstopmode","-halt-on-error","-synctex=1","main.tex"]);args
}
fn external_env(cmd:&mut Command,bin:&Path,home:&Path,driver:Driver){
    cmd.env_clear();
    for key in ["SystemRoot","WINDIR","LANG","LC_ALL","LC_CTYPE","ProgramFiles","ProgramFiles(x86)","ProgramData"]{
        if let Some(value)=env::var_os(key){cmd.env(key,value);}
    }
    // Per-user MiKTeX roots are registered through these operating-system
    // directories on Windows. Do not copy application tokens, TeX variables,
    // a user's PATH, proxy settings or arbitrary environment into the compiler.
    #[cfg(windows)] if driver==Driver::Miktex{
        for key in ["USERPROFILE","APPDATA","LOCALAPPDATA"]{
            if let Some(value)=env::var_os(key){cmd.env(key,value);}
        }
    }
    cmd.env("PATH",bin).env("HOME",home).env("TMPDIR",home).env("TEMP",home).env("TMP",home)
        .env("XDG_CACHE_HOME",home).env("XDG_CONFIG_HOME",home)
        .env("TEXMFHOME",home).env("TEXMFCONFIG",home).env("TEXMFVAR",home).env("TEXMFCACHE",home)
        .env("openin_any","p").env("openout_any","p").env("shell_escape","f")
        .env("MKTEXFMT","0").env("MKTEXTFM","0").env("MKTEXPK","0").env("MKTEXMF","0");
    if driver==Driver::TexLive{
        #[cfg(windows)]
        if home.join("fonts.conf").is_file() {
            cmd.env("FONTCONFIG_FILE",home.join("fonts.conf")).env("FONTCONFIG_PATH",home);
        }
        // A portable installation may not be the distro hard-coded into kpathsea.
        // Only use the config in the *selected installation*, never a TEXMFCNF
        // variable inherited from the editor or supplied by the LaTeX document.
        if let Some(root)=bin.ancestors().skip(1).take(4).find(|p|p.join("texmf-dist/web2c/texmf.cnf").is_file()){
            if let Ok(config)=env::join_paths([root.to_owned(),root.join("texmf-local/web2c"),root.join("texmf-dist/web2c")]){
                cmd.env("TEXMFCNF",config);
            }
        }
    }
    if driver==Driver::Miktex{
        // Documented CLI switches above are the primary policy. Also provide
        // configuration overrides to child MiKTeX tools such as xdvipdfmx.
        cmd.env("MIKTEX_MPM_AUTOINSTALL","0").env("MIKTEX_CORE_SHELLCOMMANDMODE","Forbidden")
            .env("MIKTEX_CORE_ALLOWUNSAFEINPUTFILES","false").env("MIKTEX_CORE_ALLOWUNSAFEOUTPUTFILES","false");
    }
}
// Only the font directory indexes are reusable. All document inputs, TeX
// caches and the configuration itself remain private to this build.
#[cfg(windows)]
fn prepare_xetex_fonts(binary:&Path,home:&Path)->Result<(),String>{
    let path_text=|dir:&Path|dir.to_string_lossy().replace('\\',"/").replace('&',"&amp;").replace('<',"&lt;").replace('>',"&gt;");
    let mut config=String::from("<?xml version=\"1.0\"?><fontconfig>");
    if let Some(root)=env::var_os("SystemRoot").map(PathBuf::from).filter(|p|p.is_absolute()) {
        config.push_str(&format!("<dir>{}</dir>",path_text(&root.join("Fonts"))));
    }
    if let Some(root)=binary.ancestors().skip(2).take(4).find(|p|p.join("texmf-dist/web2c/texmf.cnf").is_file()) {
        for folder in ["opentype","truetype"] {
            let dir=root.join("texmf-dist/fonts").join(folder);
            if dir.is_dir(){config.push_str(&format!("<dir>{}</dir>",path_text(&dir)));}
        }
    }
    if let Some(local)=env::var_os("LOCALAPPDATA").map(PathBuf::from).filter(|p|p.is_absolute()) {
        let fonts=local.join("Microsoft/Windows/Fonts");
        if fonts.is_dir(){config.push_str(&format!("<dir>{}</dir>",path_text(&fonts)));}
        let cache=local.join("InstantTeX/cache/fontconfig");
        if fs::create_dir_all(&cache).is_ok() {
            config.push_str(&format!("<cachedir>{}</cachedir>",path_text(&cache)));
        }
    }
    // Fallback for read-only or temporary profiles.
    config.push_str(&format!("<cachedir>{}</cachedir></fontconfig>",path_text(home)));
    fs::write(home.join("fonts.conf"),config).map_err(|e|format!("Could not configure the private font cache: {e}"))
}
#[cfg(unix)]
struct ExternalChildren(i32);
#[cfg(unix)]
impl ExternalChildren{
    fn attach(child:&std::process::Child)->Result<Self,String>{Ok(Self(child.id() as i32))}
    fn stop(&self){ extern "C"{fn kill(pid:i32,sig:i32)->i32;} if self.0>0{unsafe{kill(-self.0,9);}} }
}
#[cfg(windows)]
mod external_job{
    use std::{ffi::c_void,os::windows::io::AsRawHandle};
    type Handle=*mut c_void;
    #[link(name="kernel32")]
    extern "system"{
        fn CreateJobObjectW(attrs:*const c_void,name:*const u16)->Handle;
        fn AssignProcessToJobObject(job:Handle,process:Handle)->i32;
        fn TerminateJobObject(job:Handle,code:u32)->i32;
        fn CloseHandle(h:Handle)->i32;
    }
    pub(super) struct ExternalChildren(Handle);
    impl ExternalChildren{
        pub(super) fn attach(child:&std::process::Child)->Result<Self,String>{
            let job=unsafe{CreateJobObjectW(std::ptr::null(),std::ptr::null())};
            if job.is_null(){return Err("Could not supervise the compiler process.".into());}
            let job=Self(job);
            if unsafe{AssignProcessToJobObject(job.0,child.as_raw_handle())}==0{return Err("Could not supervise all compiler processes on this system.".into());}
            Ok(job)
        }
        pub(super) fn stop(&self){unsafe{TerminateJobObject(self.0,1);}}
    }
    impl Drop for ExternalChildren{fn drop(&mut self){unsafe{CloseHandle(self.0);}}}
}
#[cfg(windows)]
use external_job::ExternalChildren;

fn run_external_command(binary:&Path,args:&[&str],driver:Driver,dir:&Path,cancel:&AtomicBool,start:Instant,limit:Duration)->Result<String,String>{
    if cancel.load(Ordering::Acquire){return Err("Build stopped.".into());}
    if start.elapsed()>=limit{return Err(format!("Build timed out after {} s.",limit.as_secs()));}
    let mut cmd=Command::new(binary);
    external_env(&mut cmd,binary.parent().ok_or("Invalid compiler path.")?,&dir.join(".instant-runtime"),driver);
    cmd.current_dir(dir).args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(unix)] {use std::os::unix::process::CommandExt;cmd.process_group(0);}
    #[cfg(windows)] {use std::os::windows::process::CommandExt;cmd.creation_flags(0x0800_0000);}
    let mut child=cmd.spawn().map_err(|e|format!("Could not start the selected compiler: {e}"))?;
    let children=match ExternalChildren::attach(&child){
        Ok(group)=>group,Err(e)=>{let _=child.kill();let _=child.wait();return Err(e);}
    };
    let (tx,rx)=std::sync::mpsc::channel();
    let tx2=tx.clone();
    let out=child.stdout.take().unwrap();let err=child.stderr.take().unwrap();
    thread::spawn(move||{let _=tx.send((0,log_tail(out)));});
    thread::spawn(move||{let _=tx2.send((1,log_tail(err)));});
    let status=loop{
        if cancel.load(Ordering::Acquire)||start.elapsed()>=limit{
            children.stop();let _=child.kill();let _=child.wait();
            return Err(if cancel.load(Ordering::Acquire){"Build stopped.".into()}else{format!("Build timed out after {} s.",limit.as_secs())});
        }
        match child.try_wait(){Ok(Some(s))=>break s,Ok(None)=>thread::sleep(Duration::from_millis(45)),
            Err(e)=>{children.stop();let _=child.kill();let _=child.wait();return Err(format!("Could not wait for compiler: {e}"));}}
    };
    // Parent has consumed its intended helpers. Do not leave an unrelated
    // descendant keeping a pipe open indefinitely on an error/cancel path.
    #[cfg(windows)] children.stop();
    let mut logs=[Vec::new(),Vec::new()];
    for _ in 0..2{if let Ok((i,b))=rx.recv_timeout(Duration::from_millis(900)){logs[i]=b;}else{break;}}
    let log=format!("{}\n{}",String::from_utf8_lossy(&logs[0]),String::from_utf8_lossy(&logs[1])).trim().to_owned();
    if !status.success(){
        // Retain original TeX output for the build log, and expose exact lines
        // in our existing parser's documented main.tex:<line> diagnostic form.
        let mapped=log.lines().find_map(|line|{
            let tail=line.strip_prefix("./main.tex:").or_else(||line.strip_prefix("main.tex:")).or_else(||line.strip_prefix(".\\main.tex:"))?;
            let (n,msg)=tail.split_once(':')?;let n=n.parse::<u32>().ok()?;
            Some(format!("error: main.tex:{n}: {}",msg.trim()))
        }).unwrap_or_else(||"The selected compiler could not build the PDF.".to_string());
        return Err(format!("{mapped}\n{log}"));
    }Ok(log)
}
fn short_file(path:&Path)->String{
    let mut buf=Vec::new();
    if let Ok(f)=fs::File::open(path){let _=f.take(512*1024).read_to_end(&mut buf);}
    String::from_utf8_lossy(&buf).into_owned()
}
pub fn run_selected(engine:&Engine,p:Program,driver:Driver,dir:&Path,allow_downloads:bool,cancel:&AtomicBool,limit:Duration)->Result<Output,String>{
    if p==Program::Tectonic&&driver==Driver::Tectonic{return run(engine,dir,allow_downloads,cancel,limit);}
    if p==Program::Tectonic||driver==Driver::Tectonic{return Err("The selected engine does not match the compiler driver.".into());}
    if allow_downloads{return Err("System LaTeX engines use only local packages. Install missing packages separately.".into());}
    // Lua can execute code in the document. Its --safer mode blocks the current
    // LaTeX kernel's own file metadata check for article.cls under paranoid file
    // lookup. Never drop those restrictions to make a local binary selectable.
    if p==Program::Lua{return Err(LUA_ISOLATION_REQUIRED.into());}
    let started=Instant::now();
    if cancel.load(Ordering::Acquire){return Err("Build stopped.".into());}
    fs::create_dir(dir.join(".instant-runtime")).map_err(|e|format!("Could not prepare the compiler's private cache: {e}"))?;
    let args=external_options(p,driver);
    #[cfg(windows)]
    if p==Program::Xe&&driver==Driver::TexLive {
        prepare_xetex_fonts(&engine.path,&dir.join(".instant-runtime"))?;
    }
    let mut log=run_external_command(&engine.path,&args,driver,dir,cancel,started,limit)?;
    // No executable, arguments, or paths are accepted from the document or log.
    // Classic bibliography uses only the companion in this same installation.
    let aux=short_file(&dir.join("main.aux"));
    if dir.join("main.bcf").is_file(){return Err("This document requires Biber. External builds support classic BibTeX, not Biber.".into());}
    let bib=aux.lines().any(|l|l.starts_with("\\bibdata{"));
    if bib{
        let ex=engine.path.with_file_name(format!("bibtex{}",env::consts::EXE_SUFFIX));
        if !ex.is_file(){return Err("This document requires BibTeX, but the selected installation has no bibtex executable.".into());}
        let bv=if driver==Driver::Miktex{vec!["--disable-installer","main"]}else{vec!["main"]};
        run_external_command(&ex,&bv,driver,dir,cancel,started,limit)?;
    }
    for pass in 0..2{
        if !(bib&&pass==0||log.contains("Rerun to get")||log.contains("Label(s) may have changed")||log.contains("Rerun LaTeX")){break;}
        log=run_external_command(&engine.path,&args,driver,dir,cancel,started,limit)?;
    }
    if args.contains(&"-no-pdf") {
        let converter=engine.path.with_file_name("xdvipdfmx.exe");
        if !converter.is_file(){return Err("XeLaTeX needs xdvipdfmx.exe in the same TeX Live bin folder.".into());}
        let output=run_external_command(&converter,&["-o","main.pdf","main.xdv"],driver,dir,cancel,started,limit)?;
        log.push('\n');
        log.push_str(&output);
    }
    Ok(Output{bytes:pdf_bytes(dir,p.label())?,log,elapsed_ms:started.elapsed().as_millis() as u64})
}
#[cfg(test)] mod external_tests{
    use super::*;
    #[test] fn fixed_offline_flags(){
        for p in [Program::Xe,Program::Lua,Program::Pdf]{
            let mik=external_options(p,Driver::Miktex);
            assert!(mik.contains(&"--disable-installer")&&mik.contains(&"--disable-write18")&&mik.contains(&"--dont-parse-first-line"));
            let tl=external_options(p,Driver::TexLive);
            assert!(tl.contains(&"-no-shell-escape")&&tl.contains(&"-interaction=nonstopmode")&&tl.contains(&"-synctex=1"));
            assert_eq!(tl.last(),Some(&"main.tex"));assert_eq!(mik.last(),Some(&"main.tex"));
            if p==Program::Lua{assert!(tl.contains(&"--safer")&&tl.contains(&"--nosocket"));}
            let dummy=Engine{path:PathBuf::new(),source:"manual"};
            assert!(run_selected(&dummy,p,Driver::TexLive,Path::new("."),true,&AtomicBool::new(false),Duration::ZERO).err().unwrap().contains("local packages"));
        }
    }
}
