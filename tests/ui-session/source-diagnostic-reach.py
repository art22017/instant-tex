"""One gesture to a fresh PDF diagnostic, without selecting code or building again."""
import argparse
import json
import os
import re
import subprocess
import tempfile
import threading
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from serve import Host

SOURCE = r"""\documentclass{article}
\begin{document}
\section{Residuals}
This measured value sets the truncation error.
\[
r(h) = \notARealOperator{h^2} + r_0
\]
A separate paragraph follows.
\end{document}"""
ERROR = ('TeX error: main.tex:6: Undefined control sequence\n'
         'error: main.tex:6: Undefined control sequence\n'
         '! Undefined control sequence.\n'
         'l.6 r(h) = \\notARealOperator\n')


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--dist', type=Path, required=True)
    p.add_argument('--chromium', required=True)
    p.add_argument('--offline-runner', type=Path, help='tests/native-compile.rs CLI, with INSTANT_TEX_TEST_RESOURCES + XDG_CACHE_HOME')
    p.add_argument('--out', type=Path)
    args = p.parse_args()
    if args.out:
        args.out.mkdir(parents=True, exist_ok=True)
    host = Host(args.dist)
    host.bridge += ''';(()=>{const base=window.__TAURI__.core.invoke;
      window.__TAURI__.core.invoke=async(method,args)=>{
        if(args.command==='tex-info')return {available:true,source:'bundled'};
        if(args.command==='tex-build')throw Error(await window.runFixtureCompiler(args.value));
        return base(method,args);
      };})();'''
    service = threading.Thread(target=host.serve_forever, daemon=True)
    service.start()
    results = []
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=args.chromium, headless=True)
            for width, scheme, forced in [(800, 'light', 'none'), (900, 'dark', 'none'), (1440, 'dark', 'active')]:
                ctx = browser.new_context(viewport={'width': width, 'height': 652}, color_scheme=scheme,
                                          forced_colors=forced, reduced_motion='reduce')
                ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith((host.origin()+'/', 'data:', 'blob:')) else r.abort())
                calls = []

                def build(value):
                    calls.append(value)
                    assert not value['allowDownloads'] and value['text'] == SOURCE
                    if not args.offline_runner:
                        return ERROR
                    with tempfile.TemporaryDirectory(prefix='instant-diag-') as name:
                        f = Path(name)
                        (f/'main.tex').write_text(value['text'])
                        result = subprocess.run([str(args.offline_runner.resolve()), name], env=os.environ.copy(),
                                                timeout=35, capture_output=True, text=True, check=False)
                        log = result.stderr or result.stdout
                        assert result.returncode and 'Undefined control sequence' in log and not (f/'main.pdf').exists(), log
                        if args.out:
                            (args.out/f'actual-tectonic-{width}.log').write_text(log)
                        return log

                ctx.expose_function('runFixtureCompiler', build)
                seed = {'session': {'workspace': {'version': 1, 'active': 'test', 'recent': ['test', 'other'], 'tabs': [
                    {'id': 'test', 'name': 'diagnostic.tex', 'text': SOURCE, 'dirty': False, 'assets': {}},
                    {'id': 'other', 'name': 'appendix.tex', 'text': r'\section{Second file}', 'dirty': False, 'assets': {}}
                ]}}}
                ctx.add_init_script('Object.entries('+json.dumps(seed)+').forEach(([k,v])=>localStorage.setItem("instant-tex:disposable-host:1:"+k,JSON.stringify(v)));')
                page = ctx.new_page()
                errors = []
                page.on('pageerror', lambda e: errors.append(str(e)))
                page.goto(host.origin()+'/?regression')
                src = page.get_by_role('textbox', name='LaTeX source')
                panel = page.locator('#problems-panel')
                hit = page.locator('.cm-pdf-error-line')
                # The exact mapped row, not a generic panel tab or another diagnostic.
                error = panel.locator('[data-pdf-error-line="6"]')
                src.focus()
                page.keyboard.press('F5')
                expect(hit).to_have_text('6')
                expect(panel).to_be_hidden()
                expect(src).to_have_attribute('aria-keyshortcuts', 'Alt+6 Control+Shift+M Meta+Shift+M')
                assert len(calls) == 1
                src.focus()
                # Ordinary numbers never open the drawer. The source content
                # also remains an editor, not another activation target.
                page.locator('.cm-lineNumbers .cm-gutterElement').filter(has_text='4').last.click()
                expect(panel).to_be_hidden()
                src.focus()
                page.locator('.cm-pdf-error-token').click()
                expect(src).to_have_accessible_description('PDF error on this line. Press Alt+6 for details.')
                expect(panel).to_be_hidden()
                location = page.evaluate('()=>{const v=window.instantDebug.editor;return [v.state.selection.main.head,v.scrollDOM.scrollTop];}')
                hit.hover()
                expect(hit).to_have_attribute('title', 'Show PDF error on line 6 (Alt+6 from source)')
                expect(hit).to_have_css('cursor', 'pointer')
                if args.out:
                    page.locator('#toast').wait_for(state='hidden')
                    page.screenshot(path=str(args.out/f'confirmed-marked-line-{width}.png'), animations='disabled')
                # A drag started on the same number does not trigger click.
                b = hit.bounding_box()
                x, y = b['x']+8, b['y']+b['height']/2
                page.mouse.move(x, y); page.mouse.down(); page.mouse.move(x+12, y, steps=4); page.mouse.up()
                expect(panel).to_be_hidden()
                hit.click()
                expect(error).to_be_focused()
                expect(error).to_have_accessible_name(re.compile(r'Undefined control sequence.*Ln 6'))
                expect(panel.locator('#problems-view')).to_have_attribute('aria-selected', 'true')
                assert page.evaluate('()=>{const v=window.instantDebug.editor;return [v.state.selection.main.head,v.scrollDOM.scrollTop];}') == location
                assert len(calls) == 1
                if args.out:
                    page.mouse.move(width-22, 400)
                    page.screenshot(path=str(args.out/f'one-click-diagnostic-{width}.png'), animations='disabled')
                page.keyboard.press('Escape')
                expect(src).to_be_focused()
                expect(panel).to_be_hidden()
                page.keyboard.press('Alt+6')
                expect(error).to_be_focused()
                page.keyboard.press('Enter')
                expect(src).to_be_focused()
                assert page.evaluate('()=>window.instantDebug.editor.state.selection.main.head') == SOURCE.index(r'\notARealOperator')
                # A changed document and a different tab cannot resurrect the
                # prior highlight/shortcut or start another compile.
                page.keyboard.press('End'); page.keyboard.type(' ')
                expect(hit).to_have_count(0)
                expect(src).to_have_accessible_description('')
                expect(panel.get_by_text('Source or attachments changed since the last build.')).to_be_visible()
                page.get_by_role('tab', name='appendix.tex').click()
                expect(hit).to_have_count(0)
                expect(error).to_have_count(0)
                assert not errors and len(calls) == 1, (errors, calls)
                results.append(dict(width=width, scheme=scheme, forcedColors=forced, compiler='offline Tectonic' if args.offline_runner else 'fixture',
                                    exactRow=6, mouse=True, keyboard=True, dragIgnored=True, staleCleared=True))
                ctx.close()
            browser.close()
    finally:
        host.shutdown(); host.server_close(); service.join()
    print(json.dumps(results, indent=2))


if __name__ == '__main__':
    main()
