"""Desktop-width file, hover, drag and scroll-material regressions against the running build.
The HTML scrollers and screenshot pixels are real; the native bridge is local test data."""
import argparse, io, json, math, threading
from pathlib import Path
from PIL import Image, ImageChops, ImageFilter, ImageStat
from playwright.sync_api import sync_playwright,expect
from serve import Host

def mean_diff(first,second,box):
    delta=ImageChops.difference(first.crop(box),second.crop(box)).convert('RGB')
    return sum(ImageStat.Stat(delta).mean)/3

def edge_power(first,second,box):
    moving=ImageChops.difference(first.crop(box),second.crop(box)).convert('L')
    return ImageStat.Stat(ImageChops.difference(moving,moving.filter(ImageFilter.GaussianBlur(2)))).mean[0]

def check(args):
    source=r'''\documentclass{article}
\usepackage{amsmath}
\begin{document}
\section{Ring-down measurement}
A lightly damped oscillator returns to the centre after a small displacement. We measure the loss of amplitude after each cycle and compare two fits to the same set of turning points.
\[ A(t)=A_0\exp(-t/\tau) \]
\section{Residual check}
Subtract the fitted envelope from the measured peak amplitudes before inspecting the final cycles.
''' + '\n'.join(r'\subsection{Trial '+str(i)+'}\n'+r'The next trial starts with the same initial conditions. We tabulate the measured period and the damped amplitude.' for i in range(1,12))+r'\end{document}'
    host=Host(args.dist);worker=threading.Thread(target=host.serve_forever,daemon=True);worker.start()
    results=[]
    try:
        if args.out:args.out.mkdir(parents=True,exist_ok=True)
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=args.chromium,ignore_default_args=['--hide-scrollbars'])
            for width in (800,1440):
                height=650 if width==800 else 900
                for theme in ('light','dark'):
                    name=f'{width}-{theme}'
                    ctx=browser.new_context(viewport={'width':width,'height':height},locale='en-US',color_scheme=theme,reduced_motion='reduce')
                    docs=[{'id':i,'name':n,'text':s,'assets':{},'dirty':False} for i,n,s in [('main','decay-analysis.tex',source),('aux','notes.tex','Scratch notes.')]]
                    persisted={'session':{'workspace':{'version':1,'active':'main','recent':['main','aux'],'tabs':docs}},'appearance':{'theme':'system'}}
                    ctx.add_init_script('Object.entries('+json.dumps(persisted)+').forEach(([k,v])=>localStorage.setItem("instant-tex:disposable-host:1:"+k,JSON.stringify(v)))')
                    page=ctx.new_page();failures=[]
                    page.on('pageerror',lambda e:failures.append(str(e)))
                    page.goto(host.origin()+'/?regression');page.locator('#it-window-actions').wait_for()
                    heading=page.locator('#rendered :is(h1,h2,h3)').filter(has_text='Residual check')
                    expect(heading).to_be_visible();page.evaluate('document.fonts.ready')
                    def settle():page.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
                    def snap(label=None):
                        settle();frame=page.screenshot(animations='disabled')
                        if label and args.out:(args.out/f'{name}-{label}.png').write_bytes(frame)
                        return Image.open(io.BytesIO(frame)).convert('RGB')
                    active=page.locator('.tab-label[title="decay-analysis.tex"]')
                    close=page.get_by_role('button',name='Close decay-analysis.tex',exact=True)
                    tabbox=active.bounding_box();x,y,tw,th=[tabbox[k] for k in ('x','y','width','height')]
                    page.mouse.move(width-7,height-10);rest=snap('two-files')
                    active.hover(position={'x':math.floor(tw/2),'y':14});hover=snap('file-hover')
                    # The true tab and visible hover fill meet the selected mark on
                    # both left and right sides. Check rendered pixels as well as CSS.
                    for x0 in (math.ceil(x)+1,math.floor(x+tw)-4):
                        assert mean_diff(rest,hover,(x0,math.ceil(y)+1,x0+2,math.ceil(y)+4))>5,name
                        assert mean_diff(rest,hover,(x0,math.floor(y+th)-6,x0+2,math.floor(y+th)-3))>5,name
                    assert active.bounding_box()==tabbox
                    close.hover();on_close=snap()
                    assert mean_diff(hover,on_close,(math.ceil(x)+1,math.ceil(y)+1,math.ceil(x)+3,math.ceil(y)+5))<1,name
                    assert close.evaluate("e=>document.elementFromPoint(e.getBoundingClientRect().x+12,e.getBoundingClientRect().y+12).closest('button')===e")
                    info=active.evaluate("""e=>{const r=e.getBoundingClientRect(),f=e.querySelector('.tab-file-name').getBoundingClientRect(),m=getComputedStyle(e,'::after'),h=e.closest('header');return {file:[r.width,r.height],line:[m.left,m.right,m.bottom,m.height],inkGap:r.bottom-f.bottom-parseFloat(m.height),headerBottom:h.getBoundingClientRect().bottom,tabBottom:r.bottom,lineAcross:getComputedStyle(h).borderBottomColor,drag:document.querySelector('.it-drag-space').getBoundingClientRect().width}}""")
                    assert info['line']==['0px','0px','0px','2px'] and 1<=info['inkGap']<8 and info['tabBottom']<info['headerBottom']-5 and info['lineAcross']=='rgba(0, 0, 0, 0)' and info['drag']>=24,(name,info)
                    labels=page.evaluate("""()=>{
                      const el=s=>document.querySelector(s),metric=(button,label)=>{
                        const b=el(button).getBoundingClientRect(),l=el(label).getBoundingClientRect();
                        const r=document.createRange();r.selectNodeContents(el(label));const i=r.getBoundingClientRect();
                        return [b.top,b.bottom,l.top,l.bottom,i.top,i.bottom];
                      };
                      return [metric('#it-output-actions-toggle','#it-output-view-label'),metric('#it-typeset','.it-compile-label'),
                        getComputedStyle(el('#export-toggle'),'::before').content,el('#export-toggle').getBoundingClientRect().width];
                    }""")
                    v,k,divider,target=labels
                    assert max(abs(a-b) for a,b in zip(v,k))<.51 and abs((v[2]+v[3])/2-(v[0]+v[1])/2)<.51,labels
                    assert divider in ('none','normal') and target>=24,labels
                    info.update({'viewAndCompileText':v,'compileDropdownTarget':target})
                    page.get_by_role('button',name='Close notes.tex',exact=True).click()
                    expect(page.locator('#document-tab-list button')).to_have_count(1)
                    assert active.evaluate("e=>[...e.querySelectorAll('.tab-stem,.tab-tail')].every(x=>x.scrollWidth<=x.clientWidth+0.5)"),name
                    drag=page.locator('.it-drag-space')
                    page.evaluate("()=>{window.__testWindowDrags=0;window.__TAURI__.window.getCurrentWindow().startDragging=async()=>{++window.__testWindowDrags}}")
                    drag.click(position={'x':3,'y':20});assert page.evaluate('window.__testWindowDrags')==1
                    # Align real printed heading ink across the toolbar bottom. Compare its
                    # moving edge signal against the same frames with optics disabled.
                    page.mouse.move(width-8,height-10);before=snap()
                    scroll=page.locator('#preview-scroll')
                    def align():heading.evaluate("h=>{const sc=h.closest('#preview-scroll');const r=document.createRange();r.selectNodeContents(h);const b=r.getBoundingClientRect();sc.scrollTop+=b.top+b.height*.53-47}")
                    align();after=snap('one-file-scrolled')
                    region=heading.evaluate("h=>{const r=document.createRange();r.selectNodeContents(h);const b=r.getBoundingClientRect();return [Math.floor(b.left),42,Math.min(innerWidth,Math.ceil(b.right)),50]}")
                    plain=page.add_style_tag(content='#it-workbench-glass{visibility:hidden!important}')
                    raw=snap();scroll.evaluate('e=>e.scrollTop=0');raw_rest=snap();plain.evaluate('s=>s.remove()')
                    blocked=edge_power(before,after,tuple(region));unfiltered=edge_power(raw_rest,raw,tuple(region))
                    assert unfiltered>3 and blocked<max(.32,.08*unfiltered),(name,region,blocked,unfiltered)
                    # A roomy window also fits a long file in full instead of
                    # leaving a 245px cap next to a wide native drag region.
                    long_name='rundown-observations-first-order-oscillation-lab-notebook.tex'
                    page.evaluate('n=>fixtureProbe.queue(n)',long_name)
                    page.locator('.cm-content').focus();page.keyboard.press('Control+Shift+s')
                    solo=page.locator('#document-tab-list .tab-label')
                    expect(solo).to_have_attribute('title',long_name)
                    full=solo.evaluate("""e=>[...e.querySelectorAll('.tab-stem,.tab-tail')].every(x=>x.scrollWidth<=x.clientWidth+0.5)""")
                    spare=drag.bounding_box()['width']
                    assert (full if width==1440 else not full and 24<=spare<25),(name,full,spare)
                    assert page.get_by_role('button',name='Close '+long_name).evaluate("e=>document.elementFromPoint(e.getBoundingClientRect().x+12,e.getBoundingClientRect().y+12).closest('button')===e")
                    info.update({'longFilenameWidth':solo.bounding_box()['width'],'longFilenameFits':full})
                    assert not failures,failures
                    info.update({'width':width,'theme':theme,'nakedEdge':round(unfiltered,3),'glassEdge':round(blocked,3)})
                    results.append(info);print(json.dumps(info),flush=True);ctx.close()
            browser.close()
    finally:host.shutdown();host.server_close();worker.join()
    if args.out:(args.out/'report.json').write_text(json.dumps(results,indent=2)+'\n')

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--dist',type=Path,required=True);parser.add_argument('--chromium',required=True);parser.add_argument('--out',type=Path)
    check(parser.parse_args())
