"""Production-built Chromium, real Rust/Tectonic through a synthetic IPC adapter.
Run npm run build and warm a TeX cache on the included physics example first.
Set RUSTC, CHROMIUM and INSTANT_TEX_TEST_ENGINE when binaries are not on PATH.
Optional INSTANT_TEX_TEST_PROFILE points to a private folder with home/cache/config.
Set INSTANT_TEX_BROWSER_EVIDENCE to retain screenshots. This is not a native GUI test.
"""
import asyncio, base64, functools, http.server, json, os, pathlib, shutil, tempfile, threading, time, uuid
from playwright.async_api import async_playwright

BASE=pathlib.Path(__file__).resolve().parents[1]
DIST=pathlib.Path(os.getenv('INSTANT_TEX_FRONTEND_DIST',BASE/'dist')).resolve()

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*_): pass

async def main():
    assert (DIST/'index.html').exists(), 'Build the frontend first'
    evidence=os.environ.get('INSTANT_TEX_BROWSER_EVIDENCE')
    if evidence: pathlib.Path(evidence).mkdir(parents=True,exist_ok=True)
    async with async_playwright() as pw:
        with tempfile.TemporaryDirectory(prefix='instant-tex-compile-qa-') as tmp:
            root=pathlib.Path(tmp);exe=root/('runner.exe' if os.name=='nt' else 'runner')
            proc=await asyncio.create_subprocess_exec(os.environ.get('RUSTC','rustc'),'--edition=2021',str(BASE/'tests/native-compile.rs'),'-o',str(exe),stderr=asyncio.subprocess.PIPE);_,error=await proc.communicate();assert proc.returncode==0,error.decode()
            env=dict(os.environ)
            if engine:=os.getenv('INSTANT_TEX_TEST_ENGINE'):
                (root/'resources/tools').mkdir(parents=True);(root/'resources/tools'/('tectonic.exe' if os.name=='nt' else 'tectonic')).symlink_to(pathlib.Path(engine).resolve());env['INSTANT_TEX_TEST_RESOURCES']=str(root/'resources')
            if profile:=os.getenv('INSTANT_TEX_TEST_PROFILE'):
                parent=pathlib.Path(profile).resolve();env.update(HOME=str(parent/'home'),XDG_CACHE_HOME=str(parent/'cache'),XDG_CONFIG_HOME=str(parent/'config'))
            process_prefix=['unshare','--user','--map-current-user','--net'] if os.getenv('INSTANT_TEX_TEST_ISOLATE') else []
            for key in list(env):
                if key.lower().endswith('_proxy'):del env[key]
            server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(DIST)));threading.Thread(target=server.serve_forever,daemon=True).start()
            origin=f'http://127.0.0.1:{server.server_port}'
            try:
                browser=await pw.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),headless=True)
                width,height=map(int,os.environ.get('INSTANT_TEX_TEST_VIEWPORT','1280x820').split('x'))
                context=await browser.new_context(viewport={'width':width,'height':height},locale='ru-RU',service_workers='block')
                page=await context.new_page();workers=[];closed=[];errors=[];requests=[];blocked=[];console=[];calls=[];artifacts={};provisional={};available=True;pause=None;accept_pause=None;allow_case=False
                consented_build=asyncio.Event(); native_failures=[]
                page.on('pageerror',lambda e:errors.append(str(e)));page.on('request',lambda r:requests.append(r.url));page.on('console',lambda m:console.append((m.type,m.text)))
                def observe_worker(worker):
                    workers.append(worker.url);worker.on('close',lambda _:closed.append(worker.url))
                page.on('worker',observe_worker)
                async def intercept(route):
                    url=route.request.url
                    if url.startswith(origin+'/') or url.startswith(('blob:','data:')):await route.continue_()
                    else:blocked.append(url);await route.abort()
                await context.route('**/*',intercept)
                async def bridge(_cmd,payload):
                    command=payload['command'];v=payload.get('value');calls.append((command,v))
                    if command=='tex-info':return {'available':available,'source':'bundled' if available else None}
                    if command=='tex-build':
                        # Test only safe, supplied source. The browser cannot submit a shell command.
                        assert v['allowDownloads'] is allow_case and not v['assets']
                        if v['allowDownloads']:consented_build.set()
                        if pause:await pause.wait()
                        job=root/v['id'];job.mkdir();(job/'main.tex').write_text(v['text'],encoding='utf-8');start=time.monotonic()
                        # Even the one consent IPC case runs this real fixture offline.
                        process=await asyncio.create_subprocess_exec(*process_prefix,str(exe),str(job),env=env,stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.PIPE);out,err=await process.communicate()
                        if process.returncode:
                            native_failures.append(err.decode())
                            return {'__error':native_failures[-1]}
                        data=(job/'main.pdf').read_bytes();assert data.startswith(b'%PDF-')
                        token=str(uuid.uuid4());provisional[(v['id'],token)]=(data,v.get('replacesId'))
                        assert len(provisional)==1
                        return {'id':v['id'],'acceptToken':token,'bytes':len(data),'elapsedMs':round(1000*(time.monotonic()-start)),'log':out.decode()}
                    if command=='tex-accept':
                        if accept_pause:await accept_pause.wait()
                        data,replaces=provisional.pop((v['id'],v['acceptToken']))
                        evicted=[replaces] if replaces and artifacts.pop(replaces,None) is not None else []
                        artifacts[v['id']]=data
                        return {'evictedIds':evicted}
                    if command=='tex-discard':
                        assert provisional.pop((v['id'],v['acceptToken']),None) is not None
                        return None
                    if command=='tex-preview':
                        assert set(v)=={'id','name'} and v['id'] in artifacts
                        stem=pathlib.Path(v['name']).stem
                        safe=''.join(c for c in stem if c.isalnum() or c in ' -_')[:80].strip() or 'Document'
                        return {'data':base64.b64encode(artifacts[v['id']]).decode(),'fileName':safe+'.pdf'}
                    if command=='tex-save':
                        assert set(v)=={'id','name'} and v['id'] in artifacts
                        (root/'chosen.pdf').write_bytes(artifacts[v['id']]);return 'chosen.pdf'
                    if command=='export-capabilities':return {'instantPreview':True} # Windows preview-export fixture
                    if command=='export-draft':return 'preview.pdf'
                    if command=='ai-config':return {'hasKey':False,'workEnabled':False,'model':''}
                    if command=='autocomplete-status':return {'phase':'off','device':'cpu','ready':False}
                    if command in ('dictionary-load','chats-load'):return []
                    return None
                await page.expose_function('__compileFixture',bridge)
                await page.add_init_script("window.__TAURI__={core:{invoke:async(...a)=>{const result=await window.__compileFixture(...a);if(result?.__error)throw result.__error;return result;}},event:{listen:async()=>()=>{},emit:async()=>{}}}")
                async def eventually(predicate,timeout=25000):
                    until=time.monotonic()+timeout/1000
                    while time.monotonic()<until:
                        if await page.evaluate(predicate):return
                        await asyncio.sleep(.06)
                    raise AssertionError(f'{predicate}: {errors}, {console[-3:]}, {await page.locator(".compile-state").all_text_contents()}')
                def n(command):return sum(k==command for k,_ in calls)
                async def show_export():
                    await page.locator('#export-toggle').click();await page.locator('#compile-open').click();assert await page.locator('#compile-dialog').is_visible()
                async def show_downloads():
                    await page.locator('#export-toggle').click();await page.locator('#compile-download').click()
                    await page.get_by_role('dialog',name='Download TeX packages?').wait_for()
                async def close_export():
                    await page.locator('.compile-close').click();assert not await page.locator('#compile-dialog').is_visible()
                async def save_compiled():
                    await page.locator('#export-toggle').click()
                    await page.locator('#export-options').get_by_role('menuitem',name='Save compiled PDF…').click()
                async def view_open():
                    return await page.locator('#it-output-actions').evaluate('e=>!e.hidden&&!e.inert')
                async def output_controls():
                    if not await view_open():await page.locator('#it-output-actions-toggle').click()
                    await page.locator('#it-output-actions:not([hidden]):not([inert])').wait_for()
                async def next_pdf_page():
                    if not await view_open():await output_controls()
                    await page.locator('.pdf-next').click()
                    if await view_open():await page.keyboard.press('Escape')
                async def read_pdf_text():
                    assert not await page.locator('.pdf-text').is_visible()
                    await output_controls();await page.get_by_role('button',name='Show page text').click()
                    await page.locator('.pdf-text').wait_for()
                    assert not await view_open()
                async def replace(source):
                    await page.evaluate('(text)=>{const e=window.instantDebug.editor;e.dispatch({changes:{from:0,to:e.state.doc.length,insert:text},selection:{anchor:0}});e.focus();}',source)
                async def add_source(text):
                    await page.evaluate('(text)=>{const e=window.instantDebug.editor;const at=e.state.doc.toString().indexOf("\\\\end{document}");e.dispatch({changes:{from:at,insert:text}})}',text)
                await page.goto(origin+'/');await eventually('window.instantDebug?.editor != null')
                assert n('tex-build')==0 and n('tex-info')==0
                assert not await page.locator('#workspace #compile-dialog,#workspace .compiled-pdf,#workspace .compile-modes').count()
                assert await page.locator('#preview-scroll').is_visible()
                await page.locator('#tab-new').click();await page.keyboard.press('F5');assert await page.locator('#template-dialog').is_visible();assert n('tex-build')==0
                for starter_id in ('lab','geometry','fragment'):
                    assert await page.locator(f'[data-template="{starter_id}"]').count()==1
                await page.locator('[data-template="lab"]').click();await eventually("document.querySelector('#rendered').textContent.includes('Измерение периода')")
                assert await page.locator('#preview-scroll').is_visible()
                if evidence:await page.screenshot(path=str(pathlib.Path(evidence)/'physics-instant-pageless.png'))
                starter=await page.evaluate('window.instantDebug.editor.state.doc.toString()');preamble=starter.split('\\begin{document}',1)[0]
                study=preamble+'\\begin{document}\n'+(BASE/'tests/fixtures/period-two-pages.body.tex').read_text(encoding='utf-8')+'\n\\end{document}\n'
                # Preview-only remains the live mathematical preview, not PDF.
                await page.keyboard.press('Control+Shift+f');assert await page.locator('#focus').get_attribute('aria-pressed')=='true'
                assert await page.locator('#preview-scroll').is_visible() and not await page.locator('#compile-dialog').is_visible()
                await page.keyboard.press('Escape');assert await page.locator('#focus').get_attribute('aria-pressed')=='false'
                await replace(study)
                await page.evaluate("""()=>{const e=window.instantDebug.editor,p=document.querySelector('#preview-scroll');e.dispatch({selection:{anchor:e.state.doc.line(20).from}});e.scrollDOM.scrollTop=150;p.scrollTop=130;window.proofPrimary={editor:document.querySelector('#editor .cm-content'),preview:p};}""")
                await page.wait_for_timeout(120)
                primary_position="(()=>{const e=window.instantDebug.editor;return [e.state.selection.main.head,Math.round(e.scrollDOM.scrollTop),Math.round(document.querySelector('#preview-scroll').scrollTop)]})()"
                position=await page.evaluate(primary_position);assert position[1]>0 and position[2]>0,position
                assert not any('pdf.worker' in u or 'compile-preview' in u for u in requests)
                # F5 is non-modal. Use a held IPC response to deterministically edit while building.
                pause=asyncio.Event();await page.keyboard.press('F5');await eventually("document.querySelector('#compile-open').dataset.pdfState==='running'")
                await page.keyboard.press('F5');assert n('tex-build')==1
                assert not await page.locator('#compile-dialog').is_visible()
                assert await page.locator('.cm-content').evaluate('el=>el===document.activeElement')
                assert await page.evaluate(primary_position)==position
                await add_source('\n\\subsection*{Несохранённое изменение}\nТекст остаётся живым.\n')
                await eventually("document.querySelector('#rendered').textContent.includes('Несохранённое изменение')")
                pause.set();await eventually("document.querySelector('#compile-open').dataset.pdfState==='' ");pause=None
                assert n('tex-discard')==1 and n('tex-accept')==0 and not artifacts and not provisional,(n('tex-discard'),n('tex-accept'),len(artifacts),len(provisional),native_failures[-1:])
                await show_export();assert not await page.locator('.compile-save').is_visible()
                assert 'changed' in await page.locator('.compile-state').inner_text()
                assert await page.locator('.compile-name').inner_text()=='Physics lab'
                details_view=page.locator('.compile-details-view')
                assert await details_view.locator('#compile-offline-help').inner_text()=='Compile PDF and F5 always run offline.'
                assert not await page.locator('#compile-dialog input[type=checkbox]').count()
                assert not await page.locator('.compile-run:visible,.compile-consented-run:visible').count()
                if evidence:await page.screenshot(path=str(pathlib.Path(evidence)/'pdf-document-and-build-first.png'))
                await close_export();await show_downloads()
                assert await page.locator('#compile-title').evaluate('e=>e===document.activeElement')
                await page.keyboard.press('Enter');assert n('tex-build')==1
                await page.get_by_role('button',name='Cancel',exact=True).click()
                await eventually("!document.getElementById('compile-dialog').open")
                assert await page.locator('#export-toggle').evaluate('e=>e===document.activeElement')
                # A new immutable snapshot gets the actual result. None of this replaces the live DOM.
                await replace(study);await page.keyboard.press('F5');await eventually("document.querySelector('#compile-open').dataset.pdfState==='ready'",timeout=120000)
                assert n('tex-build')==2 and n('tex-accept')==1 and not await page.locator('#compile-dialog').is_visible()
                compile_button=page.get_by_role('button',name='Compile PDF',exact=True)
                await compile_button.locator('.it-compile-glyph[data-build-glyph=check]').wait_for()
                assert await compile_button.get_attribute('aria-description')=='PDF is ready for the current source. Select PDF to read it.'
                await page.locator('#export-toggle').click()
                actual=page.get_by_role('menuitem',name='PDF build details',exact=True);quick=page.get_by_role('menuitem',name='Print preview to PDF',exact=True)
                assert await actual.is_visible() and not await quick.is_visible()
                assert 'PDF ready' in await page.locator('#export-tex-description').inner_text()
                await page.keyboard.press('Escape');await page.locator('#it-file-toggle').click();await page.locator('[data-menu-open=preview-export]').click()
                assert await quick.is_visible()
                assert await quick.get_attribute('aria-describedby')=='export-preview-description'
                assert await page.locator('#export-preview-description').inner_text()=='Screen layout, no LaTeX build.'
                assert await page.locator('#export-preview-description').is_visible()
                if evidence:await page.screenshot(path=str(pathlib.Path(evidence)/'distinct-pdf-export-menu.png'))
                await page.locator('#it-file-toggle').click();await page.locator('#export-toggle').click();await actual.click();await eventually("document.activeElement?.id==='compile-title'")
                assert not await page.locator('.compile-run:visible,.compile-consented-run:visible').count()
                order=await page.locator('.compile-actions button:not([hidden])').evaluate_all("items=>items.map(n=>n.className)")
                assert order==['compile-save','compile-view'],order
                if evidence:await page.screenshot(path=str(pathlib.Path(evidence)/'pdf-ready-save-first.png'))
                await page.locator('.compile-view').click();await eventually("document.querySelector('#workspace-pdf-reader canvas')?.width>0")
                assert await page.locator('.pdf-number').inner_text()=='1 / 2'
                assert await page.locator('.compiled-pdf').get_attribute('title')=='Physics lab.pdf · Source: Physics lab'
                assert not await page.locator('#compile-dialog').is_visible()
                assert await page.locator('#workspace canvas').count()==1
                assert not await page.locator('#compiled-preview,.pdf-view-bar').count()
                await read_pdf_text();await eventually("document.querySelector('.pdf-text p').textContent.includes('Измерение периода маятника')")
                await next_pdf_page();await read_pdf_text();await eventually("document.querySelector('.pdf-text p').textContent.includes('Обработка измерений')")
                assert await page.locator('.pdf-number').inner_text()=='2 / 2';assert await page.locator('.pdf-next svg[aria-hidden="true"]').count()==1
                assert await page.locator('#workspace-pdf-reader canvas').evaluate("c=>{const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let ink=0;for(let i=0;i<d.length;i+=4)if(d[i]<170&&d[i+1]<170&&d[i+2]<170)ink++;return ink>30}")
                if evidence:
                    close_text=page.get_by_role('button',name='Hide PDF page text');await close_text.click();await page.evaluate("document.querySelector('#workspace-pdf-reader').scrollTop=0");await page.screenshot(path=str(pathlib.Path(evidence)/'physics-pdf-workbench.png'))
                    (pathlib.Path(evidence)/'study-period-two-pages.pdf').write_bytes(list(artifacts.values())[-1]);(pathlib.Path(evidence)/'study-period-two-pages.tex').write_text(study,encoding='utf-8')
                await save_compiled();await eventually("document.querySelector('.compile-state').textContent.includes('PDF saved')")
                assert (root/'chosen.pdf').read_bytes()==list(artifacts.values())[-1]
                if await view_open():await page.keyboard.press('Escape')
                await page.locator('.compiled-pdf').press('Escape');await page.locator('.compiled-pdf').wait_for(state='detached')
                assert not await page.locator('#compile-dialog').is_visible()
                assert await page.evaluate("window.proofPrimary.editor===document.querySelector('#editor .cm-content')&&window.proofPrimary.preview===document.querySelector('#preview-scroll')")
                assert await page.locator('#preview-scroll').is_visible()
                # Verify old preview export and F5 use separate request routes.
                await page.locator('#it-file-toggle').click();await page.locator('[data-menu-open=preview-export]').click();await page.locator('#pdf').click();await eventually("document.querySelector('#toast').textContent.includes('preview.pdf')");assert n('tex-build')==2
                exports=[v for command,v in calls if command=='export-draft'];assert [v['format'] for v in exports]==['pdf'];assert 'tex-page-break' in exports[0]['html'];assert await page.locator('#workspace .tex-page-break').count()==0
                # Open a different template: no inherited PDF state and no automatic build.
                first_id=[v['id'] for command,v in calls if command=='tex-build'][-1]
                await page.locator('#tab-new').click();await page.locator('[data-template="geometry"]').click()
                await eventually("document.querySelector('#rendered').textContent.includes('Локальная геометрия')")
                assert not await page.locator('#compile-dialog').is_visible() and n('tex-build')==2
                await compile_button.locator('.it-compile-glyph[data-build-glyph=typeset]').wait_for()
                assert 'ready for the current source' not in await compile_button.get_attribute('aria-description')
                study_b=study.replace('02 / Обработка измерений','02 / Другая вкладка')
                await replace(study_b);pause=asyncio.Event();await page.keyboard.press('F5')
                await eventually("document.querySelector('#compile-open').dataset.pdfState==='running'")
                await page.keyboard.press('Control+Tab')
                await eventually("window.instantDebug.editor.state.doc.toString().includes('Обработка измерений')")
                await show_export();assert await page.locator('.compile-save').is_visible() and await page.locator('.compile-background').is_visible()
                assert await page.locator('.compile-run').is_disabled();await page.locator('.compile-save').click();assert (root/'chosen.pdf').read_bytes()==artifacts[first_id];await close_export()
                pause.set();pause=None
                # B's late completion cannot replace A's accessible result.
                await eventually("document.querySelector('.compile-background').hidden")
                await show_export();await page.locator('.compile-save').click();assert (root/'chosen.pdf').read_bytes()==artifacts[first_id];await close_export()
                await page.keyboard.press('Control+Tab');await eventually("window.instantDebug.editor.state.doc.toString().includes('Другая вкладка')")
                await eventually("document.querySelector('#compile-open').dataset.pdfState==='ready'")
                second_id=[v['id'] for command,v in calls if command=='tex-build'][-1];assert second_id!=first_id and n('tex-build')==3
                assert artifacts[second_id]!=artifacts[first_id]
                await show_export();await page.locator('.compile-view').click();await eventually("document.querySelector('#workspace-pdf-reader canvas')?.width>0")
                await next_pdf_page();await read_pdf_text();await eventually("document.querySelector('.pdf-text p').textContent.includes('Другая вкладка')")
                await save_compiled();assert (root/'chosen.pdf').read_bytes()==artifacts[second_id]
                await page.locator('#output-live-tab').click()
                await add_source('\nИзменили только вторую вкладку.\n');await show_export();assert not await page.locator('.compile-save').is_visible();await close_export()
                await page.keyboard.press('Control+Tab');await eventually("window.instantDebug.editor.state.doc.toString().includes('Обработка измерений')")
                await show_export();assert await page.locator('.compile-save').is_visible();await close_export()
                await page.keyboard.press('Control+Tab');await eventually("window.instantDebug.editor.state.doc.toString().includes('Другая вкладка')")
                # Only a real LaTeX error, not a preflight guess, yields the raw-fragment advice.
                raw='Кириллица без обёртки документа.'
                await replace(raw);await page.keyboard.press('F5');await eventually("document.querySelector('#workspace-build-notice').textContent.includes('Build failed. See Problems for details.')",timeout=120000)
                assert [v['text'] for command,v in calls if command=='tex-build'][-1]==raw
                assert await page.evaluate('window.instantDebug.editor.state.doc.toString()')==raw
                await show_export();assert await page.locator('.compile-details').get_attribute('open') is not None
                assert 'Export Instant preview → Print preview to PDF' in await page.locator('.compile-state').inner_text()
                assert 'LaTeX Error: Missing' in await page.locator('.compile-details pre').inner_text()
                assert not await page.locator('.compile-save').is_visible() and not await page.locator('.compile-view').is_visible()
                # Keyboard retry of a real failed build restores the compact dialog title focus.
                retry=page.get_by_role('button',name='Retry compilation')
                await page.wait_for_function("!document.querySelector('.compile-run').disabled")
                retry_before=n('tex-build');await retry.focus();await retry.press('Enter')
                await eventually("document.activeElement?.id==='compile-title'",timeout=120000)
                assert n('tex-build')==retry_before+1 and [v['allowDownloads'] for command,v in calls if command=='tex-build'][-1] is False
                await close_export()
                missing=study.replace('\\begin{document}',r'\usepackage{instanttex-qa-fixture-missing}'+'\n'+r'\begin{document}')
                await replace(missing);await page.keyboard.press('F5')
                await eventually("document.querySelector('#workspace-build-notice').textContent.includes('instanttex-qa-fixture-missing.sty')",timeout=120000)
                assert [v['allowDownloads'] for command,v in calls if command=='tex-build'][-1] is False
                before_retry=n('tex-build');await page.locator('#output-compiled-tab').click()
                await page.locator('#workspace-pdf[data-state="failed"]').wait_for()
                failing=page.locator('#workspace-pdf')
                await failing.get_by_role('button',name='Compile with downloads…',exact=True).click()
                assert await page.get_by_role('dialog',name='Download TeX packages?').is_visible() and n('tex-build')==before_retry
                assert 'instanttex-qa-fixture-missing.sty' in await failing.get_by_role('status').inner_text()
                assert not await page.locator('.compile-details-view').is_visible()
                await page.keyboard.press('Escape')
                await failing.get_by_role('button',name='PDF build details…',exact=True).click()
                assert await page.locator('.compile-details').evaluate('d=>d.open')
                await page.locator('#compile-dialog').evaluate('d=>d.scrollTop=d.scrollHeight')
                await close_export();await show_export()
                assert await page.locator('#compile-dialog').evaluate('d=>d.scrollTop')==0
                await close_export();await page.locator('#output-live-tab').click()
                available=False;await show_export();await eventually("document.querySelector('.compile-engine').textContent.includes('not found')")
                assert await page.locator('.compile-engine[role=status][data-unavailable]').is_visible()
                assert await page.get_by_role('status').filter(has_text='Tectonic not found').count()==1
                assert await page.locator('.compile-run').is_disabled() and not await page.locator('.compile-save').is_visible();await close_export()
                # Only the named confirmation starts a single network-enabled
                # IPC request, with no change of view. Actual fixture Tectonic stays offline.
                available=True;await replace(study);await show_downloads()
                before=n('tex-build');permitted=page.get_by_role('button',name='Download and compile',exact=True)
                await page.wait_for_function("()=>!document.querySelector('.compile-consented-run').disabled")
                assert await page.locator('#compile-title').evaluate('e=>e===document.activeElement') and n('tex-build')==before
                pause=asyncio.Event();accept_pause=asyncio.Event();allow_case=True
                await permitted.press('Enter')
                await asyncio.wait_for(consented_build.wait(),5)
                assert n('tex-build')==before+1 and not await page.locator('#compile-dialog').is_visible()
                assert await page.locator('#export-toggle').evaluate('e=>e===document.activeElement')
                await show_export();assert await page.get_by_role('button',name='Stop',exact=True).is_enabled()
                pause.set();pause=None
                await eventually("document.querySelector('.compile-stop').disabled");accept_pause.set();accept_pause=None
                await eventually("document.querySelector('#compile-open').dataset.pdfState==='ready'")
                assert await page.locator('.compile-save').is_visible()
                assert sum(v['allowDownloads'] for c,v in calls if c=='tex-build')==1
                assert await page.locator('#output-live-tab').get_attribute('aria-selected')=='true';await close_export()
                await page.wait_for_timeout(300);assert workers and len(workers)==len(closed),(workers,closed)
                assert not blocked and not errors,(blocked,errors)
                assert not [m for kind,m in console if 'Content Security Policy' in m or ('worker' in m.lower() and kind=='error')],console[-5:]
                print(json.dumps({'checked':['live template and preview-only','F5 never changes view/focus','F5 rejects repeat or other modal','changes during compile keep updating Instant and invalidate PDF','isolated two-page Rust/Tectonic PDF','options opens the single workbench reader; real text and pixels','one coherent export menu and settings-first PDF options with contextual View and Save','separate save and Instant export routes','opening a template never compiles or inherits pages','two distinct native PDFs survive switch/return; late completion cannot replace the active tab; edits invalidate only that tab','actual Missing begin advisory without rewriting the raw fragment','dedicated one-shot confirmation never builds on open or Cancel, only explicit Download and compile','real missing package explained without enabling permission','missing engine explained','all lazy workers released'],'workers':len(workers),'closedWorkers':len(closed),'offOriginRequests':blocked,'pageErrors':errors},ensure_ascii=False))
                await browser.close()
            finally:server.shutdown();server.server_close()

if __name__=='__main__':asyncio.run(main())
