"""Actual build UI, opposite desktop export capabilities (including an unknown host).
No external accounts, printing, network/package downloads or real file pickers."""
import argparse,json,threading
from pathlib import Path
from playwright.sync_api import expect,sync_playwright
from serve import Host

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--dist',required=True,type=Path)
    parser.add_argument('--chromium',required=True)
    parser.add_argument('--out',type=Path)
    args=parser.parse_args()
    if args.out:args.out.mkdir(parents=True,exist_ok=True)
    host=Host(args.dist)
    host.bridge += """
;(()=>{const delegate=window.__TAURI__.core.invoke,variant=new URLSearchParams(location.search).get('exports');
  const log=window.pdfCheck={capabilities:0,exports:[],builds:[]};
  window.__TAURI__.core.invoke=async(method,arg)=>{
    if(method==='dispatch'&&arg.command==='export-capabilities'){
      ++log.capabilities;
      if(variant==='unknown')throw Error('Old or unavailable desktop interface');
      return {instantPreview:variant==='windows'};
    }
    if(arg?.command==='export-draft'){log.exports.push(arg.value.format);return null;}
    if(arg?.command==='tex-info')return {available:true,source:'bundled'};
    if(arg?.command==='tex-build'){log.builds.push(arg.value.allowDownloads);throw Error('Synthetic completion');}
    return delegate(method,arg);
  };
})();"""
    thread=threading.Thread(target=host.serve_forever,daemon=True);thread.start()
    results=[]
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=args.chromium,headless=True)
            for width,variant in [(800,'windows'),(900,'linux'),(1440,'unknown')]:
                ctx=browser.new_context(viewport={'width':width,'height':650},reduced_motion='reduce',service_workers='block',color_scheme='dark')
                p=ctx.new_page();failures=[];outside=[]
                p.on('pageerror',lambda e:failures.append(str(e)))
                def route(r):
                    if r.request.url.startswith(host.origin()+'/'):r.continue_()
                    else:outside.append(r.request.url);r.abort()
                p.route('**/*',route)
                p.goto(host.origin()+f'/?regression&exports={variant}')
                op=p.locator('#export-toggle');op.press('Enter')
                expect(p.locator('#compile-offline')).to_be_focused()
                assert p.locator('#export-options .instant-export-group').count()==0
                p.keyboard.press('Escape');main=p.locator('#it-file-toggle');main.click();entry=p.locator('[data-menu-open=preview-export]')
                if variant=='windows':entry.click()
                else:expect(entry).to_be_hidden()
                for id in ('pdf','png','copy-image'):
                    if variant=='windows':
                        expect(p.locator('#'+id)).to_be_enabled();expect(p.locator('#'+id)).to_be_visible()
                    else:
                        expect(p.locator('#'+id)).to_be_disabled();expect(p.locator('#'+id)).to_be_hidden()
                        p.locator('#'+id).dispatch_event('click')
                if variant=='windows':expect(p.get_by_text('Screen layout, no LaTeX build.',exact=True)).to_be_visible()
                if args.out:p.screenshot(path=args.out/f'exports-{variant}-{width}.png',animations='disabled')
                assert p.evaluate('window.pdfCheck.exports.length')==0
                assert p.evaluate('window.pdfCheck.builds.length')==0
                main.click();op.press('Enter')
                p.locator('#compile-offline').click();p.wait_for_function('window.pdfCheck.builds.length===1')
                assert p.evaluate('window.pdfCheck.builds')==[False]
                p.locator('.cm-content').focus();p.keyboard.press('F5');p.wait_for_function('window.pdfCheck.builds.length===2')
                assert p.evaluate('window.pdfCheck.builds')==[False,False]
                view=p.locator('#it-output-actions-toggle');view.click()
                controls=p.locator('#it-output-actions');field=controls.get_by_role('spinbutton',name='Instant zoom percentage')
                minus=controls.get_by_role('button',name='Zoom out',exact=True);plus=controls.get_by_role('button',name='Zoom in',exact=True)
                expect(field).to_have_value('100');expect(view).to_have_attribute('aria-label','View 100%')
                assert controls.get_by_role('radio').count()==0
                plus.click();expect(field).to_have_value('110');minus.click();expect(field).to_have_value('100')
                field.fill('153');field.press('Enter');expect(field).to_have_value('153')
                field.press('ArrowUp');expect(field).to_have_value('160')
                field.fill('999');field.press('Enter');expect(field).to_have_value('160')
                field.fill('170');field.press('Escape');expect(controls).to_be_hidden();expect(view).to_be_focused()
                view.press('Enter');expect(field).to_have_value('160')
                field.fill('50');field.press('Enter');expect(minus).to_be_disabled()
                field.fill('250');field.press('Enter');expect(plus).to_be_disabled()
                field.fill('100');field.press('Enter');expect(field).to_have_value('100')
                if args.out:p.screenshot(path=args.out/f'instant-zoom-{width}.png',animations='disabled')
                assert not failures and not outside,(failures,outside)
                results.append(dict(width=width,platformFixture=variant,ipc=p.evaluate('window.pdfCheck'),errors=failures,offOrigin=outside))
                ctx.close()
            browser.close()
    finally:host.shutdown();host.server_close();thread.join()
    print(json.dumps(results))
if __name__=='__main__':main()
