"""A real production page: on-edit following, reverse click, and honest width."""
import argparse
import json
import threading
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from serve import Host

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--dist',required=True,type=Path)
    parser.add_argument('--chromium',required=True)
    opt=parser.parse_args()
    source='\\documentclass[a4paper]{article}\n\\usepackage[margin=2.3cm]{geometry}\n\\begin{document}\n'
    for i in range(1,31):
        source+=f'\\section{{Trial {i}}}\n\nThe period is $T_{i}=0.7$ seconds. The fitting method does not assume a zero crossing.\n\n'
    source+='\\end{document}\n'
    state={'workspace':{'version':1,'active':'study','recent':['study'],'tabs':[{'id':'study','name':'study.tex','text':source,'assets':{},'dirty':False}]}}
    server=Host(opt.dist)
    worker=threading.Thread(target=server.serve_forever,daemon=True);worker.start()
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=opt.chromium,headless=True,ignore_default_args=['--hide-scrollbars'])
            context=browser.new_context(viewport={'width':960,'height':700},reduced_motion='reduce')
            errors=[]
            page=context.new_page()
            page.on('pageerror',lambda e:errors.append(str(e)))
            page.add_init_script('if(!sessionStorage.getItem("test-seeded")){localStorage.setItem("instant-tex:disposable-host:1:session",JSON.stringify('+json.dumps(state)+'));sessionStorage.setItem("test-seeded","yes");}')
            page.goto(server.origin()+'/?regression')
            expect(page.locator('#output-live-tab')).to_have_attribute('aria-selected','true')
            expect(page.locator('#rendered h1').last).to_contain_text('Trial 30')
            page.evaluate("()=>{const v=window.instantDebug.editor,d=v.state.doc;const at=d.toString().lastIndexOf('zero crossing.');v.focus();v.dispatch({selection:{anchor:at},scrollIntoView:true});}")
            page.keyboard.insert_text('a verified ')
            page.wait_for_function("()=>document.getElementById('preview-scroll').scrollTop > 600")
            expect(page.locator('#output-live-tab')).to_have_attribute('aria-selected','true')
            page.keyboard.press('F10');page.locator('[data-menu-open=navigate]').click()
            follow=page.locator('#it-follow-editor')
            expect(follow).to_have_attribute('aria-checked','true')
            follow.click()
            page.locator('#preview-scroll').evaluate('e=>e.scrollTop=0')
            page.locator('.cm-content').focus()
            page.keyboard.insert_text('second ')
            expect(page.locator('#rendered')).to_contain_text('a verified second zero crossing')
            assert page.locator('#preview-scroll').evaluate('e=>e.scrollTop')<4
            page.keyboard.press('F10');page.locator('[data-menu-open=navigate]').click()
            expect(follow).to_have_attribute('aria-checked','false')
            follow.click()
            target=page.locator('#rendered .render-block').filter(has_text='The period is').nth(3).locator('.katex').first
            target.click()
            revealed=page.evaluate("()=>{const v=window.instantDebug.editor,p=v.state.selection.main.head;return [p,v.state.doc.lineAt(p).text,v.hasFocus]}")
            assert revealed[0]==source.index('$T_4=0.7$') and revealed[2],revealed
            page.keyboard.press('F10')
            page.get_by_role('menuitem',name='Appearance…',exact=True).click()
            page.locator('#instant-measure').select_option('print',force=True)
            expect(page.locator('#instant-width-note')).to_contain_text('164 mm')
            expect(page.locator('html')).to_have_attribute('data-instant-measure','print')
            assert page.locator('#preview-scroll').evaluate("e=>e.style.getPropertyValue('--instant-print-width')")=='164mm'
            page.locator('#appearance-close').click()
            page.reload()
            expect(page.locator('#rendered h1').last).to_contain_text('Trial 30')
            expect(page.locator('html')).to_have_attribute('data-instant-measure','print')
            assert page.locator('#rendered .tex-page-break:visible').count()==0
            assert not errors,errors
            print('PASS on-edit source following, no movement with opt-out, inverse actual formula anchor, honest continuous 164mm guide and restore')
            context.close()
    finally:
        server.shutdown();server.server_close();worker.join()
if __name__=='__main__':main()
