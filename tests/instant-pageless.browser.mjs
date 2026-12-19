// Real Chromium over the application, with disposable in-memory workspace
// files and a synthetic native transport. No actual documents are opened.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {preview as serveDist} from 'vite';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const project=process.env.INSTANT_TEX_ROOT||fileURLToPath(new URL('../',import.meta.url));
const fixture=(name,length)=>'\\begin{document}\n\\section{'+name+'}\n\n'+
 Array.from({length},(_,i)=>'Абзац '+(i+1)+'. В этом журнале измерения и результат остаются на одной непрерывной поверхности.\n\n'+(i%8===0?'\\newpage\n\n':'')).join('')+'\\end{document}\n';
const docA=fixture('Журнал А',72),docB=fixture('Журнал Б',64),checks=[],failures=[];
const state={version:1,active:'A',recent:['A','B'],tabs:[
 {id:'A',name:'a.tex',text:docA,assets:{},dirty:false,selection:{ranges:[{anchor:42,head:42}],main:0}},
 {id:'B',name:'b.tex',text:docB,assets:{},dirty:false,selection:{ranges:[{anchor:47,head:47}],main:0}},
]};
const vite=await serveDist({root:project,preview:{host:'127.0.0.1',port:0,strictPort:false},logLevel:'error'});
let browser;
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,args:['--disable-dev-shm-usage']});
 const page=await browser.newPage({viewport:{width:1280,height:800},reducedMotion:'reduce'});
 const jsErrors=[];
 page.on('pageerror',e=>jsErrors.push(e.message));
 page.setDefaultTimeout(5000);
 await page.addInitScript(seed=>{
  let workspace=seed;window.testNativeCalls=[];
  window.__TAURI__={core:{invoke:async(_,{command,value}={})=>{
   window.testNativeCalls.push(command);
   if(command==='workspace-load')return workspace;
   if(command==='workspace-save'){workspace=value;return true;}
   if(command==='dictionary-load'||command==='chats-load')return [];
   if(command==='ai-config')return {hasKey:false,workEnabled:false,models:[]};
   if(command==='autocomplete-status')return {phase:'off',device:'cpu',root:'fixture',maxTokens:16,epoch:1};
   return null;
  }},event:{listen:async()=>()=>{}}};
 },state);
 await page.goto('http://127.0.0.1:'+vite.httpServer.address().port+'/',{waitUntil:'domcontentloaded'});
 const active=page.locator('#document-tab-list [role=tab][aria-selected=true]');
 const preview=page.locator('#preview-scroll'),source=page.locator('.cm-content'),article=page.locator('#paper');
 async function ready(name) {
   await page.waitForFunction(name=>document.querySelector('#document-tab-list [aria-selected=true]')?.textContent.includes(name),name);
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 }
 async function attempt(name,callback){try{await callback();checks.push(name);}catch(e){failures.push(name+': '+e.message.split('\n').slice(0,6).join('\n'));}}
 async function scroll(top){await preview.evaluate((el,top)=>el.scrollTop=top,top);return preview.evaluate(el=>el.scrollTop);}
 async function previewOnly(){await source.focus();await page.keyboard.press('Control+Shift+f');await page.waitForFunction(()=>document.getElementById('workspace').classList.contains('preview-only'));}
 async function fromPreviewOnly(){if(await page.locator('#workspace.preview-only').count()){await preview.focus();await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.getElementById('workspace').classList.contains('preview-only'));}}
 await ready('a.tex');
 await attempt('Instant initially flows continuously, without page card or explicit on-screen page breaks',async()=>{
   assert.equal(await page.locator('.compile-pane,.compile-dialog,#compile-dialog').evaluateAll(els=>els.some(e=>e.getClientRects().length)),false);
   const css=await article.evaluate(e=>{const s=getComputedStyle(e);return {border:s.borderTopWidth,shadow:s.boxShadow,bg:s.backgroundColor,min:s.minHeight};});
   assert.equal(css.border,'0px');assert.equal(css.shadow,'none');assert.equal(css.bg,'rgba(0, 0, 0, 0)');
   assert.equal(css.min,'0px');
   assert.ok((await preview.evaluate(e=>e.scrollHeight))>1700);
   assert.ok(await page.locator('#rendered .tex-page-break').evaluateAll(nodes=>nodes.every(n=>!n.getClientRects().length)));
 });
 await attempt('tab switch restores independent continuous scroll and original source/caret',async()=>{
   await source.focus();assert.equal(await scroll(623),623);
   await page.keyboard.press('Control+Tab');await ready('b.tex');assert.equal(await preview.evaluate(e=>e.scrollTop),0);
   assert.equal(await scroll(1107),1107);
   await page.keyboard.press('Control+Tab');await ready('a.tex');
   assert.equal(await preview.evaluate(e=>e.scrollTop),623);
   assert.ok(await source.evaluate(e=>e===document.activeElement));
   assert.deepEqual(await page.evaluate(()=>{const v=window.instantDebug.editor;return [v.state.doc.toString(),v.state.selection.main.head];}),[docA,42]);
   await page.keyboard.press('Control+Tab');await ready('b.tex');assert.equal(await preview.evaluate(e=>e.scrollTop),1107);
 });
 await attempt('two independently scrolled source panes keep their viewports through preview-only and tab changes',async()=>{
   const codeScroll=page.locator('.cm-scroller');
   async function codeTop(n){return codeScroll.evaluate((el,n)=>{if(n!=null)el.scrollTop=n;return el.scrollTop;},n);}
   assert.equal(await codeTop(850),850);
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   const visibleSource=el=>{const top=Math.max(el.getBoundingClientRect().top,document.querySelector('header.toolbar').getBoundingClientRect().bottom);const line=[...el.querySelectorAll('.cm-line')].find(l=>l.textContent.trim()&&l.getBoundingClientRect().bottom>top+6);
     return line?{text:line.textContent,inset:Math.round(line.getBoundingClientRect().top-top)}:null;};
   const original=await codeScroll.evaluate(visibleSource);assert.ok(original);
   await source.focus();await page.keyboard.press('Control+Tab');await ready('a.tex');
   assert.equal(await codeTop(720),720);
   await previewOnly();
   await page.keyboard.press('Control+Tab');await ready('b.tex');
   assert.ok(await preview.evaluate(e=>e===document.activeElement));
   await page.keyboard.press('Control+Shift+f');
   assert.ok(await source.evaluate(e=>e===document.activeElement));
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   const restored=await codeScroll.evaluate(visibleSource);
   assert.equal(restored?.text,original.text);assert.ok(Math.abs(restored.inset-original.inset)<=3);
 });
 await attempt('an Output-only block moves the source caret without hijacking the chosen layout; Esc returns to it',async()=>{
   await fromPreviewOnly();await previewOnly();await scroll(0);
   const block=page.locator('#rendered .render-block').filter({hasText:'Абзац 2.'}).first();
   const at=Number(await block.getAttribute('data-from'));
   await block.dblclick();
   assert.equal(await page.locator('#workspace.preview-only').count(),1);
   assert.equal(await page.evaluate(()=>window.instantDebug.editor.state.selection.main.head),at);
   await fromPreviewOnly();assert.equal(await page.locator('#workspace.preview-only').count(),0);
   assert.ok(await source.evaluate(e=>e===document.activeElement));
   assert.equal(await page.evaluate(()=>window.instantDebug.editor.state.selection.main.head),at);
 });
 await fromPreviewOnly();
 await attempt('an empty tab names the Instant view, has no large virtual sheet, and returns to typing',async()=>{
   await source.focus();await page.keyboard.press('Control+n');
   const dialog=page.locator('#template-dialog');await dialog.waitFor();
   const raw=(await dialog.locator('[data-template=fragment]').count())?'fragment':'empty';
   for(let i=0;!(await page.evaluate(id=>document.activeElement?.dataset.template===id,raw));i++){
     assert.ok(i<=8,'empty template must be keyboard reachable');await page.keyboard.press('Tab');
   }
   await page.keyboard.press('Enter');await ready('Untitled.tex');assert.ok(await source.evaluate(e=>e===document.activeElement));
   assert.equal((await article.evaluate(e=>e.getBoundingClientRect().height))<280,true);
   assert.equal(await preview.evaluate(e=>e.scrollHeight),await preview.evaluate(e=>e.clientHeight));
   assert.equal(await page.locator('#rendered').textContent(),'');
   const empty=page.locator('#preview-empty');await empty.waitFor();
   await previewOnly();
   await page.getByRole('button',{name:'Focus editor',exact:true}).click();
   assert.ok(await source.evaluate(e=>e===document.activeElement));assert.equal(await page.locator('#workspace.preview-only').count(),0);
   await page.keyboard.type('Непрерывный документ');
   await page.waitForFunction(()=>document.getElementById('rendered').textContent.includes('Непрерывный документ'));
   assert.equal(await empty.isVisible(),false);
   assert.equal(await page.evaluate(()=>window.instantDebug.editor.state.doc.toString()),'Непрерывный документ');
 });
 await attempt('zoom and narrow split preserve the natural canvas and do not open native PDF',async()=>{
   await page.setViewportSize({width:760,height:550});
   const separator=page.getByRole('separator',{name:'Editor width'});
   await separator.focus();await page.keyboard.press('End');
   assert.equal(await separator.getAttribute('aria-valuenow'),'75');
   await page.locator('#it-output-actions-toggle').click();
   await page.locator('#it-output-actions').getByRole('button',{name:'Zoom in',exact:true}).click();assert.equal(await page.locator('#zoom-label').textContent(),'110%');
   await page.keyboard.press('Escape');
   assert.equal(await page.locator('#it-output-actions').isVisible(),false);
   const clip=await preview.evaluate(el=>el.scrollWidth>el.clientWidth+1);assert.equal(clip,false);
   assert.deepEqual(await page.evaluate(()=>window.testNativeCalls.filter(e=>e.startsWith('tex-'))),[]);
 });
 assert.deepEqual(jsErrors,[]);console.log(JSON.stringify({checks,failures,jsErrors,transport:'real Chromium / in-memory native bridge'},null,2));
 assert.deepEqual(failures,[]);
}finally{await browser?.close();await new Promise(r=>vite.httpServer.close(r));}
