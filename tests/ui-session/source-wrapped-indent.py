"""Soft continuations respect actual TeX indentation and never change source."""
import argparse, json, threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from serve import Host

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--dist',type=Path,required=True)
    parser.add_argument('--chromium',required=True)
    args=parser.parse_args()
    host=Host(args.dist); thread=threading.Thread(target=host.serve_forever,daemon=True);thread.start()
    equation=r'  \tau=\frac{T}{\delta},\qquad Q\simeq\frac{\pi}{\delta},\qquad X\approx\frac{\Gamma}{\mathrm{Hz}}'
    prose='A freely oscillating sensor loses amplitude as it dissipates energy. Six trials were taken at the same initial displacement under otherwise identical conditions.'
    deep='            A deeply indented source line still uses the available columns even if indentation makes the first visual row start much farther to the right.'
    source='\n'.join([r'\documentclass{article}',r'\usepackage{amsmath}',r'\begin{document}',r'\section{Result}',prose,r'\[',equation,r'\]',deep,r'\end{document}'])
    start=source.index(equation)
    results=[]
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=args.chromium,headless=True)
            for width,theme in ((800,'light'),(900,'dark')):
                context=browser.new_context(viewport={'width':width,'height':660},color_scheme=theme)
                page=context.new_page()
                session={'workspace':{'version':1,'active':'x','recent':['x'],'tabs':[
                    {'id':'x','name':'paper.tex','text':source,'assets':{},'dirty':False}
                ]}}
                context.add_init_script('localStorage.setItem("instant-tex:disposable-host:1:session",'+json.dumps(json.dumps(session))+');')
                page.goto(host.origin()+'/?regression');expect(page.locator('#rendered .katex-display')).to_be_visible()
                page.evaluate('document.fonts.ready')
                page.evaluate('pos=>{const e=instantDebug.editor;e.focus();e.dispatch({selection:{anchor:pos}})}',start+2)
                line=page.locator('.cm-activeLine').filter(has_text=r'\tau')
                expect(line).to_be_visible()
                row_starts=lambda logical:page.evaluate(r"""([start,line])=>{
                  const e=instantDebug.editor,rows={},source=e.state.doc.toString();
                  for(let i=0;i<line.length;i++){
                    if(/\s/.test(source[start+i]))continue;
                    const b=e.coordsAtPos(start+i,1);
                    if(b)(rows[Math.round(b.top)]??=[]).push(b.left);
                  }
                  return Object.values(rows).map(row=>Math.min(...row));
                }""",[source.index(logical),logical])
                rows,ordinary,bounded=map(row_starts,(equation,prose,deep))
                ch=page.evaluate('instantDebug.editor.defaultCharacterWidth')
                assert len(rows)>=2 and abs(min(rows[1:])-rows[0]-2*ch)<1.2,rows
                assert len(ordinary)>=2 and all(abs(x-ordinary[0])<1.2 for x in ordinary[1:]),ordinary
                assert len(bounded)>=2 and ordinary[0]<bounded[1]<bounded[0]-ch,bounded
                assert bounded[1]-ordinary[0]<6*ch+1,bounded
                # Capping the continuation must never move line 1 or the
                # literal indentation the person typed on that first row.
                assert abs(rows[0]-ordinary[0]-2*ch)<1.2,(rows,ordinary)
                assert abs(bounded[0]-ordinary[0]-12*ch)<1.2,(bounded,ordinary)
                assert line.evaluate("n=>n.style.getPropertyValue('--it-leading-indent')")=='2ch'
                assert line.evaluate('n=>getComputedStyle(n).backgroundColor')!='rgba(0, 0, 0, 0)'
                assert page.evaluate('instantDebug.editor.state.doc.toString()')==source
                results.append({'width':width,'theme':theme,'equationRowStarts':rows,'ordinaryRowStarts':ordinary,'deepRowStarts':bounded,'characterWidth':ch,'sourceUnchanged':True})
                context.close()
            browser.close()
    finally:
        host.shutdown();host.server_close();thread.join()
    print(json.dumps(results))

if __name__=='__main__':
    main()
