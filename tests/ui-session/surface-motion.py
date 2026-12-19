"""Measure actual surface motion, focus and final geometry in a built app."""
import argparse, json, threading
from pathlib import Path
from playwright.sync_api import sync_playwright
from serve import Host

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--dist',type=Path,required=True)
    parser.add_argument('--chromium',required=True)
    parser.add_argument('--view-only',action='store_true')
    args=parser.parse_args()
    host=Host(args.dist); thread=threading.Thread(target=host.serve_forever,daemon=True);thread.start()
    results=[]
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=args.chromium,headless=True)
            for label,pref,app in [('normal','no-preference',False),('system-reduced','reduce',False),('app-reduced','no-preference',True)]:
                context=browser.new_context(viewport={'width':1024,'height':720},reduced_motion=pref)
                if app:
                    context.add_init_script('localStorage.setItem("instant-tex:disposable-host:1:appearance",JSON.stringify({motion:"reduced"}));')
                data={'workspace':{'version':1,'active':'analysis','recent':['analysis','notes'],'tabs':[
                    {'id':'analysis','name':'decay-analysis.tex','text':'Live ring-down report.','assets':{},'dirty':False},
                    {'id':'notes','name':'notes.tex','text':'Private QA fixture notes.','assets':{},'dirty':False}
                ]}}
                context.add_init_script('localStorage.setItem("instant-tex:disposable-host:1:session",'+json.dumps(json.dumps(data))+');')
                page=context.new_page()
                page.goto(host.origin()+'/?regression')
                page.locator('#it-file-toggle').wait_for()
                specs=[('#it-output-actions-toggle','#it-output-actions')]
                if not args.view_only:specs+= [('#it-file-toggle','#it-file-menu'),('#export-toggle','#export-options')]
                for trigger,selector in specs:
                    visible=page.evaluate("""([button,selector])=>{
                      const btn=document.querySelector(button),surface=document.querySelector(selector);
                      btn.focus();
                      const original=btn.getBoundingClientRect();
                      const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches||document.documentElement.dataset.motion==='reduced';
                      return {original:[original.x,original.y,original.width,original.height],reduced,legacy:!CSS.supports('transition-behavior: allow-discrete')};
                    }""",[trigger,selector])
                    page.keyboard.press('Enter')
                    opened=page.evaluate("""(selector)=>{
                      const el=document.querySelector(selector);
                      const css=getComputedStyle(el);
                      return {display:css.display,duration:css.transitionDuration,opacity:Number(css.opacity),
                              inert:el.inert,focused:el.contains(document.activeElement),
                              geometry:[el.offsetWidth,el.offsetHeight],animations:el.getAnimations().map(a=>a.effect.getTiming().duration)};
                    }""",selector)
                    assert opened['display']!='none' and opened['focused'] and not opened['inert'],(label,trigger,opened)
                    assert opened['opacity']==1,(label,trigger,opened)
                    if visible['reduced']:
                        assert not opened['animations'] and opened['opacity']==1,(label,trigger,opened)
                    else:
                        assert (opened['animations'] and max(opened['animations'])>=140) or not visible['legacy'] and opened['duration']=='0.15s',(label,trigger,opened)
                    page.locator(selector).evaluate("async e=>{await Promise.allSettled(e.getAnimations().map(a=>a.finished));}")
                    # Keyboard dismisses immediately even when CSS retains a closing frame.
                    page.keyboard.press('Escape')
                    closed=page.evaluate("""([btn,selector])=>{
                      const el=document.querySelector(selector),button=document.querySelector(btn),r=el.getBoundingClientRect(),b=button.getBoundingClientRect();
                      const under=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
                      return {hidden:el.hidden,inert:el.inert,focus:document.activeElement===button,
                        pointer:under===el||el.contains(under),display:getComputedStyle(el).display,
                        title:[b.x,b.y,b.width,b.height],animations:el.getAnimations().map(a=>a.effect.getTiming().duration)};
                    }""",[trigger,selector])
                    assert closed['hidden'] and closed['inert'] and closed['focus'] and not closed['pointer'],(label,trigger,closed)
                    assert closed['title']==visible['original'],(label,trigger,closed,visible)
                    if visible['reduced']:assert not closed['animations'] and closed['display']=='none',(label,trigger,closed)
                    elif not visible['legacy']:assert not closed['animations'] or max(closed['animations'])<=110,(label,trigger,closed)
                    page.locator(selector).evaluate("async e=>{await Promise.allSettled(e.getAnimations().map(a=>a.finished));}")
                    assert page.locator(selector).evaluate("e=>getComputedStyle(e).display")=='none'
                    results.append({'profile':label,'surface':selector,'opened':opened,'closed':closed})
                if not args.view_only:
                    page.locator('#it-file-toggle').click()
                    handoff=page.evaluate('''async () => {
                      const menu=document.querySelector('#it-file-menu');
                      const appearance=document.querySelector('#appearance-options');
                      await Promise.allSettled(menu.getAnimations().map(a=>a.finished));
                      menu.querySelector('[data-shell-command="appearance-toggle"]').click();
                      return {menuDisplay:getComputedStyle(menu).display,
                        menuAnimations:menu.getAnimations().length, menuInert:menu.inert,
                        appearanceOpen:!appearance.hidden, appearanceOpacity:Number(getComputedStyle(appearance).opacity)};
                    }''')
                    assert handoff=={'menuDisplay':'none','menuAnimations':0,'menuInert':True,'appearanceOpen':True,'appearanceOpacity':1},(label,handoff)
                    page.locator('#appearance-close').click()
                    results.append({'profile':label,'handoff':handoff})
                source=page.locator('.cm-content');source.focus()
                toolbar=page.locator('header.toolbar.it-shell').bounding_box()
                # Run through the actual browser animation API but retain references:
                # a busy renderer can finish a 125ms transition before our next poll.
                page.evaluate('''() => {
                  const animate=Element.prototype.animate;
                  window.fixtureInk=[];
                  Element.prototype.animate=function(...args){
                    const effect=animate.apply(this,args);
                    if(this.matches('.cm-content,#rendered'))window.fixtureInk.push({node:this.matches('.cm-content')?'source':'reader',effect});
                    return effect;
                  };
                }''')
                page.keyboard.press('Control+Tab')
                page.wait_for_function("document.querySelector('#document-tab-list [aria-selected=true]')?.title==='notes.tex'")
                page.wait_for_function("document.getElementById('rendered').textContent.includes('QA fixture notes')")
                ink=page.evaluate("""()=>{
                  const source=document.querySelector('.cm-content'),reader=document.getElementById('rendered');
                  return {source:fixtureInk.filter(a=>a.node==='source').map(a=>a.effect.id),reader:fixtureInk.filter(a=>a.node==='reader').map(a=>a.effect.id),
                    height:document.documentElement.scrollHeight,viewport:innerHeight,focus:document.activeElement===source};
                }""")
                assert ink['height']==ink['viewport'] and ink['focus'] and page.locator('header.toolbar.it-shell').bounding_box()==toolbar,ink
                if label=='normal':assert 'it-file-ink' in ink['source'] or 'it-file-ink' in ink['reader'],ink
                else:assert 'it-file-ink' not in ink['source'] and 'it-file-ink' not in ink['reader'],ink
                results.append({'profile':label,'ink':ink})
                context.close()
            browser.close()
    finally:
        host.shutdown();host.server_close();thread.join()
    print(json.dumps(results,indent=2))

if __name__=='__main__':
    main()
