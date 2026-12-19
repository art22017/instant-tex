"""Paint and input checks for the real splitter beside two native scrollbars."""
import argparse, io, json, threading
from pathlib import Path
from PIL import Image
from playwright.sync_api import expect, sync_playwright
from serve import Host

KEY='instant-tex:split-width:v1'
SOURCE=r'\section{Calibration}'+'\n\n'+''.join(
    f'Trial {i:03}. The measured period stayed inside the estimated uncertainty. '
    'The two working panes scroll independently.\n\n'
    for i in range(120)
)
STATE="""sel=>{
  const d=document.getElementById('divider'),e=document.querySelector(sel);
  const c=document.createElement('canvas'),x=c.getContext('2d',{willReadFrequently:true});
  const rgb=color=>{x.clearRect(0,0,1,1);x.fillStyle='#ff0037';x.fillStyle=color;x.fillRect(0,0,1,1);return [...x.getImageData(0,0,1,1).data].slice(0,3)};
  const box=d.getBoundingClientRect(),scroll=e.getBoundingClientRect(),style=getComputedStyle(d);
  return {divider:box.toJSON(), scroller:scroll.toJSON(),lane:e.offsetWidth-e.clientWidth-e.clientLeft,
    thumb:rgb(getComputedStyle(e).getPropertyValue('--it-scroll-thumb').trim()),
    thumbHover:rgb(getComputedStyle(e).getPropertyValue('--it-scroll-hover').trim()),
    grip:rgb(style.getPropertyValue('--it-split-grip').trim()),
    fill:rgb(style.getPropertyValue('--it-split-fill').trim()),
    focused:d.matches(':focus-visible'),outline:getComputedStyle(d,'::after').outlineWidth,
    dragging:d.hasAttribute('data-resizing'),
    resizeCursor:style.cursor,isTarget:document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)===d,
    after:getComputedStyle(d,'::after').pointerEvents, before:getComputedStyle(d,'::before').pointerEvents,
    value:+d.getAttribute('aria-valuenow'),scrollTop:e.scrollTop,maxScroll:e.scrollHeight-e.clientHeight};
}"""

def runs(pixels):
    groups=[]
    for y in pixels:
        if groups and groups[-1][-1]==y-1:groups[-1].append(y)
        else:groups.append([y])
    return groups

def filtered(image,x,start,end,target):
    # A CSS pixel at DPR 1 can be painted across two rows at a half-pixel
    # edge; sample one interior column, allowing only small paint rounding.
    return runs(y for y in range(start,end) if all(abs(a-b)<=4 for a,b in zip(image.getpixel((x,y)),target)))

def shot(page):
    return Image.open(io.BytesIO(page.screenshot(animations='disabled'))).convert('RGB')

def finish_frame(page):
    page.evaluate('() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--dist',required=True,type=Path);parser.add_argument('--chromium',required=True);parser.add_argument('--out',type=Path)
    opt=parser.parse_args()
    if opt.out:opt.out.mkdir(parents=True,exist_ok=True)
    host=Host(opt.dist);service=threading.Thread(target=host.serve_forever,daemon=True);service.start()
    results=[]
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=opt.chromium,headless=True,ignore_default_args=['--hide-scrollbars'])
            for width,height,theme in [(800,650,'neutralLight'),(900,700,'neutralDark'),(1440,900,'neutralLight')]:
                ctx=browser.new_context(viewport={'width':width,'height':height},device_scale_factor=1,locale='en-US',reduced_motion='reduce')
                ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith((host.origin()+'/','data:','blob:')) else r.abort())
                seed={'session':{'workspace':{'version':1,'active':'split','recent':['split'],'tabs':[{'id':'split','name':'calibration.tex','text':SOURCE,'dirty':False,'assets':{}}]}},'appearance':{'theme':theme}}
                ctx.add_init_script('Object.entries('+json.dumps(seed)+').forEach(([k,v])=>localStorage.setItem("instant-tex:disposable-host:1:"+k,JSON.stringify(v)));')
                page=ctx.new_page();failures=[];page.on('pageerror',lambda e:failures.append(str(e)))
                page.goto(host.origin()+'/?regression');page.locator('#it-window-actions').wait_for()
                page.locator('#rendered h1').first.wait_for();page.evaluate('document.fonts.ready')
                divider=page.get_by_role('separator',name='Editor width')
                expect(divider).to_be_visible();state=lambda sel='.cm-scroller':page.evaluate(STATE,sel)
                for sel in ('.cm-scroller','#preview-scroll'):
                    # Keep the native thumb alongside the grip in the idle
                    # evidence, where the original ambiguity was clearest.
                    page.locator(sel).evaluate('e=>{e.scrollTop=Math.floor((e.scrollHeight-e.clientHeight)*.54)}')
                page.mouse.move(10,height-5);page.wait_for_timeout(660)
                base=state();box=base['divider'];cx=int(box['x']+box['width']/2);cy=int(box['y']+box['height']/2)
                assert [box['width'],base['resizeCursor'],base['isTarget']]==[9,'col-resize',True],base
                assert base['scroller']['right']<=box['x']+.5 and base['lane']==10,base
                idle=shot(page)
                def dots(im,x,y,color):return filtered(im,x,y-9,y+10,color)
                ticks=dots(idle,cx,cy,base['grip'])
                if opt.out:idle.save(opt.out/f'splitter-idle-{width}.png')
                assert len(ticks)==3 and all(1<=len(dot)<=3 for dot in ticks) and ticks[-1][0]-ticks[0][0]==10,(width,ticks,base)
                assert not any(dots(idle,cx+offset,cy,base['grip']) for offset in (-2,2)),(width,ticks,base)
                assert base['after']==base['before']=='none',base
                page.mouse.move(cx,cy);hover=state();assert hover['grip']!=base['grip'] and hover['isTarget'],hover
                assert hover['fill']!=base['fill'] and len(dots(shot(page),cx,cy,hover['grip']))==3,hover
                if opt.out:shot(page).save(opt.out/f'splitter-hover-{width}.png')
                drags=[]
                for sel in ('.cm-scroller','#preview-scroll'):
                    page.mouse.move(10,height-5)
                    page.wait_for_function("(s)=>!document.querySelector(s).classList.contains('it-scrolling')",arg=sel)
                    props=state(sel);rr=props['scroller'];assert props['lane']==10 and props['maxScroll']>500,props
                    x=int(rr['right']-props['lane']/2); frame=shot(page)
                    # Match the actual idle pixels to the design token. The pseudo-style
                    # query can resolve its hover rule without the pointer being there.
                    painted=filtered(frame,x,max(56,int(rr['y'])),int(rr['bottom'])-6,props['thumb'])
                    assert painted,(width,sel,props)
                    thumb=max(painted,key=len);y=thumb[len(thumb)//2]
                    def stroke(im,rgb):return sum(max(abs(a-b) for a,b in zip(im.getpixel((col,y)),rgb))<=4 for col in range(x-4,x+5))
                    idle_width=stroke(frame,props['thumb']);assert 1<=idle_width<=2,(width,sel,props,idle_width)
                    page.mouse.move(x,y);finish_frame(page);hover_width=stroke(shot(page),props['thumbHover'])
                    assert 3<=hover_width<=4,(width,sel,props,hover_width)
                    page.mouse.down();page.mouse.move(x,y+64,steps=9);page.mouse.up()
                    page.wait_for_function('([sel,y])=>document.querySelector(sel).scrollTop>y+40',arg=[sel,props['scrollTop']])
                    after=state(sel);assert after['value']==base['value'],(sel,base,after)
                    assert page.evaluate('(k)=>localStorage.getItem(k)',KEY) is None
                    drags.append({'lane':sel,'scrollBefore':props['scrollTop'],'scrollAfter':after['scrollTop'],'idlePx':idle_width,'hoverPx':hover_width})
                d=float(box['x'])+box['width']/2
                goal=base['value']+13;w=page.locator('#workspace').bounding_box();end=w['x']+w['width']*goal/100
                page.mouse.move(d,cy);page.mouse.down();page.mouse.move(end,cy,steps=9)
                drawing=state();assert drawing['dragging'] and drawing['fill']!=hover['fill'],drawing
                assert drawing['value']==goal and page.evaluate('(k)=>localStorage.getItem(k)',KEY) is None
                if opt.out:shot(page).save(opt.out/f'splitter-dragging-{width}.png')
                page.mouse.up();assert not state()['dragging']
                expect(divider).to_have_attribute('aria-valuenow',str(goal))
                assert page.evaluate('(k)=>localStorage.getItem(k)',KEY)==str(goal)
                changed=state()
                assert changed['divider']['x']>box['x']+width*.11 and abs(changed['scroller']['right']-changed['divider']['x'])<=.5
                page.mouse.move(10,height-5);divider.focus();page.keyboard.press('ArrowLeft')
                expect(divider).to_be_focused();expect(divider).to_have_attribute('aria-valuenow',str(goal-2))
                focus=state();assert focus['focused'] and focus['outline']=='1px',focus
                if opt.out:shot(page).save(opt.out/f'splitter-keyboard-focus-{width}.png')
                for mode in ('write','read','split'):
                    page.locator('#it-view-toggle').click();page.locator(f'#it-layout-choices [data-layout-mode={mode}]').click()
                    if mode=='split':expect(divider).to_be_visible()
                    else:expect(divider).to_be_hidden()
                finish_frame(page);expect(divider).to_have_attribute('aria-valuenow',str(goal-2))
                if width==900:
                    page.emulate_media(forced_colors='active');page.mouse.move(10,height-5);finish_frame(page)
                    fc=state();x=int(fc['divider']['x']+fc['divider']['width']/2);frame=shot(page)
                    assert len(dots(frame,x,cy,fc['grip']))==3,fc
                    divider.focus();page.keyboard.press('Shift');focus=state()
                    assert focus['focused'] and focus['outline']=='2px',focus
                    if opt.out:frame.save(opt.out/'splitter-forced-colors-900.png')
                assert not failures,failures
                results.append({'width':width,'theme':theme,'paintedDots':ticks,'target':box['width'],'independentDrags':drags,
                    'splitBefore':base['value'],'splitDragged':goal,'splitKeyboard':goal-2,'singlePaneHidden':True})
                ctx.close()
            browser.close()
    finally:host.shutdown();host.server_close();service.join()
    print(json.dumps(results,indent=2))
if __name__=='__main__':main()
