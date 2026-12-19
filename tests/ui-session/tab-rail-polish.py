"""One-row file tabs: regular wheel, mouse close continuity, keyboard unaffected."""
import argparse
import json
from pathlib import Path
import threading
from playwright.sync_api import expect, sync_playwright
from serve import Host

NAMES=('measurement.tex','notes.tex','calibration-results.tex','references.bib','handout.tex')
DOC=r'\section{Sine table}'+'\n\n'+('A local test document. The measured period is stable.\n\n'*45)


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--dist',required=True,type=Path);p.add_argument('--chromium',required=True)
    a=p.parse_args();host=Host(a.dist);thread=threading.Thread(target=host.serve_forever,daemon=True);thread.start()
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=a.chromium,ignore_default_args=['--hide-scrollbars'])
            for count in (4,5):
                for theme in ('light','dark'):
                    context=browser.new_context(viewport={'width':900,'height':700},reduced_motion='reduce',color_scheme=theme)
                    context.route('**/*',lambda r:r.continue_() if r.request.url.startswith((host.origin()+'/', 'data:', 'blob:')) else r.abort())
                    entries=[{'id':f'local{i}','name':name,'text':DOC,'dirty':False,'assets':{}} for i,name in enumerate(NAMES[:count])]
                    session={'workspace':{'version':1,'active':entries[0]['id'],'recent':[e['id'] for e in entries],'tabs':entries},'bindings':{}}
                    page=context.new_page();errors=[];page.on('pageerror',lambda e: errors.append(str(e)))
                    page.add_init_script('localStorage.setItem("instant-tex:disposable-host:1:session",JSON.stringify('+json.dumps(session)+'));')
                    page.goto(host.origin()+'/?regression');expect(page.locator('#it-window-actions')).to_be_visible()
                    rail=page.locator('#document-tabs');tabs=page.get_by_role('tablist',name='Open files');active=tabs.get_by_role('tab',name=NAMES[0],exact=True)
                    expect(active).to_have_attribute('aria-selected','true');expect(rail).to_have_attribute('data-tab-overflow','end')
                    controls=lambda:[page.locator(selector).bounding_box() for selector in ('#it-view-toggle','#it-output-slot','#it-primary-tools','#it-window-actions')]
                    limits=lambda:page.evaluate('''() => {const e=document.documentElement,r=document.querySelector('.it-drag-space').getBoundingClientRect();return [e.scrollWidth,innerWidth,r.width]}''')
                    positions=controls();bounds=active.bounding_box();x=rail.bounding_box()
                    def left():return rail.evaluate('e=>e.scrollLeft')
                    def settle():page.evaluate('() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
                    def offset(selector):return page.locator(selector).evaluate('e=>e.scrollTop')
                    page.mouse.move(x['x']+x['width']/2,x['y']+x['height']/2);pane=offset('.cm-scroller');preview=offset('#preview-scroll')
                    page.mouse.wheel(0,160);expect(rail).to_have_attribute('data-tab-overflow','both');assert left()>=100
                    assert offset('.cm-scroller')==pane and offset('#preview-scroll')==preview
                    # Preserve native horizontal and the Ctrl/Meta path. Neither
                    # is converted from vertical input by the titlebar.
                    page.keyboard.down('Control');before=left();page.mouse.wheel(0,50);settle();page.keyboard.up('Control');assert left()==before
                    page.mouse.wheel(0,-800);expect(rail).to_have_attribute('data-tab-overflow','end');assert left()==0
                    page.mouse.wheel(120,0);expect(rail).to_have_attribute('data-tab-overflow','both');assert left()>=100
                    page.mouse.wheel(-800,0);expect(rail).to_have_attribute('data-tab-overflow','end');assert left()==0
                    rail.get_by_role('button',name='Close '+NAMES[1],exact=True).click()
                    expect(tabs.get_by_role('tab')).to_have_count(count-1);expect(active).to_be_focused();expect(active).to_have_attribute('aria-selected','true')
                    assert left()==0 and active.bounding_box()==bounds and controls()==positions
                    width,viewport,lane=limits();assert width==viewport==900 and lane>=24
                    page.keyboard.press('ArrowRight');next_tab=tabs.get_by_role('tab',name=NAMES[2],exact=True)
                    expect(next_tab).to_be_focused();page.keyboard.press('Delete')
                    expect(tabs.get_by_role('tab')).to_have_count(count-2);expect(tabs.get_by_role('tab',name=NAMES[3],exact=True)).to_be_focused()
                    expect(active).to_have_attribute('aria-selected','true');assert not errors,errors
                    context.close()
            browser.close()
    finally:host.shutdown();host.server_close();thread.join()
    print('900px four/five-file wheel, view/focus continuity, native title geometry, and keyboard delete passed in light and dark.')

if __name__=='__main__':main()
