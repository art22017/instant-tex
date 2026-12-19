"""The actual 900px Ring-down proof keeps its short value and period together."""
import argparse
import json
from pathlib import Path
from threading import Thread
from playwright.sync_api import expect, sync_playwright
from serve import Host

# The two paragraphs under inspection are from the Ring-down visual fixture.
SOURCE=r'''\documentclass{article}
% Analysis run: R-04
\newcommand{\ringdownfit}{fitted}
\begin{document}

\section{Ring-down measurement}
A free oscillator loses a fixed fraction of its amplitude each cycle.
We used the turning points, rather than zero crossings, to estimate the
loss without fitting the phase of a damped sine wave.

\subsection{Data reduction}
The first usable peak was $A_0=6.40\,\mathrm{mm}$. Twelve cycles later
the amplitude was $A_{12}=2.84\,\mathrm{mm}$. The fitted period was
$T=0.798\,\mathrm{s}$. For a separation of $N$ cycles, the logarithmic
decrement is
\[
\delta=\frac{1}{N}\ln\frac{A_0}{A_N}.
\]
The decay time and the quality factor then follow from the same estimate.
\end{document}'''
OBSERVE=r'''k=>{
  const math=k.querySelector('annotation').textContent;
  const para=k.closest('p'),last=k.querySelector('.katex-html > .base:last-child');
  const glyph=last.querySelector('.tex-math-tail-glyph'),meaning=k.nextSibling;
  const r=document.createRange(),visible=window.getSelection();
  if(!glyph){r.setStart(meaning,0);r.setEnd(meaning,1);}
  const period=(glyph||r).getBoundingClientRect(),base=last.getBoundingClientRect();
  const paragraph=para.getBoundingClientRect();
  const bases=[...k.querySelectorAll('.katex-html > .base')].map(e=>e.getBoundingClientRect());
  const scale=paragraph.width/(para.offsetWidth||paragraph.width);
  r.selectNodeContents(k.closest('.tex-math-punct'));visible.removeAllRanges();visible.addRange(r);
  const selected=visible.toString();visible.removeAllRanges();
  const scroller=k.closest('#preview-scroll');
  return {math,lineWidth:paragraph.width,offset:period.bottom-base.bottom,
          periodOnSameLine:Math.abs(period.bottom-base.bottom)<8*scale,logicalPeriod:meaning.textContent,
          visualInk:!!glyph&&getComputedStyle(glyph,'::before').content,oneLogicalPeriod:!selected.endsWith('..')&&selected.endsWith('.'),
          formulaWidth:bases.reduce((sum,b)=>sum+b.width,0),
          formulaOnSameLine:bases.every(b=>Math.abs(b.bottom-base.bottom)<8*scale),
          withinParagraph:bases.every(b=>b.left>=paragraph.left-1&&b.right<=paragraph.right+1),
          display:getComputedStyle(k).display,
          noHorizontalOverflow:scroller.scrollWidth<=scroller.clientWidth+1};
}'''

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--dist',required=True,type=Path);parser.add_argument('--chromium',required=True)
    parser.add_argument('--out',type=Path);parser.add_argument('--fixture',type=Path)
    parser.add_argument('--expect-regression',action='store_true')
    parser.add_argument('--expect-split-measurement',action='store_true');args=parser.parse_args()
    host=Host(args.dist);worker=Thread(target=host.serve_forever,daemon=True);worker.start()
    seed={'workspace':{'version':1,'active':'A','recent':['A'],'tabs':[
        {'id':'A','name':'decay-analysis.tex','text':args.fixture.read_text() if args.fixture else SOURCE,'dirty':False,'assets':{}}
    ]}}
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=args.chromium,headless=True,ignore_default_args=['--hide-scrollbars'])
            ctx=browser.new_context(viewport={'width':900,'height':750},color_scheme='light',reduced_motion='reduce')
            ctx.add_init_script('localStorage.setItem("instant-tex:split-width:v1","46");localStorage.setItem("instant-tex:disposable-host:1:session",JSON.stringify('+json.dumps(seed)+'));')
            page=ctx.new_page();page.goto(host.origin()+'/?regression')
            formula=page.locator('#rendered .katex').filter(has=page.locator('annotation').filter(has_text='A_{12}=2.84'))
            expect(formula).to_be_visible();page.evaluate('document.fonts.ready')
            result=formula.evaluate(OBSERVE)
            if args.out:page.screenshot(path=str(args.out),animations='disabled')
            # At the same desktop width, restrict this paragraph until the
            # formula does not fit but both constituent bases still do.
            formula.evaluate("(k)=>k.closest('p').style.inlineSize='85px'")
            narrow=formula.evaluate(OBSERVE)
            assert narrow['lineWidth']<narrow['formulaWidth'] and not narrow['formulaOnSameLine'] and narrow['display']=='inline',narrow
            assert narrow['withinParagraph'] and (args.expect_regression or narrow['periodOnSameLine']),narrow
            formula.evaluate("(k)=>k.closest('p').style.inlineSize=''")
            page.emulate_media(media='print')
            assert formula.evaluate("k=>getComputedStyle(k).display")=='inline'
            page.emulate_media(media='screen')
            for zoom in (220,250):
                page.locator('#it-output-actions-toggle').click()
                page.get_by_role('spinbutton',name='Instant zoom percentage').fill(str(zoom));page.get_by_role('spinbutton',name='Instant zoom percentage').press('Enter')
                page.keyboard.press('Escape')
                expect(page.locator('#zoom-label')).to_have_text(f'{zoom}%')
                zoomed=formula.evaluate(OBSERVE)
                assert zoomed['display']=='inline' and zoomed['withinParagraph'] and zoomed['noHorizontalOverflow'],zoomed
                assert args.expect_regression or zoomed['periodOnSameLine'],zoomed
            ctx.close();browser.close()
    finally:host.shutdown();host.server_close();worker.join()
    print(json.dumps({'actual900':result,'constrainedParagraph':narrow,'printUsesNativeFlow':True},indent=2))
    assert 419<=result['lineWidth']<=423 and result['logicalPeriod']=='.' and result['noHorizontalOverflow'],result
    assert result['oneLogicalPeriod'],result
    assert result['periodOnSameLine']==(not args.expect_regression),result
    assert result['formulaOnSameLine']==(not (args.expect_split_measurement or args.expect_regression)),result
    assert result['formulaWidth']<result['lineWidth'] and result['withinParagraph'],result

if __name__=='__main__':main()
