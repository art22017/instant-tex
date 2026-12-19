//! Tectonic 0.17 can refresh remote bundle metadata even with --only-cached.
//! A build without download consent therefore gets a *local* --bundle, never
//! the network-backed cache provider. Do not write to the user's bundle/config.
use std::{
    env, ffi::OsStr, fs, io::{self, Read}, path::{Path,PathBuf},
    sync::atomic::{AtomicBool, Ordering}, time::{Duration,Instant},
};
const DEFAULT: &str = "https://relay.fullyjustified.net/default_bundle_v33.tar";
const STAGE: &str = ".instant-tex-bundle";
const MAX_FILES: usize = 32768;
const MAX_COPY: u64 = 512 * 1024 * 1024;
const MAX_FILE: u64 = 128 * 1024 * 1024;
const NEED: &str = "Offline TeX bundle: the base TeX bundle is not cached. Choose Compile with downloads for one build, or configure a local TeX bundle.";
const CUSTOM: &str = "Offline TeX bundle: this Tectonic configuration cannot be resolved locally. Set INSTANT_TEX_OFFLINE_BUNDLE to an existing local .ttb, .zip, or unpacked bundle. Your configuration was not changed.";
const PARTIAL: &str = "Offline TeX bundle: the cached bundle cannot be read safely. Use a local .ttb or .zip via INSTANT_TEX_OFFLINE_BUNDLE, or allow package downloads for one build.";
pub struct LocalBundle { pub arg:String, temporary:Option<PathBuf> }
impl Drop for LocalBundle {
    fn drop(&mut self){if let Some(dir)=&self.temporary {let _=fs::remove_dir_all(dir);}}
}
fn env_path(name:&str)->Option<PathBuf>{env::var_os(name).map(PathBuf::from).filter(|p|p.is_absolute())}
fn roots()->Result<(PathBuf,PathBuf),String>{
    #[cfg(windows)]
    let (cfg,cache)=(env_path("APPDATA").map(|p|p.join("TectonicProject/Tectonic/config")),
                     env_path("LOCALAPPDATA").map(|p|p.join("TectonicProject/Tectonic/cache")));
    #[cfg(target_os="macos")]
    let (cfg,cache)=(env_path("HOME").map(|p|p.join("Library/Application Support/TectonicProject.Tectonic")),
                     env_path("HOME").map(|p|p.join("Library/Caches/TectonicProject.Tectonic")));
    #[cfg(not(any(windows,target_os="macos")))]
    let (cfg,cache)=(env_path("XDG_CONFIG_HOME").or_else(||env_path("HOME").map(|p|p.join(".config"))).map(|p|p.join("tectonic")),
                     env_path("XDG_CACHE_HOME").or_else(||env_path("HOME").map(|p|p.join(".cache"))).map(|p|p.join("tectonic")));
    let chosen=match env::var_os("TECTONIC_CACHE_DIR"){None=>cache,Some(v)=>Some(PathBuf::from(v)).filter(|p|p.is_absolute())};
    Ok((cfg.ok_or(CUSTOM)?.join("config.toml"),chosen.ok_or(CUSTOM)?))
}
fn bounded_text(p:&Path,n:u64)->io::Result<String>{
    if !fs::metadata(p)?.is_file(){return Err(io::Error::other("not a regular file"));}
    let f=fs::File::open(p)?;
    if !f.metadata()?.is_file(){return Err(io::Error::other("not a regular file"));}
    let mut s=String::new();f.take(n+1).read_to_string(&mut s)?;
    if s.len() as u64>n{return Err(io::Error::other("metadata too large"));} Ok(s)
}
// Recognize the simple, documented one-bundle TOML representation only, never
// guess at another/default bundle when an extension or alternative form exists.
fn setting(input:&str)->Option<String>{
    let mut table=false;let mut url=None;
    for raw in input.lines(){
        let line=raw.trim();if line.is_empty()||line.starts_with('#'){continue;}
        if !table{
            let rest=line.strip_prefix("[[default_bundles]]")?.trim_start();if !rest.is_empty()&&!rest.starts_with('#'){return None;}
            table=true;continue;
        }
        let (key,value)=line.split_once('=')?;if key.trim()!="url"||url.is_some(){return None;}
        let value=value.trim_start();let quote=value.chars().next()?;if quote!='\''&&quote!='"'{return None;}
        let mut result=String::new();let mut chars=value[1..].chars();
        loop{
            let c=chars.next()?;if c==quote{break;}
            if c.is_control(){return None;}
            if quote=='"'&&c=='\\'{match chars.next()?{'\\'=>result.push('\\'),'"'=>result.push('"'),_=>return None}}
            else{result.push(c);}
        }
        let end=chars.as_str().trim_start();if result.is_empty()||(!end.is_empty()&&!end.starts_with('#')){return None;}
        url=Some(result);
    }
    url
}
fn cache_key(s:&str)->String{
    let mut out=String::new();
    for (i,c) in s.chars().enumerate(){if c.is_ascii_alphanumeric()||matches!(c,' '|'_'|'-')||(c=='.'&&i>0){out.push(c);}else{out.push_str(&format!(",{},",c as u32));}}
    out
}
fn fingerprint(s:&str)->Option<&str>{
    let s=s.trim();(s.len()==64&&s.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f'))).then_some(s)
}
fn local(s:&str)->Option<PathBuf>{
    if s.starts_with("//")||s.starts_with(r"\\"){return None;}
    if let Some(raw)=s.strip_prefix("file:///"){
        if raw.starts_with('/')||raw.contains(['?','#','\\']){return None;}
        let mut chars=raw.as_bytes().iter().copied();let mut data=Vec::new();
        while let Some(c)=chars.next(){if c==b'%'{
            let h=(chars.next()? as char).to_digit(16)?;let l=(chars.next()? as char).to_digit(16)?;
            data.push((h*16+l) as u8);
        }else{data.push(c);}}
        let value=String::from_utf8(data).ok()?;
        if value.starts_with(['/', '\\'])||value.chars().any(|c|c=='\0'){return None;}
        let path=if cfg!(windows){PathBuf::from(value)}else{PathBuf::from(format!("/{value}"))};
        return path.is_absolute().then_some(path);
    }
    let path=PathBuf::from(s);path.is_absolute().then_some(path)
}
fn local_url(p:&Path)->Result<String,String>{
    let name=p.to_str().ok_or(CUSTOM)?;
    if !p.is_absolute()||name.starts_with("//")||name.starts_with(r"\\"){return Err(CUSTOM.into());}
    let path=if cfg!(windows){"/".to_owned()+&name.replace('\\',"/")}else{name.to_owned()};
    let mut url=String::from("file://");for b in path.bytes(){
        if b.is_ascii_alphanumeric()||matches!(b,b'/'|b':'|b'-'|b'_'|b'.'|b'~'){url.push(b as char);}
        else{url.push_str(&format!("%{b:02X}"));}
    } Ok(url)
}
fn direct(p:&Path)->Result<LocalBundle,String>{
    // Check spelling before inspecting storage; never resolve a UNC authority.
    let arg=local_url(p)?;let m=fs::metadata(p).map_err(|_|CUSTOM)?;
    if m.is_dir(){let d=bounded_text(&p.join("SHA256SUM"),512).map_err(|_|CUSTOM)?;if fingerprint(&d).is_none(){return Err(CUSTOM.into());}}
    else if !m.is_file()||!matches!(p.extension().and_then(OsStr::to_str),Some("zip"|"ttb")){return Err(CUSTOM.into());}
    Ok(LocalBundle{arg,temporary:None})
}
fn checked(cancel:&AtomicBool,start:Instant,limit:Duration)->Result<(),String>{
    if cancel.load(Ordering::Acquire){return Err("Build stopped.".into());}
    if start.elapsed()>=limit{return Err(format!("Build timed out after {} s.",limit.as_secs()));}Ok(())
}
fn mirror(src:&Path,job:&Path,digest:&str,cancel:&AtomicBool,start:Instant,limit:Duration)->Result<LocalBundle,String>{
    let list=fs::read_dir(src).map_err(|_|NEED)?;
    let dir=job.join(STAGE);fs::create_dir(&dir).map_err(|_|PARTIAL)?;
    let owned=LocalBundle{arg:format!("./{STAGE}"),temporary:Some(dir.clone())};
    // Private COPIES, not symlinks/hard links into a writable shared TeX cache.
    // The pinned itar cache is flat. Hierarchical TTB indices resolve names
    // differently: use an actual local .ttb rather than flattening such a tree.
    let mut bytes=0u64;let mut count=0usize;
    for entry in list{
        checked(cancel,start,limit)?;let e=entry.map_err(|_|PARTIAL)?;
        let name=e.file_name();let n=name.to_str().ok_or(PARTIAL)?;
        if n=="SHA256SUM"||n.contains("-tmp-pid"){continue;}
        let m=fs::symlink_metadata(e.path()).map_err(|_|PARTIAL)?;
        if !m.is_file(){return Err(PARTIAL.into());}
        #[cfg(windows)] {use std::os::windows::fs::MetadataExt;if m.file_attributes()&0x400!=0{return Err(PARTIAL.into());}}
        count+=1;bytes=bytes.saturating_add(m.len());if count>MAX_FILES||m.len()>MAX_FILE||bytes>MAX_COPY{return Err(PARTIAL.into());}
        let f=fs::File::open(e.path()).map_err(|_|PARTIAL)?;let mut out=fs::File::create_new(dir.join(name)).map_err(|_|PARTIAL)?;
        if io::copy(&mut f.take(m.len().saturating_add(1)),&mut out).map_err(|_|PARTIAL)?!=m.len(){return Err(PARTIAL.into());}
    }
    if count==0{return Err(NEED.into());}
    fs::write(dir.join("SHA256SUM"),digest).map_err(|_|PARTIAL)?;Ok(owned)
}
pub fn prepare(dir:&Path,cancel:&AtomicBool,start:Instant,limit:Duration)->Result<LocalBundle,String>{
    checked(cancel,start,limit)?;
    if let Some(override_path)=env::var_os("INSTANT_TEX_OFFLINE_BUNDLE"){
        return direct(&PathBuf::from(override_path));
    }
    let (config,root)=roots()?;
    local_url(&config)?;local_url(&root)?;
    let selected=match bounded_text(&config,16*1024){
        Ok(text)=>setting(&text).ok_or(CUSTOM)?,
        Err(e) if e.kind()==io::ErrorKind::NotFound=>DEFAULT.to_owned(),
        Err(_)=>return Err(CUSTOM.into())
    };
    if let Some(p)=local(&selected){return direct(&p);}
    if !(selected.starts_with("https://")||selected.starts_with("http://"))||selected.ends_with(".ttb"){return Err(CUSTOM.into());}
    let cache=root.join("bundles");
    let hash=bounded_text(&cache.join("hashes").join(cache_key(&selected)),128).map_err(|_|NEED)?;
    let digest=fingerprint(&hash).ok_or(PARTIAL)?;
    let source=cache.join("data").join(digest);
    if fs::symlink_metadata(&source).map_err(|_|NEED)?.file_type().is_symlink(){return Err(PARTIAL.into());}
    mirror(&source,dir,digest,cancel,start,limit)
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test] fn config_does_not_guess_at_other_bundles(){
        assert_eq!(setting("[[default_bundles]] # only\nurl = 'https://example.test/a#b.tar' # comment").as_deref(),Some("https://example.test/a#b.tar"));
        assert!(setting("[[default_bundles]]\nurl='one'\n[[default_bundles]]\nurl='two'").is_none());
        assert!(setting("default_bundles = []").is_none());
        assert!(setting("[[default_bundles]]\nurl='one'\nbad=true").is_none());
        assert!(setting("[[default_bundles]]\nurl='one' extra").is_none());
    }
    #[test] fn validates_digest_and_cache_spelling(){
        assert_eq!(cache_key("https://a.com/b"),"https,58,,47,,47,a.com,47,b");assert!(fingerprint(&"a".repeat(64)).is_some());
        assert!(fingerprint(&".".repeat(64)).is_none());assert!(fingerprint("../../../").is_none());
    }
    #[test] fn rejects_nonlocal_bundle_paths(){
        for value in ["file://otherhost/share","file:////server/share","//server/share",r"\\server\share","file:///%2Fserver","https://example.com/p.ttb","relative.zip"]{assert!(local(value).is_none(),"{value}");}
        #[cfg(unix)] {assert_eq!(local("file:///tmp/one%20two%23.zip").unwrap(),Path::new("/tmp/one two#.zip"));assert_eq!(local_url(Path::new("/tmp/one two#.zip")).unwrap(),"file:///tmp/one%20two%23.zip");}
    }
}
