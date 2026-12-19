// Real built frontend; simulated desktop window API only in the compact-window case.
// npm run build && CHROMIUM_EXECUTABLE=/path/to/chromium node tests/toolbar-icons.browser.mjs
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {preview} from 'vite';

const require = createRequire(process.env.PLAYWRIGHT_RESOLVE_FROM || import.meta.url);
const {chromium}=require('playwright');
let axePath;try {axePath=require.resolve('axe-core/axe.min.js');} catch {/* optional */}
const shots=process.env.INSTANT_TEX_TOOLBAR_SCREENSHOTS;
if (shots) await mkdir(shots,{recursive:true});
const server=await preview({preview:{host:'127.0.0.1',port:0,strictPort:false},logLevel:'error'});
const origin='http://127.0.0.1:'+server.httpServer.address().port;
const checks=[];
let browser;
try {
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,headless:true,args:['--disable-dev-shm-usage']});
  async function page(options={},mock=false) {
    const context=await browser.newContext({viewport:{width:1280,height:820},reducedMotion:'reduce',colorScheme:'light',...options});
    if (mock) await context.addInitScript(()=>{
      let decorated=true,maximized=false;
      const fixture={
        label:'main',calls:[],isDecorated:async()=>decorated,isMaximized:async()=>maximized,isFullscreen:async()=>false,
        setDecorations:async value=>{decorated=value;fixture.calls.push(['setDecorations',value]);},
        startDragging:async()=>fixture.calls.push(['drag']),
        startResizeDragging:async dir=>fixture.calls.push(['resize',dir]),
        minimize:async()=>fixture.calls.push(['minimize']),
        toggleMaximize:async()=>{maximized=!maximized;fixture.calls.push(['toggleMaximize']);},
        close:async()=>fixture.calls.push(['close']),
      };
      window.__TAURI__={window:{getCurrentWindow:()=>fixture}};
      window.testWindowCalls=fixture.calls;
    });
    const tab=await context.newPage(),errors=[];
    tab.on('pageerror',e=>errors.push(e.message));
    tab.setDefaultTimeout(5000);
    await tab.goto(origin);
    await tab.locator('#it-file-toggle').waitFor();
    await tab.evaluate(()=>document.fonts.ready);
    return {tab,errors};
  }

  async function checkIcon(button, name, visible=true) {
    const svg=button.locator('svg.lucide-'+name).first();
    await svg.waitFor({state:visible?'visible':'attached'});
    assert.equal(await svg.getAttribute('aria-hidden'),'true');
    assert.equal(await svg.getAttribute('focusable'),'false');
    assert.equal(await svg.getAttribute('viewBox'),'0 0 24 24');
    assert.equal(await svg.getAttribute('stroke'),'currentColor');
    assert.equal(await svg.getAttribute('fill'),'none');
    assert.ok(await svg.locator('path,rect,line,polyline,circle').count()>0);
    if (visible) assert.ok((await svg.boundingBox())?.width>0);
    if (!visible) assert.equal(await svg.evaluate(el=>getComputedStyle(el).visibility),'hidden');
  }
  async function documentFor(tab,id) {
    await tab.getByRole('button',{name:'New document',exact:true}).click();
    await tab.locator(`#template-dialog button[data-template="${id}"]`).click();
    await tab.locator('#rendered .katex').first().waitFor();
    await tab.evaluate(()=>document.fonts.ready);
  }
  async function screenshot(tab,label) {
    if(shots)await tab.screenshot({path:path.join(shots,label+'.png'),animations:'disabled'});
  }
  async function active(tab) {return tab.evaluate(()=>document.activeElement.id);}
  const {tab,errors}=await page();
  const file=tab.getByRole('button',{name:'Main menu'});
  const newTab=tab.getByRole('button',{name:'New document',exact:true});
  await checkIcon(file,'appMenu');await checkIcon(newTab,'plus');
  assert.equal(await newTab.innerText(),'');
  await checkIcon(tab.locator('.tab-close').first(),'close');
  assert.ok((await tab.locator('.tab-close').first().getAttribute('aria-label')).startsWith('Close '));
  assert.equal(await tab.locator('#it-window-actions').isVisible(),false);
  checks.push('Browser uses original platform frame; toolbar and tab SVGs keep named controls');
  await documentFor(tab,'geometry');
  assert.match(await tab.locator('#rendered').innerText(),/Локальная геометрия кривой/);
  assert.ok(await tab.locator('#rendered .katex').count()>=4);
  await screenshot(tab,'instant-tex-svg-toolbar-browser');
  await file.focus();await tab.keyboard.press('F10');
  const fileMenu=tab.locator('#it-file-menu');
  for(const [section,items] of [
    [null,[['New document…','new'],['Open file…','open'],['Save','save'],['Save as…','saveAs'],
      ['Open an example','example'],['Appearance…','appearance'],['Editor guide','help']]],
    ['insert',[['Figure…','image'],['Bibliography…','read']]],
    ['navigate',[['Go to document body','bodyJump']]],
    ['tools',[['Ask about the document…','assistant']]]
  ]){
    if(section)await fileMenu.locator('[data-menu-open="'+section+'"]').click();
    for(const [label,icon] of items){
      const row=fileMenu.getByRole('menuitem',{name:label,exact:true});
      await checkIcon(row,icon);assert.equal(await row.getAttribute('data-label'),label);
    }
    if(section)await fileMenu.locator('[data-menu-open="'+section+'"][aria-expanded=true]').click();
  }
  await tab.keyboard.press('Home');
  assert.equal(await tab.evaluate(()=>document.activeElement.dataset.shellCommand),'new');
  await tab.keyboard.press('ArrowDown');
  assert.equal(await tab.evaluate(()=>document.activeElement.dataset.shellCommand),'open');
  await tab.keyboard.press('Home');
  await screenshot(tab,'instant-tex-svg-file-menu-browser');
  await tab.keyboard.press('Escape');
  assert.equal(await fileMenu.isVisible(),false);
  assert.equal(await active(tab),'it-file-toggle');
  checks.push('File, document-body and optional assistant menu commands have SVG + localized accessible names, F10 / ArrowDown / Home / Escape');

  const exportButton=tab.getByRole('button',{name:'PDF build options',exact:true});
  assert.equal((await exportButton.innerText()).trim(),'');
  const typeset=tab.getByRole('button',{name:'Compile PDF',exact:true});
  await checkIcon(typeset,'typeset'); await typeset.click();
  // A local build is not a request for the options dialog. The browser-only
  // fixture has no native compiler; it must not claim a ready PDF, either.
  assert.equal(await tab.locator('#compile-dialog').isVisible(),false);
  assert.notEqual(await tab.locator('#compile-open').getAttribute('data-pdf-state'),'ready');
  await checkIcon(exportButton,'chevron');
  await exportButton.click();
  const exportMenu=tab.locator('#export-options');
  const compiled=exportMenu.getByRole('group',{name:'Compiled PDF',exact:true});
  assert.equal(await exportMenu.locator('.instant-export-group').count(),0);
  await checkIcon(compiled.getByRole('menuitem',{name:'PDF build details',exact:true}),'pdf');
  // No native export bridge here: supported routes are covered by the
  // Windows-capabilities browser suite; never advertise them on this host.
  assert.ok(await tab.locator('[data-menu-open=preview-export]').isHidden());
  for(const [id,glyph] of [['pdf','print'],['png','image'],['copy-image','copy']]){
    const row=tab.locator('#it-menu-preview-export #'+id);assert.ok(await row.isDisabled());
    assert.equal(await row.locator('svg.lucide-'+glyph).count(),1);
  }
  await tab.keyboard.press('Escape');
  assert.equal(await active(tab),'export-toggle');
  await tab.keyboard.press('F1');
  assert.match(await tab.locator('#help-dialog').innerText(),/F10 or Alt\+F\s+Open the main menu\./i);
  await tab.keyboard.press('Escape');
  assert.equal(errors.length,0,errors.join('\n'));
  checks.push('Export has visual icons; keyboard directions remain clear English text');

  const compact=await page({viewport:{width:1080,height:760},colorScheme:'dark'},true);
  const native=compact.tab;
  await native.locator('.it-compact-frame').waitFor();
  await documentFor(native,'analysis');
  assert.match((await native.locator('#rendered annotation').allTextContents()).join(' '),/\\to/);
  await native.getByRole('button',{name:'Main menu',exact:true}).click();
  await native.getByRole('menuitem',{name:'Appearance…',exact:true}).click();
  await native.locator('#theme-preset').selectOption('midnight',{force:true});
  await native.getByRole('button',{name:'Close appearance settings',exact:true}).click();
  assert.equal(await native.locator('html').getAttribute('data-theme'),'dark');
  const min=native.getByRole('button',{name:'Minimize window',exact:true});
  const max=native.getByRole('button',{name:'Maximize window',exact:true});
  const close=native.getByRole('button',{name:'Close window',exact:true});
  await checkIcon(min,'minus');await checkIcon(max,'windowMaximize');await checkIcon(close,'close');
  await max.click();
  const restore=native.getByRole('button',{name:'Restore window',exact:true});
  await checkIcon(restore,'windowRestore');
  await restore.click();await checkIcon(max,'windowMaximize');
  await min.click();await close.click();
  assert.equal(await native.evaluate(()=>window.testWindowCalls.filter(c=>c[0]==='minimize').length),1);
  assert.equal(await native.evaluate(()=>window.testWindowCalls.filter(c=>c[0]==='close').length),1);
  await native.getByRole('button',{name:'Main menu'}).click();
  assert.equal(await native.locator('#it-file-menu #it-use-system-frame').count(),0);
  await screenshot(native,'instant-tex-svg-compact-window-ipc-fixture');
  await native.getByRole('menuitem',{name:'Appearance…',exact:true}).click();
  const windowCategory=native.locator('#appearance-options').getByRole('tab',{name:'Window',exact:true});if(await windowCategory.isVisible())await windowCategory.click();
  await native.locator('#appearance-material summary').click();
  const system=native.getByRole('checkbox',{name:'Use system window frame',exact:true});
  assert.equal(await system.isChecked(),false);
  await system.press('Space');
  await native.locator('#it-window-actions').waitFor({state:'hidden'});
  assert.equal(await system.isChecked(),true);
  await native.keyboard.press('Escape');
  await native.getByRole('button',{name:'Main menu'}).click();
  if (axePath) {
    await native.route('**/__toolbar-qa/axe.js',route=>route.fulfill({path:axePath,contentType:'text/javascript'}));
    await native.addScriptTag({url:origin+'/__toolbar-qa/axe.js'});
    const violations=await native.evaluate(async ()=>(await window.axe.run(['header.toolbar','#it-file-menu'],{
      runOnly:{type:'rule',values:['button-name','aria-command-name','aria-hidden-focus','aria-allowed-attr','aria-required-attr']},
    })).violations.map(v=>v.id));
    assert.deepEqual(violations,[]);
    checks.push('Targeted axe checks for button and menu names, hidden focus and ARIA states');
  }
  await native.keyboard.press('Escape');
  assert.equal(await active(native),'it-file-toggle');
  assert.equal(compact.errors.length,0,compact.errors.join('\n'));
  checks.push('Window API fixture: min/max/restore SVG, native-only Appearance frame preference, Escape restores focus');
  console.log(JSON.stringify({mode:'built frontend, browser plus synthetic window API (not native desktop)',checks,shots:!!shots},null,2));
} finally {
  await browser?.close();
  await new Promise(resolve=>server.httpServer.close(resolve));
}
