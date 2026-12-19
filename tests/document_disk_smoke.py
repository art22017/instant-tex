"""Offline native smoke of real document.rs, in a disposable Cargo project.
Requires an installed Rust toolchain and the main repo's locked crates in cache.
The Unix short-write limit applies only to a dedicated child, not the disk.
"""
import json,os,shutil,subprocess,tempfile
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];TAURI=ROOT/'src-tauri'
MAIN='''#[path="document.rs"] mod document;
fn main(){let args=std::env::args().collect::<Vec<_>>();let p=std::path::Path::new(&args[1]);
match document::save(p,serde_json::json!({"text":"S".repeat(8192),"assets":{}}),||Ok(())){
 Ok(())=>(), Err(e)=>{eprintln!("{e}"); std::process::exit(2);}
}}'''
MANIFEST='''[package]
name="instant-document-smoke"
version="0.0.0"
edition="2021"
[dependencies]
base64="0.22"
regex="1"
serde_json="1"
sha2="0.10"
uuid={version="1",features=["v4"]}
[target.'cfg(unix)'.dependencies]
rustix={version="1",features=["fs"]}
[target.'cfg(windows)'.dependencies]
windows-sys={version="0.61",features=["Win32_Storage_FileSystem"]}
'''

def main():
 with tempfile.TemporaryDirectory(prefix='instant-document-smoke-') as tmp:
  d=Path(tmp);src=d/'src';src.mkdir();(d/'Cargo.toml').write_text(MANIFEST);(src/'main.rs').write_text(MAIN);shutil.copy(TAURI/'Cargo.lock',d/'Cargo.lock')
  for name in ('document.rs','atomic_file.rs'):shutil.copy(TAURI/'src'/name,src/name)
  env={**os.environ,'CARGO_TARGET_DIR':str(d/'target')};subprocess.run(['cargo','test','--offline','--quiet'],cwd=d,env=env,check=True);subprocess.run(['cargo','build','--offline','--quiet'],cwd=d,env=env,check=True)
  binary=d/'target'/'debug'/('instant-document-smoke.exe' if os.name=='nt' else 'instant-document-smoke');folder=d/'files';folder.mkdir();old=b'ORIGINAL SYNTHETIC FILE ONLY'
  for ext in ('tex','itex'):
   f=folder/('synthetic.'+ext);f.write_bytes(old)
   if os.name=='posix':
    import resource,signal
    def short():
     signal.signal(signal.SIGXFSZ,signal.SIG_IGN);resource.setrlimit(resource.RLIMIT_FSIZE,(128,128))
    result=subprocess.run([str(binary),str(f)],preexec_fn=short,capture_output=True,timeout=8)
    assert result.returncode!=0 and f.read_bytes()==old and not list(folder.glob('.instant-tex-save-*')),(ext,result)
    print('PASS:',ext,'real short write preserved previous bytes and left no staging name')
   subprocess.run([str(binary),str(f)],check=True,timeout=8)
   expected='S'*8192
   assert (json.loads(f.read_text())['text'] if ext=='itex' else f.read_text())==expected
   print('PASS:',ext,'whole-file replacement and re-read')
if __name__=='__main__':main()
