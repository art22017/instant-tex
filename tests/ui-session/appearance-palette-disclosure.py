"""Non-obstructing Appearance inspector, both themes, keyboard and live palette comparison."""
import argparse, json
from pathlib import Path
from threading import Thread
from playwright.sync_api import expect, sync_playwright
from serve import Host

GEOMETRY="""()=>{
 const $=s=>document.querySelector(s),box=e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height].map(n=>Math.round(n*100)/100)};
 const css=(e,k)=>getComputedStyle(e)[k],source=$('#source-pane'),preview=$('#preview-scroll'),dock=$('#appearance-options'),area=$('.appearance-settings');
 const list=dock.querySelector('[role=listbox]:not([hidden])');
 return {placement:document.body.dataset.appearancePlacement||null,dock:box(dock),source:box(source),instant:box(preview),workspace:box($('#workspace')),
  sourceTone:css(source,'backgroundColor'),previewTone:css(preview,'backgroundColor'),dockTone:css(dock,'backgroundColor'),
  overflow:area.scrollWidth>area.clientWidth+1,sourceScroll:$('.cm-scroller').scrollTop,instantScroll:preview.scrollTop,
  label:box(dock.querySelector('label[for="theme-preset"]')),reset:!!dock.querySelector('#appearance-reset').getClientRects().length,
  list:list?[css(list,'position'),...box(list)]:null};
}"""
def intersects(a,b):
    return min(a[0]+a[2],b[0]+b[2])-max(a[0],b[0])>1 and min(a[1]+a[3],b[1]+b[3])-max(a[1],b[1])>1
def run(browser,host,args,width,height,dark=False):
    mode='dark' if dark else 'light'
    ctx=browser.new_context(viewport={'width':width,'height':height},color_scheme=mode,reduced_motion='reduce')
    source=args.fixture.read_text()
    ctx.add_init_script('localStorage.setItem("instant-tex:disposable-host:1:session",JSON.stringify('+json.dumps({'workspace':{'version':1,'active':'A','recent':['A'],'tabs':[{'id':'A','name':args.fixture.name,'text':source,'dirty':False,'assets':{}}]}})+'));')
    page=ctx.new_page();page.set_default_timeout(3900);errors=[];outside=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    def guard(route):
        if route.request.url.startswith((host.origin()+'/', 'blob:', 'data:')):route.continue_()
        else:outside.append(route.request.url);route.abort()
    ctx.route('**/*',guard);page.goto(host.origin()+'/?regression');page.locator('#rendered .katex').first.wait_for();page.evaluate('document.fonts.ready')
    panel=page.locator('#appearance-options');editor=page.locator('.cm-content');editor.focus()
    before=page.evaluate(GEOMETRY);page.keyboard.press('F10');mtone=page.locator('#it-file-menu').evaluate('e=>getComputedStyle(e).backgroundColor')
    page.locator('[data-shell-command="appearance-toggle"]').click();expect(page.locator('#appearance-heading')).to_be_focused();plain=page.evaluate(GEOMETRY)
    def shot(name):
        if args.out:page.screenshot(path=str(args.out/f'{width}-{mode}-{name}.png'),animations='disabled')
    shot('appearance')
    assert plain['placement']==('rail' if width>=1040 else 'sheet' if width<630 else 'shelf'),plain
    assert plain['sourceTone']==plain['previewTone'] and plain['dockTone']==mtone,plain
    d=plain['dock'];assert not plain['overflow'] and d[0]>=-.1 and d[1]>=0 and d[0]+d[2]<=width+.1 and d[1]+d[3]<=height+.1,plain
    assert not intersects(d,plain['source']) and not intersects(d,plain['instant']),plain
    if plain['placement']=='shelf':
        assert plain['source']==before['source'] and plain['instant'][2]==before['instant'][2] and plain['instant'][3]>=before['instant'][3]*.63,plain
    if plain['placement']=='rail':
        assert 290<=d[2]<=330 and plain['source'][3]==before['source'][3] and plain['instant'][3]==before['instant'][3],plain
    def tab(n):
        choice=panel.get_by_role('tab',name=n,exact=True)
        if choice.is_visible():choice.click()
    scheme=panel.get_by_role('combobox',name='Color scheme',exact=True);scheme.focus();page.keyboard.press('Enter')
    choices=panel.get_by_role('listbox',name='Color scheme',exact=True);expect(choices).to_be_visible()
    expanded=page.evaluate(GEOMETRY);l=expanded['list'];assert l[0]=='static' and l[1]>=d[0] and l[1]+l[3]<=d[0]+d[2]+.01,expanded
    assert expanded['source']==plain['source'] and expanded['instant']==plain['instant'] and expanded['dock']==plain['dock'],expanded
    assert plain['label'][:2]==expanded['label'][:2],(plain,expanded)
    assert plain['reset'] and expanded['reset']==(plain['placement']=='rail'),expanded
    assert scheme.locator('.utility-choice-value').evaluate('e=>getComputedStyle(e).clipPath!=="none"')
    expect(choices.get_by_role('group',name='Accent themes',exact=True)).to_be_visible()
    tones=choices.get_by_role('group',name='Accent themes').get_by_role('option')
    names=[f'{tone} {mode}' for tone in ['Amber','Berry','Forest','Ocean'] for mode in ['light','dark']]
    assert tones.all_inner_texts()==names and tones.evaluate_all('ns=>ns.map(n=>n.getAttribute("aria-label"))')==names
    if width==800:
        peek=tones.first.evaluate('''e=>{
          const row=e.getBoundingClientRect(),scroll=e.closest('.appearance-settings').getBoundingClientRect();
          const hit=document.elementFromPoint(row.left+30,row.top+row.height/2);
          return {rowBottom:row.bottom,scrollBottom:scroll.bottom,hit:e.contains(hit)};
        }''')
        assert peek['hit'] and peek['rowBottom']<=peek['scrollBottom']+.5,peek
    contrast=tones.first.evaluate('''e=>{
      const css=getComputedStyle(e),menu=getComputedStyle(e.closest('#appearance-options'));
      const luma=s=>s.match(/[0-9.]+/g).slice(0,3).map(Number).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);
      const a=luma(css.color),b=luma(menu.backgroundColor);
      return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
    }''')
    assert contrast>=4.5,contrast
    expect(choices.get_by_role('option',name='System',exact=True)).to_have_attribute('aria-description','Follows system light or dark')
    assert choices.locator('.appearance-swatch').count()==12
    assert choices.locator('[data-scheme=system]').evaluate('e=>getComputedStyle(e).backgroundImage.startsWith("linear-gradient")')
    # The names, arrows, selection, and visible order agree; no fake grid.
    page.keyboard.press('ArrowDown');expect(choices.get_by_role('option',name='Light',exact=True)).to_have_attribute('data-active','')
    page.keyboard.press('ArrowDown');expect(choices.get_by_role('option',name='Dark',exact=True)).to_have_attribute('data-active','')
    assert page.locator('#theme-preset').input_value()=='system'
    shot('palette');choices.get_by_role('option',name='Dark',exact=True).click()
    expect(page.locator('html')).to_have_attribute('data-theme','dark');expect(choices).to_be_visible()
    choices.get_by_role('option',name='Light',exact=True).click()
    expect(page.locator('html')).to_have_attribute('data-theme','light');expect(choices).to_be_visible()
    # Compare named light/dark partners without dismissing or reordering the list.
    for name,value,theme in [('Amber light','amber','light'),('Amber dark','graphite','dark')]:
        option=tones.get_by_text(name,exact=True);option.click();expect(choices).to_be_visible()
        expect(option).to_have_attribute('aria-selected','true');expect(page.locator('html')).to_have_attribute('data-theme',theme)
        assert page.locator('#theme-preset').input_value()==value
    page.keyboard.press('Escape');expect(choices).to_be_hidden();expect(scheme).to_be_focused();expect(panel).to_be_visible()
    expect(panel.locator('#appearance-reset')).to_be_visible()
    tab('Type');expect(panel.locator('#appearance-proof-source')).to_have_text('Period $T=2.4$ s.')
    expect(panel.locator('#appearance-proof-render annotation')).to_have_text('T=2.4');shot('type')
    assert panel.locator('[data-size-step]').evaluate_all('els=>els.every(e=>e.offsetWidth>=24&&getComputedStyle(e.parentElement).borderStyle==="solid")')
    if plain['placement']=='rail':
        expect(panel.get_by_role('region',name='Typography',exact=True)).to_be_visible()
        expect(panel.get_by_role('region',name='Window',exact=True)).to_be_visible()
    else:
        panel.get_by_role('tab',name='Type',exact=True).press('ArrowRight')
        expect(panel.get_by_role('tab',name='Window',exact=True)).to_be_focused()
    summary=panel.locator('#appearance-material summary');summary.press('Enter')
    frost=panel.locator('#appearance-frost');frost.press('ArrowRight');expect(frost).to_have_value('53');expect(frost).to_have_attribute('aria-valuetext','53%')
    shot('window');page.keyboard.press('Escape');expect(panel).to_be_hidden();expect(editor).to_be_focused()
    after=page.evaluate(GEOMETRY)
    assert before['source']==after['source'] and before['instant']==after['instant'] and before['workspace']==after['workspace'],after
    assert page.evaluate('instantDebug.editor.state.doc.toString()')==source and not errors and not outside,(errors,outside)
    ctx.close();return {'width':width,'height':height,'mode':mode,'before':before,'open':plain,'expanded':expanded,'after':after}
def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--dist',required=True,type=Path);p.add_argument('--chromium',required=True,type=Path)
    p.add_argument('--fixture',type=Path,default=Path(__file__).with_name('spring.tex'));p.add_argument('--out',type=Path);args=p.parse_args()
    if args.out:args.out.mkdir(parents=True,exist_ok=True)
    host=Host(args.dist);worker=Thread(target=host.serve_forever,daemon=True);worker.start()
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=args.chromium,headless=True,ignore_default_args=['--hide-scrollbars'])
            results=[run(browser,host,args,w,h,d) for w,h,d in ((390,450,False),(800,600,False),(800,600,True),(1440,900,False),(1440,900,True))]
            browser.close()
    finally:host.shutdown();host.server_close();worker.join()
    print(json.dumps(results,indent=2))
if __name__=='__main__':main()
