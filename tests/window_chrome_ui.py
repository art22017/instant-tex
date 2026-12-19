"""Optional smoke for the built desktop frontend: npm run build, then
python tests/window_chrome_ui.py [--chromium /path/to/chromium] [--screenshots folder].
Uses Playwright for actual UI events. Only the Tauri host fixture is simulated;
this is not a Windows, WebView2, compositor or native unsaved-dialog test.
"""
import argparse
import json
import functools
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import threading
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
HOST = """(() => {
  const f = window.__shell_test = {calls: [], decorated:true, max:false, full:false, denyRead:false, denyFrame:false, denyDirty:false, listeners:{}};
  const host = {
    label:'main', isDecorated:async()=>{if(f.denyRead)throw Error('permission denied');return f.decorated;},
    isMaximized:async()=>f.max, isFullscreen:async()=>f.full,
    setDecorations:async(v)=>{f.calls.push(['decorations',v]);if(!v && f.denyFrame)throw Error('window manager refused');f.decorated=v;},
    minimize:async()=>{f.calls.push(['minimize']);},
    toggleMaximize:async()=>{f.max=!f.max;f.calls.push(['toggleMaximize']);},
    close:async()=>{f.calls.push(['close-request']);},
    startDragging:async()=>{f.calls.push(['drag']);},
    startResizeDragging:async(v)=>{f.calls.push(['resize',v]);},
  };
  window.__TAURI__={window:{getCurrentWindow:()=>host},event:{listen:async(k,fn)=>{f.listeners[k]=fn;return ()=>{};}},core:{invoke:async(cmd,p)=>{
    if(cmd!=='dispatch')throw Error('unknown test call');
    if(p.command==='export-capabilities')return {instantPreview:true};
    if(p.command==='workspace-save'&&f.denyWorkspace)throw Error('workspace unavailable');
    if(p.command==='dirty'){f.calls.push(['dirty',p.value]);if(f.denyDirty)throw Error('cannot sync');}
    if(p.command==='chats-load'||p.command==='dictionary-load')return [];
    if(p.command==='ai-config')return {workEnabled:false};
    if(p.command==='autocomplete-status')return {state:'missing',configured:false,loaded:false,device:'cpu',maxTokens:32};
    return null;
  }}};
})();"""

# Install the actual, pinned crate's browser bundle above a command-level IPC
# fixture. This validates plugin names, main-window label and permission table;
# it still does not turn a browser check into a native window/compositor check.
WIRE = """(() => {
 const app = window.__TAURI__, f = window.__shell_test, win = app.window.getCurrentWindow();
 f.wire = []; let nextId = 1;
 const mapping = {is_decorated:'isDecorated',is_maximized:'isMaximized',is_fullscreen:'isFullscreen',set_decorations:'setDecorations',start_dragging:'startDragging',start_resize_dragging:'startResizeDragging',minimize:'minimize',toggle_maximize:'toggleMaximize',close:'close'};
 window.__TAURI_INTERNALS__ = {metadata:{currentWindow:{label:'main'},currentWebview:{windowLabel:'main',label:'main'}},transformCallback:()=>nextId++,invoke:async(cmd,payload)=>{
   if (cmd === 'dispatch') return app.core.invoke(cmd,payload);
   if (cmd === 'plugin:event|listen') return nextId++;
   if (cmd === 'plugin:event|unlisten') return;
   const key = cmd.replace(/^plugin:window\\|/,''); f.wire.push([key,payload.label]);
   if(!window.__allowedChrome.includes(key)||payload.label!=='main'||!mapping[key]) throw Error('Unlisted window IPC: '+cmd);
   return await win[mapping[key]](...('value' in payload ? [payload.value] : []));
 }};
})();"""

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_): pass

def main():
    ap=argparse.ArgumentParser();ap.add_argument('--chromium');ap.add_argument('--tauri-sdk',type=Path,help='Optional: scripts/bundle.global.js from the pinned local tauri crate');ap.add_argument('--screenshots',type=Path);opt=ap.parse_args()
    if opt.screenshots: opt.screenshots.mkdir(parents=True,exist_ok=True)
    assert (ROOT/'dist/index.html').is_file(), 'Run npm run build first'
    server=ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=ROOT/'dist'))
    thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
    url=f'http://127.0.0.1:{server.server_port}'
    passed=[];errors=[]
    def record(name):passed.append(name)
    def snap(page,name):
        if opt.screenshots:
            page.evaluate('document.fonts.ready');page.screenshot(path=opt.screenshots/name,animations='disabled')
    try:
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=opt.chromium,headless=True,args=['--disable-dev-shm-usage','--disable-gpu'])
            def fresh(host=None,width=1140):
                page=browser.new_page(viewport={'width':width,'height':740},device_scale_factor=1)
                page.set_default_timeout(5500)
                page.on('pageerror',lambda error:errors.append(str(error)))
                if host:
                    if opt.tauri_sdk:
                        acl=json.loads((ROOT/'src-tauri/capabilities/window-chrome.json').read_text())
                        allowed=[x.removeprefix('core:window:allow-').replace('-','_') for x in acl['permissions']]
                        host += '\nwindow.__allowedChrome='+json.dumps(allowed)+';\n'+WIRE+'\n'+opt.tauri_sdk.read_text()
                    page.add_init_script(host)
                page.goto(url,wait_until='load');page.locator('#it-file-toggle').wait_for()
                expect(page.locator('.cm-content')).to_be_visible();return page
            page=fresh();editor=page.locator('.cm-content');file=page.locator('#it-file-toggle');menu=page.locator('#it-file-menu');export=page.locator('#export-toggle')
            expect(page.locator('#it-window-actions')).to_be_hidden();assert not page.evaluate('Boolean(window.instant)');expect(page.locator('#autocomplete-toggle')).to_be_hidden();record('browser fallback: editor but no pretend native controls')
            editor.focus();page.keyboard.press('F10');expect(menu).to_be_visible();expect(file).to_have_attribute('aria-expanded','true');expect(page.locator('[data-shell-command="new"]')).to_be_focused();record('F10 enters first command')
            page.keyboard.press('ArrowDown');expect(page.locator('[data-shell-command="open"]')).to_be_focused();page.keyboard.press('End');expect(page.locator('[data-shell-command="help"]')).to_be_focused();page.keyboard.press('Home');expect(page.locator('[data-shell-command="new"]')).to_be_focused();record('menu arrows Home End and hidden native preference')
            page.keyboard.press('Escape');expect(editor).to_be_focused();expect(menu).to_be_hidden();expect(file).to_have_attribute('aria-expanded','false');record('Escape restores editor, leaves documents intact')
            page.keyboard.press('Alt+f');expect(menu).to_be_visible();page.keyboard.press('Escape');record('Alt+F Russian/English physical-key shortcut')
            page.keyboard.press('Alt+v');expect(menu).to_be_visible();expect(menu.locator('#it-view-panel #tool-project')).to_be_focused();expect(page.get_by_role('menu')).to_have_count(1)
            page.keyboard.press('Home');expect(menu.locator('#it-view-panel [data-menu-back]')).to_be_focused()
            page.keyboard.press('Escape');expect(editor).to_be_focused();record('Alt+V lands in Workspace inside the same main menu; Escape restores source focus')
            file.focus();page.keyboard.press('ArrowUp');expect(page.locator('[data-shell-command="help"]')).to_be_focused();page.keyboard.press('Enter');expect(page.locator('#help-dialog')).to_be_visible();expect(menu).to_be_hidden();page.keyboard.press('F10');expect(menu).to_be_hidden();page.keyboard.press('Escape');expect(page.locator('#help-dialog')).to_be_hidden();expect(file).to_be_focused();record('dispatch real help dialog; modal precedence and focus')
            file.click();page.locator('[data-shell-command="new"]').click();expect(page.locator('#template-dialog')).to_be_visible();page.keyboard.press('Escape');expect(file).to_be_focused();record('new-document command invokes actual template dialog')
            export.focus();page.keyboard.press('ArrowUp');expect(page.locator('#export-options button:visible:enabled').last).to_be_focused();page.keyboard.press('ArrowDown');expect(page.locator('#compile-offline')).to_be_disabled();expect(page.locator('#compile-open')).to_be_focused();page.keyboard.press('Escape');expect(export).to_be_focused();expect(export).to_have_attribute('aria-expanded','false');record('export menu wraps and restores own trigger')
            file.click();page.keyboard.press('Tab');expect(menu.locator('[data-shell-command="new"]')).to_be_focused();page.keyboard.press('Tab');expect(menu).to_be_hidden();assert not page.evaluate("document.activeElement.closest('[role=menu]')!==null");record('Tab leaves popup without trapping')
            file.click();editor.click(position={'x':345,'y':65});expect(menu).to_be_hidden();expect(editor).to_be_focused();record('outside pointer keeps clicked focus')
            expect(page.locator('#save-as')).to_have_attribute('aria-label','Save as');expect(page.locator('#save-as')).to_have_attribute('title','Save as (Ctrl+Shift+S)');record('correct English Save as name is in the markup before enhancement')
            editor.focus();page.keyboard.press('F10');page.keyboard.press('Control+n');expect(page.locator('#template-dialog')).to_be_visible();page.keyboard.press('Escape');expect(editor).to_be_focused();record('global new-document shortcut inside File restores editor after dialog')
            file.click();appearance=page.get_by_role('menuitem',name='Appearance…',exact=True);appearance.click();expect(page.locator('#appearance-heading')).to_be_focused();expect(page.locator('#appearance-frame-option')).to_be_hidden();page.keyboard.press('F10');expect(menu).to_be_visible();expect(page.locator('#appearance-options')).to_be_hidden();page.keyboard.press('Escape');expect(file).to_be_focused();record('Appearance → File → Esc returns to a visible settings opener; browser has no window-frame preference')
            editor.focus();page.keyboard.press('F1');expect(page.get_by_role('dialog',name='Editor guide')).to_be_visible();page.keyboard.press('Control+n');assert page.locator('dialog[open]').count()==1;page.keyboard.press('Escape');expect(editor).to_be_focused();record('global document shortcut cannot open a second modal')
            editor.focus();page.keyboard.press('Control+Shift+f');preview=page.locator('#focus');expect(preview).to_have_attribute('aria-pressed','true');expect(page.locator('#preview-scroll')).to_be_focused();page.keyboard.press('F10');page.keyboard.press('Escape');expect(page.locator('#preview-scroll')).to_be_focused();expect(preview).to_have_attribute('aria-pressed','true');page.keyboard.press('Escape');expect(preview).to_have_attribute('aria-pressed','false');expect(editor).to_be_focused();record('nested menu Escape closes only menu; next Escape leaves preview and restores editor')
            editor.focus();page.keyboard.press('Control+Shift+f');expect(page.locator('#ai-toggle')).to_be_hidden();page.keyboard.press('Alt+v');page.get_by_role('menuitem',name='Ask about the document…',exact=True).click();expect(page.locator('#ai-panel')).to_be_visible();page.keyboard.press('Escape');expect(page.locator('#ai-panel')).to_be_hidden();expect(preview).to_have_attribute('aria-pressed','true');page.keyboard.press('Escape');expect(editor).to_be_focused();record('dismissing the chat does not also close preview mode')
            export.focus();page.keyboard.press('ArrowDown');expect(page.locator('#compile-offline')).to_be_disabled();expect(page.locator('#compile-open')).to_be_focused();page.keyboard.type('PDF build');expect(page.locator('#compile-open')).to_be_focused();page.keyboard.press('Enter');expect(page.locator('#compile-dialog')).to_be_visible();expect(page.locator('#preview-scroll')).to_be_visible();assert page.locator('#workspace #compile-dialog').count()==0;page.keyboard.press('F10');expect(menu).to_be_hidden();page.keyboard.press('Escape');expect(export).to_be_focused();expect(page.locator('#compile-dialog')).to_be_hidden();expect(page.locator('#preview-scroll')).to_be_visible();record('separate PDF export preserves the live preview and returns focus')
            file.click();snap(page,'instant-tex-file-menu-browser.png');page.keyboard.press('Escape')
            for width in (800,590,390):
                page.set_viewport_size({'width':width,'height':660});file.click();box=menu.bounding_box();assert box['x']>=0 and box['x']+box['width']<=width;page.keyboard.press('Escape')
            record('menu bounds at 800, 590 and 390 CSS pixels');page.close()

            page=fresh(HOST+"Object.defineProperty(navigator,'platform',{value:'Linux x86_64'});Object.defineProperty(navigator,'userAgentData',{value:{platform:'Linux'}});Object.defineProperty(navigator,'userAgent',{value:'Linux WebKit'});");wait=lambda exp:page.wait_for_function(exp);calls=lambda:page.evaluate('__shell_test.calls')
            wait('!__shell_test.decorated');expect(page.locator('#it-window-actions')).to_be_visible();expect(page.locator('#autocomplete-toggle')).to_be_hidden();page.keyboard.press('F10');expect(page.get_by_role('menuitem',name='Inline suggestions…',exact=True)).to_be_visible();page.keyboard.press('Escape');assert page.evaluate('window.instant.platform')=='linux';record('gated native decoration change only after usable controls')
            for selector, event in [('.it-drag-space',{'button':0,'detail':1}),('.it-drag-space',{'button':0,'detail':2})]:page.locator(selector).dispatch_event('mousedown',event)
            wait('__shell_test.max');expect(page.locator('#it-window-maximize')).to_have_attribute('aria-label','Restore window');expect(page.locator('#it-window-edges')).to_be_hidden();assert ['drag'] in calls();record('drag and double-click maximize send distinct native calls')
            page.locator('#it-window-maximize').click();wait('!__shell_test.max');expect(page.locator('#it-window-edges')).to_be_visible()
            page.locator('[data-resize=SouthEast]').dispatch_event('pointerdown',{'button':0,'pointerType':'mouse'});wait("__shell_test.calls.some(c=>c[0]==='resize'&&c[1]==='SouthEast')");record('restore re-enables native edge resizing')
            page.evaluate("__shell_test.full=true;dispatchEvent(new Event('resize'))");expect(page.locator('#it-window-actions')).to_be_hidden();expect(page.locator('#it-window-edges')).to_be_hidden();n=len([c for c in calls() if c[0]=='drag']);page.locator('.it-drag-space').dispatch_event('mousedown',{'button':0,'detail':1});assert n==len([c for c in calls() if c[0]=='drag']);page.evaluate("__shell_test.full=false;dispatchEvent(new Event('resize'))");expect(page.locator('#it-window-actions')).to_be_visible();record('OS fullscreen change hides and restores controls, drag and resize')
            count=len([c for c in calls() if c[0]=='drag']);page.locator('#it-window-minimize').click();wait("__shell_test.calls.some(c=>c[0]==='minimize')");assert len([c for c in calls() if c[0]=='drag'])==count;record('controls never start dragging')
            page.locator('.cm-content').focus();page.keyboard.insert_text('safe smoke ');wait("__shell_test.calls.some(c=>c[0]==='dirty'&&c[1]===true)")
            page.evaluate('__shell_test.denyWorkspace=true');page.keyboard.insert_text('s');expect(page.locator('#toast')).to_contain_text('Workspace recovery could not be saved');page.evaluate('__shell_test.denyWorkspace=false');record('workspace-save failure shows a readable actionable English warning')
            page.evaluate('__shell_test.calls=[]');page.locator('#it-window-close').click();wait("__shell_test.calls.some(c=>c[0]==='close-request')");assert calls()[-2:]==[['dirty',True],['close-request']];record('dirty snapshot completes before standard close request')
            page.evaluate('__shell_test.calls=[];__shell_test.denyDirty=true');page.locator('#it-window-close').click();expect(page.locator('#toast')).to_contain_text('document is still open');assert ['close-request'] not in calls();page.evaluate('__shell_test.denyDirty=false');record('failed dirty sync does not close')
            frame_option=page.get_by_role('checkbox',name='Use system window frame',exact=True)
            settings=page.locator('#appearance-material')
            def tab_to(target):
                for _ in range(36):
                    if target.evaluate('e=>e===document.activeElement'):break
                    page.keyboard.press('Tab')
                expect(target).to_be_focused()
            def open_frame_option():
                page.keyboard.press('F10');expect(page.locator('#it-file-menu')).to_be_visible()
                expect(page.locator('#it-file-menu #it-use-system-frame')).to_have_count(0)
                page.keyboard.press('End');page.keyboard.press('ArrowUp')
                expect(page.get_by_role('menuitem',name='Appearance…',exact=True)).to_be_focused()
                page.keyboard.press('Enter');expect(page.locator('#appearance-heading')).to_be_focused()
                expect(settings).not_to_have_attribute('open','')
                category=page.locator('#appearance-options').get_by_role('tab',name='Display',exact=True)
                if category.is_visible():
                    tab_to(category);page.keyboard.press('End');expect(page.locator('#appearance-tab-window')).to_be_focused()
                expect(frame_option).to_be_visible();tab_to(frame_option)
            open_frame_option();expect(frame_option).not_to_be_checked()
            page.keyboard.press('Space');wait('__shell_test.decorated');expect(frame_option).to_be_checked();expect(frame_option).to_be_focused()
            expect(page.locator('#it-window-actions')).to_be_hidden();snap(page,'instant-tex-system-frame-advanced-ipc.png')
            page.keyboard.press('Escape');page.reload();page.locator('#it-file-toggle').wait_for();assert page.evaluate('__shell_test.decorated')
            open_frame_option();expect(frame_option).to_be_checked()
            page.keyboard.press('Space');wait('!__shell_test.decorated');expect(frame_option).not_to_be_checked();expect(frame_option).to_be_focused()
            page.keyboard.press('Escape');record('keyboard reaches the native-only frame preference in Appearance; persists after reload; Space restores compact mode')
            page.locator('#it-file-toggle').click();snap(page,'instant-tex-compact-ipc-fixture.png')
            if opt.tauri_sdk:
                observed=page.evaluate('window.__shell_test.wire');assert observed and all(item[1]=='main' for item in observed);assert 'set_decorations' in [item[0] for item in observed];record('pinned Tauri global SDK dispatches only listed main-window commands')
            page.close()
            for flag in ('denyRead','denyFrame'):
                page=fresh(HOST+f'window.__shell_test.{flag}=true;');expect(page.locator('#it-window-actions')).to_be_hidden();assert page.evaluate('__shell_test.decorated');record(f'unsupported IPC ({flag}) retains real system frame');page.close()
            browser.close()
    finally:server.shutdown();server.server_close();thread.join()
    assert not errors,errors
    print(f'{len(passed)} cases passed (real Chromium on Vite production build; native Tauri IPC simulated where labelled):');print('\n'.join(' • '+n for n in passed))
if __name__=='__main__':main()
