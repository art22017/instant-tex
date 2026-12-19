// Trusted keys against production Chromium and synthetic Tauri file-watch IPC.
// npm run build && CHROMIUM_EXECUTABLE=/path/to/chromium node tests/work-review-watcher.browser.mjs
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {preview} from 'vite';

const require=createRequire(process.env.PLAYWRIGHT_RESOLVE_FROM||import.meta.url);
let playwright;
try {playwright=require('playwright');} catch(error) {
  if(error.code!=='MODULE_NOT_FOUND')throw error;
  playwright=require('playwright-core');
}
const server=await preview({
  build:{outDir:process.env.INSTANT_TEX_TEST_DIST||'dist'},
  preview:{host:'127.0.0.1',port:0,strictPort:false},logLevel:'error',
});
const origin='http://127.0.0.1:'+server.httpServer.address().port;
const first=['\\documentclass{article}','\\begin{document}','SYNTHETIC SOURCE.','\\end{document}',''].join('\n');
const version=text=>first.replace('SYNTHETIC SOURCE.',text);
const d1=version('FIRST DISK REVISION.'),d2=version('SECOND DISK REVISION.'),d3=version('THIRD DISK REVISION.');
const local=version('KEEP THIS LOCAL EDIT.'),d4=version('FOURTH DISK REVISION.'),accepted=version('APPROVED NEW TEXT.');
const stale=version('MUST NOT APPLY THIS MODEL OUTPUT.');
let browser;
try {
  browser=await playwright.chromium.launch({
    executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,headless:true,args:['--disable-dev-shm-usage'],
  });
  for(const [width,layout] of [[1280,'split'],[800,'write']]){
    const context=await browser.newContext({viewport:{width,height:780},reducedMotion:'reduce',serviceWorkers:'block',acceptDownloads:false});
    const outside=[];
    await context.route('**/*',request=>{
      const r=request.request();
      if(new URL(r.url()).origin!==origin||r.method()!=='GET'){outside.push(r.url());return request.abort();}
      return request.continue();
    });
    await context.addInitScript(text=>{
      const listeners=new Map(),calls=[];
      const notify=(event,payload)=>listeners.get(event)?.forEach(fn=>fn({payload}));
      const state={phase:'ready',session:'synthetic-session',models:[{id:'qa-tex',label:'Synthetic local IPC'}]};
      const tab={id:'keyboard-doc',name:'Keyboard Fixture.tex',text,dirty:false,assets:{},
        sync:{watch:{id:'synthetic-watch',revision:'r0'},base:{text,assets:{}},pending:null}};
      let work=null;
      window.watchWorkFixture={
        calls,
        change:(text,revision)=>notify('file-event',{id:'synthetic-watch',revision,type:'changed',text,assets:{}}),
        propose:replacement=>{
          if(!work)throw new Error('No explicit Work request');
          notify('ai-event',{id:work.id,type:'work-proposal',proposal:{decision:'replace',summary:'Synthetic proposal',replacement}});
          notify('ai-event',{id:work.id,type:'done'});work=null;
        },
      };
      window.__TAURI__={
        event:{listen:async(event,fn)=>{const fns=listeners.get(event)||[];fns.push(fn);listeners.set(event,fns);return()=>{};}},
        core:{invoke:async(_,{command,value})=>{
          calls.push({command,value:structuredClone(value)});
          if(command==='workspace-load')return {version:1,active:tab.id,recent:[tab.id],tabs:[tab]};
          if(command==='codex-status'||command==='codex-models')return structuredClone(state);
          if(command==='codex-work'){
            if(work||value.session!==state.session||value.model!=='qa-tex')throw new Error('unexpected Work dispatch');
            work=value;return true;
          }
          if(command==='appearance-load')return {theme:'midnight'};
          if(command==='autocomplete-status')return {available:false,installed:false};
          return null;
        }},
      };
    },first);
    const page=await context.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(7500);
    await page.goto(origin+'/');

    const editor=page.locator('#editor .cm-content'),question=page.locator('#ai-question');
    const reviewButton=page.getByRole('button',{name:'Review edit',exact:true});
    const work=page.getByRole('tab',{name:'Work',exact:true});
    const review=page.getByRole('dialog',{name:'Review edit'});
    const conflict=page.getByRole('dialog',{name:'File changed on disk'});
    const compare=page.getByRole('button',{name:'Compare',exact:true});
    const key=page.keyboard;
    const content=()=>page.evaluate(()=>window.instantDebug.editor.state.doc.toString());
    const at=value=>page.waitForFunction(v=>window.instantDebug?.editor?.state.doc.toString()===v,value);
    const status=text=>page.waitForFunction(v=>document.querySelector('#ai-status')?.textContent===v,text);
    const focus=id=>page.waitForFunction(v=>document.activeElement.id===v,id);
    const activate=async control=>{await control.focus();await key.press('Enter');};
    const change=(text,revision)=>page.evaluate(({text,revision})=>window.watchWorkFixture.change(text,revision),{text,revision});
    const propose=text=>page.evaluate(v=>window.watchWorkFixture.propose(v),text);
    const calls=command=>page.evaluate(k=>window.watchWorkFixture.calls.filter(c=>c.command===k),command);
    const reviewClosed=()=>review.waitFor({state:'hidden'});
    const queued=()=>page.getByText('File changed on disk. Review the proposed edit before merging.',{exact:true}).waitFor();
    let sends=0;
    async function send(expected){
      if(sends)await activate(page.locator('#ai-new'));
      await activate(work);
      await question.fill('Synthetic explicit Work request '+(sends+1));
      await key.press('Enter');sends++;
      await page.waitForFunction(n=>window.watchWorkFixture.calls.filter(c=>c.command==='codex-work').length===n,sends);
      const {context,selection,history}=(await calls('codex-work')).at(-1).value;
      assert.equal(context,expected);assert.equal(selection,'');assert.equal(history,undefined);
    }
    async function openReview(expected){
      await activate(reviewButton);await review.waitFor();await focus('work-reject');
      assert.equal(await page.locator('#work-before').textContent(),expected);
    }
    async function apply(){
      await key.press('Tab');await focus('work-accept');await key.press('Enter');await reviewClosed();
    }

    await at(first);
    if(layout==='write'){await page.click('#it-view-toggle');await page.click('[data-layout-mode=write]');}
    assert.equal(await page.locator('#workspace').evaluate(e=>e.classList.contains('writing-only')),layout==='write');
    await key.press('Alt+v');await page.getByRole('menuitem',{name:'Ask about the document…',exact:true}).click();
    await page.click('.codex-models .utility-choice-trigger');await page.getByRole('option',{name:'Synthetic local IPC'}).click();

    // A source revision before a proposal arrives invalidates that proposal.
    await send(first);await change(d1,'r1');await at(d1);await propose(stale);
    await status('The document changed. Request the edit again.');
    assert.equal(await reviewButton.count(),0);

    // Stale Apply is denied; the close reconsiders the queued disk revision.
    await send(d1);await propose(stale);await openReview(d1);
    await change(d2,'r2');await queued();assert.equal(await content(),d1);
    await apply();await status('Edit out of date; source unchanged');await at(d2);
    await focus('ai-question');assert.equal(await reviewButton.count(),0);
    assert.equal(await page.locator('#file-sync').isVisible(),false);

    // Reject is the default key action. It also releases a pending watcher,
    // without taking anything from the proposal or asking the user to type.
    await send(d2);await propose(stale);await openReview(d2);
    await change(d3,'r3');await queued();assert.equal(await content(),d2);
    await key.press('Enter');await reviewClosed();await at(d3);
    await status('Edit rejected');await focus('ai-question');
    assert.equal(await page.locator('#file-sync').isVisible(),false);

    // Escape releases the watcher too; a true overlap must preserve both
    // versions for explicit conflict review, not overwrite the local edit.
    await editor.focus();await key.press('Control+a');await key.insertText(local);await at(local);
    await send(local);await propose(stale);await openReview(local);
    await change(d4,'r4');await queued();await key.press('Escape');await reviewClosed();await compare.waitFor();
    assert.equal(await content(),local);
    assert.equal(await reviewButton.isDisabled(),false,'an unaccepted proposal remains available against the unchanged local text');
    await activate(compare);await conflict.waitFor();
    const versions=await conflict.locator('pre').allTextContents();
    assert.ok(versions.some(v=>v.includes('KEEP THIS LOCAL EDIT.')));
    assert.ok(versions.some(v=>v.includes('FOURTH DISK REVISION.')));
    await conflict.locator('input[value=remote]').focus();await key.press('Space');
    await activate(conflict.getByRole('button',{name:'Apply choices',exact:true}));
    await conflict.waitFor({state:'hidden'});await at(d4);

    // Fresh explicit Apply works after resolving the real external revision,
    // and focus returns to the editor for follow-up typing, not disk IO.
    await send(d4);await propose(accepted);await openReview(d4);
    assert.equal(await page.locator('#work-after').textContent(),accepted);
    await apply();await at(accepted);await status('Edit applied to draft');
    await page.waitForFunction(()=>document.activeElement?.matches('.cm-content'));
    await key.insertText('Z');assert.equal(await content(),accepted+'Z');
    assert.equal(sends,5);
    for(const name of ['save-text','codex-login','codex-open-login','ai-start','ai-key','work-start','work-decision']){
      assert.equal((await calls(name)).length,0,name);
    }
    assert.deepEqual(outside,[]);assert.deepEqual(errors,[]);await context.close();
    console.log(`${width} ${layout}: stale before completion, stale Apply, Reject and Escape with watched revisions; fresh keyboard Apply and focus. No saves/egress.`);
  }
} finally {await browser?.close();await new Promise(done=>server.httpServer.close(done));}
