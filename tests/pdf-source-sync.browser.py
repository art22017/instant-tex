"""Compiled Vite entry, offline Tectonic and the release Rust SyncTeX parser.
The narrow test bridge supplies the approved fixture instead of native dialogs.
Requires chromium, playwright, pdftotext, RUSTC, Tectonic in PATH and
PDF_SYNC_PROBE (cargo build --manifest-path tests/native-staging/Cargo.toml
--example pdf-sync-probe). INSTANT_TEX_FRONTEND_DIST overrides dist if set.
"""
import asyncio, base64, functools, http.server, json, os, pathlib, shutil, tempfile, threading, uuid
from xml.etree import ElementTree as ET
from playwright.async_api import async_playwright
ROOT=pathlib.Path(__file__).resolve().parents[1]
DIST=pathlib.Path(os.environ.get('INSTANT_TEX_FRONTEND_DIST',ROOT/'dist')).resolve()
# TeX-native color specials exercise real authored vector colors without
# requiring an extra download or shifting any fixture source positions.
SWATCHES=r'\par\special{color push rgb 1 0 0}\rule{22pt}{6pt}\special{color pop}\quad\special{color push rgb 0 0 1}\rule{22pt}{6pt}\special{color pop}'
SRC=(ROOT/'tests/fixtures/bidirectional-sync.tex').read_text().replace(r'\end{document}',SWATCHES+'\n'+r'\end{document}')
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
async def run(*cmd,**kwargs):
    p=await asyncio.create_subprocess_exec(*cmd,stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.PIPE,**kwargs)
    out,err=await p.communicate();assert not p.returncode,err.decode();return out
async def main():
    with tempfile.TemporaryDirectory() as tmp:
      tmp=pathlib.Path(tmp);job=tmp/'compile';job.mkdir();runner=tmp/'fixture'
      await run(os.environ.get('RUSTC','rustc'),'--edition=2021',str(ROOT/'tests/native-compile.rs'),'-o',str(runner))
      env=dict(os.environ)
      server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(DIST)))
      threading.Thread(target=server.serve_forever,daemon=True).start();url='http://127.0.0.1:'+str(server.server_port)
      try:
        async with async_playwright() as pw:
          browser=await pw.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'))
          ctx=await browser.new_context(viewport={'width':1360,'height':820},device_scale_factor=1.5)
          page=await ctx.new_page();failures=[];calls=[];allowed={};owner=None;probe=None
          publish_build=asyncio.Event()
          page.on('pageerror',lambda e:failures.append(str(e)))
          async def call(_method,request):
            nonlocal probe,owner
            c=request['command'];v=request.get('value');calls.append(c)
            if c=='workspace-load':return {'version':1,'active':'lab','recent':['lab','other'],'tabs':[{'id':'lab','name':'Calibration.tex','text':SRC,'dirty':False,'assets':{}},{'id':'other','name':'Other.tex','text':'Other document.','dirty':False,'assets':{}}]}
            if c=='appearance-load':return {'theme':'neutralDark'}
            if c in ('chats-load','dictionary-load'):return []
            if c=='autocomplete-status':return {'phase':'off','device':'cpu','ready':False}
            if c=='tex-info':return {'available':True,'source':'path'}
            if c=='tex-build':
                assert v['text']==SRC and not v['assets'] and not v['allowDownloads']
                await publish_build.wait()
                (job/'main.tex').write_text(SRC)
                await run(str(runner),str(job),env=env)
                assert (job/'main.synctex.gz').stat().st_size>30
                probe=await asyncio.create_subprocess_exec(env['PDF_SYNC_PROBE'],str(job),
                    stdin=asyncio.subprocess.PIPE,stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.PIPE)
                owner=v['id'];key=str(uuid.uuid4());allowed[key]=owner
                pdf=(job/'main.pdf').read_bytes();assert pdf.startswith(b'%PDF')
                return {'id':owner,'acceptToken':key,'bytes':len(pdf),'sourceSync':True,'elapsedMs':1,'log':''}
            if c=='tex-accept':
                assert allowed.pop(v['acceptToken'])==owner==v['id'];return {'evictedIds':[]}
            if c=='tex-preview':
                assert v['id']==owner;return {'fileName':'Calibration.pdf','data':base64.b64encode((job/'main.pdf').read_bytes()).decode()}
            if c=='tex-save':
                assert v['id']==owner
                approved=tmp/'chosen.pdf';approved.write_bytes((job/'main.pdf').read_bytes());return str(approved)
            if c in ('tex-forward','tex-inverse'):
                assert not allowed and v['id']==owner
                probe.stdin.write(json.dumps(v).encode()+b'\n');await probe.stdin.drain()
                return json.loads(await probe.stdout.readline())
            return None
          await page.expose_function('fixtureDispatch',call)
          await page.add_init_script('window.__TAURI__={core:{invoke:(...v)=>window.fixtureDispatch(...v)},event:{listen:async()=>()=>{}}}')
          async def until(expr,timeout=30000):
            deadline=asyncio.get_running_loop().time()+timeout/1000
            while asyncio.get_running_loop().time()<deadline:
                if await page.evaluate(expr):return
                await asyncio.sleep(.035)
            raise AssertionError((expr,calls[-10:],failures,await page.locator('.compile-state').inner_text()))
          async def appearance_picker():
            await page.locator('#it-file-toggle').click();await page.locator('[data-shell-command="appearance-toggle"]').click()
            return page.locator('#theme-preset')
          async def flip_without_flash(theme):
            picker=await appearance_picker()
            result=await picker.evaluate("""async (field,theme)=>{
              const q=s=>document.querySelector(s),pane=q('#workspace-pdf-reader'),start=q('#workspace-pdf-reader canvas');
              const marks=[...pane.querySelectorAll('.pdf-sync-mark')],sheet=pane.querySelector('.pdf-sheet');
              const shape=c=>[c.getBoundingClientRect().top,c.getBoundingClientRect().left,c.clientWidth,c.clientHeight,pane.scrollTop,pane.scrollLeft];
              const before=shape(start);let stale=0,moved=0,updates=0,outline=0;
              field.value=theme;field.dispatchEvent(new Event('change',{bubbles:true}));
              const shadow=getComputedStyle(sheet).boxShadow;
              const want=getComputedStyle(pane).getPropertyValue('--code').trim().slice(1).match(/.{2}/g).map(x=>parseInt(x,16));
              const deadline=performance.now()+5000;
              return await new Promise(resolve=>{
                function frame(){
                  const c=q('#workspace-pdf-reader canvas');updates++;
                  const sameShape=c&&shape(c).every((n,i)=>Math.abs(n-before[i])<1);
                  if(!sameShape)moved++;
                  if(c&&(shadow==='none'||getComputedStyle(sheet).boxShadow!==shadow||getComputedStyle(c).boxShadow!=='none'))outline++;
                  if(c?.width&&getComputedStyle(c).visibility==='visible'){
                    const pixel=c.getContext('2d').getImageData(5,5,1,1).data;
                    if(!want.every((n,i)=>n===pixel[i]))stale++;
                    else if(c!==start){resolve({stale,moved,updates,outline,marksKept:marks.every(mark=>mark.isConnected),swapped:true,page:c.dataset.page});return;}
                  }
                  if(performance.now()>deadline){resolve({stale,moved,updates,outline,swapped:false});return;}
                  requestAnimationFrame(frame);
                }
                requestAnimationFrame(frame);
              });
            }""",theme)
            await page.keyboard.press('Escape')
            assert result['swapped'] and result['stale']==result['moved']==result['outline']==0 and result['marksKept'] and result['page']=='2',result
          await page.goto(url)
          popup=page.locator('#it-output-actions');action_toggle=page.locator('#it-output-actions-toggle')
          async def open_actions():
            if not await popup.evaluate('e=>!e.hidden&&!e.inert'):await action_toggle.click()
            await popup.wait_for()
          async def close_actions():
            if await popup.is_visible():await page.keyboard.press('Escape')
            await popup.wait_for(state='hidden')
          async def save_compiled():
            await page.locator('#export-toggle').click()
            await page.locator('#export-options').get_by_role('menuitem',name='Save compiled PDF…').click()
          await page.locator('#output-live-tab[aria-selected="true"]').wait_for()
          zoom_value=page.locator('#it-output-zoom-value')
          page_value=page.locator('#it-output-page-value')
          await page.evaluate('document.fonts.ready')
          async def chrome_positions():
            return await page.evaluate("""()=>['#output-live-tab','#output-compiled-tab','#it-output-actions-toggle'].map(s=>{const b=document.querySelector(s).getBoundingClientRect();return [b.x,b.y,b.width,b.height]})""")
          positions=await chrome_positions()
          assert await zoom_value.inner_text()=='100%' and await action_toggle.get_by_text('View',exact=True).is_visible() and await page_value.is_hidden()
          await page.locator('#export-toggle').click();assert await page.locator('#export-compiled-pdf').is_hidden();await page.keyboard.press('Escape')
          await page.locator('#preview-scroll').hover();await page.keyboard.down('Control');await page.mouse.wheel(0,-100);await page.keyboard.up('Control')
          await until("document.querySelector('#it-output-zoom-value').textContent==='110%'")
          await open_actions();await popup.get_by_role('button',name='Zoom out',exact=True).click();await close_actions()
          assert await zoom_value.inner_text()=='100%' and await chrome_positions()==positions
          assert calls.count('tex-preview')==calls.count('tex-build')==0 and calls.count('tex-info')<=1
          await page.locator('#output-compiled-tab').click()
          await until("document.querySelector('#workspace-pdf').dataset.state==='unbuilt'")
          assert not await page.locator('#preview-scroll').is_visible()
          assert await zoom_value.inner_text()=='—' and await page_value.is_hidden() and await chrome_positions()==positions
          assert calls.count('tex-build')==0 and calls.count('tex-preview')==0
          await page.locator('#output-live-tab').click()
          await page.locator('.cm-line').filter(has_text='On the second sheet').click()
          await page.keyboard.press('F5');await until("document.querySelector('#compile-open').dataset.pdfState==='running'")
          assert await chrome_positions()==positions
          await page.locator('#output-compiled-tab').click();await until("document.querySelector('#workspace-pdf').dataset.state==='building'")
          assert await chrome_positions()==positions and await zoom_value.inner_text()=='—'
          await page.locator('#output-live-tab').click();publish_build.set()
          await until("document.querySelector('#compile-open').dataset.pdfState==='ready'",timeout=90000)
          assert await chrome_positions()==positions and await zoom_value.inner_text()=='100%'
          assert await page.locator('#output-compiled-tab').get_attribute('data-ready') is not None
          assert await page.locator('#output-compiled-tab').get_attribute('aria-describedby')=='workspace-pdf-ready-description'
          assert await page.locator('#output-live-tab').get_attribute('aria-selected')=='true','building never switches output'
          await save_compiled();await until("document.querySelector('.compile-state').textContent.includes('PDF saved')")
          assert await page.locator('#output-live-tab').get_attribute('aria-selected')=='true'
          assert (tmp/'chosen.pdf').read_bytes()==(job/'main.pdf').read_bytes()
          # Explicit View PDF in options reaches the same one workbench reader.
          await page.locator('#export-toggle').click();await page.locator('#compile-open').click()
          await page.locator('.compile-view').click();await page.locator('#workspace-pdf-reader canvas').wait_for()
          assert await page_value.is_visible() and await page_value.inner_text()=='1/2'
          assert not await page.locator('#compile-dialog').is_visible()
          assert not await page.locator('#compiled-preview,.pdf-view-bar').count()
          assert await page.locator('#output-compiled-tab').evaluate('e=>e===document.activeElement')
          quick=page.get_by_role('group',name='PDF navigation')
          await quick.wait_for()
          qb=await quick.bounding_box()
          lane=await page.locator('.it-drag-space').bounding_box()
          assert qb['x']-lane['x']>=24,(qb,lane)
          prev=quick.get_by_role('button',name='Previous PDF page')
          nxt=quick.get_by_role('button',name='Next PDF page')
          assert await prev.get_attribute('aria-disabled')=='true'
          await nxt.click()
          await until("document.getElementById('it-output-page-value').textContent==='2/2'")
          assert await nxt.get_attribute('aria-disabled')=='true' and await popup.is_hidden()
          await prev.click()
          await until("document.getElementById('it-output-page-value').textContent==='1/2'")
          await nxt.click()
          await until("document.getElementById('it-output-page-value').textContent==='2/2'")
          await prev.focus()
          await page.set_viewport_size({'width':800,'height':660})
          await quick.wait_for(state='hidden')
          await until("document.activeElement.id==='it-output-actions-toggle'")
          await action_toggle.press('PageUp')
          await until("document.getElementById('it-output-page-value').textContent==='1/2'")
          await page.set_viewport_size({'width':1360,'height':820});await quick.wait_for()
          await quick.get_by_role('button',name='Find editor cursor in PDF').click()
          await page.locator('.pdf-sync-mark').first.wait_for()
          assert await page_value.inner_text()=='2/2' and await popup.is_hidden()
          assert await page.locator('.pdf-sync-note').inner_text()=='Line 11'
          assert calls.count('tex-build')==1
          print("PASS quick-nav: preserved drag lane, pointer turn, compact keyboard fallback, true direct SyncTeX; no popup or rebuild",flush=True)
          await page.locator('#output-live-tab').click()
          await page.locator('.cm-line').filter(has_text='On the second sheet').click()
          await page.keyboard.press('Shift+F5');await page.locator('.pdf-sync-mark').first.wait_for()
          assert await page.locator('.pdf-number').inner_text()=='2 / 2'
          assert await page_value.inner_text()=='2/2' and 'page 2 of 2' in await action_toggle.get_attribute('aria-description')
          assert '11' in await page.locator('.pdf-sync-note').inner_text()
          # Independent PDF renderer supplies the words, not our source map.
          bbox=ET.fromstring(await run('pdftotext','-bbox',str(job/'main.pdf'),'-'));pages=bbox.findall('.//{*}page')
          assert len(pages)==2
          async def word(p,n):
            word=next(w for w in pages[p-1].findall('.//{*}word') if w.text==n)
            x=(float(word.attrib['xMin'])+float(word.attrib['xMax']))/2
            y=(float(word.attrib['yMin'])+float(word.attrib['yMax']))/2
            w=float(pages[p-1].attrib['width']);h=float(pages[p-1].attrib['height'])
            # Browser must scroll the authentic canvas point into its PDF pane.
            canvas=page.locator('.pdf-sheet canvas')
            await canvas.evaluate('(c,o)=>{const a=c.getBoundingClientRect(),p=c.closest("#workspace-pdf-reader");p.scrollTop+=a.top+a.height*o.y-p.getBoundingClientRect().top-p.clientHeight*.5}',{'y':y/h})
            rect=await canvas.bounding_box()
            return rect['x']+rect['width']*x/w,rect['y']+rect['height']*y/h
          assert await page.locator('#workspace-pdf').get_attribute('data-state')=='ready'
          assert not await page.locator('#compile-dialog').is_visible()
          assert await page.locator('#output-compiled-tab').get_attribute('aria-selected')=='true'
          assert await page.locator('#output-compiled-tab').get_attribute('data-ready') is None
          assert await chrome_positions()==positions and await zoom_value.inner_text()=='Fit'
          assert await page.locator('#workspace-pdf-zoom option[value=fit]').text_content()=='Fit width'
          # A real compiled page uses the exact editor background, plus
          # visible light ink. Both theme flips reuse the same accepted bytes.
          pixel="""original=>{
            const c=document.querySelector('#workspace-pdf-reader canvas');if(!c||!c.width)return false;
            const vars=getComputedStyle(c),bytes=hex=>hex.slice(1).match(/.{2}/g).map(x=>parseInt(x,16));
            const context=c.getContext('2d'),needle=original?[255,255,255]:bytes(vars.getPropertyValue('--code').trim());
            const corner=context.getImageData(5,5,1,1).data;
            if(!needle.every((n,i)=>n===corner[i]))return false;
            const dark=document.documentElement.dataset.theme==='dark'&&!original;
            const data=context.getImageData(0,0,c.width,c.height).data;
            let ink=false,red=false,blue=false;
            for(let i=0;i<data.length;i+=4){
              const r=data[i],g=data[i+1],b=data[i+2];
              if(dark?r>210&&g>210&&b>210:r<100&&g<100&&b<100)ink=true;
              if(r>g+18&&r>b+18)red=true;
              if(b>r+18&&b>g+18)blue=true;
              if(ink&&red&&blue)return true;
            }
            return false;
          }"""
          await page.wait_for_function(pixel,arg=False)
          views=calls.count('tex-preview')
          await page.emulate_media(forced_colors='active');await page.wait_for_function(pixel,arg=True)
          await page.emulate_media(forced_colors='none');await page.wait_for_function(pixel,arg=False)
          await page.emulate_media(media='print');await page.wait_for_function(pixel,arg=True)
          await page.emulate_media(media='screen');await page.wait_for_function(pixel,arg=False)
          for theme in ('neutralLight','neutralDark'):
            await flip_without_flash(theme);await page.wait_for_function(pixel,arg=False)
          assert calls.count('tex-preview')==views,'palette does not replace accepted PDF bytes'
          assert await page.locator('#workspace-pdf-reader canvas').evaluate('c=>{const el=document.querySelector("#workspace-build-notice");el.textContent="Testing a status change";window.pageBeforeNotice=c;return !!c;}')
          await page.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
          assert await page.locator('#workspace-pdf-reader canvas').evaluate('c=>c===window.pageBeforeNotice'),'status must not rerasterize unchanged output'
          before=(await page.locator('.pdf-sheet').bounding_box())['width']
          view_shots=os.environ.get('INSTANT_TEX_PDF_VIEW_EVIDENCE')
          reader=page.locator('#workspace-pdf-reader')
          geometry_before=await reader.bounding_box()
          raster_before=await reader.locator('canvas').bounding_box()
          await open_actions()
          entry=popup.get_by_role('textbox',name='PDF page number')
          assert await action_toggle.evaluate('e=>e===document.activeElement'),'pointer open must not select the page number'
          assert await reader.bounding_box()==geometry_before and await reader.locator('canvas').bounding_box()==raster_before
          assert await popup.locator('#it-pdf-display .output-zoom-heading').inner_text()=='Zoom'
          locate=popup.get_by_role('button',name='Go to cursor in PDF',exact=True)
          shortcut=popup.locator('.pdf-locate + kbd')
          assert await locate.inner_text()=='Go to cursor in PDF'
          assert await locate.get_attribute('aria-keyshortcuts')==await shortcut.inner_text()=='Shift+F5'
          assert await shortcut.is_visible()
          # The shortcut remains over the full-width hit area without becoming
          # part of the list of commands, the name or the keyboard tab order.
          assert await shortcut.evaluate('''k=>{const r=k.getBoundingClientRect();
            return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('button')===k.previousElementSibling;
          }''')
          assert await popup.get_by_role('button',name='Show page text').is_visible()
          if view_shots:await page.screenshot(path=f'{view_shots}/view-dark-1360.png',animations='disabled')
          await page.keyboard.press('Tab')
          assert await entry.evaluate('e=>e===document.activeElement && e.selectionStart===0 && e.selectionEnd===e.value.length')
          await close_actions()
          await action_toggle.press('Enter')
          assert await entry.evaluate('e=>e===document.activeElement && e.selectionStart===0 && e.selectionEnd===e.value.length')
          assert await popup.locator('.pdf-paging-group').evaluate("p=>p.getBoundingClientRect().bottom<p.closest('#it-pdf-options').querySelector('#it-pdf-display').getBoundingClientRect().top")
          fit=popup.get_by_role('button',name='Fit page width',exact=True)
          percent=popup.get_by_role('spinbutton',name='PDF zoom percentage')
          await page.keyboard.press('Tab') # Last page: next navigable action is the Zoom stepper.
          assert await popup.get_by_role('button',name='Zoom out',exact=True).evaluate('e=>e===document.activeElement')
          assert await fit.get_attribute('aria-pressed')=='true' and int(await percent.input_value())>0
          await percent.fill('100');await percent.press('Enter')
          assert await fit.get_attribute('aria-pressed')=='false' and await zoom_value.inner_text()=='100%'
          await popup.get_by_role('button',name='Zoom in',exact=True).click()
          assert await percent.input_value()=='110'
          await percent.fill('150');await percent.press('Enter')
          assert await zoom_value.inner_text()=='150%' and await chrome_positions()==positions
          # Actual-size zoom starts at the same reading column, not in the binding margin.
          await until("document.querySelector('.pdf-sheet canvas')?.clientWidth>900")
          center=await page.locator('#workspace-pdf-reader').evaluate('''pane=>{
            const frame=pane.getBoundingClientRect(),page=pane.querySelector('canvas').getBoundingClientRect();
            return {x:(frame.left+frame.width/2-page.left)/page.width,left:pane.scrollLeft};
          }''')
          assert abs(center['x']-.5)<.015 and center['left']>50,center
          await until("document.querySelector('.pdf-sheet')?.getBoundingClientRect().width>1000")
          await close_actions()
          await page.locator('#workspace-pdf-reader').evaluate("e=>{e.scrollTop=230;e.scrollLeft=110}")
          await page.locator('#output-live-tab').click();await page.locator('#output-compiled-tab').click()
          await until("document.querySelector('.pdf-number')?.textContent==='2 / 2' && document.querySelector('.pdf-sheet canvas')?.width>0",timeout=6000)
          assert await page.locator('#workspace-pdf-zoom').input_value()=='1.5'
          assert await zoom_value.inner_text()=='150%' and await chrome_positions()==positions
          await until("Math.abs(document.querySelector('#workspace-pdf-reader').scrollTop-230)<5 && Math.abs(document.querySelector('#workspace-pdf-reader').scrollLeft-110)<5")
          assert await page.locator('.pdf-paging-group').evaluate("e=>!!e.closest('#it-output-actions')&&!e.closest('header')")
          assert not await page.locator('.preview-controls,#compiled-preview').count()
          assert not await page.locator('#workspace-pdf-reader .pdf-view-bar').is_visible()
          # Preview-only focuses the actual output of the next tab, not a
          # removed PDF root. Returning to the original build restores reading.
          await page.locator('.cm-content').focus();await page.keyboard.press('Control+Shift+f')
          await until("document.querySelector('#workspace').classList.contains('preview-only')")
          await page.keyboard.press('Control+Tab')
          await until("window.instantDebug.editor.state.doc.toString()==='Other document.' && document.activeElement?.id==='preview-scroll'")
          assert not await page.locator('.docked-pdf-paging button,.docked-pdf-actions button').count()
          await page.keyboard.press('Control+Tab')
          await until("document.querySelector('.pdf-number')?.textContent==='2 / 2' && document.querySelector('.pdf-sheet canvas')?.width>0")
          assert await page.locator('#workspace-pdf-zoom').input_value()=='1.5'
          assert await page.locator('.compiled-pdf').evaluate('e=>e===document.activeElement')
          await page.keyboard.press('Control+Shift+f');await until("!document.querySelector('#workspace').classList.contains('preview-only')")
          await save_compiled()
          await until("document.querySelector('.compile-state').textContent.includes('PDF saved')")
          assert await page.locator('#toast').is_hidden(), "Saving a PDF must not cover the document or a later error"
          assert (tmp/'chosen.pdf').read_bytes()==(job/'main.pdf').read_bytes()
          # Target remains on the same print even after refreshing mount. Locate
          # from the real PDF toolbar rather than attempting an implicit rebuild.
          await open_actions();assert not await popup.get_by_text('Save compiled PDF…',exact=True).count()
          await locate.focus();await page.keyboard.press('Enter')
          assert await popup.evaluate("e=>e.hidden&&e.inert&&getComputedStyle(e).display==='none'")
          assert await action_toggle.evaluate('e=>e===document.activeElement')
          await page.locator('.pdf-sync-mark').first.wait_for()
          await open_actions()
          await popup.get_by_role('button',name='Fit page width',exact=True).click()
          await until("Math.abs(document.querySelector('.pdf-sheet')?.getBoundingClientRect().width-"+str(before)+")<1")
          await page.locator('.pdf-sync-mark').first.wait_for()
          # Source feedback shares the navigation row; it does not add a banner.
          assert await page.locator('.pdf-sync-note').evaluate("e=>!!e.closest('#it-output-actions')&&!e.closest('#workspace-pdf-reader')")
          await close_actions()
          geometry=[]
          for vw in [1440,900,800]:
            await page.set_viewport_size({'width':vw,'height':760});await asyncio.sleep(.2)
            bounds=await page.locator('header.toolbar').evaluate('''r=>{
              const rect=r.getBoundingClientRect(), xs=[...r.querySelectorAll('#output-live-tab,#output-compiled-tab,#it-output-actions-toggle,#it-typeset')].filter(e=>e.getClientRects().length).map(e=>{const b=e.getBoundingClientRect();return [e.id||e.className,b.left,b.right,b.top,b.bottom]});
              return {left:rect.left,right:rect.right,top:rect.top,height:rect.height,width:rect.width,scroll:r.scrollWidth,items:xs,doc:document.documentElement.scrollWidth};}''')
            assert bounds['height']<=52 and bounds['scroll']<=bounds['width']+1 and bounds['doc']==vw,bounds
            assert all(x[1]>=bounds['left']-1 and x[2]<=bounds['right']+1 and x[3]>=bounds['top']-1 and x[4]<=bounds['top']+bounds['height']+1 for x in bounds['items']),bounds
            assert await page_value.is_visible() and await page_value.inner_text()=='2/2'
            assert await action_toggle.get_by_text('View',exact=True).is_visible() and not await zoom_value.is_visible()
            assert await action_toggle.locator('svg').is_visible()
            assert (await action_toggle.get_attribute('aria-label'))=='View 2/2'
            paper=await page.locator('#workspace-pdf-reader').evaluate('''s=>{const box=s.getBoundingClientRect(),c=s.querySelector('canvas'),p=c.getBoundingClientRect();return {width:box.width,canvas:p.width,left:p.left-box.left,right:box.right-p.right,raster:c.width,scale:devicePixelRatio}}''')
            assert 15<=paper['left']<=25 and 15<=paper['right']<=25 and abs(paper['left']-paper['right'])<=2,paper
            assert paper['canvas']>320 and paper['raster']>=paper['canvas']*.96,paper
            geometry.append({'window':vw,'mode':'split',**paper})
            pager=page.locator('.pdf-paging-group');assert await pager.count()==1
            assert await pager.evaluate("e=>!!e.closest('#it-output-actions')&&!e.closest('header')")
            assert not await page.locator('#it-output-inline').count()
            await open_actions()
            assert not await popup.get_by_role('combobox').count()
            assert await popup.get_by_role('button',name='Fit page width').is_visible()
            assert (await page.get_by_role('button',name='Next page').is_visible())
            popup_box=await popup.bounding_box()
            anchor=await action_toggle.bounding_box();area=await reader.bounding_box()
            assert popup_box['x']>=area['x']+5 and popup_box['x']+popup_box['width']<=vw-5,popup_box
            assert popup_box['x']<anchor['x']+anchor['width'] and popup_box['x']+popup_box['width']>anchor['x']
            assert popup_box['height']<180,popup_box # Decrease occlusion versus the three-row button bank.
            if view_shots:await page.screenshot(path=f'{view_shots}/view-dark-{vw}.png',animations='disabled')
            await close_actions();assert await action_toggle.evaluate('e=>e===document.activeElement')
            if stem:=os.environ.get('INSTANT_TEX_COMPACT_EVIDENCE'):await page.screenshot(path=f'{stem}-{vw}.png')
          # The narrowest 800px split still keeps the disclosure entirely
          # over PDF, wraps the presets, and exposes the keyboard controls.
          split=page.get_by_role('separator',name='Editor width')
          await split.press('End');await open_actions()
          popup_box=await popup.bounding_box();area=await reader.bounding_box()
          assert popup_box['x']>=area['x']+5 and popup_box['x']+popup_box['width']<=800-5,popup_box
          assert await popup.evaluate('e=>e.scrollWidth<=e.clientWidth')
          assert await popup.get_by_role('spinbutton',name='PDF zoom percentage').is_visible()
          if view_shots:await page.screenshot(path=f'{view_shots}/view-dark-800-tight.png',animations='disabled')
          await close_actions();await split.press('Enter')
          # A reading-only wide desk must not hit the old artificial 1,000px
          # display cap. This measures the actual canvas, not an outer card.
          await page.set_viewport_size({'width':1440,'height':820})
          await page.locator('.cm-content').focus();await page.keyboard.press('Control+Shift+f')
          await until("document.querySelector('#workspace').classList.contains('preview-only')")
          await until("document.querySelector('#workspace-pdf-reader canvas')?.getBoundingClientRect().width>1350")
          await until("document.querySelector('#workspace-pdf-reader canvas')?.width>1300") # Allow the independent fit resize to finish.
          assert await page.locator('#workspace-pdf-reader canvas').evaluate('c=>c.width*c.height<=2_400_000')
          # Repeat with the wider output-only raster and ensure a failed
          # theme paint retires the hidden canvas, keeps Save and can retry.
          await flip_without_flash('neutralLight')
          await flip_without_flash('neutralDark')
          await flip_without_flash('neutralLight')
          await page.evaluate("""()=>{
            const proto=CanvasRenderingContext2D.prototype,original=proto.getImageData;
            window.themePaintFault=false;
            proto.getImageData=function(...args){
              if(!window.themePaintFault&&!this.canvas.isConnected&&this.canvas.dataset.page==='2'){
                window.themePaintFault=true;proto.getImageData=original;throw new Error('test paint interrupted');
              }
              return original.apply(this,args);
            };
          }""")
          picker=await appearance_picker();await picker.select_option('neutralDark',force=True);await page.keyboard.press('Escape')
          retry=page.get_by_role('button',name='Retry page');await retry.wait_for()
          assert await page.evaluate('window.themePaintFault') and not await page.locator('#workspace-pdf-reader canvas').count()
          assert 'test paint interrupted' in await page.locator('.pdf-read-state').inner_text()
          await save_compiled()
          assert (tmp/'chosen.pdf').read_bytes()==(job/'main.pdf').read_bytes()
          await retry.click();await page.wait_for_function(pixel,arg=False)
          assert await retry.is_hidden() and await page.locator('#workspace-pdf-reader canvas').get_attribute('data-page')=='2'
          wide=await page.locator('#workspace-pdf-reader').evaluate('''s=>{const b=s.getBoundingClientRect(),p=s.querySelector('canvas').getBoundingClientRect();return {width:b.width,canvas:p.width,left:p.left-b.left,right:b.right-p.right}}''')
          assert 15<=wide['left']<=25 and 15<=wide['right']<=25 and abs(wide['left']-wide['right'])<=2,wide
          geometry.append({'window':1440,'mode':'read',**wide})
          if geom:=os.environ.get('INSTANT_TEX_GEOMETRY'):pathlib.Path(geom).write_text(json.dumps(geometry,indent=2))
          await page.keyboard.press('Control+Shift+f');await until("!document.querySelector('#workspace').classList.contains('preview-only')")
          await page.set_viewport_size({'width':1360,'height':820});await asyncio.sleep(.22)
          # Marker must overlap a visible independently located page-2 word.
          wx,wy=await word(2,'second');mark=await page.locator('.pdf-sync-mark').first.bounding_box()
          marks=await page.locator('.pdf-sync-mark').evaluate_all("els=>els.map(e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height]})")
          assert any(x-1<=wx<=x+w+1 and y-1<=wy<=y+h+1 for x,y,w,h in marks),(marks,wx,wy)
          if out:=os.environ.get('INSTANT_TEX_SYNC_EVIDENCE'):await page.screenshot(path=out)
          before_margin=calls.count('tex-inverse')
          # A blank margin must not turn a nearest-box heuristic into a jump.
          canvas=await page.locator('.pdf-sheet canvas').bounding_box();await page.mouse.dblclick(canvas['x']+5,wy)
          await until("document.querySelector('.pdf-sync-explanation').textContent.includes('margin')")
          assert await page.locator('.pdf-sync-note').text_content()==''
          assert not await page.locator('.pdf-sync-explanation').evaluate("e=>!!e.closest('header')")
          assert calls.count('tex-inverse')==before_margin
          x,y=await word(2,'Repeated');await page.mouse.dblclick(x,y)
          await until("document.activeElement?.classList.contains('cm-content')&&document.querySelector('.cm-activeLine')?.textContent.includes('Repeated measurements')")
          assert 'Repeated measurements' in await page.locator('.cm-activeLine').inner_text()
          # Reverse also works without a pointer from PDF.js's transcript.
          await page.keyboard.press('Shift+F5');await until("document.querySelector('.pdf-sync-note')?.textContent.includes('Line 13')")
          # Reaching either end must leave keyboard focus on the other page
          # control so Page Up/Down still work without another click.
          await open_actions();entry=page.get_by_role('textbox',name='PDF page number')
          assert await entry.input_value()=='2'
          await entry.fill('99');await entry.press('Enter');assert await entry.input_value()=='2'
          await entry.fill('1');await entry.press('Enter')
          await until("document.querySelector('#workspace-pdf-reader canvas')?.dataset.page==='1'")
          assert await page_value.inner_text()=='1/2'
          await entry.fill('2');await entry.press('Enter')
          await until("document.querySelector('#workspace-pdf-reader canvas')?.dataset.page==='2'")
          assert await page_value.inner_text()=='2/2'
          await page.locator('.pdf-prev').focus();await page.keyboard.press('PageUp')
          await until("document.querySelector('#workspace-pdf-reader canvas')?.dataset.page==='1' && document.activeElement?.matches('.pdf-next')")
          await page.keyboard.press('PageDown')
          await until("document.querySelector('#workspace-pdf-reader canvas')?.dataset.page==='2' && document.activeElement?.matches('.pdf-prev')")
          await page.keyboard.press('PageUp')
          await until("document.querySelector('#workspace-pdf-reader canvas')?.dataset.page==='1' && document.activeElement?.matches('.pdf-next')")
          await close_actions();assert await action_toggle.evaluate('e=>e===document.activeElement')
          await page.keyboard.press('PageDown');await until("document.querySelector('#workspace-pdf-reader canvas')?.dataset.page==='2'")
          await page.keyboard.press('PageUp');await until("document.querySelector('#workspace-pdf-reader canvas')?.dataset.page==='1'")
          transcript=page.locator('.pdf-text');assert await transcript.is_hidden()
          async def read_page_text():
            await open_actions();await page.get_by_role('button',name='Show page text').click()
            await transcript.wait_for();await page.locator('.pdf-sync-links > summary').wait_for()
            assert await popup.evaluate("e=>e.hidden&&e.inert&&getComputedStyle(e).display==='none'")
          await read_page_text();assert await transcript.locator('p').evaluate("p=>p.textContent.includes('Uncertainty')&&getComputedStyle(p).userSelect==='text'")
          await page.keyboard.press('Escape');assert await transcript.is_hidden()
          assert await page.locator('#output-compiled-tab').get_attribute('aria-selected')=='true'
          await read_page_text();source_links=page.locator('.pdf-sync-links > summary')
          assert await source_links.evaluate("e=>e.parentElement.nextElementSibling.matches('p') && getComputedStyle(e).listStyleType==='none' && !!e.querySelector('svg[aria-hidden=true]')")
          await transcript.locator('p').evaluate('e=>e.focus({preventScroll:true})');await page.keyboard.press('PageDown')
          assert await transcript.is_visible() and await page.locator('#workspace-pdf-reader canvas').get_attribute('data-page')=='1'
          await source_links.focus();await page.keyboard.press('Enter')
          link=page.locator('.pdf-sync-links button').filter(has_text='Uncertainty').first
          await link.focus();await page.keyboard.press('Enter')
          await until("!document.querySelector('#compile-dialog').open && document.activeElement?.classList.contains('cm-content')")
          assert 'Uncertainty' in await page.locator('.cm-activeLine').inner_text()
          assert calls.count('tex-build')==1 and calls.count('tex-inverse')>=before_margin+2
          # A real section generates a huge synthetic glue box to the right of
          # its heading in this engine. Only the printed number/title can be marked.
          await page.locator('.cm-line').filter(has_text='section{Calibration}').click();await page.keyboard.press('Shift+F5')
          await until("document.querySelector('.pdf-sync-note')?.textContent==='Line 5'")
          hx,hy=await word(1,'Calibration')
          marks=await page.locator('.pdf-sync-mark').evaluate_all("els=>els.map(e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height]})")
          assert any(x-1<=hx<=x+w+1 and y-1<=hy<=y+h+1 for x,y,w,h in marks),(hx,hy,marks)
          cb=await page.locator('.pdf-sheet canvas').bounding_box();heading=next(e for e in pages[0].findall('.//{*}word') if e.text=='Calibration')
          end=cb['x']+cb['width']*float(heading.attrib['xMax'])/float(pages[0].attrib['width'])
          assert all(x+w<=end+3 for x,y,w,h in marks),(end,marks)
          if out:=os.environ.get('INSTANT_TEX_HEADING_EVIDENCE'):await page.screenshot(path=out)
          # Any editor change makes the old map unreachable without a second build.
          await page.keyboard.type('x');await page.keyboard.press('Shift+F5')
          await until("document.querySelector('#workspace-build-notice').textContent.includes('Press F5 to compile this document')")
          await until("document.querySelector('#workspace-pdf').dataset.state==='stale'")
          assert not await page.locator('#compile-dialog').is_visible() and calls.count('tex-forward')==5
          assert not await page.locator('#workspace-pdf canvas').count()
          assert await page.locator('.pdf-state-action').inner_text()=='Recompile PDF'
          assert await page.locator('.pdf-empty h3').inner_text()=='PDF out of date'
          assert await page.locator('#output-compiled-tab').get_attribute('aria-describedby')=='workspace-pdf-outdated-description'
          assert await zoom_value.inner_text()=='—' and await page_value.is_hidden() and await chrome_positions()==positions
          await page.locator('#output-live-tab').click()
          assert await zoom_value.inner_text()=='100%' and await chrome_positions()==positions
          assert await page.locator('#preview-scroll').is_visible() and not await page.locator('#workspace-pdf').is_visible()
          assert calls.count('tex-build')==1
          assert not failures,failures
          await browser.close()
          if probe:probe.stdin.close();await asyncio.wait_for(probe.wait(),5)
          print('PASS: real local two-page PDF; text-clipped target at line 11 and heading 5 (no trailing glue); fixed mode targets and visible zoom through all output states, one PDF popup at 800/900/1440; frame-safe palette flip in split/output, recoverable paint failure, exact RGB, colored content, original print/forced-colors; page, zoom and reading position restored across modes and tabs; saved PDF byte-identical; keyboard and numbered paging, on-demand selectable transcript; blank-margin refusal; pointer and keyboard reverse (13, 8); stale-map refusal; one build.')
      finally:server.shutdown();server.server_close()
asyncio.run(main())
