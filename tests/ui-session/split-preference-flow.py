"""Production Chromium: persist the intentional split only, preserve reading anchors."""
import argparse, hashlib, json, re, threading
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright
from serve import Host
KEY='instant-tex:split-width:v1'

def main():
    a=argparse.ArgumentParser();a.add_argument('--dist',type=Path,required=True);a.add_argument('--chromium',required=True);a.add_argument('--out',required=True,type=Path);a.add_argument('--baseline',action='store_true')
    o=a.parse_args();o.out.mkdir(parents=True,exist_ok=True)
    host=Host(o.dist);t=threading.Thread(target=host.serve_forever,daemon=True);t.start()
    origin=host.origin();blocked=[];errors=[];report={}
    def instrument(c,width=None,workspace=False):
        token=repr(KEY)
        init=f"""(()=>{{
          if(location.origin!=={json.dumps(origin)})return;
          const key={token}, seed={json.dumps(width)};
          if(seed!==null)localStorage.setItem(key,seed);
          if({str(workspace).lower()})localStorage.setItem('instant-tex:disposable-host:1:session',JSON.stringify({{workspace:{{version:1,active:'old',recent:['old'],splitWidth:74,sourceWidth:74,tabs:[{{id:'old',name:'Раньше',text:'Тестовый старый черновик',dirty:true,assets:{{}}}}]}},bindings:{{}}}}));
          window.widthWrites=[];window.lastSplitPointer=null;
          document.addEventListener('pointerdown',e=>{{if(e.target.id==='divider')lastSplitPointer=e.pointerId;}},true);
          const write=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){{if(k===key)widthWrites.push(String(v));return write.call(this,k,v);}};
        }})();"""
        c.add_init_script(init)
        c.on('page',lambda g:g.on('pageerror',lambda e:errors.append(str(e))))
        def route(r):
            u=urlsplit(r.request.url)
            if u.scheme in ('data','blob') or u.scheme+'://'+u.netloc==origin:r.continue_()
            else:blocked.append(r.request.url);r.abort()
        c.route('**/*',route)
    def fresh(c,actual_first=False):
        g=c.new_page();g.set_default_timeout(6500)
        g.goto(origin+'/?regression'+('&first-run' if actual_first else ''))
        expect(g.locator('.cm-content')).to_be_visible()
        g.evaluate('document.fonts.ready')
        return g
    def sep(g):return g.get_by_role('separator',name='Editor width',include_hidden=True)
    def val(g):return int(sep(g).get_attribute('aria-valuenow'))
    def now(g):return g.evaluate('(key)=>[localStorage.getItem(key),widthWrites]',KEY)
    def choose(g,mode):
        g.keyboard.press('Alt+v');g.locator('#it-view-panel [data-layout-mode="'+mode+'"]').click()
    def verify(g,w):
        d=sep(g)
        assert val(g)==w and d.get_attribute('aria-valuetext')==str(w)+'%'
        assert g.locator('#workspace').evaluate("e=>getComputedStyle(e).getPropertyValue('--source-width').trim()")==str(w)+'%'
    def wheel_chunk(g):
        doc='\\begin{document}\n\\section{Калибровка}\n'+''.join(
           'Серия %03d. Независимые измерения записаны как отдельные строки для проверки места чтения.\n\n'%i
           for i in range(115))+'\\end{document}'
        g.locator('#tab-new').click();g.get_by_role('button',name=re.compile('TeX fragment')).click()
        g.keyboard.insert_text(doc);g.keyboard.press('Control+Home');expect(g.locator('#rendered')).to_contain_text('Калибровка')
        src=g.locator('.cm-scroller');pv=g.locator('#preview-scroll')
        src.hover(position={'x':38,'y':90});g.mouse.wheel(0,580);g.wait_for_timeout(175)
        pv.hover(position={'x':45,'y':100});g.mouse.wheel(0,820);g.wait_for_timeout(420)
    def anchor(g,sel):
        return g.locator(sel).evaluate(r"""e=>{
            const y=e.getBoundingClientRect().top+e.clientTop;
            const child=[...e.querySelectorAll(e.id==='preview-scroll'?'#rendered>.render-block':'.cm-line')].find(x=>x.getBoundingClientRect().bottom>y+6&&x.textContent.trim());
            return {key:child?.textContent.match(/Серия \d+/)?.[0],first:child?.textContent.slice(0,34),y:child?Math.round(child.getBoundingClientRect().top-y):null,top:e.scrollTop,width:e.clientWidth};
        }""")
    def pair(g):return [anchor(g,'.cm-scroller'),anchor(g,'#preview-scroll')]
    def drag(g,w):
        d=sep(g).bounding_box();box=g.locator('#workspace').bounding_box();y=d['y']+d['height']/3
        g.mouse.move(d['x']+d['width']/2,y);g.mouse.down();g.mouse.move(box['x']+box['width']*w/100,y,steps=8)
    try:
      with sync_playwright() as p:
        b=p.chromium.launch(executable_path=o.chromium,headless=True,args=['--disable-dev-shm-usage'])
        if o.baseline:
          with b.new_context(viewport={'width':1280,'height':720}) as c:
            instrument(c);g=fresh(c);verify(g,50);sep(g).focus();g.keyboard.press('End');verify(g,75)
            before=now(g);g.close();g=fresh(c);verify(g,50)
            report['baseline']={'beforeReopen':75,'afterReopen':50,'store':before}
        else:
          for width in (800,1280):
            with b.new_context(viewport={'width':width,'height':720},locale='ru-RU',reduced_motion='reduce') as c:
                instrument(c);g=fresh(c,actual_first=True);verify(g,48 if width==800 else 41);assert now(g)==[None,[]]
                expect(g.get_by_role('button',name='Show preamble')).to_be_visible()
                drag(g,68);verify(g,68);assert now(g)==[None,[]]
                g.mouse.up();assert now(g)==['68',['68']]
                drag(g,43);verify(g,43)
                pointer=g.evaluate('lastSplitPointer')
                sep(g).dispatch_event('pointercancel',{'pointerId':pointer,'isPrimary':True,'bubbles':True})
                g.mouse.up();verify(g,68);assert now(g)==['68',['68']]
                sep(g).click();verify(g,68);assert now(g)==['68',['68']]
                sep(g).focus();g.keyboard.press('Home');verify(g,25);g.keyboard.press('ArrowRight');verify(g,27)
                g.keyboard.press('End');verify(g,75);g.keyboard.press('End');g.keyboard.press('Shift+ArrowLeft')
                assert now(g)==['75',['68','25','27','75']]
                for mode in ('write','read'):
                    choose(g,mode);expect(sep(g)).to_be_hidden()
                    sep(g).dispatch_event('keydown',{'key':'Home','code':'Home','bubbles':True})
                    assert now(g)==['75',['68','25','27','75']]
                choose(g,'split');expect(sep(g)).to_be_visible();verify(g,75)
                g.set_viewport_size({'width':800 if width==1280 else 1280,'height':720});verify(g,75)
                assert now(g)==['75',['68','25','27','75']]
                g.close();g=fresh(c);verify(g,75);assert now(g)==['75',[]]
                sep(g).focus()
                for _ in range(12):g.keyboard.press('ArrowLeft') # 75 -> 51, by accepted keys
                verify(g,51);wheel_chunk(g)
                before=pair(g);assert all(x['key'] for x in before),before
                size=now(g);drag(g,62);g.mouse.up();g.wait_for_timeout(450)
                live=pair(g);verify(g,62);assert now(g)==['62',[*size[1],'62']]
                assert [x['key'] for x in before]==[x['key'] for x in live],{'stage':'after drag','width':width,'before':before,'after':live}
                choose(g,'read');g.wait_for_timeout(220);choose(g,'split');g.wait_for_timeout(450)
                again=pair(g);assert [x['key'] for x in live]==[x['key'] for x in again],{'stage':'after reading','width':width,'old':live,'new':again}
                saved=g.evaluate("""()=>{const s=fixtureProbe.inspect().session.workspace; const t=s.tabs.find(t=>t.id===s.active); return {instant:t.previewViewport,scroll:t.previewScroll,source:t.sourceViewport,widthFields:['splitWidth','sourceWidth'].filter(k=>Object.hasOwn(s,k))};}""")
                assert saved['widthFields']==[],saved
                g.close();g=fresh(c);verify(g,62);g.wait_for_timeout(450);restored=pair(g)
                assert [x['key'] for x in again]==[x['key'] for x in restored],{'stage':'after reopen','width':width,'old':again,'new':restored,'saved':saved}
                assert now(g)==['62',[]]
                report[str(width)]={'noStartupWriteAndFreshFoldStillHappens':True,'committedDragOnly':True,'cancelledDragAndClickNoWrite':True,'keyboardBoundsAndModifiedKeys':True,'hiddenLayoutsAndViewportResizeNoWidthWrite':True,'ariaRestored':[75,62],'anchors':{'initial':before,'dragged':live,'afterReading':again,'reopened':restored}}
          invalid=[]
          for seed in ('0','100','75.5',' 62','[75]','NaN'):
            with b.new_context(viewport={'width':1000,'height':700}) as c:
                instrument(c,width=seed,workspace=True);g=fresh(c);verify(g,44);assert now(g)==[seed,[]]
                expect(g.locator('#document-tabs [aria-selected=true]')).to_have_attribute('title','Раньше')
                invalid.append(seed)
          with b.new_context(viewport={'width':800,'height':700}) as c:
            instrument(c,width='64',workspace=True)
            c.add_init_script(f"""if(location.origin==={json.dumps(origin)})localStorage.setItem(
              'instant-tex:workspace-layout:v1',JSON.stringify({{mode:'write',writing:'write'}}));""")
            g=fresh(c);expect(sep(g)).to_be_hidden();verify(g,64)
            choose(g,'split');expect(sep(g)).to_be_visible()
            verify(g,64);assert now(g)==['64',[]]
          report['validStoredWidthRestoresWhileDividerHidden']=True
          report['ignoredStoredGarbageOrImportedWorkspaceWidth']=invalid
        b.close()
    finally: host.shutdown();host.server_close();t.join()
    assert not blocked and not errors,(blocked,errors)
    report['entrySHA256']=hashlib.sha256((o.dist/'index.html').read_bytes()).hexdigest()
    (o.out/'result.json').write_text(json.dumps(report,ensure_ascii=False,indent=2));print(json.dumps(report,ensure_ascii=False))
if __name__=='__main__':main()
