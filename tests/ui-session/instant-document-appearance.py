"""Verify the actual common work surface, typography, artwork and preference migration."""
import argparse,base64,json,threading
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from serve import Host

SOURCE=r"""\documentclass{article}
\usepackage{amsmath,graphicx,booktabs}
\begin{document}
\section{Ring-down measurement}
Two turning points are enough to estimate the loss per cycle. We measured the amplitude across twelve periods, well away from the release.
\begin{equation}
\delta = \frac{1}{N}\log\frac{A_0}{A_N}
\end{equation}
\subsection{Data reduction}
The table lists the amplitudes used in the fit. Use the same length units for both peaks.
\begin{table}
\caption{Input to the logarithmic decrement.}
\begin{tabular}{lrr}
\toprule
Reading & Value & Unit \\
\midrule
First peak & 6.40 & mm \\
Twelfth peak & 2.84 & mm \\
Period & 0.798 & s \\
\bottomrule
\end{tabular}
\end{table}
\newpage
\subsection{Residual check}
Subtract the fitted response before judging the residual.
\begin{figure}
\includegraphics[width=6cm]{trace.png}
\caption{Measured trace on the original axes.}
\end{figure}
\end{document}"""
def main():
    parser=argparse.ArgumentParser();parser.add_argument('--dist',required=True,type=Path);parser.add_argument('--chromium',required=True)
    parser.add_argument('--out',type=Path);opt=parser.parse_args()
    if opt.out:opt.out.mkdir(parents=True,exist_ok=True)
    host=Host(opt.dist);service=threading.Thread(target=host.serve_forever,daemon=True);service.start()
    results=[]
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=opt.chromium,headless=True,ignore_default_args=['--hide-scrollbars'])
            ctx=browser.new_context(viewport={'width':1180,'height':750},color_scheme='light',reduced_motion='reduce')
            ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(host.origin()+'/') or r.request.url.startswith(('data:','blob:')) else r.abort())
            image=Path(__file__).resolve().parents[2]/'examples'/'plot.png'
            tab={'id':'report','name':'decay-analysis.tex','text':SOURCE,'assets':{'trace.png':{'mime':'image/png','data':base64.b64encode(image.read_bytes()).decode()}},'dirty':False}
            initial={'workspace':{'version':1,'active':'report','recent':['report'],'tabs':[tab]}}
            ctx.add_init_script('if(!sessionStorage.getItem("paper-test-seeded")){localStorage.setItem("instant-tex:disposable-host:1:session",JSON.stringify('+json.dumps(initial)+'));sessionStorage.setItem("paper-test-seeded","yes");}')
            ctx.add_init_script('if(!localStorage.getItem("instant-tex:disposable-host:1:appearance"))localStorage.setItem("instant-tex:disposable-host:1:appearance",JSON.stringify({instantAppearance:"ink",softenPdf:false}));')
            g=ctx.new_page();g.goto(host.origin()+'/?regression');g.locator('#rendered img.tex-image').wait_for();g.evaluate('document.fonts.ready')
            def appearance():
                g.keyboard.press('F10');g.get_by_role('menuitem',name='Appearance…',exact=True).click();expect(g.locator('#appearance-options')).to_be_visible()
            def select(kind,value):
                appearance();g.locator('#'+kind).select_option(value,force=True);g.locator('#appearance-close').click()
            def appearance_state():
                return g.evaluate("""async () => {
                  const n=x=>document.querySelector(x),s=x=>getComputedStyle(n(x)),rect=x=>{const el=n(x);if(!el)throw new Error("Missing "+x+"; blocks="+[...document.querySelectorAll("#rendered>.render-block")].map(b=>b.firstElementChild?.tagName+":"+b.firstElementChild?.className).join(","));const r=el.getBoundingClientRect();return [Math.round(r.x),Math.round(r.width),Math.round(r.height)];};
                  const image=n('img.tex-image');
                  await image.decode();
                  const canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
                  const pixels=canvas.getContext('2d');pixels.drawImage(image,0,0);
                  const imageHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',pixels.getImageData(0,0,canvas.width,canvas.height).data))).map(n=>n.toString(16).padStart(2,'0')).join('');
                  return {mode:document.documentElement.dataset.theme,ide:document.documentElement.dataset.appearance,
                    overrides:[document.documentElement.hasAttribute('data-instant-appearance'),document.documentElement.hasAttribute('data-pdf-paper')],
                    ink:s('#paper').color,caption:s('figcaption').color,documentBg:s('#preview-scroll').backgroundColor,localPaper:s('#preview-scroll').getPropertyValue('--instant-paper').trim(),
                    sourceStyle:[s('.cm-content').fontFamily,s('.cm-content').fontSize,s('.cm-content').lineHeight],source:window.instantDebug.editor.state.doc.toString(),
                    sourceBg:s('.source-panel').backgroundColor,sourceInk:s('.cm-content').color,
                    figure:[imageHash,image.naturalWidth,s('img.tex-image').filter],
                    shapes:[rect('#rendered h1'),rect('#rendered h2'),rect('.render-block>.katex-display,.tex-equation'),rect('.tex-tabular'),rect('.tex-figure')],
                    hierarchy:['#rendered h1','#rendered h2','#rendered p','figcaption'].map(x=>parseFloat(s(x).fontSize)),
                    card:[s('#paper').borderTopWidth,s('#paper').boxShadow,s('#paper').backgroundColor],gaps:[...document.querySelectorAll('#rendered .tex-page-break')].filter(e=>e.getClientRects().length).length,
                    columns:[...document.querySelectorAll('.tex-tabular tr:nth-child(2) td')].map(e=>getComputedStyle(e).textAlign),
                    tabularNumbers:s('.tex-tabular').fontVariantNumeric,noGlobalOverflow:document.documentElement.scrollWidth===innerWidth};
                }""")
            def settle():g.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
            def check(doc,reference):
                assert doc['source']==SOURCE and doc['noGlobalOverflow'] and doc['gaps']==0,doc
                assert doc['card']==['0px','none','rgba(0, 0, 0, 0)'],doc['card']
                assert doc['hierarchy'][0]>doc['hierarchy'][1]>doc['hierarchy'][2]>doc['hierarchy'][3],doc['hierarchy']
                assert doc['columns']==['left','right','right'] and doc['tabularNumbers']=='tabular-nums',doc
                assert doc['sourceBg']==doc['documentBg'] and doc['sourceInk']==doc['ink']!=doc['caption'],doc
                assert doc['overrides']==[False,False],doc
                for field in ['sourceStyle','source','figure','shapes']:
                    assert doc[field]==reference[field],(field,doc[field],reference[field])
                assert doc['figure'][1]>0 and doc['figure'][2]=='none'
            baseline=appearance_state();check(baseline,baseline)
            appearance();expect(g.locator('#instant-appearance, #appearance-pdf-glare')).to_have_count(0)
            g.locator('#appearance-close').click()
            for mode in ['dark','light','dark']:
                previous=appearance_state()
                before_scroll=g.locator('#preview-scroll').evaluate('e=>{e.scrollTop=165;return e.scrollTop}');assert before_scroll>50
                select('theme-preset',mode);settle();doc=appearance_state();check(doc,baseline)
                assert g.locator('#preview-scroll').evaluate('e=>e.scrollTop')==before_scroll
                assert doc['mode']==mode and doc['ide']==mode and doc['ink']!=previous['ink']
                assert doc['documentBg']!=previous['documentBg'] and doc['localPaper']!=previous['localPaper']
                if opt.out:g.screenshot(path=str(opt.out/f'{mode}-shared-workspace.png'),animations='disabled')
                g.reload();g.locator('#rendered img.tex-image').wait_for();expect(g.locator('html')).to_have_attribute('data-theme',mode)
                assert g.locator('html').get_attribute('data-appearance')==mode
                g.locator('#preview-scroll').evaluate('e=>e.scrollTop=0')
                results.append({'theme':mode,'workspace':doc['localPaper'],'ink':doc['ink'],'caption':doc['caption'],'typeScale':doc['hierarchy'],'sameSourceAndFigure':True,'sameGeometry':True,'reload':True})
            # A saved custom theme may still have the older two-color schema.
            g.evaluate("""localStorage.setItem('instant-tex:disposable-host:1:appearance',JSON.stringify({theme:'custom',
              instantAppearance:'paper',softenPdf:false,customPalette:{code:'#252423',page:'#fffbeb',surface:'#262626'}}))""")
            g.reload();g.locator('#rendered img.tex-image').wait_for();expect(g.locator('html')).to_have_attribute('data-theme','dark')
            doc=appearance_state();check(doc,baseline)
            assert doc['localPaper']=='#252423',doc
            appearance();expect(g.locator('[data-palette=code]')).to_have_value('#252423');expect(g.locator('[data-palette=page]')).to_have_count(0)
            ctx.close();browser.close()
    finally:host.shutdown();host.server_close();service.join()
    print(json.dumps(results,indent=2))
if __name__=='__main__':main()
