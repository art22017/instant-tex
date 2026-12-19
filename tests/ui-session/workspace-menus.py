"""One real command menu, accurate Workspace state, and a single layout picker."""
import argparse, json, threading
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from serve import Host

SOURCE=r"""\documentclass{article}
\begin{document}
\section{Measured period}
Use the measured period \(T\) in this study.
\subsection{Data reduction and uncertainty}
These pages remain a local fixture.
\end{document}"""

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--dist',required=True,type=Path);parser.add_argument('--chromium',required=True);parser.add_argument('--out',type=Path)
    opt=parser.parse_args()
    if opt.out:opt.out.mkdir(parents=True,exist_ok=True)
    host=Host(opt.dist);service=threading.Thread(target=host.serve_forever,daemon=True);service.start()
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=opt.chromium,headless=True,ignore_default_args=['--hide-scrollbars'])
            for width,height,theme in [(800,600,'neutralLight'),(900,650,'neutralDark'),(1440,900,'neutralLight')]:
                ctx=browser.new_context(viewport={'width':width,'height':height},locale='en-US',reduced_motion='reduce')
                seed={'session':{'workspace':{'version':1,'active':'r7','recent':['r7'],'tabs':[{'id':'r7','name':'period.tex','text':SOURCE,'dirty':False,'assets':{}}]}},'appearance':{'theme':theme}}
                ctx.add_init_script('Object.entries('+json.dumps(seed)+').forEach(([k,v])=>localStorage.setItem("instant-tex:disposable-host:1:"+k,JSON.stringify(v)));')
                page=ctx.new_page();failures=[];page.on('pageerror',lambda e:failures.append(str(e)))
                page.goto(host.origin()+'/?regression');page.locator('#it-window-actions').wait_for()
                page.locator('#rendered .katex').first.wait_for();page.evaluate('document.fonts.ready')
                source=page.locator('.cm-content');source.focus()
                main_trigger=page.locator('#it-file-toggle');menu_box=page.locator('#it-file-menu')
                menu=page.get_by_role('menu',name='Main menu',exact=True)
                def command(slug):return menu.locator('[data-shell-command="'+slug+'"]')
                def enter(key):menu.locator('[data-menu-open="'+key+'"]').click()
                def back():menu.locator('[data-menu-open][aria-expanded=true]:visible').click()
                def save(name):
                    if opt.out:
                        page.mouse.move(width-22,height-17)
                        page.screenshot(path=str(opt.out/f'{name}-{width}.png'),animations='disabled')
                assert menu_box.evaluate('e=>e.hidden&&e.inert')
                # A pointer opens no preselected action; Enter/F10 opens with
                # a real active command. Neither path changes the title row.
                main_trigger.click();expect(main_trigger).to_be_focused()
                assert menu_box.evaluate("e=>!e.hidden&&!e.inert&&!e.querySelector('button:focus')")
                assert menu.locator('[data-menu-page=home] .it-menu-label:visible').all_text_contents()==[
                    'New document…','Open file…','Open an example','Save','Save as…','Export Instant preview','Insert','Navigate','Tool windows',
                    'Appearance…','Inline suggestions…','Editor guide']
                assert menu.locator('[data-menu-page]:visible').count()==1
                assert menu.evaluate("""e=>{
                  const b=e.getBoundingClientRect(),button=document.getElementById('it-file-toggle').getBoundingClientRect(),
                    brand=document.getElementById('it-brand-mark').getBoundingClientRect(),head=document.querySelector('header.toolbar').getBoundingClientRect();
                  return Math.abs(b.left-Math.max(6,button.left))<=1&&button.right<=brand.left&&
                    Math.abs(b.top-head.bottom-2)<=1&&e.scrollHeight-e.clientHeight<=1&&b.height<440;
                }""")
                expect(menu.locator('#it-use-system-frame')).to_have_count(0)
                expect(page.locator('#it-brand-mark .it-app-mark')).to_have_count(1)
                save('main-menu')
                page.keyboard.press('Tab');expect(command('new')).to_be_focused()
                page.keyboard.press('Escape');expect(main_trigger).to_be_focused()
                source.focus();page.keyboard.press('F10');expect(command('new')).to_be_focused()
                page.keyboard.type('ins');expect(menu.locator('[data-menu-open=insert]')).to_be_focused()
                page.keyboard.press('ArrowRight');expect(command('insert-image')).to_be_focused()
                assert menu.locator('#it-menu-insert .it-menu-label:visible').all_text_contents()==['Figure…','Bibliography…']
                page.keyboard.press('ArrowLeft');expect(menu.locator('[data-menu-open=insert]')).to_be_focused()
                page.keyboard.press('Enter');expect(command('insert-image')).to_be_focused()
                page.keyboard.press('Escape');expect(menu.locator('[data-menu-open=insert]')).to_be_focused()
                page.keyboard.press('Escape');expect(source).to_be_focused()
                # Both entries send distinct native picker filters; the response
                # becomes real editable LaTeX, not just two labels on one action.
                page.evaluate("""() => {
                  const call=window.__TAURI__.core.invoke;window.testImportKinds=[];
                  window.__TAURI__.core.invoke=async(cmd,args)=>{
                    if(args?.command==='import-resources'){
                      await call(cmd,args);testImportKinds.push(args.value);
                      return args.value==='bibliography'?[{name:'references.bib',mime:'application/x-bibtex',data:'@book{x,title={X}}'}]:
                        [{name:'period.png',mime:'image/png',data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZsAAAAASUVORK5CYII='}];
                    }
                    return call(cmd,args);
                  };
                }""")
                for slug in ['image','bibliography']:
                    main_trigger.click();enter('insert')
                    if slug=='image':save('insert-menu')
                    command('insert-'+slug).click();expect(menu).to_be_hidden()
                    expect(source).to_contain_text('period.png' if slug=='image' else 'bibliography{references}')
                assert page.evaluate('testImportKinds')==['image','bibliography']
                main_trigger.click();enter('navigate')
                assert menu.locator('#it-follow-editor').is_visible()
                follow=menu.locator('#it-follow-editor')
                expect(follow).to_have_attribute('aria-checked','true')
                expect(follow.locator(':scope > .it-menu-state svg')).to_be_visible()
                follow.click();expect(menu).to_be_hidden()
                main_trigger.click();enter('navigate')
                expect(follow).to_have_attribute('aria-checked','false')
                expect(follow.locator(':scope > .it-menu-state svg')).to_be_hidden()
                back();enter('tools')
                assert menu.locator('#it-workspace-panels-slot .it-menu-label:visible').all_text_contents()==['Project','Structure']
                assert menu.locator('#it-view-panel kbd:visible').all_text_contents()==['Alt+1','Alt+7','Alt+6']
                expect(menu.locator('#tool-project')).to_have_attribute('role','menuitemradio')
                expect(menu.locator('#tool-structure')).to_have_attribute('role','menuitemradio')
                expect(menu.locator('#problems-toggle')).to_have_attribute('role','menuitemcheckbox')
                for target in ['#tool-project','#tool-structure','#problems-toggle']:
                    row=menu.locator(target);expect(row).to_have_attribute('aria-checked','false')
                    expect(row.locator(':scope > .it-menu-state')).to_be_hidden()
                bounds=menu.locator('#it-view-panel .it-menu-label:visible').evaluate_all("els=>els.map(e=>e.getBoundingClientRect().left)")
                assert max(bounds)-min(bounds)<=1,bounds
                save('tool-windows')
                menu.locator('#problems-toggle').click();expect(page.locator('#problems-panel')).to_be_visible()
                page.keyboard.press('Alt+v');expect(menu.locator('#tool-project')).to_be_focused()
                expect(menu.locator('#problems-toggle')).to_have_attribute('aria-checked','true')
                expect(menu.locator('#problems-toggle > .it-menu-state')).to_be_visible()
                # The two navigator views cannot both be selected. Problems is
                # independent; selecting Project a second time refocuses it.
                for name in ['project','project','structure']:
                    menu.locator('#tool-'+name).click();expect(page.locator('#project-tool-window')).to_be_visible()
                    page.keyboard.press('Alt+v')
                    expect(menu.locator('#tool-'+name)).to_have_attribute('aria-checked','true')
                    other='structure' if name=='project' else 'project'
                    expect(menu.locator('#tool-'+other)).to_have_attribute('aria-checked','false')
                    expect(menu.locator('#problems-toggle')).to_have_attribute('aria-checked','true')
                save('tools-selected')
                page.keyboard.press('Escape');expect(menu).to_be_hidden()
                page.keyboard.press('Escape');expect(page.locator('#project-tool-window')).to_be_hidden()
                page.locator('#problems-close').click()
                # The targeted menu has a single-Escape return path, with no
                # root page in the way when Alt+V opened it directly.
                source.focus();page.keyboard.press('Alt+v');expect(menu.locator('#tool-project')).to_be_focused()
                page.keyboard.press('Escape');expect(source).to_be_focused()
                source.focus();page.keyboard.press('F10');page.keyboard.type('inl')
                expect(command('autocomplete-toggle')).to_be_focused()
                page.keyboard.press('Enter');expect(page.locator('#autocomplete-dialog')).to_be_visible()
                page.keyboard.press('Escape');expect(page.locator('#autocomplete-dialog')).to_be_hidden()
                source.focus();page.keyboard.press('F10');expect(command('new')).to_be_focused();page.keyboard.type('ask')
                expect(command('ai-toggle')).to_be_focused()
                expect(command('ai-toggle')).to_have_accessible_description('Open ChatGPT for questions about the selection or active document')
                page.keyboard.press('Enter');expect(page.locator('#ai-panel')).to_be_visible()
                page.keyboard.press('Escape');expect(page.locator('#ai-panel')).to_be_hidden()
                assert not any(c in ('codex-login','codex-ask','codex-work','autocomplete-start','tex-build') for c in page.evaluate('fixtureProbe.inspect().trace'))

                source.focus();page.keyboard.press('Alt+l')
                layout=page.get_by_role('menu',name='Editor layout',exact=True)
                expect(layout).to_be_visible()
                expect(layout.get_by_role('menuitemradio',name='Source only')).to_be_focused()
                expect(layout.locator('.it-layout-menu-caption kbd')).to_have_text('Alt+L')
                shapes=layout.locator('.it-menu-leading svg').evaluate_all("shapes=>shapes.map(shape=>shape.innerHTML)")
                assert len(set(shapes))==3,shapes
                if opt.out:page.screenshot(path=str(opt.out/f'layout-menu-{width}.png'),animations='disabled')
                page.keyboard.press('Escape');expect(source).to_be_focused()
                tools=page.locator('#it-primary-tools')
                export=page.locator('#export-toggle')
                export_box=page.locator('#export-options')
                assert export_box.evaluate('e=>e.hidden&&e.inert')
                export_rest=tools.evaluate('e=>getComputedStyle(e).backgroundColor')
                export.press('Enter');expect(page.locator('#compile-offline')).to_be_focused()
                expect(export).to_have_attribute('aria-expanded','true')
                assert export_box.evaluate('e=>!e.hidden&&!e.inert')
                assert tools.evaluate('e=>getComputedStyle(e).backgroundColor')!=export_rest
                compiled=export_box.get_by_role('group',name='Compiled PDF',exact=True)
                assert export_box.locator('.instant-export-group').count()==0
                expect(compiled.get_by_role('menuitem',name='Compile offline',exact=True)).to_be_focused()
                expect(compiled.get_by_role('menuitem',name='Compile with downloads',exact=True)).to_be_hidden()
                page.keyboard.press('End');expect(page.locator('#compiler-settings')).to_be_focused()
                page.keyboard.press('Home');expect(compiled.get_by_role('menuitem',name='Compile offline',exact=True)).to_be_focused()
                if opt.out:page.screenshot(path=str(opt.out/f'compiled-menu-{width}.png'),animations='disabled')
                page.keyboard.press('Escape');expect(export).to_be_focused()
                assert export_box.evaluate('e=>e.hidden&&e.inert')
                expect(export).to_have_attribute('aria-expanded','false')
                main_trigger.click();enter('preview-export');instant=menu.get_by_role('group',name='Instant preview',exact=True)
                expect(instant).to_have_accessible_description('Screen layout, no LaTeX build.')
                expect(instant.get_by_role('menuitem',name='Print preview to PDF',exact=True)).to_have_accessible_description('Screen layout, no LaTeX build.')
                expect(instant.locator('#export-preview-description')).to_be_visible()
                page.keyboard.press('End');expect(instant.get_by_role('menuitem',name='Copy preview as image',exact=True)).to_be_focused()
                page.keyboard.press('ArrowUp');expect(instant.get_by_role('menuitem',name='Save preview as PNG…',exact=True)).to_be_focused()
                if opt.out:page.screenshot(path=str(opt.out/f'instant-export-menu-{width}.png'),animations='disabled')
                page.keyboard.press('Escape');expect(menu.locator('[data-menu-open=preview-export]')).to_be_focused()
                page.keyboard.press('Escape');expect(main_trigger).to_be_focused()
                assert not failures,failures
                ctx.close()
            browser.close()
    finally:host.shutdown();host.server_close();service.join()
    print('Compact Main, authentic typed Insert commands, ordered Navigator/independent Problems state, keyboard and pointer entry, scrolling and one Alt+L picker passed at 800/900/1440.')
if __name__=='__main__':main()
