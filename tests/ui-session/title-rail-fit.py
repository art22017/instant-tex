"""Small-file-rail regression on the production frontend and synthetic local IPC."""
import argparse, json, threading
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from serve import Host

GEOMETRY = """() => {
  const rail=document.getElementById('document-tabs'),header=rail.closest('header'),h=header.getBoundingClientRect();
  const bounds=rail.getBoundingClientRect(),labels=[...document.querySelectorAll('#document-tab-list .tab-label')];
  const closes=[...document.querySelectorAll('#document-tab-actions .tab-close')];
  const inRail=(r)=>r.left>=bounds.left-.5&&r.right<=bounds.right+.5;
  const tabs=labels.map((label,i)=>{
    const close=closes[i], r=close.getBoundingClientRect(), title=label.getBoundingClientRect();
    const stem=label.querySelector('.tab-stem'),tail=label.querySelector('.tab-tail');
    return {name:label.title, width:title.width,contained:inRail(title), closeContained:inRail(r),
      stemMeasure:[stem.scrollWidth,stem.clientWidth],
      glyphsFit:stem.scrollWidth<=stem.clientWidth&&tail.scrollWidth<=tail.clientWidth,
      closeHit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('button')===close};
  });
  const commands=['#it-view-toggle','#output-live-tab','#output-compiled-tab','#it-typeset','#export-toggle','#it-window-actions']
    .every(id=>{
      const r=document.querySelector(id).getBoundingClientRect();
      return r.width>22&&r.height>22&&r.left>=0&&r.right<=innerWidth+.5&&r.top>=h.top-.5&&r.bottom<=h.bottom+.5;
    });
  return {railWidth:rail.clientWidth,scrollLeft:rail.scrollLeft,tabs,commands,overflow:document.documentElement.scrollWidth>innerWidth};
}"""

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--dist',required=True,type=Path)
    parser.add_argument('--chromium',required=True)
    parser.add_argument('--out',type=Path)
    args=parser.parse_args()
    if args.out:args.out.mkdir(parents=True,exist_ok=True)
    source=(Path(__file__).resolve().parents[1]/'fixtures'/'period-two-pages.body.tex').read_text()
    host=Host(args.dist);service=threading.Thread(target=host.serve_forever,daemon=True);service.start()
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=args.chromium,headless=True,ignore_default_args=['--hide-scrollbars'])
            cases=[(800,650,False,scale) for scale in (1,1.25,2)]+[(900,700,False,1),(1440,900,False,1),(540,480,True,1)]
            for width,height,small,scale in cases:
                ctx=browser.new_context(viewport={'width':width,'height':height},device_scale_factor=scale,reduced_motion='reduce',locale='en-US',color_scheme='light')
                suffix=f'{width}' if scale==1 else f'{width}-dpr{scale:g}'
                tabs=[{'id':'one','name':'notes.tex','text':'My other draft','dirty':False,'assets':{}},
                      {'id':'two','name':'period-measurement.tex','text':source,'dirty':False,'assets':{}}]
                if small:tabs=tabs[1:]
                state={'appearance':{'theme':'system'},'session':{'workspace':{'version':1,'active':'two','recent':[t['id'] for t in tabs],'tabs':tabs}}}
                ctx.add_init_script('Object.entries('+json.dumps(state)+').forEach(([k,v])=>localStorage.setItem("instant-tex:disposable-host:1:"+k,JSON.stringify(v)));')
                page=ctx.new_page();failures=[];page.on('pageerror',lambda e:failures.append(str(e)))
                page.goto(host.origin()+'/?regression');page.locator('#it-window-actions').wait_for()
                page.locator('#rendered .katex').first.wait_for();page.evaluate('document.fonts.ready')
                page.locator('#it-output-actions-toggle').click();page.get_by_role('spinbutton',name='Instant zoom percentage').fill('130');page.get_by_role('spinbutton',name='Instant zoom percentage').press('Enter');page.keyboard.press('Escape')
                page.mouse.move(width//2,height-5)
                geometry=page.evaluate(GEOMETRY)
                if args.out:page.screenshot(path=str(args.out/f'title-rail-{suffix}-130.png'),animations='disabled')
                print(json.dumps({'width':width,'dpr':scale,'active':'period-measurement.tex',**geometry},ensure_ascii=False),flush=True)
                assert geometry['commands'] and not geometry['overflow'],geometry
                # The marker follows its complete clickable file, next to its
                # text, rather than the old painted rule across the window.
                assert page.locator('.tab-label.active').evaluate("""e=>{
                  const b=e.getBoundingClientRect(),m=getComputedStyle(e,'::after'),f=e.querySelector('.tab-file-name').getBoundingClientRect();
                  const h=e.closest('header'),gap=b.bottom-parseFloat(m.height)-f.bottom;
                  return m.left==='0px'&&m.right==='0px'&&m.bottom==='0px'&&gap>=1&&gap<8&&
                    h.getBoundingClientRect().bottom-b.bottom>5&&getComputedStyle(h).borderBottomColor==='rgba(0, 0, 0, 0)';
                }""")
                assert page.locator('#it-typeset').get_attribute('aria-keyshortcuts')=='F5'
                assert page.locator('.it-compile-label').is_visible()!=small
                assert page.locator('.it-compile-label').text_content()=='Compile PDF'
                assert geometry['scrollLeft']==0 and all(tab['contained'] and tab['closeContained'] and tab['closeHit'] for tab in geometry['tabs']),geometry
                if not small:
                    assert geometry['tabs'][0]['glyphsFit'],geometry
                    picked=page.get_by_role('tab',name='notes.tex',exact=True)
                    selected=page.locator('.tab-label[title="period-measurement.tex"]')
                    close=page.get_by_role('button',name='Close notes.tex',exact=True)
                    where=close.bounding_box();picked_box=picked.bounding_box()
                    active_close=page.get_by_role('button',name='Close period-measurement.tex',exact=True)
                    active_where=active_close.bounding_box();active_tab_box=selected.bounding_box()
                    page.locator('.cm-content').focus();page.keyboard.press('Control+Home')
                    page.keyboard.insert_text('% Unsaved draft note\n')
                    expect(selected).to_have_attribute('aria-label','period-measurement.tex, unsaved changes')
                    expect(active_close).to_have_attribute('data-unsaved','')
                    assert active_close.bounding_box()==active_where and selected.bounding_box()==active_tab_box
                    assert selected.evaluate("""e=>{const name=e.querySelector('.tab-file-name'),dot=getComputedStyle(name,'::before');
                      const room=name.getBoundingClientRect().left-e.getBoundingClientRect().left;
                      return e.hasAttribute('data-unsaved')&&dot.width==='4px'&&parseFloat(dot.left)>=0&&
                        room-parseFloat(dot.left)-parseFloat(dot.width)>=3}""")
                    assert active_close.evaluate("e=>getComputedStyle(e.querySelector('svg')).visibility==='visible'")
                    if args.out:page.screenshot(path=str(args.out/f'title-rail-{suffix}-dirty.png'),animations='disabled')
                    selected.focus();page.keyboard.press('ArrowLeft');expect(picked).to_be_focused()
                    page.keyboard.press('Enter');expect(picked).to_have_attribute('aria-selected','true')
                    focused=page.evaluate(GEOMETRY)
                    print(json.dumps({'width':width,'dpr':scale,'active':'notes.tex',**focused},ensure_ascii=False),flush=True)
                    assert focused['tabs'][0]['glyphsFit'] and focused['scrollLeft']==0 and all(
                        tab['contained'] and tab['closeContained'] and tab['closeHit'] for tab in focused['tabs']),focused
                    assert picked.bounding_box()==picked_box and active_close.bounding_box()==active_where
                    if args.out:page.screenshot(path=str(args.out/f'title-rail-{suffix}-short-active.png'),animations='disabled')
                    page.keyboard.press('Tab');expect(close).to_be_focused()
                    assert close.bounding_box()==where,'activating a file moved its close target'
                    page.keyboard.press('Enter');expect(selected).to_have_attribute('aria-selected','true')
                    expect(page.get_by_role('tab')).to_have_count(3)  # two output tabs plus the remaining file
                assert not failures,failures
                ctx.close()
            browser.close()
    finally:host.shutdown();host.server_close();service.join()
if __name__=='__main__':main()
