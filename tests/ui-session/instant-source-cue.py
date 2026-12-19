"""Disposable production browser: one exact source/Instant mark, no reflow or typing churn."""
import argparse
import json
from pathlib import Path
import threading
from playwright.sync_api import expect, sync_playwright
from serve import Host

SOURCE=r'''\documentclass{article}
\begin{document}
\section{Ring-down measurement}

First pick \(f(x)=x^2\), then check $T=0.798$ seconds. The marker should sit outside the prose and not move a single letter.

From 11--13 mm, check the turning points---not the zero crossings. We recorded only the clean cycles so the comparison at the end uses the same sampling rate.

A stable paragraph with an unrendered \makebox[3em]{note}.

\[\delta=\frac{1}{N}\ln\frac{A_0}{A_N}\]

\begin{align*}
S &= a+b+c+d+e+f+g+h+i+j+k+l+m+n+o+p+q+r+s+t+u+v+w+x+y+z+a+b+c+d+e+f+g+h+i \\
R &= x+y
\end{align*}

\begin{align}
a(t)&=t\tag{A}\\
b(t)&=t+t\tag{B}
\end{align}

\[\frac{1}{\]

\section{Residual check}

The final sample follows the prior estimate.
\end{document}'''
MARK='#rendered > .render-block[data-source-cue]'
FORMULA=MARK+'[data-source-cue-formula]'
SOURCE_MARK='.cm-editor[data-source-cue-formula] .cm-lineNumbers .cm-activeLineGutter'

def main():
    ap=argparse.ArgumentParser();ap.add_argument('--dist',required=True,type=Path);ap.add_argument('--chromium',required=True)
    ap.add_argument('--out',type=Path);ap.add_argument('--baseline',action='store_true');opt=ap.parse_args()
    host=Host(opt.dist);service=threading.Thread(target=host.serve_forever,daemon=True);service.start()
    if opt.out:opt.out.mkdir(parents=True,exist_ok=True)
    data={'workspace':{'version':1,'active':'A','recent':['A','B'],'tabs':[
        {'id':'A','name':'ring-down.tex','text':SOURCE,'assets':{},'dirty':False},
        {'id':'B','name':'next.tex','text':'Other document.','assets':{},'dirty':False}]}}
    results=[]
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=opt.chromium,headless=True,ignore_default_args=['--hide-scrollbars'])
            for width,theme,custom in ((900,'dark',False),(1440,'light',False),(900,'dark',True)):
                stem=f'{width}-custom' if custom else str(width)
                ctx=browser.new_context(viewport={'width':width,'height':750},color_scheme=theme,reduced_motion='reduce')
                ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(host.origin()+'/') else r.abort())
                g=ctx.new_page();errors=[];g.on('pageerror',lambda e:errors.append(str(e)))
                ctx.add_init_script('localStorage.setItem("instant-tex:disposable-host:1:session",JSON.stringify('+json.dumps(data)+'));')
                if custom:
                    palette={'theme':'custom','customPalette':{'code':'#767676','surface':'#eeeae8','ink':'#000000','accent':'#000000'}}
                    ctx.add_init_script('localStorage.setItem("instant-tex:disposable-host:1:appearance",JSON.stringify('+json.dumps(palette)+'));')
                g.goto(host.origin()+'/?regression');expect(g.locator('#rendered h1').first).to_have_text('1 Ring-down measurement')
                g.evaluate('document.fonts.ready')
                def place(offset,user=True):
                    g.evaluate('''([offset,user])=>{const v=window.instantDebug.editor;v.focus();
                      v.dispatch({selection:{anchor:offset},scrollIntoView:true,...user&&{userEvent:'select'}});}''',[offset,user])
                def click_source(offset):
                    g.wait_for_function('at=>window.instantDebug.editor.coordsAtPos(at)?.top>50',arg=offset)
                    point=g.evaluate('at=>{const b=window.instantDebug.editor.coordsAtPos(at);return [b.left,(b.top+b.bottom)/2]}',offset)
                    g.mouse.click(*point)
                formula=g.locator('#rendered .katex').filter(has=g.locator('annotation:text-is("T=0.798")'))
                mark=g.locator(MARK);expect(mark).to_have_count(0)
                para=g.locator('#rendered .render-block').filter(has_text='First pick').first
                before=para.bounding_box();scroll=g.locator('#preview-scroll').evaluate('e=>e.scrollTop')
                at=SOURCE.index('$T=0.798$')
                place(at,False);click_source(at)
                if opt.baseline:
                    if opt.out:g.screenshot(path=str(opt.out/f'{stem}-baseline.png'))
                    results.append({'width':width,'hadCue':mark.count()>0,'wrap':para.locator('p').evaluate('e=>getComputedStyle(e).textWrap')})
                    expect(mark).to_have_count(0);ctx.close();continue
                expect(mark).to_have_count(1);expect(mark).to_contain_text('First pick')
                assert para.bounding_box()==before,(before,para.bounding_box())
                assert g.locator('#preview-scroll').evaluate('e=>e.scrollTop')==scroll
                paint=mark.evaluate('''e=>{const s=getComputedStyle(e,'::before');return [s.width,s.height,s.animationName,s.pointerEvents];}''')
                exact=g.locator('#rendered .katex[data-it-paired-formula]')
                expect(exact).to_have_count(1)
                expect(exact.locator('annotation')).to_have_text('T=0.798',use_inner_text=False)
                assert mark.evaluate("e=>getComputedStyle(e,'::before').content")=='none'
                ink=exact.evaluate("""e=>{const s=getComputedStyle(e);return [s.outlineStyle,s.backgroundColor,s.boxShadow];}""")
                assert ink[0]=='none' and (ink[1]=='rgba(0, 0, 0, 0)')==custom and ink[2]!='none',ink
                if custom:assert ' 0px 2px 0px 0px' in ink[2] and ' 0px -2px' not in ink[2],ink
                expect(g.locator(FORMULA)).to_have_count(1)
                expect(g.locator(SOURCE_MARK)).to_have_count(1)
                assert g.locator(SOURCE_MARK).evaluate('n=>getComputedStyle(n).boxShadow')!='none'
                assert para.locator('p').evaluate('e=>getComputedStyle(e).textWrap')=='pretty'
                if opt.out:g.screenshot(path=str(opt.out/f'{stem}-source-to-preview.png'))
                g.wait_for_timeout(3100)
                expect(g.locator(FORMULA)).to_have_count(1)
                expect(exact).to_have_count(1)
                expect(g.locator(SOURCE_MARK)).to_have_count(1)
                preview=g.locator('#preview-scroll').bounding_box()
                g.mouse.move(preview['x']+8,preview['y']+100)
                g.mouse.wheel(0,20)
                expect(mark).to_have_count(0)
                expect(g.locator(SOURCE_MARK)).to_have_count(0)
                g.locator('#preview-scroll').evaluate('e=>e.scrollTop=0')
                place(SOURCE.index('First pick')+3)
                expect(mark).to_have_count(1)
                expect(g.locator(FORMULA)).to_have_count(0)
                g.wait_for_function('(sel)=>!document.querySelector(sel)',arg=MARK,timeout=1500)

                # Opting out controls automatic scrolling, not an explicit inverse mapping.
                g.keyboard.press('F10');g.locator('[data-menu-open=navigate]').click();follow=g.locator('#it-follow-editor');expect(follow).to_have_attribute('aria-checked','true');follow.click()
                formula.click();expect(mark).to_contain_text('First pick')
                revealed=g.evaluate('''()=>{const v=window.instantDebug.editor;return [v.state.selection.main.head,v.hasFocus]}''')
                assert revealed==[at,True],revealed
                if opt.out:g.screenshot(path=str(opt.out/f'{stem}-preview-to-source.png'))
                g.locator('#preview-scroll').focus();expect(mark).to_have_count(0)

                # A displayed formula occupies a block in KaTeX, but the
                # painted locator must match the centered expression, not
                # highlight the whole reading column like a status strip.
                display=g.locator('#rendered .render-block:not(.stale) .katex-display .katex').first
                assert r'\delta=' in display.locator('annotation').text_content()
                expect(display).to_have_count(1)
                display.scroll_into_view_if_needed()
                display_before=display.bounding_box()
                place(SOURCE.index(r'\delta=')+1)
                paired=g.locator('#rendered .katex-display .katex[data-it-paired-box]')
                expect(paired).to_have_count(1)
                fit=display.evaluate(r'''e=>{
                  const box=e.getBoundingClientRect(),ink=e.querySelectorAll(':scope > .katex-html > .base');
                  const left=Math.min(...[...ink].map(n=>n.getBoundingClientRect().left));
                  const right=Math.max(...[...ink].map(n=>n.getBoundingClientRect().right));
                  const css=getComputedStyle(e,'::before');
                  return {box:box.width,ink:right-left,width:parseFloat(css.width),origin:parseFloat(css.left),
                    originExpected:left-box.left,pointer:css.pointerEvents,outline:css.outlineStyle,
                    toBack:css.zIndex,wash:css.backgroundColor,halo:css.boxShadow};
                }''')
                assert fit['width']<fit['box']*.8 and abs(fit['ink']-fit['width'])<.1,fit
                assert abs(fit['origin']-fit['originExpected'])<.1 and fit['pointer']=='none' and fit['outline']=='none',fit
                assert fit['toBack']=='-1' and (fit['wash']=='rgba(0, 0, 0, 0)')==custom and fit['halo']!='none',fit
                if custom:
                    assert ' 0px 3px 0px 0px' in fit['halo'],fit
                    matte=display.evaluate("e=>[getComputedStyle(e.closest('#preview-scroll')).backgroundColor,getComputedStyle(e.querySelector('.base')).color]")
                    assert matte==['rgb(118, 118, 118)','rgb(0, 0, 0)'],matte # 4.62:1 stays in place under the cue.
                g.emulate_media(forced_colors='active')
                assert display.evaluate("e=>getComputedStyle(e,'::before').outlineStyle")=='solid'
                g.emulate_media(forced_colors='none')
                assert display.bounding_box()==display_before
                if opt.out:g.screenshot(path=str(opt.out/f'{stem}-display-expression-highlight.png'))
                g.locator('#preview-scroll').focus();expect(paired).to_have_count(0)

                # A horizontally scrolling expression retains the cue on
                # its visible right-hand ink, without extending scroll geometry.
                overflow=g.locator('#rendered .katex-display .katex').filter(has=g.locator('annotation:has-text("S &=")'))
                overflow.scroll_into_view_if_needed()
                def extents():
                    return overflow.evaluate("""e=>[e.closest('.katex-display'),document.querySelector('#preview-scroll')]
                        .map(n=>[n.scrollWidth,n.clientWidth])""")
                widths=extents()
                assert widths[0][0]>widths[0][1]+50,widths
                place(SOURCE.index('S &=')+1)
                expect(paired).to_have_count(1)
                fit_scroll=overflow.evaluate("""e=>{
                  const scroller=e.closest('.katex-display');
                  scroller.scrollLeft=scroller.scrollWidth;
                  const box=e.getBoundingClientRect(),clip=scroller.getBoundingClientRect();
                  const parts=[...e.querySelectorAll(':scope > .katex-html > .base')]
                    .map(p=>p.getBoundingClientRect()).filter(r=>r.width>0&&r.height>0);
                  const s=getComputedStyle(e,'::before'),z=e.currentCSSZoom;
                  const left=box.left+parseFloat(s.left)*z;
                  const visible=(l,r)=>Math.max(0,Math.min(r,clip.right)-Math.max(l,clip.left));
                  return {scrolled:scroller.scrollLeft,
                    ink:visible(Math.min(...parts.map(p=>p.left)),Math.max(...parts.map(p=>p.right))),
                    outline:visible(left,left+parseFloat(s.width)*z)};
                }""")
                assert fit_scroll['scrolled']>0 and fit_scroll['ink']>50 and abs(fit_scroll['ink']-fit_scroll['outline'])<.2,fit_scroll
                assert extents()==widths,(widths,extents())
                g.locator('#preview-scroll').focus()
                expect(paired).to_have_count(0)
                assert extents()==widths,(widths,extents())

                # The two tags render as separate formula nodes, but the
                # math block supplies only a whole-block source range.
                row_b=g.locator('.tex-equation').filter(has=g.locator('.tex-equation-number:text-is("(B)")'))
                row_b.scroll_into_view_if_needed()
                place(SOURCE.index('b(t)')+2)
                expect(mark).to_have_count(1)
                expect(mark).to_contain_text('(B)')
                expect(exact).to_have_count(0)
                row_b.locator('.katex-html').click()
                expect(mark).to_have_count(1)
                assert g.evaluate('window.instantDebug.editor.state.selection.main.head')==SOURCE.index(r'\begin{align}')
                expect(exact).to_have_count(0)

                # Unsupported text formatting can keep its current prose; an
                # actually unrendered equation is the stale negative control.
                expect(g.locator('#rendered > .render-block.stale').last).to_contain_text(r'\frac{1}{')
                place(SOURCE.rindex(r'\frac{1}{')+1);g.wait_for_timeout(175);assert mark.count()==0,'stale equation acquired a cue'
                place(SOURCE.index('From 11'));expect(mark).to_contain_text('From 11')
                g.evaluate('''()=>{window.cueAdds=0;new MutationObserver(entries=>{
                   for(const m of entries)if(m.oldValue===null)window.cueAdds++;
                 }).observe(document.querySelector('#rendered'),{subtree:true,attributes:true,attributeOldValue:true,attributeFilter:['data-source-cue']});}''')
                g.keyboard.type('z'*24,delay=5);expect(mark).to_have_count(0)
                g.wait_for_timeout(200);assert g.evaluate('window.cueAdds')==0,'typing retriggered the marker'
                place(SOURCE.index('First pick'));expect(mark).to_contain_text('First pick')
                g.keyboard.press('Control+Tab');expect(g.locator('#rendered')).to_have_text('Other document.');expect(mark).to_have_count(0)
                assert not errors,errors
                results.append({'width':width,'theme':theme,'custom':custom,'inlineWash':ink,'paint':paint,'exactFormulaAnchor':revealed[0],'beforeRect':before,
                   'noReflow':True,'noScroll':True,'ordinaryCueExpired':True,'persistentMathReadTimeSeconds':3.1,
                   'wheelDismisses':True,'displayExpressionHighlight':fit,'overflowExpressionHighlight':fit_scroll,'typingAdds':0,'hiddenWhenStaleOrBlurred':True,'clearedOnTabSwitch':True})
                ctx.close()
            browser.close()
    finally:host.shutdown();host.server_close();service.join()
    print(json.dumps(results,indent=2))

if __name__=='__main__':main()
