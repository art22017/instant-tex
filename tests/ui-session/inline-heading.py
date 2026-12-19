"""A heading and its prose may share a source line, but not a preview block."""
import argparse, json, threading
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from serve import Host

SOURCE = r"""\documentclass{article}
\begin{document}
\section{Calibration}\label{sec:cal} The nominal period is \(T_0=2\) seconds
and the following runs use the same release point.

\subsection{Trial 1} Record \(T_1=3\) seconds with the second sensor.
\end{document}"""

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--dist', required=True, type=Path)
    parser.add_argument('--chromium', required=True)
    args=parser.parse_args()
    host=Host(args.dist);worker=threading.Thread(target=host.serve_forever,daemon=True);worker.start()
    results=[]
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=args.chromium,headless=True)
            for width,theme in [(800,'light'),(1440,'dark')]:
                ctx=browser.new_context(viewport={'width':width,'height':650},color_scheme=theme,reduced_motion='reduce')
                seed={'workspace':{'version':1,'active':'trial','recent':['trial'],'tabs':[
                    {'id':'trial','name':'trials.tex','text':SOURCE,'dirty':False,'assets':{}}]}}
                ctx.add_init_script('localStorage.setItem("instant-tex:disposable-host:1:session",JSON.stringify('+json.dumps(seed)+'));')
                page=ctx.new_page();page.goto(host.origin()+'/?regression');page.evaluate('document.fonts.ready')
                ink=page.locator('#rendered')
                expect(ink.get_by_role('heading',name='1 Calibration',exact=True)).to_be_visible()
                expect(ink.get_by_role('heading',name='1.1 Trial 1',exact=True)).to_be_visible()
                expect(ink.locator('p').first).to_contain_text('and the following runs use the same release point.')
                second=ink.locator('p').nth(1)
                expect(second).to_contain_text('Record')
                assert int(second.locator('..').get_attribute('data-from'))==SOURCE.index('Record')
                second.locator('.katex-html > .base').first.click()
                expect(page.get_by_role('textbox',name='LaTeX source')).to_be_focused()
                result=page.evaluate('instantDebug.editor.state.selection.main.head')
                assert result==SOURCE.index(r'\(T_1'),result
                assert page.evaluate('instantDebug.editor.state.doc.toString()')==SOURCE
                results.append(dict(width=width,scheme=theme,headingsSeparated=True,mappedFormulaOffset=result))
                ctx.close()
            browser.close()
    finally:host.shutdown();host.server_close();worker.join()
    print(json.dumps(results,indent=2))
if __name__=='__main__':main()
