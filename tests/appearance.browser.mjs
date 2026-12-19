// Optional, real frontend smoke. Build first. Install Playwright + Chromium in
// your testing environment, then run: node tests/appearance.browser.mjs
// PLAYWRIGHT_RESOLVE_FROM=/path/to/testing/package.json and CHROMIUM_PATH can
// point to an existing test installation; PLAYWRIGHT_MODULE can be an already
// installed driver entry. axe-core is used when installed.
// The small synthetic IPC bridge stands in only for desktop commands. This
// does not assert that a native WebView, OS colours or installation succeeded.
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {contrast} from '../src/appearance.js';
const require = createRequire(process.env.PLAYWRIGHT_RESOLVE_FROM || import.meta.url);
const {chromium} = process.env.PLAYWRIGHT_MODULE ? await import(process.env.PLAYWRIGHT_MODULE) : require('playwright');
let axePath;
try { axePath = require.resolve('axe-core/axe.min.js'); } catch {}
const root = fileURLToPath(new URL('../dist/', import.meta.url));
await fs.access(path.join(root, 'index.html'));
const mime = {'.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.png':'image/png',
  '.svg':'image/svg+xml', '.woff2':'font/woff2', '.woff':'font/woff', '.ttf':'font/ttf'};
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    let file = path.join(root, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname));
    if (!file.startsWith(root)) throw Error('outside fixture');
    if (url.pathname === '/__qa/axe.js' && axePath) file = axePath;
    res.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
    res.end(await fs.readFile(file));
  } catch { res.statusCode = 404; res.end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
let browser;
try {
  browser = await chromium.launch({headless:true, ...(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {})});
  const context = await browser.newContext({viewport:{width:1280,height:800}, colorScheme:'light',reducedMotion:'no-preference'});
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => errors.push(error.message));
  await context.addInitScript(() => {
    const fixture = String.raw`\section{Проверка}
Формула: \(x^2+y^2\).
`;
    window.exportBridge = {getPayload:async () => '<p>Проверка экспорта</p>'};
    if (!localStorage.getItem('fixture-appearance')) localStorage.setItem('fixture-appearance',
      JSON.stringify({instantAppearance:'ink',softenPdf:false}));
    window.__TAURI__ = {event:{listen:async () => () => {}},core:{invoke:async (_type, {command,value}) => {
      if (command === 'workspace-load') return {version:1,active:'one',recent:['one','two'],tabs:[
        {id:'one',name:'пример.tex',text:fixture,dirty:false,assets:{}},
        {id:'two',name:'второй.tex',text:fixture+'\\nВторой.',dirty:false,assets:{}}]};
      if (command === 'appearance-load') return JSON.parse(localStorage.getItem('fixture-appearance') || '{}');
      if (command === 'appearance-save') { localStorage.setItem('fixture-appearance',JSON.stringify(value)); return null; }
      if (command === 'window-theme') { window.lastAppearanceCaption=value;return null; }
      if (command === 'dictionary-load' || command === 'chats-load') return [];
      if (command === 'autocomplete-status') return {phase:'off',present:false,device:'cpu',maxTokens:32};
      if (command === 'ai-config') return {workEnabled:false};
      return null;
    }}};
  });
  const origin='http://127.0.0.1:'+server.address().port;
  const initial = async () => { await page.goto(origin);await page.locator('#rendered .katex').first().waitFor();
    await page.locator('.tab-label').filter({hasText:'пример.tex'}).waitFor(); await page.evaluate(() => document.fonts.ready); };
  const open = async () => { if (!(await page.locator('#appearance-options').isVisible())) {
    await page.locator('#it-file-toggle').click();await page.locator('[data-shell-command="appearance-toggle"]').click();
  } };
  const category = async name=>{const target=page.locator('#appearance-options').getByRole('tab',{name,exact:true});if(await target.isVisible())await target.click();};
  const set = (id,value) => page.selectOption('#'+id,value,{force:true});
  const scheme = page.getByRole('combobox',{name:'Color scheme',exact:true});
  const rootData = prop => page.locator('html').getAttribute('data-'+prop);
  const value = key => page.evaluate(k => JSON.parse(localStorage.getItem('fixture-appearance')||'{}')[k],key);
  const cssVar = (selector, prop) => page.locator(selector).evaluate((node,p) => getComputedStyle(node).getPropertyValue(p).trim(),prop);
  const assertSameDesk = async () => {
    const expected=await cssVar('.source-panel','background-color');
    assert.equal(await cssVar('#preview-scroll','background-color'),expected);
    assert.equal(await cssVar('.cm-gutters','background-color'),expected);
    assert.equal(await cssVar(':root','--code'),await cssVar(':root','--page'));
    assert.equal(await cssVar(':root','--code'),await cssVar('#preview-scroll','--instant-paper'));
    assert.equal(await cssVar('.cm-content','color'),await cssVar('#rendered','color'));
  };
  const change = async (selector, value) => {
    await page.locator(selector).evaluate((el,v) => {
      el.value=String(v);
      el.dispatchEvent(new Event('input',{bubbles:true}));
      el.dispatchEvent(new Event('change',{bubbles:true}));
    },value);
  };
  await initial();
  const formula = () => page.locator('#rendered .katex').first().evaluate(el => getComputedStyle(el).fontFamily);
  const formulaBase = await formula();
  assert.equal(await rootData('appearance'),'system');
  await assertSameDesk();
  assert.equal(await rootData('instant-appearance'),null);
  assert.equal(await rootData('pdf-paper'),null);
  const firstPreferences=await page.evaluate(()=>localStorage.getItem('fixture-appearance'));
  await open();
  assert.ok(await page.locator('#appearance-options').isVisible());
  assert.equal(await page.locator('#theme-preset option').count(),12);
  assert.equal(await page.locator('#instant-appearance, #appearance-pdf-glare, [data-palette=page]').count(),0);
  assert.equal(await page.locator('#appearance-heading').evaluate(e=>e===document.activeElement),true);
  assert.equal(await page.locator('#theme-preset').isVisible(),false);
  await scheme.focus();await page.keyboard.press('ArrowDown');
  await page.getByRole('listbox',{name:'Color scheme',exact:true}).waitFor();
  await page.keyboard.press('ArrowDown');
  assert.equal(await rootData('appearance'),'system','an arrow on the closed picker does not choose a theme');
  assert.equal(await page.evaluate(()=>localStorage.getItem('fixture-appearance')),firstPreferences);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#appearance-options').isVisible(),true,'first Escape closes only the choice list');
  await scheme.click();
  await page.getByRole('option',{name:'Dark',exact:true}).click();
  assert.equal(await scheme.getAttribute('aria-expanded'),'true','pointer changes support direct side-by-side comparison');
  await scheme.press('Escape');
  assert.equal(await rootData('appearance'),'neutralDark','committing the actual option applies it');
  assert.equal(await page.locator('#appearance-material').getAttribute('open'),null);
  assert.equal(await page.locator('#appearance-frost').isVisible(),false);
  assert.equal(await page.locator('.appearance-typesample').count(),0);
  for (const theme of ['neutralLight','light','amber','ocean','lavender','neutralDark','dark','graphite','midnight','plum']) {
    await set('theme-preset',theme); assert.equal(await rootData('appearance'),theme);
    assert.equal(await rootData('theme'),['neutralDark','dark','midnight','graphite','plum'].includes(theme)?'dark':'light');
    await assertSameDesk();
  }
  assert.equal(await value('instantAppearance'),undefined);
  assert.equal(await value('softenPdf'),undefined);
  await set('theme-preset','midnight');await set('editor-font','classic');await set('preview-font','sans');
  assert.match(await cssVar('.cm-scroller','font-family'),/Courier/);
  assert.match(await cssVar('#paper','font-family'),/system-ui/);
  assert.equal(await formula(),formulaBase);
  await category('Type');await page.locator('#editor-size').fill('23');await page.locator('#editor-size').press('Tab');
  await page.locator('#preview-size').fill('27');await page.locator('#preview-size').press('Tab');
  assert.equal(await cssVar('.cm-editor','font-size'),'23px');assert.equal(await cssVar('#paper','font-size'),'27px');
  const plusSource=page.getByRole('button',{name:'Increase Source font size',exact:true});
  const minusSource=page.getByRole('button',{name:'Decrease Source font size',exact:true});
  const plusInstant=page.getByRole('button',{name:'Increase Instant font size',exact:true});
  const minusInstant=page.getByRole('button',{name:'Decrease Instant font size',exact:true});
  await plusSource.click();assert.equal(await cssVar('.cm-editor','font-size'),'24px');
  await minusSource.press('Space');assert.equal(await cssVar('.cm-editor','font-size'),'23px');
  await plusInstant.press('Enter');assert.equal(await cssVar('#paper','font-size'),'28px');
  await minusInstant.click();assert.equal(await cssVar('#paper','font-size'),'27px');
  await page.locator('#editor-size').press('ArrowUp');assert.equal(await cssVar('.cm-editor','font-size'),'24px');
  await page.locator('#editor-size').press('ArrowDown');await page.locator('#editor-size').press('Tab');
  assert.equal(await value('editorSize'),23);assert.equal(await value('previewSize'),27);
  await page.locator('#editor-size').fill('40');await page.locator('#editor-size').press('Tab');
  assert.equal(await plusSource.getAttribute('aria-disabled'),'true');
  await plusSource.press('Enter');assert.equal(await value('editorSize'),40);
  await minusSource.click();assert.equal(await value('editorSize'),39);
  await page.locator('#editor-size').fill('23');await page.locator('#editor-size').press('Tab');
  assert.ok(Math.abs((await plusSource.boundingBox()).width-24)<1);
  await category('Window');const disclosure=page.locator('#appearance-material summary'), chevron=disclosure.locator('svg.lucide-chevron');
  const beforeDisclosure=await page.evaluate(()=>localStorage.getItem('fixture-appearance'));
  assert.equal(await chevron.evaluate(el=>getComputedStyle(el).transform),'none');
  await disclosure.press('Enter');assert.ok(await page.locator('#appearance-frost').isVisible());
  assert.notEqual(await chevron.evaluate(el=>getComputedStyle(el).transform),'none');
  assert.equal(await page.evaluate(()=>localStorage.getItem('fixture-appearance')),beforeDisclosure);
  for (const [selector,v] of [['#editor-weight',480],['#appearance-grain',0],['#appearance-frost',0]]) await change(selector,v);
  const glass = () => page.locator('#it-workbench-glass').evaluate(node => {
    const optics=getComputedStyle(node.firstElementChild), grain=getComputedStyle(node,'::after');
    const layers=[getComputedStyle(node),getComputedStyle(node,'::before'),optics,grain];
    if(layers.some(layer=>layer.backgroundColor!=='rgba(0, 0, 0, 0)'))throw Error('The glass must not paint a tint.');
    return {active:document.documentElement.classList.contains('it-native-glass'),visible:node.getClientRects().length>0,
      blur:optics.backdropFilter||optics.webkitBackdropFilter,grain:Number(grain.opacity)};
  });
  const solid=await glass();
  assert.ok(!solid.active&&!solid.visible);assert.equal(solid.grain,0);
  await change('#appearance-frost',100);await change('#appearance-grain',100);
  const frosted=await glass();
  assert.ok(frosted.active&&frosted.visible);assert.match(frosted.blur,/^blur\(45px\)$/);
  assert.ok(frosted.grain>0&&frosted.grain<1,'grain must not block the actual backdrop');
  await page.locator('#appearance-material summary').click();
  await category('Display');await set('theme-preset','custom');await change('[data-palette=accent]','#a5dbba');
  await set('theme-preset','amber');await set('theme-preset','custom');
  assert.equal(await page.locator('[data-palette=accent]').inputValue(),'#a5dbba');
  await change('[data-palette=code]','#232323');
  const code=await page.locator('[data-palette=code]').inputValue();
  await assertSameDesk();
  const ink=await page.locator('[data-palette=ink]').inputValue();
  await change('[data-palette=ink]',code);assert.equal(await page.locator('#appearance-contrast').isVisible(),true);
  await change('[data-palette=ink]',ink);assert.equal(await page.locator('#appearance-contrast').isVisible(),false);
  const asHex=value=>'#'+value.match(/\d+/g).slice(0,3).map(n=>Number(n).toString(16).padStart(2,'0')).join('');
  await change('[data-palette=surface]','#f0f0ef');
  const verifySafe=async paper=>{
    await assertSameDesk();
    const desk=asHex(await cssVar('#preview-scroll','background-color'));
    const panel=asHex(await cssVar('#appearance-options','background-color'));
    assert.equal(desk,paper);assert.equal(panel,'#f0f0ef');
    assert.ok(contrast(asHex(await cssVar('.cm-content','color')),desk)>=4.5);
    assert.ok(contrast(asHex(await cssVar('#appearance-options label[for="theme-preset"]','color')),panel)>=4.5);
    const field=asHex(await scheme.evaluate(el=>getComputedStyle(el).backgroundColor));
    assert.ok(contrast(asHex(await scheme.evaluate(el=>getComputedStyle(el).color)),field)>=4.5);
    const caption=await page.evaluate(()=>window.lastAppearanceCaption);
    assert.equal(caption.caption,panel);assert.ok(contrast(caption.text,caption.caption)>=4.5,caption);
    assert.equal(await page.locator('[data-palette=ink]').inputValue(),ink,'fallback never re-paints requested input value');
    assert.equal(await page.locator('[data-palette=accent]').inputValue(),'#a5dbba');
    assert.equal(await page.locator('#appearance-contrast').isVisible(),true);
    const raw=await value('customPalette');
    assert.equal(raw.code,paper);assert.equal(raw.ink,ink);assert.equal(raw.accent,'#a5dbba');
  };
  await change('[data-palette=code]','#eeedeb');await verifySafe('#eeedeb');
  await change('[data-palette=code]',code);await verifySafe(code);
  assert.equal(await value('theme'),'custom');
  await page.locator('#appearance-close').click();
  assert.equal(await page.locator('#it-file-toggle').evaluate(e=>e===document.activeElement),true);
  await page.locator('.tab-label').filter({hasText:'второй.tex'}).click();
  assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
  // The pane supplies the common background; CodeMirror stays transparent.
  assert.equal(await cssVar('.cm-editor','background-color'),'rgba(0, 0, 0, 0)');
  const codeRGB=code.slice(1).match(/../g).map(pair=>Number.parseInt(pair,16)).join(', ');
  assert.equal(await cssVar('.source-panel','background-color'),'rgb('+codeRGB+')');
  assert.match(await cssVar('.cm-scroller','font-family'),/Courier/);
  const outputMenu=page.locator('#it-output-actions-toggle');
  if(!(await page.locator('#it-output-actions').isVisible()) && await outputMenu.isVisible())await outputMenu.click();
  await page.locator('#it-output-actions').getByRole('button',{name:'Zoom in',exact:true}).click();assert.equal(await page.locator('#zoom-label').textContent(),'110%');
  if(await outputMenu.count() && await outputMenu.getAttribute('aria-expanded')==='true')await page.keyboard.press('Escape');
  await initial();await open();
  assert.equal(await page.locator('#theme-preset').inputValue(),'custom');
  assert.equal(await page.locator('#preview-font').inputValue(),'sans');
  assert.equal(await page.locator('#editor-size').inputValue(),'23');assert.equal(await page.locator('#editor-weight').inputValue(),'480');
  assert.equal(await page.locator('#appearance-grain').inputValue(),'100');
  assert.equal(await page.locator('#appearance-material').getAttribute('open'),null,'material starts collapsed after reopening the app');
  assert.equal(await page.locator('#zoom-label').textContent(),'110%');
  await assertSameDesk();
  await set('theme-preset','system');
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});
  await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark' && document.documentElement.dataset.motion==='reduced');
  await page.emulateMedia({colorScheme:'light',reducedMotion:'no-preference'});
  await page.waitForFunction(()=>document.documentElement.dataset.theme==='light' && document.documentElement.dataset.motion==='normal');
  await set('appearance-motion','reduced');assert.equal(await rootData('motion'),'reduced');
  assert.equal(await cssVar(':root','--motion-ms'),'0ms');
  // The trigger, not a now-hidden field or document.body, receives focus
  // after F1 is opened from within the appearance popover.
  for (const [width,height] of [[800,600],[1280,800],[1440,900]]) {
    await page.setViewportSize({width,height});await open();await scheme.focus();
    await page.keyboard.press('F1');
    await page.getByRole('dialog',{name:'Editor guide'}).waitFor();
    assert.equal(await page.locator('#appearance-options').isVisible(),false);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#it-file-toggle').evaluate(e=>e===document.activeElement),true,'F1/Escape focus at '+width);
  }
  await open();await scheme.focus();await page.keyboard.press('Control+n');
  await page.getByRole('dialog',{name:'New document'}).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#it-file-toggle').evaluate(e=>e===document.activeElement),true);
  await page.locator('#it-file-toggle').click();await page.locator('#it-file-menu').waitFor({state:'visible'});
  await page.keyboard.press('F1');await page.getByRole('dialog',{name:'Editor guide'}).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#it-file-toggle').evaluate(e=>e===document.activeElement),true);
  await open();await set('theme-preset','custom');
  for (const [width,height] of [[1440,900],[800,600],[390,410]]) {
    await page.setViewportSize({width,height});const rect=await page.locator('#appearance-options').boundingBox();
    assert.ok(rect.x >= 0 && rect.x+rect.width <= width && rect.y >= 0 && rect.y+rect.height <= height+1,JSON.stringify({width,height,rect}));
    const hasOverflow=await page.locator('#appearance-options').evaluate(el=>el.scrollWidth>el.clientWidth+1);
    assert.equal(hasOverflow,false,'horizontal clipping at '+width);
  }
  await page.setViewportSize({width:1280,height:800});await set('theme-preset','midnight');
  let axeRuns=0;
  if (axePath) {
    await page.addScriptTag({url:'/__qa/axe.js'});
    for (const theme of ['light','midnight','custom']) {
      await set('theme-preset',theme);
      const violations=await page.evaluate(async()=>{
        const r=await window.axe.run(document.querySelector('#appearance-options'),{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}});
        return r.violations.map(x=>({id:x.id,impact:x.impact,targets:x.nodes.map(n=>n.target)}));
      });
      assert.deepEqual(violations,[],theme+' appearance panel axe');axeRuns++;
    }
  }
  await page.locator('#appearance-reset').click();
  assert.equal(await rootData('appearance'),'system');assert.equal(await page.locator('#editor-size').inputValue(),'14');
  assert.equal(await page.locator('#zoom-label').textContent(),'100%');assert.equal(await value('customPalette').then(x=>x.accent),'#a5dbba');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#appearance-options').isVisible(),false);
  assert.equal(await page.locator('#it-file-toggle').evaluate(e=>e===document.activeElement),true);
  await open();
  // A non-modal dock leaves the live source usable, rather than treating
  // a click on the document as a click outside a floating popover.
  const exposed=page.locator('.cm-line').first(),box=await exposed.boundingBox();
  await exposed.click({position:{x:box.width-8,y:box.height/2}});
  assert.equal(await page.locator('#appearance-options').isVisible(),true);
  await category('Window');await page.locator('#appearance-material summary').focus();await page.keyboard.press('Tab');
  assert.equal(await page.locator('#appearance-reset').evaluate(e=>e===document.activeElement),true);await page.keyboard.press('Tab');
  assert.equal(await page.locator('#appearance-options').isVisible(),false,'Tab exits after the collapsed disclosure');
  assert.notEqual(await page.evaluate(()=>document.activeElement?.tagName),'BODY');
  await open();await category('Window');await page.locator('#appearance-material summary').press('Enter');
  await page.locator('#appearance-grain').focus();await page.keyboard.press('Tab');
  assert.equal(await page.locator('#appearance-reset').evaluate(e=>e===document.activeElement),true);await page.keyboard.press('Tab');
  assert.equal(await page.locator('#appearance-options').isVisible(),false,'Tab exits after the last expanded range');
  assert.notEqual(await page.evaluate(()=>document.activeElement?.tagName),'BODY');
  if (axePath) {
    await page.locator('#tab-new').click();await page.locator('#template-dialog').waitFor({state:'visible'});
    const violations=await page.evaluate(async()=>{
      const result=await window.axe.run(document.querySelector('#template-dialog'),{runOnly:['color-contrast']});
      return result.violations.map(v=>({id:v.id,targets:v.nodes.map(n=>n.target)}));
    });
    assert.deepEqual(violations,[],'all template descriptions must retain 4.5:1 contrast');axeRuns++;
    await page.keyboard.press('Escape');
  }
  const exportPage=await context.newPage();await exportPage.goto(origin+'/export.html');
  await exportPage.evaluate(()=>window.exportReady);
  assert.match(await exportPage.locator('body').evaluate(el=>getComputedStyle(el).fontFamily),/CMU Serif/);
  assert.equal(await exportPage.locator('body').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 255, 255)');
  assert.equal(await exportPage.locator('html').getAttribute('data-appearance'),null);
  assert.deepEqual(errors,[]);
  console.log('PASS: real Vite editor/preview; exact common surface in all 10 palettes/custom/system, legacy override ignored, font and zoom persistence, OS + explicit reduced motion, three viewport sizes, tab switching, focus, native-IPC fixture, unchanged export; axe scans: '+axeRuns);
} finally {
  await browser?.close(); await new Promise(r=>server.close(r));
}
