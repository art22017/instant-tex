"""Appearance keeps actual fonts, coherent swatches and an inert typeset excerpt."""
import argparse
import json
from pathlib import Path
from threading import Thread
from playwright.sync_api import expect, sync_playwright
from serve import Host

SOURCE='Measured $T=2.4$ s.'
WAIT_FRAMES=r'''() => {
 window.schemeFrames=new Promise(resolve=>{
   const frames=[];
   function tick(){
     const list=document.querySelector('.appearance-theme-row [role=listbox]');
     if(!list.hidden){
       const r=list.getBoundingClientRect();const s=getComputedStyle(list);
       frames.push([r.x,r.y,r.width,r.height,+s.opacity]);
     }
     if(frames.length===18)resolve(frames);else requestAnimationFrame(tick);
   }
   requestAnimationFrame(tick);
 });
}'''
FITS=r'''e=>{
 const v=e.querySelector('.utility-choice-value'),r=document.createRange();r.selectNodeContents(v);
 return {text:v.textContent,width:v.getBoundingClientRect().width,ink:r.getBoundingClientRect().width};
}'''

def check(browser,host,width,height,reduced):
    context=browser.new_context(viewport={'width':width,'height':height},color_scheme='light',reduced_motion='reduce' if reduced else 'no-preference')
    seed={'workspace':{'version':1,'active':'A','recent':['A'],'tabs':[
        {'id':'A','name':'style-note.tex','text':SOURCE,'dirty':False,'assets':{}}
    ]}}
    context.add_init_script('localStorage.setItem("instant-tex:disposable-host:1:session",JSON.stringify('+json.dumps(seed)+'));')
    page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.goto(host.origin()+'/?regression');page.evaluate('document.fonts.ready')
    editor=page.locator('.cm-content');editor.focus();page.keyboard.press('F10');page.locator('[data-shell-command="appearance-toggle"]').click()
    panel=page.locator('#appearance-options');expect(panel).to_be_visible()
    sample=panel.locator('.appearance-type-proof');expect(sample).to_have_attribute('inert','')
    expect(sample.locator('#appearance-proof-origin')).to_have_text('From this document')
    expect(sample.locator('#appearance-proof-source')).to_have_text(SOURCE)
    expect(sample.locator('#appearance-proof-render annotation')).to_have_text('T=2.4')
    # Wait only for the parent surface, never the state change of a control.
    panel.evaluate('e=>Promise.all(e.getAnimations().map(a=>a.finished.catch(()=>{})))')
    source=panel.get_by_role('combobox',name='Source',exact=True);instant=panel.get_by_role('combobox',name='Instant',exact=True)
    scheme=panel.get_by_role('combobox',name='Color scheme',exact=True);scheme.focus()
    page.evaluate(WAIT_FRAMES);page.keyboard.press('Enter')
    listbox=panel.get_by_role('listbox',name='Color scheme',exact=True)
    expect(listbox).to_be_visible();expect(scheme).to_be_focused()
    expect(scheme.locator('.utility-choice-value')).to_have_text('System')
    expect(listbox.locator('[aria-selected=true]')).to_have_count(1)
    expect(listbox.get_by_role('option',name='System',exact=True)).to_have_attribute('aria-description','Follows system light or dark')
    frame=page.evaluate('window.schemeFrames')
    assert all(f[:4]==frame[0][:4] for f in frame),frame
    assert frame[-1][4]==1 and (all(f[4]==1 for f in frame) if reduced else min(f[4] for f in frame)<1),frame
    page.keyboard.press('Escape');expect(listbox).to_be_hidden();expect(scheme).to_be_focused()
    expect(scheme.locator('.utility-choice-value')).to_have_text('System')
    panel.get_by_role('tab',name='Type',exact=True).click()
    defaults=source.evaluate(FITS);assert defaults['ink']<=defaults['width']+.1,defaults
    for control,down in ((source,1),(instant,2)):
        control.focus();page.keyboard.press('Enter')
        for _ in range(down):page.keyboard.press('ArrowDown')
        page.keyboard.press('Enter');expect(control).to_be_focused()
    fonts=[e.evaluate(FITS) for e in (source,instant)]
    assert [f['text'] for f in fonts]==['System monospace','System sans serif'],fonts
    assert all(f['ink']<=f['width']+.1 for f in fonts),fonts
    assert page.evaluate('''()=>getComputedStyle(document.getElementById('appearance-proof-source')).fontFamily===
      getComputedStyle(document.querySelector('.cm-scroller')).fontFamily&&
      getComputedStyle(document.getElementById('appearance-proof-render')).fontFamily===getComputedStyle(document.getElementById('paper')).fontFamily''')
    assert panel.evaluate('''p=>p.querySelector(".appearance-settings").scrollWidth<=p.clientWidth+1&&
      [...p.querySelectorAll('[data-size-step]')].every(b=>b.getBoundingClientRect().width>=24)''')
    if width>=800:assert panel.evaluate('p=>p.getBoundingClientRect().top>=document.getElementById("preview-scroll").getBoundingClientRect().bottom-.1')
    panel.get_by_role('tab',name='Display',exact=True).click();scheme.focus();page.keyboard.press('Enter');expect(listbox).to_be_visible()
    page.keyboard.press('Escape');page.keyboard.press('Escape');expect(panel).to_be_hidden();expect(editor).to_be_focused()
    assert page.evaluate('instantDebug.editor.state.doc.toString()')==SOURCE and not errors,errors
    context.close();return {'width':width,'reduced':reduced,'minOpacity':min(f[4] for f in frame),'sameFrameGeometry':True,'fonts':fonts}

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--dist',required=True,type=Path);p.add_argument('--chromium',required=True);args=p.parse_args()
    host=Host(args.dist);worker=Thread(target=host.serve_forever,daemon=True);worker.start()
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=args.chromium,headless=True,ignore_default_args=['--hide-scrollbars'])
            reports=[check(browser,host,w,h,r) for w,h,r in ((390,450,True),(800,560,True),(900,700,True),(900,700,False))]
            browser.close()
    finally:host.shutdown();host.server_close();worker.join()
    print(json.dumps(reports,indent=2))

if __name__=='__main__':main()
