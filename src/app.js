import './bridge.js';
import {askDecision} from './decision.js';
import './style.css';
import './document.css';
import {ResourceStore,initResources} from './resources.js';
import '@fontsource-variable/jetbrains-mono';
import '@fontsource-variable/inter';
import './interface.css';
import {installWindowChrome} from './window-chrome.js';
import './appearance.css';
import './pageless.css';
import './split-grip-view.css';
import './workbench-material.css';
import './instant-document.css';
import './editor-reference-dialogs.css';
import {mountCompilerSettings} from './compiler-settings.js';
import './instant-source-cue.css';
import {mountInstantSourceCue,sourceCueBlockIndex} from './instant-source-cue.js';
import {instantPrintMeasure,authoredPageBreakGuides} from './instant-print-measure.js';
import {captureInstantViewport,restoreInstantViewport,revealInstantHeading,liveHeadingNumbers,followInstantSource,findInstantMathAnchor} from './instant-viewport.js';
import {normalizeAppearance,resolvePalette} from './appearance.js';
import {mountAppearance} from './appearance-panel.js';
import {EditorState,EditorSelection,Compartment,Prec} from '@codemirror/state';
import {EditorView,keymap,lineNumbers,highlightActiveLine,highlightActiveLineGutter,drawSelection} from '@codemirror/view';
import {defaultKeymap,history,historyKeymap,indentWithTab} from '@codemirror/commands';
import {syntaxHighlighting,HighlightStyle} from '@codemirror/language';
import {tex,mathFenceTag,headingCommandTag,mathSymbolTag,mathWordTag,mathStyleTag,mathOperationTag,macroDeclarationTag} from './tex-syntax.js';
import {sourceSoftWrap} from './source-wrap.js';
import {adaptiveSourceShare} from './adaptive-split.js';
import {tags} from '@lezer/highlight';
import {autocompletion} from '@codemirror/autocomplete';
import {DraftRenderer,example} from './render.js';
import {markCompactInlineMath,attachInlinePunctuation} from './inline-math.js';
import {documentTemplate,startPosition,mountTemplates,completeArticle} from './template.js';
import {initCompilePane} from './compile-ui.js';
import {initProblems} from './problems.js';
import {dismissInstantHints,renderInstantIssue} from './instant-issue-ui.js';
import {sourceBuildMarks,putSourceBuildMarks,sourceBuildGutter} from './source-build-marks.js';
import {sourcePositionLabel,sourcePositionMarker} from './source-position.js';
import {CommandDictionary,completionSource,completionKeys,completionOptionAdditions} from './completion.js';
import {mountIcons} from './icons.js';
import {fillShellMenuRow} from './shell-menu-row.js';
import {initAI,previewSelection} from './ai-ui.js';
import {initWorkReview} from './work-review.js';
import {initFileSync} from './file-sync.js';
import {localAutocomplete} from './local-autocomplete.js';
import {bracketCompletion} from './brackets.js';
import {mountDocumentTabs} from './document-tabs.js';
import {mountProjectNavigator} from './project-navigator.js';
import {captureSourceViewport,restoreSourceViewport,sourceCaretMargins} from './source-viewport.js';
import {preambleFolding,foldFreshTeachingPreamble,foldDocumentPreamble} from './preamble-fold.js';
import {latexScopeFolding} from './scope-fold.js';
import {mountLayoutPicker,readLayoutPreference,rememberLayout} from './workspace-layout.js';
import './utility-ui.css';
import './completion-popup.css';
import {sourceSearch,startFind} from './source-search.js';
import {mountCommands} from './commands.js';
import './workbench-motion.css';
import './studio.css';
import './inspector.css';
import {createSettings} from './settings.js';
import './settings.css';
import {settleInk} from './workbench-motion.js';

const $=id=>document.getElementById(id),api=window.instant,resources=new ResourceStore(),renderer=new DraftRenderer({inlineIssueTargets:true,resolveImage:name=>resources.image(name),getBibliography:name=>resources.bibliography(name)});
mountIcons();
const preferences=createSettings();
let workspace=null;try{workspace=await api?.loadWorkspace();}catch{}
let persistTimer=0,restoringWorkspace=true;
function persistWorkspace(owner=null){clearTimeout(persistTimer);if(restoringWorkspace||(openingFile&&owner!==filePickerOwner))return;captureTab();const snapshot={version:1,active:activeTab?.id??null,recent:recentTabs,tabs:tabs.map(t=>({id:t.id,name:t.name,dirty:t.dirty,assets:t.assets,text:t.state.doc.toString(),selection:t.state.selection.toJSON(),scroll:t.scroll,sourceViewport:t.sourceViewport,previewScroll:t.previewScroll,previewViewport:t.previewViewport,sync:t.sync}))};return api?.saveWorkspace(snapshot).then(()=>true).catch(()=>{toast('Workspace recovery could not be saved. Press Ctrl+S to save your files.');return false;});}
function scheduleWorkspace(){if(!restoringWorkspace){clearTimeout(persistTimer);persistTimer=setTimeout(persistWorkspace,250);}}
let devDraft=null;
if(!workspace?.tabs?.length&&import.meta.hot)try{devDraft=JSON.parse(sessionStorage.getItem('instant-dev-draft'));if(devDraft?.assets)resources.load(devDraft.assets);}catch{}
let saved=[];try{saved=await api?.loadDictionary()||[];}catch{}
let appearance=normalizeAppearance();
try{appearance=normalizeAppearance(await api?.loadAppearance());}catch{}
const dictionary=new CommandDictionary(saved,entries=>api?.saveDictionary(entries).catch(()=>toast('Could not save the command dictionary')));
const autocomplete=localAutocomplete({api,toast});
let frame=0,result,dirty=false,sourceName=devDraft?.name||'Untitled.tex',exporting=false;
let selected=null,fileSync=null,aiUI=null;
let projectNavigator=null;
const followPreference='instant-follow-editor';
let followEditor=true;
try{followEditor=localStorage.getItem(followPreference)!=='off';}catch{}
let pendingFollow=null,followFrame=0,sourceCue=null;
let pendingTabInk=null;

const tabs=[];let recentTabs=[];let activeTab=null,switchingTab=false;
let writingFile=false, openingFile=false, closeTicket=null;
const filePickerOwner=Symbol('file picker');
const navLocked=owner=>writingFile || (openingFile&&owner!==filePickerOwner) || (closeTicket!==null && owner!==closeTicket);
const documentTabs=mountDocumentTabs({list:$('document-tab-list'),closes:$('document-tab-actions'),panel:$('workspace'),
  activate:(tab,focus)=>switchTab(tab,null,focus),close:closeTab});

const editorTheme=new Compartment();
function themeExtension(dark=resolvePalette(appearance,matchMedia('(prefers-color-scheme: dark)').matches).dark){
  return [EditorView.theme({'&':{backgroundColor:'var(--code)',color:'var(--ink)'},'.cm-content':{caretColor:'var(--accent)'}},{dark}),
    syntaxHighlighting(HighlightStyle.define([{tag:tags.keyword,color:'var(--accent)'},{tag:tags.bracket,color:'var(--typeset-brace,var(--muted))'},{tag:tags.typeName,color:'var(--typeset-environment,var(--accent))'},{tag:headingCommandTag,color:'var(--typeset-heading,var(--ink))',fontWeight:'730'},{tag:mathFenceTag,color:'var(--typeset-math-fence,var(--muted))',fontWeight:'675'},
      {tag:mathSymbolTag,color:'var(--typeset-math-symbol,var(--accent))',fontWeight:'620'},
      {tag:mathWordTag,color:'var(--typeset-math-word,var(--ink))'},
      {tag:mathStyleTag,color:'var(--typeset-math-style,var(--muted))',fontWeight:'620'},
      {tag:mathOperationTag,color:'var(--typeset-math-operation,var(--ink))',fontWeight:'660'},
      {tag:macroDeclarationTag,color:'var(--typeset-heading,var(--ink))',fontWeight:'730'},
      {tag:tags.number,color:'var(--typeset-number,var(--accent))'},{tag:tags.comment,color:'var(--muted)',fontStyle:'italic'}]))];
}
function syncEditorTheme(dark=resolvePalette(appearance,matchMedia('(prefers-color-scheme: dark)').matches).dark){
  if(editor.state.facet(EditorView.darkTheme)!==dark)editor.dispatch({effects:editorTheme.reconfigure(themeExtension(dark))});
  editor.requestMeasure();
}
const editorExtensions=[
  EditorView.scrollMargins.of(sourceCaretMargins),
  lineNumbers({domEventHandlers:sourceBuildGutter(line=>problems.showSourceLine(line))}),sourcePositionMarker,highlightActiveLine(),highlightActiveLineGutter(),drawSelection(),history(),EditorView.lineWrapping,sourceSoftWrap,tex,
  autocomplete.extension,
  bracketCompletion,preambleFolding,latexScopeFolding(source=>dictionary.index(source)),sourceBuildMarks,
  autocompletion({override:[completionSource(dictionary,()=>resources.assets)],activateOnTyping:true,maxRenderedOptions:100,interactionDelay:0,icons:false,addToOptions:completionOptionAdditions}),completionKeys,
  // With Caps Lock, Shift+F can report a lowercase key. CodeMirror then
  // tries the unshifted Find binding first. Handle the layout chord before it.
  Prec.highest(EditorView.domEventHandlers({keydown(e){
    if(!e.shiftKey||!(e.ctrlKey||e.metaKey)||e.altKey||e.isComposing||e.keyCode===229)return false;
    const key=e.key.toLowerCase();
    if(key!=='f'&&!(e.code==='KeyF'&&key==='а'))return false;
    if(!e.repeat)toggleFocus();
    return true;
  }})),
  keymap.of([{key:'Mod-o',run:()=>{open();return true;}},{key:'Mod-n',run:()=>{newDraft();return true;}},{key:'Mod-t',run:()=>{newDraft();return true;}},...defaultKeymap,...historyKeymap,indentWithTab]),
  sourceSearch, editorTheme.of(themeExtension()),
  EditorView.contentAttributes.of({'aria-label':'LaTeX source'}),
  EditorView.updateListener.of(update=>{
    if(update.docChanged||(update.focusChanged&&!update.view.hasFocus))sourceCue?.clear();
    if(update.docChanged){setDirty(true);scheduleWorkspace();scheduleRender();fileSync?.changed();aiUI?.documentChanged();}
    if(update.selectionSet||update.docChanged){
      updateCursor();queueMicrotask(editorSelection);
      if(update.view.hasFocus&&update.transactions.some(t=>['input','delete','select','undo','redo'].some(kind=>t.isUserEvent(kind))))
        requestInstantFollow(update.state);
      if(!update.docChanged&&update.view.hasFocus&&update.transactions.some(t=>t.isUserEvent('select')))
        sourceCue?.point();
    }
  })
];
const initialEditorState=EditorState.create({doc:devDraft?.text??documentTemplate,
  selection:{anchor:devDraft?.head??startPosition},extensions:editorExtensions});
let confirmedFirstRun=false;
// No response, old transport, unreadable workspace or a browser/window
// preference must not fold a returning user's workspace.
if(workspace?.firstRun===true&&!workspace.tabs?.length&&!devDraft)
  try{confirmedFirstRun=localStorage.length===0;}catch{}
const startupEditorState=confirmedFirstRun?foldDocumentPreamble(initialEditorState):initialEditorState;
const editor=new EditorView({state:startupEditorState,parent:$('editor')});
editor.scrollDOM.tabIndex=0;
editor.scrollDOM.setAttribute('role','region');
editor.scrollDOM.setAttribute('aria-label','Scrollable source');
editor.scrollDOM.setAttribute('aria-describedby','editor-position');
const editingSnapshot=()=>({id:activeTab?.id,doc:editor.state.doc,name:sourceName,assets:resources.assets});
const problems=initProblems({snapshot:editingSnapshot,reveal:position=>focusSource(position),
  getFocusedSourceLine:()=>editor.hasFocus?editor.state.doc.lineAt(editor.state.selection.main.head).number:null,
  mark:(native,preview)=>putSourceBuildMarks(editor,native,preview)});
const openCompilerSettings=mountCompilerSettings({trigger:$('compiler-settings'),preferences});
const compilePane=initCompilePane({openCompilerSettings,notify:toast,isEditorComposing:()=>editor.composing||editor.compositionStarted,
  getSnapshot:editingSnapshot,onBuild:event=>{
    const markers=problems.onBuild(event);
    if(event.snapshot.id===activeTab?.id)scheduleRender();
    return markers;
  },
  ensureOutputVisible:()=>{if($('workspace').classList.contains('writing-only'))setWorkspaceLayout('split');},
  getCursorLine:()=>editor.state.doc.lineAt(editor.state.selection.main.head).number,
  revealSourceLine:n=>{if(Number.isInteger(n)&&n>=1&&n<=editor.state.doc.lines)focusSource(editor.state.doc.line(n).from,true);},
  getTabSnapshot:id=>{const tab=tabs.find(t=>t.id===id);return tab?{id:tab.id,doc:tab.state.doc,name:tab.name,assets:tab.assets}:null;}});
function updateCursor(){
  projectNavigator?.update();
  const readout=$('editor-position'),position=sourcePositionLabel(editor.state);
  if(readout.textContent!==position)readout.textContent=position;
}
function setDirty(value){dirty=value;api?.setDirty(value||tabs.some(t=>t!==activeTab&&t.dirty));if(activeTab&&!switchingTab){activeTab.dirty=value;activeTab.name=sourceName;drawTabs();scheduleWorkspace();}document.title=`${dirty?'• ':''}Instant TeX — ${sourceName}`;}
function scheduleRender(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;render();});}
const previewScroll=$('preview-scroll'),rendered=$('rendered');
const previewEmpty=$('preview-empty'),sourceContentJumps=[$('source-content-jump')].filter(Boolean);
let mathFocusFrame=0,pendingInstantTab=null,pendingSourceTab=null;
let instantRenderedTab=null,instantRenderedDoc=null,instantHeadingNumbers=new Map();
let renderedBodyStart=null,renderedBodyEnd=null;
function hasExactInlineFormulaWitness(block){
  if(!block?.valid||block.stale||(block.kind!=='text'&&block.kind!=='heading'))return false;
  // An anchored formatting fallback paints its current argument. It does
  // not invalidate a neighboring literal formula; a raw/uncertain one can.
  const issues=block.previewIssues??(block.previewIssue?[block.previewIssue]:[]);
  return issues.every(issue=>issue.detail==='formatting'&&issue.site&&Number.isInteger(issue.fragmentId));
}
const isOutsideInlineFallback=formula=>!formula.closest('[data-instant-fragment]');
function resolveSourceFormula(state,block,element){
  const from=Math.min(state.anchor,state.head),to=Math.max(state.anchor,state.head);
  if(block.kind==='math'){
    if(from<block.from||to>=block.to)return null;
    // Tagged alignment can render one independent KaTeX equation per row.
    // These rows lack exact source ranges; keep the paragraph cue rather
    // than claiming the first row is the expression under the caret.
    const expressions=element.querySelectorAll('.katex-display .katex');
    return expressions.length===1?expressions[0]:null;
  }
  if(!hasExactInlineFormulaWitness(block)||block.to-block.from>6000)return null;
  const source=state.doc.sliceString(block.from,block.to);
  if(renderer.instantMacros?.pattern?.test(source))return null;
  const expressions=element.querySelectorAll('.katex');
  if(expressions.length>32)return null;
  const bySource=new Map();
  for(const entry of expressions){
    const latex=entry.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
    if(!latex)continue;
    if(!bySource.has(latex))bySource.set(latex,[]);
    bySource.get(latex).push(entry);
  }
  for(const [latex,matches] of bySource){
    for(let i=0;i<matches.length;i++){
      if(!isOutsideInlineFallback(matches[i]))continue;
      const anchor=findInstantMathAnchor(source,0,source.length,latex,{index:i,count:matches.length});
      if(anchor===null)continue;
      const length=latex.length+(source[anchor]==='$'?2:4);
      if(from>=block.from+anchor&&to<block.from+anchor+length)return matches[i];
    }
  }
  return null;
}
sourceCue=mountInstantSourceCue({scroll:previewScroll,rendered,resolveFormula:resolveSourceFormula,
  markSource:value=>editor.dom.toggleAttribute('data-source-cue-formula',value),snapshot:()=>{
  if(!activeTab||switchingTab||openingFile||restoringWorkspace||!editor.hasFocus||editor.composing||editor.compositionStarted)return null;
  const {doc,selection}=editor.state,{anchor,head}=selection.main;
  return {tab:activeTab,doc,anchor,head,bodyStart:renderedBodyStart,bodyEnd:renderedBodyEnd,
    blocks:instantRenderedTab===activeTab&&instantRenderedDoc===doc?result?.blocks:null};
}});
editor.scrollDOM.addEventListener('wheel',()=>sourceCue.clear(),{passive:true});
// Clicking a caret already on that coordinate may emit no editor transaction.
editor.contentDOM.addEventListener('click',event=>{
  if(event.button===0&&!event.altKey&&!event.ctrlKey&&!event.metaKey)sourceCue.point({explicit:true});
});
function requestInstantFollow(state){
  if(!followEditor||!activeTab||switchingTab||openingFile||restoringWorkspace)return;
  pendingFollow={tab:activeTab,doc:state.doc,position:state.selection.main.head};
  if(!frame&&!followFrame)followFrame=requestAnimationFrame(()=>{followFrame=0;flushInstantFollow();});
}
function flushInstantFollow(){
  const target=pendingFollow;pendingFollow=null;
  if(!followEditor||!target||target.tab!==activeTab||target.tab!==instantRenderedTab||
      target.doc!==editor.state.doc||target.doc!==instantRenderedDoc||!editor.hasFocus||
      previewScroll.hidden||renderedBodyStart===null||target.position<renderedBodyStart||
      (renderedBodyEnd!==null&&target.position>=renderedBodyEnd))return;
  if(followInstantSource(previewScroll,rendered,target.position))captureVisibleInstant(activeTab);
}

const scrollOffset=value=>Number.isFinite(value)&&value>0?value:0;
function restoreVisibleSource(){
  if(!activeTab||pendingSourceTab!==activeTab||!editor.scrollDOM.clientHeight)return;
  const tab=pendingSourceTab;pendingSourceTab=null;
  if(!restoreSourceViewport(editor,tab.sourceViewport))editor.scrollDOM.scrollTop=scrollOffset(tab.scroll);
}
const watchEditorVisibility=new ResizeObserver(restoreVisibleSource);
watchEditorVisibility.observe(editor.scrollDOM);
// Only an actually clipped display equation adds a Tab stop. Recheck after
// render, zoom, font or width changes; no JS scrolling on behalf of the user.
function scheduleMathFocus(){
  if(mathFocusFrame)return;
  mathFocusFrame=requestAnimationFrame(()=>{
    mathFocusFrame=0;
    if(!previewScroll.clientWidth)return;
    const sizes=[...rendered.querySelectorAll('.katex-display')].map(el=>[el,el.scrollWidth>el.clientWidth+1]);
    for(const [el,overflow] of sizes) {
      if(overflow&&el.tabIndex!==0){
        el.tabIndex=0;el.setAttribute('role','region');el.setAttribute('aria-label','Scrollable equation');
      }else if(!overflow&&el.hasAttribute('tabindex')){
        el.removeAttribute('tabindex');el.removeAttribute('role');el.removeAttribute('aria-label');
      }
    }
  });
}
function captureVisibleInstant(tab){
  if(!tab||pendingInstantTab===tab||!previewScroll.clientHeight)return;
  tab.previewScroll=previewScroll.scrollTop;
  tab.previewViewport=tab===instantRenderedTab&&instantRenderedDoc===editor.state.doc?
    captureInstantViewport(previewScroll,rendered):null;
}
function restoreVisibleInstant(){
  if(!activeTab||pendingInstantTab!==activeTab||instantRenderedTab!==activeTab||!previewScroll.clientHeight)return;
  const tab=pendingInstantTab;pendingInstantTab=null;
  if(instantRenderedDoc!==editor.state.doc||!restoreInstantViewport(previewScroll,rendered,tab.previewViewport))
    previewScroll.scrollTop=scrollOffset(tab.previewScroll);
}
const watchPreviewSize=new ResizeObserver(()=>{
  // A PDF or Source-only presentation can hide Instant through the original
  // restore frame. Resolve that pending anchor as soon as it is visible; a
  // later capture must represent the user's new scroll, not a pending reflow.
  restoreVisibleInstant();
  scheduleMathFocus();
});
watchPreviewSize.observe(previewScroll);watchPreviewSize.observe(rendered);

function bodyStart(source){
  if(!source.includes('\\begin'))return null;
  const events=dictionary.index(source).environments;
  const begin=events.find(env=>env.open&&env.name==='document');
  if(!begin)return null;
  const end=events.find(env=>!env.open&&env.name==='document'&&env.from>=begin.to)?.from??source.length;
  const body=source.slice(begin.to,end);
  const prefix=/^(?:[ \t\r\n]+|%[^\r\n]*(?:\r?\n|$))*/.exec(body)[0].length;
  return prefix===body.length?null:begin.to+prefix;
}
let lastMeasureDoc=null;
function updateInstantMeasure(doc,source=null){
  if(appearance.instantMeasure!=='print'||doc===lastMeasureDoc)return;
  lastMeasureDoc=doc;
  const guide=instantPrintMeasure(source??doc.toString()),width=guide.mm+'mm';
  if(previewScroll.style.getPropertyValue('--instant-print-width')!==width)
    previewScroll.style.setProperty('--instant-print-width',width);
  const note=`${guide.mm} mm ${guide.explicit?'from simple geometry settings':'reference width with 25 mm margins'}. Source \\newpage marks are references, not pagination.`;
  if($('instant-width-note').textContent!==note)$('instant-width-note').textContent=note;
}
function render(){
  compilePane.refresh();
  const start=performance.now(),doc=editor.state.doc,source=doc.toString(),previous=renderer.previous;
  const scope=activeTab?.id??null;
  result=renderer.render(source,{scope});const parent=$('rendered');
  const startOfBody=bodyStart(source);
  const wrapped=/\\begin\s*\{document\}/.test(source);
  const noBody=startOfBody===null;
  updateInstantMeasure(doc,source);
  renderedBodyStart=wrapped?startOfBody:(result.blocks[0]?.from??null);
  const endOfBody=source.lastIndexOf('\\end{document}');
  renderedBodyEnd=wrapped&&endOfBody>=(startOfBody??0)?endOfBody:null;
  const pageGuides=appearance.instantMeasure==='print'&&result.blocks!==previous?
    authoredPageBreakGuides(source,result.blocks,renderedBodyStart,renderedBodyEnd):null;
  for(const jump of sourceContentJumps)jump.hidden=noBody;
  result.blocks.forEach((b,i)=>{
    let el=parent.children[i];if(!el){el=document.createElement('div');parent.append(el);}
    if(el.hasAttribute('data-instant-break-after')!==!!pageGuides?.has(b.from))
      el.toggleAttribute('data-instant-break-after',!!pageGuides?.has(b.from));
    let verified=null;
    for(const issue of b.previewIssues??[b.previewIssue]){
      const compiler=problems.nativeDiagnostic(issue?.site);
      if(compiler){verified={...issue,compilerMessage:compiler.message};break;}
    }
    const exactSite=result.blocks!==previous?(verified??b.previewIssue)?.site:null;
    const sourceLine=Number.isSafeInteger(exactSite?.from)&&exactSite.from>=0&&exactSite.from<=doc.length?
      doc.lineAt(exactSite.from).number:null;
    el.className='render-block'+(b.stale?' stale':'')+(verified?' native-error':'');el.dataset.from=b.from;
    if(el.renderHTML!==b.html){
      el.innerHTML=b.html;el.renderHTML=b.html;
      markCompactInlineMath(el);
      attachInlinePunctuation(el);
    }
    renderInstantIssue(el,b,verified,pos=>{if(activeTab?.id===scope&&editor.state.doc===doc)focusSource(pos);},sourceLine);
    el.title=b.retained?'Previous preview shown':b.stale?'This part did not render in Instant':'';
  });
  while(parent.children.length>result.blocks.length)parent.lastChild.remove();
  if(pendingTabInk&&pendingTabInk===activeTab){
    pendingTabInk=null;
    if(!previewScroll.hidden)settleInk(parent);
  }
  previewEmpty.hidden=result.blocks.length!==0;
  instantRenderedTab=activeTab;
  instantRenderedDoc=result.blocks===previous?null:doc;
  instantHeadingNumbers=instantRenderedDoc?liveHeadingNumbers(source,result.blocks,offset=>doc.lineAt(offset).from):new Map();
  projectNavigator?.refreshNumbers?.();
  restoreVisibleInstant();
  flushInstantFollow();
  sourceCue?.revalidate();
  const ms=performance.now()-start; // Developer timing, intentionally not a status-bar metric.
  problems.update(activeTab?.id,doc,result.issues);
  dictionary.observe(source,!result.issues.length);
  scheduleMathFocus();
  window.instantDebug={editor,renderer,dictionary,get result(){return result;},lastRenderMs:ms};
}
setInterval(()=>dictionary.observe(editor.state.doc.toString(),!result?.issues.length),1000);
function toast(message,scope=''){
  const notice=$('toast');
  notice.textContent=message;notice.dataset.scope=scope;notice.hidden=false;
  clearTimeout(toast.timer);toast.timer=setTimeout(()=>notice.hidden=true,5000);
}
function sameAssets(snapshot,current){
  const names=Object.keys(snapshot);
  return names.length===Object.keys(current).length && names.every(name=>Object.hasOwn(current,name) &&
    snapshot[name].data===current[name].data && snapshot[name].mime===current[name].mime);
}
async function save(saveAs=false, owner=null){
  if(!activeTab)return false;
  if(navLocked(owner)||switchingTab||openingFile){toast('Wait for the current file operation to finish');return false;}
  if(fileSync.blocked){toast('Compare the changes on disk first');return false;}
  if(workReview.pending){toast('Accept or reject the proposed edit first');return false;}
  if(!api){toast('Use the desktop app to save files');return false;}
  const tab=activeTab, snapshot={text:editor.state.doc.toString(),assets:Object.fromEntries(
    Object.entries(resources.assets).map(([name,asset])=>[name,{...asset}]))};
  writingFile=true;
  try{
    const response=await api.saveText({...snapshot,fileRevision:fileSync.revision,saveAs,...(owner?{closeRequestId:owner}:{})});
    if(!response){if(owner)toast('Save canceled. The tab is still open.');return false;}
    if(activeTab!==tab||fileSync.blocked){toast('The file changed. Review it before closing.');return false;}
    sourceName=typeof response==='string'?response:response.name;fileSync.bind(snapshot,response.watch);
    if(saveAs)projectNavigator?.forgetTab(tab.id);
    const changed=editor.state.doc.toString()!==snapshot.text||!sameAssets(snapshot.assets,resources.assets);
    setDirty(changed);
    if(changed)toast('The file was saved. Newer edits are still in the editor.','save');
    else {
      const notice=$('toast');
      if(notice.dataset.scope==='save')notice.hidden=true;
      $('save-announcement').replaceChildren('File saved');
    }
    return !changed && !fileSync.blocked && !workReview.pending;
  }catch(e){toast('Could not save: '+e.message,'save');return false;}
  finally{writingFile=false;}
}
async function saveAllForClose(event){
  const id=event?.payload?.requestId;
  if(typeof id!=='string'||!id||closeTicket===id||!api?.finishCloseSave)return;
  const finish=saved=>api.finishCloseSave({requestId:id,saved});
  if(closeTicket!==null||writingFile||openingFile||switchingTab||fileSync.blocked||workReview.pending){
    toast('Finish the current file operation before closing');try{await finish(false);}catch{}return;
  }
  closeTicket=id;let acknowledged=false,frozen=false,oldInert=false;
  try{
    captureTab();
    // The active document goes first only if it has changes. Never prompt to
    // save a blank clean tab when the unsaved work is in the background.
    const pending=[activeTab,...tabs.filter(t=>t!==activeTab)].filter(t=>t?.dirty);
    if(event.payload.confirm&&pending.length){
      const decision=await askDecision({
        title:'Save changes before exiting?',
        body:'Unsaved changes stay in workspace recovery until you close their tabs.',
        files:pending.map(t=>t.name),save:pending.length===1?'Save':'Save all',discard:'Exit without saving',
      });
      if(decision==='cancel'||fileSync.blocked||workReview.pending)return;
      if(decision==='discard'){
        oldInert=document.body.inert;document.body.inert=true;frozen=true;
        if(await persistWorkspace()===false)return;
        await api.finishCloseSave({requestId:id,discard:true});acknowledged=true;
        return;
      }
    }
    for(const tab of pending){
      if(tab!==activeTab)await switchTab(tab,id);
      if(activeTab!==tab || fileSync.blocked || workReview.pending || !await save(false,id))return;
    }
    const clean=()=>!dirty&&!tabs.some(t=>t.dirty)&&!workReview.pending&&!fileSync.blocked;
    captureTab();if(!clean()){toast('Unsaved changes remain. The editor is still open.');return;}
    // Lock the final UI-to-native handoff, not file-picker time. If the user
    // edits during a slow save, the exact snapshot comparison above aborts.
    oldInert=document.body.inert;document.body.inert=true;frozen=true;
    if(await persistWorkspace()===false || !clean())return;
    await api.setDirty(false);if(!clean())return;
    const closed=await finish(true);acknowledged=true;
    if(!closed)toast('Tabs changed. The editor is still open.');
  }catch(e){toast('Could not finish saving: '+e.message);}
  finally{
    if(!acknowledged)try{await finish(false);}catch{/* stale request or disconnected host: never close here */}
    if(frozen)document.body.inert=oldInert;
    closeTicket=null;
  }
}
function replaceDoc(text,name,anchor=0,assets={}){resources.load(assets);renderer.invalidateAssets();
  if(activeTab){activeTab.previewScroll=0;activeTab.previewViewport=null;activeTab.sourceViewport=null;pendingInstantTab=activeTab;pendingSourceTab=null;}
  renderer.previous=[];editor.dispatch({changes:{from:0,to:editor.state.doc.length,insert:text},selection:{anchor},scrollIntoView:true});sourceName=name;setDirty(false);editor.focus();$('selection-ai').hidden=true;
}
function newDraft(){if(navLocked(null)||openingFile)return;if(workReview.pending||fileSync.blocked){toast('Finish reviewing the pending changes first');return;}showEditorDialog('template-dialog');}
function captureVisibleSource(tab){
  if(!tab||pendingSourceTab===tab||!editor.scrollDOM.clientHeight)return;
  tab.sourceViewport=captureSourceViewport(editor);
  tab.scroll=editor.scrollDOM.scrollTop;
}
function captureTab(){
  if(!activeTab)return;
  Object.assign(activeTab,{state:editor.state,assets:{...resources.assets},name:sourceName,dirty,sync:fileSync.capture()});
  captureVisibleSource(activeTab);
  // A pending render still shows the previous tab's viewport, not this tab's.
  captureVisibleInstant(activeTab);
}
function drawTabs(){
  $('workspace').inert=!activeTab;
  $('workspace').style.visibility=activeTab?'':'hidden';
  $('editor-position').hidden=!activeTab;
  documentTabs.render(tabs,activeTab);projectNavigator?.update();}
async function switchTab(tab,owner=null,focus='editor'){
  if(navLocked(owner)||switchingTab)return false;
  if(tab===activeTab){if(focus==='tab')documentTabs.setEntry(tab,{focus:true});return true;}
  if(workReview.pending||fileSync.blocked){toast('Finish reviewing the pending changes first');return false;}
  const from=activeTab;sourceCue?.clear();captureTab();switchingTab=true;
  try{
    await api?.switchFileTab(activeTab?.id,tab.id);
    activeTab=tab;queueMicrotask(()=>aiUI?.documentChanged());pendingInstantTab=tab;pendingSourceTab=tab;recentTabs=[tab.id,...recentTabs.filter(id=>id!==tab.id)];
    resources.load(tab.assets);renderer.invalidateAssets();renderer.previous=[];
    editor.setState(tab.state);syncEditorTheme();sourceName=tab.name;fileSync.restore(tab.sync);
    pendingTabInk=from&&!owner&&!restoringWorkspace&&focus!=='preserve'?tab:null;
    if(pendingTabInk)settleInk(editor.contentDOM);
    dirty=tab.dirty;restoreVisibleSource();setDirty(dirty);scheduleRender();updateCursor();drawTabs();
    // A keyboard activation must leave focus in the tablist; pointer and
    // Ctrl+Tab still return to the editing caret as they previously did.
    documentTabs.setEntry(tab,{focus:focus==='tab'});
    if(focus==='editor'){
      if($('workspace').classList.contains('preview-only'))compilePane.focusOutput();
      else editor.focus();
    }
    scheduleWorkspace();return true;
  }catch(e){toast(e.message);return false;}finally{switchingTab=false;}
}
async function addTab(text,name,anchor=0,focus='editor',pickedId=null,templateId=null){
  const owner=pickedId?filePickerOwner:null;
  if(navLocked(owner))return null;
  captureTab();
  const initial=EditorState.create({doc:text,selection:{anchor},extensions:editorExtensions});
  const state=pickedId?initial:foldFreshTeachingPreamble(initial,templateId);
  const tab={id:pickedId||crypto.randomUUID(),name,dirty:false,assets:{},state};
  // With a folded preamble the body already fits at the top; leave the
  // inline reveal button visible instead of aligning the caret over it.
  if(state===initial&&anchor>0&&!pickedId)tab.sourceViewport={anchor,inset:14};
  tabs.push(tab);
  if(!await switchTab(tab,owner,focus)){
    tabs.splice(tabs.indexOf(tab),1);drawTabs();return null;
  }
  drawTabs();scheduleWorkspace();return tab;
}
function emptyWorkspace(){
  activeTab=null;tabs.length=0;recentTabs=[];
  pendingSourceTab=pendingInstantTab=instantRenderedTab=null;
  sourceCue?.clear();fileSync.restore(null);resources.load({});
  renderer.invalidateAssets();renderer.previous=[];
  editor.setState(EditorState.create({doc:'',extensions:editorExtensions}));
  sourceName='';setDirty(false);document.title='Instant TeX';
  drawTabs();scheduleRender();aiUI?.documentChanged();
  $('tab-new').focus({preventScroll:true});
}
async function closeTab(tab,{keepActive=false}={}){
  if(navLocked(null)||openingFile||switchingTab)return;
  if(workReview.pending||fileSync.blocked){toast('Finish reviewing the pending changes first');return;}
  const index=tabs.indexOf(tab);if(index<0)return;
  if(tab.dirty){
    const decision=await askDecision({
      title:'Save changes to “'+tab.name+'”?',body:'Closing without saving will discard the changes in this tab.',
      discard:'Don’t save',save:api?'Save':null,
    });
    if(decision==='cancel'||navLocked(null)||switchingTab||fileSync.blocked||workReview.pending||tabs[index]!==tab)return;
    if(decision==='save'){
      const original=activeTab;
      if(!await switchTab(tab)||!await save()||tab.dirty)return;
      if(original!==tab&&!await switchTab(original))return;
    }
  }
  const next=tabs[index+1]||tabs[index-1];
  if(tab===activeTab){
    // Never remove an active tab if the host refused to switch.
    if(next){if(!await switchTab(next,null,'preserve'))return;}
    else {
      switchingTab=true;
      try{
        await api?.switchFileTab(null,null);
        emptyWorkspace();
      }catch(e){toast(e.message);return;}
      finally{switchingTab=false;}
      await persistWorkspace();
      return;
    }
  }
  tabs.splice(tabs.indexOf(tab),1);recentTabs=recentTabs.filter(id=>id!==tab.id);
  drawTabs();setDirty(dirty);documentTabs.setEntry(keepActive?activeTab:next||activeTab,{focus:true});
  scheduleWorkspace();
}
$('tab-new').onclick=newDraft;$('template-close').onclick=()=>$('template-dialog').close();
mountTemplates(document.querySelector('#template-dialog .template-list'),async t=>{
  $('template-dialog').close();
  const tab=await addTab(t.text,t.name||t.title,t.anchor,'editor',null,t.id);
  // A new editable draft should expose the source even if the last tab was
  // being read in preview-only. A recovered or externally opened file never
  // gets this extra repositioning.
  if(tab&&$('workspace').classList.contains('preview-only'))focusSource();
});
const modalOwnsKeys=e=>e.defaultPrevented||e.isComposing||!!document.querySelector('dialog[open]');
// CodeMirror resolves printable keys without Shift first. A lowercase S
// with Shift (e.g. Caps Lock) must still ask for a destination, never save
// over the current file. Own both save chords in this single capture handler.
document.addEventListener('keydown',e=>{
  if(!(e.ctrlKey||e.metaKey)||(e.code!=='KeyS'&&e.key.toLowerCase()!=='s'))return;
  if(e.altKey||e.getModifierState('AltGraph')||modalOwnsKeys(e)||e.keyCode===229||
     e.target?.closest?.('#ai-panel')||
     (e.target?.closest?.('.cm-editor')&&(editor.composing||editor.compositionStarted)))return;
  e.preventDefault();e.stopImmediatePropagation();
  if(!e.repeat)void save(e.shiftKey);
},true);
const overlayEscape=new WeakSet();
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&(!$('ai-panel').hidden||!$('selection-ai').hidden))overlayEscape.add(e);},true);
document.addEventListener('keydown',e=>{if(!modalOwnsKeys(e)&&!e.altKey&&!e.shiftKey&&(e.ctrlKey||e.metaKey)&&['n','t'].includes(e.key.toLowerCase())){e.preventDefault();newDraft();}},true);

async function open(target=null){
  const entry=typeof target?.id==='string' && typeof target?.path==='string'?target:null;
  if(navLocked(null)||openingFile||switchingTab)return;
  if(!api){toast('Use the desktop app to open files');return;}if(workReview.pending||fileSync.blocked){toast('Finish reviewing the pending changes first');return;}
  openingFile=true;
  try{
    if(entry){
      const known=await api.findProjectTab(entry);
      const tab=known?.active?activeTab:tabs.find(t=>t.id===known?.tab);
      if(tab){if(await switchTab(tab,filePickerOwner))return tab;return;}
    }
    // Save the visible workspace before the native picker temporarily owns the
    // file handle. Autosave and navigation must not bind that handle to the
    // document still on screen, even if the chooser fails or is cancelled.
    if(await persistWorkspace(filePickerOwner)===false)return;
    const prior=activeTab?.id??null,pickedId=crypto.randomUUID();
    await api.switchFileTab(prior,pickedId);
    let file;
    try{file=entry?await api.openProjectFile(entry):await api.openText();}
    finally{await api.switchFileTab(pickedId,prior);}
    if(!file)return;
    // The chosen document already lives in the native slot named pickedId.
    // Activate exactly that slot rather than inventing and swapping a third ID.
    const tab=await addTab(file.text,file.name,0,'editor',pickedId);if(!tab)return;
    replaceDoc(file.text,file.name,0,file.assets);
    fileSync.bind({text:file.text,assets:file.assets||{}},file.watch);
    return tab;
  }catch(e){toast('Could not open: '+e.message);}
  finally{openingFile=false;scheduleWorkspace();}
}
// Ask the packaged native implementation, not Chromium's reported OS. The
// compiled LaTeX PDF is a different capability and remains available on Linux.
let canExportPreview=false;
const instantExportButtons=['pdf','png','copy-image'].map($);
void (async()=>{
  if(!api?.exportCapabilities)return;
  try {
    const capabilities=await api.exportCapabilities();
    if(capabilities?.instantPreview!==true)return;
    canExportPreview=true;
    for(const button of instantExportButtons){button.disabled=false;button.hidden=false;}
    $('instant-export-platform').hidden=true;
    $('instant-export-heading').closest('[role=group]').setAttribute('aria-describedby','export-preview-description');
  } catch { /* Leave unavailable operations out of the menu. */ }
})();
async function exportDraft(format){
  if(!canExportPreview)return;
  if(workReview.pending){toast('Accept or reject the proposed edit first');return;}
  if(!api){toast('Use the desktop app to export');return;}if(exporting)return;
  if(frame){cancelAnimationFrame(frame);frame=0;}render();
  if(result.issues.length){toast('Resolve the Instant preview problems or use Compile PDF to export the full LaTeX output.');return;}
  if(!result.blocks.length){toast('Add some content before exporting');return;}
  const exportToggle=$('it-file-toggle')||$('export-toggle'),returnFocus=document.activeElement===exportToggle;
  let focusMoved=false;
  const observeFocus=event=>{if(event.target!==document.body&&event.target!==exportToggle) focusMoved=true;};
  if(returnFocus) document.addEventListener('focusin',observeFocus);
  exporting=true;for(const button of instantExportButtons)button.disabled=true;
  try{const output=format==='pdf'?renderer.renderForPrint(editor.state.doc.toString()):result;
    if(output.issues.length){toast('Could not prepare the preview PDF');return;}
    const response=await api.exportDraft({format,html:resources.exportHTML(output.blocks.map(b=>`<div class="render-block">${b.html}</div>`).join(''))});if(response)toast(format==='clipboard'?'Image copied':`Saved: ${response}`);}
  catch(e){toast('Could not export: '+e.message);}finally{
    exporting=false;for(const button of instantExportButtons)button.disabled=false;
    if(returnFocus){
      document.removeEventListener('focusin',observeFocus);
      if(!focusMoved&&document.activeElement===document.body&&!document.querySelector('dialog[open]'))
        exportToggle.focus({preventScroll:true});
    }
  }
}
const savedLayout=readLayoutPreference();
let layoutMode='split', writingLayout=savedLayout?.writing||'split', previewReturn=null;
const layoutPicker=mountLayoutPicker({
  onChange:mode=>setWorkspaceLayout(mode,{choice:true}),
});
function setWorkspaceLayout(mode,{choice=false}={}) {
  if(mode===layoutMode){
    // Choosing an already displayed temporary split/output makes it durable.
    if(choice)rememberLayout(mode,writingLayout);
    return;
  }
  sourceCue?.clear();
  const prior=layoutMode, active=document.activeElement, panel=$('workspace'), button=$('focus');
  const reading=mode==='read', returnTo=previewReturn;
  const focusedProblem=active?.closest('#problems-panel')?active:null;
  // Capture both semantic anchors before either pane changes width or disappears.
  captureVisibleSource(activeTab);captureVisibleInstant(activeTab);
  previewReturn=reading&&!focusedProblem&&active?.closest('.source-panel')?active:null;
  layoutMode=mode;
  if(!reading)writingLayout=mode;
  panel.classList.toggle('preview-only',reading);
  panel.classList.toggle('writing-only',mode==='write');
  problems.dock(reading,focusedProblem);
  layoutPicker.show(mode);
  if(activeTab){
    pendingSourceTab=pendingInstantTab=activeTab;
    requestAnimationFrame(()=>{restoreVisibleSource();restoreVisibleInstant();});
  }
  button.setAttribute('aria-pressed',String(reading));
  button.title=reading?'Return to editor (Esc / Ctrl+Shift+F)':'Output only (Ctrl+Shift+F)';
  if(choice){
    rememberLayout(mode,writingLayout);
    // If the menu was opened from within a pane it is about to hide, the
    // formerly focused editor/PDF field cannot receive focus restoration.
    if((reading&&active?.closest('.source-panel'))||(mode==='write'&&active?.closest('.preview-panel')))
      $('it-view-toggle')?.focus({preventScroll:true});
    return;
  }
  if(reading&&previewReturn)compilePane.focusOutput();
  else if(prior==='read'&&!reading&&returnTo?.isConnected)returnTo.focus({preventScroll:true});
  else if(mode==='write'&&active?.closest('.preview-panel'))editor.focus();
}
function toggleFocus() {
  setWorkspaceLayout(layoutMode==='read'?writingLayout:'read');
}
let lastGuideMode=appearance.instantMeasure;
const {setZoom}=mountAppearance({settings:appearance,api,toast,preferences,typographySource:()=>{
  const {doc,selection}=editor.state;
  return instantRenderedDoc===doc&&instantRenderedTab===activeTab?
    {doc,position:selection.main.head,blocks:result.blocks}:null;
},onChange:palette=>{
  syncEditorTheme(palette.dark);updateInstantMeasure(editor.state.doc);scheduleMathFocus();
  if(lastGuideMode!==appearance.instantMeasure){lastGuideMode=appearance.instantMeasure;scheduleRender();}
}});
document.fonts.ready.then(()=>{editor.requestMeasure();scheduleMathFocus();});

// A native <dialog> restores focus to the element active when showModal() was
// called. A field in a portaled popover will be hidden by the ensuing focusin:
// give the dialog a visible return target before it records that element.
function showEditorDialog(id) {
  const dialog=$(id);
  if(dialog.open)return;
  dialog.showModal();
  const content=dialog.querySelector('.reference-dialog-content');
  if(content)content.scrollTop=0;
  const first=id==='template-dialog'?dialog.querySelector('[data-template="empty"]'):id==='help-dialog'?$('help-heading'):null;
  first?.focus({preventScroll:true});
}

const getAICurrent=()=>activeTab?{tabId:activeTab.id,name:activeTab.name,doc:editor.state.doc}:null;
const workReview=initWorkReview({editor,$,toast,getCurrent:getAICurrent,canApply:()=>!navLocked(null)&&!switchingTab&&!fileSync?.blocked});
autocomplete.mount(editor,{preferences,locked:()=>!!workReview.pending||!!fileSync?.blocked});
fileSync=initFileSync({api,$,editor,resources,renderer,scheduleRender,setDirty,toast,locked:()=>!!workReview.pending,
  restoreReviewFocus:()=>{if($('workspace').classList.contains('preview-only'))compilePane.focusOutput();else editor.focus();}
});
// A watched revision deferred by Work may be ready without another editor edit.
$('work-review').addEventListener('close',()=>fileSync.changed());
initResources({editor,store:resources,$,api,toast,changed:()=>{renderer.invalidateAssets();scheduleRender();},locked:()=>!!workReview.pending});
aiUI=initAI({api,$,getCurrent:getAICurrent,toast,workReview,preferences});
function selectionTooltip(selection,rect){
  selected={...selection,rect:{left:rect.left,right:rect.right??rect.left,top:rect.top,bottom:rect.bottom??rect.top}};
  $('selection-ai').hidden=false;$('selection-ai').style.left=Math.max(5,Math.min(innerWidth-$('selection-ai').offsetWidth-5,rect.left))+'px';
  $('selection-ai').style.top=Math.max(38,Math.min(innerHeight-36,rect.top-36))+'px';
}
function editorSelection(){
  const r=editor.state.selection.main;
  if(!r.empty){const rect=editor.coordsAtPos(r.from)||editor.coordsAtPos(r.head);if(rect&&activeTab){const current=getAICurrent(),text=current.doc.sliceString(r.from,r.to);selectionTooltip({type:'code',text,source:{tabId:current.tabId,doc:current.doc,from:r.from,to:r.to,text}},rect);}}
  else if(document.activeElement?.closest('.cm-editor'))$('selection-ai').hidden=true;
}
document.addEventListener('pointerup',()=>{
  const selection=window.getSelection();if(selection?.rangeCount&&!selection.isCollapsed){const range=selection.getRangeAt(0);
    if(rendered.contains(range.commonAncestorContainer)&&selection.toString().trim())selectionTooltip(previewSelection(range),range.getBoundingClientRect());
  }
});
$('selection-ai').onpointerdown=e=>e.preventDefault();
document.addEventListener('pointerdown',e=>{if(!e.target.closest('#selection-ai'))$('selection-ai').hidden=true;});
$('selection-ai').onclick=()=>{if(selected)aiUI.open({...selected});$('selection-ai').hidden=true;};
$('save').onclick=()=>save();$('save-as').onclick=()=>save(true);$('open').onclick=open;$('new').onclick=newDraft;
$('example').onclick=()=>{
  if(navLocked(null)||switchingTab)return;
  if(workReview.pending||fileSync.blocked){toast('Finish reviewing the pending changes first');return;}
  // Opening the bundled example is navigation, not a replacement of the
  // current document. The normal tab switch keeps that file and its watcher.
  const article=completeArticle(example);
  void addTab(article.text,'Example',article.anchor);
};
$('help').onclick=()=>showEditorDialog('help-dialog');$('close-help').onclick=()=>$('help-dialog').close();
$('help-dialog').addEventListener('click',event=>{
  const jump=event.target.closest('.editor-guide-contents a');
  if(jump){
    const heading=$(jump.hash.slice(1));if(!heading)return;
    event.preventDefault();heading.focus({preventScroll:true});heading.scrollIntoView({block:'start'});return;
  }
  const action=event.target.closest('[data-guide-action]')?.dataset.guideAction;
  if(action==='pdf'||action==='chat'){
    $('help-dialog').close();
    if(action==='pdf')$('compile-open').click();else void aiUI.open();
  }
});
$('pdf').onclick=()=>exportDraft('pdf');$('png').onclick=()=>exportDraft('png');$('copy-image').onclick=()=>exportDraft('clipboard');
$('focus').onclick=toggleFocus;
function focusSource(position,top=false,formula=null){
  if($('workspace').classList.contains('preview-only'))toggleFocus();
  if(Number.isInteger(position)){
    // An explicit jump from preview takes precedence over a prior viewport.
    pendingSourceTab=null;pendingFollow=null;
    const anchor=Math.max(0,Math.min(position,editor.state.doc.length));
    editor.dispatch({selection:{anchor},scrollIntoView:!top,
      effects:top?EditorView.scrollIntoView(anchor,{y:'start',yMargin:14}):[]});
  }else restoreVisibleSource();
  editor.focus();
  if(Number.isInteger(position))sourceCue?.point({explicit:true,formula});
}
function revealHeading(position){
  const doc=editor.state.doc,tab=activeTab;
  if(!Number.isInteger(position)||position<0||position>doc.length)return;
  if($('workspace').classList.contains('preview-only')){
    // Keep an explicitly selected layout; remember the caret without exposing a pane.
    pendingSourceTab=null;
    editor.dispatch({selection:{anchor:position}});
    compilePane.focusOutput();
  }else focusSource(position,true);
  const line=doc.lineAt(position);
  requestAnimationFrame(()=>{
    if(activeTab!==tab||editor.state.doc!==doc||editor.state.selection.main.head!==position||
        !previewScroll.clientHeight||!previewScroll.clientWidth||previewScroll.hidden)return;
    if(instantRenderedDoc!==doc&&frame){cancelAnimationFrame(frame);frame=0;render();}
    if(instantRenderedDoc!==doc||instantRenderedTab!==tab)return;
    if(revealInstantHeading(previewScroll,rendered,line.from,line.to)){
      pendingInstantTab=null;
      captureVisibleInstant(tab);
      scheduleWorkspace();
      sourceCue?.point({explicit:true});
    }
  });
}
$('preview-edit').onclick=()=>focusSource();
function jumpToBody(){
  const start=bodyStart(editor.state.doc.toString());
  if(start!==null)focusSource(start,true);
}
for(const jump of sourceContentJumps)jump.onclick=jumpToBody;
function revealInstantClick(position,formula=null){
  pendingFollow=null;
  if($('workspace').classList.contains('preview-only')){
    pendingSourceTab=null;
    editor.dispatch({selection:{anchor:position}});
    return;
  }
  focusSource(position,false,formula);
}
rendered.addEventListener('click',e=>{
  if(e.detail!==1||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||
      e.target.closest('a,button')||!window.getSelection()?.isCollapsed)return;
  const math=e.target.closest('.katex'),b=math?.closest('.render-block[data-from]:not(.stale)');
  if(!b||instantRenderedDoc!==editor.state.doc||instantRenderedTab!==activeTab)return;
  const from=Number(b.dataset.from);
  if(!Number.isSafeInteger(from)||from<0||from>editor.state.doc.length)return;
  const block=result.blocks[sourceCueBlockIndex(result.blocks,from,from)];
  const tex=math.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
  let exact=null;
  // Only ordered, currently rendered inline text supplies a direct witness.
  // A local macro could expand to a different source occurrence with the same
  // visible formula. A declaration outside this block cannot cause that.
  if(hasExactInlineFormulaWitness(block)&&isOutsideInlineFallback(math)){
    const source=editor.state.doc.toString();
    if(renderer.instantMacros?.pattern?.test(source.slice(from,block.to))){revealInstantClick(from,math);return;}
    const matching=[...b.querySelectorAll('.katex')].filter(k=>k.querySelector('annotation[encoding="application/x-tex"]')?.textContent===tex);
    exact=findInstantMathAnchor(source,from,block.to,tex,{index:matching.indexOf(math),count:matching.length});
  }
  revealInstantClick(exact??from,math);
});
rendered.ondblclick=e=>{
  if(e.target.closest('a,button,.katex'))return; // preserve the exact single-click formula anchor
  const b=e.target.closest('.render-block[data-from]:not(.stale)');
  if(b&&instantRenderedDoc===editor.state.doc&&instantRenderedTab===activeTab)revealInstantClick(Number(b.dataset.from));
};
// CodeMirror handles its own layout-aware keymap. Outside it, allow only
// these physical shortcuts with their matching Russian key values.
const globalRussianKeys={KeyO:['щ','o'],KeyN:['т','n'],KeyF:['а','f']};
document.addEventListener('keydown',e=>{
  if(modalOwnsKeys(e))return;
  if(e.key==='F1'&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey){e.preventDefault();showEditorDialog('help-dialog');return;}
  if(e.key==='Escape'){
    // Native select popups own Escape; dismissing one is not a view change.
    if(e.target?.id==='it-preview-zoom')return;
    const selectionOpen=!$('selection-ai').hidden;$('selection-ai').hidden=true;
    if(selectionOpen||overlayEscape.has(e))return;
    if(dismissInstantHints(rendered)){e.preventDefault();return;}
    // A visible overlay consumes its own first Escape. Don't leave preview
    // mode as a side effect of dismissing a hint, menu, chat or dialog.
    if(!e.repeat && $('workspace').classList.contains('preview-only') && $('ai-panel').hidden &&
       !document.querySelector('.it-shell-menu:not([hidden]),.cm-tooltip-autocomplete')) {
      e.preventDefault();toggleFocus();return;
    }
  }
  if(!(e.ctrlKey||e.metaKey)||e.altKey||e.getModifierState('AltGraph')||e.isComposing||e.keyCode===229||
      e.target.closest('.cm-content')||e.target.closest('#ai-panel'))return;
  const logical=e.key.toLowerCase(),russian=globalRussianKeys[e.code];
  const key=russian?.[0]===logical?russian[1]:logical;
  if(key==='o'){e.preventDefault();open();}
  if(key==='n'){e.preventDefault();newDraft();}
  if(key==='f'&&e.shiftKey){e.preventDefault();toggleFocus();}
});
const divider=$('divider'), splitWorkspace=$('workspace'), minWidth=25, maxWidth=75;
const splitWidthKey='instant-tex:split-width:v1';
function readSplitWidth(){
  try{
    const value=localStorage.getItem(splitWidthKey);
    if(/^\d{2}$/.test(value??'')&&+value>=minWidth&&+value<=maxWidth)return +value;
  }catch{/* the default is usable even when storage is unavailable */}
  return null;
}
let manualSplit=readSplitWidth(),splitWidth=manualSplit??adaptiveSourceShare(splitWorkspace.clientWidth),splitDrag=null;
function reflectSplitWidth(){
  splitWorkspace.style.setProperty('--source-width',splitWidth+'%');
  divider.setAttribute('aria-valuenow',String(splitWidth));
  divider.setAttribute('aria-valuetext',Math.round(splitWidth)+'%');
}
function rememberSplitWidth(){
  manualSplit=splitWidth;
  try{localStorage.setItem(splitWidthKey,String(splitWidth));}catch{/* the current split still works */}
  // Persist the resulting reading positions after the relayout settles.
  // The split ratio itself is never part of an imported workspace document.
  scheduleWorkspace();
}
const canResizeSplit=()=>layoutMode==='split'&&divider.getClientRects().length>0;
function resizeSource(value,{automatic=false}={}){
  if(!Number.isFinite(value))return false;
  const bounded=Math.max(minWidth,Math.min(maxWidth,value));
  // Only an automatic fit uses sub-percent geometry. Explicit choices
  // retain the same whole-percent values and on-disk preference format.
  const next=automatic?bounded:Math.round(bounded);
  if(next===splitWidth)return false;
  const tab=canResizeSplit()?activeTab:null;
  // Resizing rewraps both panes, like a layout switch. Keep the visible
  // document positions rather than preserving the old scrollbar pixels.
  captureVisibleSource(tab);captureVisibleInstant(tab);
  splitWidth=next;reflectSplitWidth();
  if(tab){
    pendingSourceTab=pendingInstantTab=tab;
    requestAnimationFrame(()=>{restoreVisibleSource();restoreVisibleInstant();});
  }
  return true;
}
reflectSplitWidth(); // applying a preference is not a new preference write
const fitSplit=()=>{if(manualSplit===null&&!splitDrag)resizeSource(adaptiveSourceShare(splitWorkspace.clientWidth),{automatic:true});};
const fitObserver=new ResizeObserver(fitSplit);fitObserver.observe(splitWorkspace);
function resetSplit(){manualSplit=null;try{localStorage.removeItem(splitWidthKey);}catch{}fitSplit();}
divider.title='Resize panes. Double-click or press Enter for automatic width.';
divider.setAttribute('aria-keyshortcuts','ArrowLeft ArrowRight Home End Enter');
divider.addEventListener('dblclick',e=>{if(e.button===0&&canResizeSplit()){e.preventDefault();resetSplit();}});
// Reveal the grip before the cursor reaches the hit lane. Keep the edges
// of both panes usable for selecting text and dragging a scrollbar.
let seamFrame=0;
function hideGrip(){
  cancelAnimationFrame(seamFrame);seamFrame=0;divider.removeAttribute('data-near');
}
splitWorkspace.addEventListener('pointermove',event=>{
  if(event.pointerType==='touch'||event.buttons||layoutMode!=='split')return;
  cancelAnimationFrame(seamFrame);
  seamFrame=requestAnimationFrame(()=>{
    seamFrame=0;
    const rect=divider.getBoundingClientRect();
    divider.toggleAttribute('data-near',rect.width>0&&Math.abs(event.clientX-rect.x-rect.width/2)<34);
  });
},{passive:true});
splitWorkspace.addEventListener('pointerleave',hideGrip);
window.addEventListener('blur',hideGrip);
for(const scroller of [editor.scrollDOM,previewScroll]){
  let idle;
  scroller.addEventListener('scroll',()=>{scroller.classList.add('it-scrolling');clearTimeout(idle);idle=setTimeout(()=>scroller.classList.remove('it-scrolling'),600);},{passive:true});
}
divider.onpointerdown=e=>{
  if(e.button!==0||!e.isPrimary||!canResizeSplit()||splitDrag)return;
  hideGrip();divider.focus({preventScroll:true});
  try{divider.setPointerCapture(e.pointerId);splitDrag={id:e.pointerId,start:splitWidth};divider.setAttribute('data-resizing','');}catch{/* no captured drag */}
};
divider.onpointermove=e=>{
  if(splitDrag?.id!==e.pointerId||!divider.hasPointerCapture(e.pointerId)||!canResizeSplit())return;
  const box=splitWorkspace.getBoundingClientRect();
  if(box.width)resizeSource((e.clientX-box.left)/box.width*100);
};
function endSplitDrag(e,commit){
  if(splitDrag?.id!==e.pointerId)return;
  const start=splitDrag.start;splitDrag=null;divider.removeAttribute('data-resizing');
  if(commit&&canResizeSplit()&&divider.hasPointerCapture(e.pointerId)){
    if(start!==splitWidth)rememberSplitWidth();
  }else resizeSource(start,{automatic:manualSplit===null});
  if(divider.hasPointerCapture(e.pointerId))divider.releasePointerCapture(e.pointerId);
}
divider.onpointerup=e=>endSplitDrag(e,true);
divider.onpointercancel=divider.onlostpointercapture=e=>endSplitDrag(e,false);
divider.onkeydown=e=>{
  if(e.defaultPrevented||e.ctrlKey||e.altKey||e.metaKey||e.shiftKey||e.isComposing||splitDrag||!canResizeSplit())return;
  if(e.key==='Enter'){e.preventDefault();resetSplit();return;}
  const target={ArrowLeft:splitWidth-2,ArrowRight:splitWidth+2,Home:minWidth,End:maxWidth}[e.key];
  if(target===undefined)return;
  e.preventDefault();if(resizeSource(target))rememberSplitWidth();
};
api?.onSaveRequest(saveAllForClose);render();setDirty(devDraft?.dirty??false);updateCursor();editor.focus();
if(import.meta.hot){
  const keepDevDraft=()=>{try{sessionStorage.setItem('instant-dev-draft',JSON.stringify({text:editor.state.doc.toString(),head:editor.state.selection.main.head,name:sourceName,dirty,assets:resources.assets}));}catch{}};
  import.meta.hot.on('vite:beforeFullReload',keepDevDraft);
  window.addEventListener('beforeunload',keepDevDraft);
}

activeTab={id:crypto.randomUUID(),name:sourceName,dirty,state:editor.state,assets:{...resources.assets},sync:fileSync.capture()};tabs.push(activeTab);recentTabs=[activeTab.id];drawTabs();
instantRenderedTab=activeTab;
if(startupEditorState===initialEditorState&&!devDraft&&!workspace?.tabs?.length)
  restoreSourceViewport(editor,{anchor:startPosition,inset:14});

if(workspace?.version===1&&workspace.tabs?.length){
 tabs.length=0;
 for(const t of workspace.tabs){if(typeof t.text!=='string'||typeof t.id!=='string')continue;const selection=t.selection;tabs.push({...t,assets:t.assets||{},state:EditorState.create({doc:t.text,selection:selection?EditorSelection.fromJSON(selection):undefined,extensions:editorExtensions})});}
 if(tabs.length){recentTabs=workspace.recent||tabs.map(t=>t.id);activeTab=null;await switchTab(tabs.find(t=>t.id===workspace.active)||tabs[0]);}
}
if(workspace?.version===1&&Array.isArray(workspace.tabs)&&!workspace.tabs.length&&!devDraft)emptyWorkspace();
restoringWorkspace=false;
projectNavigator=mountProjectNavigator({
  workspace:$('workspace'),api,notify:toast,openFile:open,focusSource,revealHeading,
  getHeadingNumber:position=>{
    const doc=editor.state.doc;
    if(instantRenderedDoc!==doc||instantRenderedTab!==activeTab)return null;
    return instantHeadingNumbers.get(doc.lineAt(position).from)||null;
  },
  getDocument:()=>({id:activeTab?.id,doc:editor.state.doc,cursor:editor.state.selection.main.head,index:()=>dictionary.index(editor.state.doc.toString())}),
  getTabs:()=>tabs.map(t=>({id:t.id,name:t.name,active:t===activeTab})),
  activateTab:id=>{const t=tabs.find(t=>t.id===id);if(t)return switchTab(t);}
});
installWindowChrome({toast,setZoom,preferences,workspaceLayout:layoutPicker.element,buildLocal:()=>compilePane.buildLocal(),beforeClose:()=>api?.setDirty(dirty||tabs.some(t=>t!==activeTab&&t.dirty))});
compilePane.mountChrome($('it-output-slot'),$('it-preview-zoom'),$('it-build-feedback-slot'));
projectNavigator.place();
problems.place();
$('preview-templates').onclick=newDraft;
mountCommands({
  find:replace=>{focusSource();startFind(editor,replace);},
  goToLine:n=>focusSource(editor.state.doc.line(Math.min(editor.state.doc.lines,Math.max(1,n))).from,true),
  closeTab:()=>closeTab(activeTab),
  getFiles:()=>tabs.map(t=>({name:t.name,activate:()=>switchTab(t)})),
  showTool:tool=>projectNavigator.show(tool,{fromKey:true}),
});
const followToggle=document.createElement('button');
followToggle.id='it-follow-editor';followToggle.type='button';followToggle.tabIndex=-1;
followToggle.setAttribute('role','menuitemcheckbox');
followToggle.setAttribute('aria-checked',String(followEditor));
const followRow=fillShellMenuRow(followToggle,{label:'Follow editor in Instant'});
followRow.leading.append(followRow.state);
followToggle.title='Keep the written part of the document in view';
followToggle.onclick=()=>{
  followEditor=!followEditor;pendingFollow=null;
  followToggle.setAttribute('aria-checked',String(followEditor));
  try{localStorage.setItem(followPreference,followEditor?'on':'off');}catch{}
};
$('it-navigation-slot')?.append(followToggle);
const followField=$('settings-follow');
followField.onchange=preferences.refresh;
preferences.register({
  pages:['instant'],
  begin(){followField.checked=followEditor;},
  dirty:()=>followField.checked!==followEditor,
  apply(){if(followField.checked!==followEditor)followToggle.click();},
  reset(){followField.checked=true;},
});
// No resize or inferred preference: restored and first-run workspaces remain
// side by side unless the user explicitly picked another layout.
if(savedLayout)setWorkspaceLayout(savedLayout.mode);
persistWorkspace();
window.addEventListener('beforeunload',persistWorkspace);

if(import.meta.env.DEV){
 (async()=>{const report={};try{await api.loadAppearance();report.native=true;if(activeTab)await api.switchFileTab(activeTab.id,activeTab.id);persistWorkspace();await new Promise(r=>setTimeout(r,400));report.workspace=!!(await api.loadWorkspace())?.tabs?.length;}catch(e){report.native=false;report.error=e.message;}await document.fonts.ready;report.fonts={jetbrains:document.fonts.check('14px "JetBrains Mono Variable"'),cmu:document.fonts.check('19px "CMU Serif"')};fetch('/__dev-report',{method:'POST',body:JSON.stringify(report)}).catch(()=>{});})();
}

document.addEventListener('keydown',e=>{if(!modalOwnsKeys(e)&&e.ctrlKey&&e.key==='Tab'){e.preventDefault();e.stopImmediatePropagation();const previous=recentTabs.map(id=>tabs.find(t=>t.id===id)).find(t=>t&&t!==activeTab);if(previous)switchTab(previous);}},true);
