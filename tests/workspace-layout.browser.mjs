// Real Vite-built workspace. Tauri window, account and compile calls are inert fixtures.
// npm run build && CHROMIUM_EXECUTABLE=/path/to/chromium node tests/workspace-layout.browser.mjs
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {preview} from 'vite';

const require=createRequire(process.env.PLAYWRIGHT_RESOLVE_FROM||import.meta.url);
const {chromium}=require('playwright');
const screenshots=process.env.INSTANT_TEX_LAYOUT_SCREENSHOTS;
if(screenshots)await mkdir(screenshots,{recursive:true});
const server=await preview({preview:{host:'127.0.0.1',port:0,strictPort:false},logLevel:'error'});
const url='http://127.0.0.1:'+server.httpServer.address().port;
const sourceText=String.raw`\section{Локальная геометрия кривой}

\[
\kappa(t)=\frac{\lVert\vec r\,'(t)\times\vec r\,''(t)\rVert}{\lVert\vec r\,'(t)\rVert^3}
\]

`+Array.from({length:115},(_,i)=>'Строка '+String(i+1).padStart(3,'0')+
  '. Вычислим непрерывное изменение длины касательной, кривизну и направление нормали, потом сверим знаки по исходной системе координат.\n\n').join('');
const records=[];
let browser;
try {
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,headless:true,args:['--disable-dev-shm-usage']});
  async function open(width,fresh=false) {
    const context=await browser.newContext({viewport:{width,height:width===800?560:720},reducedMotion:'reduce'}),offsite=[];
    await context.route('**/*',route=>{
      const target=route.request().url();
      if(target.startsWith(url+'/')||/^(?:blob|data):/.test(target))return route.continue();
      offsite.push(target);return route.abort();
    });
    await context.addInitScript(({source,fresh})=>{
      let decorated=true;
      const native={label:'main',isDecorated:async()=>decorated,setDecorations:async b=>{decorated=b;},
        isMaximized:async()=>false,isFullscreen:async()=>false,startDragging:async()=>{},startResizeDragging:async()=>{},minimize:async()=>{},
        toggleMaximize:async()=>{},close:async()=>{}};
      const names=['Конспект.tex','Расчёты.tex','Матанализ.tex','Кривая и касательная.tex'];
      const tabs=names.map((name,i)=>({id:'demo-'+i,name,text:source,dirty:false,assets:{}}));
      window.layoutFixture={calls:[]};
      window.__TAURI__={window:{getCurrentWindow:()=>native},event:{listen:async()=>()=>{}},core:{invoke:async (_,{command,value})=>{
        window.layoutFixture.calls.push(command);
        if(command==='workspace-load')return JSON.parse(localStorage.getItem('layout-fixture:session')||'null')||
          (fresh?null:{version:1,active:tabs.at(-1).id,recent:tabs.map(t=>t.id),tabs});
        if(command==='workspace-save'){localStorage.setItem('layout-fixture:session',JSON.stringify(value));return true;}
        if(command==='appearance-load')return {theme:'light',motion:'reduced'};
        if(command==='dictionary-load'||command==='chats-load')return [];
        if(command==='ai-config')return {hasKey:false,workEnabled:false,models:[]};
        // Only a synthetic signed-in status is implemented. No auth or
        // model request can reach an external runtime in this layout test.
        if(command==='codex-status')return {phase:'ready',session:'layout-fixture',models:[{id:'sample-only',label:'Fixture model'}]};
        if(command.startsWith('codex-'))throw new Error('Unexpected non-fixture Codex command: '+command);
        if(command==='autocomplete-status')return {phase:'off',device:'cpu',maxTokens:16};
        if(command==='tex-info')return {available:true,source:'bundled'};
        return null;
      }}};
    },{source:sourceText,fresh});
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(6000);
    await page.goto(url);
    await page.locator('#it-window-actions').waitFor();
    await page.evaluate(()=>document.fonts.ready);
    const picker=page.getByRole('button',{name:'Editor layout',exact:true}),panel=page.locator('#it-layout-choices');
    const mode=()=>panel.locator('[role=menuitemradio][aria-checked=true]').getAttribute('data-layout-mode');
    const focused=locator=>locator.evaluate(e=>document.activeElement===e);
    const source=page.locator('#editor .cm-content'),previewView=page.locator('#preview-scroll'),divider=page.locator('#divider');
    const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    async function change(id){
      await picker.click();await panel.locator('[data-layout-mode='+id+']').click();await settle();
      assert.equal(await mode(),id);
      assert.ok(await focused(picker),'choosing a mode returns keyboard focus to Editor layout');
      assert.equal(await picker.count(),1);
    }
    async function shot(name){if(screenshots)await page.screenshot({path:path.join(screenshots,name+'.png'),animations:'disabled'});}
    async function finish(){
      assert.deepEqual(errors,[]);
      assert.deepEqual(offsite,[]);
      assert.deepEqual(await page.evaluate(()=>layoutFixture.calls.filter(c=>c==='tex-build'||(c.startsWith('codex-')&&c!=='codex-status'))),[]);
      await context.close();
    }
    return {context,page,errors,picker,mode,focused,source,previewView,divider,settle,change,shot,finish};
  }

  const empty=await open(800,true);
  assert.equal(await empty.mode(),'split','fresh sessions keep their existing side-by-side default');
  assert.equal(await empty.source.isVisible(),true);assert.equal(await empty.previewView.isVisible(),true);
  await empty.finish();records.push('Fresh 800×560 keeps split, no width-triggered change');

  for(const width of [800,1280]) {
    const a=await open(width),{page,picker,source,previewView,divider}=a;
    await page.locator('#rendered .katex').first().waitFor();
    assert.equal(await a.mode(),'split','recovered workspace must not infer a new mode');
    await picker.click();const choices=page.getByRole('menu',{name:'Editor layout',exact:true});
    assert.deepEqual(await choices.getByRole('menuitemradio').allTextContents(),['Source only','Split view','Output only']);
    assert.equal(await choices.getByRole('menuitemradio',{name:'Split view',checked:true}).count(),1);
    await page.keyboard.press('Escape');
    const position=async()=>{const r=await picker.boundingBox();return {x:r.x,y:r.y};};
    const layoutPosition=await position();
    const samePosition=async()=>{const p=await position();return Math.abs(p.x-layoutPosition.x)<=1&&Math.abs(p.y-layoutPosition.y)<=1;};
    const railBefore=await page.locator('#document-tabs').evaluate(el=>el.clientWidth);
    await a.shot('desk-layout-split-'+width);
    await divider.focus();await page.keyboard.press('End');await a.settle();
    assert.equal(await divider.getAttribute('aria-valuenow'),'75');
    assert.ok(await picker.isVisible());
    assert.ok(await page.locator('header.it-shell').evaluate(el=>[...el.querySelectorAll('#it-view-toggle,#it-output-slot button,#it-primary-tools button')].every(c=>{
      if(!c.getClientRects().length)return true;
      const r=c.getBoundingClientRect(), rail=el.getBoundingClientRect();
      return r.left>=rail.left-.5&&r.right<=rail.right+.5&&r.top>=rail.top-.5&&r.bottom<=rail.bottom+.5;
    })),'75/25 panes do not clip the shared titlebar controls');
    await divider.press('ArrowLeft');const customWidth=await divider.getAttribute('aria-valuenow');

    // Navigate the menu keyboard-first, without dispatching simulated app events.
    await picker.focus();await page.keyboard.press('ArrowDown');await page.keyboard.press('Home');await page.keyboard.press('Enter');await a.settle();
    assert.equal(await a.mode(),'write');
    assert.ok(await samePosition(),'Editor layout stays in the same toolbar position in Source only');
    assert.ok(await a.focused(picker));
    assert.ok(await source.isVisible()&&!(await previewView.isVisible())&&!(await divider.isVisible()));
    assert.equal(await page.locator('#document-tabs').evaluate(el=>el.clientWidth),railBefore);
    await a.shot('desk-layout-write-'+width);
    const scroller=page.locator('.cm-scroller');
    const editorFocus=()=>source.evaluate(el=>el.focus({preventScroll:true}));
    const sourceTop=()=>page.evaluate(()=>{
      const v=window.instantDebug.editor,s=v.scrollDOM,b=s.getBoundingClientRect();
      return v.state.doc.lineAt(v.posAtCoords({x:v.contentDOM.getBoundingClientRect().left+2,y:b.top+6},false)).number;
    });
    await editorFocus();
    const box=await scroller.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
    await page.mouse.wheel(0,1750);
    await page.waitForFunction(()=>document.querySelector('.cm-scroller').scrollTop>1000);
    await a.settle();
    const originalSource=await sourceTop();

    await page.keyboard.press('Control+Shift+F');
    assert.equal(await a.mode(),'read');
    assert.equal(await page.locator('#focus').getAttribute('aria-pressed'),'true');
    assert.ok(await a.focused(previewView),'keyboard reading mode focuses the readable preview, not a hidden button');
    assert.ok(await samePosition(),'Editor layout is also fixed in Output only');
    assert.ok(!(await source.isVisible())&&await previewView.isVisible());
    await a.shot('desk-layout-read-'+width);
    const pb=await previewView.boundingBox();await page.mouse.move(pb.x+pb.width/2,pb.y+pb.height/2);await page.mouse.wheel(0,1850);
    await page.waitForFunction(()=>document.querySelector('#preview-scroll').scrollTop>1200);
    await a.settle();
    const previewOffset=()=>previewView.evaluate(el=>{
      const y=el.getBoundingClientRect().top+6;return [...el.querySelectorAll('.render-block')].find(x=>x.getBoundingClientRect().bottom>y)?.dataset.from;
    });
    const originalPreview=await previewOffset();assert.ok(Number(originalPreview)>0);

    // Escape dismisses the layout picker first, without changing Output only.
    await picker.focus();await page.keyboard.press('ArrowDown');
    const openedView=await page.locator('#it-layout-choices').isVisible();assert.ok(openedView);
    await page.keyboard.press('Escape');assert.equal(await a.mode(),'read');
    assert.ok(await a.focused(picker));assert.ok(!(await page.locator('#it-layout-choices').isVisible()));
    await previewView.focus();await page.keyboard.press('Escape');await a.settle();
    assert.equal(await a.mode(),'write');
    assert.ok(await a.focused(source));
    assert.ok(Math.abs((await sourceTop())-originalSource)<=1,'source semantic anchor changed across reading');

    await page.keyboard.press('Control+Shift+F');await a.settle();assert.equal(await previewOffset(),originalPreview);
    await a.change('split');assert.equal(await divider.getAttribute('aria-valuenow'),customWidth);
    assert.ok(await source.isVisible()&&await previewView.isVisible());

    // No menu/dialog/Work interaction should mutate a chosen pane mode.
    await a.change('write');
    await source.focus();await page.keyboard.press('F1');
    await page.getByRole('dialog',{name:'Editor guide',exact:true}).waitFor();
    await page.keyboard.press('Escape');assert.equal(await a.mode(),'write');
    await page.keyboard.press('F10');await page.locator('#it-file-menu').waitFor();
    await page.keyboard.press('Escape');assert.ok(await a.focused(source));
    await page.locator('#export-toggle').click();await page.locator('#compile-open').click();
    const compile=page.locator('#compile-dialog');await compile.waitFor();
    assert.equal(await a.mode(),'write');await page.keyboard.press('Escape');
    await compile.waitFor({state:'hidden'});assert.ok(await a.focused(page.locator('#export-toggle')));
    await page.keyboard.press('Alt+v');await page.getByRole('menuitem',{name:'Ask about the document…',exact:true}).click();await page.locator('#ai-panel').waitFor();
    const model=page.getByRole('combobox',{name:'Model',exact:true});
    await model.waitFor();await model.focus();
    await page.keyboard.press('ArrowDown');await page.keyboard.press('End');await page.keyboard.press('Enter');
    assert.equal(await page.locator('#codex-model').inputValue(),'sample-only');
    await page.locator('#ai-work-mode').click();
    assert.equal(await page.locator('#ai-work-mode').getAttribute('aria-selected'),'true');
    await page.locator('#ai-question').focus();await page.keyboard.press('Control+Shift+F');
    assert.equal(await a.mode(),'write');
    await page.keyboard.press('Escape');await page.locator('#ai-panel').waitFor({state:'hidden'});
    assert.equal(await a.mode(),'write');

    const swapWidth=width===800?1280:800;
    await page.setViewportSize({width:swapWidth,height:720});await a.settle();
    assert.equal(await a.mode(),'write');
    await page.reload();await picker.waitFor();await page.locator('#workspace.writing-only').waitFor({state:'attached'});
    assert.equal(await a.mode(),'write');
    await a.change('read');
    await page.reload();await page.locator('#workspace.preview-only').waitFor({state:'attached'});
    assert.equal(await a.mode(),'read');
    await page.keyboard.press('Escape');await page.locator('#workspace.writing-only').waitFor({state:'attached'});
    assert.equal(await a.mode(),'write');

    // A new editable document never starts hidden just because the prior
    // tab was being read. It returns to the user's last writing layout.
    await a.change('read');
    await page.locator('#tab-new').click();
    const template=page.locator('#template-dialog button[data-template=empty]');
    await template.click();
    await page.locator('#workspace.writing-only').waitFor({state:'attached'});
    assert.ok(await source.isVisible()&&await a.focused(source));
    assert.equal(await page.locator('#document-tabs').getByRole('tab').count(),5);

    records.push({width,manualChoicePersists:true,
      focusAndWheel:'keyboard real, native file/window/account mocked',viewPopupSeen:openedView,
      splitWidth:customWidth,sourceAnchorLine:originalSource,previewOffset:originalPreview});
    await a.finish();
  }
  console.log(JSON.stringify(records,null,2));
} finally {
  await browser?.close();await new Promise(resolve=>server.httpServer.close(resolve));
}
