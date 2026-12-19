"""A native-bound Instant export keeps keyboard return focus, not a focus trap."""
import argparse, json, threading
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from serve import Host

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--dist',required=True,type=Path)
    parser.add_argument('--chromium',required=True)
    opt=parser.parse_args()
    host=Host(opt.dist)
    host.bridge += """
      (()=>{const delegate=window.__TAURI__.core.invoke;
        window.__TAURI__.core.invoke=async (name,args)=>{
          if(args?.command!=='export-draft')return delegate(name,args);
          if(args.value?.format!=='clipboard'||!args.value.html.includes('Export witness'))throw Error('Incorrect export payload');
          return await new Promise(resolve=>{window.finishTestExport=resolve});
        };
      })();
    """
    service=threading.Thread(target=host.serve_forever,daemon=True);service.start()
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=opt.chromium,headless=True)
            ctx=browser.new_context(viewport={'width':1024,'height':750},reduced_motion='reduce')
            seed={'version':1,'active':'witness','recent':['witness'],'tabs':[{'id':'witness','name':'witness.tex','text':'Export witness: $T=2.4$.','dirty':False,'assets':{}}]}
            ctx.add_init_script('localStorage.setItem("instant-tex:disposable-host:1:session",JSON.stringify({"workspace":'+json.dumps(seed)+'}));')
            page=ctx.new_page();failures=[];page.on('pageerror',lambda e:failures.append(str(e)))
            page.goto(host.origin()+'/?regression')
            expect(page.locator('#rendered')).to_contain_text('Export witness')
            export=page.locator('#it-file-toggle');branch=page.locator('[data-menu-open=preview-export]');source=page.locator('.cm-content')
            for move in [False,True]:
                export.press('Enter');branch.focus();page.keyboard.press('ArrowRight')
                page.keyboard.press('End')
                expect(page.get_by_role('menuitem',name='Copy preview as image')).to_be_focused()
                page.keyboard.press('Enter')
                page.wait_for_function('()=>typeof window.finishTestExport==="function"')
                expect(branch).to_be_disabled();expect(export).to_be_enabled()
                assert not any(c in ('tex-info','tex-build') for c in page.evaluate('fixtureProbe.inspect().trace'))
                if move:source.focus()
                else:export.evaluate('e=>e.blur()')
                page.evaluate('()=>{const f=window.finishTestExport;delete window.finishTestExport;f(null);}')
                expect(branch).to_be_enabled()
                expect(source if move else export).to_be_focused()
            assert not failures,failures
            browser.close()
    finally:host.shutdown();host.server_close();service.join()
    print('PASS: Instant export restores lost keyboard focus without moving it from an editor the user focused while waiting.')
if __name__=='__main__':main()
