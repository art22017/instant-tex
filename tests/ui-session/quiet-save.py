"""Successful saves leave the work surface clear; save failures stay visible."""
import argparse, threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from serve import Host

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--dist', type=Path, required=True)
    parser.add_argument('--chromium', required=True)
    args = parser.parse_args()
    host = Host(args.dist)
    thread = threading.Thread(target=host.serve_forever, daemon=True)
    thread.start()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=args.chromium, headless=True)
            page = browser.new_page(viewport={'width': 900, 'height': 720})
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.goto(host.origin()+'/?regression')
            def root_geometry():
                return page.evaluate('''()=>[window.scrollY,document.documentElement.scrollHeight,innerHeight,
                    document.querySelector('header').getBoundingClientRect().top]''')
            editor = page.locator('.cm-content')
            editor.focus()
            geometry=root_geometry()
            assert geometry[0]==0 and geometry[1]==geometry[2],geometry
            page.keyboard.insert_text('% dummy')
            page.evaluate("fixtureProbe.queue('Report.tex')")
            page.keyboard.press('Control+s')
            page.wait_for_function("fixtureProbe.inspect().writes.length===1")
            expect(page.locator('#save-announcement')).to_have_text('File saved')
            expect(page.locator('#toast')).to_be_hidden()
            assert not page.title().startswith('•')
            # Failures must still be visible and the revised tab remain dirty.
            page.keyboard.insert_text(' failure')
            page.evaluate("fixtureProbe.queue('error')")
            page.keyboard.press('Control+Shift+s')
            expect(page.locator('#toast')).to_contain_text('Could not save:')
            expect(page.locator('#toast')).to_be_visible()
            assert page.title().startswith('•')
            assert page.evaluate('fixtureProbe.inspect().writes.length') == 1
            # A successful retry removes only this stale save failure notice.
            page.keyboard.press('Control+s')
            page.wait_for_function("fixtureProbe.inspect().writes.length===2")
            expect(page.locator('#toast')).to_be_hidden(timeout=1200)
            assert not page.title().startswith('•')
            button=page.locator('#it-output-actions-toggle')
            button.focus();page.keyboard.press('Enter');page.keyboard.press('Escape')
            editor.focus()
            page.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
            assert root_geometry()==geometry,(geometry,root_geometry())
            assert not errors,errors
            browser.close()
    finally:
        host.shutdown()
        host.server_close()
        thread.join()

if __name__ == '__main__':
    main()
