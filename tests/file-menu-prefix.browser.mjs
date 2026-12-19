// Actual File menu in a production Chromium page; the OS picker alone is stubbed.
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {preview} from 'vite';

const require=createRequire(process.env.PLAYWRIGHT_RESOLVE_FROM||import.meta.url);
const {chromium}=require('playwright');
const shots=process.env.INSTANT_TEX_MENU_SCREENSHOTS;
if(shots)await mkdir(shots,{recursive:true});
const server=await preview({
  build:{outDir:process.env.INSTANT_TEX_TEST_DIST||'dist'},
  preview:{host:'127.0.0.1',port:0,strictPort:false},logLevel:'error',
});
const url='http://127.0.0.1:'+server.httpServer.address().port;
let browser;
try {
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,headless:true,args:['--disable-dev-shm-usage']});
  const ctx=await browser.newContext({viewport:{width:800,height:720},reducedMotion:'reduce',locale:'ru-RU'});
  await ctx.addInitScript(()=>{
    window.fixtureMenu={openRequests:0,keys:[]};
    window.addEventListener('keydown',e=>window.fixtureMenu.keys.push({key:e.key,trusted:e.isTrusted}),true);
    window.__TAURI__={event:{listen:async()=>()=>{}},core:{invoke:async (_,{command})=>{
      if(command==='open-text'){window.fixtureMenu.openRequests++;return null;}
      if(command==='appearance-load')return {theme:'midnight'};
      if(command==='dictionary-load'||command==='chats-load')return [];
      if(command==='ai-config')return {hasKey:false,workEnabled:false,models:[]};
      if(command==='autocomplete-status')return {phase:'off',device:'cpu'};
      return null;
    }}};
  });
  const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  const cdp=await ctx.newCDPSession(page);
  await page.goto(url);await page.locator('.it-shell').waitFor();
  await page.evaluate(()=>document.fonts.ready);
  const editor=page.locator('.cm-content'), file=page.getByRole('menu',{name:'Main menu',exact:true});
  const focus=()=>page.evaluate(()=>document.activeElement.dataset.shellCommand||document.activeElement.className);
  async function menu(){
    await editor.focus();await page.keyboard.press('F10');await file.waitFor();assert.equal(await focus(),'new');
  }
  async function key(char){
    const code=char.toUpperCase(),virtualKeyCode=code.charCodeAt(0);
    const packet={key:char,code:'Key'+code,windowsVirtualKeyCode:virtualKeyCode,nativeVirtualKeyCode:virtualKeyCode};
    await cdp.send('Input.dispatchKeyEvent',{...packet,type:'keyDown',text:char,unmodifiedText:char});
    await cdp.send('Input.dispatchKeyEvent',{...packet,type:'keyUp'});
    return await focus();
  }

  await menu();
  const opening=[await key('o'),await key('p')];
  assert.deepEqual(opening,['open','open'],'extending “o” to “op” silently jumps to the built-in example');
  if(shots)await page.screenshot({path:path.join(shots,'file-menu-prefix-op-800.png'),animations:'disabled'});
  for(const c of 'en') assert.equal(await key(c),'open','longer prefix moved away from the matching item');
  await page.keyboard.press('Enter');await file.waitFor({state:'hidden'});
  await page.waitForFunction(()=>window.fixtureMenu.openRequests===1);
  assert.equal(await page.locator('#document-tab-list').getByRole('tab').count(),1,'file picker shortcut created an example tab');

  await menu();
  assert.deepEqual([await key('o'),await key('o'),await key('p')],['open','example','example'],
    'repeating the initial letter should cycle; extending should keep that explicit choice');
  await page.waitForTimeout(700);
  assert.equal(await key('o'),'open','a new search after timeout still cycles forward');
  await page.keyboard.press('Escape');
  await file.waitFor({state:'hidden'});
  assert.ok(await editor.evaluate(e=>e===document.activeElement));
  await menu();
  await page.keyboard.press('ArrowDown');assert.equal(await focus(),'open');
  await page.keyboard.press('ArrowDown');assert.equal(await focus(),'save');
  await page.keyboard.press('Home');assert.equal(await focus(),'new');
  await page.keyboard.press('End');assert.equal(await focus(),'help');
  await page.keyboard.press('Escape');assert.ok(await editor.evaluate(e=>e===document.activeElement));
  assert.equal(await page.evaluate(()=>window.fixtureMenu.keys.filter(x=>x.key==='o'||x.key==='p').every(x=>x.trusted)),true);
  assert.deepEqual(errors,[]);
  console.log('F10 → op/open → Enter requests the picker; repeated o cycles; Arrow/Home/End/Escape remain unchanged (real Chromium, stubbed OS picker).');
} finally {
  await browser?.close();await new Promise(resolve=>server.httpServer.close(resolve));
}
