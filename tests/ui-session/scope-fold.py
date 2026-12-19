"""Pointer/keyboard CodeMirror scope folding against the production frontend."""
import argparse, json, threading
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from serve import Host

SOURCE=r"""\documentclass{article}
\usepackage{amsmath}
\begin{document}
\section{Measured period}
This body has an ordinary paragraph. The source remains exact.

\begin{align}
  T &= 2\pi\sqrt{\ell/g} \\
  g &= 4\pi^2\ell/T^2
\end{align}

\subsection{Second trial}
A second paragraph stays visible after reopening the preceding block.
\end{document}"""

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--dist',required=True,type=Path);parser.add_argument('--chromium',required=True);parser.add_argument('--out',type=Path)
    opt=parser.parse_args()
    if opt.out:opt.out.mkdir(parents=True,exist_ok=True)
    host=Host(opt.dist);service=threading.Thread(target=host.serve_forever,daemon=True);service.start()
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=opt.chromium,headless=True)
            ctx=browser.new_context(viewport={'width':900,'height':650},locale='en-US',reduced_motion='reduce')
            seed={'version':1,'active':'scope','recent':['scope'],'tabs':[{'id':'scope','name':'scope.tex','text':SOURCE,'dirty':False,'assets':{}}]}
            ctx.add_init_script('localStorage.setItem("instant-tex:disposable-host:1:session",JSON.stringify({workspace:'+json.dumps(seed)+'}));')
            page=ctx.new_page();failures=[];page.on('pageerror',lambda e:failures.append(str(e)))
            page.goto(host.origin()+'/?regression');page.locator('#rendered .katex').first.wait_for()
            src=page.locator('.cm-content');doc=lambda:page.evaluate('instantDebug.editor.state.doc.toString()')
            title=page.locator('.cm-line').filter(has_text='section{Measured period}')
            rail=page.locator('.cm-tex-scope-fold')
            mark=page.get_by_title('Fold section',exact=True).first
            expect(mark).to_be_visible();expect(page.get_by_title('Fold environment',exact=True)).to_be_visible()
            assert rail.bounding_box()['width']==0
            bounds=mark.bounding_box();x=title.bounding_box()['x'];assert x<=bounds['x'] and bounds['x']+bounds['width']<=x+14,(bounds,x)
            spacing=mark.evaluate('''mark=>{
              const m=mark.getBoundingClientRect(),editor=mark.closest('.cm-editor');
              const number=[...editor.querySelectorAll('.cm-lineNumbers .cm-gutterElement')].find(
                n=>{const r=n.getBoundingClientRect();return n.textContent.trim()&&r.top<=m.top+1&&r.bottom>m.top+1;});
              const n=document.createRange();n.selectNodeContents(number);
              return {gap:m.left+(m.width-7)/2-n.getBoundingClientRect().right,hitWidth:m.width,hitHeight:m.height};
            }''')
            assert spacing['gap']>=9 and spacing['hitWidth']==14 and spacing['hitHeight']>=18,spacing
            before=page.locator('#rendered').inner_text();assert doc()==SOURCE
            if opt.out:page.screenshot(path=str(opt.out/'source-folding-open.png'),animations='disabled')

            # Actual hit testing on the gutter affordance; no programmatic
            # toggles or mutation of the model/file by the harness.
            mark.click()
            section=page.get_by_role('button',name='Show folded section',exact=True)
            expect(section).to_be_visible();expect(page.locator('.cm-line').filter(has_text='ordinary paragraph')).to_have_count(0)
            assert doc()==SOURCE and page.locator('#rendered').inner_text()==before
            expect(page.locator('#document-tab-list .active')).to_have_attribute('aria-label','scope.tex')
            if opt.out:page.screenshot(path=str(opt.out/'source-folding-section.png'),animations='disabled')
            section.click();expect(page.locator('.cm-line').filter(has_text='ordinary paragraph')).to_be_visible()

            page.get_by_title('Fold environment',exact=True).click()
            expect(page.get_by_role('button',name='Show folded environment',exact=True)).to_be_visible()
            expect(page.locator('.cm-line').filter(has_text=r'\end{align}')).to_be_visible()
            assert doc()==SOURCE and page.locator('#rendered').inner_text()==before
            page.keyboard.press('Control+Shift+BracketRight')
            expect(page.get_by_role('button',name='Show folded environment',exact=True)).to_have_count(0)

            title.click(position={'x':40,'y':6});expect(src).to_be_focused()
            page.keyboard.press('Control+Shift+BracketLeft');expect(section).to_be_visible()
            page.keyboard.press('Control+Shift+BracketRight');expect(section).to_have_count(0)
            assert doc()==SOURCE

            page.locator('#tab-new').click();page.locator('[data-template=basic]').click()
            old=page.get_by_role('button',name='Show preamble',exact=True);expect(old).to_be_visible()
            old.click();expect(old).to_have_count(0)
            assert not failures,failures
            browser.close()
    finally:host.shutdown();host.server_close();service.join()
    print('Native fold markers occupy no extra width; mouse and keyboard fold source without changes to bytes, preview, dirty state or first-run preamble.')
if __name__=='__main__':main()
