// Production frontend, disposable local IPC states only; no sign-in page,
// account, model request, or saved user workspace is involved.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {preview} from 'vite';
const {chromium}=createRequire(process.env.PLAYWRIGHT_RESOLVE_FROM||import.meta.url)('playwright');
const server=await preview({preview:{host:'127.0.0.1',port:0},logLevel:'error'});
const url='http://127.0.0.1:'+server.httpServer.address().port,shots=process.env.INSTANT_TEX_CODEX_CONNECTION_SHOTS;
const manuscript=await readFile(new URL('./fixtures/instant-compat.tex',import.meta.url),'utf8');
const saved={id:'offline-chat',created:1600000000000,mode:'ask',turns:[
 {mode:'ask',provider:'codex',question:'Local fixture question',answer:'This saved answer stays visible.',status:'Done'}
]};
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,headless:true,args:['--disable-dev-shm-usage']});
const errors=[],remote=[],sizes=[];
const open=async page=>{
 await page.locator('.cm-content').focus();
 await page.keyboard.press('Alt+v');
 await page.getByRole('menuitem',{name:'Ask about the document…',exact:true}).click();
 await page.locator('#ai-panel').waitFor();
};
const focus=(page,selector)=>page.waitForFunction(s=>document.activeElement===document.querySelector(s),selector);
const snap=async (page,name)=>{if(shots){await mkdir(shots,{recursive:true});await page.screenshot({path:join(shots,name+'.png'),animations:'disabled'});}};
try{
 for(const [width,height,native,colorScheme] of [[1100,800,true,'light'],[800,600,true,'dark'],[440,550,true,'dark'],[540,480,false,'light']]){
  const context=await browser.newContext({viewport:{width,height},reducedMotion:'reduce',colorScheme});
  await context.route('**/*',route=>{
    const target=route.request().url();
    if(target.startsWith(url+'/')||/^(?:blob|data):/.test(target))return route.continue();
    remote.push(target);return route.abort();
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(7500);
  if(native)await context.addInitScript(({saved,manuscript})=>{
    let state={phase:'signed_out'},release=null,events=[];
    const publish=next=>{state=next;events.forEach(fn=>fn({payload:next}));};
    window.__codeFixture={calls:[],publish,endPending:()=>{const go=release;release=null;go?.();}};
    window.__TAURI__={core:{invoke:async(_,{command})=>{
      window.__codeFixture.calls.push(command);
      if(command==='workspace-load')return {version:1,active:'draft',recent:['draft'],tabs:[
        {id:'draft',name:'measurement.tex',text:manuscript,assets:{},dirty:false}
      ]};
      if(command==='chats-load')return [saved];
      if(command==='dictionary-load')return [];
      if(command==='codex-status')return state;
      if(command==='codex-login')return new Promise(r=>release=()=>r(state));
      if(command==='codex-cancel-login'){publish({phase:'signed_out'});return state;}
      if(command==='codex-logout'){publish({phase:'signed_out'});return state;}
      return null;
    }},event:{listen:async(name,call)=>{if(name==='codex-status')events.push(call);return()=>{};}}};
  },{saved,manuscript});
  await page.goto(url);await open(page);
  const panel=page.locator('#ai-panel'),login=panel.getByRole('button',{name:'Sign in to ChatGPT',exact:true});
  const expectCompact=async()=>{
    assert.equal(await panel.evaluate(node=>node.classList.contains('connection-only')),true);
    for(const selector of ['#ai-form','#ai-answer','.ai-answer-tools','#ai-new','#ai-settings','.ai-modes'])
      assert.equal(await panel.locator(selector).isVisible(),false,selector);
    assert.equal(await panel.getByRole('button',{name:'Chat history',exact:true}).isVisible(),true);
    const box=await panel.boundingBox();assert.ok(box.height<240&&box.width<=360.5,box);
    assert.ok(box.y>=48&&box.y+box.height<=height&&box.x>=0&&box.x+box.width<=width,box);
    return box;
  };
  sizes.push({viewportWidth:width,native,...await expectCompact()});
  if(!native){
    assert.equal(await login.isVisible(),false);
    assert.match(await panel.locator('.codex-state').innerText(),/available in the desktop app/i);
    await focus(page,'#ai-close');await page.keyboard.press('Escape');
    await panel.waitFor({state:'hidden'});await focus(page,'.cm-content');await context.close();continue;
  }
  await focus(page,'[data-codex=login]');
  assert.equal(await login.isEnabled(),true);
  assert.match(await panel.locator('.codex-note').innerText(),/active document.*session.s chat.*Attachments are not shared/i);
  assert.equal(await page.evaluate(()=>__codeFixture.calls.includes('codex-login')),false);
  if(width===1100)await snap(page,'chatgpt-sign-in-compact-1100');
  await page.keyboard.press('Enter');
  await page.waitForFunction(()=>__codeFixture.calls.filter(c=>c==='codex-login').length===1);
  await focus(page,'[data-codex=login]');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(()=>__codeFixture.calls.filter(c=>c==='codex-login').length),1,'pending login action is not duplicated');
  await page.evaluate(()=>__codeFixture.publish({phase:'connecting'}));
  await focus(page,'[data-codex=cancel-login]');
  await page.evaluate(()=>__codeFixture.publish({phase:'device_code',userCode:'QA12-TEST'}));
  await focus(page,'#codex-user-code');
  assert.equal(await panel.locator('#codex-user-code').inputValue(),'QA12-TEST');
  assert.equal(await panel.getByRole('button',{name:'Open OpenAI sign-in page'}).isVisible(),true);
  assert.equal(await panel.locator('#ai-form').isVisible(),false);
  if(width===1100)await snap(page,'chatgpt-device-code-compact-1100');
  await panel.getByRole('button',{name:'Cancel sign-in'}).focus();await page.keyboard.press('Enter');
  await focus(page,'[data-codex=login]');
  await page.evaluate(()=>__codeFixture.endPending());
  assert.equal(await panel.locator('#codex-user-code').inputValue(),'');
  await expectCompact();
  await panel.getByRole('button',{name:'Chat history',exact:true}).click();
  await panel.getByRole('button',{name:/Local fixture question/}).click();
  const answer=panel.getByRole('region',{name:'Chat transcript'});
  assert.match(await answer.innerText(),/This saved answer stays visible/);
  await focus(page,'#ai-answer');
  assert.equal(await panel.getByRole('button',{name:'Copy response'}).isEnabled(),true);
  assert.equal(await panel.locator('#ai-form').isVisible(),false);
  assert.equal(await panel.getByRole('button',{name:'New chat'}).isVisible(),true);
  await panel.getByRole('button',{name:'New chat'}).click();await expectCompact();await focus(page,'[data-codex=login]');
  await page.evaluate(()=>__codeFixture.publish({phase:'ready',session:'synthetic-session',modelLoading:true,models:[]}));
  await expectCompact();await focus(page,'.codex-state');
  assert.equal(await panel.locator('.codex-state').innerText(),'Loading ChatGPT models…');
  await page.evaluate(()=>__codeFixture.publish({phase:'ready',session:'synthetic-session',models:[]}));
  await expectCompact();await focus(page,'[data-codex=models]');
  assert.match(await panel.locator('.codex-state').innerText(),/Refresh the model list/);
  await page.evaluate(()=>__codeFixture.publish({phase:'ready',session:'synthetic-session',models:[{id:'sample-model',label:'Fixture model'}]}));
  // The keyboard user can choose the newly available model; no request yet.
  await expectCompact();
  assert.equal(await panel.locator('.codex-state').innerText(),'Choose a model to start.');
  await focus(page,'[data-codex=models]');await page.keyboard.press('Shift+Tab');
  await focus(page,'.codex-models .utility-choice-trigger');
  if(width===800)await snap(page,'chatgpt-choose-model-800-dark');
  await page.keyboard.press('ArrowDown');
  assert.equal(await panel.getByRole('option',{name:'Fixture model',exact:true}).isVisible(),true);
  await page.keyboard.press('Escape');
  assert.equal(await panel.isVisible(),true,'first Escape dismisses just the model list');
  assert.equal(await panel.locator('#codex-model').inputValue(),'','arrows never commit a different model');
  await page.keyboard.press('ArrowDown');await page.keyboard.press('End');await page.keyboard.press('Enter');
  assert.equal(await panel.locator('#codex-model').inputValue(),'sample-model');
  assert.equal(await panel.locator('#ai-form').isVisible(),true);
  assert.equal(await panel.locator('#ai-new').isVisible(),true);
  const draft=panel.locator('#ai-question');await draft.fill('Local unsent draft');
  await page.evaluate(()=>__codeFixture.publish({phase:'ready',session:'synthetic-session',modelLoading:true,models:[{id:'sample-model',label:'Fixture model'}]}));
  assert.equal(await draft.isVisible(),true,'refreshing does not move the composer');
  assert.equal(await panel.locator('#ai-send').isEnabled(),false,'the catalog is not ready to send');
  await page.keyboard.press('Enter');
  await page.evaluate(()=>__codeFixture.publish({phase:'ready',session:'synthetic-session',models:[]}));
  await expectCompact();
  await page.evaluate(()=>__codeFixture.publish({phase:'ready',session:'synthetic-session',models:[{id:'sample-model',label:'Fixture model'}]}));
  await panel.getByRole('combobox',{name:'Model',exact:true}).focus();
  await page.keyboard.press('ArrowDown');await page.keyboard.press('End');await page.keyboard.press('Enter');
  assert.equal(await draft.inputValue(),'Local unsent draft','a temporarily missing model does not erase the draft');
  const gear=panel.locator('#ai-settings'),settings=panel.locator('#codex-settings');
  assert.equal(await settings.isVisible(),false,'the model picker collapses after selection');
  const preferences=page.locator('#settings-dialog');
  await gear.click();await preferences.locator('#settings-chatgpt #codex-settings').waitFor();
  await page.keyboard.press('Escape');await preferences.waitFor({state:'hidden'});
  assert.equal(await gear.getAttribute('aria-expanded'),'false');
  await panel.locator('#ai-current-model').click();await settings.waitFor();
  await page.keyboard.press('Escape');await settings.waitFor({state:'hidden'});
  await focus(page,'#ai-question');assert.equal(await draft.inputValue(),'Local unsent draft');
  await gear.click();
  await preferences.getByRole('button',{name:'Sign out',exact:true}).click();
  await preferences.locator('[data-codex=login]').waitFor();await page.keyboard.press('Escape');
  await expectCompact();await focus(page,'[data-codex=login]');
  await page.keyboard.press('Escape');await panel.waitFor({state:'hidden'});await focus(page,'.cm-content');
  const calls=await page.evaluate(()=>__codeFixture.calls);
  assert.ok(calls.includes('codex-cancel-login'));
  assert.ok(!calls.some(c=>['codex-ask','codex-work','codex-open-login','chats-save'].includes(c)),calls);
  await context.close();
 }
 assert.deepEqual(errors,[]);assert.deepEqual(remote,[]);
 console.log(JSON.stringify({sizes,phases:['signed_out','connecting','device_code','ready','cancelled','browser-only'],history:true,noOffsite:true}));
}finally{await browser.close();await new Promise(r=>server.httpServer.close(r));}
