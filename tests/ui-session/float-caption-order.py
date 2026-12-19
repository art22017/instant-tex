"""Read the actual on-screen ordering of author-placed captions. No native build is invoked."""
import argparse,json,threading
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from serve import Host

def main():
    p=argparse.ArgumentParser();p.add_argument('--dist',required=True,type=Path);p.add_argument('--chromium',required=True);p.add_argument('--out',type=Path)
    opt=p.parse_args();host=Host(opt.dist);service=threading.Thread(target=host.serve_forever,daemon=True);service.start()
    src=(Path(__file__).resolve().parents[1]/'fixtures'/'float-caption-order.tex').read_text()
    seed={'workspace':{'version':1,'active':'floats','recent':['floats'],'tabs':[{'id':'floats','name':'float-caption-order.tex','text':src,'dirty':False,'assets':{}}]}}
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=opt.chromium)
            ctx=browser.new_context(viewport={'width':1050,'height':750},color_scheme='light',reduced_motion='reduce')
            ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(host.origin()+'/') or r.request.url.startswith(('data:','blob:')) else r.abort())
            ctx.add_init_script('localStorage.setItem("instant-tex:disposable-host:1:session",JSON.stringify('+json.dumps(seed)+'));')
            g=ctx.new_page();g.goto(host.origin()+'/?regression');floats=g.locator('#rendered figure');expect(floats).to_have_count(3);g.evaluate('document.fonts.ready')
            measured=floats.evaluate_all("""fs=>fs.map(f=>{const caption=f.querySelector('figcaption'),other=[...f.children].find(e=>e!==caption&&e.getClientRects().length&&e.textContent.trim());const c=caption.getBoundingClientRect(),o=other.getBoundingClientRect();return {caption:caption.textContent,body:other.textContent.trim(),before:c.bottom<=o.top+.5,after:c.top>=o.bottom-.5};})""")
            assert [(r['body'],r['before'],r['after']) for r in measured]==[('Alphacell',False,True),('Betacell',True,False),('Figurebody',True,False)],measured
            assert g.evaluate('instantDebug.editor.state.doc.toString()')==src
            assert not any(c.startswith('tex-build') for c in g.evaluate('fixtureProbe.inspect().trace'))
            if opt.out:g.screenshot(path=str(opt.out),animations='disabled')
            print(json.dumps(measured));browser.close()
    finally:host.shutdown();host.server_close();service.join()
if __name__=='__main__':main()
