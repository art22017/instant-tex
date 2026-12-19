"""An explicit repeat of the already visible layout survives a window restart."""
import argparse
import json
from pathlib import Path
from threading import Thread
from playwright.sync_api import expect, sync_playwright
from serve import Host

EDITOR='.cm-content'
LAYOUT='#it-view-toggle'
PREF='instant-tex:workspace-layout:v1'

def activate_layout(page):
    for _ in range(18):
        if page.evaluate('s=>document.activeElement?.matches(s)',LAYOUT):return
        if page.evaluate('s=>document.activeElement?.matches(s)',EDITOR):page.keyboard.press('Escape')
        page.keyboard.press('Shift+Tab')
    raise AssertionError('The Editor layout button was not reachable by keyboard')

def choose(page,wanted):
    activate_layout(page)
    page.keyboard.press('Enter');page.keyboard.press('Home')
    if wanted=='split':page.keyboard.press('ArrowDown')
    expect(page.locator('#it-layout-choices button[data-layout-mode='+wanted+']')).to_be_focused()
    page.keyboard.press('Enter');expect(page.locator(LAYOUT)).to_be_focused()

def profile(page):
    return page.evaluate('key=>JSON.parse(localStorage.getItem(key))',PREF)

def run(browser,origin,width):
    context=browser.new_context(viewport={'width':width,'height':650},reduced_motion='reduce')
    errors=[]
    def window():
        page=context.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.goto(origin+'/?regression')
        expect(page.locator(EDITOR)).to_be_focused();return page
    try:
        page=window();workspace=page.locator('#workspace')
        choose(page,'write');expect(workspace).to_have_class('writing-only')
        assert profile(page)=={'mode':'write','writing':'write'}
        page.keyboard.press('Tab');expect(page.locator('#output-live-tab')).to_be_focused()
        page.keyboard.press('ArrowRight');expect(page.locator('#output-compiled-tab')).to_be_focused()
        expect(page.locator('#output-compiled-tab')).to_have_attribute('aria-selected','true')
        expect(workspace).not_to_have_class('writing-only');expect(workspace).not_to_have_class('preview-only')
        assert profile(page)=={'mode':'write','writing':'write'},'the automatically opened split is temporary'
        choose(page,'split')  # reaffirm an already visible split, not a gratuitous transition
        stored=profile(page)
        page.close();page=window()
        restored=page.locator(LAYOUT).get_attribute('data-layout-mode')
        both=page.locator(EDITOR).is_visible() and page.locator('#preview-scroll').is_visible()
        assert not errors,errors
        return {'width':width,'storedAfterExplicitSplit':stored,'restartedLayout':restored,'bothPanes':both}
    finally:context.close()

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--dist',required=True,type=Path);parser.add_argument('--chromium',required=True)
    parser.add_argument('--expect-regression',action='store_true',help='Measure the known unfixed freeze')
    args=parser.parse_args();host=Host(args.dist);worker=Thread(target=host.serve_forever,daemon=True);worker.start()
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=args.chromium,headless=True)
            results=[run(browser,host.origin(),width) for width in (800,1440)];browser.close()
    finally:host.shutdown();host.server_close();worker.join()
    print(json.dumps(results,indent=2))
    wanted='write' if args.expect_regression else 'split'
    for result in results:
        assert result['storedAfterExplicitSplit']=={'mode':wanted,'writing':wanted},result
        assert result['restartedLayout']==wanted and result['bothPanes']==(wanted=='split'),result

if __name__=='__main__':main()
