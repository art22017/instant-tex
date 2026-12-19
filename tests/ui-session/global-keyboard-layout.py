"""Verify global English/Russian shortcut behavior in the production frontend.

Chromium receives trusted CDP key events carrying both the physical key code
and the localized value. The file chooser on this local fixture is cancelled;
this is not a Windows/macOS keyboard or native dialog test.
"""
import argparse
import json
import threading
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from serve import Host


def press(cdp, key, code, number, *, mods=2):
    data = dict(key=key, code=code, windowsVirtualKeyCode=number,
                nativeVirtualKeyCode=number, modifiers=mods, text='', unmodifiedText='')
    cdp.send('Input.dispatchKeyEvent', dict(data, type='rawKeyDown'))
    cdp.send('Input.dispatchKeyEvent', dict(data, type='keyUp'))


def run(browser, url, width, legacy):
    context = browser.new_context(viewport={'width': width, 'height': 560}, reduced_motion='reduce')
    page = context.new_page()
    issues = []
    page.on('pageerror', lambda error: issues.append(str(error)))
    try:
        page.goto(url+'/?regression&first-run')
        cdp = context.new_cdp_session(page)
        source = page.locator('.cm-content')
        toolbar = page.locator('#theme-toggle')
        toggle = page.locator('#focus')
        templates = page.locator('#template-dialog')
        expect(source).to_be_focused()
        initial = page.evaluate('window.instantDebug.editor.state.doc.toString()')
        total = {'RU toolbar': 0, 'English toolbar': 0}
        reads = lambda: page.locator('#workspace.preview-only').count() == 1
        opens = lambda: page.evaluate("window.fixtureProbe.inspect().trace.filter(x=>x==='open-text').length")

        for lang,new,opening,reading in [('RU toolbar','т','щ','А'),('English toolbar','n','o','F')]:
            expected = not (legacy and lang == 'RU toolbar')

            toolbar.focus()
            press(cdp,new,'KeyN',78)
            page.wait_for_timeout(100)
            assert templates.is_visible()==expected,(width,lang,'new')
            if expected:
                total[lang]+=1; page.keyboard.press('Escape'); expect(toolbar).to_be_focused()

            count = opens()
            page.evaluate("window.fixtureProbe.queue('cancel')")
            press(cdp,opening,'KeyO',79)
            page.wait_for_timeout(240)
            assert opens()-count==int(expected),(width,lang,'open')
            if expected: total[lang]+=1

            toolbar.focus()
            press(cdp,reading,'KeyF',70,mods=10)
            page.wait_for_timeout(100)
            assert reads()==expected,(width,lang,'read')
            if expected:
                total[lang]+=1; page.keyboard.press('Escape'); assert not reads()
            expect(toolbar).to_be_focused()

        toolbar.focus()
        press(cdp,'т','KeyN',78,mods=4)  # Cmd/Meta variant of the same shortcut.
        assert templates.is_visible()==(not legacy)
        if not legacy:page.keyboard.press('Escape')

        # CodeMirror owns its own keys. Global Ctrl+Shift+F on the preview
        # toggle must be able to return to the same source in Russian too.
        source.focus()
        press(cdp,'А','KeyF',70,mods=10)
        expect(toggle).to_be_focused()
        assert reads()
        press(cdp,'А','KeyF',70,mods=10)
        assert reads()==legacy
        if legacy:page.keyboard.press('Escape')
        expect(source).to_be_focused()
        press(cdp,'А','KeyF',70,mods=10)
        page.keyboard.press('Escape')
        expect(source).to_be_focused()
        assert not reads()

        # Native CDP Alt+Ctrl (AltGr), plain keystrokes and a different
        # logical Latin mapping for the same key must remain untouched.
        toolbar.focus()
        press(cdp,'т','KeyN',78,mods=3)
        press(cdp,'т','KeyN',78,mods=0)
        press(cdp,'x','KeyN',78)
        press(cdp,'л','KeyK',75)
        assert not templates.is_visible()
        unhandled = page.evaluate("""() => document.activeElement.dispatchEvent(
            new KeyboardEvent('keydown',{key:'т',code:'KeyN',ctrlKey:true,isComposing:true,bubbles:true,cancelable:true}))""")
        assert unhandled and not templates.is_visible()

        page.keyboard.press('F1')
        help_dialog=page.locator('#help-dialog')
        expect(help_dialog).to_be_visible()
        press(cdp,'т','KeyN',78)
        assert not templates.is_visible()
        page.keyboard.press('Escape')
        expect(toolbar).to_be_focused()

        page.locator('#ai-toggle').click()
        composer=page.locator('#ai-question');composer.fill('Текст запроса')
        press(cdp,'т','KeyN',78)
        press(cdp,'А','KeyF',70,mods=10)
        assert not templates.is_visible() and not reads()
        expect(composer).to_have_value('Текст запроса')
        assert page.evaluate('window.instantDebug.editor.state.doc.toString()')==initial
        assert not page.evaluate("window.fixtureProbe.inspect().writes.length")
        assert not issues
        print(json.dumps({'width':width,'toolbar':total,'sourceEscapeRestoresCaret':True,
                         'IMEAltGrModalChatReserved':True,'jsErrors':issues},ensure_ascii=False))
    finally: context.close()


def main():
    p=argparse.ArgumentParser()
    p.add_argument('--dist',required=True,type=Path)
    p.add_argument('--chromium')
    p.add_argument('--legacy',action='store_true',help='Record the known r6 failure before the fix')
    args=p.parse_args()
    host=Host(args.dist)
    thread=threading.Thread(target=host.serve_forever,daemon=True)
    thread.start()
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=args.chromium,headless=True,args=['--disable-dev-shm-usage'])
            try:
                for width in (800,1280):run(browser,host.origin(),width,args.legacy)
            finally: browser.close()
    finally:
        host.shutdown()
        host.server_close()
        thread.join()


if __name__=='__main__':
    main()
