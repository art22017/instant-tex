// Optional real-Chromium keyboard regression. Starts from the actual app entry
// point with a deterministic, local Tauri transport double, not a native test.
// The test starts its own loopback Vite server unless INSTANT_TEX_URL is set.
// Playwright is a QA tool and is not bundled.
import assert from 'node:assert/strict';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const server=process.env.INSTANT_TEX_URL?null:await (await import('vite')).createServer({server:{host:'127.0.0.1',port:0,strictPort:false},logLevel:'error'});
if(server)await server.listen();
const url=process.env.INSTANT_TEX_URL||'http://127.0.0.1:'+server.httpServer.address().port;
if(!['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname))throw new Error('Local instance only');
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,args:['--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:1280,height:820},deviceScaleFactor:1});
const errors=[],checks=[];
page.on('pageerror',e=>errors.push(e.message));
await page.addInitScript(()=>{
  let workspace;window.testGhost=false;
  window.__TAURI__={window:{getCurrentWindow:()=>({})},event:{listen:async()=>()=>{}},core:{invoke:async(_,{command,value}={})=>{
    if(command==='dictionary-load'||command==='chats-load')return [];
    if(command==='workspace-load')return workspace??null;
    if(command==='workspace-save'){workspace=value;return;}
    if(command==='autocomplete-status')return {phase:window.testGhost?'on':'off',device:'cpu',deviceName:'QA',maxTokens:12,inlineMiddle:true,epoch:window.testGhost?2:1,root:'(fixture)'};
    if(command==='autocomplete-complete')return {text:' продолжение',elapsedMs:1};
    if(command==='ai-config')return {workEnabled:false,hasKey:false,models:[]};
    return null;
  }}};
});
const slash=String.raw;
const selected=page.locator('.cm-tooltip-autocomplete [role=option][aria-selected=true] .cm-completionLabel');
const list=page.locator('.cm-tooltip-autocomplete');
async function fixture(marked){
  const pos=marked.indexOf('¦');assert.ok(pos>=0);const doc=marked.replace('¦','');
  await page.evaluate(({doc,pos})=>{const ed=window.instantDebug.editor;ed.dispatch({changes:{from:0,to:ed.state.doc.length,insert:doc},selection:{anchor:pos},scrollIntoView:true});ed.focus();},{doc,pos});
  return doc;
}
async function contents(){return page.evaluate(()=>window.instantDebug.editor.state.doc.toString());}
async function caret(){return page.evaluate(()=>window.instantDebug.editor.state.selection.main.head);}
async function pick(key){await selected.waitFor();await page.keyboard.press(key);await list.waitFor({state:'hidden'});}
async function open(){await page.keyboard.press('Control+Space');await selected.waitFor();}
async function expectsSelected(text){
  await page.waitForFunction(expected=>document.querySelector('.cm-tooltip-autocomplete [role=option][aria-selected=true] .cm-completionLabel')?.textContent===expected,text);
}
try{
  await page.goto(url,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>!!window.instantDebug?.editor,null,{timeout:35000});
  const type=text=>page.keyboard.type(text);
  await fixture('A ¦.');
  await type('$');assert.equal(await contents(),'A $$.');assert.equal(await caret(),3);
  await type('x$');assert.equal(await contents(),'A $x$.');assert.equal(await caret(),5);
  await fixture('¦');await type('$$');assert.equal(await contents(),'$$$$');assert.equal(await caret(),2);
  await page.keyboard.press('Backspace');assert.equal(await contents(),'$$');
  await page.keyboard.press('Backspace');assert.equal(await contents(),'');
  await type('$$x$$');assert.equal(await contents(),'$$x$$');assert.equal(await caret(),5);
  for(const sample of ['\\¦','% ¦','\\verb|¦|','$x¦']){
    await fixture(sample);await type('$');
    assert.equal(await contents(),sample.replace('¦','$'));
  }
  await fixture('abc¦');await page.keyboard.press('Control+a');await type('$');
  assert.equal(await contents(),'$abc$');
  checks.push('Inline and display math, paired deletion, selection wrapping and literal contexts');
  const sample=await fixture(slash`\label{eq:alpha}
\label{eq:beta}
См. \eqref{¦}.`);
  await open();await expectsSelected('eq:alpha');
  await page.keyboard.press('ArrowDown');await expectsSelected('eq:beta');
  await pick('Enter');assert.equal(await contents(),sample.replace('\\eqref{}','\\eqref{eq:beta}'));
  await page.keyboard.press('Control+z');assert.equal(await contents(),sample);checks.push('Ctrl+Space, ArrowDown, Enter, document undo');

  await open();await page.keyboard.press('Escape');await list.waitFor({state:'hidden'});
  assert.equal(await contents(),sample);assert.ok(await page.locator('.cm-content').evaluate(e=>e===document.activeElement));checks.push('Escape closes only suggestions, retains text and focus');

  await page.keyboard.press('Escape');await page.keyboard.press('Tab');
  assert.ok(await page.locator('.cm-content').evaluate(e=>e!==document.activeElement));
  assert.equal(await contents(),sample);checks.push('keyboard can leave the editor via Escape + Tab');

  await fixture(slash`\label{eq:mass} \label{sec:setup}
Ссылка \ref¦`);
  await page.keyboard.type('{');await selected.waitFor();await page.keyboard.type('ma');await expectsSelected('eq:mass');
  await pick('Tab');assert.match(await contents(),/\\ref\{eq:mass\}$/);checks.push('typing, automatic brace pairing, fast filtering and Tab accept');

  const multi=await fixture(slash`\bibitem{one} \bibitem[Author]{paper:two} \bibitem{three}
\citep[p. 2]{one, p¦apr:2, three}`);
  await open();await expectsSelected('paper:two');await pick('Enter');assert.equal(await contents(),multi.replace('papr:2','paper:two'));checks.push('multi-cite preserves neighbours and optional argument');

  await fixture(slash`\begin{document}
\begin{proof}
  Текст
\end{¦}`);
  await open();await expectsSelected('\\end{proof}');await pick('Tab');assert.ok((await contents()).endsWith('\\end{proof}'));checks.push('nearest nested environment');

  await fixture(slash`\fr¦`);await open();await expectsSelected('\\frac');await pick('Tab');
  const f1=await caret();assert.equal(await contents(),'\\frac{}{}');await page.keyboard.type('a');await page.keyboard.press('Tab');
  const f2=await caret();assert.ok(f2>f1);await page.keyboard.press('Shift+Tab');assert.equal(await caret(),f1+1);
  await page.keyboard.press('Tab');await page.keyboard.type('b');await page.keyboard.press('Tab');assert.equal(await caret(),(await contents()).length);
  assert.equal(await contents(),'\\frac{a}{b}');checks.push('fraction fields, forward/back Tab, leave after closing brace');

  await fixture(slash`x=\fr¦ca{1}{2}`);await open();await expectsSelected('\\frac');await pick('Tab');
  assert.equal(await contents(),slash`x=\frac{1}{2}`);checks.push('fix command in the middle; keep both arguments');

  for(const s of [slash`% \fr¦`,slash`\begin{verbatim}
\fr¦
\end{verbatim}`]){
    const before=await fixture(s);await page.keyboard.press('Control+Space');
    await page.waitForTimeout(180);assert.equal(await list.count(),0);assert.equal(await contents(),before);
  }checks.push('comments and verbatim never open a popup');

  await page.evaluate(()=>{window.testGhost=true;});await page.waitForTimeout(1200);
  const ghostSample=await fixture('Текст черновика¦');
  await page.keyboard.press('Alt+Backslash');
  await page.locator('.cm-local-ghost').waitFor();
  await open();await page.locator('.cm-local-ghost').waitFor({state:'hidden'});
  await page.keyboard.press('Escape');await list.waitFor({state:'hidden'});assert.equal(await contents(),ghostSample);
  checks.push('optional model ghost yields to semantic menu and one Escape');

  await page.evaluate(()=>{window.testGhost=false;});
  await page.waitForFunction(()=>!document.getElementById('autocomplete-toggle').classList.contains('active'));
  await fixture(slash`\documentclass{article}
\begin{document}
\section{Малые колебания}
\label{sec:oscillations}
Найдём период груза на пружине и проверим размерность.
\begin{equation}
T = 2\pi \sqrt{\frac{m}{k}}\tag{1}
\label{eq:period}
\end{equation}
\subsection{Энергия}
\begin{equation}
E = \frac{mv^2}{2} + \frac{kx^2}{2}\tag{2}
\label{eq:energy}
\end{equation}
Используем уравнение \eqref{eq:¦period} для проверки результата.
\end{document}`);
  await open();await expectsSelected('eq:energy');await page.evaluate(()=>document.fonts.ready);
  await page.waitForFunction(()=>!window.instantDebug.result.issues.length);
  if(process.env.TEST_SCREENSHOT)await page.screenshot({path:process.env.TEST_SCREENSHOT});
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({entry:url,checks,frontendErrors:errors,transport:'local synthetic Tauri IPC, real Chromium input'},null,2));
}finally{await browser.close();await server?.close();}
