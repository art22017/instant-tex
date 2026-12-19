"""A pointer must remain over its originating command when a branch opens."""
import argparse, threading
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from serve import Host


def main():
    ap=argparse.ArgumentParser();ap.add_argument('--dist',type=Path,required=True);ap.add_argument('--chromium',required=True);ap.add_argument('--out',type=Path);o=ap.parse_args()
    if o.out:o.out.mkdir(exist_ok=True,parents=True)
    host=Host(o.dist);t=threading.Thread(target=host.serve_forever,daemon=True);t.start()
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=o.chromium)
            for w,h in [(390,510),(800,600),(1440,900)]:
                ctx=browser.new_context(viewport={'width':w,'height':h},color_scheme='dark' if w>800 else 'light')
                p=ctx.new_page();p.goto(host.origin()+'/?regression');errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
                m=p.locator('#it-file-menu');op=p.locator('#it-file-toggle');op.click()
                for key in ['insert','navigate','tools']:
                    row=m.locator(f'[data-menu-open={key}]');row.scroll_into_view_if_needed();box=row.bounding_box();x=box['x']+16;y=box['y']+box['height']/2
                    target=m.locator(f'[data-menu-page={key}]');p.mouse.click(x,y);expect(target).to_be_visible()
                    assert row.evaluate('(e,[x,y])=>e.contains(document.elementFromPoint(x,y))',[x,y]),(w,key,'row left the pointer')
                    rect=target.bounding_box();parent=m.bounding_box();assert rect['x']>=0 and rect['x']+rect['width']<=w,(w,key,rect)
                    if w>=800:
                        assert abs(parent['x']+parent['width']-rect['x'])<=2 and abs(y-(rect['y']+20))<5,(w,key,rect,box)
                    else:assert abs(rect['y']-box['y']-box['height'])<8,(w,key,rect,box)
                    if o.out and key=='insert':p.screenshot(path=o.out/f'{w}-insert-anchored.png',animations='disabled')
                    p.keyboard.press('Escape');expect(target).to_be_hidden();expect(row).to_be_focused()
                # While open, a narrow window can cross the desktop breakpoint
                # without losing the selected keyboard command or a return route.
                r=m.locator('[data-menu-open=insert]');r.focus();p.keyboard.press('ArrowRight');leaf=m.locator('[data-shell-command=insert-image]');expect(leaf).to_be_focused()
                p.set_viewport_size({'width':800 if w==390 else 390,'height':600});expect(leaf).to_be_focused();p.keyboard.press('ArrowLeft');expect(r).to_be_focused()
                p.keyboard.press('Escape');expect(m).to_be_hidden();assert not errors,errors;ctx.close()
            browser.close()
    finally:host.shutdown();host.server_close();t.join()
    print('Insert/Navigate/Tools: parent hit target + branch bounds, keyboard return, resize focus at 390/800/1440 passed')

if __name__=='__main__':main()
