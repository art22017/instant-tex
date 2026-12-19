"""Fresh system palette, real TeX glyphs, user-controlled split, no document mutation."""
import argparse,base64,json,re,threading
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from serve import Host

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--dist',required=True,type=Path);parser.add_argument('--chromium',required=True)
    parser.add_argument('--out',type=Path);opt=parser.parse_args()
    if opt.out:opt.out.mkdir(parents=True,exist_ok=True)
    here=Path(__file__).with_name('instant-document-appearance.py')
    import runpy
    sample=runpy.run_path(str(here))['SOURCE']
    sample=sample.replace('Two turning points are enough','For $A_0=6.40\\,\\mathrm{mm}$, two turning points are enough')
    host=Host(opt.dist);service=threading.Thread(target=host.serve_forever,daemon=True);service.start()
    results=[]
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=opt.chromium,headless=True,ignore_default_args=['--hide-scrollbars'])
            for scheme in ['light','dark']:
                ctx=browser.new_context(viewport={'width':1280,'height':750},color_scheme=scheme,reduced_motion='reduce')
                ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(host.origin()+'/') or r.request.url.startswith(('data:','blob:')) else r.abort())
                tab={'id':'report','name':'decay-analysis.tex','dirty':False,'assets':{'trace.png':{'mime':'image/png','data':base64.b64encode((Path(__file__).resolve().parents[2]/'examples'/'plot.png').read_bytes()).decode()}},'text':sample}
                seed={'workspace':{'version':1,'active':'report','recent':['report'],'tabs':[tab]}}
                ctx.add_init_script('if(!sessionStorage.getItem("neutral-seed")){localStorage.setItem("instant-tex:disposable-host:1:session",JSON.stringify('+json.dumps(seed)+'));sessionStorage.setItem("neutral-seed","yes");}')
                g=ctx.new_page();g.goto(host.origin()+'/?regression');g.locator('#rendered .katex').first.wait_for();g.evaluate('document.fonts.ready')
                assert g.locator('html').get_attribute('data-appearance')=='system';assert g.locator('html').get_attribute('data-theme')==scheme
                colors=g.evaluate("""() => {const root=getComputedStyle(document.documentElement);return Object.fromEntries(['surface','page','code','ink','accent'].map(k=>[k,root.getPropertyValue('--'+k).trim()]));}""")
                for role in ['surface','page','code']:
                    rgb=bytes.fromhex(colors[role][1:]);assert max(rgb)-min(rgb)<=3,(scheme,role,rgb)
                gutter=g.locator('.cm-gutters').evaluate('e=>[getComputedStyle(e).borderInlineEndWidth,getComputedStyle(e).backgroundColor]')
                assert gutter[0]=='1px' and gutter[1]!='rgba(0, 0, 0, 0)',gutter
                g.locator('.cm-content').focus();line=g.locator('.cm-activeLine').first
                assert line.evaluate('e=>getComputedStyle(e).backgroundColor') in ['rgba(0, 0, 0, 0)','transparent']
                def token(line,needles):
                    return line.evaluate("""(el,keys)=>{const a=[],it=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);while(it.nextNode())a.push(it.currentNode);return keys.map(k=>{const i=el.textContent.indexOf(k);if(i<0)throw Error('Missing '+k);let off=0;for(const n of a){if(off+n.length>i)return getComputedStyle(n.parentElement).color;off+=n.length;}});}""",needles)
                actual=token(g.locator('.cm-line').filter(has_text='two turning points').first,['$',r'\mathrm','6.40','{'])
                environment=token(g.locator('.cm-line').filter(has_text=r'\begin{document}').first,[r'\begin','document','{'])
                assert len(set(actual))==4 and len(set(environment))==3,(actual,environment)
                g.locator('#it-view-toggle').focus();g.mouse.move(1279,0)
                view=g.locator('#preview-scroll')
                g.wait_for_function("!document.querySelector('#preview-scroll').classList.contains('it-scrolling')")
                def stroke():return view.evaluate("e=>parseFloat(getComputedStyle(e,'::-webkit-scrollbar').width)-parseFloat(getComputedStyle(e,'::-webkit-scrollbar-thumb').borderLeftWidth)-parseFloat(getComputedStyle(e,'::-webkit-scrollbar-thumb').borderRightWidth)")
                assert stroke()==2,stroke()
                view.evaluate("e=>e.scrollTop=50");g.wait_for_function("document.querySelector('#preview-scroll').classList.contains('it-scrolling')")
                assert stroke()==4,stroke();view.evaluate("e=>e.scrollTop=0")
                divider=g.locator('#divider')
                def width():return int(divider.get_attribute('aria-valuenow'))
                def want(value):expect(divider).to_have_attribute('aria-valuenow',str(value))
                want(41)
                if opt.out:
                    g.mouse.move(1279,0);g.screenshot(path=str(opt.out/f'fresh-neutral-{scheme}-1280.png'),animations='disabled')
                g.set_viewport_size({'width':900,'height':700});want(46);g.set_viewport_size({'width':1440,'height':800});want(40)
                assert g.evaluate('localStorage.getItem("instant-tex:split-width:v1")') is None
                divider.focus();g.keyboard.press('ArrowRight');want(42);g.set_viewport_size({'width':900,'height':700});want(42)
                g.reload();want(42);divider.focus();g.keyboard.press('Enter');want(46);assert g.evaluate('localStorage.getItem("instant-tex:split-width:v1")') is None
                box=divider.bounding_box();g.mouse.move(box['x']+box['width']/2,box['y']+100);g.mouse.down();g.mouse.move(900*.60,box['y']+100,steps=6);g.mouse.up();want(60)
                g.set_viewport_size({'width':1440,'height':800});want(60);divider.dblclick();want(40)
                assert g.evaluate('instantDebug.editor.state.doc.toString()')==sample
                results.append({'os':scheme,'freshIDE':colors,'gutter':gutter,'mathFenceMacroNumberBrace':actual,'commandEnvironmentBrace':environment,'sourceAutoPercent':[46,41,40],'manualPersistAndReset':True,'thumbStrokeIdleVsActive':[2,4]});ctx.close()
            browser.close()
    finally:host.shutdown();host.server_close();service.join()
    print(json.dumps(results,indent=2))
if __name__=='__main__':main()
