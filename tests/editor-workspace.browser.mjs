// Large-workspace and keyboard QA on the actual app. Native IPC, documents
// and .bib assets are disposable fixtures; no credentials, filesystem scan,
// network service, real OS input method, or partner documents are used.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=process.env.INSTANT_TEX_ROOT||fileURLToPath(new URL('../',import.meta.url));
const sample=await readFile(path.join(root,'examples/lab.tex'),'utf8');
const ids=Array.from({length:500},(_,i)=>String(i+1).padStart(3,'0'));
const paragraphs=ids.map(i=>String.raw`\paragraph{Измерение ${i}}\label{trial:${i}}
Значения серии ${i} проверены по протоколу; оценка периода дана в формуле \eqref{eq:two}.`).join('\n\n');
const bibliography=ids.map(i=>'@article{source:'+i+', title={Протокол серии '+i+'}, author={Иванов}, year=2026}').join('\n');
const large=sample.replace('\\end{document}',paragraphs+String.raw`

\section{Вывод}
Результат: \ref{}.
Литература: \cite{}.
\bibliography{work}
\end{document}`);
const small=String.raw`\section{Вторая вкладка}\label{second:only}
Ссылка: \ref{}.
\cite{}\bibliography{work}`;
const workspace={version:1,active:'A',recent:['A','B'],tabs:[
  {id:'A',name:'лабораторный-журнал.tex',dirty:false,text:large,assets:{'work.bib':{mime:'application/x-bibtex',data:bibliography}}},
  {id:'B',name:'вторая-работа.tex',dirty:false,text:small,assets:{'work.bib':{mime:'application/x-bibtex',data:'@book{second:book, title={Вторая работа}}'}}},
]};
const server=await createServer({root,server:{host:'127.0.0.1',port:0,strictPort:false},logLevel:'error'});
await server.listen();
let browser;
const failures=[];
const summary={seed:'examples/lab.tex + synthetic measurement paragraphs / local BibTeX',addedLabels:500,attachedEntries:500,chars:large.length,bibChars:bibliography.length,checks:[],timing:{}};
try{
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,headless:true,args:['--disable-dev-shm-usage']});
  const page=await browser.newPage({viewport:{width:1280,height:820},reducedMotion:'reduce'});page.setDefaultTimeout(8000);
  const cdp=await page.context().newCDPSession(page);const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(ws=>{
    let saved=ws,appearance=null;window.testGhost=false;
    window.__TAURI__={core:{invoke:async (_,{command,value}={})=>{
      switch(command){
        case 'workspace-load':return saved;
        case 'workspace-save':saved=value;return true;
        case 'appearance-load':return appearance;
        case 'appearance-save':appearance=value;return true;
        case 'dictionary-load':case 'chats-load':return [];
        case 'ai-config':return {workEnabled:false,hasKey:false,models:[]};
        case 'autocomplete-status':return {phase:window.testGhost?'on':'off',device:'cpu',deviceName:'QA',inlineMiddle:true,maxTokens:12,epoch:window.testGhost?2:1,root:'fixture'};
        case 'autocomplete-complete':return {text:' продолжение',elapsedMs:1};
        default:return null;
      }
    }},event:{listen:async()=>()=>{}}};
  },workspace);
  const t0=performance.now();await page.goto('http://127.0.0.1:'+server.httpServer.address().port,{waitUntil:'domcontentloaded',timeout:30000});
  await page.waitForFunction(()=>window.instantDebug?.editor?.state.doc.toString().includes('trial:500'),null,{timeout:30000});
  await page.evaluate(()=>document.fonts.ready);summary.timing.fixtureOpenMs=Math.round(performance.now()-t0);
  const list=page.locator('.cm-tooltip-autocomplete'),selected=list.locator('[role=option][aria-selected=true] .cm-completionLabel');
  const activeTab=page.locator('#document-tabs .tab-label[aria-selected=true]');
  async function go(needle,offset=needle.length){
    await page.evaluate(({needle,offset})=>{
      const v=window.instantDebug.editor,at=v.state.doc.toString().lastIndexOf(needle);if(at<0)throw Error('missing anchor: '+needle);
      v.dispatch({selection:{anchor:at+offset},scrollIntoView:true});v.focus();
    },{needle,offset});
  }
  async function expectSelection(label){
    await page.waitForFunction(v=>document.querySelector('.cm-tooltip-autocomplete [aria-selected=true] .cm-completionLabel')?.textContent===v,label);
  }
  async function open(){
    await page.keyboard.press('Control+Space');await selected.waitFor();
  }
  async function close(){await page.keyboard.press('Escape');await list.waitFor({state:'hidden'});}
  async function doc(){return await page.evaluate(()=>window.instantDebug.editor.state.doc.toString());}
  async function undoTyped(target){for(let i=0;i<20&&await doc()!==target;i++)await page.keyboard.press('Control+z');assert.ok((await doc())===target,'undo must restore the exact fixture');}
  async function measureOpen(needle){
    const times=[];
    for(let i=0;i<10;i++){
      await go(needle,needle.length-1);
      await page.evaluate(()=>{
        const attach=event=>{
          if(!(event.code==='Space'&&event.ctrlKey))return;
          window.removeEventListener('keydown',attach,true);
          const start=performance.now(),observer=new MutationObserver(()=>{
            if(document.querySelector('.cm-tooltip-autocomplete [role=option][aria-selected=true]')){
              window.testPopupMs=performance.now()-start;observer.disconnect();
            }
          });
          observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-selected']});
        };
        window.testPopupMs=null;window.addEventListener('keydown',attach,true);
      });
      await open();await page.waitForFunction(()=>window.testPopupMs!=null);
      times.push(await page.evaluate(()=>window.testPopupMs));await close();
    }
    const sorted=times.slice().sort((a,b)=>a-b);
    return {n:times.length,medianMs:+((sorted[4]+sorted[5])/2).toFixed(1),maxMs:+sorted.at(-1).toFixed(1)};
  }
  await go('\\ref{}',5);await open();assert.ok((await list.locator('[role=option]').count())<=100);
  await page.keyboard.type('499');await expectSelection('trial:499');await page.keyboard.press('Enter');
  assert.ok((await doc()).includes('Результат: \\ref{trial:499}.'));
  await undoTyped(large);
  summary.checks.push('typed result 499 of 500 among real CodeMirror options, ≤100 DOM rows, insertion and undo');
  await go('\\cite{}',6);await open();await page.keyboard.type('500');await expectSelection('source:500');
  await page.keyboard.press('Tab');assert.ok((await doc()).includes('Литература: \\cite{source:500}.'));
  await undoTyped(large);summary.checks.push('500th key of referenced, attached BibTeX file, insertion and undo');
  summary.timing.labelsKeydownToSelectedDOM=await measureOpen('\\ref{}');
  summary.timing.citationsKeydownToSelectedDOM=await measureOpen('\\cite{}');

  await go('\\cite{}',6);await open();await page.keyboard.press('Control+Tab');
  await page.waitForFunction(()=>window.instantDebug.editor.state.doc.toString().includes('second:only'));
  await list.waitFor({state:'hidden'});assert.match(await activeTab.textContent(),/вторая-работа/);
  await go('\\cite{}',6);await open();await expectSelection('second:book');assert.deepEqual(await list.locator('.cm-completionLabel').allTextContents(),['second:book']);
  await page.keyboard.press('Control+Tab');await page.waitForFunction(()=>window.instantDebug.editor.state.doc.toString().includes('trial:500'));
  if(await list.isVisible()){failures.push('returning to a tab revived its stale completion popup');await close();}
  else summary.checks.push('tab switches discard both open popups; same work.bib filename never leaks keys between tabs');

  await page.evaluate(()=>{window.testGhost=true;});
  await page.waitForFunction(()=>document.getElementById('autocomplete-toggle').classList.contains('active'));
  await go('Литература:');await page.keyboard.press('Alt+Backslash');await page.locator('.cm-local-ghost').waitFor();
  await page.keyboard.press('Control+Tab');await page.waitForFunction(()=>window.instantDebug.editor.state.doc.toString().includes('second:only'));
  await page.keyboard.press('Control+Tab');await page.waitForFunction(()=>window.instantDebug.editor.state.doc.toString().includes('trial:500'));
  await page.waitForTimeout(80);
  if(await page.locator('.cm-local-ghost').count())failures.push('returning revived a stale inline model suggestion');
  else summary.checks.push('switching away and back never revives an old inline suggestion');
  await page.evaluate(()=>{window.testGhost=false;});
  await page.waitForFunction(()=>!document.getElementById('autocomplete-toggle').classList.contains('active'));
  await go('\\ref{}',5);await page.keyboard.down('ControlLeft');await page.keyboard.down('AltRight');
  await page.keyboard.press('Space');await page.keyboard.up('AltRight');await page.keyboard.up('ControlLeft');
  await page.waitForTimeout(180);assert.equal(await list.count(),0);
  summary.checks.push('Ctrl+right Alt+Space does not open lexical menu (AltGr chord simulation, Chromium Linux)');

  await go('\\ref{}',5);await open();
  const firstFrame=await page.evaluate(async()=>{
    const ev=window.instantDebug.editor;
    ev.contentDOM.dispatchEvent(new CompositionEvent('compositionstart',{data:'',bubbles:true}));
    await Promise.resolve();
    const snapshot={started:ev.compositionStarted,composing:ev.composing,menu:!!document.querySelector('.cm-tooltip-autocomplete')};
    ev.contentDOM.dispatchEvent(new CompositionEvent('compositionend',{data:'',bubbles:true}));
    return snapshot;
  });
  assert.ok(firstFrame.started&&!firstFrame.composing,'simulated preedit start reached real CodeMirror');
  if(firstFrame.menu){failures.push('semantic popup still visible in first IME frame');await close();}
  else summary.checks.push('first IME frame dismisses prior suggestions before the candidate keys arrive');
  await go('\\ref{}',5);await open();await cdp.send('Input.imeSetComposition',{text:'日本',selectionStart:2,selectionEnd:2});
  await page.waitForFunction(()=>window.instantDebug.editor.composing);
  await page.keyboard.press('Control+Space');await page.waitForTimeout(180);assert.equal(await list.count(),0);
  await cdp.send('Input.insertText',{text:'日本'});await page.waitForFunction(()=>!window.instantDebug.editor.composing);
  assert.ok((await doc()).includes('\\ref{日本}'));
  summary.checks.push('Chromium CDP IME composition/candidate commit survives Ctrl+Space without accepting a LaTeX suggestion');

  if(await page.locator('#it-file-menu').count()){
    await go('\\cite{}',6);await open();await page.keyboard.press('F10');
    await page.locator('#it-file-menu').waitFor();await list.waitFor({state:'hidden'});
    await page.keyboard.press('Escape');await page.locator('#it-file-menu').waitFor({state:'hidden'});
    assert.ok(await page.locator('.cm-content').evaluate(el=>el===document.activeElement),'F10 should restore the invoking editor');
    await page.locator('#tool-strip [data-tool=settings]').click();await page.locator('#settings-dialog').waitFor();
    await page.keyboard.press('Escape');await page.locator('#settings-dialog').waitFor({state:'hidden'});
    assert.ok(await page.locator('#tool-strip [data-tool=settings]').evaluate(el=>el===document.activeElement));
    await go('\\cite{}',6);await open();await close();
    summary.checks.push('integrated chrome: completion yields to F10 menu; appearance Escape restores trigger focus and editor completion can reopen');
  }
  assert.deepEqual(errors,[]);summary.frontendErrors=errors;summary.failures=failures;console.log(JSON.stringify(summary,null,2));assert.deepEqual(failures,[]);
}catch(e){console.error(JSON.stringify({partial:summary,failures},null,2));throw e;}finally{await browser?.close();await server.close();}
