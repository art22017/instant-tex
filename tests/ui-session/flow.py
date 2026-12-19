"""Exercise the actual user entry points on a release build, with synthetic IPC /
file bindings only. For a historical comparison use --observe to retain failures.
python tests/ui-session/flow.py --dist dist --chromium /path/to/chromium --out /tmp/run
"""
import argparse, hashlib, json, time, threading, traceback
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
from serve import Host
def main():
    ap=argparse.ArgumentParser();ap.add_argument('--dist',type=Path,required=True);ap.add_argument('--chromium');ap.add_argument('--out',type=Path,required=True);ap.add_argument('--observe',action='store_true');o=ap.parse_args();o.out.mkdir(exist_ok=True,parents=True)
    host=Host(o.dist);thread=threading.Thread(target=host.serve_forever,daemon=True);thread.start()
    url=host.origin()+'/?regression';errors=[];outside=[];checks=[];observations={};refname='Период.tex'
    def pred(g,js):
        # Poll via DevTools without injecting an eval loop into the CSP-protected page.
        end=time.monotonic()+3.5
        while time.monotonic()<end:
            if g.evaluate(js):return
            g.wait_for_timeout(35)
        raise AssertionError('UI/fixture condition did not become true: '+js)
    def read(g):return g.evaluate('fixtureProbe.inspect()')
    def queue(g,*actions):g.evaluate('a=>fixtureProbe.queue(...a)',list(actions))
    def title(g,name):pred(g,'document.title.includes('+json.dumps(name)+')')
    def new(g):g.locator('#tab-new').click();g.locator('[data-template="fragment"]').click()
    def edit(g,word):g.locator('.cm-content').focus();g.keyboard.press('Control+End');g.keyboard.insert_text(word)
    def save(g,name=None):
        if name:queue(g,name)
        g.locator('.cm-content').focus();g.keyboard.press('Control+s')
    def opened(g,name=refname):
        queue(g,name);g.locator('#open').click();title(g,name)
    def create_case(g):
        # The first run sees the product's default workspace, never a pre-seeded app state.
        g.locator('#open').click();d=g.get_by_role('dialog',name='Открытие файла (стенд)');d.wait_for();d.get_by_role('button',name='Открыть').click();title(g,refname)
        expect(g.locator('#rendered')).to_contain_text('Измерение периода');g.evaluate('document.fonts.ready')
        g.screenshot(path=o.out/'open.png',animations='disabled')
        observations['opened']={'title':g.title(),'uiMode':g.locator('.compile-modes').count(),'pagesExposed':g.get_by_role('button',name='Next page').count(),'source':g.locator('.cm-content').is_visible(),'canvas':g.locator('#rendered').bounding_box(),'editor':g.locator('.source-panel').bounding_box()}
        edit(g,'\n% opened-and-edited');save(g);g.wait_for_timeout(90)
        state=read(g)
        assert len(state['writes'])==1 and state['writes'][0]['name']==refname and state['writes'][0]['text'].endswith('% opened-and-edited'),(g.locator('#toast').text_content(),state['writes'])
        assert not g.title().startswith('•'),g.title()
        new(g);title(g,'Untitled.tex');assert g.locator('#document-tabs [role=tab]').count()==3
    def cancel_case(g):
        edit(g,'\n% keep-after-cancel');queue(g,'cancel');g.locator('#open').click()
        pred(g,'fixtureProbe.inspect().dialogs===1');new(g);title(g,'Untitled.tex')
        g.keyboard.press('Control+Tab');expect(g.locator('.cm-content')).to_contain_text('% keep-after-cancel')
        assert g.title().startswith('•');opened(g);assert len(read(g)['writes'])==0
    def error_case(g):
        new(g);edit(g,'first text');save(g,'First.tex');title(g,'First.tex');before=read(g)['active']
        queue(g,'error');g.locator('#open').click();expect(g.locator('#toast')).to_contain_text('Тестовый документ не найден')
        assert len(g.locator('#document-tabs [role=tab]').all())==2 and read(g)['active']==before,read(g)['active']
        edit(g,' + after error');save(g);pred(g,"fixtureProbe.inspect().writes.length===2")
        assert read(g)['writes'][-1]=={'name':'First.tex','text':'first text + after error'}
        opened(g);expect(g.locator('#rendered')).to_contain_text('Измерение периода')
    def in_flight(g):
        new(g);edit(g,'alpha');save(g,'Alpha.tex');title(g,'Alpha.tex')
        new(g);edit(g,'beta');save(g,'Beta.tex');title(g,'Beta.tex');edit(g,' in progress')
        queue(g,'hold');g.locator('.cm-content').focus();g.keyboard.press('Control+o');pred(g,'fixtureProbe.inspect().dialogs===3')
        g.keyboard.press('Control+o');g.keyboard.press('Control+Tab');g.keyboard.press('Control+s');g.locator('#tab-new').click()
        g.wait_for_timeout(380)
        snap=read(g);assert snap['dialogs']==3 and len(snap['writes'])==2 and not g.locator('#template-dialog').is_visible()
        assert 'Beta.tex' in g.title(),g.title()
        doc=next(t for t in snap['session']['workspace']['tabs'] if t['id']==snap['session']['workspace']['active'])
        assert doc['text']=='beta in progress' and doc['dirty'] and snap['session']['bindings'][doc['id']]['name']=='Beta.tex'
        g.evaluate("fixtureProbe.finish(null)");g.wait_for_timeout(90);save(g);pred(g,"fixtureProbe.inspect().writes.length===3")
        assert read(g)['writes'][-1]=={'name':'Beta.tex','text':'beta in progress'}
        g.locator('.cm-content').focus();g.keyboard.press('Control+Tab');title(g,'Alpha.tex');edit(g,' later');save(g)
        pred(g,"fixtureProbe.inspect().writes.length===4");assert read(g)['writes'][-1]=={'name':'Alpha.tex','text':'alpha later'}
    def reconnect(g):
        new(g);edit(g,'one unsaved');g.keyboard.press('ArrowLeft');g.keyboard.press('ArrowLeft')
        new(g);edit(g,'two unsaved');g.keyboard.press('ArrowLeft')
        pred(g,"fixtureProbe.inspect().session.workspace.tabs.some(t=>t.text==='two unsaved'&&t.dirty)")
        s=read(g)['session']['workspace'];tabs={t['id']:t for t in s['tabs']};assert tabs[s['active']]['selection']['ranges'][0]['head']==10
        g.close();g=g.context.new_page();g.set_default_timeout(2300);g.goto(url);g.locator('.cm-content').wait_for()
        # Actual caret in a reopened window: no Debug hooks and no setContent().
        g.keyboard.insert_text('!');expect(g.locator('.cm-content')).to_contain_text('two unsave!d')
        g.keyboard.press('Control+Tab');expect(g.locator('.cm-content')).to_contain_text('one unsaved')
        g.keyboard.insert_text('?');expect(g.locator('.cm-content')).to_contain_text('one unsav?ed')
        assert len(read(g)['writes'])==0 and g.title().startswith('•')
    def menus(g):
        g.locator('.cm-content').focus();g.keyboard.press('F10');menu=g.get_by_role('menu');expect(menu).to_be_visible()
        expect(menu.get_by_role('menuitem').first).to_be_focused();g.keyboard.press('ArrowDown');expect(menu.get_by_role('menuitem').nth(1)).to_be_focused()
        g.keyboard.press('End');assert menu.locator(':focus').count()==1
        g.keyboard.press('Escape');expect(g.locator('.cm-content')).to_be_focused()
        g.locator('#appearance-toggle').click();g.keyboard.press('Escape');expect(g.locator('#appearance-toggle')).to_be_focused()
        g.locator('.cm-content').focus();g.keyboard.press('Control+t');expect(g.locator('#template-dialog')).to_be_visible();g.keyboard.press('Escape')
        assert not g.locator('#template-dialog').is_visible();expect(g.locator('.cm-content')).to_be_focused()
    def last_tab(g):
        edit(g,'\n% remain on cancellation')
        close=g.get_by_role('button',name='Close Untitled.tex',exact=True)
        g.once('dialog',lambda prompt:prompt.dismiss());close.click()
        assert 'Untitled.tex' in g.title()
        assert '% remain on cancellation' in g.evaluate('window.instantDebug.editor.state.doc.toString()')
        g.once('dialog',lambda prompt:prompt.accept());close.click()
        title(g,'Untitled.tex');expect(g.locator('.cm-content')).to_be_focused()
        g.keyboard.insert_text('Строка после закрытия.')
        text=g.evaluate('window.instantDebug.editor.state.doc.toString()')
        assert text.endswith('\\begin{document}\nСтрока после закрытия.\n\\end{document}\n')
        assert g.locator('#document-tabs [role=tab]').count()==1 and len(read(g)['writes'])==0
    cases=[('open-edit-save-new',create_case),('cancel-retry-preserves-dirty-draft',cancel_case),('read-error-restores-prior-disk-binding',error_case),('slow-picker-cannot-steal-tab-or-save-binding',in_flight),('two-unsaved-tabs-and-carets-survive-window-reopen',reconnect),('keyboard-file-menu-and-dialog-focus',menus),('last-tab-replacement-is-compilable-and-cancel-is-safe',last_tab)]
    try:
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=o.chromium,headless=True,args=['--disable-dev-shm-usage'])
            for name,action in cases:
                c=browser.new_context(viewport={'width':1280,'height':800},locale='ru-RU',reduced_motion='reduce')
                c.on('page',lambda pg:pg.on('pageerror',lambda e:errors.append(str(e))))
                def route(r):
                    u=urlsplit(r.request.url)
                    if u.scheme in ('blob','data') or (u.scheme+'://'+u.netloc)==host.origin():r.continue_()
                    else:outside.append(r.request.url);r.abort()
                c.route('**/*',route);g=c.new_page();g.set_default_timeout(2300);g.goto(url);g.locator('.cm-content').wait_for()
                try:action(g);checks.append({'case':name,'pass':True})
                except Exception as exc:checks.append({'case':name,'pass':False,'error':str(exc)[:600]});print('FAILED',name,str(exc)[:240],flush=True)
                c.close()
            browser.close()
    finally:host.shutdown();host.server_close();thread.join()
    report={'buildEntrySHA256':hashlib.sha256((o.dist/'index.html').read_bytes()).hexdigest(),'boundary':'real release frontend; disposable command-level/native file & dialog fixture, no credentials or OS disk', 'cases':checks,'observations':observations,'pageErrors':errors,'nonLocalRequests':outside}
    (o.out/'results.json').write_text(json.dumps(report,ensure_ascii=False,indent=2))
    print(json.dumps({'passed':sum(bool(c['pass']) for c in checks),'total':len(checks),'pageErrors':errors,'outside':outside},ensure_ascii=False),flush=True)
    return 0 if o.observe or (all(c['pass'] for c in checks) and not errors and not outside) else 1
if __name__=='__main__':raise SystemExit(main())
