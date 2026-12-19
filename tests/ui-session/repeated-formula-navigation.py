"""Pointer-to-TeX regression with reduced motion and a disposable workspace."""
import argparse
import json
from pathlib import Path
from threading import Thread
from playwright.sync_api import expect, sync_playwright
from serve import Host

def wrap(prose,declaration=''):
    return '\\documentclass{article}\n'+declaration+'\\begin{document}\n\\section{Control}\n\n'+prose+'\n\\end{document}'

PLAIN=r'A literal \verb|$T^2$| is not the first $T^2$, nor the target $T^2$.'
PREFIX='\\newcommand{\\unrelated}{reading}\n'
CASES={
    'ordinary duplicates':(wrap(PLAIN),1,True),
    'unrelated preamble macro':(wrap(PLAIN,PREFIX),1,True),
    'used text macro':(wrap(r'An \unrelated{} is not the first $T^2$, nor the target $T^2$.',PREFIX),1,False),
    'math macro mimics a direct formula':(wrap(r'The expansion $\periodpower$ equals the target $T^2$.','\\newcommand{\\periodpower}{T^2}\n'),0,False),
    'repeated nested list items':(wrap(r'''\begin{itemize}
\item The first $T^2$.
\item The target $T^2$.
\end{itemize}'''),1,False),
    'ordered nested inline formatting':(wrap(r'The \textbf{first $T^2$} precedes the \emph{target $T^2$}.'),1,True),
}

def run(browser,origin,width,name,source,nth,exact):
    context=browser.new_context(viewport={'width':width,'height':650},reduced_motion='reduce')
    seed={'workspace':{'version':1,'active':'TeX','recent':['TeX'],'tabs':[
        {'id':'TeX','name':'Case.tex','text':source,'dirty':False,'assets':{}}
    ]}}
    context.add_init_script('localStorage.setItem("instant-tex:disposable-host:1:session",JSON.stringify('+json.dumps(seed)+'));')
    page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    try:
        page.goto(origin+'/?regression');page.evaluate('document.fonts.ready')
        formula=page.locator('#rendered .katex').filter(has=page.locator('annotation:text-is("T^2")')).nth(nth)
        ink=formula.locator('.katex-html > .base').first;ink.scroll_into_view_if_needed()
        block_start=int(formula.evaluate('e=>e.closest(".render-block").dataset.from'))
        bounds=ink.bounding_box();x=bounds['x']+bounds['width']/2;y=bounds['y']+bounds['height']/2
        assert page.evaluate('([x,y])=>!!document.elementFromPoint(x,y)?.closest(".katex")',[x,y])
        page.mouse.click(x,y);expect(page.locator('.cm-content')).to_be_focused()
        mark=page.locator('#rendered > [data-source-cue]');expect(mark).to_have_count(1)
        assert int(mark.get_attribute('data-from'))==block_start
        assert mark.evaluate("e=>getComputedStyle(e,'::before').animationName")=='none'
        offset=page.evaluate('window.instantDebug.editor.state.selection.main.head')
        expect(mark).to_have_count(0,timeout=1700)
        assert not errors,errors
        target=source.index('target $T^2$')+len('target ')
        return {'width':width,'case':name,'clickedFormulaOffset':offset,'literalTargetOffset':target,'enclosingBlock':block_start,
                'matches':offset==(target if exact else block_start)}
    finally:context.close()

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--dist',required=True,type=Path);parser.add_argument('--chromium',required=True)
    parser.add_argument('--expect-freeze',action='store_true',help='Measure known failing-before identity cases')
    args=parser.parse_args();host=Host(args.dist);worker=Thread(target=host.serve_forever,daemon=True);worker.start()
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=args.chromium,headless=True,ignore_default_args=['--hide-scrollbars'])
            results=[run(browser,host.origin(),width,name,*case) for width in (800,1440) for name,case in CASES.items()]
            browser.close()
    finally:host.shutdown();host.server_close();worker.join()
    print(json.dumps(results,indent=2))
    expected_failures={'unrelated preamble macro','math macro mimics a direct formula'} if args.expect_freeze else set()
    for result in results:assert result['matches']==(result['case'] not in expected_failures),result

if __name__=='__main__':main()
