// Production browser exercise; only the native profile bridge is mocked.
// Build first, then CHROMIUM_EXECUTABLE=/path/to/chromium node tests/outline-load.browser.mjs.
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {preview} from 'vite';
const {chromium}=createRequire(process.env.PLAYWRIGHT_RESOLVE_FROM||import.meta.url)('playwright');
const area=await mkdtemp(path.join(tmpdir(),'it-outline-load-'));
const workfile=path.join(area,'spectrometer-run-notebook.tex');
const pad=n=>String(n).padStart(2,'0');
const run=n=>'Run '+pad(n);
const analysis=(n,j)=>run(n)+' channel '+j;
const count=36*6;
const body=Array.from({length:36},(_,k)=>{
  const n=k+1;
  return '\\section{'+run(n)+'}\nCalibration record '+n+'.\n\n'+Array.from({length:5},(_,i)=>
    '\\subsection{'+analysis(n,i+1)+'}\n\nThe monitor signal remained stable while collecting samples.\n\n'
  ).join('');
}).join('\n');
await writeFile(workfile,'\\documentclass{article}\n\\begin{document}\n'+body+'\\end{document}\n');
const doc=await readFile(workfile,'utf8');
let browser,server;
try{
  server=await preview({preview:{host:'127.0.0.1',port:0,strictPort:false},logLevel:'error'});
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,headless:true,args:['--disable-dev-shm-usage']});
  const context=await browser.newContext({viewport:{width:1440,height:840},reducedMotion:'reduce'}),page=await context.newPage(),errors=[],calls=[];
  page.on('pageerror',e=>errors.push(String(e)));
  const tab='d15fecca-1bea-4197-8edf-c4a9d7958033';
  await page.exposeFunction('outlineDispatch',async({command:c})=>{
    if(c.startsWith('tex-')||c.startsWith('project-'))calls.push(c);
    if(c==='workspace-load')return {version:1,active:tab,tabs:[{id:tab,name:path.basename(workfile),text:doc,assets:{},dirty:false}],recent:[tab]};
    if(c==='dictionary-load'||c==='chats-load')return [];
    if(c==='tex-info')return {available:true,source:'path'};
    if(c==='tex-build')throw new Error('Outline must not start a build');
    return null;
  });
  await page.addInitScript(()=>{window.__TAURI__={event:{listen:async()=>()=>{}},core:{invoke:async(_,v)=>window.outlineDispatch(v)}};});
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port);
  await page.waitForFunction(()=>window.instantDebug?.editor.state.doc.toString().includes('Run 36 channel 5'));
  const view=page.locator('#it-view-toggle');
  const tool=page.locator('#project-tool-window');
  const editor=page.locator('.cm-content');
  const tree=tool.getByRole('tree',{name:'Document headings'});
  const row=s=>tree.getByRole('treeitem',{name:s,exact:true});
  async function pick(label){
    const wanted=page.getByRole('menuitemradio',{name:label,exact:true});
    await view.click();await wanted.click();
  }
  async function showStructure(){
    if(await tool.isVisible())return;
    await page.keyboard.press('Alt+v');await page.getByRole('menuitemradio',{name:'Structure',exact:true}).click();
  }
  await showStructure();await row(analysis(36,5)).locator('.project-outline-number').waitFor();
  assert.equal(await tree.getByRole('treeitem').count(),count);
  assert.equal(await row(analysis(36,5)).locator('.project-outline-number').textContent(),'36.5');
  await page.evaluate(()=>{
    const e=window.instantDebug.editor,p=e.state.doc.toString().indexOf('Calibration record 1.')+'Calibration record 1.'.length;
    e.dispatch({selection:{anchor:p}});e.focus();
    const host=document.querySelector('#project-tool-window .project-tool-content');
    const original=host.querySelector('[role=tree]'),nodes=[...original.children];
    let removedTrees=0,removedRows=0;
    new MutationObserver(list=>{
      for(const m of list)for(const n of m.removedNodes){
        if(n.nodeType!==1)continue;
        if(n.getAttribute('role')==='tree'){removedTrees++;removedRows+=n.children.length;}
        else if(n.getAttribute('role')==='treeitem')removedRows++;
      }
    }).observe(host,{subtree:true,childList:true});
    window.outlineProbe=()=>({sameTree:original.isConnected,liveRows:nodes.filter(n=>n.isConnected).length,removedTrees,removedRows});
  });
  await page.keyboard.type(' Repeat the check tomorrow.',{delay:12});
  await page.waitForFunction(()=>window.instantDebug.editor.state.doc.toString().includes('Repeat the check tomorrow.'));
  await row(analysis(36,5)).locator('.project-outline-number').waitFor();
  const afterTyping=await page.evaluate(()=>({...window.outlineProbe(),sourceFocused:window.instantDebug.editor.hasFocus}));
  assert.equal(await tree.getByRole('treeitem').count(),count);
  await row(run(4)).focus();await page.keyboard.press('ArrowLeft');
  assert.equal(await row(analysis(4,3)).count(),0);
  await row(analysis(3,3)).focus();
  await page.evaluate(()=>{
    const e=window.instantDebug.editor,p=e.state.doc.toString().indexOf('Calibration record 1.');
    e.dispatch({changes:{from:p,insert:'Updated '}});
  });
  await row(analysis(36,5)).locator('.project-outline-number').waitFor();
  const afterShift={
    focused:await row(analysis(3,3)).evaluate(n=>n===document.activeElement),
    stillFolded:await row(analysis(4,3)).count()===0,
    finalNumber:await row(analysis(36,5)).locator('.project-outline-number').textContent()
  };
  // Renaming a heading with the same hierarchy should change only its label.
  await editor.focus();
  await page.evaluate(()=>{
    const e=window.instantDebug.editor,p=e.state.doc.toString().indexOf('Run 01 channel 1')+'Run 01 channel 1'.length;
    e.dispatch({selection:{anchor:p}});
    window.renamingBefore=document.querySelector('#project-tool-window [aria-label="Run 01 channel 1"]');
    e.focus();
  });
  await page.keyboard.type(' results',{delay:12});
  await row('Run 01 channel 1 results').waitFor();
  const renameIdentity=await row('Run 01 channel 1 results').evaluate(n=>n===window.renamingBefore);
  let layoutMatches={};
  for(const [label,cls,target] of [['Source only','writing-only',analysis(23,2)],['Output only','preview-only',analysis(27,4)]]){
    await pick(label);await showStructure();await row(target).click();
    await page.waitForFunction(({target,cls})=>{
      const w=document.getElementById('workspace'),editor=window.instantDebug.editor;
      const line=editor.state.doc.lineAt(editor.state.selection.main.head);
      if(!w.classList.contains(cls)||!line.text.includes(target))return false;
      if(cls==='preview-only'){
        const s=document.getElementById('preview-scroll');
        const h=[...s.querySelectorAll('h2')].find(x=>x.textContent.endsWith(target));
        return !!h&&h.getBoundingClientRect().top>=s.getBoundingClientRect().top&&h.getBoundingClientRect().bottom<=s.getBoundingClientRect().bottom;
      }
      return editor.hasFocus;
    },{target,cls});
    layoutMatches[label]=true;
  }
  const compile=calls.filter(c=>c==='tex-build');
  const report={headings:count,afterTyping,afterShift,renameIdentity,layoutMatches,compile,errors,calls};
  console.log(JSON.stringify(report,null,2));
  assert.deepEqual(errors,[]);assert.deepEqual(compile,[]);
  if(process.env.IT_OUTLINE_BASELINE==='1'){
    assert.equal(afterTyping.sameTree,false);assert.ok(afterTyping.removedRows>=216);
  }else{
    assert.deepEqual(afterTyping,{sameTree:true,liveRows:count,removedTrees:0,removedRows:0,sourceFocused:true});
    assert.deepEqual(afterShift,{focused:true,stillFolded:true,finalNumber:'36.5'});
    assert.equal(renameIdentity,true);
  }
  await context.close();
}finally{await browser?.close();await server?.close();await rm(area,{recursive:true,force:true});}
