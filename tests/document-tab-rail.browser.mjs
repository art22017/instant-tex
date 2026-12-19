// Real packaged UI; only the native file chooser and workspace storage are mocked.
// npm run build && CHROMIUM_EXECUTABLE=/path/to/chromium node tests/document-tab-rail.browser.mjs
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {preview} from 'vite';

const require=createRequire(process.env.PLAYWRIGHT_RESOLVE_FROM||import.meta.url);
const {chromium}=require('playwright');
const old=process.env.INSTANT_TEX_RAIL_BASELINE==='1';
const shots=process.env.INSTANT_TEX_RAIL_SCREENSHOTS;
if(shots)await mkdir(shots,{recursive:true});
const server=await preview({preview:{host:'127.0.0.1',port:0,strictPort:false},logLevel:'error'});
const url='http://127.0.0.1:'+server.httpServer.address().port;
const results=[];
const fileName=n=>'Журнал '+String(n).padStart(2,'0')+'.tex';
const hardwareError=[];
let browser;
try {
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,args:['--disable-dev-shm-usage']});
  for(const width of [800,1440]) {
    const context=await browser.newContext({viewport:{width,height:790},deviceScaleFactor:1,reducedMotion:'reduce'});
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(10000);
    await page.addInitScript(()=>{
      window.__railCalls=[];
      window.__TAURI__={event:{listen:async()=>()=>{}},core:{invoke:async (_,{command,value})=>{
        window.__railCalls.push(command);
        switch(command) {
          case 'workspace-load': return JSON.parse(localStorage.getItem('rail-fixture-workspace')||'null');
          case 'workspace-save': localStorage.setItem('rail-fixture-workspace',JSON.stringify(value));return true;
          case 'file-tab': return null;
          case 'open-text': {
            const i=1+(Number(sessionStorage.getItem('rail-fixture-picks'))||0);
            sessionStorage.setItem('rail-fixture-picks',String(i));
            const key=String(i).padStart(2,'0');
            return {name:'Журнал '+key+'.tex',text:'\\section{Журнал '+key+'}\n\nСинтетическая запись. \\(a^2+b^2=c^2\\).',
              assets:{},watch:{id:'rail-demo-'+key,revision:'rail-1'}};
          }
          case 'dictionary-load':case 'chats-load': return [];
          case 'ai-config':return {workEnabled:false,hasKey:false,models:[]};
          case 'autocomplete-status':return {phase:'off',device:'cpu',deviceName:'Test',maxTokens:16,epoch:1};
          case 'confirm-replace':return true;
          default:return null;
        }
      }}};
    });
    const editor=page.locator('.cm-content');
    const tabs=page.getByRole('tablist',{name:'Open files',exact:true});
    const rail=page.locator('#document-tabs');
    const current=tabs.locator('[aria-selected=true]');
    const isEditorFocused=()=>editor.evaluate(e=>e===document.activeElement);
    const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const waitSelected=label=>page.waitForFunction(n=>document.querySelector('#document-tab-list [aria-selected=true]')?.title===n,label);
    const newPage=async()=>{await page.goto(url);await page.locator('.it-shell').waitFor();await editor.waitFor();await page.evaluate(()=>document.fonts.ready);};
    const dimensions=async(optional)=>{
      const locator=optional?tabs.getByRole('tab',{name:optional,exact:true}):current;
      return locator.evaluate(tab=>{
        const list=tab.parentElement,rail=tab.closest('#document-tabs'),view=rail.getBoundingClientRect(),t=tab.getBoundingClientRect();
        const i=[...list.children].indexOf(tab),button=rail.querySelector('#document-tab-actions').children[i],c=button.getBoundingClientRect();
        const left=view.left+rail.clientLeft,right=left+rail.clientWidth;
        const overlap=r=>Math.max(0,Math.min(right,r.right)-Math.max(left,r.left));
        const top=document.scrollingElement.scrollTop;
        return {name:tab.title,tabWidth:t.width,tabVisible:overlap(t),closeWidth:c.width,closeVisible:overlap(c),
          railWidth:rail.clientWidth,scrollLeft:rail.scrollLeft,scrollWidth:rail.scrollWidth,pageScrollTop:top,
          titleFocus:document.activeElement===tab,closeOnTop:overlap(c)===c.width&&document.elementFromPoint(c.x+c.width/2,c.y+c.height/2)?.closest('button')===button};
      });
    };
    const shown=m=>{
      assert.ok(m.tabWidth-m.tabVisible<=1.3,'tab is clipped: '+JSON.stringify(m));
      assert.ok(m.closeWidth-m.closeVisible<=1.3,'close target is clipped: '+JSON.stringify(m));
      assert.equal(m.closeOnTop,true);
      assert.equal(m.pageScrollTop,0);
    };
    const shot=name=>shots?page.screenshot({path:path.join(shots,name+'-'+width+'.png'),animations:'disabled'}):Promise.resolve();
    await newPage();await editor.focus();assert.equal(await tabs.getByRole('tab').count(),1);
    for(let i=1;i<=14;i++) {
      await page.keyboard.press('Control+o');await waitSelected(fileName(i));
      await page.waitForFunction(()=>document.querySelector('.cm-content')===document.activeElement);
    }
    await settle();
    assert.equal(await tabs.getByRole('tab').count(),15);
    const afterOpen=await dimensions();
    const proof={width,afterOpen};
    if(old) {
      assert.equal(afterOpen.scrollLeft,0,'baseline root drifted');
      assert.equal(afterOpen.tabVisible,0,'baseline had no hidden active tab at '+width);
      assert.equal(afterOpen.closeVisible,0);
      await shot('before-active-tab-outside-rail');
      results.push(proof);await context.close();continue;
    }
    shown(afterOpen);assert.ok(afterOpen.scrollLeft>0);assert.ok(await isEditorFocused());

    // Touchpad/horizontal wheel scrolls real rail. A document rerender must not snap it back.
    const loc=await rail.boundingBox();await page.mouse.move(loc.x+loc.width/2,loc.y+loc.height/2);
    await page.mouse.wheel(-3000,0);await page.waitForFunction(()=>document.querySelector('#document-tabs').scrollLeft<=1);
    await page.keyboard.insertText('Тестовая правка. ');
    await page.waitForFunction(()=>{
      const selected=document.querySelector('#document-tab-list [aria-selected=true]');
      const row=[...selected.parentElement.children].indexOf(selected);
      return document.querySelector('#document-tab-actions').children[row]?.hasAttribute('data-unsaved') &&
        selected.getAttribute('aria-label')===selected.title+', unsaved changes' && selected.textContent===selected.title;
    });
    await settle();
    const afterDirty=await dimensions();
    assert.ok(afterDirty.scrollLeft<=1 && afterDirty.tabVisible===0 && afterDirty.pageScrollTop===0);
    assert.ok(await isEditorFocused());
    proof.manualRailScrollKeptAfterDirtyRender=afterDirty.scrollLeft;

    // Only the selected tab, not the tablist or editor scroll position, is restored.
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('rail-fixture-workspace'))?.tabs?.at(-1)?.dirty===true);
    await page.reload();await page.locator('.it-shell').waitFor();await waitSelected(fileName(14));await settle();
    const afterRestore=await dimensions();shown(afterRestore);assert.ok(await isEditorFocused());proof.afterRestore=afterRestore;
    await shot('after-active-tab-revealed');
    if(width===1440) {
      await page.setViewportSize({width:800,height:790});await settle();const afterResize=await dimensions();shown(afterResize);
      proof.afterResize=afterResize;
      await page.setViewportSize({width:1440,height:790});await settle();
    }
    await page.keyboard.press('Control+Tab');await waitSelected(fileName(13));await settle();
    shown(await dimensions());assert.ok(await isEditorFocused());
    // Keyboard entry/Home/End move focus; Enter activates without focusing the editor.
    await current.evaluate(t=>t.focus({preventScroll:true}));
    await page.keyboard.press('Home');await settle();
    const first=tabs.getByRole('tab',{name:'Untitled.tex',exact:true});
    assert.ok(await first.evaluate(t=>document.activeElement===t));shown(await dimensions('Untitled.tex'));
    await page.keyboard.press('End');await settle();
    const maybeLast=tabs.locator('[title="Журнал 14.tex"]');
    assert.ok(await maybeLast.evaluate(t=>document.activeElement===t));
    assert.equal(await current.getAttribute('title'),fileName(13));
    await page.keyboard.press('Enter');await waitSelected(fileName(14));await settle();
    const keyboard=await dimensions();shown(keyboard);assert.equal(keyboard.titleFocus,true);proof.afterKeyboard=keyboard;

    // Clicking the separately painted X closes the correct tab and leaves focus on its neighbour.
    await rail.getByRole('button',{name:'Close '+fileName(14),exact:true}).click();
    await page.locator('.decision-dialog [value=discard]').click();
    await waitSelected(fileName(13));await settle();
    const afterClose=await dimensions();shown(afterClose);
    assert.equal(afterClose.titleFocus,true);assert.equal(await tabs.getByRole('tab').count(),14);
    proof.afterClose=afterClose;
    assert.deepEqual(errors,[]);
    results.push(proof);await context.close();
  }
  console.log(JSON.stringify({baseline:old,native:'file chooser and workspace mocked, actual browser geometry and events',results},null,2));
} finally {
  await browser?.close();
  await new Promise(resolve=>server.httpServer.close(resolve));
}
