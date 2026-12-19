"""Actual production editor, synthetic Tauri event/file-dialog responses only.
Run npm run build then python tests/close_dirty_tabs_ui.py --chromium /path/to/chrome.
Never opens an OS dialog or reads/writes project files; recorded writes are fixtures.
"""
import argparse,functools,threading
from pathlib import Path
from playwright.sync_api import expect,sync_playwright
from window_chrome_ui import HOST, Quiet, ThreadingHTTPServer
ROOT=Path(__file__).resolve().parents[1]
FILE_HOST=HOST+"""(() => {
 const f=window.__shell_test, orig=__TAURI__.core.invoke, deep=x=>structuredClone(x);
 Object.assign(f,{fileTab:null,writes:[],attempts:[],outcomes:[],finish:[],savedState:null,dirtyFlag:false,release:null,pending:null,closeCount:0});
 f.fire=async(id='one')=>{f.pending=id;return f.listeners['save-request']({payload:{requestId:id}});};
 __TAURI__.core.invoke=async(cmd,p)=>{
   if(cmd!=='dispatch')return orig(cmd,p);
   const v=p.value;
   if(p.command==='dirty'){f.dirtyFlag=v;return orig(cmd,p);}
   if(p.command==='file-tab'){f.fileTab=v.to;return null;}
   if(p.command==='workspace-save'){if(f.denySession)throw Error('Test: workspace unavailable');f.savedState=deep(v);return null;}
   if(p.command==='import-resources')return [{name:'synthetic.bib',mime:'application/x-bibtex',data:'@book{example,title={Example}}'}];
   if(p.command==='save-text'){
     const payload={...deep(v),nativeTab:f.fileTab};f.attempts.push(payload);
     let action=f.outcomes.shift()||'ok';
     if(action==='delay')action=await new Promise(resolve=>{f.release=resolve;});
     if(action==='cancel')return null;
     if(v.closeRequestId && (v.closeRequestId!==f.pending || f.expired))throw Error('The exit request ended. No file was written.');
     if(action==='conflict')throw Error('The file changed on disk. Wait for the changes to merge, then save again.');
     if(action==='fail')throw Error('Носитель недоступен');
     f.writes.push(payload);const n=f.writes.length;return {name:'synthetic-'+n+'.itex',watch:{id:'watch-'+n,revision:'r'+n}};
   }
   if(p.command==='finish-close-save'){
     if(v.requestId!==f.pending)throw Error('Stale receipt');
     const allowed=v.saved&&!f.dirtyFlag&&!f.rejectFinal;f.pending=null;if(allowed)f.closeCount++;
     f.finish.push({id:v.requestId,saved:v.saved,dirty:f.dirtyFlag,allowed});return allowed;
   }
   return orig(cmd,p);
 };
})();"""

def main():
    ap=argparse.ArgumentParser();ap.add_argument('--chromium');opt=ap.parse_args();server=ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=ROOT/'dist'));thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start();passed=[];errors=[]
    try:
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=opt.chromium,headless=True)
            def fresh():
                pg=browser.new_page();pg.set_default_timeout(5500);pg.add_init_script(FILE_HOST);pg.on('pageerror',lambda e:errors.append(str(e)));pg.goto('http://127.0.0.1:'+str(server.server_port));pg.locator('#it-file-toggle').wait_for();return pg
            def edit(pg,text):pg.locator('.cm-content').focus();pg.keyboard.insert_text(text)
            def empty(pg):pg.keyboard.press('Control+t');pg.locator('[data-template=fragment]').click();pg.wait_for_function("document.title.includes('Untitled.tex')")
            def setup(pg,b=True):edit(pg,'A-UNSAVED');empty(pg);b and edit(pg,'B-UNSAVED')
            def ask(pg,id='one'):
                pg.evaluate('(id)=>void __shell_test.fire(id)',id);pg.wait_for_function('(id)=>__shell_test.finish.some(x=>x.id===id)',arg=id)
            def recorded(pg,item):return pg.evaluate('(item)=>__shell_test[item]',item)
            def tokens(writes):return ['A' if 'A-UNSAVED' in row['text'] else 'B' if 'B-UNSAVED' in row['text'] else 'wrong' for row in writes]
            def close_marks(pg):return pg.locator('#document-tab-actions .tab-close').evaluate_all("buttons=>buttons.map(b=>b.hasAttribute('data-unsaved'))")
            def done(pg,label):pg.close();passed.append(label);print('PASS',label,flush=True)

            pg=fresh();setup(pg,False);assert not recorded(pg,'writes');ask(pg);assert tokens(recorded(pg,'writes'))==['A'] and recorded(pg,'closeCount')==1;assert close_marks(pg)==[False,False];done(pg,'clean active tab is skipped; dirty background tab is saved instead')
            pg=fresh();setup(pg);ask(pg);w=recorded(pg,'writes');assert tokens(w)==['B','A'] and len(set(row['nativeTab'] for row in w))==2 and recorded(pg,'closeCount')==1;assert all(not t['dirty'] for t in recorded(pg,'savedState')['tabs']);done(pg,'all dirty tabs saved once, assigned to distinct native tab bindings, then close')
            pg=fresh();setup(pg);pg.evaluate("__shell_test.outcomes=['cancel']");ask(pg);assert not recorded(pg,'writes') and recorded(pg,'closeCount')==0 and not recorded(pg,'finish')[0]['saved'];assert close_marks(pg)==[True,True];ask(pg,'retry');assert tokens(recorded(pg,'writes'))==['B','A'];done(pg,'first Save As cancelled: no file writes, both drafts remain and retry succeeds')
            pg=fresh();setup(pg);pg.evaluate("__shell_test.outcomes=['ok','cancel']");ask(pg);assert tokens(recorded(pg,'writes'))==['B'] and recorded(pg,'closeCount')==0;assert close_marks(pg)==[True,False];ask(pg,'retry');assert tokens(recorded(pg,'writes'))==['B','A'];done(pg,'later Save As cancelled: prior save kept, unfinished tab stays dirty, no duplicate write on retry')
            for action,msg in [('conflict','The file changed on disk'),('fail','Носитель недоступен')]:
                pg=fresh();setup(pg,False);pg.evaluate('(a)=>__shell_test.outcomes=[a]',action);ask(pg);assert not recorded(pg,'writes') and recorded(pg,'closeCount')==0;expect(pg.locator('#toast')).to_contain_text(msg);expect(pg.locator('.cm-content')).to_contain_text('A-UNSAVED');done(pg,'write '+action+' preserves dirty draft and does not close')
            pg=fresh();setup(pg,False);pg.evaluate("__shell_test.outcomes=['delay'];void __shell_test.fire('one')");pg.wait_for_function('!!__shell_test.release');pg.evaluate("__shell_test.expired=true;__shell_test.release('ok')");pg.wait_for_function('__shell_test.finish.length');assert not recorded(pg,'writes') and recorded(pg,'closeCount')==0;expect(pg.locator('#toast')).to_contain_text('The exit request ended');done(pg,'expired save-close reservation after a slow picker cannot write or close')
            pg=fresh();setup(pg);pg.evaluate("__shell_test.outcomes=['delay'];void __shell_test.fire('one')");pg.wait_for_function('!!__shell_test.release');pg.locator('.tab-label').first.click();assert 'B-UNSAVED' in pg.locator('.cm-content').inner_text();pg.keyboard.press('Control+t');expect(pg.locator('#template-dialog')).to_be_hidden();edit(pg,'NEW-EDIT');pg.evaluate("__shell_test.release('ok')");pg.wait_for_function('__shell_test.finish.length');assert tokens(recorded(pg,'writes'))==['B'] and 'NEW-EDIT' not in recorded(pg,'writes')[0]['text'] and recorded(pg,'closeCount')==0;expect(pg.locator('.cm-content')).to_contain_text('NEW-EDIT');expect(pg.locator('#toast')).to_contain_text('Newer edits are still in the editor');done(pg,'navigation locked during write; new text in the same tab aborts close without being overwritten')
            pg=fresh();setup(pg);pg.evaluate("__shell_test.outcomes=['delay'];void __shell_test.fire('one')");pg.wait_for_function('!!__shell_test.release');pg.evaluate("void __shell_test.listeners['save-request']({payload:{requestId:'one'}});__shell_test.release('ok')");pg.wait_for_function('__shell_test.finish.length');assert tokens(recorded(pg,'writes'))==['B','A'] and len(recorded(pg,'finish'))==1 and recorded(pg,'closeCount')==1;done(pg,'duplicate native save request is collapsed')
            pg=fresh();setup(pg,False);pg.locator('.tab-label').first.click();pg.evaluate("__shell_test.outcomes=['delay']");pg.keyboard.press('Control+s');pg.wait_for_function('!!__shell_test.release');ask(pg);assert len(recorded(pg,'attempts'))==1 and recorded(pg,'closeCount')==0;pg.evaluate("__shell_test.release('ok')");pg.wait_for_function('__shell_test.writes.length');done(pg,'close request while manual save is already pending does not open a competing file picker')
            pg=fresh();setup(pg,False);pg.evaluate('__shell_test.denySession=true');ask(pg);assert tokens(recorded(pg,'writes'))==['A'] and recorded(pg,'closeCount')==0;expect(pg.locator('#toast')).to_contain_text('Workspace recovery');done(pg,'session flush failure leaves editor open after successful file save')
            pg=fresh();setup(pg,False);pg.evaluate('__shell_test.rejectFinal=true');ask(pg);assert tokens(recorded(pg,'writes'))==['A'] and recorded(pg,'closeCount')==0;expect(pg.locator('#toast')).to_contain_text('still open');done(pg,'native final dirty/rejected receipt leaves the window open')
            pg=fresh();pg.locator('#it-file-toggle').click();pg.locator('[data-menu-open=insert]').click();pg.locator('[data-shell-command=insert-bibliography]').click();pg.wait_for_function("document.title.includes('•')");ask(pg);assert recorded(pg,'writes')[0]['assets']['synthetic.bib']['data']=='@book{example,title={Example}}';done(pg,'existing attachment contents accompany the exact tab snapshot')
            browser.close()
    finally:server.shutdown();server.server_close();thread.join()
    assert not errors,errors;print(f'{len(passed)} integration cases passed; Tauri native event and disk writes are synthetic.')
if __name__=='__main__':main()
