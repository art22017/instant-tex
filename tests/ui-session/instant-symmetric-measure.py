"""Instant's continuous reading column is centered within its real scroller."""
import argparse, json, threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from serve import Host

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--dist',type=Path,required=True)
    parser.add_argument('--chromium',required=True)
    args=parser.parse_args()
    host=Host(args.dist); thread=threading.Thread(target=host.serve_forever,daemon=True);thread.start()
    text=r'\documentclass{article}'+'\n'+r'\begin{document}'+'\n'+(
        '\n\n'+r'\section{Result}'+'\nThe period and uncertainty are estimated from successive peaks. '
        +r'$T=0.798\,\mathrm{s}$.')*18+'\n'+r'\end{document}'
    results=[]
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=args.chromium,headless=True,ignore_default_args=['--hide-scrollbars'])
            for width,scheme in ((800,'dark'),(900,'light'),(1440,'dark')):
                context=browser.new_context(viewport={'width':width,'height':660},color_scheme=scheme)
                page=context.new_page()
                session={'workspace':{'version':1,'active':'x','recent':['x'],'tabs':[
                    {'id':'x','name':'paper.tex','text':text,'assets':{},'dirty':False}
                ]}}
                context.add_init_script('localStorage.setItem("instant-tex:disposable-host:1:session",'+json.dumps(json.dumps(session))+');')
                page.goto(host.origin()+'/?regression');expect(page.locator('#rendered h1').first).to_be_visible()
                data=page.locator('#preview-scroll').evaluate("""view=>{
                  const v=view.getBoundingClientRect(),col=view.querySelector('#rendered').getBoundingClientRect();
                  return {left:col.left-v.left,right:v.right-col.right,gutter:getComputedStyle(view).scrollbarGutter,
                    scrollHeight:view.scrollHeight,height:view.clientHeight,pages:view.querySelectorAll('.compiled-page,[data-instant-break-after]').length};
                }""")
                assert abs(data['left']-data['right'])<=1,data
                assert data['gutter']=='stable both-edges' and data['scrollHeight']>data['height'],data
                assert data['pages']==0,data
                results.append({'width':width,'theme':scheme,**data})
                context.close()
            browser.close()
    finally:
        host.shutdown();host.server_close();thread.join()
    print(json.dumps(results))

if __name__=='__main__':
    main()
