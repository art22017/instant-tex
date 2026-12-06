import './bridge.js';
import './style.css';
import './document.css';
import {ResourceStore,initResources} from './resources.js';
import '@fontsource-variable/jetbrains-mono';
import './interface.css';
import {EditorState,EditorSelection,Compartment} from '@codemirror/state';
import {EditorView,keymap,lineNumbers,highlightActiveLine,highlightActiveLineGutter,drawSelection} from '@codemirror/view';
import {defaultKeymap,history,historyKeymap,indentWithTab} from '@codemirror/commands';
import {StreamLanguage,syntaxHighlighting,HighlightStyle} from '@codemirror/language';
import {tags} from '@lezer/highlight';
import {autocompletion} from '@codemirror/autocomplete';
import {DraftRenderer,example} from './render.js';
import {documentTemplate,startPosition} from './template.js';
import {CommandDictionary,completionSource,completionKeys} from './completion.js';
import {mountIcons,icon} from './icons.js';
import {initAI,previewSelection} from './ai-ui.js';
import {initWorkReview} from './work-review.js';
import {initFileSync} from './file-sync.js';
import {localAutocomplete} from './local-autocomplete.js';
import {bracketCompletion} from './brackets.js';

const $=id=>document.getElementById(id),api=window.instant,resources=new ResourceStore(),renderer=new DraftRenderer({resolveImage:name=>resources.image(name),getBibliography:name=>resources.bibliography(name)});
mountIcons();
let workspace=null;try{workspace=await api?.loadWorkspace();}catch{}
let persistTimer=0,restoringWorkspace=true;
function persistWorkspace(){clearTimeout(persistTimer);if(restoringWorkspace||!activeTab)return;captureTab();const snapshot={version:1,active:activeTab.id,recent:recentTabs,tabs:tabs.map(t=>({id:t.id,name:t.name,dirty:t.dirty,assets:t.assets,text:t.state.doc.toString(),selection:t.state.selection.toJSON(),scroll:t.scroll,sync:t.sync}))};api?.saveWorkspace(snapshot).catch(()=>toast('?? ??????? ????????? ??????? ??? ??????????????'));}
function scheduleWorkspace(){if(!restoringWorkspace){clearTimeout(persistTimer);persistTimer=setTimeout(persistWorkspace,250);}}
let devDraft=null;
if(!workspace?.tabs?.length&&import.meta.hot)try{devDraft=JSON.parse(sessionStorage.getItem('instant-dev-draft'));if(devDraft?.assets)resources.load(devDraft.assets);}catch{}
let saved=[];try{saved=await api?.loadDictionary()||[];}catch{}
const palettes={
  light:{surface:'#f8faf7',page:'#ffffff',ink:'#293b31',muted:'#6e8475',border:'#d5dfd5',hover:'#e7eee5',code:'#f4f7f2',selected:'#cbe1cf',chat:'#dfedd8',chatInput:'#f6faf3',chatBorder:'#a5c49a',accent:'#54866b',dark:false},
  dark:{surface:'#242e28',page:'#1e2722',ink:'#e0e9df',muted:'#a1b4a3',border:'#3f5144',hover:'#37483a',code:'#202725',selected:'#46674f',chat:'#2d4634',chatInput:'#24382c',chatBorder:'#577b60',accent:'#73b88a',dark:true},
  ocean:{surface:'#e2eff1',page:'#f4fbfc',ink:'#243a40',muted:'#64838b',border:'#c0d8dc',hover:'#d5e8eb',code:'#e8f2f4',selected:'#b8dce2',chat:'#d7ebed',chatInput:'#eef8f9',chatBorder:'#91bbc2',accent:'#3c8794',dark:false},
  lavender:{surface:'#eee9f5',page:'#fbf9fd',ink:'#393148',muted:'#796d8c',border:'#d9cfe5',hover:'#e5dced',code:'#f1edf6',selected:'#d2c1e1',chat:'#e9e0f0',chatInput:'#f8f3fa',chatBorder:'#b8a5cc',accent:'#8265a3',dark:false},
  amber:{surface:'#f5eddf',page:'#fffbf3',ink:'#443629',muted:'#88745d',border:'#e4d5bb',hover:'#efe3cf',code:'#f7f0e5',selected:'#ead2a8',chat:'#f3e5c9',chatInput:'#fff8eb',chatBorder:'#cbb085',accent:'#a87536',dark:false}
};
let appearance={editorSize:14,editorWeight:670,previewSize:19,previewZoom:100,theme:'light',customPalette:{...palettes.light}};
try{const loaded=await api?.loadAppearance();if(loaded)appearance={...appearance,...loaded,customPalette:{...palettes.light,...loaded.customPalette}};}catch{}
let appliedWindowTheme='';
const dictionary=new CommandDictionary(saved,entries=>api?.saveDictionary(entries).catch(()=>toast('Не удалось сохранить словарь')));
const autocomplete=localAutocomplete({api,toast});
let frame=0,result,zoom=appearance.previewZoom,dirty=false,sourceName=devDraft?.name||'Мой черновик',exporting=false;
let selected=null,fileSync=null;
const tabs=[];let recentTabs=[];let activeTab=null,switchingTab=false;

const editorTheme=new Compartment();
function themeExtension(){
  const p=appearance.theme==='custom'?appearance.customPalette:(palettes[appearance.theme]||palettes.light),dark=!!p.dark;
  return[EditorView.theme({'&':{backgroundColor:p.code,color:p.ink},'.cm-content':{caretColor:p.accent}},{dark}),syntaxHighlighting(HighlightStyle.define([{tag:tags.keyword,color:p.accent},{tag:tags.bracket,color:p.muted},{tag:tags.number,color:p.accent},{tag:tags.comment,color:p.muted,fontStyle:'italic'}]))];
}
const tex=StreamLanguage.define({token(stream){
  if(stream.match(/^%.*$/))return 'comment';if(stream.match(/^\\(?:[a-zA-Z]+\*?|.)/))return 'keyword';
  if(stream.match(/^[{}\[\]$&^_]/))return 'bracket';if(stream.match(/^\d+(?:\.\d+)?/))return 'number';stream.next();return null;
}});
const editorExtensions=[
  lineNumbers(),highlightActiveLine(),highlightActiveLineGutter(),drawSelection(),history(),EditorView.lineWrapping,tex,
  autocomplete.extension,
  bracketCompletion,
  autocompletion({override:[completionSource(dictionary)],activateOnTyping:true,maxRenderedOptions:100,interactionDelay:0,icons:false}),completionKeys,
  keymap.of([{key:'Mod-Shift-s',run:()=>{save(true);return true;}},{key:'Mod-s',run:()=>{save();return true;}},{key:'Mod-o',run:()=>{open();return true;}},{key:'Mod-n',run:()=>{newDraft();return true;}},{key:'Mod-t',run:()=>{newDraft();return true;}},{key:'Mod-Shift-f',run:()=>{toggleFocus();return true;}},...defaultKeymap,...historyKeymap,indentWithTab]),
  editorTheme.of(themeExtension()),
  EditorView.updateListener.of(update=>{
    if(update.docChanged){setDirty(true);scheduleWorkspace();scheduleRender();fileSync?.changed();}
    if(update.selectionSet||update.docChanged){updateCursor();queueMicrotask(editorSelection);}
  })
];
const editor=new EditorView({state:EditorState.create({doc:devDraft?.text??documentTemplate,selection:{anchor:devDraft?.head??startPosition},extensions:editorExtensions}),parent:$('editor')});
function updateCursor(){const p=editor.state.selection.main.head,l=editor.state.doc.lineAt(p);$('cursor').textContent=`${l.number}:${p-l.from+1}`;}
function setDirty(value){dirty=value;api?.setDirty(value||tabs.some(t=>t!==activeTab&&t.dirty));if(activeTab&&!switchingTab){activeTab.dirty=value;activeTab.name=sourceName;drawTabs();scheduleWorkspace();}document.title=`${dirty?'• ':''}Instant TeX — ${sourceName}`;}
function scheduleRender(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;render();});}
function render(){
  const start=performance.now();result=renderer.render(editor.state.doc.toString());const parent=$('rendered');
  result.blocks.forEach((b,i)=>{
    let el=parent.children[i];if(!el){el=document.createElement('div');parent.append(el);}
    el.className='render-block'+(b.stale?' stale':'');el.dataset.from=b.from;
    if(el.renderHTML!==b.html){el.innerHTML=b.html;el.renderHTML=b.html;}
    el.title=b.stale?'Незаконченный блок; показан последний успешный вид':'';
  });
  while(parent.children.length>result.blocks.length)parent.lastChild.remove();
  if(!result.blocks.length)parent.innerHTML='<div style="color:#a0a9a0">Начни писать…</div>';
  const ms=performance.now()-start;$('render-status').textContent=ms.toFixed(1)+' мс';
  $('issues-toggle').hidden=!result.issues.length;$('issues-toggle').textContent=`${result.issues.length} замечаний`;
  $('issues').replaceChildren(...result.issues.map(issue=>{
    const b=document.createElement('button');b.textContent=`Строка ${editor.state.doc.lineAt(issue.from).number}: ${issue.message}`;
    b.onclick=()=>{editor.dispatch({selection:{anchor:issue.from},scrollIntoView:true});editor.focus();};return b;
  }));
  if(!result.issues.length)$('issues').hidden=true;
  dictionary.observe(editor.state.doc.toString(),!result.issues.length);
  window.instantDebug={editor,renderer,dictionary,get result(){return result;},lastRenderMs:ms};
}
setInterval(()=>dictionary.observe(editor.state.doc.toString(),!result?.issues.length),1000);
function toast(message){$('toast').textContent=message;$('toast').hidden=false;clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('toast').hidden=true,5000);}
async function save(saveAs=false){
  if(fileSync.blocked){toast('Сначала сравни внешние изменения');return;}
  if(workReview.pending){toast('Прими или отклони правку');return;}
  if(!api){toast('Сохранение доступно в десктоп-приложении');return;}
  const snapshot={text:editor.state.doc.toString(),assets:{...resources.assets}};
  try{const response=await api.saveText({...snapshot,fileRevision:fileSync.revision,saveAs});if(response){sourceName=typeof response==='string'?response:response.name;fileSync.bind(snapshot,response.watch);setDirty(editor.state.doc.toString()!==snapshot.text);toast('Текст сохранён');}}catch(e){toast('Не удалось сохранить: '+e.message);}
}
async function canReplace(){if(workReview.pending){toast('Прими или отклони правку');return false;}return !dirty||(api?api.confirmReplace():confirm('Заменить несохранённый текст?'));}
function replaceDoc(text,name,anchor=0,assets={}){resources.load(assets);renderer.invalidateAssets();
  renderer.previous=[];editor.dispatch({changes:{from:0,to:editor.state.doc.length,insert:text},selection:{anchor},scrollIntoView:true});sourceName=name;setDirty(false);editor.focus();$('selection-ai').hidden=true;
}
function newDraft(){if(workReview.pending||fileSync.blocked){toast('Сначала заверши проверку правок');return;}if(!$('template-dialog').open)$('template-dialog').showModal();}
function captureTab(){if(!activeTab)return;Object.assign(activeTab,{state:editor.state,assets:{...resources.assets},name:sourceName,dirty,sync:fileSync.capture(),scroll:editor.scrollDOM.scrollTop});}
function drawTabs(){const bar=$('document-tabs');bar.replaceChildren(...tabs.map(tab=>{const item=document.createElement('div');item.className='document-tab'+(tab===activeTab?' active':'');item.setAttribute('role','tab');item.setAttribute('aria-selected',String(tab===activeTab));const button=document.createElement('button');button.className='tab-label';button.textContent=(tab.dirty?'• ':'')+tab.name;button.title=tab.name;button.onclick=()=>switchTab(tab);const close=document.createElement('button');close.className='tab-close';close.textContent='×';close.setAttribute('aria-label','Закрыть '+tab.name);close.onclick=()=>closeTab(tab);item.append(button,close);return item;}));}
async function switchTab(tab){if(tab===activeTab||switchingTab)return;if(workReview.pending||fileSync.blocked){toast('Сначала заверши проверку правок');return;}captureTab();switchingTab=true;try{await api?.switchFileTab(activeTab?.id,tab.id);activeTab=tab;recentTabs=[tab.id,...recentTabs.filter(id=>id!==tab.id)];resources.load(tab.assets);renderer.invalidateAssets();renderer.previous=[];editor.setState(tab.state);sourceName=tab.name;fileSync.restore(tab.sync);dirty=tab.dirty;editor.scrollDOM.scrollTop=tab.scroll||0;setDirty(dirty);scheduleRender();updateCursor();drawTabs();editor.focus();scheduleWorkspace();}catch(e){toast(e.message);}finally{switchingTab=false;}}
async function addTab(text,name,anchor=0){captureTab();const tab={id:crypto.randomUUID(),name,dirty:false,assets:{},state:EditorState.create({doc:text,selection:{anchor},extensions:editorExtensions})};tabs.push(tab);await switchTab(tab);drawTabs();scheduleWorkspace();}
async function closeTab(tab){if(workReview.pending||fileSync.blocked){toast('Сначала заверши проверку правок');return;}if(tab.dirty&&!confirm('Закрыть «'+tab.name+'» без сохранения?'))return;if(tab===activeTab){if(tabs.length===1){await addTab('','Без названия');}else await switchTab(tabs[tabs.indexOf(tab)===0?1:tabs.indexOf(tab)-1]);}tabs.splice(tabs.indexOf(tab),1);drawTabs();setDirty(dirty);scheduleWorkspace();}
$('tab-new').onclick=newDraft;$('template-close').onclick=()=>$('template-dialog').close();
for(const button of document.querySelectorAll('[data-template]'))button.onclick=async()=>{$('template-dialog').close();await addTab(button.dataset.template==='basic'?documentTemplate:'',button.dataset.template==='basic'?'Базовая задача':'Без названия',button.dataset.template==='basic'?startPosition:0);};
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&['n','t'].includes(e.key.toLowerCase())){e.preventDefault();newDraft();}},true);

async function open(){
  if(!api){toast('Открытие доступно в десктоп-приложении');return;}if(workReview.pending||fileSync.blocked){toast('Сначала заверши проверку правок');return;}
  try{const prior=activeTab;captureTab();const temp=crypto.randomUUID();await api.switchFileTab(prior.id,temp);const file=await api.openText();await api.switchFileTab(temp,prior.id);if(file){await addTab(file.text,file.name);await api.switchFileTab(activeTab.id,temp);replaceDoc(file.text,file.name,0,file.assets);fileSync.bind({text:file.text,assets:file.assets||{}},file.watch);}}catch(e){toast('Не удалось открыть: '+e.message);}
}
async function exportDraft(format){
  if(workReview.pending){toast('Прими или отклони правку');return;}
  $('export-options').hidden=true;$('export-toggle').setAttribute('aria-expanded','false');
  if(!api){toast('Экспорт доступен в десктоп-приложении');return;}if(exporting)return;
  if(frame){cancelAnimationFrame(frame);frame=0;}render();
  if(result.issues.length){$('issues').hidden=false;toast('Сначала заверши формулы: экспорт не включает устаревшие блоки.');return;}
  if(!result.blocks.length){toast('Сначала напиши что-нибудь');return;}
  exporting=true;$('export-toggle').disabled=true;
  try{const response=await api.exportDraft({format,html:resources.exportHTML(result.blocks.map(b=>`<div class="render-block">${b.html}</div>`).join(''))});if(response)toast(format==='clipboard'?'Картинка скопирована':`Готово: ${response}`);}
  catch(e){toast('Не удалось экспортировать: '+e.message);}finally{exporting=false;$('export-toggle').disabled=false;}
}
function toggleFocus(){$('workspace').classList.toggle('preview-only');}
function applyAppearance(persist=true){
  const root=document.documentElement,palette=appearance.theme==='custom'?appearance.customPalette:(palettes[appearance.theme]||palettes.light);
  root.dataset.theme=palette.dark?'dark':'light';
  for(const key of ['surface','page','ink','muted','border','hover','code','selected','chat','chatInput','chatBorder'])root.style.setProperty('--'+key.replace(/[A-Z]/g,m=>'-'+m.toLowerCase()),palette[key]);
  root.style.setProperty('--accent',palette.accent||'#54866b');
  $('theme-preset').value=appearance.theme;$('custom-palette').hidden=appearance.theme!=='custom';
  for(const input of document.querySelectorAll('[data-palette]'))input.value=appearance.customPalette?.[input.dataset.palette]||palettes.light[input.dataset.palette];
  const nativeTheme=JSON.stringify([palette.surface,palette.ink]);if(api&&nativeTheme!==appliedWindowTheme){appliedWindowTheme=nativeTheme;api.setWindowTheme({caption:palette.surface,text:palette.ink,border:palette.surface}).catch(()=>{});}
  const themeButton=$('theme-toggle');themeButton.innerHTML=icon(palette.dark?'sun':'moon');themeButton.title=palette.dark?'Светлая тема':'Тёмная тема';
  document.documentElement.style.setProperty('--editor-size',appearance.editorSize+'px');
  document.documentElement.style.setProperty('--editor-weight',appearance.editorWeight);
  $('editor-weight').value=appearance.editorWeight;$('editor-weight-label').value=appearance.editorWeight;
  document.documentElement.style.setProperty('--preview-size',appearance.previewSize+'px');
  $('editor-size').value=appearance.editorSize;$('preview-size').value=appearance.previewSize;
  zoom=appearance.previewZoom;$('paper').style.zoom=zoom/100;$('zoom-label').textContent=zoom+'%';
  editor.requestMeasure();
  if(persist)api?.saveAppearance({...appearance}).catch(()=>toast('Не удалось сохранить настройки внешнего вида'));
}
function setZoom(delta){appearance.previewZoom=Math.max(50,Math.min(250,zoom+delta));applyAppearance();}
function setFontSize(name,value){
  if(!Number.isFinite(value))return;
  appearance[name]=Math.max(name==='editorSize'?9:12,Math.min(40,Math.round(value)));applyAppearance();
}
for(const [id,name] of [['editor-size','editorSize'],['preview-size','previewSize']]){
  $(id).oninput=e=>{if(e.target.value)setFontSize(name,e.target.valueAsNumber);};
  $(id).onchange=()=>applyAppearance(false);
}
$('appearance-toggle').onclick=()=>{const open=$('appearance-options').hidden;$('appearance-options').hidden=!open;$('appearance-toggle').setAttribute('aria-expanded',String(open));};
$('editor-weight').oninput=e=>{appearance.editorWeight=e.target.valueAsNumber;applyAppearance();};
$('theme-preset').onchange=e=>{const previous=appearance.theme;appearance.theme=e.target.value;if(appearance.theme==='custom')appearance.customPalette={...(previous==='custom'?appearance.customPalette:palettes[previous]||palettes.light)};editor.dispatch({effects:editorTheme.reconfigure(themeExtension())});applyAppearance();};
for(const input of document.querySelectorAll('[data-palette]'))input.oninput=()=>{appearance.customPalette={...appearance.customPalette,[input.dataset.palette]:input.value};appearance.theme='custom';editor.dispatch({effects:editorTheme.reconfigure(themeExtension())});applyAppearance();};
$('appearance-reset').onclick=()=>{appearance={...appearance,editorSize:14,editorWeight:670,previewSize:19,previewZoom:100};applyAppearance();};
$('theme-toggle').onclick=()=>{const p=appearance.theme==='custom'?appearance.customPalette:(palettes[appearance.theme]||palettes.light);appearance.theme=p.dark?'light':'dark';editor.dispatch({effects:editorTheme.reconfigure(themeExtension())});applyAppearance();};
document.addEventListener('click',e=>{if(!e.target.closest('.appearance-menu')){$('appearance-options').hidden=true;$('appearance-toggle').setAttribute('aria-expanded','false');}});
for(const [element,change] of [[$('editor'),direction=>setFontSize('editorSize',appearance.editorSize+direction)],[$('preview-scroll'),direction=>setZoom(direction*10)]]){
  element.addEventListener('wheel',e=>{
    if(!e.ctrlKey||e.deltaY===0)return;
    e.preventDefault();e.stopPropagation();change(e.deltaY<0?1:-1);
  },{passive:false,capture:true});
}
applyAppearance(false);document.fonts.ready.then(()=>editor.requestMeasure());

const workReview=initWorkReview({editor,api,$,toast,getDirty:()=>dirty,restoreDirty:setDirty,onSettled:()=>fileSync?.changed()});
autocomplete.mount(editor,{locked:()=>!!workReview.pending||!!fileSync?.blocked});
fileSync=initFileSync({api,$,editor,resources,renderer,scheduleRender,setDirty,toast,locked:()=>!!workReview.pending});
initResources({editor,store:resources,$,api,toast,changed:()=>{renderer.invalidateAssets();scheduleRender();},locked:()=>!!workReview.pending});
const aiUI=initAI({api,$,getContext:()=>editor.state.doc.toString(),getBibliographies:()=>Object.fromEntries(Object.entries(resources.assets).filter(([,a])=>a.mime==='application/x-bibtex').map(([name,a])=>[name,a.data])),toast,workReview});
function selectionTooltip(selection,rect){
  selected={...selection,rect:{left:rect.left,right:rect.right??rect.left,top:rect.top,bottom:rect.bottom??rect.top}};
  $('selection-ai').hidden=false;$('selection-ai').style.left=Math.max(5,Math.min(innerWidth-100,rect.left))+'px';
  $('selection-ai').style.top=Math.max(38,Math.min(innerHeight-36,rect.top-36))+'px';
}
function editorSelection(){
  const r=editor.state.selection.main;
  if(!r.empty){const rect=editor.coordsAtPos(r.from)||editor.coordsAtPos(r.head);if(rect)selectionTooltip({type:'code',text:editor.state.doc.sliceString(r.from,r.to)},rect);}
  else if(document.activeElement?.closest('.cm-editor'))$('selection-ai').hidden=true;
}
document.addEventListener('pointerup',()=>{
  const selection=window.getSelection();if(selection?.rangeCount&&!selection.isCollapsed){const range=selection.getRangeAt(0);
    if($('paper').contains(range.commonAncestorContainer)&&selection.toString().trim())selectionTooltip(previewSelection(range),range.getBoundingClientRect());
  }
});
$('selection-ai').onpointerdown=e=>e.preventDefault();
document.addEventListener('pointerdown',e=>{if(!e.target.closest('#selection-ai'))$('selection-ai').hidden=true;});
$('selection-ai').onclick=()=>{if(selected)aiUI.open({...selected});$('selection-ai').hidden=true;};
$('save').onclick=()=>save();$('save-as').onclick=()=>save(true);$('open').onclick=open;$('new').onclick=newDraft;
$('example').onclick=async()=>{if(await canReplace()){await fileSync.detach();replaceDoc(example,'Пример');setDirty(true);}};
$('help').onclick=()=>$('help-dialog').showModal();$('close-help').onclick=()=>$('help-dialog').close();
$('export-toggle').onclick=()=>{const open=$('export-options').hidden;$('export-options').hidden=!open;$('export-toggle').setAttribute('aria-expanded',String(open));};
document.addEventListener('click',e=>{if(!e.target.closest('.export-menu')){$('export-options').hidden=true;$('export-toggle').setAttribute('aria-expanded','false');}});
$('pdf').onclick=()=>exportDraft('pdf');$('png').onclick=()=>exportDraft('png');$('copy-image').onclick=()=>exportDraft('clipboard');
$('zoom-out').onclick=()=>setZoom(-10);$('zoom-in').onclick=()=>setZoom(10);$('focus').onclick=toggleFocus;
$('issues-toggle').onclick=()=>$('issues').hidden=!$('issues').hidden;
$('rendered').ondblclick=e=>{const b=e.target.closest('[data-from]');if(b){editor.dispatch({selection:{anchor:Number(b.dataset.from)},scrollIntoView:true});editor.focus();}};
document.addEventListener('keydown',e=>{
  if(e.key==='F1'){e.preventDefault();$('help-dialog').showModal();}if(e.key==='Escape'){$('export-options').hidden=true;$('selection-ai').hidden=true;$('appearance-options').hidden=true;$('appearance-toggle').setAttribute('aria-expanded','false');}
  if(!(e.ctrlKey||e.metaKey)||e.target.closest('.cm-editor')||e.target.closest('#ai-panel'))return;
  const key=e.key.toLowerCase();if(key==='s'){e.preventDefault();save(e.shiftKey);}if(key==='o'){e.preventDefault();open();}if(key==='n'){e.preventDefault();newDraft();}if(key==='f'&&e.shiftKey){e.preventDefault();toggleFocus();}
});
const divider=$('divider');divider.onpointerdown=e=>divider.setPointerCapture(e.pointerId);
divider.onpointermove=e=>{if(divider.hasPointerCapture(e.pointerId)){const box=$('workspace').getBoundingClientRect();$('workspace').style.setProperty('--source-width',Math.max(25,Math.min(75,(e.clientX-box.left)/box.width*100))+'%');}};
divider.onpointerup=e=>divider.releasePointerCapture(e.pointerId);
divider.onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();const current=parseFloat(getComputedStyle($('workspace')).getPropertyValue('--source-width'));$('workspace').style.setProperty('--source-width',Math.max(25,Math.min(75,current+(e.key==='ArrowLeft'?-2:2)))+'%');}};
api?.onSaveRequest(()=>save());render();setDirty(devDraft?.dirty??false);updateCursor();editor.focus();
if(import.meta.hot){
  const keepDevDraft=()=>{try{sessionStorage.setItem('instant-dev-draft',JSON.stringify({text:editor.state.doc.toString(),head:editor.state.selection.main.head,name:sourceName,dirty,assets:resources.assets}));}catch{}};
  import.meta.hot.on('vite:beforeFullReload',keepDevDraft);
  window.addEventListener('beforeunload',keepDevDraft);
}

activeTab={id:crypto.randomUUID(),name:sourceName,dirty,state:editor.state,assets:{...resources.assets},sync:fileSync.capture()};tabs.push(activeTab);recentTabs=[activeTab.id];drawTabs();

if(workspace?.version===1&&workspace.tabs?.length){
 tabs.length=0;
 for(const t of workspace.tabs){if(typeof t.text!=='string'||typeof t.id!=='string')continue;const selection=t.selection;tabs.push({...t,assets:t.assets||{},state:EditorState.create({doc:t.text,selection:selection?EditorSelection.fromJSON(selection):undefined,extensions:editorExtensions})});}
 if(tabs.length){recentTabs=workspace.recent||tabs.map(t=>t.id);activeTab=null;await switchTab(tabs.find(t=>t.id===workspace.active)||tabs[0]);}
}
restoringWorkspace=false;
persistWorkspace();
window.addEventListener('beforeunload',persistWorkspace);

if(import.meta.env.DEV){
 (async()=>{const report={};try{await api.loadAppearance();report.native=true;await api.switchFileTab(activeTab.id,activeTab.id);persistWorkspace();await new Promise(r=>setTimeout(r,400));report.workspace=!!(await api.loadWorkspace())?.tabs?.length;}catch(e){report.native=false;report.error=e.message;}await document.fonts.ready;report.fonts={jetbrains:document.fonts.check('14px "JetBrains Mono Variable"'),cmu:document.fonts.check('19px "CMU Serif"')};fetch('/__dev-report',{method:'POST',body:JSON.stringify(report)}).catch(()=>{});})();
}

document.addEventListener('keydown',e=>{if(e.ctrlKey&&e.key==='Tab'){e.preventDefault();e.stopImmediatePropagation();const previous=recentTabs.map(id=>tabs.find(t=>t.id===id)).find(t=>t&&t!==activeTab);if(previous)switchTab(previous);}},true);
