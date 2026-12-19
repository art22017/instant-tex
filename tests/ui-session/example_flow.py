"""Click the production File menu -> Open Example through its bundled IPC fixture."""
import argparse, hashlib, json, re, threading, time
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright
from serve import Host
def main():
    a=argparse.ArgumentParser();a.add_argument('--dist',required=True,type=Path);a.add_argument('--chromium',required=True);a.add_argument('--out',required=True,type=Path);a.add_argument('--observe',action='store_true');o=a.parse_args();o.out.mkdir(exist_ok=True,parents=True)
    host=Host(o.dist);thread=threading.Thread(target=host.serve_forever,daemon=True);thread.start()
    errors=[];external=[];cases=[]
    def act(g):return g.locator('#document-tabs [role=tab][aria-selected=true]')
    def source(g):return g.locator('.cm-content')
    def tabs(g):return g.locator('#document-tabs [role=tab]')
    def snapshot(g):return g.evaluate('fixtureProbe.inspect()')
    def wait(g,match,why):
        end=time.monotonic()+4.0
        while time.monotonic()<end:
            s=snapshot(g)
            if match(s):return s
            g.wait_for_timeout(45)
        raise AssertionError(why)
    def launch(g):
        g.locator('#it-file-toggle').click()
        g.get_by_role('menuitem',name='Open an example',exact=True).click()
    def pick_file(g):
        g.locator('#it-file-toggle').click()
        g.get_by_role('menuitem',name='Open file…',exact=True).click()
    def opened(g):
        pick_file(g);g.get_by_role('dialog',name='Открытие файла (стенд)').get_by_role('button',name='Открыть').click()
        expect(act(g)).to_have_attribute('title','Период.tex')
        expect(g.locator('#rendered')).to_contain_text('Измерение периода')
        return wait(g,lambda s:s['session'] and any(t['name']=='Период.tex' for t in s['session']['workspace']['tabs']),'opened native file never persisted')
    def edit(g):
        source(g).focus();g.keyboard.press('Control+End');g.keyboard.insert_text('\n% мой незаписанный текст')
    def preserved(g):
        trace=snapshot(g)['trace']
        assert 'confirm-replace' not in trace and 'file-detach' not in trace,trace
    def clean(g):
        begin=opened(g);opener=tabs(g).count();native=begin['active'];old=begin['files']['Период.tex']['text']
        launch(g);expect(act(g)).to_have_text('Example');expect(g.locator('#rendered')).to_contain_text('Непрерывность функции')
        assert tabs(g).count()==opener+1 and not snapshot(g)['active']
        expect(g.get_by_role('tab',name='Период.tex',exact=True)).to_have_attribute('aria-selected','false')
        g.keyboard.press('Control+Tab');expect(act(g)).to_have_text('Период.tex');assert snapshot(g)['active']==native
        expect(g.locator('#rendered')).to_contain_text('Измерение периода')
        assert snapshot(g)['files']['Период.tex']['text']==old and not snapshot(g)['writes'];preserved(g)
    def dirty(g):
        opened(g);edit(g);expect(act(g)).to_have_attribute('aria-label',re.compile('unsaved'))
        launch(g);expect(act(g)).to_have_text('Example')
        g.keyboard.press('Control+Tab');expect(act(g)).to_have_attribute('title','Период.tex')
        g.keyboard.press('Control+End');expect(source(g)).to_contain_text('мой незаписанный текст')
        assert g.title().startswith('•') and not snapshot(g)['writes']
        source(g).focus();g.keyboard.press('Control+s')
        s=wait(g,lambda q:q['writes'],'Ctrl+S after returning never wrote original');assert s['writes']==[{'name':'Период.tex','text':s['files']['Период.tex']['text']}]
        assert s['writes'][0]['text'].endswith('% мой незаписанный текст');expect(act(g)).to_have_text('Период.tex');preserved(g)
    def repeats(g):
        start=tabs(g).count()
        launch(g);expect(act(g)).to_have_text('Example');edit(g)
        launch(g);expect(act(g)).to_have_text('Example')
        assert tabs(g).count()==start+2
        assert source(g).get_by_text('мой незаписанный текст',exact=False).count()==0
        g.keyboard.press('Control+Tab');expect(act(g)).to_have_attribute('aria-label','Example, unsaved changes')
        source(g).focus();g.keyboard.press('Control+End');expect(source(g)).to_contain_text('мой незаписанный текст')
        assert not snapshot(g)['writes'];preserved(g)
    def guarded(g):
        g.evaluate("fixtureProbe.queue('hold')");pick_file(g);wait(g,lambda s:s['dialogs']==1,'picker did not start')
        start=tabs(g).count();launch(g);assert tabs(g).count()==start
        g.evaluate("fixtureProbe.finish(null)");g.wait_for_timeout(100)
        launch(g);expect(act(g)).to_have_text('Example')
        assert tabs(g).count()==start+1 and not snapshot(g)['writes'];preserved(g)
    matrix=[('clean linked file kept, original watch restored',clean),('dirty linked file stays editable and saves to original path',dirty),('two repeated examples do not overwrite either draft',repeats),('example cannot steal an in-flight native picker',guarded)]
    try:
        with sync_playwright() as p:
            b=p.chromium.launch(executable_path=o.chromium,headless=True,args=['--disable-dev-shm-usage'])
            for name,f in matrix:
                with b.new_context(viewport={'width':1000,'height':740}, locale='ru-RU', reduced_motion='reduce') as c:
                    def intercept(r):
                        u=urlsplit(r.request.url)
                        if u.scheme in ('blob','data') or u.scheme+'://'+u.netloc==host.origin():r.continue_()
                        else:external.append(r.request.url);r.abort()
                    c.route('**/*',intercept);g=c.new_page();g.set_default_timeout(1700);g.on('pageerror',lambda e:errors.append(str(e)))
                    g.on('dialog',lambda modal:modal.dismiss()) # a spurious discard prompt MUST lose the test
                    g.goto(host.origin()+'/?regression');expect(source(g)).to_be_visible();expect(g.locator('#it-file-toggle')).to_be_visible()
                    try:f(g);cases.append({'case':name,'pass':True})
                    except Exception as exc:cases.append({'case':name,'pass':False,'error':str(exc)[:420]});print('FAILED',name,str(exc)[:120],flush=True)
            b.close()
    finally:host.shutdown();host.server_close();thread.join()
    r={'distEntrySHA256':hashlib.sha256((o.dist/'index.html').read_bytes()).hexdigest(),'cases':cases,'errors':errors,'blockedOutside':external,'app':'real production Chromium; synthetic disk/navigation IPC'}
    (o.out/'example-cases.json').write_text(json.dumps(r,ensure_ascii=False,indent=2));print(sum(x['pass'] for x in cases),'/',len(cases),flush=True)
    return 0 if o.observe or (all(x['pass'] for x in cases) and not errors and not external) else 1
if __name__=='__main__':raise SystemExit(main())
