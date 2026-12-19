"""Exercise the startup shell in a real browser with held, failed, and absent IPC."""
import argparse
import json
from pathlib import Path
import threading

from playwright.sync_api import expect, sync_playwright
from serve import Host

PROBE = """() => {
  const h=document.querySelector('header.toolbar');
  const bg=id=>getComputedStyle(document.getElementById(id)).backgroundColor;
  return {ready:h.classList.contains('it-shell'), header:getComputedStyle(h).visibility,
    height:h.getBoundingClientRect().height, surfaces:[getComputedStyle(document.querySelector('.source-panel')).backgroundColor,bg('preview-scroll')],
    divider:getComputedStyle(document.getElementById('divider')).visibility,
    theme:document.documentElement.dataset.theme??null};
}"""
INTERCEPT = """(() => {
  const audit={requested:false,release:null,calls:[]};window.__coldAudit=audit;
  const gate=new Promise(r=>audit.release=r);let bridge;
  Object.defineProperty(window,'__TAURI__',{get:()=>bridge,set(native){
    const invoke=native.core.invoke;
    native.core.invoke=async (kind,args)=>{
      audit.calls.push(args?.command);
      if(args?.command==='appearance-load'&&__HOLD__){audit.requested=true;await gate;}
      if(__FAIL__)throw new Error('Native IPC unavailable in this test: '+args?.command);
      return invoke(kind,args);
    };
    bridge=native;
  }});
})();"""


def start_host(dist, fixture):
    host = Host(dist)
    if not fixture:
        host.entry = (dist / 'index.html').read_bytes()
    worker = threading.Thread(target=host.serve_forever, daemon=True)
    worker.start()
    return host, worker


def initialized(page):
    expect(page.get_by_role('button', name='Main menu', exact=True)).to_be_visible(timeout=5000)
    expect(page.get_by_role('tab', name='Instant', exact=True)).to_be_visible()
    expect(page.locator('.cm-content')).to_be_visible()
    expect(page.locator('#ai-toggle')).to_be_hidden()
    d = page.evaluate(PROBE)
    assert d['ready'] and d['header'] == 'visible' and d['height'] == 50 and d['divider'] == 'visible', d
    assert d['surfaces'][0] == d['surfaces'][1], d
    page.get_by_role('button', name='Main menu', exact=True).click()
    expect(page.get_by_role('menuitem', name='Appearance…', exact=True)).to_be_visible()
    page.keyboard.press('Escape')
    return d


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--dist', type=Path, required=True)
    p.add_argument('--chromium', required=True)
    p.add_argument('--out', type=Path)
    args = p.parse_args()
    if args.out:
        args.out.mkdir(parents=True, exist_ok=True)
    fixture, fixed_thread = start_host(args.dist, True)
    bare, bare_thread = start_host(args.dist, False)
    results = []
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=args.chromium, headless=True)
            for mode in ('light', 'dark'):
                for path in ('held', 'offline', 'bare'):
                    context = browser.new_context(color_scheme=mode, viewport={'width': 900, 'height': 700})
                    if path != 'bare':
                        context.add_init_script(INTERCEPT.replace('__HOLD__', str(path == 'held').lower()).replace('__FAIL__', str(path == 'offline').lower()))
                    page = context.new_page()
                    errors = []
                    page.on('pageerror', lambda error: errors.append(str(error)))
                    page.goto((bare if path == 'bare' else fixture).origin() + '/?regression')
                    opening = None
                    if path == 'held':
                        page.wait_for_function('() => window.__coldAudit.requested')
                        opening = page.evaluate(PROBE)
                        assert opening == {'ready': False, 'header': 'hidden', 'height': 50, 'surfaces': opening['surfaces'], 'divider': 'hidden', 'theme': None}, opening
                        assert opening['surfaces'][0] == opening['surfaces'][1], opening
                        expect(page.locator('#new')).to_be_hidden()
                        expect(page.locator('#ai-toggle')).to_be_hidden()
                        if args.out:
                            page.screenshot(path=str(args.out / f'{mode}-held-boot.png'))
                        page.evaluate('() => window.__coldAudit.release()')
                    after = initialized(page)
                    assert after['theme'] == mode, (path, mode, after)
                    if path == 'offline':
                        assert {'appearance-load', 'workspace-load', 'dictionary-load'} <= set(page.evaluate('window.__coldAudit.calls'))
                        # The existing fire-and-forget dirty notification can
                        # reject during a full transport outage. It does not
                        # prevent the top bar and editor from becoming usable.
                        assert set(errors) <= {'Native IPC unavailable in this test: dirty'}, errors
                    else:
                        assert not errors, errors
                    if path == 'bare':
                        page.get_by_role('tab', name='PDF', exact=True).click()
                        expect(page.get_by_text('PDF compilation requires the desktop app', exact=True)).to_be_visible()
                        page.get_by_role('tab', name='Instant', exact=True).click()
                        expect(page.locator('#preview-scroll')).to_be_visible()
                    if args.out:
                        page.screenshot(path=str(args.out / f'{mode}-{path}-settled.png'))
                    results.append({'theme': mode, 'path': path, 'opening': opening, 'settled': after, 'pageErrors': errors})
                    context.close()
            context = browser.new_context(java_script_enabled=False, viewport={'width': 800, 'height': 650})
            page = context.new_page()
            page.goto(bare.origin())
            # Playwright's text selector deliberately skips noscript subtrees.
            fallback = page.locator('noscript .it-script-required')
            expect(fallback).to_be_visible()
            expect(fallback).to_contain_text('Instant TeX needs JavaScript.')
            cdp = context.new_cdp_session(page)
            ax = cdp.send('Accessibility.getFullAXTree')['nodes']
            assert any(not item['ignored'] and 'Instant TeX needs JavaScript.' in item.get('name', {}).get('value', '') for item in ax), ax
            expect(page.locator('#new')).to_be_hidden()
            expect(page.locator('#ai-toggle')).to_be_hidden()
            if args.out:
                page.screenshot(path=str(args.out / 'scripting-disabled.png'))
            results.append({'noJs': fallback.text_content()})
            browser.close()
    finally:
        for host, worker in ((fixture, fixed_thread), (bare, bare_thread)):
            host.shutdown()
            host.server_close()
            worker.join()
    print(json.dumps(results, indent=2))


if __name__ == '__main__':
    main()
