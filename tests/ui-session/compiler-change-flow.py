"""Check actual PDF menus and one-build permissions across local engine changes.
The host supplies settings-save notifications and tests both orders of a slow detection result."""
from pathlib import Path
import argparse,threading,json
from playwright.sync_api import sync_playwright,expect
from serve import Host

def main():
 ap=argparse.ArgumentParser();ap.add_argument('--dist',required=True,type=Path);ap.add_argument('--chromium',required=True);opt=ap.parse_args()
 host=Host(opt.dist)
 host.bridge+="""
;(()=>{const delegate=window.__TAURI__.core.invoke;
 const probe=window.engineProof={kind:'tectonic',available:true,holdNext:false,release:null,checks:[],builds:[]};
 const info=()=>({kind:probe.kind,available:probe.available,allowDownloads:probe.kind==='tectonic',
   source:'system',path:'/fixture/'+probe.kind,reason:probe.available?'':'Selected local executable was not found'});
 window.saveCompiler=(kind,available=true)=>{probe.kind=kind;probe.available=available;
   document.dispatchEvent(new CustomEvent('instant-compiler-changed',{detail:{selected:{kind,path:''}}}));};
 window.__TAURI__.core.invoke=async(method,arg)=>{
  if(arg?.command==='tex-info'){
   const snap=info();probe.checks.push(snap.kind);
   if(probe.holdNext){probe.holdNext=false;await new Promise(r=>probe.release=r);}
   return snap;
  }
  if(arg?.command==='tex-build'){probe.builds.push({kind:probe.kind,consent:arg.value.allowDownloads});
    throw Error("! LaTeX Error: File 'witness.sty' not found.");}
  return delegate(method,arg);
 };
})();"""
 w=threading.Thread(target=host.serve_forever,daemon=True);w.start()
 try:
  with sync_playwright() as pw:
   br=pw.chromium.launch(executable_path=opt.chromium)
   c=br.new_context(viewport={'width':900,'height':650});p=c.new_page();failures=[];p.on('pageerror',lambda e:failures.append(str(e)))
   p.goto(host.origin()+'/?regression');et=p.locator('#export-toggle');downloads=p.locator('#compile-download');dlg=p.locator('#compile-dialog');et.click()
   expect(downloads).to_be_visible();downloads.click();expect(dlg.get_by_role('button',name='Download and compile')).to_be_enabled()
   # Permission given to one unchanged source under one engine cannot be transferred.
   p.evaluate("window.saveCompiler('xelatex')");expect(dlg).to_be_hidden()
   for idx,(kind,name) in enumerate([('xelatex','XeLaTeX'),('lualatex','LuaLaTeX'),('pdflatex','pdfLaTeX')]):
    p.evaluate('k=>window.saveCompiler(k)',kind);et.click();expect(downloads).to_be_hidden()
    p.locator('#compile-open').click();expect(dlg.locator('.compile-engine')).to_contain_text(name)
    expect(dlg.locator('.compile-engine')).to_contain_text('Local packages only');p.keyboard.press('Escape')
    p.locator('.cm-content').focus();p.keyboard.press('F5');p.wait_for_function('n=>window.engineProof.builds.length===n',arg=idx+1)
    et.click();p.locator('#compile-open').click();expect(dlg.locator('.compile-state')).to_contain_text('local TeX distribution for '+name)
    expect(dlg.get_by_role('button',name='Compile with downloads…')).to_be_hidden()
    p.keyboard.press('Escape')
   # Out-of-order info for Tectonic must not revive downloads under LuaLaTeX.
   p.evaluate("()=>{window.engineProof.holdNext=true;window.saveCompiler('tectonic');}");p.wait_for_function('!!window.engineProof.release')
   p.evaluate("window.saveCompiler('lualatex')");p.evaluate('window.engineProof.release()');et.click();p.locator('#compile-open').click()
   expect(dlg.locator('.compile-engine')).to_contain_text('LuaLaTeX');p.keyboard.press('Escape')
   p.evaluate("window.saveCompiler('pdflatex',false)");et.click();p.locator('#compile-open').click();expect(dlg.locator('.compile-engine')).to_contain_text('executable was not found')
   p.keyboard.press('Escape');p.evaluate("window.saveCompiler('tectonic')");et.click();expect(downloads).to_be_visible()
   downloads.click();expect(dlg.get_by_role('button',name='Download and compile')).to_be_enabled()
   p.keyboard.press('Escape');rec=p.evaluate('window.engineProof.builds')
   assert rec==[{'kind':k,'consent':False} for k in ('xelatex','lualatex','pdflatex')] and not failures,(rec,failures)
   print(json.dumps(rec));br.close()
 finally:host.shutdown();host.server_close();w.join()
if __name__=='__main__':main()
