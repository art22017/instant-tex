"""User-setting regression using the compiler's command contract; no builds."""
import argparse, json, threading
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from serve import Host

KINDS=('tectonic','xelatex','lualatex','pdflatex')
LUA_REASON='LuaLaTeX needs filesystem isolation to read standard classes safely. Use Tectonic, XeLaTeX or pdfLaTeX.'

def run(browser, url, width, height, theme, forced, out):
    windows=width==390
    detected={'tectonic':r'C:\Instant TeX\tectonic.exe' if windows else '/opt/instant-tex/tectonic',
        'xelatex':r'C:\Program Files\TeX Live\xelatex.exe' if windows else '/opt/texlive/bin/xelatex',
        'lualatex':r'C:\Program Files\TeX Live\lualatex.exe' if windows else '/opt/texlive/bin/lualatex'}
    browsed={'pdflatex':r'C:\Tools\My TeX\pdflatex.exe' if windows else '/a local tex tree/bin/pdflatex',
        'xelatex':r'C:\Other TeX\xelatex.exe' if windows else '/another local tex tree/bin/xelatex'}
    unavailable_path=r'C:\Path\To\Missing\pdflatex.exe' if windows else '/tmp/<not-exec>/pdflatex'
    session={'stored':{'kind':'tectonic','path':None},'browse':[], 'select':[], 'build':[], 'read':0,
             'cancelNext':True,'unavailable':False,'corrupt':False}
    ctx=browser.new_context(viewport={'width':width,'height':height},color_scheme=theme,
        forced_colors=forced,reduced_motion='reduce')
    if windows: ctx.add_init_script("Object.defineProperty(navigator,'platform',{get:()=> 'Win32'})")
    ctx.route('**/*',lambda route:route.continue_() if route.request.url.startswith((url+'/', 'data:', 'blob:')) else route.abort())
    ctx.add_init_script('localStorage.setItem("instant-tex:disposable-host:1:appearance",'+
        json.dumps(json.dumps({'theme':'neutralDark' if theme=='dark' else 'neutralLight'}))+');')
    def ipc(command,value):
        if command in ('tex-engine-browse','tex-engine-select'):
            assert value['kind']!='lualatex','sent a mutation for an unsupported engine'
        if command=='tex-engine-browse':
            session['browse'].append(value)
            if session['cancelNext']:
                session['cancelNext']=False
                return None
            return browsed.get(value['kind'])
        if command in ('tex-build','tex-accept'):
            session['build'].append(value)
            raise AssertionError('opening settings started a PDF build')
        if command=='tex-engine-select':
            session['select'].append(value)
            if (value['path'] is not None and value['path']!=browsed.get(value['kind'])) or (
                value['path'] is None and value['kind'] not in detected):
                return {'error':'The selected executable could not be verified.'}
            session['stored']=value;session['corrupt']=False
        if command=='tex-engines':
            session['read']+=1
        selected={'kind':'tectonic','path':None} if session['corrupt'] else session['stored']
        rows=[]
        for kind in KINDS:
            manual=selected['kind']==kind and selected['path']
            found=None if kind==session.get('absent') else detected.get(kind)
            executable=manual or found
            supported=kind!='lualatex'
            is_available=supported and bool(executable) and not (manual and session['unavailable'])
            rows.append(dict(kind=kind,available=is_available,supported=supported,discovered=bool(executable),
                detectedAvailable=supported and bool(found),detectedPath=found,path=executable,
                source='manual' if manual else 'bundled' if kind=='tectonic' else 'path' if executable else None,
                reason=LUA_REASON if not supported else None if is_available else 'This executable was not found.'))
        payload={'selected':selected,'engines':rows,'allowDownloads':selected['kind']=='tectonic'}
        if session['corrupt']: payload['selectionError']='Saved compiler setting is invalid. Apply a new choice in Compiler settings.'
        if command=='tex-info': return next(row for row in rows if row['kind']==selected['kind'])
        return payload
    ctx.expose_function('runCompilerSettingsFixture',ipc)
    ctx.add_init_script('''document.addEventListener('DOMContentLoaded',()=>{
      document.addEventListener('instant-compiler-changed',e=>{
        (window.appliedCompilerEvents??=[]).push(e.detail.selected);
      });
    });''')
    page=ctx.new_page();errors=[]
    page.on('pageerror',lambda error:errors.append(str(error)))
    page.goto(url+'/?regression');page.evaluate('document.fonts.ready')
    export=page.locator('#export-toggle');d=page.get_by_role('dialog',name='Compiler settings')
    path=d.get_by_role('textbox',name='Executable path')
    apply=d.get_by_role('button',name='Apply',exact=True)
    browse=d.get_by_role('button',name='Browse…',exact=True)
    status=d.get_by_role('status')
    def settings():
        export.click();page.get_by_role('menuitem',name='Compiler settings…',exact=True).click()
        expect(d).to_be_visible();expect(d.get_by_role('heading',name='Compiler settings')).to_be_focused()
        expect(d.get_by_role('radio',name='Tectonic')).to_be_visible()
        assert d.get_by_role('radio').count()==4
    try:
        settings();assert not session['select'] and not session['build'] and not session['browse']
        expect(d.get_by_text('In use: Tectonic')).to_be_visible()
        expect(d.get_by_role('radio',name='Tectonic')).to_be_checked()
        expect(d.get_by_role('radio',name='Tectonic')).to_have_accessible_description('Bundled')
        expect(d.get_by_role('radio',name='XeLaTeX')).to_have_accessible_description('Detected')
        lua=d.get_by_role('radio',name='LuaLaTeX',exact=True)
        expect(lua).to_be_disabled()
        expect(lua).to_have_accessible_description('Unavailable Detected. '+LUA_REASON)
        expect(d.get_by_text('Detected. '+LUA_REASON,exact=True)).to_be_visible()
        expect(apply).to_be_disabled()
        if out: page.screenshot(path=str(out/f'{width}-compiler-detected.png'),animations='disabled')
        # Native radio semantics: ArrowDown changes the proposed selection and
        # keeps the actual Tectonic choice visible until Apply.
        d.get_by_role('radio',name='Tectonic').focus();page.keyboard.press('ArrowDown')
        expect(d.get_by_role('radio',name='XeLaTeX')).to_be_checked()
        expect(d.get_by_text('In use: Tectonic')).to_be_visible()
        expect(d.get_by_text('For trusted documents only.',exact=False)).to_be_visible()
        expect(d.locator('#compiler-settings-path-note code')).to_have_text(detected['xelatex'])
        expect(apply).to_be_enabled()
        page.keyboard.press('ArrowDown');expect(d.get_by_role('radio',name='pdfLaTeX',exact=True)).to_be_checked()
        page.keyboard.press('ArrowUp');expect(d.get_by_role('radio',name='XeLaTeX',exact=True)).to_be_checked()
        page.keyboard.press('Escape');expect(d).to_be_hidden()
        assert session['stored']=={'kind':'tectonic','path':None} and not session['select']
        settings()
        d.get_by_role('radio',name='pdfLaTeX').check()
        expect(d.get_by_role('radio',name='pdfLaTeX')).to_have_accessible_description('Not detected')
        expect(apply).to_be_disabled()
        path.fill('relative\\pdflatex.exe');expect(path).to_have_attribute('aria-invalid','true')
        expect(apply).to_be_disabled()
        browse.click();expect(path).to_be_focused();expect(path).to_have_value('relative\\pdflatex.exe')
        assert len(session['browse'])==1 and not session['select']
        for outside in ([r"\\server\share\pdflatex.exe",r"C:\Tools\..\pdflatex.exe"] if windows else ['/opt/tex/../bin/pdflatex',r'C:\temp\pdflatex.exe']):
            path.fill(outside);expect(path).to_have_attribute('aria-invalid','true');expect(apply).to_be_disabled()
        path.fill(unavailable_path);expect(apply).to_be_enabled();apply.click()
        expect(status).to_have_text('Compiler was not changed. The selected executable could not be verified.')
        expect(path).to_have_value(unavailable_path);expect(d.get_by_text('In use: Tectonic')).to_be_visible()
        browse.click();expect(path).to_be_focused();expect(path).to_have_value(browsed['pdflatex'])
        if out: page.screenshot(path=str(out/f'{width}-compiler-manual.png'),animations='disabled')
        apply.click();expect(d).to_be_hidden()
        assert session['stored']=={'kind':'pdflatex','path':browsed['pdflatex']}
        assert page.evaluate('appliedCompilerEvents')==[session['stored']]
        settings();expect(d.get_by_role('radio',name='pdfLaTeX')).to_be_checked()
        expect(d.get_by_role('radio',name='pdfLaTeX')).to_have_accessible_description('Custom path')
        expect(path).to_have_value(browsed['pdflatex']);expect(apply).to_be_disabled()
        expect(d.get_by_role('button',name='Use detected executable',exact=True)).to_be_hidden()
        page.keyboard.press('Escape');page.reload();settings()
        expect(d.get_by_text('In use: pdfLaTeX')).to_be_visible()
        session['unavailable']=True
        page.keyboard.press('Escape');settings()
        expect(d.get_by_text('Selected: pdfLaTeX (unavailable)')).to_be_visible()
        expect(d.get_by_role('radio',name='pdfLaTeX')).to_have_accessible_description('Custom path unavailable')
        d.get_by_role('radio',name='Tectonic').check();expect(apply).to_be_enabled()
        apply.click();expect(d).to_be_hidden()
        assert session['stored']=={'kind':'tectonic','path':None}
        # Resetting an available manual override to detection is also a draft.
        session['unavailable']=False
        settings();d.get_by_role('radio',name='XeLaTeX').check();browse.click()
        expect(path).to_have_value(browsed['xelatex']);apply.click();expect(d).to_be_hidden()
        settings();expect(d.get_by_role('radio',name='XeLaTeX')).to_be_checked()
        expect(d.get_by_role('radio',name='XeLaTeX')).to_have_accessible_description('Custom path')
        d.get_by_role('button',name='Use detected executable',exact=True).click()
        expect(path).to_have_value('');expect(d.locator('#compiler-settings-path-note code')).to_have_text(detected['xelatex'])
        assert session['stored']['path']==browsed['xelatex']
        apply.click();expect(d).to_be_hidden();assert session['stored']=={'kind':'xelatex','path':None}
        assert len(session['select'])==5 and session['read']==7 and not session['build'] and not errors,(session,errors)
        session['absent']='xelatex'
        details=page.get_by_role('dialog',name='PDF build details')
        choose=details.get_by_role('button',name='Choose compiler…')
        export.click();page.get_by_role('menuitem',name='PDF build details',exact=True).click();expect(choose).to_be_visible()
        if out: page.screenshot(path=str(out/f'{width}-missing-build-engine.png'),animations='disabled')
        choose.focus();choose.press('Enter');expect(d.get_by_role('heading',name='Compiler settings')).to_be_focused()
        assert page.locator('dialog[open]').count()==1
        page.keyboard.press('Escape');expect(choose).to_be_focused();expect(d).to_be_hidden()
        assert len(session['select'])==5
        page.keyboard.press('Escape');expect(export).to_be_focused();expect(details).to_be_hidden()
        export.click();page.get_by_role('menuitem',name='PDF build details',exact=True).click();choose.click()
        d.get_by_role('radio',name='Tectonic').check();apply.click();expect(d).to_be_hidden()
        expect(details.get_by_role('heading')).to_be_focused();expect(choose).to_be_hidden()
        expect(details.locator('.compile-engine')).to_contain_text('Engine: Tectonic')
        details.get_by_role('button',name='Done').click();expect(export).to_be_focused()
        assert len(session['select'])==6 and session['read']==9 and not session['build'] and not errors,(session,errors)
        session['corrupt']=True
        settings()
        expect(d.get_by_text('Saved compiler setting is invalid.', exact=False)).to_be_visible()
        expect(d.locator('.compiler-settings-current')).to_be_hidden()
        expect(d.get_by_role('radio',name='Tectonic')).to_be_checked()
        expect(apply).to_be_enabled()
        apply.click();expect(d).to_be_hidden();assert session['stored']=={'kind':'tectonic','path':None} and not session['corrupt']
        assert len(session['select'])==7 and session['read']==10 and not session['build'] and not errors,(session,errors)
        # A previous build may have recorded the engine while it was enabled.
        session['stored']={'kind':'lualatex','path':None};count=len(session['browse'])
        settings();expect(lua).to_be_checked();expect(lua).to_be_disabled()
        expect(d.get_by_text('Selected: LuaLaTeX (unavailable)')).to_be_visible()
        for control in (path,browse,apply):expect(control).to_be_disabled()
        expect(d.locator('#compiler-settings-path-note code')).to_be_hidden()
        d.get_by_role('radio',name='Tectonic').check();expect(path).to_be_enabled();expect(browse).to_be_enabled();expect(apply).to_be_enabled()
        page.keyboard.press('Escape');expect(d).to_be_hidden()
        assert session['stored']['kind']=='lualatex' and len(session['browse'])==count and len(session['select'])==7 and not session['build'] and not errors
        session['stored']={'kind':'tectonic','path':None};session['absent']='tectonic';page.reload()
        selects,reads=len(session['select']),session['read']
        page.get_by_role('tab',name='PDF',exact=True).click()
        pane=page.locator('#workspace-pdf');entry=pane.get_by_role('button',name='PDF build details…')
        entry.click();choose.click();d.get_by_role('radio',name='XeLaTeX').check();apply.click()
        expect(details.get_by_role('heading')).to_be_focused();expect(choose).to_be_hidden()
        details.get_by_role('button',name='Done').click();expect(entry).to_be_hidden();expect(pane).to_be_focused()
        assert len(session['select'])==selects+1 and session['read']==reads+1 and not session['build'] and not errors,(session,errors)
        return {'viewport':f'{width}×{height}','theme':theme,'forcedColors':forced,'readOnlyOnOpen':True,'canceledDidNotSave':True,
            'relativeRejected':True,'browseDidNotSave':True,'failedDidNotSave':True,'manualPersisted':True,'missingHonest':True,'detectedButUnsupported':True,'previousUnsupportedCanRecover':True,'detailsCancelAndApplyFocus':True,'hiddenPdfOpenerFallback':True,'repairExplicitly':True,'switchBackToDiscovered':True,'noBuild':True}
    finally:ctx.close()

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--dist',type=Path,required=True)
    parser.add_argument('--chromium',required=True)
    parser.add_argument('--out',type=Path)
    args=parser.parse_args()
    if args.out:args.out.mkdir(parents=True,exist_ok=True)
    host=Host(args.dist)
    host.bridge+=''';(()=>{const dispatch=window.__TAURI__.core.invoke;
      window.__TAURI__.core.invoke=async(method,args)=>{
        if(['tex-info','tex-engines','tex-engine-browse','tex-engine-select','tex-build','tex-accept'].includes(args?.command)){
          const result=await window.runCompilerSettingsFixture(args.command,args.value);
          if(result?.error)throw Error(result.error);
          return result;
        }
        return dispatch(method,args);
      };})();'''
    worker=threading.Thread(target=host.serve_forever,daemon=True);worker.start()
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=args.chromium,headless=True)
            out=[run(browser,host.origin(),width,height,theme,mode,args.out)
                 for width,height,theme,mode in ((390,450,'light','none'),(900,600,'dark','none'),(1440,800,'light','active'))]
            browser.close()
    finally:host.shutdown();host.server_close();worker.join()
    print(json.dumps(out,indent=2))
if __name__=='__main__':main()
