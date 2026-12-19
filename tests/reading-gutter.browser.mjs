// Real built frontend and document rendering, with a signed-out native fixture.
// npm run build && CHROMIUM_EXECUTABLE=/path/to/chromium node tests/reading-gutter.browser.mjs
// INSTANT_TEX_READING_DIST can point at a frozen bundle for independent checks.
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {preview} from 'vite';

const require=createRequire(process.env.PLAYWRIGHT_RESOLVE_FROM||import.meta.url);
const {chromium}=require('playwright');
const root=fileURLToPath(new URL('../',import.meta.url));
const photos=process.env.INSTANT_TEX_READING_SCREENSHOTS;
if(photos)await mkdir(photos,{recursive:true});
const fixtureParagraphs=[
  'При вычислении кривизны сначала находим производные по параметру, а затем выражаем их через единичную касательную и нормаль.',
  'Начальное положение кривой нам не понадобится: длина вектора касательной определяет скорость движения, а не форму траектории.',
  'Сохраняем обозначения в каждой строке, иначе в последней формуле легко спутать направление касательной с направлением нормали.',
  'Чтобы проверить знак, подставим знакомое значение параметра и сопоставим форму графика с геометрическим построением.',
  'Выберем точку нулевой производной как контрольную и сравним направление касательной справа и слева от этой точки.',
];
const note='\\section{Кривизна и нормаль}\n\n'+Array.from({length:70},(_,i)=>
  fixtureParagraphs[i%fixtureParagraphs.length]+(i%2===0?' Это показывает, какая часть вычисления зависит от параметра.':'')).join('\n\n')+
  '\n\n\\[\\kappa(t)=\\frac{\\lVert\\vec r\'(t)\\times\\vec r\'\'(t)\\rVert}{\\lVert\\vec r\'(t)\\rVert^3}\\]';
const server=await preview({root,build:{outDir:resolve(process.env.INSTANT_TEX_READING_DIST||resolve(root,'dist'))},
  preview:{host:'127.0.0.1',port:0,strictPort:false},logLevel:'error'});
const url='http://127.0.0.1:'+server.httpServer.address().port;
const failures=[],cases=[];
let browser;
try {
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,headless:true,args:['--disable-dev-shm-usage']});
  for(const [width,height] of [[800,560],[1280,720]])for(const theme of ['light','midnight']){
    const context=await browser.newContext({viewport:{width,height},reducedMotion:'reduce',
      colorScheme:theme==='light'?'light':'dark'});
    try {
      await context.addInitScript(({theme,note})=>{
        const tab={id:'demo',name:'Кривизна.tex',text:note,dirty:false,assets:{}};
        window.readGutterCalls=[];
        window.__TAURI__={core:{invoke:async(_,{command}={})=>{
          window.readGutterCalls.push(command);
          if(command==='workspace-load')return {version:1,active:tab.id,recent:[tab.id],tabs:[tab]};
          if(command==='appearance-load')return {theme,motion:'reduced'};
          if(command==='dictionary-load'||command==='chats-load')return [];
          if(command==='ai-config')return {hasKey:false,workEnabled:false,models:[]};
          if(command==='codex-status')return {phase:'signed_out'};
          if(command==='autocomplete-status')return {phase:'off',device:'cpu'};
          if(command==='tex-info')return {available:true,source:'bundled'};
          return null;
        }},event:{listen:async()=>()=>{}}};
      },{theme,note});
      const page=await context.newPage(),errors=[];
      page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(5500);
      await page.goto(url);
      const reader=page.locator('#preview-scroll'),source=page.locator('#editor .cm-content'),layout=()=>page.locator('#workspace').evaluate(e=>e.classList.contains('writing-only')?'write':(!e.querySelector('.cm-scroller').getClientRects().length)?'read':'split');
      const launcher=page.locator('#ai-toggle'),menuButton=page.getByRole('button',{name:'Main menu',exact:true});
      const focused=selector=>selector.evaluate(el=>el===document.activeElement);
      const settle=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      const padding=()=>reader.evaluate(el=>getComputedStyle(el).paddingInline);
      const visibleBlock=()=>reader.evaluate(el=>{
        const probe=el.getBoundingClientRect().top+6;
        return [...el.querySelectorAll('.render-block[data-from]')].find(b=>b.getBoundingClientRect().bottom>probe)?.dataset.from;
      });
      await page.getByRole('heading',{name:/Кривизна и нормаль/}).waitFor();
      await page.evaluate(()=>document.fonts.ready);await settle();
      assert.equal(await page.locator('html').getAttribute('data-theme'),theme==='light'?'light':'dark');
      const splitPadding=await padding();assert.equal(await launcher.isVisible(),false,'no floating chat control in split view');
      await source.focus();await page.keyboard.press('Control+Shift+F');
      assert.equal(await layout(),'read');await settle();
      assert.equal(await launcher.isVisible(),false,'no floating chat control in reading view');
      const geometry=await reader.evaluate(el=>{
        const rect=el.querySelector('#rendered').getBoundingClientRect(), viewport=el.getBoundingClientRect();
        const overlaps=[], max=el.scrollHeight-el.clientHeight, previous=el.scrollTop;
        for (const y of [0,Math.min(max,252),Math.min(max,500)]) {
          el.scrollTop=y;
          // A real hit test in the bottom-right of the reading column, not just
          // comparing computed styles of a button that might have been renamed.
          const x=Math.min(rect.right-2,viewport.right-2), py=viewport.bottom-18;
          const hit=document.elementFromPoint(x,py);
          if(hit&&!el.contains(hit))overlaps.push({y,tag:hit.tagName,id:hit.id});
        }
        el.scrollTop=previous;
        return {readWidth:Math.round(rect.width),leftPadding:rect.left-viewport.left,rightPadding:viewport.right-rect.right,
          overlaps,horizontalOverflow:el.scrollWidth>el.clientWidth+1};
      });
      if(geometry.overlaps.length)failures.push({width,theme,...geometry});
      assert.ok(!geometry.horizontalOverflow,'screen viewport must not introduce a horizontal reader scrollbar');
      if(width===1280)assert.equal(geometry.readWidth,780,'preserve the existing long-line ceiling at wide window size');
      assert.ok(geometry.readWidth>=650,`do not unnecessarily squeeze the narrow reading column: ${JSON.stringify(geometry)}`);
      if(photos){
        const hit=geometry.overlaps[0]?.y??40;
        await reader.evaluate((el,hit)=>{el.scrollTop=hit;},hit);await settle();
        await page.screenshot({path:resolve(photos,`read-${width}-${theme}.png`),animations:'disabled'});
      }
      await reader.evaluate(el=>{el.scrollTop=0;});await settle();
      const position=await reader.boundingBox();
      await page.mouse.move(position.x+position.width/2,position.y+position.height/2);
      await page.mouse.wheel(0,1520);
      await page.waitForFunction(()=>document.querySelector('#preview-scroll').scrollTop>1000);
      await settle();const readAt=await visibleBlock();assert.ok(Number(readAt)>0);
      await reader.focus();await page.keyboard.press('Alt+v');await page.getByRole('menuitem',{name:'Ask about the document…',exact:true}).click();
      const chat=page.locator('#ai-panel'),signIn=chat.getByRole('button',{name:'Sign in to ChatGPT',exact:true});
      await chat.waitFor();
      assert.ok(await signIn.isVisible()&&await signIn.isEnabled(),'entry point works even while signed out');
      assert.ok(await chat.evaluate(el=>el.contains(document.activeElement)));
      await page.keyboard.press('Escape');await chat.waitFor({state:'hidden'});
      assert.ok(await focused(reader),'closing chat opened from the reader via F10 restores the reader');assert.equal(await layout(),'read');
      assert.equal(await visibleBlock(),readAt,'AI launch/close does not move the reading anchor');
      await reader.focus();await page.keyboard.press('Escape');await settle();
      assert.equal(await layout(),'split');assert.ok(await focused(source));
      assert.equal(await visibleBlock(),readAt,'return to split preserves the visible source block');
      assert.equal(await padding(),splitPadding,'split preview keeps its original padding');
      await page.keyboard.press('Control+Shift+F');await settle();
      assert.equal(await visibleBlock(),readAt,'return to reading preserves the visible source block');
      const compile=page.locator('#compile-dialog');
      await page.locator('#export-toggle').click();await page.locator('#compile-open').click();await compile.waitFor();
      assert.equal(await compile.evaluate(el=>!!el.closest('#workspace')),false);
      await page.keyboard.press('Escape');await compile.waitFor({state:'hidden'});
      assert.equal(await layout(),'read');assert.ok(await reader.isVisible());
      await page.emulateMedia({media:'print'});
      assert.notEqual(await padding(),'56px','screen layout does not change print media');
      assert.deepEqual(errors,[]);
      assert.equal(await page.evaluate(()=>window.readGutterCalls.some(c=>['codex-login','codex-ask','codex-work','tex-build'].includes(c))),false);
      cases.push({width,theme,...geometry,anchor:Number(readAt),focus:'signed-out launch and Escape verified'});
    } finally {await context.close();}
  }
  console.log(JSON.stringify({cases,failures},null,2));
  assert.deepEqual(failures,[],'No fixed controls may intercept text in the reading viewport');
} finally {
  await browser?.close();await new Promise(r=>server.httpServer.close(r));
}
