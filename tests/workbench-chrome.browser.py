"""Exercise the *built app* with a synthetic local IPC fixture (never a live model).
Run npm run build, then python tests/workbench-chrome.browser.py. Optional
CHROME_EVIDENCE=/path receives real frontend screenshots and geometry.
"""
import asyncio, functools, http.server, json, os, shutil, threading
from pathlib import Path
from playwright.async_api import async_playwright,expect

ROOT=Path(__file__).resolve().parents[1]
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args):pass

async def run():
    dist=Path(os.environ.get('INSTANT_TEX_FRONTEND_DIST',ROOT/'dist')).resolve()
    server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(dist)))
    threading.Thread(target=server.serve_forever,daemon=True).start()
    site=f'http://127.0.0.1:{server.server_port}'
    out=os.environ.get('CHROME_EVIDENCE'); dest=Path(out) if out else None
    if dest:dest.mkdir(parents=True,exist_ok=True)
    pages=[];errors=[];blocked=[]
    # A test fixture, never written to an actual user project or used as the app default.
    tex='\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\n\\section{Deriving the decay constant}\nFor a series resistor and capacitor, Kirchhoff\'s law gives\n\\[ V_0=R\\,i(t) + V_C(t), \\qquad i(t)=C\\frac{dV_C}{dt}. \\]\nWith the capacitor initially discharged, the step response is\n\\[ V_C(t) = V_0\\left(1-e^{-t/\\tau}\\right), \\quad \\tau=RC. \\]\n'+''.join('\\subsection{Trial '+str(i)+'}\nThe fitted time constant is compared with the nominal value for this run.\n\\[ \\tau_{fit}='+str(100+i*2)+'\\,\\mathrm{ms}. \\]\n' for i in range(1,16))+'\\end{document}'
    try:
      async with async_playwright() as pw:
        browser=await pw.chromium.launch(executable_path=os.getenv('CHROMIUM') or shutil.which('chromium'),headless=True)
        for width,height,theme in [(1440,900,'light'),(1280,800,'light'),(900,650,'midnight'),(800,600,'midnight'),(540,480,'light')]:
          context=await browser.new_context(viewport={'width':width,'height':height},reduced_motion='reduce',locale='en-US')
          async def local_only(route):
            if route.request.url.startswith((site+'/','data:','blob:')):await route.continue_()
            else:blocked.append(route.request.url);await route.abort()
          await context.route('**/*',local_only)
          p=await context.new_page();p.set_default_timeout(5800);p.on('pageerror',lambda e: errors.append(str(e)));calls=[]
          async def local(_dispatch,data):
            c=data['command'];calls.append(c)
            if c=='workspace-load':return {'version':1,'active':'rc','recent':['rc'],'tabs':[{'id':'rc','name':'step-response.tex','text':tex,'assets':{},'dirty':False}]}
            if c=='appearance-load':return {'theme':theme}
            if c in ('chats-load','dictionary-load'):return []
            if c=='autocomplete-status':return {'phase':'off','device':'cpu','ready':False}
            if c=='tex-info':return {'available':False}
            if c=='codex-state':return {'installed':False}
            return None
          await p.expose_function('__testDispatch',local)
          await p.add_init_script("let decorated=true,max=false;window.__wCalls=[];window.__TAURI__={window:{getCurrentWindow:()=>({label:'main',isDecorated:async()=>decorated,setDecorations:async v=>{decorated=v},isMaximized:async()=>max,isFullscreen:async()=>false,startDragging:async()=>{},startResizeDragging:async()=>{},minimize:async()=>__wCalls.push('min'),toggleMaximize:async()=>{max=!max;__wCalls.push('max')},close:async()=>__wCalls.push('close')})},core:{invoke:async(...a)=>__testDispatch(...a)},event:{listen:async()=>()=>{}}}")
          await p.goto(site);await p.locator('#it-file-toggle').wait_for();await p.locator('#rendered .katex').first.wait_for();await p.evaluate('document.fonts.ready')
          await p.locator('.cm-scroller').evaluate('n=>n.scrollTop=0');await p.locator('#preview-scroll').evaluate('n=>n.scrollTop=0');await p.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
          box=await p.evaluate("""() => {const e=s=>document.querySelector(s), b=s=>e(s).getBoundingClientRect(), shown=s=>e(s)&&e(s).getClientRects().length>0;return {header:b('header.toolbar').height,seam:innerHeight-b('#workspace').bottom,railLast:getComputedStyle(e('#it-workbench-glass'),'::before').maskImage,frost:getComputedStyle(e('#it-workbench-glass'),'::before').backdropFilter,zoom:getComputedStyle(e('#preview-scroll')).maskImage,tab:b('#document-tabs').width,pdf:b('#it-typeset').width,scrollX:document.documentElement.scrollWidth>innerWidth,visibleMetric:!!shown('#render-status'),overlay:!!shown('#ai-toggle'),bodyJump:!!shown('#source-content-jump'),footer:!!e('#workspace-status'),rail:!!shown('.project-rail'),sourceHeader:!!shown('.source-controls'),wm:!!shown('#it-brand-mark img'),view:!!shown('#it-view-toggle'),alert:!!shown('#it-problems-alert'),rawEditorGap:b('.cm-scroller').top-b('header.toolbar').bottom}}""")
          assert box['header']==50 and abs(box['seam'])<1 and box['rawEditorGap']==-50,box
          assert '0, 0, 0, 0' in box['railLast'] and 'blur(' in box['frost'] and box['zoom']=='none',box
          assert box['tab']>65 and box['pdf']>=24 and not any(box[k] for k in ('scrollX','visibleMetric','overlay','bodyJump','footer','rail','sourceHeader','alert')),box
          assert box['wm'] and box['view'] and not await p.locator('#it-brand-mark').evaluate("e=>!!e.closest('button')"),box
          assert not await p.locator('#cursor,.it-menu-position').count()
          assert not await p.locator('#editor-position').is_visible()
          await p.locator('.it-compact-frame').wait_for()
          for selector in ('#it-window-minimize','#it-window-maximize','#it-window-maximize','#it-window-close'):await p.locator(selector).click()
          assert await p.evaluate('__wCalls')==['min','max','max','close']
          coords=await p.evaluate("""()=>['#it-brand-mark','#it-file-toggle','#document-tabs','#tab-new','#it-output-slot','#it-primary-tools','#it-view-toggle','#it-window-actions'].map(s=>{const r=document.querySelector(s).getBoundingClientRect();return [s,r.left,r.right,r.top,r.bottom]})""")
          assert all(a[2]<=b[1]+1 for a,b in zip(coords,coords[1:])) and coords[-1][2]<=width+.5,coords
          assert all(0<=r[3]<r[4]<=box['header'] for r in coords),coords
          # Compact chrome tightens the gap before the native window controls.
          assert coords[-1][1]-coords[-2][2]>=(4 if width<=640 else 6) and coords[-2][1]-coords[-3][2]<14,coords
          assert await p.locator('#it-output-slot #output-live-tab').count()==1
          assert not await p.locator('#workspace .output-tabs').count()
          await p.mouse.move(width//2,height-10)
          if dest:await p.screenshot(path=str(dest/f'chrome-{width}-{theme}.png'),animations='disabled')
          # These are the real native scrolling glyphs behind the material.
          # The document itself has no opacity ramp or post-process filter.
          for sel in ('.cm-scroller','#preview-scroll'):
            test=await p.locator(sel).evaluate("""async n=>{n.scrollTop=119;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
              const r=[...n.querySelectorAll('.cm-line,.render-block')].map(e=>e.getBoundingClientRect());return {under:r.some(b=>b.height>0&&b.top<48&&b.bottom>1),ordinary:getComputedStyle(n).filter==='none'&&getComputedStyle(n).maskImage==='none'};}""")
            assert test['under'] and test['ordinary'],(sel,test)
            await p.locator(sel).evaluate('n=>n.scrollTop=0')
          view=p.get_by_role('button',name='Editor layout',exact=True);panel=p.locator('#it-layout-choices');assert await view.count()==1
          workspace=p.locator('#it-file-menu #it-view-panel');menu=p.locator('#it-file-menu');hamburger=p.locator('#it-file-toggle')
          await p.evaluate("""()=>{const e=window.instantDebug.editor;
            e.dispatch({selection:{anchor:e.state.doc.line(4).from},scrollIntoView:true});e.focus();}""")
          await p.keyboard.press('ArrowRight')
          number=p.locator('.cm-lineNumbers .cm-activeLineGutter [title]')
          await expect(number).to_have_text('4')
          await expect(number).to_have_attribute('title','Line 4, column 2')
          await expect(p.get_by_role('region',name='Scrollable source')).to_have_accessible_description('Line 4, column 2')
          assert not await p.locator('.cm-lineNumbers [tabindex],#editor-position[aria-live]').count()
          await p.keyboard.press('Alt+v');await workspace.wait_for()
          await expect(menu.get_by_role('menuitem').last).to_have_accessible_name('Ask about the document…')
          assert await workspace.locator('#tool-project').evaluate('n=>n===document.activeElement')
          assert await p.get_by_role('menu').count()==1
          await p.keyboard.press('Home');assert await workspace.locator('[data-menu-back]').evaluate('n=>n===document.activeElement')
          await p.keyboard.press('Escape');assert await p.locator('.cm-content').evaluate('n=>n===document.activeElement')
          await view.click();await panel.wait_for()
          assert await panel.locator('[role=menuitemradio]').count()==3
          assert await panel.locator('[data-layout-mode=split]').get_attribute('aria-checked')=='true'
          await p.keyboard.press('Escape');assert await view.evaluate('n=>n===document.activeElement')
          for mode in ('write','read','split'):
            await view.click();await panel.locator('[data-layout-mode="'+mode+'"]').click();assert not await panel.is_visible()
            assert await view.is_visible() and await view.evaluate('n=>n===document.activeElement')
            assert await panel.locator('[data-layout-mode="'+mode+'"]').get_attribute('aria-checked')=='true'
          for tool,selector in [('project','.project-tool'),('structure','.project-tool'),('problems','#problems-panel')]:
            await hamburger.click();await menu.locator('[data-menu-open=tools]').click();row=workspace.locator('#problems-toggle' if tool=='problems' else '#tool-'+tool);assert await row.is_visible()
            await row.click();await p.locator(selector).wait_for();assert await menu.evaluate('e=>e.hidden&&e.inert')
            await p.keyboard.press('Escape');await p.locator(selector).wait_for(state='hidden')
          await p.locator('#it-file-toggle').click();await p.locator('[data-shell-command="appearance-toggle"]').click();await p.locator('#settings-dialog').wait_for()
          assert await p.locator('#it-file-menu').evaluate('e=>e.hidden&&e.inert');await p.keyboard.press('Escape')
          assert await p.locator('#it-file-toggle').evaluate('n=>document.activeElement===n')
          if dest:
            await p.locator('.cm-scroller').evaluate('n=>n.scrollTop=88');await p.locator('#preview-scroll').evaluate('n=>n.scrollTop=96')
            await p.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
            await p.screenshot(path=str(dest/f'chrome-{width}-{theme}-scrolled.png'),animations='disabled')
            await p.locator('.cm-scroller').evaluate('n=>n.scrollTop=0');await p.locator('#preview-scroll').evaluate('n=>n.scrollTop=0')
          # Zoom is an actual editable document preference rather than a label.
          await p.locator('#it-output-actions-toggle').click();await p.get_by_role('spinbutton',name='Instant zoom percentage').fill('130');await p.get_by_role('spinbutton',name='Instant zoom percentage').press('Enter')
          await p.wait_for_function("document.getElementById('zoom-label').textContent==='130%'");assert await p.locator('#paper').evaluate('e=>parseFloat(getComputedStyle(e).zoom)')==1.3
          await p.get_by_role('spinbutton',name='Instant zoom percentage').fill('100');await p.get_by_role('spinbutton',name='Instant zoom percentage').press('Enter');await p.keyboard.press('Escape')
          assert await p.locator('#it-output-actions').evaluate('e=>e.hidden&&e.inert')
          # Both output paths remain separate; entering Build never authorizes
          # a job, a package download, or a call to a model.
          await p.locator('#it-typeset').click();assert await p.locator('#compile-dialog[open]').count()==0
          await p.locator('#export-toggle').click();assert await p.locator('#export-options').is_visible();await p.locator('#compile-open').click();await p.locator('#compile-dialog[open]').wait_for();await p.keyboard.press('Escape')
          await p.locator('#it-file-toggle').click();await p.locator('[data-shell-command="appearance-toggle"]').click();await p.locator('[data-settings-page="suggestions"]').click();await p.locator('#settings-suggestions').wait_for();await p.keyboard.press('Escape')
          await p.locator('#it-file-toggle').click();await menu.locator('[data-menu-open=tools]').click();await p.locator('[data-shell-command="ai-toggle"]').click();await p.locator('#ai-panel').wait_for();await p.keyboard.press('Escape');await p.locator('#ai-panel').wait_for(state='hidden')
          await p.locator('#it-file-toggle').click();await menu.locator('[data-menu-open=navigate]').click();await p.locator('[data-shell-command="source-content-jump"]').click();assert await p.locator('.cm-content').evaluate('e=>e===document.activeElement')
          await p.keyboard.press('Control+Shift+f');await p.locator('#workspace.preview-only').wait_for();assert await p.locator('#preview-scroll').evaluate('e=>e===document.activeElement');await p.keyboard.press('Escape');assert 'preview-only' not in (await p.locator('#workspace').get_attribute('class') or '')
          # Enter a genuinely malformed display formula, rather than injecting
          # an artificial DOM block. It follows the active palette in fixtures.
          file_name=p.locator('.tab-file-name').first;close=p.locator('#document-tab-actions .tab-close').first
          original_size=await file_name.bounding_box();original_close=await close.bounding_box()
          assert await file_name.text_content()=='step-response.tex'
          await p.locator('.cm-content').focus();await p.keyboard.press('Control+End')
          await p.keyboard.press('Control+a');await p.keyboard.insert_text('\\documentclass{article}\n\\begin{document}\n\\[\\notARealTeXCommand{2}\\]\n\\end{document}')
          await p.locator('#document-tab-actions .tab-close[data-unsaved]').wait_for()
          assert await file_name.text_content()=='step-response.tex' and await file_name.bounding_box()==original_size
          assert await close.bounding_box()==original_close
          assert await p.evaluate('document.scrollingElement.scrollHeight===innerHeight && document.scrollingElement.scrollTop===0')
          assert await file_name.evaluate("""e=>{
            const b=e.closest('button'),s=getComputedStyle(e,'::before');
            const dotLeft=b.getBoundingClientRect().left+parseFloat(s.left),dotRight=dotLeft+parseFloat(s.width);
            return b.hasAttribute('data-unsaved')&&parseFloat(s.width)>=4&&dotLeft>b.getBoundingClientRect().left&&dotRight<=e.getBoundingClientRect().left-3;
          }""")
          assert await close.evaluate("e=>getComputedStyle(e.querySelector('svg')).visibility==='visible'")
          assert await p.locator('.tab-label.active').get_attribute('aria-label')=='step-response.tex, unsaved changes'
          await close.hover()
          assert await close.evaluate("e=>getComputedStyle(e.querySelector('svg')).visibility==='visible'")
          assert await close.get_attribute('aria-label')=='Close step-response.tex'
          await p.locator('#rendered .unfinished').first.wait_for()
          # relative luminance of the actual rendered ink and fill, sampled
          # via a canvas so modern color(srgb)/color-mix values are supported.
          ink,fill=await p.locator('#rendered .unfinished').first.evaluate("""el=>{const ctx=document.createElement('canvas').getContext('2d');return ['color','backgroundColor'].map(k=>{ctx.fillStyle=getComputedStyle(el)[k];ctx.fillRect(0,0,1,1);const c=Array.from(ctx.getImageData(0,0,1,1).data).slice(0,3).map(v=>{const n=v/255;return n<=.04045?n/12.92:((n+.055)/1.055)**2.4;});return .2126*c[0]+.7152*c[1]+.0722*c[2]})}""")
          assert (max(ink,fill)+.05)/(min(ink,fill)+.05)>4.5 and (fill<.20 if theme=='midnight' else fill>.60),(theme,ink,fill)
          assert 'tex-build' not in calls and not any(c in calls for c in ('codex-login','codex-ask','codex-work')),calls
          pages.append((width,theme,box));await context.close()
        await browser.close()
      assert not errors and not blocked,(errors,blocked)
      print(json.dumps({'screens':pages,'pageErrors':errors,'offsiteRequests':blocked},indent=2));
      if dest:(dest/'chrome-proof.json').write_text(json.dumps(pages,indent=2))
    finally:server.shutdown();server.server_close()
if __name__=='__main__':asyncio.run(run())
