"""Check the production-built Instant surface using actual Chromium.
Run npm run build first; set CHROMIUM to a local Chromium if needed.
The Tauri bridge is ephemeral; this test never starts a model or compiler.
Set INLINE_MATH_EVIDENCE to save synthetic screenshots and machine-readable data.
"""
import asyncio
import functools
import http.server
import json
import os
from pathlib import Path
import shutil
import threading
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[1]
SOURCE = (ROOT / 'tests/fixtures/inline-math.tex').read_text(encoding='utf-8')
DIST = Path(os.environ.get('INSTANT_TEX_FRONTEND_DIST', ROOT / 'dist')).resolve()
EVIDENCE = os.environ.get('INLINE_MATH_EVIDENCE')
OBSERVE = r'''() => {
  const scroller=document.querySelector('#preview-scroll'), scrollerBox=scroller.getBoundingClientRect();
  const entries=[...document.querySelectorAll('#rendered .katex')].map(k=>{
    const tex=k.querySelector('annotation').textContent.trim();
    const inline=k.closest('p');
    const container=inline||k.closest('.katex-display');
    const p=container.getBoundingClientRect(), scale=p.width/(container.offsetWidth||p.width);
    const threshold=9*scale;
    const bases=[...k.querySelectorAll('.katex-html > .base')].map(b=>b.getBoundingClientRect());
    const bottoms=[];
    for(const b of bases)if(!bottoms.some(y=>Math.abs(b.bottom-y)<threshold))bottoms.push(b.bottom);
    const rounded=n=>Math.round(n*100)/100;
    const mml=k.querySelector('math').outerHTML;
    const char=k.nextSibling?.nodeType===3?k.nextSibling.textContent[0]:'';
    const tail=k.querySelector('.tex-math-tail-glyph');
    let punctuation=null;
    if(inline&&tail){
      punctuation=Math.abs(tail.getBoundingClientRect().bottom-bases.at(-1).bottom)<threshold;
    }else if(inline&&char&&'.,;:)'.includes(char)){
      const r=document.createRange();r.setStart(k.nextSibling,0);r.setEnd(k.nextSibling,1);
      punctuation=Math.abs(r.getBoundingClientRect().bottom-bases.at(-1).bottom)<threshold;
    }
    return {tex,inline:!!inline,compact:k.classList.contains('tex-inline-compact'),lines:bottoms.length,
      contained:bases.every(b=>b.left>=p.left-1&&b.right<=p.right+1),
      physicallyVisibleAcrossViewport:bases.every(b=>b.left>=scrollerBox.left-1&&b.right<=scrollerBox.left+scroller.clientWidth+1),positions:bases.map(b=>[b.x-p.x,b.y-p.y,b.width].map(rounded)),
      pWidth:rounded(p.width),pHeight:rounded(p.height),punctuation,mml,display:getComputedStyle(k).display,
      sourceHasExplicitBreak:tex.includes('\\allowbreak')};
  });
  return {entries,fit:scroller.scrollWidth<=scroller.clientWidth+1};
}'''
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_): pass

async def main():
    assert (DIST / 'index.html').is_file()
    out = Path(EVIDENCE).resolve() if EVIDENCE else None
    if out: out.mkdir(parents=True, exist_ok=True)
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(DIST)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    origin = f'http://127.0.0.1:{server.server_port}'
    errors, blocked, results = [], [], {}
    tab = {'id':'inline-proof', 'name':'Проверка переноса.tex','text':SOURCE,'assets':{},'dirty':False}
    try:
        async with async_playwright() as pw:
            browser = await pw.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'),headless=True)
            for width, height in ((800,560),(1280,820)):
                context = await browser.new_context(viewport={'width':width,'height':height},locale='ru-RU',color_scheme='light',service_workers='block')
                p = await context.new_page();p.set_default_timeout(6500)
                p.on('pageerror',lambda e: errors.append(str(e)))
                payloads=[]
                async def intercept(route):
                    url=route.request.url
                    if url.startswith(origin+'/') or url.startswith(('blob:','data:')):await route.continue_()
                    else:blocked.append(url);await route.abort()
                await context.route('**/*',intercept)
                async def bridge(_, payload):
                    name=payload['command']
                    assert name not in ('codex-login','codex-ask','codex-work','tex-build'),name
                    if name=='workspace-load':return {'version':1,'active':tab['id'],'recent':[tab['id']],'tabs':[tab]}
                    if name in ('dictionary-load','chats-load'):return []
                    if name=='export-capabilities':return {'instantPreview':True}
                    if name=='export-draft':
                        payloads.append(payload['value']);return 'synthetic-fixture.'+payload['value']['format']
                    if name=='autocomplete-status':return {'phase':'off','device':'cpu','ready':False}
                    return None
                await p.expose_function('__inlineFixture',bridge)
                await p.add_init_script("window.__TAURI__={core:{invoke:async(...a)=>window.__inlineFixture(...a)},event:{listen:async()=>()=>{}}};")
                async def until(expr, seconds=10):
                    for _ in range(int(seconds*20)):
                        if await p.evaluate(expr):return
                        await asyncio.sleep(.05)
                    raise AssertionError((expr,errors))
                await p.goto(origin+'/');await until("window.instantDebug?.editor && document.querySelectorAll('#rendered .katex').length>=10")
                await p.evaluate('document.fonts.ready')
                await p.wait_for_timeout(160)
                snapshot=await p.evaluate(OBSERVE)
                entries=snapshot['entries']
                first=next(x for x in entries if x['tex']=='f(x)=x^2')
                long=next(x for x in entries if x['tex'].startswith('S=x_1'))
                assert first['compact'] and first['lines']==1 and first['contained'],first
                assert long['inline'] and not long['compact'] and long['lines']>=2 and long['contained'] and long['punctuation'],long
                assert not any(x['compact'] for x in entries if not x['inline'] or x['sourceHasExplicitBreak'] or x['tex'].startswith(r'\left') or x['tex']=='x')
                assert all(x['punctuation'] for x in entries if x['compact'] and x['punctuation'] is not None),entries
                assert snapshot['fit']
                if width==800:
                    sized=r'''(max) => {const k=[...document.querySelectorAll('#rendered p .katex')].find(x=>x.querySelector('annotation').textContent==='f(x)=x^2');k.closest('p').style.inlineSize=max;}'''
                    await p.evaluate(sized,'75px')
                    bounded=next(x for x in (await p.evaluate(OBSERVE))['entries'] if x['tex']=='f(x)=x^2')
                    assert bounded['compact'] and bounded['display']=='inline-block' and bounded['lines']==2 and bounded['contained'],bounded
                    await p.evaluate(sized,'')
                if out:await p.screenshot(path=str(out/f'{width}-actual.png'))
                # Simulate the exact source selected in the on-screen math,
                # not a submission to the external assistant.
                await p.evaluate(r'''() => {const k=[...document.querySelectorAll('#rendered .katex')].find(x=>x.querySelector('annotation').textContent==='f(x)=x^2');
                  const r=document.createRange();r.selectNodeContents(k.querySelector('.katex-html > .base'));const s=getSelection();
                  s.removeAllRanges();s.addRange(r);document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true}));}''')
                visual=await p.evaluate(r'''() => [...document.querySelectorAll('#rendered .katex')].find(x=>x.querySelector('annotation').textContent==='f(x)=x^2').querySelector('.katex-html').textContent''')
                await p.locator('#selection-ai').click()
                await until("!document.querySelector('#ai-panel').hidden && !document.querySelector('#ai-selection').hidden")
                excerpt=p.locator('#ai-selection .katex')
                assert await excerpt.locator('.katex-html').text_content()==visual
                assert await excerpt.evaluate("e=>getComputedStyle(e).display")=='inline'
                await p.keyboard.press('Escape')
                await p.evaluate('getSelection().removeAllRanges()')
                # Print styles and both export payloads never see the decoration.
                await p.emulate_media(media='print')
                assert all(x['display']=='inline' for x in (await p.evaluate(OBSERVE))['entries'] if x['compact'])
                await p.emulate_media(media='screen')
                for option in ('#pdf','#png'):
                    await p.locator('#it-file-toggle').click();await p.locator('[data-menu-open=preview-export]').click();await p.locator(option).click()
                await p.wait_for_timeout(60)
                assert [x['format'] for x in payloads]==['pdf','png'],payloads
                assert all('tex-inline-compact' not in x['html'] and 'application/x-tex' in x['html'] for x in payloads)
                assert 'tex-page-break' in payloads[0]['html'] and 'tex-page-break' not in payloads[1]['html']
                if width==800:
                    await p.locator('#divider').focus();await p.keyboard.press('End')
                    assert await p.locator('#divider').get_attribute('aria-valuenow')=='75'
                    for zoom in (220,250):
                        await p.locator('#it-output-actions-toggle').click()
                        await p.get_by_role('spinbutton',name='Instant zoom percentage').fill(str(zoom));await p.get_by_role('spinbutton',name='Instant zoom percentage').press('Enter')
                        assert await p.locator('#zoom-label').text_content()==f'{zoom}%'
                        await p.keyboard.press('Escape')
                        assert await p.locator('#it-output-actions').evaluate('e=>e.hidden&&e.inert')
                        await p.wait_for_timeout(170)
                        narrow=await p.evaluate(OBSERVE)
                        small=next(x for x in narrow['entries'] if x['tex']=='f(x)=x^2')
                        assert small['compact'] and small['display']=='inline' and small['lines']>=2 and small['physicallyVisibleAcrossViewport'],small
                        if zoom==220:assert small['contained'],small
                        display=p.locator('#rendered .katex-display[tabindex="0"]').last
                        assert await display.count()==1
                        await display.focus()
                        await display.evaluate('e=>e.scrollLeft=40')
                        assert await display.evaluate('e=>e.scrollLeft')>0
                        results[f'narrow-{zoom}']={'shortLines':small['lines'],'shortWidth':small['pWidth'],'shortWithinParagraph':small['contained'],'shortVisibleAcrossViewport':True,'displayScrollable':True}
                results[f'{width}']={'shortLines':first['lines'],'shortPHeight':first['pHeight'],'longLines':long['lines'],'punctuation':True,'selectionPreserved':True,'printAndPngDetached':True}
                await context.close()
            await browser.close()
    finally:
        server.shutdown()
        server.server_close()
    assert not errors and not blocked,(errors,blocked)
    if out:(out/'browser-results.json').write_text(json.dumps(results,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps(results,ensure_ascii=False))

if __name__=='__main__':asyncio.run(main())
