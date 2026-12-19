"""Native CodeMirror preamble fold for first launch and explicit teaching drafts.

npm run build
python tests/ui-session/preamble-fold.py --dist dist --chromium /path/to/chromium
"""
import argparse
import json
import threading
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from serve import Host

STATE = """() => {
    const e=window.instantDebug.editor,r=e.state.selection.main,
      coords=e.coordsAtPos(r.head,1),bounds=e.scrollDOM.getBoundingClientRect();
    return {doc:e.state.doc.toString(),head:r.head,line:e.state.doc.lineAt(r.head).text,
      caretVisible:!!coords&&coords.top>=bounds.top-2&&coords.bottom<=bounds.bottom+2,
      top:e.scrollDOM.scrollTop,focused:e.contentDOM===document.activeElement,dirty:document.title.startsWith('•')};
}"""

def run(browser,url,width):
    context=browser.new_context(viewport={'width':width,'height':560},reduced_motion='reduce')
    errors=[]
    def window():
        page=context.new_page()
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto(url+'/?regression')
        page.locator('.cm-content').wait_for()
        page.evaluate('document.fonts.ready')
        return page
    page=window()
    def open_template(id):
        source=page.locator('.cm-content')
        if source.is_visible(): source.focus()
        page.keyboard.press('Control+n')
        expect(page.locator('#template-dialog')).to_be_visible()
        page.locator(f'[data-template="{id}"]').click()
        expect(page.locator('#template-dialog')).to_be_hidden()
        expect(page.locator('.cm-content')).to_be_focused()
        page.wait_for_timeout(130)
    folded=lambda p:p.get_by_role('button',name='Show preamble',exact=True)
    try:
        assert folded(page).count()==0,'unconfirmed bootstrap is not a true first launch'
        open_template('empty')
        expect(folded(page)).to_be_visible()
        blank=page.evaluate(STATE)
        assert blank['caretVisible'] and blank['focused'] and not blank['dirty']
        assert blank['doc'][:blank['head']].endswith(r'\begin{document}'+'\n')
        assert blank['doc'][blank['head']:]=='\n'+r'\end{document}'+'\n'
        assert r'\documentclass' not in page.locator('.cm-content').inner_text()
        expect(page.locator('#source-content-jump')).to_be_hidden()
        page.keyboard.press('Control+Shift+BracketRight')
        expect(folded(page)).to_have_count(0)
        expanded_blank=page.evaluate(STATE)
        assert (expanded_blank['doc'],expanded_blank['head'],expanded_blank['dirty'])==(blank['doc'],blank['head'],False)
        assert r'\documentclass' in page.locator('.cm-content').inner_text()
        open_template('fragment')
        assert page.evaluate(STATE)['doc']==''
        assert folded(page).count()==0,'raw fragment must not fold'

        open_template('lab')
        expect(folded(page)).to_be_visible()
        lab=page.evaluate(STATE)
        assert '\\documentclass' in lab['doc'] and '\\usepackage{amsmath' in lab['doc']
        assert lab['caretVisible'] and 'Измерение периода колебаний' in lab['line'] and not lab['dirty']
        assert '\\documentclass' not in (page.locator('.cm-content').inner_text() or '')

        # Keyboard activation reaches the real CodeMirror widget. The button
        # is not another external editor and never changes the source text.
        page.keyboard.press('Escape')
        page.keyboard.press('Tab')
        expect(folded(page)).to_be_focused(timeout=1800)
        page.keyboard.press('Enter')
        expect(folded(page)).to_have_count(0)
        expect(page.locator('.cm-content')).to_be_focused()
        unfolded=page.evaluate(STATE)
        assert unfolded['doc']==lab['doc'] and unfolded['head']==lab['head'] and not unfolded['dirty']
        assert '\\documentclass' in (page.locator('.cm-content').inner_text() or '')

        page.keyboard.press('Control+Shift+f')
        expect(page.locator('#workspace')).to_have_class('preview-only')
        open_template('analysis')
        expect(page.locator('#workspace')).not_to_have_class('preview-only')
        expect(folded(page)).to_be_visible()
        page.keyboard.press('Control+Shift+BracketRight')
        expect(folded(page)).to_have_count(0)

        # Closing/reopening a workspace leaves the preamble visible, even if
        # it was folded in memory in the previous window.
        open_template('geometry')
        expect(folded(page)).to_be_visible()
        geometry=page.evaluate(STATE)
        assert geometry['caretVisible'] and 'Локальная геометрия кривой' in geometry['line']
        page.keyboard.press('Control+Tab')
        expect(page.locator('#document-tab-list [aria-selected=true]')).to_contain_text('Calculus')
        expect(folded(page)).to_have_count(0)
        page.keyboard.press('Control+Tab')
        expect(page.locator('#document-tab-list [aria-selected=true]')).to_contain_text('Analytic geometry')
        expect(folded(page)).to_be_visible()
        page.wait_for_timeout(380)
        page.close()
        page=window()
        expect(page.locator('#document-tab-list [aria-selected=true]')).to_contain_text('Analytic geometry')
        assert folded(page).count()==0
        restored=page.evaluate(STATE)
        assert restored['doc']==geometry['doc'] and restored['head']==geometry['head']

        # A normal native-file open still shows the original first line.
        page.keyboard.press('Control+o')
        chooser=page.get_by_role('dialog',name='Открытие файла (стенд)')
        chooser.get_by_role('button',name='Открыть').click()
        expect(page.locator('#document-tab-list [aria-selected=true]')).to_contain_text('Период.tex')
        external=page.evaluate(STATE)
        assert folded(page).count()==0 and external['caretVisible']
        assert external['head']==0 and external['line'].startswith('\\documentclass')
        assert not errors
        print(json.dumps({'viewport':f'{width}×560','freshTeaching':lab['line'],
            'blankFoldPreservesLaTeXAndCaret':True,'unfoldPreservesCaretAndText':True,'noAutoFold':[
                'unconfirmed seed','raw fragment','recovered tab','externally opened file'],
            'sessionSwitchRetainsExplicitFold':True,'newTemplateRevealsSourceFromPreviewOnly':True,'jsErrors':errors},ensure_ascii=False))
    finally: context.close()

def first_launch(browser,url,width):
    context=browser.new_context(viewport={'width':width,'height':560},reduced_motion='reduce')
    errors=[]
    first=url+'/?regression&first-run'
    try:
        page=context.new_page()
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto(first)
        fold=page.get_by_role('button',name='Show preamble',exact=True)
        source=page.locator('.cm-content')
        expect(fold).to_be_visible()
        expect(page.locator('#document-tab-list [aria-selected=true]')).to_contain_text('Untitled.tex')
        expect(page.locator('#preview-empty')).to_be_visible()
        expect(page.locator('#rendered h1')).to_have_count(0)
        page.evaluate('document.fonts.ready')
        seed=page.evaluate(STATE)
        assert seed['caretVisible'] and seed['focused'] and not seed['dirty'],seed
        assert seed['line']=='' and seed['top']==0,seed
        assert r'\documentclass' in seed['doc'] and r'\documentclass' not in source.inner_text()
        assert seed['doc'][seed['head']:]=='\n'+r'\end{document}'+'\n'
        assert seed['doc'][:seed['head']].endswith(r'\begin{document}'+'\n')
        if width==800:
            page.keyboard.press('Escape')
            page.keyboard.press('Tab')
            expect(fold).to_be_focused()
            page.keyboard.press('Enter')
        else:
            page.keyboard.press('Control+Shift+BracketRight')
        expect(fold).to_have_count(0)
        expect(source).to_be_focused()
        expanded=page.evaluate(STATE)
        assert (expanded['doc'],expanded['head'],expanded['dirty'])==(seed['doc'],seed['head'],False),expanded

        # Reopen a document the user actually edited and moved within. It is
        # the same former welcome name, not a new empty profile.
        page.keyboard.insert_text('x')
        page.keyboard.press('Control+Home')
        page.keyboard.press('ArrowRight')
        page.wait_for_function("""() => {
          const tab=window.fixtureProbe.inspect().session?.workspace?.tabs[0];
          return tab?.dirty&&tab.text.split('\\n').includes('x')&&tab.selection.ranges[0].head===1;
        }""")
        parked=page.evaluate(STATE)
        assert parked['head']==1 and parked['line'].startswith(r'\documentclass'),parked
        page.reload()
        expect(source).to_be_focused()
        expect(fold).to_have_count(0)
        page.evaluate("document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))")
        restored=page.evaluate(STATE)
        assert abs(restored.pop('top')-parked.pop('top'))<=3,(parked,restored)
        assert restored==parked,(parked,restored)
        assert not errors,errors
        print(json.dumps({'viewport':f'{width}×560','firstLaunch':'folded, blank body and caret visible',
            'keyboardUnfold':'text and caret unchanged','reopened':'same edited draft, unfolded, same caret and view'},ensure_ascii=False))
    finally: context.close()

def not_fresh(browser,url):
    fixtures=[
        ('confirmed native empty, existing web window preference','instant-tex:window-frame','system'),
        ('saved appearance, no workspace','instant-tex:disposable-host:1:appearance',json.dumps({'editorSize':24})),
        ('existing empty workspace','instant-tex:disposable-host:1:session','{"workspace":{"version":1,"tabs":[]}}'),
        ('damaged workspace metadata','instant-tex:disposable-host:1:session','{broken'),
    ]
    for name,key,value in fixtures:
        context=browser.new_context(viewport={'width':800,'height':560},reduced_motion='reduce')
        try:
            context.add_init_script('localStorage.setItem('+json.dumps(key)+','+json.dumps(value)+');')
            page=context.new_page();page.goto(url+'/?regression&first-run')
            expect(page.locator('.cm-content')).to_be_focused()
            expect(page.locator('.it-preamble-fold')).to_have_count(0)
            print('Preserved non-fresh startup:',name)
        finally: context.close()

def main():
    p=argparse.ArgumentParser()
    p.add_argument('--dist',required=True,type=Path)
    p.add_argument('--chromium')
    args=p.parse_args()
    host=Host(args.dist)
    thread=threading.Thread(target=host.serve_forever,daemon=True)
    thread.start()
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=args.chromium,headless=True,args=['--disable-dev-shm-usage'])
            try:
                for width in (800,1280):
                    first_launch(browser,host.origin(),width)
                    run(browser,host.origin(),width)
                not_fresh(browser,host.origin())
            finally: browser.close()
    finally:
        host.shutdown()
        host.server_close()
        thread.join()

if __name__=='__main__':
    main()
