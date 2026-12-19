"""Measure the shipped 900px workbench, including actual painted native scrollbar pixels."""
import argparse,io,json,re,threading
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright,expect
from serve import Host

def rgb(s):
    if s.startswith('#'):return tuple(int(s[i:i+2],16) for i in [1,3,5])
    if s.startswith('color(srgb'):return tuple(round(float(x)*255) for x in s[11:-1].split()[:3])
    return tuple(map(int,re.findall(r'\d+',s)[:3]))
def ratio(a,b):
    def lum(col):
        def linear(v):
            k=v/255;return k/12.92 if k<=.04045 else ((k+.055)/1.055)**2.4
        return sum(linear(v)*w for v,w in zip(col,[.2126,.7152,.0722]))
    x,y=sorted((lum(a),lum(b)));return (y+.05)/(x+.05)
def matches(a,b):
    return max(abs(i-j) for i,j in zip(a,b))<=3

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--dist',required=True,type=Path);parser.add_argument('--chromium',required=True)
    parser.add_argument('--out',type=Path);parser.add_argument('--source',type=Path,default=Path(__file__).resolve().parents[1]/'fixtures'/'period-two-pages.body.tex')
    opt=parser.parse_args();source=opt.source.read_text();name=opt.source.name
    if opt.out:opt.out.mkdir(parents=True,exist_ok=True)
    host=Host(opt.dist);service=threading.Thread(target=host.serve_forever,daemon=True);service.start()
    results=[]
    try:
        with sync_playwright() as pw:
            # Playwright's testing-only --hide-scrollbars switch doesn't represent
            # desktop WebView2; test real native rails, not a harness preference.
            browser=pw.chromium.launch(executable_path=opt.chromium,headless=True,ignore_default_args=['--hide-scrollbars'])
            for theme in ['neutralLight','neutralDark','light','dark','midnight']:
                ctx=browser.new_context(viewport={'width':900,'height':650},device_scale_factor=1,locale='en-US',reduced_motion='reduce')
                ctx.route('**/*',lambda route:route.continue_() if route.request.url.startswith(host.origin()+'/') or route.request.url.startswith(('data:','blob:')) else route.abort())
                tabs=[{'id':'one','name':'notes.tex','text':'My other draft','dirty':False,'assets':{}},
                      {'id':'two','name':name,'text':source,'dirty':False,'assets':{}}]
                seed={'session':{'workspace':{'version':1,'active':'two','recent':['one','two'],'tabs':tabs}},'appearance':{'theme':theme}}
                ctx.add_init_script('Object.entries('+json.dumps(seed)+').forEach(([k,v])=>localStorage.setItem("instant-tex:disposable-host:1:"+k,JSON.stringify(v)));')
                g=ctx.new_page();g.goto(host.origin()+'/?regression');g.locator('#rendered .katex').first.wait_for()
                g.evaluate('document.fonts.ready');g.mouse.move(899,0)
                view=g.locator('#workspace');expect(view).to_be_visible()
                g.evaluate("""() => {const e=window.instantDebug.editor;e.dispatch({selection:{anchor:e.state.doc.line(3).from}});e.focus()}""")
                assert g.locator('#divider').get_attribute('aria-valuenow')=='46','fresh 900px desk uses 46% source'
                # Both actual reading surfaces scroll. Record one full screenshot
                # with the native thumbs away from their inclipped top edge.
                for sel in ['.cm-scroller','#preview-scroll']:
                    loc=g.locator(sel)
                    loc.evaluate("e=>{e.scrollTop=Math.min(116,(e.scrollHeight-e.clientHeight)/3);}")
                    assert loc.evaluate("e=>e.scrollHeight>e.clientHeight+20"),(theme,sel,'the document is too short to test overflow')
                g.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
                # Compare the same native scrollbar paint family on both sides
                # of the screenshot, not a recently scrolled thumb to idle CSS.
                g.wait_for_function("() => !document.querySelector('#workspace .it-scrolling')")
                raw=g.screenshot(animations='disabled');im=Image.open(io.BytesIO(raw)).convert('RGB')
                if opt.out:(opt.out/(theme+'-900.png')).write_bytes(raw)
                take=g.evaluate("""() => {
                  const active=document.querySelector('#document-tab-list [aria-selected=true]'),tab=getComputedStyle(active);
                  const other=document.querySelector('#document-tab-list [aria-selected=false]'),rect=active.getBoundingClientRect();
                  const h=active.closest('header'),mark=getComputedStyle(active,'::after'),mode=getComputedStyle(document.querySelector('#it-output-slot [aria-selected=true]'),'::after');
                  const text=n=>getComputedStyle(n),root=text(document.documentElement);
                  const alpha=value=>{const c=document.createElement('canvas'),x=c.getContext('2d');x.fillStyle=value;x.fillRect(0,0,1,1);return x.getImageData(0,0,1,1).data[3]/255;};
                  const lanes=['.cm-scroller','#preview-scroll'].map(sel=>{
                    const e=document.querySelector(sel),r=e.getBoundingClientRect(),th=text(e);
                    return {x:r.right,y:r.top,bottom:r.bottom,gap:e.offsetWidth-e.clientWidth-e.clientLeft,scroll:e.scrollTop,height:e.clientHeight,
                      thumb:th.getPropertyValue('--it-scroll-thumb').trim(),track:th.getPropertyValue('--it-scroll-track').trim(),mask:th.maskImage};
                  });
                  return {active:{bg:tab.backgroundColor,ink:tab.color,border:tab.borderBottomWidth,shadow:tab.boxShadow,marker:mark.backgroundColor,markerHeight:mark.height,outputBg:mode.backgroundColor,weight:tab.fontWeight,inactive:text(other).backgroundColor,otherWeight:text(other).fontWeight,x:rect.left+rect.width/2,y:rect.bottom-parseFloat(mark.bottom),seam:h.getBoundingClientRect().bottom-parseFloat(text(h).borderBottomWidth)},
                    muted:root.getPropertyValue('--muted'),ink:root.getPropertyValue('--ink'),accent:root.getPropertyValue('--accent'),
                    code:root.getPropertyValue('--code'),page:root.getPropertyValue('--page'),surface:root.getPropertyValue('--surface'),
                    gutter:text(document.querySelector('.cm-lineNumbers')).color,
                    workSurfaces:['.source-panel','.cm-gutters','#preview-scroll'].map(sel=>text(document.querySelector(sel)).backgroundColor),
                    activeLine:((line,other)=>({height:line.getBoundingClientRect().height,ordinary:other.getBoundingClientRect().height,bg:text(line).backgroundColor,bgAlpha:alpha(text(line).backgroundColor),otherAlpha:alpha(text(other).backgroundColor),shadow:text(line).boxShadow}))(document.querySelector('.cm-activeLine'),document.querySelector('.cm-line:not(.cm-activeLine)')),
                    svg:text(document.querySelector('#tab-new svg')).getPropertyValue('stroke-width'),
                    brand:document.querySelector('.it-app-mark').tagName,overflow:document.documentElement.scrollWidth>innerWidth,lanes};
                }""")
                assert not take['overflow'] and take['brand']=='IMG',take
                active=take['active'];transparent=('transparent','rgba(0, 0, 0, 0)')
                assert active['bg'] in transparent and active['inactive'] in transparent and active['outputBg'] not in transparent,active
                assert active['shadow']=='none' and active['border']=='0px' and active['markerHeight']=='2px',active
                assert abs(active['y']-active['seam'])<.6,active
                assert float(active['weight'])>float(active['otherWeight']),active
                # The file mark is actual accent paint on the baseline. The
                # other chooser still uses a fill; files don't borrow it.
                x,y=round(active['x']),int(active['y'])
                base=im.getpixel((x,y-6));linecolor=rgb(active['marker'])
                assert any(matches(im.getpixel((x,py)),linecolor) for py in range(y-3,y+1)),(theme,active)
                assert ratio(rgb(active['ink']),base)>=4.5 and ratio(linecolor,base)>=3,(theme,base,linecolor)
                assert float(take['svg'].replace('px',''))>=2,take['svg']
                foregrounds=[(a,b,ratio(rgb(take[a]),rgb(take[b]))) for a in ('ink','muted','accent') for b in ('surface','code','page')]
                minimum=min(v for _,_,v in foregrounds);assert minimum>=4.5,foregrounds
                gutter=ratio(rgb(take['gutter']),rgb(take['code']));assert gutter>=4.5,gutter
                assert all(rgb(c)==rgb(take['code']) for c in [take['page'],*take['workSurfaces']]),(theme,take)
                line=take['activeLine']
                assert line['height']>line['ordinary']*1.5 and 0.02<line['bgAlpha']<0.04 and line['otherAlpha']==0 and line['shadow']=='none',line
                all_rails=[]
                for l in take['lanes']:
                    thumb,track=rgb(l['thumb']),rgb(l['track']);gutter_px=l['gap'];assert 0<gutter_px<=18,(theme,l)
                    # Inspect actual output, not merely CSS declarations. In a
                    # single real scrollbar column both the track and thumb paint.
                    # Blink may return hover paint for the scrollbar pseudo-style
                    # query even when the real idle thumb is visible.
                    x=min(im.width-1,round(l['x']-gutter_px/2));y0=int(l['y'])+15;y1=int(l['bottom'])-6
                    pixels=[im.getpixel((x,y)) for y in range(y0,y1)]
                    counts=[sum(matches(c,v) for c in pixels) for v in (thumb,track)]
                    assert min(counts)>=5,(theme,l,x,counts,thumb,track)
                    c=ratio(thumb,track);assert c>=3,(theme,thumb,track,c)
                    assert track==rgb(take['code']),(theme,'track and work surface must be the same color',track,take['code'])
                    matte=im.getpixel((round(l['x']-gutter_px-4),int(l['y'])+155))
                    assert matte==track,(theme,'visible workbench pixels must match exactly',matte,track)
                    assert l['mask']=='none' or l['mask'].endswith('rgb(0, 0, 0) var(--it-scroll-depth))') or re.search(r'rgb\(0, 0, 0\) [\d.]+px\)$',l['mask']),l['mask']
                    all_rails.append({'width':gutter_px,'thumbPixels':counts[0],'trackPixels':counts[1],'contrast':round(c,2)})
                results.append({'theme':theme,'minTextContrast':round(minimum,2),'lineNumbersContrast':round(gutter,2),'singleActiveBaseline':True,'activeInkContrast':round(ratio(rgb(active['ink']),base),2),'commonWorkspace':take['code'],'wrappedLineSeam':False,'nativeScrollbars':all_rails})
                if theme=='neutralLight':
                    chosen=g.get_by_role('tab',name='notes.tex',exact=True)
                    before=chosen.bounding_box();chosen.click();expect(chosen).to_have_attribute('aria-selected','true')
                    assert chosen.bounding_box()==before and g.get_by_role('button',name='Close notes.tex',exact=True).is_visible()
                    for sel,l in zip(['.cm-scroller','#preview-scroll'],take['lanes']):
                        short=g.locator(sel).evaluate('e=>[e.offsetWidth-e.clientWidth-e.clientLeft,e.scrollHeight-e.clientHeight]')
                        assert short==[l['gap'],0],(sel,short,l)
                    g.emulate_media(forced_colors='active');chosen.hover()
                    colours=chosen.evaluate("e=>{const p=document.createElement('span');p.style.cssText='forced-color-adjust:none;background:Highlight;color:CanvasText';document.body.append(p);const a=getComputedStyle(e),b=getComputedStyle(p),res=[getComputedStyle(e,'::after').backgroundColor,a.color,b.backgroundColor,b.color,a.backgroundColor];p.remove();return res;}")
                    assert colours[:2]==colours[2:4] and colours[4] in transparent,colours
                ctx.close()
            browser.close()
    finally:host.shutdown();host.server_close();service.join()
    print(json.dumps(results,indent=2))
if __name__=='__main__':main()
