"""Keyboard, small-pane and real-route regression for New document and Editor guide."""
import argparse
import json
from pathlib import Path
from threading import Thread
from playwright.sync_api import expect, sync_playwright
from serve import Host

TEMPLATE_NAMES=('Blank document','TeX fragment','Problem set','Calculus','Analytic geometry','Physics lab','Discrete mathematics')
GUIDE_TOPICS=('Quick start','Navigate','PDF & export','Connection')

def run(browser,origin,width,height,out):
    context=browser.new_context(viewport={'width':width,'height':height},reduced_motion='reduce')
    page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(origin+'/?regression');page.evaluate('document.fonts.ready')
    editor=page.locator('.cm-content');new=page.get_by_role('dialog',name='New document');guide=page.get_by_role('dialog',name='Editor guide')
    plus=page.get_by_role('button',name='New document',exact=True)
    expect(editor).to_be_focused()
    original=page.evaluate('instantDebug.editor.state.doc.toString()')
    def open_new():
        page.keyboard.press('Control+n');expect(new).to_be_visible();expect(new.get_by_role('button',name='Blank document')).to_be_focused()
    try:
        open_new();assert new.get_by_role('button').count()==len(TEMPLATE_NAMES)+1
        assert 'Russian template:' not in new.inner_text()
        assert new.locator('section h3').all_text_contents()==['Start from scratch','Study templates']
        assert new.locator('[data-template]').evaluate_all('els=>new Set(els.map(e=>e.getBoundingClientRect().x)).size')==1
        for choice in new.locator('[data-template]').all():
            expect(choice).to_have_accessible_name(choice.locator('strong').inner_text()+' '+choice.locator('span').inner_text())
            expect(choice).to_have_accessible_description('')
        if out:page.screenshot(path=str(out/f'{width}-new-document.png'),animations='disabled')
        page.keyboard.press('Escape');expect(new).to_be_hidden();expect(editor).to_be_focused()
        assert page.evaluate('instantDebug.editor.state.doc.toString()')==original
        plus.click();expect(new.get_by_role('button',name='Blank document')).to_be_focused()
        page.keyboard.press('Escape');expect(plus).to_be_focused()
        editor.focus();open_new()
        before=new.locator('#template-close').bounding_box()
        for i,name in enumerate(TEMPLATE_NAMES[:6]):
            if i:page.keyboard.press('Tab')
            expect(new.get_by_role('button',name=name,)).to_be_focused()
        after=new.locator('#template-close').bounding_box();assert before==after,(before,after)
        if width<480:assert new.locator('.reference-dialog-content').evaluate('e=>e.scrollTop')>0
        page.keyboard.press('Enter');expect(new).to_be_hidden();expect(editor).to_be_focused()
        expect(page.locator('#document-tab-list [aria-selected=true]')).to_have_text('Physics lab')
        assert page.evaluate(r'''()=>{
           const v=instantDebug.editor;return v.state.doc.lineAt(v.state.selection.main.head).text.includes('Измерение периода');}''')

        page.keyboard.press('F1');expect(guide).to_be_visible();expect(guide.get_by_role('heading',name='Editor guide')).to_be_focused()
        assert guide.locator('section h3').all_text_contents()==list(GUIDE_TOPICS)
        assert 'Folding does not edit the source.' in guide.inner_text()
        if out:page.screenshot(path=str(out/f'{width}-editor-guide.png'),animations='disabled')
        before=guide.locator('#close-help').bounding_box()
        for selector in ('#close-help','.editor-guide','a[href="#guide-write"]','a[href="#guide-navigation"]'):
            page.keyboard.press('Tab');expect(guide.locator(selector)).to_be_focused()
        url=page.url
        page.keyboard.press('Enter');expect(guide.locator('#guide-navigation')).to_be_focused()
        assert page.url==url and before==guide.locator('#close-help').bounding_box()
        page.keyboard.press('Escape');expect(guide).to_be_hidden();expect(editor).to_be_focused()

        page.keyboard.press('F1');assert guide.locator('.editor-guide').evaluate('e=>e.scrollTop')==0
        guide.get_by_text('Engine and export settings',exact=True).click()
        guide.get_by_role('button',name='Open PDF build details',exact=True).click()
        expect(guide).to_be_hidden();expect(page.locator('#compile-dialog')).to_be_visible()
        events=page.evaluate('window.fixtureProbe.inspect().trace');assert 'tex-info' in events and 'tex-build' not in events
        page.keyboard.press('Escape');expect(editor).to_be_focused()

        page.keyboard.press('F1');guide.get_by_role('button',name='Open ChatGPT',exact=True).click()
        expect(guide).to_be_hidden();expect(page.locator('#ai-panel')).to_be_visible()
        assert not any(e in ('codex-login','codex-ask','codex-work') for e in page.evaluate('window.fixtureProbe.inspect().trace'))
        page.keyboard.press('Escape');expect(editor).to_be_focused()

        # A keyboard command can be called from a field in the portaled
        # output popup. After it closes the trigger, not body, owns focus.
        zoom=page.locator('#it-output-actions-toggle')
        options=page.locator('#it-instant-options')
        zoom_out=options.get_by_role('button',name='Zoom out')
        zoom_field=options.get_by_role('spinbutton',name='Instant zoom percentage')
        open_file=page.locator('dialog[aria-label="Открытие файла (стенд)"]')
        save_as=page.locator('dialog[aria-label="Сохранение файла (стенд)"]')
        def enter_presets():
            zoom.focus();page.keyboard.press('Enter');expect(zoom_out).to_be_focused()
            zoom_field.focus();expect(zoom_field).to_be_focused()
        lab=page.evaluate('instantDebug.editor.state.doc.toString()')
        for key,d in [('F1',guide),('Control+n',new),('Control+t',new),('Control+o',open_file),('Control+Shift+s',save_as)]:
            enter_presets();page.keyboard.press(key);expect(d).to_be_visible()
            expect(page.locator('#it-output-actions')).to_be_hidden()
            page.keyboard.press('Escape');expect(d).to_be_hidden();expect(zoom).to_be_focused()
            assert page.evaluate('instantDebug.editor.state.doc.toString()')==lab
        enter_presets();page.keyboard.press('Control+o');expect(open_file).to_be_visible()
        open_file.get_by_role('button',name='Открыть',exact=True).focus();page.keyboard.press('Enter')
        expect(open_file).to_be_hidden();expect(editor).to_be_focused()
        expect(page.locator('#document-tab-list [aria-selected=true]')).to_have_text('Период.tex')
        assert page.evaluate('instantDebug.editor.state.doc.toString()')==page.evaluate("fixtureProbe.inspect().files['Период.tex'].text")
        assert not errors,errors
        return {'size':f'{width}×{height}','sevenTemplates':True,'oneColumn':True,'guideTopics':list(GUIDE_TOPICS),
                'stickyClose':True,'focusReturn':True,'openSettingsDoesNotBuild':True,'openChatDoesNotSignIn':True,
                'zoomCommandFocusReturn':True,'keyboardOpenFromZoom':True}
    finally:context.close()

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--dist',required=True,type=Path);parser.add_argument('--chromium',required=True)
    parser.add_argument('--out',type=Path);args=parser.parse_args()
    if args.out:args.out.mkdir(parents=True,exist_ok=True)
    host=Host(args.dist);worker=Thread(target=host.serve_forever,daemon=True);worker.start()
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=args.chromium,headless=True,ignore_default_args=['--hide-scrollbars'])
            results=[run(browser,host.origin(),width,height,args.out) for width,height in ((390,450),(800,560),(1280,800))]
            browser.close()
    finally:host.shutdown();host.server_close();worker.join()
    print(json.dumps(results,indent=2,ensure_ascii=False))

if __name__=='__main__':main()
