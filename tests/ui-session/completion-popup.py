"""Real built UI: type LaTeX, inspect compact shortlist, and accept a snippet."""
import argparse, json, threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from serve import Host

SOURCE = r"""\documentclass{article}
\usepackage{amsmath}
\begin{document}
\section{Ring-down measurement}
Use the logarithmic decrement to estimate the exponential decay time.
\[
  \delta =
\]
The estimate comes from ratios of peaks measured twelve cycles apart.
\end{document}
"""

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--dist', type=Path, required=True)
    parser.add_argument('--chromium', required=True)
    parser.add_argument('--out', type=Path)
    opt = parser.parse_args()
    host = Host(opt.dist)
    thread = threading.Thread(target=host.serve_forever, daemon=True)
    thread.start()
    results=[]
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=opt.chromium, headless=True)
            for width,scheme in ((390,'light'),(900,'light'),(1440,'dark')):
                context = browser.new_context(viewport={'width':width,'height':700},color_scheme=scheme)
                context.route('**/*',lambda r:r.continue_() if r.request.url.startswith(host.origin()+'/') else r.abort())
                page = context.new_page(); errors=[]
                page.on('pageerror',lambda error:errors.append(str(error)))
                state={'version':1,'active':'fixture','recent':['fixture'],'tabs':[
                    {'id':'fixture','name':'decay-analysis.tex','text':SOURCE,'assets':{},'dirty':False}
                ]}
                context.add_init_script('localStorage.setItem("instant-tex:disposable-host:1:session",JSON.stringify({workspace:'+json.dumps(state)+'}));')
                page.goto(host.origin()+'/?regression')
                editor=page.locator('.cm-content');editor.focus();page.evaluate('document.fonts.ready')
                if width==390:
                    # Use real Source-only command to give a very narrow screen a reading pane.
                    page.keyboard.press('Alt+l');page.get_by_role('menuitemradio',name='Source only').click()
                for typed,chosen,ordered in [(r'\fr',r'\frac',[r'\frac',r'\dfrac',r'\tfrac']),
                                              (r'\leftar',r'\leftarrow',[r'\leftarrow',r'\Leftarrow'])]:
                    offset=SOURCE.index(r'\delta =')+len(r'\delta =')
                    page.evaluate('at=>{const e=instantDebug.editor;e.focus();e.dispatch({selection:{anchor:at},scrollIntoView:true})}',offset)
                    page.keyboard.type(' '+typed,delay=32)
                    menu=page.locator('.cm-tooltip-autocomplete');expect(menu).to_be_visible()
                    current=menu.locator('[aria-selected=true] .cm-completionLabel')
                    expect(current).to_have_text(chosen)
                    labels=menu.locator('.cm-completionLabel')
                    assert labels.all_text_contents()[:len(ordered)]==ordered,labels.all_text_contents()
                    assert menu.locator('.cm-completionSection').count()==0
                    metrics=menu.evaluate("""m=>{
                      const rr=[...m.querySelectorAll('li[role=option]')],first=rr[0],detail=rr.map(n=>n.querySelector('.cm-completionDetail').getBoundingClientRect().left);
                      const row=first.getBoundingClientRect(),box=m.getBoundingClientRect();
                      return {descriptions:detail,x:box.x,right:box.right,inset:row.x-box.x, font:getComputedStyle(first.querySelector('.cm-completionDetail')).fontFamily};
                    }""")
                    assert metrics['x']>=-0.1 and metrics['right']<=width+0.1,metrics
                    assert min(metrics['descriptions'])==max(metrics['descriptions']) and metrics['inset']>=4,metrics
                    assert 'system-ui' in metrics['font'] and 'mono' not in metrics['font'],metrics
                    if typed==r'\leftar':
                        assert menu.locator('.it-completion-glyph').all_text_contents()[:2]==['←','⇐']
                    elif opt.out:
                        opt.out.mkdir(exist_ok=True,parents=True)
                        page.screenshot(path=str(opt.out/f'completion-typed-{width}-{scheme}.png'),animations='disabled')
                    page.keyboard.press('Tab');expect(menu).to_be_hidden()
                    expect(editor).to_contain_text(chosen)
                    if typed==r'\fr': expect(editor).to_contain_text(r'\frac{}{}')
                    page.evaluate('doc=>{const e=instantDebug.editor;e.dispatch({changes:{from:0,to:e.state.doc.length,insert:doc}})}',SOURCE)
                assert not errors,errors
                assert 'autocomplete-complete' not in page.evaluate('fixtureProbe.inspect().trace')
                results.append({'width':width,'theme':scheme,'prefix':True,'glyphs':True,'inset':True,'aligned':True,'noModel':True})
                context.close()
            browser.close()
    finally:
        host.shutdown();host.server_close();thread.join()
    print(json.dumps(results))

if __name__=='__main__':main()
