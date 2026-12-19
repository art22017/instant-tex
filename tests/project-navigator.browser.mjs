// Production HTML/CSS/CodeMirror. Only the native picker/dispatch transport is
// replaced, using a fresh, real project directory local to this test.
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,readdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {preview} from 'vite';
const {chromium}=createRequire(process.env.PLAYWRIGHT_RESOLVE_FROM||import.meta.url)('playwright');
const root=await mkdtemp(path.join(tmpdir(),'instant-project-browser-'));
await mkdir(path.join(root,'sections'));await mkdir(path.join(root,'figures'));
const longFilename='replicate-drift-observations-using-two-receivers---long-field-log.tex';
const longProject='Optics notebook – Baseline calibration runs at very low frequencies';
const measurementLog=Array.from({length:18},(_,i)=>
  `Run ${i+1}: verify the timing signal against the monitor channel before averaging the two detector readings.

`
).join('');
const contents=String.raw`\documentclass{article}
\usepackage{amsmath}
\begin{document}
\section{Experimental setup}
Set the source frequency to 1 kHz.

${measurementLog}\subsection{Data reduction}
The reference runs use the same gain.
\section{Observations}
After the third trial, record the drift.
\section*{Working notes}
The notes are not numbered.
\end{document}`;
await writeFile(path.join(root,'sections','methods.tex'),contents);
await writeFile(path.join(root,'main.tex'),String.raw`\documentclass{article}
\begin{document}
\section{Field notes}
\input{sections/methods}
\end{document}`);
await writeFile(path.join(root,'refs.bib'),'@article{example, title={Field notes}}');
await writeFile(path.join(root,'sections',longFilename),'A record from a separate run.');
let browser,server;
try{
  server=await preview({preview:{host:'127.0.0.1',port:0,strictPort:false},logLevel:'error'});
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,headless:true,args:['--disable-dev-shm-usage']});
  for(const width of [1440,900,730]){
    const wide=width>1040;
    const ctx=await browser.newContext({viewport:{width,height:820},reducedMotion:'reduce'}),page=await ctx.newPage(),errors=[],log=[],tabs=new Map();
    page.on('pageerror',e=>errors.push(String(e)));
    let activePath=null,folderChosen=false;
    await page.exposeFunction('projectFixtureDispatch',async({command:c,value:v})=>{
      if(c.startsWith('project-'))log.push([c,v?.path||'']);
      if(c==='project-choose'){folderChosen=true;return {id:'fixture',name:longProject};}
      if(c==='file-tab'){if(v.from)tabs.set(v.from,activePath);activePath=tabs.get(v.to)||null;tabs.delete(v.to);return null;}
      if(c==='save-text'){
        if(v.saveAs)activePath=path.join(root,'saved-copy-'+width+'.tex');
        assert.ok(activePath);await writeFile(activePath,v.text);return {name:path.basename(activePath),watch:{id:'saved-item',revision:'r2'}};
      }
      if(c.startsWith('project-')){
        assert.equal(folderChosen,true);assert.equal(v.id,'fixture');
        const abs=path.resolve(root,v.path||'');assert.ok(abs===root||abs.startsWith(root+path.sep));
        if(c==='project-list'){
          const arr=await readdir(abs,{withFileTypes:true});
          return {entries:arr.sort((a,b)=>Number(b.isDirectory())-Number(a.isDirectory())||a.name.localeCompare(b.name)).map(e=>({name:e.name,directory:e.isDirectory(),editable:/\.(tex|bib)$/.test(e.name)})),truncated:false};
        }
        if(c==='project-close'){folderChosen=false;return null;}
        if(c==='project-find-tab'){if(activePath===abs)return {active:true};const found=[...tabs].find(([,p])=>p===abs);return found?{tab:found[0]}:null;}
        if(c==='project-open'){activePath=abs;return {name:path.basename(abs),text:await readFile(abs,'utf8'),assets:{},watch:{id:'fixture-watch',revision:'r1'}};}
      }
      switch(c){
        case 'workspace-load':return {firstRun:true};
        case 'dictionary-load':case 'chats-load':return [];
        case 'tex-status':return {available:false};
        default:return null;
      }
    });
    await page.addInitScript(()=>{window.__TAURI__={event:{listen:async()=>()=>{}},core:{invoke:async(_,v)=>window.projectFixtureDispatch(v)}};});
    await page.goto('http://127.0.0.1:'+server.httpServer.address().port);
    await page.waitForFunction(()=>window.instantDebug?.editor);
    const tool=page.locator('#project-tool-window'),project=page.locator('#tool-project'),structure=page.locator('#tool-structure');
    const view=page.locator('#it-file-toggle');
    const openView=async()=>{if(!await project.isVisible())await page.keyboard.press('Alt+v');};
    const showTool=async control=>{await openView();await control.click();};
    const workbench=page.locator('#workspace');
    const closedWidth=(await workbench.boundingBox()).width;
    const railWidth=wide?46:0;
    assert.equal((await workbench.boundingBox()).x,railWidth);
    assert.equal(await page.locator('#tool-strip').isVisible(),wide);
    assert.equal(await page.locator('.project-rail').count(),0);
    assert.equal(await project.isVisible(),false);
    assert.equal(await tool.isVisible(),false);assert.equal(log.length,0);
    await view.focus();await page.keyboard.press('Alt+v');
    assert.equal(await project.isVisible(),true);
    assert.equal(await project.textContent(),'ProjectAlt+1');
    assert.equal(await structure.textContent(),'StructureAlt+7');
    assert.equal(await project.getAttribute('aria-checked'),'false');
    assert.equal(await structure.getAttribute('aria-checked'),'false');
    assert.notDeepEqual(await project.locator('.it-menu-leading > svg').innerHTML(),await structure.locator('.it-menu-leading > svg').innerHTML());
    await project.focus();await page.keyboard.press('ArrowDown');
    assert.equal(await structure.evaluate(n=>n===document.activeElement),true);
    await page.keyboard.press('Escape');
    assert.equal(await project.isVisible(),false);
    await page.keyboard.press('Alt+7');
    assert.equal(await tool.getByText('No headings in this file').isVisible(),true);
    assert.equal(await tool.getByRole('button',{name:'Go to source'}).evaluate(n=>n===document.activeElement),true);
    await page.keyboard.press('Escape');
    await showTool(project);assert.equal(log.length,0);
    assert.equal(await project.isVisible(),false);
    assert.equal((await tool.boundingBox()).x,railWidth);
    if(wide)assert.ok((await workbench.boundingBox()).width<closedWidth);
    else assert.equal((await workbench.boundingBox()).width,closedWidth);
    assert.equal(await tool.getByText('No project folder open').isVisible(),true);
    const choose=tool.getByRole('button',{name:'Open folder…'});
    assert.equal(await choose.evaluate(n=>n===document.activeElement),true);
    await choose.click();
    const row=(name)=>tool.getByRole('treeitem',{name,exact:true});
    await row('sections').waitFor();
    assert.deepEqual(log,[['project-choose',''],['project-list','']]);
    assert.equal(await row(longProject).getAttribute('title'),longProject);
    await page.waitForFunction(()=>document.activeElement?.dataset?.key==='dir:');
    const grip=tool.getByRole('separator',{name:'Tool window width'});
    let retainedWidth;
    if(wide){
      await grip.focus();await page.keyboard.press('Home');
      assert.equal((await tool.boundingBox()).width,184);
      assert.equal(await tool.locator('.project-tool-header').evaluate(e=>{
        const head=e.getBoundingClientRect();
        return [...e.querySelectorAll('button:not([hidden])')].filter(b=>b.getClientRects().length).every(b=>{
          const r=b.getBoundingClientRect();return r.left>=head.left&&r.right<=head.right+.5&&b.scrollWidth<=b.clientWidth+1;
        });
      }),true,'direct tabs and controls fit at the minimum dock width');
      await page.keyboard.press('Shift+ArrowRight');
      assert.equal((await tool.boundingBox()).width,216);
      await page.keyboard.press('Enter');
      assert.ok((await tool.boundingBox()).width>216);
      // The visible seam is draggable; only the numeric width may persist.
      const rect=await grip.boundingBox();await page.mouse.move(rect.x+2,rect.y+180);
      await page.mouse.down();await page.mouse.move(rect.x+26,rect.y+180);await page.mouse.up();
      retainedWidth=(await tool.boundingBox()).width;
      assert.equal(Number(await page.evaluate(()=>localStorage.getItem('instant-tex:project-dock-width'))),retainedWidth);
      assert.ok(retainedWidth>255);
    }else assert.equal(await grip.isVisible(),false);
    // Keyboard expansion; only the chosen branch is read.
    await row('sections').focus();await page.keyboard.press('ArrowRight');await row('methods.tex').waitFor();
    assert.deepEqual(log.at(-1),['project-list','sections']);
    assert.equal(await row(longFilename).getAttribute('aria-label'),longFilename);
    assert.equal(await row(longFilename).locator('.project-tree-ext').textContent(),'.tex');
    assert.equal(await row(longFilename).locator('.project-tree-stem').evaluate(n=>n.scrollWidth>n.clientWidth),true);
    assert.equal(await row(longFilename).locator('.project-tree-label').getAttribute('title'),longFilename);
    await row('methods.tex').click();
    await page.waitForFunction(()=>window.instantDebug.editor.state.doc.toString().includes('Data reduction'));
    await page.waitForFunction(()=>document.querySelector('#rendered h2')?.textContent?.includes('Data reduction'));
    const visibleHeading=(label)=>page.waitForFunction(wanted=>{
      const scroll=document.getElementById('preview-scroll'),editor=window.instantDebug.editor;
      const h=[...scroll.querySelectorAll('h1,h2')].find(x=>x.textContent.endsWith(wanted));
      if(!h?.offsetHeight||scroll.scrollTop<=0||editor.scrollDOM.scrollTop<=0)return false;
      const hr=h.getBoundingClientRect(),pr=scroll.getBoundingClientRect();
      const p=editor.coordsAtPos(editor.state.selection.main.head),sr=editor.scrollDOM.getBoundingClientRect();
      return hr.top>=pr.top&&hr.bottom<=pr.bottom&&p&&p.top>=sr.top&&p.bottom<=sr.bottom;
    },label);
    const expected=contents.indexOf('\\section{Observations}');
    await showTool(structure);
    assert.equal(await row('Experimental setup').evaluate(n=>n===document.activeElement),true);
    for(const [label,number] of [['Experimental setup','1'],['Data reduction','1.1'],['Observations','2']]){
      await row(label).locator('.project-outline-number').waitFor();
      assert.equal(await row(label).locator('.project-outline-number').textContent(),number);
      assert.equal(await row(label).getAttribute('aria-description'),'Heading number '+number);
    }
    assert.equal(await row('Working notes').locator('.project-outline-number').count(),0);
    await openView();
    assert.equal(await project.getAttribute('aria-checked'),'false');
    assert.equal(await structure.getAttribute('aria-checked'),'true');
    assert.equal(await view.getAttribute('aria-expanded'),'true');
    await page.keyboard.press('Escape');
    await row('Observations').click();await visibleHeading('Observations');
    assert.equal(await page.evaluate(()=>window.instantDebug.editor.state.selection.main.head),expected);
    if(wide)await tool.getByRole('button',{name:'Hide tool window'}).click();
    else {
      assert.equal(await tool.isVisible(),false);
      assert.equal((await workbench.boundingBox()).width,closedWidth);
    }
    // Return to the same file from Project: no duplicate, still bound to the existing tab.
    await showTool(project);await row('methods.tex').click();await page.waitForTimeout(100);
    assert.equal(await page.getByRole('tab',{name:/methods\.tex/}).count(),1);
    assert.equal(log.filter(v=>v[0]==='project-open').length,1);
    await view.focus();await showTool(structure);await row('Experimental setup').focus();await page.keyboard.press('ArrowLeft');
    assert.equal(await row('Data reduction').count(),0);
    const switcher=tool.getByRole('tablist',{name:'Navigator views'});
    const filesTab=switcher.getByRole('tab',{name:'Project',exact:true});
    const structureTab=switcher.getByRole('tab',{name:'Structure',exact:true});
    const callsBeforeSwitch=log.length;
    await filesTab.click();assert.equal(await filesTab.getAttribute('aria-selected'),'true');
    await row('methods.tex').waitFor();
    assert.equal(log.length,callsBeforeSwitch,'switching tabs should not reopen/read the folder');
    await page.keyboard.press('ArrowRight');assert.equal(await structureTab.evaluate(n=>n===document.activeElement),true);
    assert.equal(await structureTab.getAttribute('aria-selected'),'true');
    assert.equal(await row('Data reduction').count(),0,'outline expansion survives local view switches');
    await row('Experimental setup').focus();
    await page.keyboard.press('ArrowRight');await row('Data reduction').waitFor();
    await page.keyboard.press('Escape');assert.equal(await tool.isVisible(),false);
    assert.equal(await view.evaluate(n=>n===document.activeElement),true);
    assert.equal((await workbench.boundingBox()).width,closedWidth);
    assert.equal(await project.isVisible(),false);
    if(!wide){
      // An overlay outside click dismisses without consuming the editor click.
      await showTool(structure);
      await page.locator('#preview-scroll').click({position:{x:50,y:180}});
      assert.equal(await tool.isVisible(),false);
      await showTool(structure);await view.focus();await page.keyboard.press('Escape');
      assert.equal(await tool.isVisible(),false);
      assert.equal(await view.evaluate(n=>n===document.activeElement),true);
      assert.equal((await workbench.boundingBox()).width,closedWidth);
    }
    if(process.env.INSTANT_PROJECT_SHOTS){
      await mkdir(process.env.INSTANT_PROJECT_SHOTS,{recursive:true});
      await openView();await page.screenshot({path:path.join(process.env.INSTANT_PROJECT_SHOTS,'view-'+width+'.png')});
      await page.keyboard.press('Escape');
      await showTool(project);await page.mouse.move(width-24,190);await page.screenshot({path:path.join(process.env.INSTANT_PROJECT_SHOTS,'project-'+width+'.png')});
      await showTool(structure);await row('Data reduction').click();await visibleHeading('Data reduction');
      assert.equal(await page.evaluate(()=>window.instantDebug.editor.state.selection.main.head),contents.indexOf('\\subsection{Data reduction}'));
      if(!wide){
        assert.equal(await tool.isVisible(),false);
        await page.mouse.move(width-24,190);await page.screenshot({path:path.join(process.env.INSTANT_PROJECT_SHOTS,'data-reduction-after-close-'+width+'.png')});
        await showTool(structure);
      }
      assert.equal(await row('Data reduction').getAttribute('aria-selected'),'true');
      await page.mouse.move(width-24,190);await page.screenshot({path:path.join(process.env.INSTANT_PROJECT_SHOTS,'structure-data-reduction-'+width+'.png')});
    }
    if(await tool.isVisible())await tool.getByRole('button',{name:'Hide tool window'}).click();
    await page.keyboard.press('Control+Shift+s');
    await page.getByRole('tab',{name:new RegExp('saved-copy-'+width)}).waitFor();
    assert.equal(await readFile(path.join(root,'saved-copy-'+width+'.tex'),'utf8'),contents);
    await showTool(project);
    assert.equal(await row('methods.tex').getAttribute('aria-selected'),'false');
    await row('methods.tex').click();await page.waitForFunction(()=>window.instantDebug?.editor.state.doc.toString().includes('Data reduction'));
    await page.waitForTimeout(100);
    assert.equal(log.filter(v=>v[0]==='project-open').length,2);
    const beforeReload=log.length;
    folderChosen=false;
    await page.reload();await page.waitForFunction(()=>window.instantDebug?.editor);
    assert.equal(await tool.isVisible(),false);
    assert.equal(await project.isVisible(),false);
    assert.equal(log.length,beforeReload);
    await showTool(project);assert.equal(await tool.getByText('No project folder open').isVisible(),true);
    assert.equal(log.length,beforeReload);
    assert.deepEqual(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.includes('project'))),wide?['instant-tex:project-dock-width']:[]);
    if(wide)assert.equal((await tool.boundingBox()).width,retainedWidth);
    assert.deepEqual(errors,[]);await ctx.close();console.log(width+'px: full width at rest, View menu keyboard and active marks, direct focus, lazy scoped tree, Save As and no persisted grant passed');
  }
}finally{await browser?.close();await server?.close();await rm(root,{recursive:true,force:true});}
