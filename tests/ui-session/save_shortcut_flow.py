"""Trusted Chromium key events against the release editor; OS picker/storage are disposable."""
import argparse
import hashlib
import json
import threading
import time
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright
from serve import Host

def main():
    cli=argparse.ArgumentParser()
    cli.add_argument('--dist',required=True,type=Path);cli.add_argument('--chromium',required=True)
    cli.add_argument('--out',required=True,type=Path);cli.add_argument('--observe',action='store_true')
    o=cli.parse_args();o.out.mkdir(exist_ok=True,parents=True)
    host=Host(o.dist);thread=threading.Thread(target=host.serve_forever,daemon=True);thread.start()
    origin=host.origin();results=[];outside=[];errors=[]
    def opened(c):
        g=c.new_page();g.set_default_timeout(4200);g.on('pageerror',lambda e:errors.append(str(e)))
        g.goto(origin+'/?regression');g.locator('#open').click()
        g.get_by_role('dialog',name='Открытие файла (стенд)').get_by_role('button',name='Открыть').click()
        expect(g.locator('#document-tabs [aria-selected=true]')).to_have_attribute('title','Период.tex')
        g.locator('.cm-content').focus();g.keyboard.press('Control+End');g.keyboard.insert_text('\n% typed in this test')
        g.evaluate("""window.qakeys=[];
          window.addEventListener('keydown',e=>{if(e.code==='KeyS')qakeys.push({
          key:e.key,ctrl:e.ctrlKey,meta:e.metaKey,shift:e.shiftKey,alt:e.altKey,
          repeat:e.repeat,composing:e.isComposing,trusted:e.isTrusted});},true);""")
        return g,c.new_cdp_session(g)
    def pick(g):return g.get_by_role('dialog',name='Сохранение файла (стенд)')
    def probe(g):return g.evaluate('fixtureProbe.inspect()')
    def key(g,c,k,mods,repeat=False):
        v={'code':'KeyS','key':k,'windowsVirtualKeyCode':83,'nativeVirtualKeyCode':83,'modifiers':mods}
        c.send('Input.dispatchKeyEvent',{'type':'rawKeyDown','autoRepeat':repeat,**v})
        c.send('Input.dispatchKeyEvent',{'type':'keyUp',**v})
        q=g.evaluate('qakeys.at(-1)');assert q['trusted'] and q['key']==k and q['shift']==bool(mods&8) and q['ctrl']==bool(mods&2) and q['meta']==bool(mods&4) and q['alt']==bool(mods&1),q
        return q
    def as_case(g,c,k='s',mods=10):
        original=probe(g)['files']['Период.tex']['text']
        q=key(g,c,k,mods);g.wait_for_timeout(200)
        s=probe(g)
        assert pick(g).is_visible() and not s['writes'] and s['files']['Период.tex']['text']==original,{'picker':pick(g).is_visible(),'writes':len(s['writes']),'event':q}
        g.keyboard.press('Escape');expect(pick(g)).to_be_hidden()
        s=probe(g);assert not s['writes'] and s['files']['Период.tex']['text']==original
        return q
    def ordinary(g,c):
        q=key(g,c,'s',2)
        until=time.monotonic()+3
        while time.monotonic()<until and not probe(g)['writes']:g.wait_for_timeout(35)
        s=probe(g)
        assert len(s['writes'])==1 and s['writes'][0]['name']=='Период.tex' and s['writes'][0]['text'].endswith('% typed in this test'),s['writes']
        assert not pick(g).is_visible()
        return q
    def guarded(g,c,mode):
        if mode=='help-dialog':
            g.keyboard.press('F1')
            expect(g.locator('#help-dialog')).to_be_visible()
        elif mode=='ime':
            c.send('Input.imeSetComposition',{'text':'им','selectionStart':2,'selectionEnd':2})
            until=time.monotonic()+3
            while time.monotonic()<until and not g.evaluate('window.instantDebug.editor.compositionStarted'):g.wait_for_timeout(40)
            assert g.evaluate('window.instantDebug.editor.compositionStarted')
        q=key(g,c,'s',11 if mode=='altgr' else 10,repeat=(mode=='repeat'))
        g.wait_for_timeout(160);s=probe(g)
        assert not pick(g).is_visible() and not s['writes'],{'mode':mode,'event':q,'writes':len(s['writes'])}
        if mode=='help-dialog':expect(g.locator('#help-dialog')).to_be_visible()
        return q
    def outside_editor(g,c):
        g.locator('#it-file-toggle').focus()
        return as_case(g,c)
    tests=[
        ('Ctrl-Shift physical S sends lowercase s: Save As only, cancel never writes',lambda g,c:as_case(g,c)),
        ('Meta-Shift physical S sends lowercase s: Save As only, cancel never writes',lambda g,c:as_case(g,c,'s',12)),
        ('Ctrl-Shift uppercase S: Save As only, cancel never writes',lambda g,c:as_case(g,c,'S')),
        ('Russian keyboard uppercase Ы: Save As only',lambda g,c:as_case(g,c,'Ы')),
        ('Russian keyboard lowercase ы: Save As only',lambda g,c:as_case(g,c,'ы')),
        ('Plain Ctrl-S writes once to the bound native file',ordinary),
        ('Ctrl-Alt-Shift (AltGr-style) does not save',lambda g,c:guarded(g,c,'altgr')),
        ('Active IME preedit owns its keyboard, no Save',lambda g,c:guarded(g,c,'ime')),
        ('Open Help modal owns its keys, no Save',lambda g,c:guarded(g,c,'help-dialog')),
        ('Auto-repeat does not reopen Save As or save original',lambda g,c:guarded(g,c,'repeat')),
        ('Outside editor (toolbar) same Save As semantics',outside_editor),
    ]
    try:
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=o.chromium,headless=True,args=['--disable-dev-shm-usage'])
            for name,run in tests:
                with browser.new_context(viewport={'width':800,'height':655},locale='ru-RU') as c:
                    def route(r):
                        u=urlsplit(r.request.url)
                        if u.scheme in ('blob','data') or u.scheme+'://'+u.netloc==origin:r.continue_()
                        else:outside.append(r.request.url);r.abort()
                    c.route('**/*',route)
                    g,cdp=opened(c)
                    try:q=run(g,cdp);results.append({'case':name,'pass':True,'trustedEvent':q})
                    except Exception as e:results.append({'case':name,'pass':False,'error':str(e)[:500],'event':g.evaluate('qakeys.at(-1)')});print('FAILED',name,str(e)[:260],flush=True)
            browser.close()
    finally:host.shutdown();host.server_close();thread.join()
    report={'entryDigest':hashlib.sha256((o.dist/'index.html').read_bytes()).hexdigest(),'tests':results,'blockedRequests':outside,'pageErrors':errors}
    (o.out/'result.json').write_text(json.dumps(report,ensure_ascii=False,indent=2))
    print(f'{sum(x["pass"] for x in results)}/{len(results)} keyboard/native-picker cases',flush=True)
    return 0 if o.observe or (all(x['pass'] for x in results) and not errors and not outside) else 1
if __name__=='__main__':raise SystemExit(main())
