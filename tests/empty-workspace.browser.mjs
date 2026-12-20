import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {preview} from 'vite';

const {chromium}=createRequire(process.env.PLAYWRIGHT_RESOLVE_FROM||import.meta.url)('playwright');
const server=await preview({preview:{host:'127.0.0.1',port:0},logLevel:'error'});
const url='http://127.0.0.1:'+server.httpServer.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
try{
  const page=await browser.newPage(),errors=[];
  page.setDefaultTimeout(5000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
    window.__TAURI__={core:{invoke:async(_,{command,value})=>{
      switch(command){
        case 'tex-info':return {kind:'lualatex',available:true};
        case 'tex-lua-scope':return {folder:'/physics',trusted:!!window.builds?.length};
        case 'tex-build':window.builds=(window.builds||[]).concat(value);throw new Error('fixture');
        case 'workspace-load':return JSON.parse(localStorage.saved||'null');
        case 'workspace-save':localStorage.saved=JSON.stringify(value);return;
        case 'dictionary-load':case 'chats-load':return [];
        case 'open-text':return {name:'Existing.tex',text:'Hello',assets:{},watch:{id:'a',revision:'1'}};
        default:return null;
      }
    }},event:{listen:async()=>()=>{}}};
  });
  await page.goto(url);
  const tabs=page.locator('#document-tab-list [role=tab]');
  await page.locator('#document-tab-actions .tab-close').first().click({force:true});
  await page.waitForFunction(()=>JSON.parse(localStorage.saved||'null')?.tabs.length===0);
  for(let i=0;i<2;i++){
    if(i)await page.reload();
    await page.locator('#it-file-toggle').waitFor();
    assert.equal(await tabs.count(),0);
    assert.equal(await page.locator('#workspace').isVisible(),false);
  }
  await page.keyboard.press('Control+o');
  await tabs.first().waitFor();
  assert.equal(await tabs.count(),1);
  assert.equal(await page.locator('#workspace').isVisible(),true);
  assert.match(await tabs.first().innerText(),/Existing/);
  await page.keyboard.press('F5');
  await page.getByRole('button',{name:'Trust folder and build'}).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#decision-heading').waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>window.builds?.length||0),0);
  await page.keyboard.press('F5');
  await page.getByRole('button',{name:'Trust folder and build'}).click();
  await page.waitForFunction(()=>window.builds?.length===1);
  assert.equal(await page.evaluate(()=>window.builds[0].trustLua),true);
  await page.keyboard.press('F5');
  await page.waitForFunction(()=>window.builds?.length===2);
  assert.equal(await page.evaluate(()=>window.builds[1].trustLua),false);
  assert.deepEqual(errors,[]);
  console.log('Empty workspace, restart and open passed');
}finally{
  await browser.close();await new Promise(resolve=>server.httpServer.close(resolve));
}
