"""A hidden Instant viewport settles once and then saves the user's new scroll."""
import argparse
import json
from pathlib import Path
from threading import Thread
from playwright.sync_api import expect, sync_playwright
from serve import Host

EDITOR='.cm-content'
LAYOUT='#it-view-toggle'
INSTANT='#output-live-tab'
PDF='#output-compiled-tab'
PREVIEW='#preview-scroll'

def key_to(page,selector,direction='Tab'):
    for _ in range(24):
        if page.evaluate('s=>document.activeElement?.matches(s)',selector):return
        if page.evaluate('s=>document.activeElement?.matches(s)',EDITOR):page.keyboard.press('Escape')
        page.keyboard.press(direction)
    raise AssertionError('No keyboard route to '+selector)

def choose(page,mode):
    key_to(page,LAYOUT,'Shift+Tab');page.keyboard.press('Enter');page.keyboard.press('Home')
    for _ in range(('write','split','read').index(mode)):page.keyboard.press('ArrowDown')
    page.keyboard.press('Enter');expect(page.locator(LAYOUT)).to_be_focused()

def paint(page):
    page.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')

def scroll_top(page):
    return page.locator(PREVIEW).evaluate('e=>e.scrollTop')

def snapshot(page):
    return page.locator(PREVIEW).evaluate('''s=>{const edge=document.querySelector('header').getBoundingClientRect().bottom;
      const first=[...s.querySelectorAll('.render-block')].find(e=>e.getBoundingClientRect().bottom>edge+8);
      return {offset:s.scrollTop,first:first?.textContent.slice(0,40)||null};}''')

def scroll_page(page):
    key_to(page,PREVIEW)
    before=scroll_top(page);page.keyboard.press('PageDown')
    page.wait_for_function('from=>document.getElementById("preview-scroll").scrollTop>from+350',arg=before)
    page.wait_for_timeout(330)  # Chromium's native PageDown animation, not an app retry.
    return snapshot(page)

def run(browser,origin,width):
    ctx=browser.new_context(viewport={'width':width,'height':650},reduced_motion='reduce')
    def doc(title,paragraphs):
        return '\\begin{document}\n\\section{'+title+'}\n\n'+''.join(
            f'\\subsection{{Trial {i}}}\n\nThis separate paragraph describes the recorded drop of the oscillation over the observation interval.\n\n'
            for i in range(1,paragraphs+1))+'\\end{document}'
    seed={'workspace':{'version':1,'active':'A','recent':['A','B'],'tabs':[
        {'id':'A','name':'A.tex','text':doc('First document',40),'dirty':False,'assets':{}},
        {'id':'B','name':'B.tex','text':doc('Second document',32),'dirty':False,'assets':{}}
    ]}}
    ctx.add_init_script('''if(!localStorage.getItem('independent-instant-anchor-seeded')){
        localStorage.setItem('instant-tex:disposable-host:1:session',JSON.stringify('''+json.dumps(seed)+'''));
        localStorage.setItem('independent-instant-anchor-seeded','1');}''')
    errors=[]
    def new_window():
        page=ctx.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.goto(origin+'/?regression')
        expect(page.locator(EDITOR)).to_be_focused();page.evaluate('document.fonts.ready');paint(page);return page
    def active_doc(page,name):
        expect(page.locator('#document-tab-list [aria-selected=true]')).to_have_text(name);paint(page)
    try:
        page=new_window();old=scroll_page(page)
        page.keyboard.press('Control+Tab');active_doc(page,'B.tex');assert scroll_top(page)==0
        page.keyboard.press('Control+Tab');active_doc(page,'A.tex');assert snapshot(page)==old
        choose(page,'write');page.keyboard.press('Tab');expect(page.locator(INSTANT)).to_be_focused()
        page.keyboard.press('ArrowRight');expect(page.locator(PDF)).to_be_focused();expect(page.locator(PREVIEW)).to_be_hidden()
        # Both genuine transitions happen while PDF is showing. Split is a
        # remembered choice independent of any repeat-layout preference fix.
        choose(page,'read');choose(page,'split');page.keyboard.press('Tab');expect(page.locator(PDF)).to_be_focused()
        page.keyboard.press('ArrowLeft');expect(page.locator(INSTANT)).to_be_focused();expect(page.locator(PREVIEW)).to_be_visible()
        paint(page)  # One presented frame before the user's keyboard scroll.
        shown=snapshot(page);latest=scroll_page(page)
        page.keyboard.press('Control+Tab');active_doc(page,'B.tex');assert scroll_top(page)==0
        page.keyboard.press('Control+Tab');active_doc(page,'A.tex');returned=snapshot(page)
        page.wait_for_timeout(380);retained=snapshot(page)
        page.close();page=new_window();active_doc(page,'A.tex');restarted=snapshot(page)
        assert not errors,errors
        return {'width':width,'earlier':old,'reveal':shown,'newUserScroll':latest,'afterTabRoundTrip':returned,
                'afterIdle':retained,'afterReopenedWindow':restarted}
    finally:ctx.close()

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--dist',required=True,type=Path);parser.add_argument('--chromium',required=True)
    parser.add_argument('--expect-regression',action='store_true');args=parser.parse_args()
    host=Host(args.dist);worker=Thread(target=host.serve_forever,daemon=True);worker.start()
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=args.chromium,headless=True,ignore_default_args=['--hide-scrollbars'])
            results=[run(browser,host.origin(),width) for width in (800,1440)];browser.close()
    finally:host.shutdown();host.server_close();worker.join()
    print(json.dumps(results,indent=2))
    def same(a,b):return abs(a['offset']-b['offset'])<=2 and a['first']==b['first']
    for value in results:
        old=value['earlier'];latest=value['newUserScroll']
        saved=[value[k] for k in ('afterTabRoundTrip','afterIdle','afterReopenedWindow')]
        preserved=all(same(item,latest) for item in saved)
        if args.expect_regression:assert not preserved,value
        else:assert same(value['reveal'],old) and preserved,value

if __name__=='__main__':main()
