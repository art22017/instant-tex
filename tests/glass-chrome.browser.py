"""Pixel-verify the actual built titlebar over the native scrolling text.
Optional CHROME_EVIDENCE exports app frames and numeric comparison. No artwork
or synthetic overlay is used; only the A/B control switches off CSS effects."""
import asyncio,functools,http.server,io,json,math,os,shutil,tempfile,threading
from pathlib import Path
from PIL import Image,ImageChops,ImageFilter,ImageStat
from playwright.async_api import async_playwright
ROOT=Path(__file__).resolve().parents[1]
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args):pass
def diff(a,b,r):
    ch=ImageChops.difference(a.crop(r).convert('RGB'),b.crop(r).convert('RGB'))
    return round(sum(ImageStat.Stat(ch).mean)/3,3)
def glyph_energy(a,b,r):
    # Subtract the stationary UI and grain, then remove low-frequency tone.
    # The costliest remaining signal is the edge of an actual moving glyph.
    delta=ImageChops.difference(a.crop(r).convert('L'),b.crop(r).convert('L'))
    return round(ImageStat.Stat(ImageChops.difference(delta,delta.filter(ImageFilter.GaussianBlur(2)))).mean[0],3)
def luminance(rgb):
    vals=[n/255 for n in rgb[:3]]
    r,g,b=[v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4 for v in vals]
    return .2126*r+.7152*g+.0722*b
def contrast(a,b):
    hi,lo=sorted([luminance(a),luminance(b)],reverse=True)
    return (hi+.05)/(lo+.05)
async def check_live_material_switch(page):
    # Both scrollers are deep in the same real article. Pick semantic anchors
    # rather than trusting scrollTop, whose origin differs under glass.
    await page.evaluate("()=>{document.querySelector('.cm-scroller').scrollTop=1149;document.querySelector('#preview-scroll').scrollTop=1342}")
    await page.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
    anchors=await page.evaluate(r"""()=>{const near=items=>items.filter(n=>n.getBoundingClientRect().height>0).sort((a,b)=>Math.abs(a.getBoundingClientRect().top-190)-Math.abs(b.getBoundingClientRect().top-190))[0];const a=near([...document.querySelectorAll('.cm-line')].filter(n=>n.textContent.startsWith('\\subsection{Trial ')));const b=near([...document.querySelectorAll('#rendered .render-block[data-from]')]);return {line:a.textContent,from:b.dataset.from,source:a.getBoundingClientRect().top,instant:b.getBoundingClientRect().top};}""")
    observations=[]
    async def verify(label,glass):
        await page.wait_for_function('state=>document.documentElement.classList.contains("it-native-glass")===state',arg=glass)
        await page.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
        pos=await page.evaluate("""({line,from})=>{const a=[...document.querySelectorAll('.cm-line')].find(n=>n.textContent===line),b=[...document.querySelectorAll('#rendered .render-block')].find(n=>n.dataset.from===from);return [a?.getBoundingClientRect().top,b?.getBoundingClientRect().top,document.querySelector('.cm-scroller').scrollTop,document.querySelector('#preview-scroll').scrollTop]}""",anchors)
        delta=[round(pos[0]-anchors['source'],2),round(pos[1]-anchors['instant'],2)]
        observations.append({'state':label,'drift':delta,'scroll':pos[2:]})
        assert max(abs(value) for value in delta)<3.1,(anchors,observations)
    await page.keyboard.press('F10');await page.locator('[data-shell-command="appearance-toggle"]').click()
    category=page.locator('#appearance-options').get_by_role('tab',name='Window',exact=True)
    if await category.is_visible():await category.click()
    await page.locator('#appearance-material summary').click()
    frost=page.locator('#appearance-frost');await frost.focus();await frost.press('Home');await verify('slider off',False)
    await frost.press('End');await verify('slider on',True);await page.keyboard.press('Escape')
    cdp=await page.context.new_cdp_session(page)
    for value,glass in [('reduce',False),('no-preference',True)]:
        await cdp.send('Emulation.setEmulatedMedia',{'features':[{'name':'prefers-reduced-transparency','value':value}]})
        await verify('accessibility '+value,glass)
    await cdp.detach()
    return observations
async def run():
 dist=Path(os.environ.get('INSTANT_TEX_FRONTEND_DIST',ROOT/'dist'));out=Path(os.environ.get('CHROME_EVIDENCE',tempfile.mkdtemp(prefix='instant-glass-')));out.mkdir(exist_ok=True,parents=True)
 srv=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(dist)))
 threading.Thread(target=srv.serve_forever,daemon=True).start();site=f'http://127.0.0.1:{srv.server_port}'
 tex='\\documentclass{article}\n\\begin{document}\n\\section{Transient response}\n' + ''.join('\\subsection{Trial '+str(i)+'}\nA capacitor and resistor are connected in series. The terminal voltage after the switch closes is given by the following equation.\n\\[ V(t)=V_0(1-e^{-t/RC}) \\]\n' for i in range(1,30))+'\\end{document}';results=[];errors=[];blocked=[]
 try:
  async with async_playwright() as pw:
   br=await pw.chromium.launch(executable_path=os.getenv('CHROMIUM') or shutil.which('chromium'),headless=True)
   for theme,mode in [('light','glass'),('midnight','glass'),('neutralLight','glass'),('neutralDark','glass'),('neutralLight','glass-default'),('neutralDark','glass-default'),('light','maximum'),('midnight','maximum'),('neutralLight','maximum'),('neutralDark','maximum'),('midnight','reduced'),('light','forced'),('midnight','frost-zero')]:
    ctx=await br.new_context(viewport={'width':1000,'height':650},locale='en-US',reduced_motion='reduce',forced_colors='active' if mode=='forced' else 'none')
    async def route(r):
      if r.request.url.startswith((site+'/','data:','blob:')):await r.continue_()
      else:blocked.append(r.request.url);await r.abort()
    await ctx.route('**/*',route);p=await ctx.new_page();p.on('pageerror',lambda e: errors.append(str(e)))
    if mode=='reduced':
      cdp=await ctx.new_cdp_session(p);await cdp.send('Emulation.setEmulatedMedia',{'features':[{'name':'prefers-reduced-transparency','value':'reduce'}]})
    async def local(_,d):
      c=d['command']
      if c=='workspace-load':return dict(version=1,active='x',recent=['x'],tabs=[dict(id='x',name='transient-response.tex',text=tex,assets={},dirty=False)])
      if c=='appearance-load':return {'theme':theme,'frost':0 if mode=='frost-zero' else 100 if mode=='maximum' else 52,**({} if mode=='glass-default' else {'grain':100 if mode=='maximum' else 18})}
      if c in ('chats-load','dictionary-load'):return []
      if c=='tex-info':return {'available':False}
      if c in ('tex-build','codex-ask','codex-work'):raise AssertionError(c)
    await p.expose_function('__local',local);await p.add_init_script('window.__TAURI__={core:{invoke:async(...a)=>__local(...a)},event:{listen:async()=>()=>{}}}')
    await p.goto(site);await p.locator('#it-file-toggle').wait_for();await p.locator('#rendered .katex').first.wait_for();await p.evaluate('document.fonts.ready');await p.mouse.move(999,649)
    async def settle():await p.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
    async def snap(name,save=True):
      await settle();data=await p.screenshot(animations='disabled')
      if save:(out/f'{theme}-{mode}-{name}.png').write_bytes(data)
      return Image.open(io.BytesIO(data)).copy()
    js="""()=>{const q=s=>document.querySelector(s),r=s=>q(s).getBoundingClientRect(),g=q('#it-workbench-glass'),b=getComputedStyle(g.firstElementChild),soft=getComputedStyle(g,'::before'),a=getComputedStyle(g,'::after');return {active:document.documentElement.classList.contains('it-native-glass'),display:getComputedStyle(g).display,filter:b.backdropFilter||b.webkitBackdropFilter,mask:b.maskImage,bg:b.backgroundColor,soft:soft.backgroundColor,grain:a.backgroundImage!=='none',grainOpacity:a.opacity,header:r('header').bottom,source:r('.cm-scroller').top,proof:r('#preview-scroll').top,controls:r('#it-output-slot').bottom,taper:r('#it-workbench-glass').bottom,first:r('.cm-line').top,firstProof:r('#rendered .render-block').top,gutter:r('.cm-lineNumbers .cm-gutterElement:not(.cm-gutterElement[style*=hidden])').top,shade:getComputedStyle(q('header')).backgroundColor}}"""
    await p.evaluate("()=>{document.querySelector('.cm-scroller').scrollTop=0;document.querySelector('#preview-scroll').scrollTop=0;}");await settle()
    g=await p.evaluate(js);clean=await snap('rest')
    await p.evaluate("()=>{document.querySelector('.cm-scroller').scrollTop=83;document.querySelector('#preview-scroll').scrollTop=119}")
    scrolled=await snap('scroll')
    # Under the shared toolbar live real source and proof pixels. The
    # transparent bottom terminates before the first full line at rest.
    upper=(390,7,790,39);below=(45,98,960,147)
    data={'theme':theme,'mode':mode,'geometry':g,'actualScrollDelta':diff(clean,scrolled,upper)}
    if mode in ('glass','glass-default','maximum'):
      assert g['active'] and g['display']!='none' and g['source']==g['proof']==0 and min(g['first'],g['firstProof'])>=g['taper']>=g['header']>=g['controls'] and 'blur(' in g['filter'] and 'saturate' not in g['filter'],g
      assert g['bg']==g['soft']==g['shade']=='rgba(0, 0, 0, 0)',g
      # In the A/B control keep the same document, scroll offset, noise,
      # controls, font and geometry. Toggle only the optical filters.
      t=await p.add_style_tag(content='#it-workbench-glass::before,#it-workbench-glass>span{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}')
      bare=await snap('control-without-backdrop',False);await t.evaluate('n=>n.remove()')
      data['opaqueEndBlurDelta']=diff(scrolled,bare,(390,3,790,23));data['blurDelta']=diff(scrolled,bare,upper);data['belowDelta']=diff(scrolled,bare,below)
      t=await p.add_style_tag(content='#it-workbench-glass::after{opacity:0!important}');nograin=await snap('control-without-grain',False);await t.evaluate('n=>n.remove()')
      data['grainDelta']=diff(scrolled,nograin,upper)
      if mode=='maximum':assert abs(float(g['grainOpacity'])-.65)<.00001,data
      # Exclude foreground lettering. Its antialiasing and contrast change as
      # the real text scrolls beneath it, even with no change in blur.
      # Isolate blur from the high frequencies of content-dependent grain.
      cover=await p.add_style_tag(content='header.it-shell{visibility:hidden!important}#it-workbench-glass::after{opacity:0!important}')
      filtered=await snap('glass-only',False)
      t=await p.add_style_tag(content='#it-workbench-glass{visibility:hidden!important}');naked=await snap('no-optics-scrolled',False)
      await p.evaluate("()=>{document.querySelector('.cm-scroller').scrollTop=0;document.querySelector('#preview-scroll').scrollTop=0;}");naked_rest=await snap('no-optics-rest',False);await t.evaluate('n=>n.remove()')
      filtered_rest=await snap('glass-only-rest',False);await cover.evaluate('n=>n.remove()')
      # With no text behind the glass, noise must not lighten or tint the desk.
      sample=(320,4,383,30)
      baseline=ImageStat.Stat(naked_rest.crop(sample)).mean
      actual=ImageStat.Stat(clean.crop(sample)).mean
      data['tint']=max(abs(v-b) for v,b in zip(actual,baseline))
      assert data['tint']<1,data
      assert diff(clean,naked_rest,(320,68,383,70))<.1,data
      # Prove both panes attenuate identifiable edges relative to bare glyphs,
      # not just that a coarse blur filter CSS property happens to be present.
      data['sharpening']={}
      for pane,region in {'source':(45,5,385,43),'proof':(515,5,965,43)}.items():
        glass_edges=glyph_energy(filtered,filtered_rest,region);bare_edges=glyph_energy(naked,naked_rest,region)
        data['sharpening'][pane]={'filtered':glass_edges,'naked':bare_edges}
        assert glass_edges<max(.65,.20*bare_edges),data
      await p.evaluate("()=>{document.querySelector('.cm-scroller').scrollTop=83;document.querySelector('#preview-scroll').scrollTop=119}")
      # A static noise sheet passes a texture check, but has no optical or
      # scrolling response at its fully opaque end.
      assert data['actualScrollDelta']>.20 and data['opaqueEndBlurDelta']>.20,data
      assert data['blurDelta']>.25 and data['belowDelta']<.1,data
      # Overlay grain scales with the luminance of the actual background.
      min_grain,max_grain={'maximum':(.6,32),'glass':(.1,6),'glass-default':(.04,3)}[mode]
      assert min_grain<=data['grainDelta']<=max_grain,data
    else:
      assert not g['active'] and g['display']=='none' and g['source']>=g['header'] and g['proof']>=g['controls'],g
      assert data['actualScrollDelta']<.12,data
    if mode in ('glass','glass-default','maximum'):
      # Sample the actual material under each label: hide only the text,
      # without altering toolbar geometry, the system filter or the pixels
      # travelling behind it. The worst pixel must leave normal-size labels legible.
      text_selector='#output-tabs [role=tab],#it-typeset :is(.it-compile-label,.it-compile-short)'
      labels=await p.locator(text_selector).evaluate_all("ns=>ns.filter(n=>n.getClientRects().length).map(n=>{const range=document.createRange();range.selectNodeContents(n);const b=range.getBoundingClientRect(),ctx=document.createElement('canvas').getContext('2d');ctx.fillStyle=getComputedStyle(n).color;ctx.fillRect(0,0,1,1);return {label:n.textContent,box:[b.left,b.top,b.right,b.bottom],fg:[...ctx.getImageData(0,0,1,1).data].slice(0,3)}}).filter(n=>n.box[2]-n.box[0]>2&&n.box[3]-n.box[1]>2)")
      t=await p.add_style_tag(content=text_selector+'{color:transparent!important}')
      material=await snap('control-without-ink',False);await t.evaluate('n=>n.remove()')
      ratios={}
      for label in labels:
        l,t,r,b=label['box'];bg=material.crop((math.ceil(l),math.ceil(t),math.floor(r),math.floor(b))).convert('RGB')
        ratios[label['label']]=round(min(contrast(label['fg'],pixel) for pixel in (col for _,col in bg.getcolors(bg.width*bg.height))),2)
      data['toolbarLabelContrast']=ratios
      data['minimumMenuTextContrast']=min(ratios.values())
      assert data['minimumMenuTextContrast']>=4.5,data
    if theme=='neutralDark' and mode=='glass':
      data['liveMaterialSwitch']=await check_live_material_switch(p)
    results.append(data);await ctx.close()
   await br.close()
 finally:srv.shutdown();srv.server_close()
 report={'cases':results,'pageErrors':errors,'offsite':blocked};print(json.dumps(report,indent=2));(out/'glass-proof.json').write_text(json.dumps(report,indent=2));assert not(errors or blocked)
if __name__=='__main__':asyncio.run(run())
