// Actual Chromium production frontend; native tabs and runtime authentication
// are not fabricated as product capabilities. Fixture only opens three files.
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {preview} from 'vite';

const {chromium}=createRequire(process.env.PLAYWRIGHT_RESOLVE_FROM||import.meta.url)('playwright');
const server=await preview({preview:{host:'127.0.0.1',port:0},logLevel:'error'});
const url='http://127.0.0.1:'+server.httpServer.address().port;
const shots=process.env.INSTANT_TEX_TITLE_SCREENSHOTS;
if(shots)await mkdir(shots,{recursive:true});
const names=['Конспект по математическому анализу — ряд 01.tex','Период.tex','Конспект по математическому анализу — ряд 02.tex'];
let browser;
const results=[];
try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,args:['--disable-dev-shm-usage']});
  for(const [width,theme] of [[1280,'light'],[800,'midnight']]){
    const context=await browser.newContext({viewport:{width,height:680},reducedMotion:'reduce'});
    await context.route('**/*',route=>route.request().url().startsWith(url)?route.continue():route.abort());
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(({names, theme})=>{
      let next=0;
      window.__TAURI__={core:{invoke:async(_,{command})=>{
        switch(command){
          case 'appearance-load':return {theme};
          case 'dictionary-load':case 'chats-load':return [];
          case 'autocomplete-status':return {phase:'off',device:'cpu',deviceName:'Test',maxTokens:16,epoch:1};
          case 'open-text':{const name=names[next++];return {name,text:'\\section{Локальная геометрия}\n\nИсходник. \\(x²+1\\).',assets:{},watch:{id:name,revision:'1'}};}
          default:return null;
        }
      }},event:{listen:async()=>()=>{}}};
    },{names,theme});
    await page.goto(url);await page.locator('#it-file-toggle').waitFor();await page.evaluate(()=>document.fonts.ready);
    for(const name of names){
      await page.keyboard.press('Control+o');
      await page.getByRole('tab',{name,exact:true}).waitFor();
      await page.waitForFunction(()=>document.querySelector('.cm-content')===document.activeElement);
    }
    const tabs=page.getByRole('tablist'),last=tabs.getByRole('tab',{name:names[2],exact:true});
    const named=page.getByRole('tab',{name:'Untitled.tex',exact:true});
    const shortFits=await named.locator('.tab-stem').evaluate(el=>el.scrollWidth<=el.clientWidth+1);
    assert.equal(shortFits,true,'short title should not truncate when the header has room');
    const dims=await last.evaluate((node,needle)=>{
      const w=node.closest('#document-tabs'), v=w.getBoundingClientRect(), lr=node.getBoundingClientRect();
      const tail=node.querySelector('.tab-tail'), tailClip=tail.getBoundingClientRect(), tailText=tail.firstChild.firstChild;
      const range=document.createRange(), start=tailText.length-needle.length;
      range.setStart(tailText,start);range.setEnd(tailText,tailText.length);
      const suffix=range.getBoundingClientRect(),title=node.title, stem=node.querySelector('.tab-stem');
      const short=[...node.parentElement.children].find(n=>n.title==='Период.tex').getBoundingClientRect();
      return {title,clip:lClamp(lr.left,v.left),suffixVisible:suffix.left>=Math.max(tailClip.left,v.left)-1&&suffix.right<=Math.min(tailClip.right,v.right)+1,
        longWidth:lr.width,shortWidth:short.width,middleClipped:stem.scrollWidth>stem.clientWidth};
      function lClamp(a,b){return a>=b-1;}
    },'02.tex');
    assert.equal(dims.title,names[2]);assert.ok(dims.clip&&dims.suffixVisible&&dims.middleClipped,JSON.stringify(dims));assert.ok(dims.longWidth>dims.shortWidth);
    const exportButton=page.getByRole('button',{name:'PDF build options',exact:true});
    assert.equal((await exportButton.innerText()).trim(),'');
    assert.ok(await page.getByRole('button',{name:'Compile PDF',exact:true}).isVisible());
    await exportButton.focus();await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'compile-offline');
    await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>document.activeElement.id),'export-toggle');
    const autocomplete=page.locator('#autocomplete-toggle');
    assert.ok(await autocomplete.evaluate(el=>!!el.parentElement.hidden));
    assert.equal(await autocomplete.isVisible(),false,'idle suggestions do not take a permanent slot');
    await page.keyboard.press('F10');const suggestions=page.getByRole('menuitem',{name:'Inline suggestions…',exact:true});
    assert.ok(await suggestions.isVisible());await suggestions.click();await page.locator('#autocomplete-dialog').waitFor();await page.keyboard.press('Escape');
    await page.keyboard.press('F10');
    assert.equal(await page.locator('#it-file-menu .it-menu-position,#it-file-menu #cursor').count(),0,'passive status does not occupy a command row');
    await page.keyboard.press('Escape');
    assert.deepEqual(errors,[]);
    if(shots)await page.screenshot({path:path.join(shots,'document-titles-'+width+'.png'),animations:'disabled'});
    results.push({width,theme,shortFits,...dims});
    await context.close();
  }
  console.log(JSON.stringify(results,null,2));
}finally{
  await browser?.close();await new Promise(resolve=>server.httpServer.close(resolve));
}
