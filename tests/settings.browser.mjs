// Run against the built editor with a local IPC fixture. No user preferences are read.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {preview} from 'vite';
const {chromium}=createRequire(process.env.PLAYWRIGHT_RESOLVE_FROM||import.meta.url)('playwright');
const server=await preview({preview:{host:'127.0.0.1',port:0},logLevel:'error'});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
try{
  const page=await browser.newPage({viewport:{width:1370,height:800},deviceScaleFactor:2,colorScheme:'dark'});
  page.setDefaultTimeout(12000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>{
    const text=Array.from({length:160},(_,i)=>'Example '+i+'.\n').join('\n');
    const config={phase:'off',device:'cpu',inlineMiddle:false,maxTokens:32};
    const engines=['tectonic','xelatex','lualatex','pdflatex'].map(kind=>({kind,available:true,source:'path'}));
    let selected={kind:'tectonic',path:null};
    window.saved=[];
    window.__TAURI__={event:{listen:async()=>()=>{}},core:{invoke:async(_,{command,value})=>{
      if(command==='workspace-load')return {version:1,active:'one',recent:['one'],tabs:[{id:'one',name:'test.tex',text,assets:{},dirty:false}]};
      if(command==='appearance-load')return {theme:'neutralDark'};
      if(command==='tex-info')return engines.find(e=>e.kind===selected.kind);
      if(command==='tex-engines')return {engines,selected};
      if(command==='tex-engine-select'){
        if(value.path?.includes('missing'))throw Error('Missing executable');
        selected=value;window.saved.push(command);return {engines,selected};
      }
      if(command==='autocomplete-status')return {...config};
      if(command==='autocomplete-configure')Object.assign(config,value);
      if(command==='autocomplete-configure'||command==='appearance-save')window.saved.push(command);
      if(command==='dictionary-load'||command==='chats-load')return [];
      return null;
    }}};
  });
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port);
  const $=s=>page.locator(s),key=k=>page.keyboard.press(k),dialog=$('#settings-dialog');
  const section=name=>$('[data-settings-page="'+name+'"]');
  const changes=()=>page.evaluate(()=>window.saved);
  await $('.cm-content').focus();
  await page.evaluate(()=>document.fonts.ready);
  const axes=await page.evaluate(()=>[...document.querySelectorAll('#it-brand-mark img,#tool-strip button svg')].map(e=>{
    const rect=e.getBoundingClientRect();return rect.left+rect.width/2;
  }));
  assert.equal(axes.length,8);
  assert.equal(new Set(axes).size,1);
  const gutter=await page.evaluate(()=>{
    const cell=document.querySelector('.cm-lineNumbers .cm-activeLineGutter');
    const line=document.querySelector('.cm-activeLine');
    const text=document.createRange();text.selectNodeContents(cell);
    const rule=getComputedStyle(cell.closest('.cm-gutters'));
    return {
      rule:rule.borderInlineEndWidth,
      gap:line.getBoundingClientRect().left+parseFloat(getComputedStyle(line).paddingInlineStart)-text.getBoundingClientRect().right,
      continuous:getComputedStyle(cell).backgroundColor===getComputedStyle(line).backgroundColor,
    };
  });
  assert.equal(gutter.rule,'1px');
  assert.ok(gutter.gap>=36);
  assert.ok(gutter.continuous);
  await $('.cm-lineNumbers .cm-activeLineGutter').hover();
  const activeFill=await $('.cm-activeLine').evaluate(n=>getComputedStyle(n).backgroundColor);
  assert.notEqual(activeFill,'rgba(0, 0, 0, 0)');
  assert.equal(await $('.cm-lineNumbers .cm-activeLineGutter').evaluate(n=>getComputedStyle(n).backgroundColor),activeFill);
  assert.equal(await $('.cm-tex-scope-fold .cm-activeLineGutter').evaluate(n=>n.offsetWidth),0);
  const split=$('#divider'),grip=()=>split.evaluate(el=>Number(getComputedStyle(el,'::after').opacity));
  const bounds=await split.boundingBox(),mid=bounds.y+bounds.height/2;
  await page.mouse.move(100,mid);assert.equal(await grip(),0);
  await page.mouse.move(bounds.x+24,mid);await page.waitForFunction(()=>getComputedStyle(document.querySelector('#divider'),'::after').opacity>.5);
  await page.mouse.move(bounds.x+4,mid);await page.mouse.down();await page.mouse.move(bounds.x+48,mid);await page.mouse.up();
  assert.ok((await split.boundingBox()).x>bounds.x+24);
  await page.mouse.move(100,mid);await page.waitForFunction(()=>getComputedStyle(document.querySelector('#divider'),'::after').opacity==='0');
  await split.focus();await key('Enter');
  const scroller=$('.cm-scroller');
  const thumb=()=>scroller.evaluate(e=>getComputedStyle(e,'::-webkit-scrollbar-thumb').backgroundColor);
  const width=await scroller.evaluate(e=>e.clientWidth);
  await scroller.evaluate(e=>{e.scrollTop=2400;});
  await $('.cm-scroller.it-scrolling').waitFor();
  assert.notEqual(await thumb(),'rgba(0, 0, 0, 0)');
  await $('.cm-scroller.it-scrolling').waitFor({state:'detached'});
  assert.equal(await thumb(),'rgba(0, 0, 0, 0)');
  assert.equal(await scroller.evaluate(e=>e.clientWidth),width);
  assert.ok(await $('.cm-lineNumbers .cm-gutterElement').evaluateAll(cells=>cells.some(cell=>
    cell.getBoundingClientRect().top>60 && /^1\d\d$/.test(cell.textContent) && cell.scrollWidth<=cell.clientWidth+1
  )));
  await $('.cm-content').focus();await key('Control+Alt+s');await dialog.waitFor();
  const search=$('#settings-filter');
  assert.ok(await search.evaluate(el=>el===document.activeElement));
  await search.fill('шрифт');await $('#settings-fonts').waitFor();
  await key('Enter');await $('#settings-fonts [data-size-step="1"]').first().click();
  assert.equal(await $('#editor-size').inputValue(),'15');
  await key('Alt+ArrowLeft');await $('#settings-appearance').waitFor();
  await key('Alt+ArrowRight');await $('#settings-fonts').waitFor();
  await key('Control+f');await search.fill('блюр');await $('#settings-window').waitFor();
  await key('Escape');assert.equal(await search.inputValue(),'');
  await section('instant').click();await $('#settings-follow').uncheck();
  await section('suggestions').click();await $('#autocomplete-length').fill('67');
  await $('#autocomplete-middle').check();
  await section('compiler').click();await $('#compiler-engine-xelatex').click();
  await $('#compiler-settings-path').fill('relative');
  assert.ok(await $('#settings-ok').isDisabled());
  await $('#compiler-settings-path').fill('C:/missing/xelatex.exe');
  await $('#settings-apply').click();await $('.compiler-settings-status[data-error]').waitFor();
  assert.deepEqual(await changes(),[],'a rejected compiler must not commit other draft pages');
  await $('#compiler-settings-path').fill('');
  await section('suggestions').click();
  assert.equal(await $('#autocomplete-length').inputValue(),'67','status polling preserves the draft');
  await $('#settings-apply').click();await $('#settings-apply:disabled').waitFor();
  await page.waitForFunction(()=>!document.querySelector('.settings-body').inert);
  assert.deepEqual((await changes()).sort(),['appearance-save','autocomplete-configure','tex-engine-select']);
  assert.ok(await dialog.isVisible());
  assert.equal(await $('#it-follow-editor').getAttribute('aria-checked'),'false');
  await section('fonts').click();await $('#settings-fonts [data-size-step="1"]').first().click();
  await $('#settings-cancel').click();assert.equal(await $('#editor-size').inputValue(),'15');
  await $('#export-toggle').click();await $('#compiler-settings').click();await $('#settings-compiler').waitFor();
  assert.ok(await $('input[value=xelatex]').isChecked());
  await search.fill('no matching item');await $('#settings-empty').waitFor();
  await key('Escape');await key('Escape');await dialog.waitFor({state:'hidden'});
  assert.deepEqual(errors,[]);
  console.log('Passed grid, split, transient scrollbar, settings navigation, drafts, validation, apply and rollback.');
}finally{await browser.close();await server.close();}
