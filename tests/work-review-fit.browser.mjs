// Real production UI; only the account status and edit proposal are synthetic.
// INSTANT_TEX_DIST and CHROMIUM_EXECUTABLE are optional.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdir,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const dist=path.resolve(process.env.INSTANT_TEX_DIST||fileURLToPath(new URL('../dist/',import.meta.url)));
const out=process.env.INSTANT_TEX_PROOF?path.resolve(process.env.INSTANT_TEX_PROOF):null;
if(out)await mkdir(out,{recursive:true});
const mime={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.png':'image/png'};
const host=createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://127.0.0.1'), file=path.resolve(dist,url.pathname==='/'?'index.html':'.'+decodeURIComponent(url.pathname));
    if(!file.startsWith(dist+path.sep))throw Error('outside');
    res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');res.end(await readFile(file));
  }catch{res.statusCode=404;res.end('Not found');}
});
await new Promise(resolve=>host.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+host.address().port;
const old=String.raw`Время десяти колебаний делим на 10.`;
const replacement=String.raw`Измерили суммарное время \(t_{10}\) десяти колебаний. Период: \(T=t_{10}/10\).`;
const before=[String.raw`\section{Период маятника}`,'',old,'',String.raw`\[T=2\pi\sqrt{l/g}.\]`,'',String.raw`Длина нити \(l=0{,}80\) м.`].join('\n');
const tabs={version:1,active:'doc-physics',recent:['doc-physics'],tabs:[{id:'doc-physics',name:'Маятник.tex',text:before,dirty:false,assets:{}}]};
const manifest=[];
let browser;
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,args:['--disable-dev-shm-usage']});
 for(const [width,height,theme] of [[400,280,'midnight'],[800,600,'light'],[1280,800,'midnight']]){
  const ctx=await browser.newContext({viewport:{width,height},reducedMotion:'reduce'});
  let off=0,errors=[];
  await ctx.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin===origin||['blob:','data:'].includes(u.protocol))return route.continue();off++;return route.abort();});
  const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(({tabs,theme})=>{
   const listeners={},calls=[];
   let saved=tabs;
   window.synthetic={
    calls,workspace:()=>saved,emit(e){for(const fn of listeners['ai-event']||[])fn({payload:e});}
   };
   window.__TAURI__={event:{listen:async(name,fn)=>{(listeners[name]||=[]).push(fn);return ()=>{};}},core:{invoke:async(_,{command,value})=>{
    calls.push([command,value]);if(['codex-login','codex-open-login','save-text','ai-start','work-start'].includes(command))throw Error('Unexpected operation');
    switch(command){
     case 'workspace-load':return structuredClone(tabs);
     case 'workspace-save':saved=structuredClone(value);return true;
     case 'appearance-load':return {theme};
     case 'dictionary-load':case 'chats-load':return [];
     case 'autocomplete-status':return {phase:'off',device:'cpu',maxTokens:32,epoch:1};
     case 'codex-status':return {phase:'ready',session:'00000000-0000-4000-8000-000000000001',models:[{id:'sample-only',label:'Демонстрация без входа'}]};
     default:return null;
    }
   }}};
  },{tabs,theme});
  await page.goto(origin);
  await page.locator('#it-file-toggle').waitFor();
  if(width<=450){await page.click('#it-view-toggle');await page.click('[data-layout-mode=write]');}
  const editor=page.locator('.cm-content');await editor.focus();
  await page.keyboard.press('Control+Home');await page.keyboard.press('ArrowDown');await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Home');await page.keyboard.press('Shift+End');
  assert.equal(await page.evaluate(()=>{const e=instantDebug.editor, r=e.state.selection.main;return e.state.doc.sliceString(r.from,r.to);}),old);
  await page.locator('#selection-ai').click();
  await page.click('.codex-models .utility-choice-trigger');
  await page.getByRole('option',{name:'Демонстрация без входа'}).click();
  await page.locator('#ai-work-mode').click();
  await page.locator('#ai-question').fill('Запиши, как мы считали период, покороче.');
  await page.locator('#ai-send').click();
  await page.waitForFunction(()=>synthetic.calls.some(c=>c[0]==='codex-work'));
  const request=await page.evaluate(()=>synthetic.calls.find(c=>c[0]==='codex-work')[1]);
  assert.equal(request.context,'');assert.equal(request.selection,old);
  await page.evaluate(({id,replacement})=>{
    synthetic.emit({id,type:'work-proposal',proposal:{decision:'replace',summary:'Отдельно обозначено время десяти колебаний. Теперь в записи видно, откуда берётся период и почему суммарное время измерения делится на число колебаний.',replacement}});
    synthetic.emit({id,type:'done'});
  },{id:request.id,replacement});
  await page.locator('[data-work-review]').click();
  await page.locator('#work-review[open]').waitFor();
  assert.equal(await page.locator('#work-before').textContent(),old);
  assert.equal(await page.locator('#work-after').textContent(),replacement);
  await page.waitForTimeout(350);
  assert.equal(await page.evaluate(()=>instantDebug.editor.state.doc.toString()),before);
  assert.equal(await page.evaluate(()=>synthetic.workspace().tabs[0].text),before);
  assert.equal(await page.evaluate(()=>document.activeElement.id),'work-reject');
  assert.deepEqual(errors,[]);assert.equal(off,0);
  const geometry=await page.evaluate(()=>{
    const modal=document.getElementById('work-review'), r=modal.getBoundingClientRect();
    const visible=id=>{
      const b=document.getElementById(id).getBoundingClientRect();
      return Math.max(0,Math.min(innerHeight,b.bottom,r.bottom)-Math.max(0,b.top,r.top))/b.height;
    };
    const main=modal.querySelector('.work-review-main');
    return {reject:visible('work-reject'),accept:visible('work-accept'),head:visible('work-review-heading'),
      dialogHeight:r.height,mainScroll:main?main.scrollHeight-main.clientHeight:null};
  });
  if(process.env.INSTANT_TEX_EXPECT_OLD==='true'&&width===400){
    assert.ok(geometry.reject<.75,'baseline expected clipped initial Reject: '+JSON.stringify(geometry));
  }else{
    assert.ok(geometry.reject>.99&&geometry.accept>.99&&geometry.head>.99,JSON.stringify(geometry));
    if(width===400){
      assert.ok(geometry.mainScroll>12);
      const head=await page.locator('#work-review-heading').boundingBox(), footer=await page.locator('#work-reject').boundingBox();
      const pane=await page.locator('.work-review-main').boundingBox();
      await page.mouse.move(pane.x+pane.width/2,pane.y+pane.height/3);await page.mouse.wheel(0,220);
      await page.waitForFunction(()=>document.querySelector('.work-review-main').scrollTop>0);
      assert.equal((await page.locator('#work-review-heading').boundingBox()).y,head.y);
      assert.equal((await page.locator('#work-reject').boundingBox()).y,footer.y);
    }
  }
  await page.evaluate(()=>document.fonts.ready);
  const image='Instant-TeX-Work-fit-'+width+'.png';if(out)await page.screenshot({path:path.join(out,image),animations:'disabled'});
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'work-accept');
  await page.keyboard.press('Shift+Tab');await page.keyboard.press('Enter');
  await page.locator('#work-review').waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>instantDebug.editor.state.doc.toString()),before);
  manifest.push({width,height,theme,image,geometry,scope:'selection only',accepted:false,signedInToLiveAccount:false,network:off,sourceUnchanged:true});
  await ctx.close();
 }
 console.log(JSON.stringify(manifest,null,2));
}finally{await browser?.close();await new Promise(resolve=>host.close(resolve));}
