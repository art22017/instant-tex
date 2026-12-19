"""The Print-width guide marks authored commands only, without modifying either print route."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
from threading import Thread
from playwright.sync_api import expect, sync_playwright
from serve import Host

SOURCE=r'''\documentclass{article}
\begin{document}
\section{Measurement}
Before an authored break. Read the proof as one continuous document.

\newpage
\section{Residual check}
Same source, no invented pages. \verb|\newpage| is only a literal.

% \newpage
\begin{verbatim}
\newpage
\end{verbatim}
\end{document}'''
SHIM=r'''(()=>{const raw=window.__TAURI__.core.invoke;
window.__TAURI__.core.invoke=async(method,req)=>{
 if(method==='dispatch'&&(req.command.startsWith('tex-')||req.command==='export-draft')){
   const r=await window.captureOutput(req);if(r?.__error)throw r.__error;return r;
 }return raw(method,req);
};})();'''

def sha(data):return hashlib.sha256(data).hexdigest()

def run(pw,args,host,process,source):
    browser=pw.chromium.launch(executable_path=args.chromium,headless=True,ignore_default_args=['--hide-scrollbars'])
    ctx=browser.new_context(viewport={'width':900,'height':750},color_scheme='light',reduced_motion='reduce')
    seed={'workspace':{'version':1,'active':'A','recent':['A'],'tabs':[
        {'id':'A','name':'decay-analysis.tex','text':source,'dirty':False,'assets':{}}
    ]}}
    ctx.add_init_script('localStorage.setItem("instant-tex:split-width:v1","46");localStorage.setItem("instant-tex:disposable-host:1:session",JSON.stringify('+json.dumps(seed)+'));')
    page=ctx.new_page();page.set_default_timeout(12000)
    native=[];instant=[];pdf_digests=[];native_paint=[];errors=[]
    def dispatch(req):
        command,value=req['command'],req.get('value') or {}
        if command=='export-draft':instant.append(value);return 'Print-bridge.pdf'
        if command=='tex-build':native.append((value['text'],value['assets'],value['allowDownloads']))
        if process:
            process.stdin.write(json.dumps(req)+'\n');process.stdin.flush()
            response=json.loads(process.stdout.readline())
            if command=='tex-preview' and 'data' in response:pdf_digests.append((value['id'],sha(base64.b64decode(response['data']))))
            return response
        if command=='tex-info':return {'available':True,'source':'path'}
        if command=='tex-build':return {'id':value['id'],'acceptToken':value['id'],'bytes':1024,'sourceSync':False,'elapsedMs':1,'log':''}
        if command=='tex-accept':return {'evictedIds':[]}
        return None
    page.expose_function('captureOutput',dispatch);page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(host.origin()+'/?regression');page.locator('#rendered h1').first.wait_for();page.evaluate('document.fonts.ready')
    guide=page.locator('#rendered > [data-instant-break-after]');live=page.locator('#output-live-tab')
    def compile_pdf():
        count=len(native);page.locator('.cm-content').focus();page.keyboard.press('F5')
        page.wait_for_function('()=>document.querySelector("#compile-open").dataset.pdfState==="ready"')
        assert len(native)==count+1
    def render_native():
        if not process:return
        page.locator('#output-compiled-tab').click();sheet=page.locator('#workspace-pdf canvas').first;sheet.wait_for()
        count=int(page.locator('.pdf-number').text_content().split('/')[-1]);page.locator('.compiled-pdf').focus()
        for at in range(int(sheet.get_attribute('data-page')),1,-1):
            page.keyboard.press('PageUp');expect(sheet).to_have_attribute('data-page',str(at-1))
        pages=[]
        for n in range(1,count+1):
            if n>1:page.keyboard.press('PageDown');expect(sheet).to_have_attribute('data-page',str(n))
            pages.append(sha(sheet.evaluate('e=>e.toDataURL()').encode()))
        native_paint.append(pages);live.click()
    def print_instant():
        page.locator('#it-file-toggle').click();page.locator('[data-menu-open=preview-export]').click();page.locator('#pdf').click()
        page.wait_for_function('()=>document.getElementById("toast").textContent.includes("Print-bridge.pdf")')
    def measure(mode):
        page.keyboard.press('F10');page.get_by_role('menuitem',name='Appearance…',exact=True).click()
        width=page.get_by_role('combobox',name='Instant width',exact=True)
        width.focus();page.keyboard.press('Enter');page.keyboard.press('End' if mode=='print' else 'Home');page.keyboard.press('Enter')
        expect(page.locator('html')).to_have_attribute('data-instant-measure',mode)
        page.locator('#appearance-close').click()
    try:
        expect(guide).to_have_count(0)
        assert page.locator('#rendered .tex-page-break').count()==0
        compile_pdf();render_native();print_instant();measure('print')
        expect(guide).to_have_count(1)
        assert guide.evaluate("e=>getComputedStyle(e,'::after').content")=='"\\\\newpage in source"'
        assert guide.evaluate("e=>getComputedStyle(e,'::after').display")=='block'
        assert page.locator('#rendered .tex-page-break').count()==0
        page.emulate_media(media='print');assert guide.evaluate("e=>getComputedStyle(e,'::after').content")=='none';page.emulate_media(media='screen')
        if args.out:
            page.locator('#preview-scroll').evaluate('e=>{const b=e.querySelector("[data-instant-break-after]").getBoundingClientRect();e.scrollTop+=b.bottom-e.getBoundingClientRect().top-135;}')
            at=source.index('\n\\newpage')+1
            page.evaluate("at=>{const v=instantDebug.editor;v.dispatch({effects:v.constructor.scrollIntoView(at,{y:'center'})});}",at)
            expect(page.locator('#toast')).to_be_hidden(timeout=6500)
            page.screenshot(path=str(args.out),animations='disabled')
        render_native()  # The same accepted artifact must still be byte-for-byte unchanged.
        compile_pdf();render_native();print_instant();measure('reading');expect(guide).to_have_count(0)
        assert len(instant)==2 and instant[0]==instant[1], 'guide changed the print transfer'
        assert 'tex-page-break' in instant[0]['html'] and 'data-instant-break-after' not in instant[0]['html']
        assert native==[(source,{},False)]*2,(len(native),native[-1][1:])
        if process:
            assert len(pdf_digests)==3 and pdf_digests[0]==pdf_digests[1],pdf_digests
            assert len(native_paint)==3 and native_paint[0]==native_paint[1]==native_paint[2],native_paint
        assert not errors,errors
        print(json.dumps({'defaultGuideCount':0,'optInCount':1,'sameNativeBuildSource':True,
          'printSnapshotSHA256':sha(instant[0]['html'].encode()),'sameAcceptedNativeBytes':pdf_digests[0][1] if pdf_digests else None,
          'sameNativePagePaintAfterRebuild':native_paint[0] if native_paint else None},indent=2))
    finally:ctx.close();browser.close()

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--dist',required=True,type=Path);parser.add_argument('--chromium',required=True)
    parser.add_argument('--fixture',type=Path);parser.add_argument('--out',type=Path);parser.add_argument('--compiler',type=Path)
    args=parser.parse_args();source=args.fixture.read_text() if args.fixture else SOURCE
    host=Host(args.dist);host.bridge+=SHIM;worker=Thread(target=host.serve_forever,daemon=True);worker.start()
    try:
        with tempfile.TemporaryDirectory() as work, sync_playwright() as pw:
            process=subprocess.Popen([str(args.compiler),work],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,
                env={**os.environ,'SOURCE_DATE_EPOCH':'1797550000'}) if args.compiler else None
            try:run(pw,args,host,process,source)
            finally:
                if process:process.stdin.close();process.wait(timeout=5)
    finally:host.shutdown();host.server_close();worker.join()

if __name__=='__main__':main()
