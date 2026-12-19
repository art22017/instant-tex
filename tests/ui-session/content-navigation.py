"""Check narrow-window template entry and discoverable source navigation.

npm run build
python tests/ui-session/content-navigation.py --dist dist --chromium /path/to/chromium
Only the desktop file chooser and workspace storage are fixtures.
"""
import argparse
import json
import threading
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from serve import Host

METRICS = """() => {
    const editor=window.instantDebug.editor, p=editor.state.selection.main.head, rect=editor.coordsAtPos(p,1),
          view=editor.scrollDOM.getBoundingClientRect();
    return {caret:p,line:editor.state.doc.lineAt(p).text,visible:!!rect&&rect.top>=view.top-2&&rect.bottom<=view.bottom+2,
      top:editor.scrollDOM.scrollTop,dirty:document.title.startsWith('•'),focused:document.activeElement===editor.contentDOM,
      text:editor.state.doc.toString(),previewOnly:document.getElementById('workspace').classList.contains('preview-only')};
}"""

def use_template(page,key):
    page.keyboard.press('Control+n')
    dialog=page.locator('#template-dialog')
    expect(dialog).to_be_visible()
    for i in range(11):
        if page.evaluate('(key)=>document.activeElement?.dataset.template===key',key):
            break
        page.keyboard.press('Tab')
    else:
        raise AssertionError('Template is not reachable with Tab')
    page.keyboard.press('Enter')
    expect(dialog).to_be_hidden()
    expect(page.locator('.cm-content')).to_be_focused()

def run(browser,url):
    errors=[]
    context=browser.new_context(viewport={'width':800,'height':560},reduced_motion='reduce')
    def window():
        p=context.new_page()
        p.on('pageerror',lambda error:errors.append(str(error)))
        p.goto(url+'/?regression')
        p.locator('.cm-content').wait_for()
        p.evaluate('document.fonts.ready')
        return p
    page=window()
    try:
        default=page.evaluate(METRICS)
        assert default['visible'] and default['focused']
        use_template(page,'lab')
        expect(page.locator('#document-tab-list [aria-selected=true]')).to_contain_text('Physics lab')
        new=page.evaluate(METRICS)
        assert 'Измерение периода колебаний' in new['line'] and new['visible']
        assert new['top']>100 or page.locator('.it-preamble-fold').is_visible()
        assert new['focused'] and not new['dirty']
        jump=page.get_by_role('menuitem',name='Go to document body',exact=True)
        page.keyboard.press('F10');page.locator('[data-menu-open=navigate]').click();expect(jump).to_be_enabled();page.keyboard.press('Escape');page.keyboard.press('Escape')
        assert page.evaluate("document.querySelector('#it-output-slot').getBoundingClientRect().bottom < document.querySelector('#rendered h1').getBoundingClientRect().top")
        page.keyboard.press('Control+o')
        dialog=page.get_by_role('dialog',name='Открытие файла (стенд)')
        expect(dialog).to_be_visible()
        dialog.get_by_role('button',name='Открыть').click()
        expect(page.locator('#document-tab-list [aria-selected=true]')).to_contain_text('Период.tex')
        external=page.evaluate(METRICS)
        assert external['line'].startswith('\\documentclass') and external['caret']==0 and external['top']==0,external
        assert external['focused'] and not external['dirty']
        page.keyboard.press('Control+Shift+f')
        expect(page.locator('#workspace')).to_have_class('preview-only')
        page.keyboard.press('F10');page.locator('[data-menu-open=navigate]').click();expect(jump).to_be_enabled();jump.focus()
        page.keyboard.press('Enter')
        expect(page.locator('.cm-content')).to_be_focused()
        jumped=page.evaluate(METRICS)
        assert jumped['line']=='\\section{Измерение периода}' and jumped['visible'] and not jumped['previewOnly']
        assert jumped['text']==external['text'] and not jumped['dirty']
        page.keyboard.press('F1')
        expect(page.locator('#help-dialog')).to_contain_text('double-click a paragraph in Instant')
        page.keyboard.press('Escape')
        p=page.evaluate(METRICS)
        assert p['caret']==jumped['caret'] and p['focused']
        # Deliberately move the visible source independently of the explicit
        # jump. Relaunch must not force the origin or the body-start location.
        page.keyboard.press('Control+Home')
        page.keyboard.press('ArrowRight')
        page.wait_for_timeout(160)
        page.locator('.cm-scroller').hover(position={'x':90,'y':95})
        page.mouse.wheel(0,74)
        page.wait_for_timeout(300)
        before=page.evaluate(METRICS)
        assert before['caret']==1 and 0<before['top']<jumped['top']
        page.keyboard.press('Control+Tab')
        expect(page.locator('#document-tab-list [aria-selected=true]')).to_contain_text('Physics lab')
        page.keyboard.press('Control+Tab')
        expect(page.locator('#document-tab-list [aria-selected=true]')).to_contain_text('Период.tex')
        page.wait_for_timeout(400)
        page.close()
        page=window()
        expect(page.locator('#document-tab-list [aria-selected=true]')).to_contain_text('Период.tex')
        recovered=page.evaluate(METRICS)
        assert recovered['text']==before['text'] and recovered['caret']==before['caret']
        assert abs(recovered['top']-before['top'])<=4 and recovered['focused']
        raw_key='fragment' if page.locator('[data-template=fragment]').count() else 'empty'
        use_template(page,raw_key)
        jump=page.get_by_role('menuitem',name='Go to document body',exact=True)
        page.keyboard.press('F10');page.locator('[data-menu-open=navigate]').click();expect(jump).to_be_disabled();page.keyboard.press('Escape');page.keyboard.press('Escape')
        page.keyboard.insert_text('% \\begin{document} не является началом\n\\section{Документ без преамбулы}')
        page.keyboard.press('F10');page.locator('[data-menu-open=navigate]').click();expect(jump).to_be_disabled();page.keyboard.press('Escape');page.keyboard.press('Escape')
        assert not errors
        print(json.dumps({
            'viewport':'800×560','freshStartsVisible':default['line'],'newTemplateVisible':new['line'],
            'externalStartsAtOriginalTop':external['line'],'explicitJump':jumped['line'],
            'recoveredCaretAndViewport':[recovered['caret'],recovered['top']],
            'freshBlankAndFakeCommentWithoutJump':True,'errors':errors,
        },ensure_ascii=False))
    finally:
        context.close()

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--dist',required=True,type=Path)
    parser.add_argument('--chromium')
    args=parser.parse_args()
    host=Host(args.dist)
    thread=threading.Thread(target=host.serve_forever,daemon=True)
    thread.start()
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=args.chromium,headless=True,args=['--disable-dev-shm-usage'])
            try: run(browser,host.origin())
            finally: browser.close()
    finally:
        host.shutdown()
        host.server_close()
        thread.join()

if __name__=='__main__':
    main()
