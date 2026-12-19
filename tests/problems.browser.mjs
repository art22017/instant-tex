// Built renderer; Tauri bridge instrumented. Set INSTANT_TEX_PROBLEMS_RUNNER to
// tests/native-compile.rs compiled as a CLI and configure PATH + XDG_CACHE_HOME
// to exercise the very same offline compiler command as the desktop endpoint.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,writeFile,rm,readFile,mkdir} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {preview} from 'vite';
const {chromium}=createRequire(process.env.PLAYWRIGHT_RESOLVE_FROM||import.meta.url)('playwright');
const exec=promisify(execFile),root=fileURLToPath(new URL('../',import.meta.url)),runner=process.env.INSTANT_TEX_PROBLEMS_RUNNER;
const shots=process.env.INSTANT_TEX_PROBLEMS_SCREENSHOTS;
const fixture=String.raw`\documentclass{article}
\title{Convergence of the residual}
\begin{document}
\section{Residuals}
We use the residual to estimate the truncation error.
\[
r(h) = \notARealOperator{h^2} + r_0
\]
\end{document}`;
const testDir=await mkdtemp(join(tmpdir(),'it-problems-'));
const server=await preview({root,build:{outDir:resolve(process.env.INSTANT_TEX_PROBLEMS_DIST||resolve(root,'dist'))},preview:{host:'127.0.0.1',port:0},logLevel:'error'});
const url='http://127.0.0.1:'+server.httpServer.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,headless:true,args:['--disable-dev-shm-usage']});
const errors=[];const stats=[];
try{
 for(const [width,height] of [[1280,790],[900,640],[740,570]]){
 const context=await browser.newContext({viewport:{width,height},colorScheme:'dark',reducedMotion:'reduce'}),prepared=new Map();
 let sessions=0,mode='real';
 await context.exposeBinding('__runCompiler',async(_,{id,text})=>{
   const dir=await mkdtemp(join(testDir,'job-'));await writeFile(join(dir,'main.tex'),text);sessions++;
   if(mode==='blocked')return {error:'Cannot write to the requested build directory.'};
   if(mode==='slow-alien')return new Promise(done=>{prepared.set('release',()=>done({error:'error: main.tex:1: From the first file only'}));});
   if(!runner&&text.includes('notARealOperator'))return {error:'TeX error: main.tex:7: Undefined control sequence\nerror: main.tex:7: Undefined control sequence\nerror: the XeTeX engine had an unrecoverable error\n! Undefined control sequence.\nl.7 r(h) = \\notARealOperator'};
   const result={id,acceptToken:id,bytes:1000,elapsedMs:500,log:'note: PDF complete'};
   if(runner)try{await exec(runner,[dir],{timeout:45000});result.bytes=(await readFile(join(dir,'main.pdf'))).length;}catch(e){return {error:e.stderr||e.message};}
   return {result};
 });
 await context.addInitScript(({fixture})=>{
  const items=[{id:'one',name:'residuals.tex',text:fixture,assets:{},dirty:false},{id:'two',name:'appendix.tex',text:'\\documentclass{article}\n\\begin{document}\nAppendix.\n\\end{document}',assets:{},dirty:false}];
  window.__TAURI__={core:{invoke:async(_,{command,value}={})=>{
   if(command==='workspace-load')return {version:1,active:'one',recent:['one','two'],tabs:items};
   if(command==='appearance-load')return {theme:'midnight',motion:'reduced'};
   if(command==='tex-info')return {available:true,source:'path'};
   if(command==='tex-build'){const out=await window.__runCompiler(value);if(out.error)throw out.error;return out.result;}
   if(command==='tex-accept')return {evictedIds:[]};
   if(command==='dictionary-load'||command==='chats-load')return [];
   if(command==='codex-status')return {phase:'signed_out'};if(command==='autocomplete-status')return {phase:'off',device:'cpu'};
   return null;
  }},event:{listen:async()=>()=>{}}};
 },{fixture});
 const page=await context.newPage();page.setDefaultTimeout(7500);page.on('pageerror',e=>errors.push(e.message));await page.goto(url);
 const tools=page.locator(await page.locator('#it-file-menu #it-view-panel').count()?'#it-file-toggle':'#it-view-toggle'),toggle=page.locator('#problems-toggle'),alert=page.locator('#it-primary-tools[data-build-error]');
 const panel=page.locator('#problems-panel'),source=page.locator('.cm-content'),rows=page.locator('#problems-list');
 await tools.waitFor();await toggle.waitFor({state:'attached'});assert.equal(await panel.isVisible(),false);assert.equal(sessions,0,'opening editor never compiles');
 await page.getByRole('tab',{name:'appendix.tex',exact:true}).click();
 await page.keyboard.press('Alt+v');
 await page.getByRole('menuitemcheckbox',{name:'Problems',exact:true}).waitFor();
 assert.equal(await alert.isVisible(),false,'the healthy button is in View, not in the title bar');
 assert.equal(await page.locator('#workspace-status').count(),0,'no empty full-width footer');
 await page.keyboard.press('Escape');
 assert.equal(await toggle.locator('.lucide-warning,.lucide-error,.problem-count:visible').count(),0,'no severity or count on a clean file');
 if(shots&&width===900){await mkdir(shots,{recursive:true});await page.screenshot({path:join(shots,'problems-clean-900.png'),animations:'disabled'});}
 await page.getByRole('tab',{name:'residuals.tex',exact:true}).click();
 await page.keyboard.press('Alt+v');
 await page.getByRole('menuitemcheckbox',{name:'Problems, 1 warning',exact:true}).waitFor();
 assert.equal(await alert.isVisible(),false,'an Instant limitation does not get a distant header badge');
 assert.equal(await toggle.locator('.lucide-warning').count(),1,'warnings are visible in View');
 await toggle.click();await page.locator('#build-output-view').click();assert.match(await page.locator('#build-output').innerText(),/No build output yet/);
 await page.keyboard.press('Escape');assert.equal(await panel.isVisible(),false);
 await source.focus();await page.keyboard.press('F5');
 await alert.waitFor();
 assert.equal(await panel.isVisible(),false,'a compiler error never opens the tool window automatically');
 await page.keyboard.press('Alt+6');
 await page.locator('#problems-view').click();
 const jump=rows.getByRole('button',{name:/error: Undefined control sequence.*Ln 7/i});await jump.waitFor();
 assert.equal(sessions,1);assert.equal(await rows.locator('[data-severity="error"]').count(),1);
 assert.equal(await rows.locator('.problem-item').count(),1,'coalesce the exact renderer echo of the same compiler error');
 assert.equal(await toggle.getAttribute('aria-label'),'Problems, 1 error');
 assert.equal(await page.locator('#it-typeset').getAttribute('aria-description'),'Last PDF build: 1 error. Open Problems for details.');
 const token=page.locator('.cm-pdf-error-token');
 assert.equal(await token.innerText(),'\\notARealOperator');
 assert.equal(await page.locator('.cm-lineNumbers .cm-pdf-error-line').innerText(),'7');
 assert.equal(await jump.locator('.problem-command').innerText(),'\\notARealOperator');
 assert.equal(await panel.locator('.problem-origin').count(),0,'do not repeat the active filename');
 assert.equal(await panel.getAttribute('aria-label'),'Diagnostics: residuals.tex');
 const box=await panel.boundingBox();
 assert.ok(Math.abs((box.y+box.height)-height)<1,'drawer sits flush at the viewport bottom');
 assert.ok(box.height<=69,'one diagnosed cause does not reserve extra empty space: '+box.height);
 await jump.click();assert.deepEqual(await page.evaluate(()=>{const e=window.instantDebug.editor;return [e.state.doc.lineAt(e.state.selection.main.head).number,e.hasFocus];}),[7,true]);
 assert.equal(await page.locator('.cm-activeLine').innerText(),'r(h) = \\notARealOperator{h^2} + r_0');
 if(shots&&width===900){await page.locator('#toast').waitFor({state:'hidden'});await page.mouse.move(165,85);await page.screenshot({path:join(shots,'problems-error-900.png'),animations:'disabled'});}
 await page.locator('#build-output-view').click();const output=await page.locator('#build-output').innerText();
 assert.match(output,/error: main.tex:7:/);assert.doesNotMatch(output,/^TeX error:/);
 if(shots&&width===900)await page.screenshot({path:join(shots,'problems-output-900.png'),animations:'disabled'});
 await page.locator('#problems-view').click();
 await source.focus();await page.keyboard.press('End');await page.keyboard.type(' ');
 await rows.getByText('Source or attachments changed since the last build.').waitFor();
 assert.equal(await jump.count(),0,'outdated line cannot be navigated');
 assert.equal(await token.count(),0,'editing the source clears the old underline');
 assert.equal(await page.locator('.cm-pdf-error-line').count(),0,'editing the source clears the old gutter marker');
 await page.getByRole('tab',{name:'appendix.tex',exact:true}).click();
 await page.locator('#build-output-view').click();assert.match(await page.locator('#build-output').innerText(),/No build output yet/);
 await page.locator('#problems-view').click();await source.focus();await page.keyboard.press('F5');
 await rows.getByText('No problems reported.').waitFor();assert.equal(sessions,2,'simple valid file compiled separately');
 assert.equal(await toggle.locator('.lucide-warning,.lucide-error,.problem-count:visible').count(),0,'successful PDF has no warning icon or vanity number');
 assert.equal(await alert.isVisible(),false);
 mode='blocked';await source.focus();await page.keyboard.press('F5');
 await rows.getByText('Cannot write to the requested build directory.').waitFor();
 assert.equal(await rows.locator('button[data-severity="error"]').count(),0,'environment error has no fabricated location');
 mode='slow-alien';await source.focus();await page.keyboard.press('F5');
 await rows.getByText('Building PDF…').waitFor();
 await page.getByRole('tab',{name:/residuals\.tex/}).click();
 assert.ok(prepared.has('release'));prepared.get('release')();
 await page.waitForFunction(()=>document.querySelector('#problems-list').textContent.includes('Source or attachments changed since the last build.'));
 assert.doesNotMatch(await rows.innerText(),/From the first file/);
 await page.keyboard.press('Alt+6');assert.equal(await panel.isVisible(),false);
 await page.keyboard.press('Alt+6');assert.equal(await panel.isVisible(),true);await page.locator('#problems-view').focus();await page.keyboard.press('End');
 assert.equal(await page.locator('#build-output-view').getAttribute('aria-selected'),'true');
 stats.push({width,height,sessions,realOfflineCompiler:!!runner});await context.close();
 }
 assert.deepEqual(errors,[]);console.log(JSON.stringify(stats));
}finally{await browser.close();await new Promise(r=>server.httpServer.close(r));await rm(testDir,{recursive:true,force:true});}
