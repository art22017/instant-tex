"""Cross-tab build/diagnostics and delayed PDF-source sync with the real
offline compiler and the release SyncTeX parser (controlled IPC delays).

npm run build; set CHROMIUM, RUSTC, PDF_SYNC_PROBE and PATH to Tectonic.
Native window/dialog placement is not under test.
"""
import asyncio, base64, json, os, pathlib, re, shutil, tempfile, uuid
from playwright.async_api import async_playwright
ROOT=pathlib.Path(__file__).resolve().parents[1]
DIST=pathlib.Path(os.environ.get('INSTANT_TEX_FRONTEND_DIST',ROOT/'dist')).resolve()
SRC=(ROOT/'tests/fixtures/bidirectional-sync.tex').read_text().replace(r'\end{document}',r'\textnormal{A typeset note.}'+'\n'+r'\end{document}')
BAD='\\documentclass{article}\n\\begin{document}\n\\bogusCommand\n\\end{document}\n'

async def run(*cmd):
    p=await asyncio.create_subprocess_exec(*cmd,stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.PIPE)
    out,err=await p.communicate()
    return p.returncode,out,err

async def main():
  with tempfile.TemporaryDirectory() as tmp:
    tmp=pathlib.Path(tmp)
    runner=tmp/'runner'
    code,_,err=await run(os.environ.get('RUSTC','rustc'),'--edition=2021',str(ROOT/'tests/native-compile.rs'),'-o',str(runner))
    assert code==0,err.decode()
    good=tmp/'document';good.mkdir();(good/'main.tex').write_text(SRC)
    code,_,err=await run(str(runner),str(good));assert code==0,err.decode()
    pdf=(good/'main.pdf').read_bytes();assert pdf.startswith(b'%PDF')
    code,_,err=await run(str(runner),str(good),'--timeout')
    timeout=err.decode().strip();assert code!=0 and timeout=='Build timed out after 0 s.',timeout
    bad=tmp/'bad';bad.mkdir();(bad/'main.tex').write_text(BAD)
    code,_,err=await run(str(runner),str(bad))
    failure=err.decode();assert code!=0 and 'main.tex:3: Undefined control sequence' in failure,failure
    probe=await asyncio.create_subprocess_exec(os.environ['PDF_SYNC_PROBE'],str(good),stdin=asyncio.subprocess.PIPE,stdout=asyncio.subprocess.PIPE)
    server=await asyncio.create_subprocess_exec('python','-u','-m','http.server','0','--bind','127.0.0.1','--directory',str(DIST),stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.PIPE)
    try:
      ready=(await asyncio.wait_for(server.stdout.readline(),8)).decode();port=int(ready.split(' port ')[1].split(' ')[0])
      url='http://127.0.0.1:'+str(port)
      async with async_playwright() as pw:
        browser=await pw.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'))
        context=await browser.new_context(viewport={'width':960,'height':660},reduced_motion='reduce')
        page=await context.new_page();page.set_default_timeout(7000)
        calls=[];pending={};errors=[];bugs=[];receipts={};accepted=set();hold_forward=False;hold_inverse=False

        async def hold(key,value=None):
          assert key not in pending,('duplicate dispatch',key)
          future=asyncio.get_running_loop().create_future()
          pending[key]=(future,value)
          try:return await future
          finally:pending.pop(key,None)
        mode='hold'
        async def dispatch(_method,request):
          c=request['command'];v=request.get('value') or {};calls.append((c,v))
          if c=='workspace-load':
            tabs=[{'id':'one','name':'Broken.tex','text':BAD,'dirty':False,'assets':{}},
                  {'id':'two','name':'Calibration.tex','text':SRC,'dirty':False,'assets':{}}]
            return {'version':1,'active':'one','recent':['one','two'],'tabs':tabs}
          if c in ('chats-load','dictionary-load'):return []
          if c=='autocomplete-status':return {'phase':'off','device':'cpu','ready':False}
          if c=='tex-info':return {'available':True,'source':'path'}
          if c=='tex-build':
            assert not v['allowDownloads']
            if mode=='return_pdf':assert v['text']==SRC
            token=str(uuid.uuid4());data={'id':v['id'],'acceptToken':token,'bytes':len(pdf),'sourceSync':True,'elapsedMs':1,'log':'note: PDF complete'}
            result=await hold('build',data) if mode=='hold' else data
            if 'acceptToken' in result:receipts[result['acceptToken']]=result['id']
            return result
          if c=='tex-cancel':
            await hold('cancel');return None
          if c in ('tex-discard','tex-accept'):
            assert v['id']==receipts.pop(v['acceptToken'])
            if c=='tex-accept':accepted.add(v['id']);return {'evictedIds':[]}
            return None
          if c=='tex-preview':
            assert v['id'] in accepted
            return {'fileName':'Calibration.pdf','data':base64.b64encode(pdf).decode()}
          if c in ('tex-forward','tex-inverse'):
            assert v['id'] in accepted
            probe.stdin.write(json.dumps(v).encode()+b'\n');await probe.stdin.drain()
            result=json.loads(await probe.stdout.readline())
            if (hold_forward and c=='tex-forward') or (hold_inverse and c=='tex-inverse'):return await hold(c,result)
            return result
          return None
        await page.expose_function('fixtureDispatch',dispatch)
        await page.add_init_script('window.__TAURI__={core:{invoke:async(...v)=>{const r=await window.fixtureDispatch(...v);if(r?._reject)throw r._reject;return r;}},event:{listen:async()=>()=>{}}}')
        page.on('pageerror',lambda e:errors.append(str(e)))
        async def incoming(key):
          deadline=asyncio.get_running_loop().time()+7
          while key not in pending:
            assert asyncio.get_running_loop().time()<deadline,(key,calls[-15:],errors)
            await asyncio.sleep(.018)
          return pending[key]
        def call_count(name):return sum(c==name for c,v in calls)
        async def tab(name):
          await page.get_by_role('tab',name=name,exact=True).click()
        async def settled():
          await page.wait_for_function("()=>document.querySelector('.compile-background').hidden&&document.querySelector('.compile-stop').hidden")
        async def editor(line=None):
          if line:
            await page.locator('.cm-line').filter(has_text=line).first.click()
          else:await page.locator('.cm-content').focus()
        def mark(condition,label):
          if not condition:bugs.append(label)
        await page.goto(url)
        await editor();await page.keyboard.press('F5');a=await incoming('build')
        await tab('Calibration.tex')
        # The real preview warning is independent of the pending PDF failure in Broken.tex.
        await page.keyboard.press('Alt+6')
        row=page.locator('#problems-list button.problem-item').filter(has_text='textnormal').first
        await row.wait_for();await row.focus();await row.evaluate('(e)=>window.originalProblemRow=e')
        await page.wait_for_function("()=>!document.querySelector('.compile-background').hidden")
        a[0].set_result({'_reject':failure});await settled()
        mark(await page.evaluate("document.activeElement===window.originalProblemRow&&window.originalProblemRow.isConnected"),
             'inactive build completion remounts the populated Problems pane and loses focus')
        assert 'bogusCommand' not in await page.locator('#problems-list').inner_text()
        assert 'Undefined control sequence' not in await page.locator('#toast').inner_text()
        await tab('Broken.tex')
        await page.locator('#problems-list').get_by_role('button',name=re.compile(r'error: Undefined control sequence.*Ln 3')).wait_for()
        # Ignore held F5 repeat and let the next valid file own the only active job.
        await tab('Calibration.tex');await editor();await page.keyboard.down('F5');await incoming('build')
        await page.keyboard.down('F5');await page.keyboard.up('F5')
        assert call_count('tex-build')==2
        await page.locator('#compile-open').evaluate('e=>e.click()')
        stop=page.locator('.compile-stop');await stop.click();cancel=await incoming('cancel')
        await stop.evaluate('e=>{e.click();e.onclick()}')
        assert call_count('tex-cancel')==1
        await page.locator('.compile-close').click()
        cancel[0].set_result(None);b=await incoming('build');b[0].set_result({'_reject':'Build stopped.'});await settled()
        mark((await page.locator('#workspace-build-notice').inner_text())=='Build stopped.',
             'explicitly stopped build reports an English failure instead of cancellation')
        await page.locator('#problems-list').get_by_text('Build stopped.',exact=True).wait_for()
        # A genuine timeout already emitted by the engine isn't a Stop
        # acknowledgment, even if a separate cancellation is in flight.
        await editor();await page.keyboard.press('F5');failing=await incoming('build')
        await page.locator('#compile-open').evaluate('e=>e.click()');await stop.click()
        cancel=await incoming('cancel');failing[0].set_result({'_reject':timeout});await settled()
        cancel[0].set_result(None)
        assert await page.locator('.compile-state').inner_text()==timeout
        await page.locator('#compile-show-problems').click()
        await page.locator('#problems-list [data-severity="error"]').filter(has_text=timeout).wait_for()
        # A provisional map racing cancellation is explicitly discarded, never
        # published or allowed to evict the last artifact.
        await editor();await page.keyboard.press('F5');race=await incoming('build')
        await page.locator('#compile-open').evaluate('e=>e.click()');await stop.click()
        cancel=await incoming('cancel');cancel[0].set_result(None);race[0].set_result(race[1]);await settled()
        assert call_count('tex-discard')==1 and not receipts and not accepted
        assert 'Build stopped.' in await page.locator('.compile-state').inner_text()
        await page.locator('.compile-close').click()
        # Provisional bytes/maps after a changed input never get accepted.
        await editor('On the second sheet');await page.keyboard.press('F5');stale=await incoming('build')
        await page.keyboard.press('End');await page.keyboard.type('x');stale[0].set_result(stale[1]);await settled()
        assert call_count('tex-discard')==2 and not receipts and not accepted
        before=call_count('tex-forward');await page.keyboard.press('Shift+F5')
        assert before==call_count('tex-forward') and not await page.locator('#compile-dialog').is_visible()
        await page.keyboard.press('Control+z')
        await page.wait_for_function("()=>document.querySelector('.cm-line.cm-activeLine')?.textContent.endsWith('tolerance.')")
        mark('Build stopped.' not in await page.locator('#problems-list').inner_text(),
             'superseded source build is labeled stopped when the editor undoes its edit')
        # Real accepted fixture. A pending forward can never override a manual
        # page move, and a pending inverse can never reach a different tab.
        mode='return_pdf'
        await editor('On the second sheet');await page.keyboard.press('F5');await page.wait_for_function("()=>document.querySelector('#compile-open').dataset.pdfState==='ready'")
        status=page.locator('#workspace-build-status')
        assert await page.locator('#workspace-build-notice').inner_text()=='PDF ready.'
        assert await page.locator('#workspace-build-notice').get_attribute('role')=='status'
        assert 'PDF ready' not in await page.locator('#toast').inner_text()
        assert await page.locator('#output-live-tab').get_attribute('aria-selected')=='true','building does not auto-switch format'
        assert not await status.is_visible()
        assert not await page.locator('.build-feedback-view').count(),'one Compiled PDF tab, no duplicate CTA'
        if screenshot:=os.environ.get('INSTANT_TEX_BUILD_FEEDBACK_EVIDENCE'):
          await page.screenshot(path=screenshot,animations='disabled')
        await page.locator('#output-compiled-tab').click()
        await page.locator('#workspace-pdf canvas').first.wait_for()
        assert not await status.is_visible()
        await page.locator('#output-live-tab').click();assert not await status.is_visible(),'return to Instant does not revive stale readiness'
        hold_forward=True
        await editor("On the second sheet")
        await page.keyboard.press('Shift+F5')
        fwd=await incoming('tex-forward');assert fwd[1]['page']==2
        await page.locator('#it-output-actions-toggle').click()
        await page.locator('.pdf-next').click();await page.locator('canvas[aria-label="Compiled PDF page 2"]').wait_for()
        await page.locator('.pdf-prev').click();await page.locator('canvas[aria-label="Compiled PDF page 1"]').wait_for()
        fwd[0].set_result(fwd[1]);hold_forward=False
        await page.keyboard.press('Escape');assert await page.locator('#it-output-actions').evaluate('e=>e.hidden&&e.inert')
        await page.locator('#it-output-actions-toggle').click();await page.get_by_role('button',name='Show page text').click();await page.locator('.pdf-sync-links > summary').click()
        assert not await page.locator('.pdf-sync-mark').count()
        hold_inverse=True
        await page.locator('.pdf-sync-links button').filter(has_text='Uncertainty').first.click()
        inverse=await incoming('tex-inverse');assert inverse[1]['line']==8
        await page.keyboard.press('Escape');await page.keyboard.press('Escape')
        await tab('Broken.tex');await editor('documentclass')
        before=await page.locator('.cm-activeLine').inner_text();inverse[0].set_result(inverse[1]);hold_inverse=False
        await page.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
        assert await page.locator('.cm-activeLine').inner_text()==before
        assert not await page.locator('#compile-dialog').is_visible()
        assert 'Calibration' not in await page.locator('.cm-content').inner_text()
        # The same truly accepted build completed on the Compiled PDF mode
        # must not prod the user to switch to the view they are already using.
        await page.get_by_role('tab',name=re.compile(r'Calibration\.tex')).click()
        await page.locator('#output-compiled-tab').click()
        await page.locator('#workspace-pdf canvas').first.wait_for()
        before=call_count('tex-accept')
        await page.locator('#it-typeset').click()
        await page.wait_for_function("()=>document.querySelector('#workspace-build-notice').textContent==='PDF ready.'")
        assert call_count('tex-accept')==before+1
        assert not await status.is_visible()
        assert 'PDF ready' not in await page.locator('#toast').inner_text()
        assert not errors,errors
        await browser.close()
        if bugs:
          raise AssertionError(bugs)
        print('PASS: inactive focus preserved, cancellation announced once, no stale PDF or map accepted, late forward ignored after page move and late inverse ignored after tab switch; actual Tectonic + release source map.')
    finally:
      server.terminate();await server.wait()
      probe.stdin.close();await asyncio.wait_for(probe.wait(),5)
asyncio.run(main())
