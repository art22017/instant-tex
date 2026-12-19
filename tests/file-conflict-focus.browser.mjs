// Production Chromium UI with synthetic file-watcher notifications. No file writes.
// npm run build && CHROMIUM_EXECUTABLE=/path/to/chromium node tests/file-conflict-focus.browser.mjs
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {preview} from 'vite';

const require=createRequire(process.env.PLAYWRIGHT_RESOLVE_FROM||import.meta.url);
const {chromium}=require('playwright');
const server=await preview({
  build:{outDir:process.env.INSTANT_TEX_TEST_DIST||'dist'},
  preview:{host:'127.0.0.1',port:0,strictPort:false},logLevel:'error',
});
const url='http://127.0.0.1:'+server.httpServer.address().port;
const base='% SOURCE BEFORE\n\\section{Конфликт фокуса}\nНезависимая строка.\n';
const local=base.replace('SOURCE BEFORE','EDITOR VERSION');
const remote=base.replace('SOURCE BEFORE','DISK VERSION').replace('Независимая строка.','Независимая строка с диска.');
let browser;

try {
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,headless:true,args:['--disable-dev-shm-usage']});
  async function start(width){
    const ctx=await browser.newContext({viewport:{width,height:720},reducedMotion:'reduce',colorScheme:'dark'});
    await ctx.addInitScript(({base,local})=>{
      const listeners=new Map();
      const tab={id:'fixture-tab',name:'Конфликт.tex',text:local,dirty:true,assets:{},sync:{
        watch:{id:'fixture-watch',revision:'r1'},base:{text:base,assets:{}},pending:null,
      }};
      window.fixtureConflict={writes:0,send:text=>{
        for(const fn of listeners.get('file-event')||[])fn({payload:{id:'fixture-watch',revision:crypto.randomUUID(),type:'changed',text,assets:{}}});
      }};
      window.__TAURI__={event:{listen:async (name,fn)=>{
        const fns=listeners.get(name)||[];fns.push(fn);listeners.set(name,fns);return ()=>{};
      }},core:{invoke:async (_,{command})=>{
        if(command==='workspace-load')return {version:1,active:tab.id,recent:[tab.id],tabs:[tab]};
        if(command==='appearance-load')return {theme:'midnight'};
        if(command==='dictionary-load'||command==='chats-load')return [];
        if(command==='ai-config')return {hasKey:false,workEnabled:false,models:[]};
        if(command==='autocomplete-status')return {phase:'off',device:'cpu',maxTokens:16};
        if(command==='save-text')window.fixtureConflict.writes++;
        return null;
      }}};
    },{base,local});
    const page=await ctx.newPage(), errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);await page.locator('.it-shell').waitFor();
    await page.waitForFunction(()=>document.title.includes('Конфликт.tex'));
    const focus=()=>page.evaluate(()=>document.activeElement.matches('.cm-content')?'editor':document.activeElement.id||document.activeElement.tagName);
    const content=()=>page.evaluate(()=>window.instantDebug.editor.state.doc.toString());
    const comparison=page.getByRole('button',{name:'Compare',exact:true});
    const dialog=page.getByRole('dialog',{name:'File changed on disk',exact:true});
    async function open(){
      await page.evaluate(text=>window.fixtureConflict.send(text),remote);
      await comparison.click();await dialog.waitFor();
      assert.deepEqual((await dialog.locator('pre').allTextContents()).map(text=>text.trim()),['% EDITOR VERSION','% DISK VERSION']);
    }
    async function done(){
      assert.deepEqual(errors,[]);assert.equal(await page.evaluate(()=>window.fixtureConflict.writes),0);await ctx.close();
    }
    return {page,focus,content,comparison,dialog,open,done};
  }

  const regular=await start(800);
  await regular.open();
  await regular.page.keyboard.press('Escape');
  await regular.dialog.waitFor({state:'hidden'});
  assert.equal(await regular.focus(),'file-sync-review');
  assert.equal(await regular.content(),local);
  await regular.comparison.press('Enter');
  await regular.dialog.locator('input[value=remote]').check();
  await regular.dialog.getByRole('button',{name:'Apply choices',exact:true}).press('Enter');
  await regular.dialog.waitFor({state:'hidden'});
  assert.equal(await regular.focus(),'editor','Apply hid the opener and lost editor focus');
  assert.equal(await regular.content(),remote);
  await regular.page.keyboard.press('9');
  assert.ok((await regular.content()).includes('9'),'the next real key reaches the draft');
  await regular.done();

  const auto=await start(1280);
  await auto.open();
  const noLongerConflicted=remote.replace('DISK VERSION','EDITOR VERSION');
  await auto.page.evaluate(text=>window.fixtureConflict.send(text),noLongerConflicted);
  await auto.dialog.waitFor({state:'hidden'});
  assert.equal(await auto.focus(),'editor','new revision resolved the open conflict without losing focus');
  assert.equal(await auto.content(),noLongerConflicted);
  await auto.done();

  const previewOnly=await start(800);
  await previewOnly.page.click('#it-view-toggle');await previewOnly.page.click('[data-layout-mode=read]');
  await previewOnly.open();
  await previewOnly.dialog.getByRole('button',{name:'Apply choices',exact:true}).press('Enter');
  await previewOnly.dialog.waitFor({state:'hidden'});
  assert.equal(await previewOnly.focus(),'preview-scroll','restore focus to visible pane, not hidden CodeMirror');
  assert.equal(await previewOnly.page.locator('#workspace').evaluate(el=>el.classList.contains('preview-only')),true);
  await previewOnly.done();
  console.log('3 production browser cases: Esc and manual Apply, watcher auto-resolution, preview-only. No saves.');
} finally {
  await browser?.close();await new Promise(resolve=>server.httpServer.close(resolve));
}
