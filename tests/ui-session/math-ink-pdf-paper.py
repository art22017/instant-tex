"""Test actual CodeMirror spans and actual PDF.js pixels. The desktop PDF receipt
is a fixed generated calibration asset; no account, downloads or native picker."""
import argparse,base64,hashlib,json,threading
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from serve import Host

def sample_pdf():
    # A standard, uncompressed one-page PDF with red/green/blue figure swatches.
    draw=b'1 1 1 rg 0 0 300 340 re f\n1 0 0 rg 30 180 72 64 re f\n0 0.6 0 rg 114 180 72 64 re f\n0 0 1 rg 198 180 72 64 re f\n0 0 0 rg BT /F1 14 Tf 30 278 Td (Figure calibration) Tj ET\n'
    objs=[b'<< /Type /Catalog /Pages 2 0 R >>',b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
          b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 340] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
          b'<< /Length '+str(len(draw)).encode()+b' >>\nstream\n'+draw+b'endstream',b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
    data=bytearray(b'%PDF-1.4\n');offs=[]
    for i,body in enumerate(objs,1):offs.append(len(data));data.extend(f'{i} 0 obj\n'.encode()+body+b'\nendobj\n')
    start=len(data);data.extend(f'xref\n0 {len(objs)+1}\n0000000000 65535 f \n'.encode())
    data.extend(b''.join(f'{at:010d} 00000 n \n'.encode() for at in offs))
    data.extend(f'trailer\n<< /Size {len(objs)+1} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n'.encode())
    return bytes(data)

source=r"""\documentclass{article}
\begin{document}
The peak was $A_0=6.40\,\mathrm{mm}$.
Control: \(T=0.798\) and a literal \$5.
% Ignore this $6.40$ and \mathrm.
Literal source: \verb|$A_0=6.40$|.
\end{document}"""
def main():
    parser=argparse.ArgumentParser();parser.add_argument('--dist',type=Path,required=True);parser.add_argument('--chromium',required=True)
    opt=parser.parse_args();pdf=sample_pdf();b64=base64.b64encode(pdf).decode();host=Host(opt.dist)
    extra=r"""
;(()=>{const prev=window.__TAURI__.core.invoke;let owner=null,receipt=null;
window.__TAURI__.core.invoke=async(method,arg)=>{
  const c=arg.command,v=arg.value;
  if(c==='tex-info')return {available:true,source:'bundled'};
  if(c==='tex-build'){if(v.text!==SOURCE||v.allowDownloads)throw new Error('unexpected document');owner=v.id;receipt=crypto.randomUUID();return {id:owner,acceptToken:receipt,bytes:PDFSIZE,sourceSync:false,elapsedMs:1,log:''};}
  if(c==='tex-accept'){if(v.id!==owner||v.acceptToken!==receipt)throw new Error('unexpected receipt');return {evictedIds:[]};}
  if(c==='tex-preview'){if(v.id!==owner)throw new Error('unexpected preview');return {data:BASE64,fileName:'Calibration.pdf'};}
  if(c==='tex-save'){if(v.id!==owner)throw new Error('unexpected save');window.savedReceipt=BASE64;return 'Calibration.pdf';}
  return prev(method,arg);
};})();""".replace('SOURCE',json.dumps(source)).replace('PDFSIZE',str(len(pdf))).replace('BASE64',json.dumps(b64))
    host.bridge+=extra;thread=threading.Thread(target=host.serve_forever,daemon=True);thread.start()
    results=[]
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=opt.chromium,headless=True)
            ctx=browser.new_context(viewport={'width':1000,'height':750},reduced_motion='reduce')
            ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(host.origin()+'/') or r.request.url.startswith(('data:','blob:')) else r.abort())
            tab={'id':'cal','name':'Calibration.tex','text':source,'dirty':False,'assets':{}}
            seed={'appearance':{'theme':'dark'},'session':{'workspace':{'version':1,'active':'cal','recent':['cal'],'tabs':[tab]}}}
            ctx.add_init_script('if(!sessionStorage.getItem("paper-test-seeded")){Object.entries('+json.dumps(seed)+').forEach(([k,v])=>localStorage.setItem("instant-tex:disposable-host:1:"+k,JSON.stringify(v)));sessionStorage.setItem("paper-test-seeded","yes");}')
            g=ctx.new_page();g.goto(host.origin()+'/?regression');g.locator('#output-live-tab').wait_for();g.evaluate('document.fonts.ready')
            t=g.locator('.cm-line').filter(has_text='The peak was');expect(t).to_contain_text(r'$A_0=6.40\,\mathrm{mm}$')
            def at_tokens(line,needles):
                return line.evaluate("""(line,needles)=>{
                  const content=line.textContent,nodes=[],it=document.createTreeWalker(line,NodeFilter.SHOW_TEXT);while(it.nextNode())nodes.push(it.currentNode);
                  function at(i){let off=0;for(const n of nodes){if(off+n.length>i)return getComputedStyle(n.parentElement).color;off+=n.length;}return null;}
                  return Object.fromEntries(needles.map(k=>{const i=content.indexOf(k);if(i<0)throw Error('missing token '+k);return [k,at(i)];}));
                }""",needles)
            colors=at_tokens(t,['The','$','A_0',r'\mathrm','6.40',r'\,'])
            assert len(set(colors.values()))==6,colors
            # A spacing macro and an escaped literal dollar are ordinary
            # control symbols, not an upright-math command or a fence.
            control=at_tokens(g.locator('.cm-line').filter(has_text='Control:'),[r'\(',r'\)',r'\$'])
            assert control[r'\(']==control[r'\)']==colors['$'] and control[r'\$']==colors[r'\,'],control
            assert g.locator('.cm-line').filter(has_text='% Ignore').locator('span').count()==1
            lit=g.locator('.cm-line').filter(has_text='Literal source:').locator('span').all_text_contents()
            assert not any('$' in s or '6.40' in s for s in lit),lit
            results.append({'actualMathSpanColors':colors,'escapedDollar':'control symbol, not math fence','verbatimAndComment':'literal'})
            def appearance():
                trigger=g.locator('#appearance-toggle')
                if trigger.is_visible():trigger.click()
                else:
                    g.keyboard.press('F10');g.get_by_role('menuitem',name='Appearance…',exact=True).click()
                expect(g.locator('#appearance-options')).to_be_visible()
            def show_pdf():
                g.locator('.cm-content').focus();g.keyboard.press('F5');g.wait_for_function("document.querySelector('#compile-open').dataset.pdfState==='ready'")
                g.locator('#output-compiled-tab').click();g.locator('#workspace-pdf-reader canvas').wait_for()
                g.wait_for_function("document.querySelector('#workspace-pdf-reader canvas')?.width>50")
            rgb_script="""()=>{const c=document.createElement('canvas'),x=c.getContext('2d');x.fillStyle=getComputedStyle(document.documentElement).getPropertyValue('--code').trim();x.fillRect(0,0,1,1);return [...x.getImageData(0,0,1,1).data].slice(0,3)}"""
            sample_script="""c=>[[.13,.10],[.20,.38],[.50,.38],[.80,.38]].map(([x,y])=>[...c.getContext('2d').getImageData(Math.floor(x*c.width),Math.floor(y*c.height),1,1).data].slice(0,3))"""
            def samples(bg):
                g.wait_for_function("""bg=>{const c=document.querySelector('#workspace-pdf-reader canvas');if(!c||!c.width||!c.height)return false;const px=[...c.getContext('2d').getImageData(Math.floor(.13*c.width),Math.floor(.10*c.height),1,1).data].slice(0,3);return bg.every((channel,i)=>Math.abs(channel-px[i])<=2)}""",arg=bg)
                return g.locator('#workspace-pdf-reader canvas').evaluate(sample_script)
            show_pdf();desk=g.evaluate(rgb_script);assert max(desk)<70,desk
            ambient=samples(desk)
            exact=[[255,255,255],[255,0,0],[0,153,0],[0,0,255]]
            g.emulate_media(media='print');assert samples(exact[0])==exact;g.emulate_media(media='screen');samples(desk)
            g.emulate_media(forced_colors='active');assert samples(exact[0])==exact;g.emulate_media(forced_colors='none');samples(desk)
            appearance();assert not g.get_by_role('checkbox',name='Soften bright PDF pages').count();g.locator('#appearance-close').click()
            g.reload();g.locator('#output-live-tab').wait_for();show_pdf();assert samples(desk)==ambient
            g.locator('#export-toggle').click();g.locator('#export-compiled-pdf').click();g.wait_for_function("typeof savedReceipt==='string'")
            saved=base64.b64decode(g.evaluate('savedReceipt'));assert saved==pdf
            appearance();g.locator('#theme-preset').select_option('light',force=True);g.locator('#appearance-close').click();assert samples(exact[0])==exact
            results.append({'darkPane':desk,'darkDisplayPixels':ambient,'originalAndLight':exact,'exportSHA256':hashlib.sha256(saved).hexdigest(),'identicalBytes':len(saved)})
            ctx.close();browser.close()
    finally:host.shutdown();host.server_close();thread.join()
    print(json.dumps(results,indent=2))
if __name__=='__main__':main()
