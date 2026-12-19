"""Regression for real-wheel source viewport restoration, not raw pixels.

npm run build
python tests/ui-session/source-viewports.py --dist dist --chromium /path/to/chromium
The bridge only stores disposable workspaces; text and wheel input are genuine.
"""
import argparse
import json
import threading
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from serve import Host

READ = """() => {
    const editor=window.instantDebug.editor, scroller=editor.scrollDOM;
    const top=scroller.getBoundingClientRect().top;
    const row=[...scroller.querySelectorAll('.cm-line')].find(line=>
        line.getBoundingClientRect().bottom>top+6&&line.textContent.trim());
    return {
        line:row?.textContent.trim().slice(0,30),
        inset:row?Math.round(row.getBoundingClientRect().top-top):null,
        sourcePx:scroller.scrollTop,
        previewPx:document.getElementById('preview-scroll').scrollTop,
        selection:editor.state.selection.toJSON(),
        focused:document.activeElement===editor.contentDOM,
    };
}"""

def sample(page):
    page.wait_for_timeout(280)  # settle CodeMirror's actual wrapped-line measurements
    return page.evaluate(READ)

def same(before, after):
    assert before["line"] == after["line"], (before, after)
    assert abs(before["inset"] - after["inset"]) <= 3, (before, after)
    assert before["previewPx"] == after["previewPx"], (before, after)
    assert before["selection"] == after["selection"] and after["focused"], (before, after)

def create(page, name, rows, source_wheel, preview_wheel):
    page.locator('#tab-new').click()
    fragment=page.locator('[data-template=fragment]')
    (fragment if fragment.count() else page.locator('[data-template=empty]')).click()
    draft='\\begin{document}\n\\section{Журнал '+name+'}\n'+''.join(
        'Запись %03d. В журнале отдельными абзацами записаны результаты серии измерений.\n\n'%i
        for i in range(rows))+'\\end{document}'
    page.locator('.cm-content').focus()
    page.keyboard.insert_text(draft)
    page.keyboard.press('Control+Home')
    page.keyboard.press('Shift+ArrowRight')
    expect(page.locator('#rendered')).to_contain_text('Журнал '+name)
    page.wait_for_timeout(200)
    page.locator('.cm-scroller').hover(position={'x':90,'y':90})
    page.mouse.wheel(0,source_wheel)
    page.wait_for_timeout(160)
    page.locator('#preview-scroll').hover(position={'x':80,'y':80})
    page.mouse.wheel(0,preview_wheel)
    parked=sample(page)
    assert parked['line'].startswith('Запись') and parked['sourcePx']>100 and parked['previewPx']>100
    assert parked['selection']['ranges'][0] == {'anchor':0,'head':1}
    return parked

def run(context,url,width):
    errors=[]
    def new_window():
        p=context.new_page()
        p.on('pageerror',lambda error:errors.append(str(error)))
        p.goto(url)
        p.locator('.cm-content').wait_for()
        p.evaluate('document.fonts.ready')
        return p
    page=new_window()
    tabs=lambda g:g.locator('#document-tabs [role=tab]')
    def navigate(g, number, name):
        tabs(g).nth(number).click()
        expect(g.locator('#rendered')).to_contain_text('Журнал '+name)
        return sample(g)
    initial_a=create(page,'Омега',80,340,780)
    initial_b=create(page,'Бета',75,840,330)
    switch_a=navigate(page,1,'Омега')
    switch_b=navigate(page,2,'Бета')
    page.wait_for_timeout(400)
    page.close()
    page=new_window()
    expect(page.locator('#rendered')).to_contain_text('Журнал Бета')
    reopened_b=sample(page)
    reopened_a=navigate(page,1,'Омега')
    result={'width':width,'a':[initial_a,switch_a,reopened_a],'b':[initial_b,switch_b,reopened_b],'errors':errors}
    print(json.dumps(result,ensure_ascii=False),flush=True)
    for first,after in ((initial_a,switch_a),(initial_b,switch_b),(initial_a,reopened_a),(initial_b,reopened_b)):
        same(first,after)
    # A first scroll in a tab must be captured before its scroller is hidden,
    # not only when the now-hidden tab is left. This is a separate path from
    # restoring an already captured viewport to a newly shown scroller.
    page.locator('.cm-scroller').hover(position={'x':90,'y':90})
    page.mouse.wheel(0,415)
    parked_before_hide=sample(page)
    assert parked_before_hide['line']!=reopened_a['line']
    page.keyboard.press('Control+Shift+f')
    expect(page.locator('#workspace')).to_have_class('preview-only')
    page.keyboard.press('Control+Tab')
    expect(page.locator('#rendered')).to_contain_text('Журнал Бета')
    page.keyboard.press('Control+Tab')
    expect(page.locator('#rendered')).to_contain_text('Журнал Омега')
    page.keyboard.press('Control+Shift+f')
    expect(page.locator('.cm-content')).to_be_focused()
    revealed=sample(page)
    print(json.dumps({'width':width,'scrollBeforeHiding':[parked_before_hide,revealed]},ensure_ascii=False),flush=True)
    assert parked_before_hide['line']==revealed['line'], (parked_before_hide,revealed)
    assert abs(parked_before_hide['inset']-revealed['inset'])<=3, (parked_before_hide,revealed)
    assert parked_before_hide['selection']==revealed['selection'] and revealed['focused']
    assert not errors
    page.close()

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--dist',type=Path,required=True)
    parser.add_argument('--chromium')
    args=parser.parse_args()
    # Separate origins/workspaces per width; one context retains its workspace on reopen.
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=args.chromium,headless=True,args=['--disable-dev-shm-usage'])
        try:
            for width,height in ((1280,800),(800,560)):
                host=Host(args.dist)
                thread=threading.Thread(target=host.serve_forever,daemon=True)
                thread.start()
                context=browser.new_context(viewport={'width':width,'height':height},reduced_motion='reduce')
                try:
                    run(context,host.origin(),width)
                finally:
                    context.close()
                    host.shutdown()
                    host.server_close()
                    thread.join()
        finally:
            browser.close()

if __name__=='__main__':
    main()
