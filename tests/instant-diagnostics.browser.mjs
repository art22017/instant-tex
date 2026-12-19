// Built user entry with synthetic Tauri transport. The local Rust runner
// calls real Tectonic (offline) for the legal LaTeX and verified-error paths.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,writeFile,readFile,rm,mkdir} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {preview} from 'vite';
import {contrast} from '../src/appearance.js';
const {chromium}=createRequire(process.env.PLAYWRIGHT_RESOLVE_FROM||import.meta.url)('playwright');
const exec=promisify(execFile),root=fileURLToPath(new URL('../',import.meta.url));
const runner=process.env.INSTANT_TEX_PROBLEMS_RUNNER,shots=process.env.INSTANT_TEX_INSTANT_DIAGNOSTIC_SHOTS;
if(!runner)throw new Error('Set INSTANT_TEX_PROBLEMS_RUNNER to the compiled tests/native-compile.rs');
const valid='\\framebox',invalid='\\notARealOperator';
const fixture=String.raw`\documentclass{article}
\begin{document}
\section{Residual check}
Subtract the quiet exponential envelope from the fitted baseline.

Keep the \makebox[3em][l]{quiet} term for the \raisebox{.4ex}{residual}.
\[
r(h) = x + 1
\]
\end{document}`;
const spare='\\documentclass{article}\n\\begin{document}\nA second file.\n\\end{document}';
const otherControls=Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ',letter=>'Observation '+letter+'. \\custom'+letter+'{record}').join('\n\n');
const scrollFixture=fixture.replace('quiet exponential',invalid+' exponential').replace('\\end{document}','\n'+otherControls+'\n\\end{document}');
const testDir=await mkdtemp(join(tmpdir(),'it-instant-diagnostic-'));
const server=await preview({root,build:{outDir:resolve(process.env.INSTANT_TEX_PROBLEMS_DIST||resolve(root,'dist'))},preview:{host:'127.0.0.1',port:0},logLevel:'error'});
const url='http://127.0.0.1:'+server.httpServer.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,headless:true,args:['--disable-dev-shm-usage']});
const errors=[],artifacts=new Map();let sessions=0;
try{
 const width=Number(process.env.INSTANT_TEX_PROBLEMS_WIDTH||900);
 const context=await browser.newContext({viewport:{width,height:640},colorScheme:'dark',reducedMotion:'reduce'});
 await context.exposeBinding('__runInstantCompiler',async(_,{id,text,allowDownloads})=>{
   assert.equal(allowDownloads,false);const dir=await mkdtemp(join(testDir,'job-'));await writeFile(join(dir,'main.tex'),text);sessions++;
   try{await exec(runner,[dir],{timeout:45000});const pdf=await readFile(join(dir,'main.pdf'));artifacts.set(id,pdf);
      return {id,acceptToken:id,bytes:pdf.length,elapsedMs:100,log:'note: PDF complete',sourceSync:false};}
   catch(e){return {error:e.stderr||e.message};}
 });
 await context.addInitScript(({fixture,spare,scrollFixture})=>{
  const items=[{id:'one',name:'calibration.tex',text:fixture,assets:{},dirty:false},{id:'two',name:'aside.tex',text:spare,assets:{},dirty:false},{id:'scroll',name:'scroll-notes.tex',text:scrollFixture,assets:{},dirty:false}];
  window.__TAURI__={core:{invoke:async(_,{command,value}={})=>{
   if(command==='workspace-load')return {version:1,active:'one',recent:['one','two'],tabs:items};
   if(command==='appearance-load')return {theme:'midnight',motion:'reduced',frost:100,grain:100};
   if(command==='tex-info')return {available:true,source:'path'};
   if(command==='tex-build'){const out=await window.__runInstantCompiler(value);if(out.error)throw out.error;return out;}
   if(command==='tex-accept')return {evictedIds:[]};
   if(command==='dictionary-load'||command==='chats-load')return [];
   if(command==='codex-status')return {phase:'signed_out'};if(command==='autocomplete-status')return {phase:'off',device:'cpu'};
   return null;
  }},event:{listen:async()=>()=>{}}};
 },{fixture,spare,scrollFixture});
 const page=await context.newPage();page.setDefaultTimeout(7500);page.on('pageerror',e=>errors.push(e.message));await page.goto(url);
 const drawer=page.locator('#problems-panel'),source=page.locator('.cm-content'),rows=page.locator('#problems-list');
 const chip=page.locator('.instant-issue-control:visible'),alert=page.locator('#it-primary-tools[data-build-error]');
 const red=page.locator('.cm-pdf-error-token'),amber=page.locator('.cm-instant-warning-token'),testLine=4;
 const menu=page.locator('#it-file-toggle');
 const checkMenuCount=async name=>{
   await page.keyboard.press('Alt+v');
   await page.getByRole('menuitemcheckbox',{name,exact:true}).waitFor();
   await page.keyboard.press('Escape');
 };
 const replace=async(was,next)=>{
   await page.evaluate(({line,was})=>{const e=window.instantDebug.editor,l=e.state.doc.line(line),at=l.text.indexOf(was);if(at<0)throw Error('expected line token missing');
     e.dispatch({selection:{anchor:l.from+at,head:l.from+at+was.length},scrollIntoView:true});e.focus();},{line:testLine,was});
   if(next)await page.keyboard.insertText(next);else await page.keyboard.press('Backspace');
 };
 const snap=async name=>{if(shots){await mkdir(shots,{recursive:true});await page.screenshot({path:join(shots,name+'.png'),animations:'disabled'});}};
 const locate=command=>page.evaluate(command=>{const e=window.instantDebug.editor,l=e.state.doc.lineAt(e.state.selection.main.head);
   return [l.number,e.state.doc.sliceString(e.state.selection.main.head,e.state.selection.main.head+command.length),e.hasFocus];},command);
 const preview=page.locator('#preview-scroll'),workbench=page.locator('#workspace');
 const verifyPointerEscape=async(target,tip)=>{
   await page.locator('#it-view-toggle').click();
   await page.getByRole('menuitemradio',{name:'Output only',exact:true}).click();
   const reading=()=>workbench.evaluate(el=>el.classList.contains('preview-only'));
   assert.equal(await reading(),true);
   await preview.focus();await target.hover();await tip.waitFor();
   const before=await preview.evaluate(el=>[el.scrollTop,window.instantDebug.editor.state.selection.main.head]);
   await page.keyboard.down('Escape');
   await page.keyboard.down('Escape'); // Held-key repeat must not also leave the reader.
   await page.keyboard.up('Escape');
   assert.equal(await reading(),true,'first Escape dismisses the hovered explanation, not Output only');
   await tip.waitFor({state:'hidden',timeout:1200});
   assert.ok(await preview.evaluate(el=>el===document.activeElement),'dismissing the pointer explanation keeps the reading focus');
   assert.deepEqual(await preview.evaluate(el=>[el.scrollTop,window.instantDebug.editor.state.selection.main.head]),before);
   assert.ok(await target.evaluate(el=>el.matches(':hover')),'no pointer movement was needed');
   await page.mouse.move(width-1,599);
   await target.hover();await tip.waitFor();
   await page.keyboard.press('Escape');await tip.waitFor({state:'hidden',timeout:1200});
   await page.keyboard.press('Escape');
   assert.equal(await reading(),false,'the next Escape leaves Output only normally');
   await page.mouse.move(width-1,599);
 };
 const geometry=()=>page.evaluate(()=>{
   const [first,second]=document.querySelectorAll('#rendered > .render-block > p'),rect=first.getBoundingClientRect();
   const {x,width,height}=rect,gap=second.getBoundingClientRect().top-rect.top;
   return {x,width,height,gap};
 });
 await page.locator('.tex-inline-makebox').waitFor();
 const raised=page.locator('.tex-inline-raisebox');await raised.waitFor();
 assert.equal(await raised.evaluate(e=>e.style.verticalAlign),'0.4ex');
 await page.evaluate(()=>document.fonts.ready);
 const before=await geometry();
 assert.equal(await chip.count(),0);assert.equal(await drawer.isVisible(),false);assert.equal(await alert.count(),0);
 await checkMenuCount('Problems');
 const problemsTab=drawer.getByRole('tab',{name:'Problems',exact:true});
 await page.keyboard.press('Alt+6');await problemsTab.waitFor();
 assert.equal(await problemsTab.locator('.problem-tab-count').isVisible(),false);
 assert.equal(await problemsTab.getAttribute('aria-description'),null);
 await page.keyboard.press('Escape');
 // A control word typed over three frames must not flash a Peek warning.
 const unsteady=await page.evaluate(async(line)=>{
   const e=window.instantDebug.editor,initial=e.state.doc.line(line),at=initial.from+initial.text.indexOf('quiet');
   let old='quiet';const warnings=[];
   for(const next of ['\\f','\\fra','\\frameb','\\framebox[3em][l]{quiet}']){
     e.dispatch({changes:{from:at,to:at+old.length,insert:next}});old=next;
     await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
     warnings.push([document.querySelectorAll('.instant-issue-control:not([hidden])').length,
       document.querySelectorAll('.cm-instant-warning-token').length]);
   }
   return warnings;
 },testLine);
 assert.deepEqual(unsteady,[[0,0],[0,0],[0,0],[0,0]],'new limitations wait for typing to settle');
 await chip.waitFor();
 assert.equal(await chip.count(),1);
 assert.equal(await chip.getAttribute('data-severity'),'warning');
 assert.equal(await chip.getAttribute('aria-label'),'Not rendered by Instant: '+valid);
 assert.match(await chip.getAttribute('aria-description'),/Current text is shown without this formatting/);
 assert.equal(await chip.locator('svg.lucide-warning').count(),1);
 assert.equal(await chip.evaluate(el=>getComputedStyle(el).position),'absolute','warning is not in the document flow');
 assert.deepEqual(await geometry(),before,'width, height and next paragraph remain unchanged');
 await amber.waitFor();assert.equal(await amber.innerText(),valid,'amber marks only the exact command');
 assert.equal(await page.locator('#rendered .stale').count(),0);
 await replace('fitted baseline','recently fitted baseline');
 await page.getByText('Subtract the quiet exponential envelope from the recently fitted baseline.',{exact:true}).waitFor();
 assert.equal(await page.locator('#rendered .stale').count(),0,'a valid unsupported command never freezes the amended paragraph');
 await checkMenuCount('Problems, 1 warning');
 assert.equal(await alert.count(),0);assert.equal(sessions,0,'typing warns but does not compile');
 const tip=chip.locator('.instant-issue-tip'),word=page.locator('#rendered [data-inline-issue=warning]').filter({hasText:'quiet'});
 await word.waitFor();assert.equal(await word.innerText(),'quiet');
 assert.equal(await word.getAttribute('tabindex'),null,'the fragment shares its margin button, not a second tab stop');
 assert.equal(await word.evaluate(el=>getComputedStyle(el).textDecorationStyle),'dotted');
 assert.equal(await tip.isVisible(),false);
 await word.hover();await tip.waitFor();assert.equal(await tip.locator('.instant-issue-reason').innerText(),'Formatting omitted');assert.equal(await tip.locator('.instant-issue-jump').innerText(),'Jump to line 4');
 await page.waitForFunction(()=>document.querySelector('.instant-issue-control[data-tip-at-fragment] .instant-issue-tip')?.style.insetInlineStart);
 const localWord=await word.boundingBox(),localTip=await tip.boundingBox();
 assert.ok(Math.abs(localTip.x-localWord.x)<12&&Math.abs(localTip.y-localWord.y)<120,{localWord,localTip});
 assert.ok(localTip.x>=0&&localTip.x+localTip.width<=width,{localTip,width});
 await snap('instant-inline-tooltip-'+width);
 await source.focus();await word.hover();await tip.waitFor();
 await page.keyboard.press('Escape');await tip.waitFor({state:'hidden',timeout:1200});
 assert.ok(await source.evaluate(el=>el===document.activeElement),'dismissing the hint never takes the source caret');
 await page.mouse.move(width-1,599);
 await word.hover();await tip.waitFor();
 await word.click();assert.deepEqual(await locate(valid),[testLine,valid,true]);
 await page.mouse.move(width-1,599);
 await chip.hover();await tip.waitFor();
 await page.waitForFunction(()=>document.querySelector('.instant-issue-tip')?.style.getPropertyValue('--tip-tail'));
 const pointedAt=await tip.evaluate(el=>el.getBoundingClientRect().left+parseFloat(el.style.getPropertyValue('--tip-tail')));
 assert.ok(Math.abs(pointedAt-(localWord.x+localWord.width/2))<4,'margin hover still points to the exact word');
 await snap('instant-tooltip-'+width);
 await page.mouse.move(width-1,599);await tip.waitFor({state:'hidden'});
 await page.locator('#preview-scroll').focus();await page.keyboard.press('Tab');await tip.waitFor();await page.keyboard.press('Escape');
 await tip.waitFor({state:'hidden'});assert.equal(await chip.evaluate(el=>el===document.activeElement),true);
 await chip.focus();await page.keyboard.press('Enter');
 assert.deepEqual(await locate(valid),[testLine,valid,true]);
 assert.equal(await drawer.isVisible(),false);
 await snap('instant-current-prose-'+width);
 await source.focus();await page.keyboard.press('F5');
 await page.waitForFunction(()=>document.querySelector('#compile-open').dataset.pdfState==='ready'||document.querySelector('#build-advice:not([hidden]),#it-primary-tools[data-build-error]'),null,{timeout:48000}).then(async()=>assert.equal(await page.locator('#compile-open').getAttribute('data-pdf-state'),'ready',await page.locator('#build-advice').textContent()));
 assert.equal(sessions,1);assert.equal(artifacts.size,1,'real Tectonic accepts the unsupported Instant formatting and ordinary makebox fixture');
 assert.equal(await red.count(),0);assert.equal(await chip.getAttribute('data-severity'),'warning');
 assert.equal(await alert.count(),0);
 assert.equal(await page.locator('#output-live-tab').getAttribute('aria-selected'),'true');
 // A current box fallback does not make another literal formula in that
 // paragraph ambiguous. Both the exact cue and the warning fit their margins.
 const formula=String.raw`\(g(t)=at^2\)`, extra=' Check '+formula+' here.';
 await replace('recently fitted baseline.','recently fitted baseline.'+extra);
 const formulaView=page.locator('#rendered .katex').filter({has:page.locator('annotation:text-is("g(t)=at^2")')});
 await formulaView.locator('.katex-html').click();
 assert.deepEqual(await locate(formula),[testLine,formula,true],'jump to the literal formula, not the warned paragraph start');
 const paired=page.locator('#rendered > .render-block[data-source-cue-formula]');
 await paired.waitFor();
 const margins=await paired.evaluate(el=>{
   const note=el.querySelector('.instant-issue-control:not([hidden])')?.getBoundingClientRect();
   const para=el.getBoundingClientRect(),cue=getComputedStyle(el,'::before');
   return [note?.right<=para.left+1,cue.insetInlineEnd,cue.pointerEvents];
 });
 assert.deepEqual(margins,[true,'-8px','none']);
 const nested=' '+String.raw`\framebox{\(g(t)=at^2\)}`+' inside.';
 await replace(extra,nested+extra);await formulaView.nth(1).waitFor();
 await formulaView.locator('.katex-html').first().click();
 assert.deepEqual(await locate('Subtract the'),[testLine,'Subtract the',true],'a formula inside a warned fragment keeps the paragraph pointer');
 assert.equal(await paired.count(),0);
 await formulaView.locator('.katex-html').last().click();
 const lastSource=await page.evaluate(tex=>{
   const e=window.instantDebug.editor;return [e.state.selection.main.head,e.state.doc.toString().lastIndexOf(tex)];
 },formula);
 assert.equal(lastSource[0],lastSource[1],'the identical safe formula still maps by occurrence, not by text alone');
 await paired.waitFor();
 await replace(nested+extra,'');
 const tabBox=await page.locator('#document-tabs').boundingBox();
 await replace(valid,invalid);
 const instantUnknown=page.getByRole('button',{name:'Not rendered by Instant: '+invalid,exact:true});
 await instantUnknown.waitFor();await instantUnknown.evaluate(el=>window.preCompileIssue=el);
 assert.equal(await page.locator('#rendered [data-inline-issue=warning] > .tex-inline-unrendered').isVisible(),true,'unverified spelling stays literal');
 await source.focus();await page.keyboard.press('F5');
 await alert.waitFor({timeout:48000});
 assert.match(await page.locator('#it-typeset').getAttribute('aria-description'),/1 error.*Problems/i);
 assert.deepEqual(await page.locator('#document-tabs').boundingBox(),tabBox,'an error does not displace any file tab');
 assert.equal(sessions,2);assert.equal(artifacts.size,1);
 assert.equal(await drawer.isVisible(),false,'native error does not steal working space');
 assert.equal(await red.innerText(),invalid);assert.equal(await page.locator('.cm-pdf-error-line').innerText(),String(testLine));
 const nativeChip=page.getByRole('button',{name:'LaTeX error: '+invalid,exact:true});
 await nativeChip.waitFor();assert.equal(await chip.count(),1);
 assert.equal(await nativeChip.evaluate(el=>el===window.preCompileIssue),true,'native verification updates the existing marker in place');
 assert.equal(await nativeChip.getAttribute('data-severity'),'error');
 assert.equal(await nativeChip.locator('svg.lucide-error').count(),1);
 assert.equal(await amber.count(),0,'a proven native error replaces amber at the same site');
 const missing=nativeChip.locator(':scope > .instant-issue-word');
 await missing.waitFor();assert.equal(await missing.innerText(),invalid);
 assert.equal(await nativeChip.evaluate(el=>el.parentElement.matches('[data-inline-issue=error]')),true,'the one action lives on the exact unresolved word');
 assert.equal(await nativeChip.locator('svg.lucide-error').isVisible(),false,'no duplicate icon in the margin');
 assert.equal(await page.locator('#rendered [data-inline-issue=error] > .tex-inline-unrendered').isVisible(),false);
 assert.equal(await page.locator('#rendered > .render-block > p').first().innerText(),'Subtract the '+invalid+' exponential envelope from the recently fitted baseline.');
 assert.equal(await missing.evaluate(el=>el.tabIndex),-1);
 assert.equal(await page.locator('#build-advice').isVisible(),false,'inline errors keep the preview interactive');
 await missing.hover();await tip.waitFor();
 assert.equal(await tip.locator('.instant-issue-reason').innerText(),'Undefined control sequence');
 assert.equal(await tip.locator('code.instant-issue-command').innerText(),invalid);
 assert.equal(await tip.locator('.instant-issue-jump').innerText(),'Jump to line 4');
 assert.equal(await tip.locator('.instant-issue-jump svg').count(),1);
 assert.equal(await tip.getByRole('button').count(),0,'the visible jump remains part of the one keyboard action');
 await snap('native-local-tooltip-'+width);
 await verifyPointerEscape(missing,tip);
 await verifyPointerEscape(nativeChip,tip);
 await missing.hover();await tip.locator('.instant-issue-jump').click();
 assert.deepEqual(await locate(invalid),[testLine,invalid,true]);
 // The named anchor zooms with the actual document, the explanation stays
 // readable and inside the scrollport even when its word is near the edge.
 for(const percent of [80,150,250,100]){
   await page.mouse.move(width-2,639);
   await page.locator('#it-preview-zoom').selectOption(String(percent),{force:true});
   await missing.hover();await tip.waitFor();await page.waitForFunction(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))));
   const r=await tip.boundingBox(),v=await preview.boundingBox();
   assert.ok(r.x>=v.x-1&&r.x+r.width<=v.x+v.width+1,JSON.stringify({percent,tip:r,port:v}));
 }
 await nativeChip.focus();await page.keyboard.press('Space');assert.deepEqual(await locate(invalid),[testLine,invalid,true]);
 assert.equal(await page.locator('#output-live-tab').getAttribute('aria-selected'),'true');
 const themeProof={};
 for(const mode of ['neutralLight','neutralDark']){
   await menu.click();await page.getByRole('menuitem',{name:'Settings…',exact:true}).click();
   await page.locator('#theme-preset').selectOption(mode,{force:true});await page.locator('#settings-ok').click();
   await page.waitForFunction(mode=>document.documentElement.dataset.appearance===mode,mode);
   const css=await nativeChip.evaluate(el=>{
     const colour=getComputedStyle(el).color,viewport=document.getElementById('preview-scroll');
     return {colour,bg:getComputedStyle(viewport).getPropertyValue('--instant-paper').trim()};
   });
   const hex='#'+css.colour.match(/\d+/g).slice(0,3).map(n=>Number(n).toString(16).padStart(2,'0')).join('');
   themeProof[mode]=contrast(hex,css.bg);
   assert.ok(themeProof[mode]>=4.5,[mode,css,themeProof]);
   await nativeChip.scrollIntoViewIfNeeded();
   await snap('native-margin-'+mode+'-'+width);
 }
 assert.equal(await page.locator('#toast').isVisible(),false);
 const instantBox=await preview.boundingBox(),instantScroll=await preview.evaluate(el=>el.scrollTop);
 const sourceScroll=page.locator('.cm-scroller'),beforeSourceBox=await sourceScroll.boundingBox();
 await page.keyboard.press('Alt+6');
 const item=rows.getByRole('button',{name:/error: Undefined control sequence.*notARealOperator.*Ln 4/i});
 await item.waitFor();assert.match(await item.getAttribute('title'),/Also not rendered by Instant/);
 assert.equal(await rows.locator('.problem-item').count(),1);
 assert.equal(await problemsTab.locator('.problem-tab-count').innerText(),'1');
 assert.equal(await problemsTab.getAttribute('aria-description'),'1 error');
 assert.ok(await problemsTab.evaluate(el=>el===document.activeElement));
 await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowLeft');
 assert.ok(await problemsTab.evaluate(el=>el===document.activeElement&&el.matches(':focus-visible')));
 assert.equal(await problemsTab.evaluate(el=>getComputedStyle(el).outlineWidth),'1px');
 const dock=await drawer.boundingBox(),newSourceBox=await sourceScroll.boundingBox();
 assert.ok(dock.height<=82,'one row or a natural two-line wrap in the Source dock: '+dock.height);
 assert.equal(await drawer.evaluate(el=>el.parentElement.id),'source-pane');
 assert.ok(Math.abs(beforeSourceBox.height-newSourceBox.height-dock.height)<1);
 assert.deepEqual(await preview.boundingBox(),instantBox,'opening Problems does not shorten or cover Instant');
 assert.equal(await preview.evaluate(el=>el.scrollTop),instantScroll);
 assert.equal(await drawer.locator('.problem-origin').count(),0);
 const location=item.locator('.problem-source-link');
 assert.equal(await location.innerText(),'Ln 4','when no file is displayed, do not draw a separator');
 assert.equal(await location.evaluate(el=>getComputedStyle(el).textDecorationLine),'none','the row is the only action');
 assert.equal(await item.getAttribute('aria-description'),'Go to source line 4');
 const commandPaint=await item.locator('code.problem-command').evaluate(el=>({text:el.textContent,font:getComputedStyle(el).fontFamily}));
 assert.equal(commandPaint.text,invalid);assert.match(commandPaint.font,/monospace/);
 const adjacent=await item.evaluate(btn=>{
   const cmd=btn.querySelector('.problem-command'),line=btn.querySelector('.problem-file');
   const r=[...cmd.getClientRects()].at(-1), l=line.getBoundingClientRect();
   return l.top<r.bottom?l.left-r.right:line.previousElementSibling===cmd;
 });
 assert.ok(adjacent===true||(adjacent>=0&&adjacent<22),adjacent);
 await snap('single-cause-problems-'+width);
 await page.keyboard.press('Alt+L');
 await page.getByRole('menuitemradio',{name:'Output only',exact:true}).press('Enter');
 assert.ok(await drawer.evaluate(el=>el.parentElement.classList.contains('preview-panel')));
 assert.ok(await problemsTab.evaluate(el=>el===document.activeElement),'focused dock tab follows a keyboard layout switch');
 await page.keyboard.press('Escape');
 assert.equal(await drawer.isVisible(),false);assert.ok(await workbench.evaluate(el=>el.classList.contains('preview-only')));
 await page.keyboard.press('Escape');await page.keyboard.press('Alt+6');await item.waitFor();
 await item.click();assert.deepEqual(await locate(invalid),[testLine,invalid,true]);
 await page.locator('#build-output-view').click();const output=await page.locator('#build-output').innerText();
 assert.match(output,/main\.tex:4: Undefined control sequence/);
 assert.match(output,/l\.4 .*\\notARealOperator/);
 await page.getByRole('tab',{name:'aside.tex',exact:true}).click();await page.locator('#problems-close').click();
 assert.equal(await red.count(),0);assert.equal(await chip.count(),0);assert.equal(await alert.count(),0);
 await page.getByRole('tab',{name:'scroll-notes.tex',exact:true}).click();
 await checkMenuCount('Problems, 27 warnings');assert.equal(await alert.count(),0);
 await source.focus();await page.keyboard.press('F5');await alert.waitFor({timeout:48000});
 await checkMenuCount('Problems, 1 error, 26 warnings');
 assert.equal(sessions,3);assert.equal(artifacts.size,1);
 await page.keyboard.press('Control+Shift+M');await page.locator('#problems-view').click();
 const beforeScroll=await rows.evaluate(el=>({view:el.clientHeight,total:el.scrollHeight}));
 assert.ok(beforeScroll.total>beforeScroll.view*2,beforeScroll);
 const drawerBox=await drawer.boundingBox();assert.ok(drawerBox.height<195&&drawerBox.height>135,drawerBox);
 await rows.focus();await page.keyboard.press('PageDown');
 await page.waitForFunction(()=>document.querySelector('#problems-list').scrollTop>15);
 assert.ok(await rows.evaluate(el=>el===document.activeElement));
 assert.equal(await rows.locator('.problem-item').count(),27);
 assert.equal(await problemsTab.locator('.problem-tab-count').innerText(),'27');
 assert.equal(await problemsTab.getAttribute('aria-description'),'1 error, 26 warnings');
 const rgbHex=css=>'#'+css.match(/\d+/g).slice(0,3).map(n=>Number(n).toString(16).padStart(2,'0')).join('');
 const panelProof={};
 for(const [surface,workspace,mode] of [['#f0f0ef','#202020','dark'],['#262626','#f7f6f4','light']]){
   await menu.click();await page.getByRole('menuitem',{name:'Settings…',exact:true}).click();
   await page.locator('#theme-preset').selectOption('custom',{force:true});
   await page.evaluate(({surface,workspace})=>{
     for(const [role,value] of [['surface',surface],['code',workspace]]){
       const swatch=document.querySelector('[data-palette='+role+']');swatch.value=value;
       swatch.dispatchEvent(new Event('change',{bubbles:true}));
     }
   },{surface,workspace});
   await page.locator('#settings-ok').click();
   assert.equal(await page.locator('html').getAttribute('data-theme'),mode);
   const css=await drawer.evaluate(el=>['.problem-glyph.error','.problem-glyph.warning'].map(selector=>getComputedStyle(el.querySelector(selector)).color));
   panelProof[mode]=css.map(c=>contrast(rgbHex(c),surface));
   assert.ok(panelProof[mode].every(ratio=>ratio>=4.5),[mode,css,panelProof]);
   await menu.click();
   assert.ok(contrast(rgbHex(await page.locator('#problems-toggle .problem-severity svg').evaluate(svg=>getComputedStyle(svg).color)),surface)>=4.5);
   await page.keyboard.press('Escape');
 }
 await replace('Subtract the','Re-evaluate the');
 await checkMenuCount('Problems, 27 warnings');
 assert.equal(await alert.count(),0);assert.equal(await red.count(),0);
 assert.equal(await rows.locator('.problem-item').count(),27);
 assert.equal(await problemsTab.getAttribute('aria-description'),'27 warnings');
 assert.equal(sessions,3,'editing does not compile');
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify({themeProof,panelProof,longDrawerHeight:drawerBox.height,rows:27,scrollablePixels:beforeScroll.total-beforeScroll.view}));
 console.log('PASS real LaTeX valid/invalid paths, current prose, one locally named compiler error, exact source jump, compact diagnostics and zoom-safe explanation.');
}finally{await browser.close();await new Promise(r=>server.httpServer.close(r));await rm(testDir,{recursive:true,force:true,maxRetries:5,retryDelay:200});}
