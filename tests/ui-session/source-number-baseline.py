"""Measure the actual painted digit in the gutter against the same source digit."""
import argparse, io, json, math, threading
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright, expect
from serve import Host

SOURCE = '\n'.join([r'\documentclass{article}', r'\begin{document}',
    '3 short', '4 '+('Calibrate the same reading at three positions and record the scale. '*4),
    '5 end', r'\end{document}'])
def run():
    cli=argparse.ArgumentParser()
    cli.add_argument('--dist',type=Path,required=True)
    cli.add_argument('--chromium',required=True)
    cli.add_argument('--capture-dir',type=Path)
    args=cli.parse_args()
    if args.capture_dir: args.capture_dir.mkdir(parents=True,exist_ok=True)
    host=Host(args.dist); thread=threading.Thread(target=host.serve_forever,daemon=True);thread.start()
    results=[]
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=args.chromium,headless=True)
            for size,dpr,width,theme in [(14,1,900,'light'),(24,1,1440,'dark'),(36,1.5,1200,'dark')]:
                ctx=browser.new_context(viewport={'width':width,'height':850},device_scale_factor=dpr,color_scheme=theme)
                ctx.route('**/*',lambda route:route.continue_() if route.request.url.startswith((host.origin()+'/', 'data:', 'blob:')) else route.abort())
                appearance={'editorSize':size,'editorWeight':500,'theme':'neutralDark' if theme=='dark' else 'neutralLight'}
                session={'workspace':{'version':1,'active':'measure','recent':['measure'],'tabs':[{'id':'measure','name':'readings.tex','text':SOURCE,'assets':{},'dirty':False}]}}
                ctx.add_init_script('Object.entries('+json.dumps({'appearance':appearance,'session':session})+').forEach(([k,v])=>localStorage.setItem("instant-tex:disposable-host:1:"+k,JSON.stringify(v)))')
                page=ctx.new_page();page.goto(host.origin()+'/?regression')
                expect(page.locator('.cm-line').filter(has_text='3 short')).to_be_visible()
                page.evaluate('document.fonts.ready')
                response=[]
                for no in [3,4,5]:
                    page.evaluate('''async no=>{const e=instantDebug.editor;
                      const line=e.state.doc.line(no);e.dispatch({selection:{anchor:line.from+3},scrollIntoView:true});
                      e.scrollDOM.scrollTop+=e.coordsAtPos(line.from).top-e.scrollDOM.getBoundingClientRect().top-190;
                      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));}''',no)
                    bounds=page.evaluate('''no=>{const view=instantDebug.editor,str=String(no),line=view.state.doc.line(no);
                      const source=[...view.contentDOM.querySelectorAll('.cm-line')].find(e=>e.textContent.startsWith(str+' '));
                      const number=[...view.dom.querySelectorAll('.cm-lineNumbers .cm-gutterElement')].find(e=>e.textContent===str&&e.style.visibility!=='hidden');
                      function digit(el){const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);let n;
                        while(n=walker.nextNode()){const at=n.data.indexOf(str);if(at<0)continue;
                          const r=document.createRange();r.setStart(n,at);r.setEnd(n,at+1);
                          const b=r.getBoundingClientRect();return [b.x,b.y,b.width,b.height];}}
                      return {src:digit(source),gutter:digit(number),firstY:view.coordsAtPos(line.from,1).top,
                        lastY:view.coordsAtPos(line.to,-1).top,sourcePx:getComputedStyle(source).fontSize};
                    }''',no)
                    assert int(bounds['sourcePx'][:-2])==size,(size,bounds)
                    assert (bounds['lastY']-bounds['firstY']>8)==(no==4),(size,no,bounds)
                    raw=page.screenshot(animations='disabled')
                    if args.capture_dir and no==4: (args.capture_dir/f'source-{size}px-{dpr}x.png').write_bytes(raw)
                    im=Image.open(io.BytesIO(raw)).convert('RGB')
                    def ink(rect):
                        x,y,w,h=rect
                        assert 0<y and y+h<850,(y,h)
                        x0,x1=math.floor(x*dpr),math.ceil((x+w)*dpr)
                        y0,y1=math.floor(y*dpr),math.ceil((y+h)*dpr)
                        b=im.crop((x0,y0,x1,y1))
                        # Most common colour is the matte; count only actual
                        # glyph strokes, not subpixel fringe or barely tinted background.
                        bg=max(b.getcolors(b.width*b.height),key=lambda a:a[0])[1]
                        ys=[v+y0 for v in range(b.height) if sum(max(abs(a-z) for a,z in zip(b.getpixel((u,v)),bg))>38 for u in range(b.width))>=1]
                        assert ys,(rect,bg);return [min(ys),max(ys)]
                    a,b=ink(bounds['src']),ink(bounds['gutter']);delta=(b[1]-a[1])/dpr
                    # Actual ink alignment, rounded to the closest device pixel.
                    response.append({'line':no,'wraps':no==4,'sourceInk':a,'gutterInk':b,'baselineDeltaCSSpx':round(delta,3)})
                results.append({'size':size,'dpr':dpr,'rows':response});ctx.close()
            browser.close()
    finally: host.shutdown();host.server_close();thread.join()
    print(json.dumps(results,indent=2))
    assert all(abs(q['baselineDeltaCSSpx'])<=1 for entry in results for q in entry['rows']), 'painted gutter baseline is not aligned'
if __name__=='__main__': run()
