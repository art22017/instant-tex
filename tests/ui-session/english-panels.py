"""Audit the built product at ru-RU, including accessible copy and validation.
Native adapters are isolated; user documents, OS dialogs and providers are not translatable UI.
"""
import argparse, json, re, threading
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from serve import Host

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--dist',required=True,type=Path);parser.add_argument('--chromium',required=True)
    opt=parser.parse_args()
    host=Host(opt.dist);service=threading.Thread(target=host.serve_forever,daemon=True);service.start()
    results=[];remote=[];errors=[]
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=opt.chromium,headless=True)
            ctx=browser.new_context(viewport={'width':1180,'height':760},locale='ru-RU',reduced_motion='reduce')
            def intercept(route):
                url=route.request.url
                if url.startswith(host.origin()+'/') or url.startswith(('blob:','data:')):route.continue_()
                else:remote.append(url);route.abort()
            ctx.route('**/*',intercept)
            g=ctx.new_page();g.set_default_timeout(3000);g.on('pageerror',lambda e:errors.append(str(e)))
            def reset():
                g.goto(host.origin()+'/?regression');expect(g.locator('#it-file-toggle')).to_be_visible()
                expect(g.locator('.cm-content')).to_be_visible()
            def menu(name):
                g.keyboard.press('Alt+v' if name=='Ask about the document…' else 'F10');g.get_by_role('menuitem',name=name,exact=True).click()
            def view_command(control):
                g.keyboard.press('Alt+v');g.locator('#it-view-panel '+control).click()
            def connected_composer(work=False):
                g.evaluate("""()=>{const core=window.__TAURI__.core,prior=core.invoke;
                  core.invoke=(name,args)=>args?.command==='codex-status'
                    ?Promise.resolve({phase:'ready',session:'synthetic-fixture',models:[{id:'sample-model',label:'Fixture model'}]})
                    :prior(name,args);}""")
                menu('Ask about the document…')
                model=g.get_by_role('combobox',name='Model',exact=True)
                expect(model).to_contain_text('Select a model')
                expect(g.locator('#ai-form')).to_be_hidden()
                model.press('ArrowDown');model.press('End');model.press('Enter')
                expect(g.locator('#ai-form')).to_be_visible()
                if work:g.locator('#ai-work-mode').click()
            def surface(name,locator):
                expect(locator).to_be_visible()
                attrs=locator.evaluate("""root => [root,...root.querySelectorAll('*')].filter(e => e.getClientRects().length && getComputedStyle(e).visibility!=='hidden').flatMap(e => ['aria-label','title','placeholder','alt'].map(a=>e.getAttribute(a)).filter(Boolean))""")
                visible=locator.inner_text();values=[visible]+attrs;bad=[v for v in values if re.search(r'[А-Яа-яЁё]',v)]
                assert not bad,(name,bad)
                results.append({'view':name,'accessibleLabels':len(attrs),'visibleLines':len(visible.splitlines())})
            reset();surface('clean launch',g.locator('body'))
            for name,action,target in [
                ('main menu',lambda:g.keyboard.press('F10'),'#it-file-menu'),
                ('file templates',lambda:menu('New document…'),'#template-dialog'),
                ('view menu',lambda:g.keyboard.press('Alt+v'),'#it-view-panel'),
                ('appearance',lambda:menu('Appearance…'),'#appearance-options'),
                ('keyboard help',lambda:g.keyboard.press('F1'),'#help-dialog'),
                ('project',lambda:view_command('#tool-project'),'#project-tool-window'),
                ('document structure',lambda:view_command('#tool-structure'),'#project-tool-window'),
                ('problems',lambda:view_command('#problems-toggle'),'#problems-panel'),
                ('build output',lambda:(view_command('#problems-toggle'),g.locator('#build-output-view').click()),'#build-output'),
                ('export menu',lambda:g.locator('#export-toggle').click(),'#export-options'),
                ('missing build engine',lambda:(g.locator('#export-toggle').click(),g.locator('#compile-open').click()),'#compile-dialog'),
                ('local suggestions',lambda:menu('Inline suggestions…'),'#autocomplete-dialog'),
                ('Ask composer',connected_composer,'#ai-panel'),
                ('Work composer',lambda:connected_composer(True),'#ai-panel'),
                ('ChatGPT connection',lambda:menu('Ask about the document…'),'.codex-settings'),
                ('chat history',lambda:(menu('Ask about the document…'),g.locator('#ai-history-toggle').click()),'#ai-history')]:
                reset();action()
                if name=='missing build engine':expect(g.locator('.compile-engine[role=status]')).to_contain_text('Tectonic not found')
                surface(name,g.locator(target))
            assert not remote and not errors,(remote,errors)
            ctx.close();browser.close()
    finally:host.shutdown();host.server_close();service.join()
    print(json.dumps(results,ensure_ascii=False,indent=2))
if __name__=='__main__':main()
