// Production editor and keyboard events. Only desktop file/build calls are simulated.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {preview} from 'vite';
const {chromium}=createRequire(process.env.PLAYWRIGHT_RESOLVE_FROM||import.meta.url)('playwright');
const server=await preview({preview:{host:'127.0.0.1',port:0},logLevel:'error'});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
try{
  const page=await browser.newPage({viewport:{width:1370,height:800},colorScheme:'dark',reducedMotion:'reduce'});
  page.setDefaultTimeout(5200);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',dialog=>{errors.push(dialog.type());void dialog.dismiss();});
  await page.addInitScript(()=>{
    const listeners={},results=[],writes=[];
    const noop=async()=>{};
    let decorated=true;
    const frame={label:'main',isDecorated:async()=>decorated,isMaximized:async()=>false,isFullscreen:async()=>false,
      setDecorations:async v=>{decorated=v;},startDragging:noop,startResizeDragging:noop,minimize:noop,toggleMaximize:noop,close:noop};
    window.fixture={results,writes,exit:requestId=>listeners['save-request']({payload:{confirm:true,requestId}})};
    const engines=['tectonic','xelatex','pdflatex','lualatex'].map(kind=>({kind,available:kind==='xelatex',source:'path'}));
    window.__TAURI__={window:{getCurrentWindow:()=>frame},event:{listen:async(name,cb)=>{listeners[name]=cb;return noop;}},
      core:{invoke:async(_,{command,value})=>{
        if(command==='dictionary-load'||command==='chats-load')return [];
        if(command==='tex-info')return engines[0];
        if(command==='tex-engines')return {selected:{kind:'tectonic',path:null},engines};
        if(command==='finish-close-save'){results.push(value);return true;}
        if(command==='save-text'){writes.push(value.text);return {name:'fixture.tex',watch:{id:'file',revision:'r1'}};}
        return null;
      }}};
  });
  const $=selector=>page.locator(selector),press=k=>page.keyboard.press(k);
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port);
  const editor=$('.cm-content');
  await editor.waitFor();await $('#it-window-minimize').waitFor();
  const bar=await page.evaluate(()=>{
    const el=id=>document.getElementById(id);
    return {next:el('it-primary-tools').nextElementSibling.id,last:el('it-view-toggle').nextElementSibling.id,
      fill:getComputedStyle(el('it-primary-tools')).backgroundColor,order:el('it-output-slot').nextElementSibling.id};
  });
  assert.equal(bar.next,'it-view-toggle');assert.equal(bar.last,'it-window-actions');
  assert.equal(bar.order,'it-primary-tools');
  assert.equal(bar.fill,'rgba(0, 0, 0, 0)');
  assert.equal(await $('#it-brand-mark + #it-app-menus').count(),1);
  const centers=await page.evaluate(()=>['#it-brand-mark img','#tool-strip [data-tool=project] svg','#tool-strip [data-tool=settings] svg'].map(s=>{
    const r=document.querySelector(s).getBoundingClientRect();return r.left+r.width/2;
  }));
  assert.ok(Math.max(...centers)-Math.min(...centers)<.25,'logo and tool buttons must share the same center line');
  assert.equal(await $('#it-typeset .lucide-build').count(),1);
  assert.equal(await $('#it-typeset').textContent(),'');
  assert.equal(await $('#it-output-view-label svg').count(),1);
  await $('#export-toggle').focus();await press('Tab');assert.ok(await $('#it-view-toggle').evaluate(el=>el===document.activeElement));
  await press('Tab');assert.ok(await $('#it-window-minimize').evaluate(el=>el===document.activeElement));
  await $('#it-file-toggle').click();await $('[data-menu-open=tools]').hover();
  await $('#it-view-panel').waitFor();
  await $('[data-menu-open=navigate]').hover();await $('#it-menu-navigate').waitFor();
  assert.deepEqual(await $('#it-menu-navigate .it-menu-label').evaluateAll(labels=>labels.filter(e=>e.scrollWidth>e.clientWidth).map(e=>e.textContent)),[]);
  await press('Escape');await press('Escape');
  await $('#it-output-actions-toggle').click();
  await $('#it-instant-options .zoom-preset').filter({hasText:'125%'}).click();
  await page.waitForFunction(()=>document.querySelector('#it-output-zoom-value').textContent==='125%');
  await press('Escape');
  await $('#tool-strip [data-tool=settings]').click();
  await $('[data-settings-page=fonts]').click();
  const fonts=$('#editor-font+.utility-choice-trigger');
  const y=(await $('#preview-font+.utility-choice-trigger').boundingBox()).y;
  await fonts.click();await press('c');
  assert.equal(await $('#editor-font').inputValue(),'jetbrains');
  assert.equal((await $('#preview-font+.utility-choice-trigger').boundingBox()).y,y);
  await press('Enter');assert.equal(await $('#editor-font').inputValue(),'classic');
  await fonts.click();await press('Escape');
  assert.equal(await $('#settings-dialog').isVisible(),true);await press('Escape');
  assert.equal(await $('#editor-font').inputValue(),'jetbrains','Escape rolls back font preview');
  await $('#it-typeset').click();await $('#build-advice .build-action').click();
  await $('#settings-dialog[open] #settings-compiler').waitFor();await press('Escape');
  await $('#it-typeset').focus();await press('F5');await $('#build-advice').waitFor();await press('Escape');
  assert.equal(await $('#output-live-tab').getAttribute('aria-selected'),'true');
  await editor.focus();await press('Control+a');
  await page.keyboard.insertText('\\alpha\n\\alpha\n\\beta');
  const text=()=>page.evaluate(()=>window.instantDebug.editor.state.doc.toString());
  const before=await text();
  await press('Control+f');await $('.source-search [name=search]').fill('\\alpha');
  assert.match(await $('.source-search output').innerText(),/2$/);
  await press('Control+h');await $('.source-search [name=replace]').fill('\\gamma');
  await $('.source-search [name=all]').click();assert.equal(await text(),before.replaceAll('alpha','gamma'));
  await press('Escape');await editor.focus();await press('Control+z');assert.equal(await text(),before);
  await press('Control+Shift+p');await $('#command-palette input').fill(':3');await press('Enter');
  await page.waitForFunction(()=>{const e=window.instantDebug.editor;return e.state.selection.main.head===e.state.doc.line(3).from;});
  await press('Control+w');await $('.decision-dialog[open]').waitFor();await press('Escape');
  assert.equal(await text(),before);
  const exit=async(id,key)=>{
    await page.evaluate(id=>{void window.fixture.exit(id);},id);
    await $('.decision-dialog[open]').waitFor();
    if(key==='cancel')await press('Escape');else await $('.decision-dialog [value='+key+']').click();
    await page.waitForFunction(id=>window.fixture.results.some(row=>row.requestId===id),id);
  };
  await exit('a','cancel');await exit('b','discard');
  assert.deepEqual(await page.evaluate(()=>window.fixture.results),[{requestId:'a',saved:false},{requestId:'b',discard:true}]);
  assert.deepEqual(await page.evaluate(()=>window.fixture.writes),[]);
  await exit('c','save');
  assert.deepEqual(await page.evaluate(()=>window.fixture.writes),[before]);
  assert.deepEqual(await page.evaluate(()=>window.fixture.results.at(-1)),{requestId:'c',saved:true});
  assert.deepEqual(errors,[]);
  console.log('Passed toolbar order, flyouts, zoom, fonts, F5 recovery, search, replace, undo, line jump and close decisions.');
}finally{
  await browser.close();await new Promise(r=>server.httpServer.close(r));
}
