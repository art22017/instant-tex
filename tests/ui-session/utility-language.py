"""Chromium smoke for shared real workbench utility styles and local-only dialogs."""
import argparse
import json
import threading
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from serve import Host

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--dist',type=Path,required=True)
    ap.add_argument('--chromium',required=True)
    args=ap.parse_args()
    host=Host(args.dist);thread=threading.Thread(target=host.serve_forever,daemon=True);thread.start()
    origin=host.origin();errors=[];external=[];results=[]
    def route(request):
        if request.request.url.startswith((origin+'/','data:','blob:')): request.continue_()
        else: external.append(request.request.url);request.abort()
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=args.chromium)
            for mode in ('light','dark'):
                for high_contrast in (False,True):
                    context=browser.new_context(viewport={'width':800,'height':650},color_scheme=mode,
                        forced_colors='active' if high_contrast else 'none')
                    context.route('**/*',route);page=context.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
                    page.goto(origin+'/?regression');editor=page.locator('.cm-content');editor.wait_for()
                    def menu(command):
                        editor.focus();page.keyboard.press('F10');page.locator('[data-shell-command="'+command+'"]').click()
                    menu('appearance-toggle')
                    appearance=page.locator('#appearance-options');expect(appearance).to_be_visible()
                    css=appearance.evaluate("""panel=>{const style=getComputedStyle(panel),field=getComputedStyle(panel.querySelector('[role=combobox]')),reset=getComputedStyle(panel.querySelector('#appearance-reset'));return {surface:style.backgroundColor,blur:style.backdropFilter,corner:style.borderRadius,scroll:getComputedStyle(panel.querySelector('.appearance-settings')).scrollbarWidth,fieldHeight:parseFloat(field.minHeight),resetBorder:reset.borderTopWidth,resetHeight:parseFloat(reset.minHeight)}}""")
                    assert css['blur']=='none' and css['corner']=='0px' and css['fieldHeight']>=32 and css['resetHeight']>=28,css
                    assert css['scroll']==('auto' if high_contrast else 'thin'),css
                    field=appearance.get_by_role('combobox',name='Color scheme',exact=True)
                    data=page.locator('#theme-preset');expect(data).to_be_hidden();before=data.input_value()
                    field.click();expect(field).to_have_attribute('aria-expanded','true')
                    assert field.evaluate("e=>!e.matches(':focus-visible')&&getComputedStyle(e).outlineStyle==='none'")
                    page.keyboard.press('Escape');expect(appearance).to_be_visible();expect(field).to_have_attribute('aria-expanded','false')
                    page.keyboard.press('ArrowDown');expect(field).to_have_attribute('aria-expanded','true')
                    page.keyboard.press('End');assert data.input_value()==before,'navigation must not select or persist'
                    focus=field.evaluate("""e=>{const s=getComputedStyle(e),cx=document.createElement('canvas').getContext('2d');cx.fillStyle=s.outlineColor;cx.fillRect(0,0,1,1);const c=[...cx.getImageData(0,0,1,1).data].slice(0,3);return {visible:e.matches(':focus-visible'),solid:s.outlineStyle==='solid',width:s.outlineWidth,chroma:Math.max(...c)-Math.min(...c)}}""")
                    assert focus['visible'] and focus['solid'] and focus['width']==('2px' if high_contrast else '1px') and (high_contrast or focus['chroma']<=14),focus
                    page.keyboard.press('Escape');expect(field).to_have_attribute('aria-expanded','false');assert data.input_value()==before
                    page.keyboard.press('Escape');expect(appearance).to_be_hidden();expect(editor).to_be_focused()
                    page.keyboard.press('F1');guide=page.locator('#help-dialog[open]');expect(guide).to_be_visible()
                    assert guide.evaluate("e=>getComputedStyle(e).borderRadius")=='8px'
                    guide.get_by_role('link',name='Connection',exact=True).focus();page.keyboard.press('Enter')
                    connection=guide.get_by_role('region',name='Connection',exact=True)
                    expect(connection.get_by_role('heading')).to_be_focused()
                    expect(connection).to_contain_text('App Only requires a separate Codex CLI install')
                    expect(connection).to_contain_text('INSTALL-APP-ONLY.txt')
                    expect(connection.get_by_role('button',name='Open ChatGPT')).to_be_visible()
                    assert not any(e in ('codex-login','codex-ask','codex-work') for e in page.evaluate('fixtureProbe.inspect().trace'))
                    page.keyboard.press('Escape');expect(guide).to_be_hidden();expect(editor).to_be_focused()
                    menu('ai-toggle');auth=page.locator('#ai-panel [data-codex="login"]');expect(auth).to_be_visible()
                    primary=auth.evaluate("""e=>{const s=getComputedStyle(e);return {width:s.borderTopWidth,h:parseFloat(s.minHeight),radius:s.borderRadius,bg:s.backgroundColor,fg:s.color}}""")
                    assert primary['radius']=='5px' and primary['h']>=32 and primary['width']=='1px' and primary['bg']!=primary['fg'],primary
                    page.keyboard.press('Escape');expect(page.locator('#ai-panel')).to_be_hidden();expect(editor).to_be_focused()
                    results.append({'mode':mode,'forcedColors':high_contrast,'appearance':css,'focus':focus,'primary':primary});context.close()
            browser.close()
    finally: host.shutdown();host.server_close();thread.join()
    assert not (errors or external),(errors,external)
    print(json.dumps(results,indent=2))

if __name__=='__main__':main()
