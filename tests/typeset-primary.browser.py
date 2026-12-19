"""One-click PDF on production frontend + real Rust/Tectonic, local fixture IPC.

Use a compiler installed on PATH (or set INSTANT_TEX_TEST_ENGINE), a warmed TeX
cache, a browser in CHROMIUM and a Rust compiler in RUSTC. Build dist first.
No external service, downloads, real user file, or native GUI is used.
"""
import asyncio, base64, functools, http.server, json, os, shutil, tempfile, threading, time, uuid
from pathlib import Path
from playwright.async_api import async_playwright

ROOT=Path(__file__).resolve().parents[1]
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args):pass

async def test():
    source='\\documentclass{article}\n\\begin{document}\n\\section{Pulse response}\nA capacitor charges through a series resistor.\\[\\tau=RC.\\]\n\\end{document}'
    dist=Path(os.environ.get('INSTANT_TEX_FRONTEND_DIST',ROOT/'dist')).resolve()
    evidence=Path(os.environ['COMPILE_EVIDENCE']).resolve() if os.environ.get('COMPILE_EVIDENCE') else None
    if evidence:evidence.mkdir(parents=True,exist_ok=True)
    server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(dist)))
    threading.Thread(target=server.serve_forever,daemon=True).start();site=f'http://127.0.0.1:{server.server_port}'
    with tempfile.TemporaryDirectory(prefix='instant-primary-') as name:
        scratch=Path(name);runner=scratch/'runner';compiler=await asyncio.create_subprocess_exec(os.getenv('RUSTC','rustc'),'--edition=2021',str(ROOT/'tests/native-compile.rs'),'-o',str(runner));assert await compiler.wait()==0
        env=dict(os.environ)
        if engine:=env.get('INSTANT_TEX_TEST_ENGINE'):
            (scratch/'tools').mkdir();(scratch/'tools/tectonic').symlink_to(Path(engine).resolve());env['INSTANT_TEX_TEST_RESOURCES']=str(scratch)
        if profile:=env.get('INSTANT_TEX_TEST_PROFILE'):
            profile=Path(profile).resolve();env.update(HOME=str(profile/'home'),XDG_CACHE_HOME=str(profile/'cache'),XDG_CONFIG_HOME=str(profile/'config'))
        calls=[];receipts={};ready={};errors=[];blocked=[];logs=[];first=asyncio.Event();resume=asyncio.Event()
        async def dispatch(_method,d):
            c=d['command'];v=d.get('value') or {};calls.append((c,v));
            if c=='workspace-load':return {'version':1,'active':'one','recent':['one'],'tabs':[{'id':'one','name':'pulse-response.tex','text':source,'assets':{},'dirty':False}]}
            if c in ('chats-load','dictionary-load'):return []
            if c=='appearance-load':return {'theme':'midnight'}
            if c=='autocomplete-status':return {'phase':'off','device':'cpu','ready':False}
            if c=='tex-info':return {'available':True,'source':'path'}
            if c=='tex-build':
                assert v['allowDownloads'] is False and not v['assets'] and v['text']==source,v
                entity=str(uuid.UUID(v['id']));job=scratch/entity;job.mkdir();(job/'main.tex').write_text(v['text'],encoding='utf-8');start=time.monotonic()
                first.set();await resume.wait();proc=await asyncio.create_subprocess_exec(str(runner),str(job),env=env,stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.PIPE)
                data,error=await proc.communicate();assert proc.returncode==0,error.decode();logs.append(data.decode().strip())
                pdf=(job/'main.pdf').read_bytes();assert pdf.startswith(b'%PDF-');token=str(uuid.uuid4());receipts[(entity,token)]=pdf
                return {'id':entity,'acceptToken':token,'bytes':len(pdf),'elapsedMs':round((time.monotonic()-start)*1000),'log':logs[-1],'sourceSync':False}
            if c=='tex-accept':ready[v['id']]=receipts.pop((v['id'],v['acceptToken']));return {'evictedIds':[]}
            if c=='tex-discard':receipts.pop((v['id'],v.get('acceptToken')),None);return None
            if c=='tex-preview':return {'data':base64.b64encode(ready[v['id']]).decode(),'fileName':'pulse-response.pdf'}
            if c in ('codex-ask','codex-work','open-text','save-text','tex-save'):raise AssertionError(c)
            return None
        async def ipc(_method,d):
            try:return await dispatch(_method,d)
            except Exception as e:
                print('IPC error:', repr(e), flush=True);raise
        try:
          async with async_playwright() as pw:
            browser=await pw.chromium.launch(executable_path=os.getenv('CHROMIUM') or shutil.which('chromium'),headless=True)
            ctx=await browser.new_context(viewport={'width':1100,'height':750},locale='en-US',reduced_motion='reduce')
            async def routes(r):
                if r.request.url.startswith((site+'/','data:','blob:')):await r.continue_()
                else:blocked.append(r.request.url);await r.abort()
            await ctx.route('**/*',routes);p=await ctx.new_page();p.set_default_timeout(6000);p.on('pageerror',lambda e:errors.append(str(e)));await p.expose_function('__local',ipc)
            await p.add_init_script('window.__TAURI__={core:{invoke:async(...a)=>__local(...a)},event:{listen:async()=>()=>{}}}')
            await p.goto(site);button=p.locator('#it-typeset');await button.wait_for();await p.locator('#rendered .katex').first.wait_for()
            # F10→Alt+V moves within the one menu but keeps the originating editor as Escape's destination.
            editor=p.locator('.cm-content');view=p.locator('#it-view-toggle');vp=p.locator('#it-view-panel');layout=p.locator('#it-layout-choices')
            await editor.focus();await p.keyboard.press('F10');await p.keyboard.press('Alt+v');await vp.wait_for();await p.keyboard.press('Escape')
            assert await editor.evaluate('n=>n===document.activeElement'),'switching menus lost the editing focus'
            await editor.focus();await p.keyboard.press('F10');await p.locator('[data-shell-command="appearance-toggle"]').click()
            await p.locator('#settings-dialog').wait_for();await p.keyboard.press('Escape')
            assert await editor.evaluate('n=>n===document.activeElement'),'settings should restore the active editing caret'
            # A layout chosen from an editor-opened menu can hide that very editor.
            # In that case the stable layout opener, not document.body, gets focus.
            await editor.focus();await view.click();await layout.locator('[data-layout-mode="read"]').click()
            assert await view.evaluate('n=>n===document.activeElement'),'a hidden editor swallowed menu focus'
            await view.click();await layout.locator('[data-layout-mode="split"]').click()
            instant=p.get_by_role('tab',name='Instant',exact=True);pdf=p.get_by_role('tab',name='PDF',exact=True)
            assert await instant.get_attribute('aria-selected')=='true' and await pdf.get_attribute('aria-selected')=='false'
            assert await button.get_attribute('aria-label')=='Compile PDF' and not [c for c,v in calls if c=='tex-build']
            assert await button.locator('.lucide-build').is_visible()
            before=await button.bounding_box();assert before
            if evidence:await p.screenshot(path=str(evidence/'instant-before-compilation.png'),animations='disabled')
            await button.click();await asyncio.wait_for(first.wait(),8);await p.locator('#it-typeset[aria-busy=true][aria-disabled=true]').wait_for()
            during=await button.bounding_box();assert before==during and await button.get_attribute('aria-label')=='Compile PDF'
            assert await button.locator('.lucide-refresh').is_visible() and not (await button.inner_text()).strip()
            assert await instant.get_attribute('aria-selected')=='true' and not await p.locator('#workspace-pdf').is_visible()
            if evidence:await p.screenshot(path=str(evidence/'instant-during-compilation.png'),animations='disabled')
            assert not await p.locator('#compile-dialog').is_visible();assert len([c for c,_ in calls if c=='tex-build'])==1
            await p.locator('.cm-content').focus();await p.keyboard.press('F5');assert len([c for c,_ in calls if c=='tex-build'])==1
            resume.set()
            try:await p.locator('#compile-open[data-pdf-state="ready"]').wait_for(state='attached',timeout=35000)
            except Exception:
                print('Calls:',[c for c,v in calls],'status:',await p.locator('.compile-state').text_content(),'toast:',await p.locator('#toast').text_content(),'logs',logs,'page errors',errors,flush=True);raise
            assert await instant.get_attribute('aria-selected')=='true' and await button.get_attribute('aria-label')=='Compile PDF'
            if evidence:await p.screenshot(path=str(evidence/'instant-after-compilation.png'),animations='disabled')
            assert await button.locator('.lucide-build').is_visible()
            assert len(ready)==1;assert await p.evaluate('window.instantDebug.editor.state.doc.toString()')==source
            await p.locator('#export-toggle').click();await p.locator('#compile-open').click();await p.locator('#compile-dialog[open]').wait_for()
            opts=p.locator('.compile-details-view');assert await opts.locator('#compile-offline-help').inner_text()=='Compile PDF and F5 always run offline.'
            await p.keyboard.press('Escape');await p.locator('#export-toggle').click();await p.locator('#compile-download').click()
            await p.get_by_role('dialog',name='Download TeX packages?').wait_for()
            await p.keyboard.press('F5');await p.locator('#compile-open[data-pdf-state="running"]').wait_for(state='attached',timeout=5000)
            await p.locator('#compile-open[data-pdf-state="ready"]').wait_for(state='attached',timeout=45000);assert len(ready)==2
            assert not await p.locator('#compile-dialog').is_visible()
            # A menu owns F5 while it is open. It closes before exactly one
            # local job; no click-through to permissions, duplicate, or reload.
            await editor.focus();await p.keyboard.press('Alt+v');await vp.wait_for();await p.keyboard.press('F5')
            await vp.wait_for(state='hidden');await p.locator('#compile-open[data-pdf-state="running"]').wait_for(state='attached',timeout=2000)
            await p.locator('#compile-open[data-pdf-state="ready"]').wait_for(state='attached',timeout=45000)
            assert len(ready)==3 and await editor.evaluate('n=>n===document.activeElement')
            assert not await p.locator('#compile-dialog').is_visible()
            await button.focus();await p.keyboard.press('F5');await p.locator('#compile-open[data-pdf-state="running"]').wait_for(state='attached',timeout=2000)
            await p.locator('#compile-open[data-pdf-state="ready"]').wait_for(state='attached',timeout=45000)
            assert len(ready)==4 and await button.evaluate('n=>n===document.activeElement')
            assert all(not v['allowDownloads'] for c,v in calls if c=='tex-build')
            await browser.close()
          # Independently inspect the actual bytes produced by each native run.
          if shutil.which('pdftotext'):
            for handle in ready:
                pdf=scratch/handle/'main.pdf';check=await asyncio.create_subprocess_exec('pdftotext',str(pdf),'-',stdout=asyncio.subprocess.PIPE);data,_=await check.communicate()
                assert check.returncode==0 and b'Pulse response' in data and b'capacitor charges' in data,data
          assert not (errors or receipts or blocked),(errors,list(receipts),blocked)
          print(json.dumps({'entryPoints':['primary click','F5 from source','F5 from the workspace section of Main menu','F5 from toolbar'],'nativeBuilds':logs,'allowDownloads':[v['allowDownloads'] for c,v in calls if c=='tex-build'],'pendingReceipts':len(receipts),'pageErrors':errors,'offsite':blocked},indent=2))
        finally:server.shutdown();server.server_close()
if __name__=='__main__':asyncio.run(test())
