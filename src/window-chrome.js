import './window-chrome.css';
import './workbench-chrome.css';
import './workbench-glass.css';
import './main-menu.css';
import {createElement,ChevronLeft,ChevronRight,Link2} from 'lucide';
import {setupShellMenus} from './shell-menu.js';
import {fillShellMenuRow} from './shell-menu-row.js';
import {originalAppMark} from './brand-mark.js';
import {iconElement} from './icons.js';
import {layoutIcons} from './workspace-layout.js';

const dirs = ['North','South','East','West','NorthEast','NorthWest','SouthEast','SouthWest'];
function make(document, tag, attrs = {}, label) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  if (label) node.textContent = label;
  return node;
}
const fileItems = [
  ['new','New document…','Ctrl+N'], ['open','Open file…','Ctrl+O'],
  ['save','Save','Ctrl+S'], ['save-as','Save as…','Ctrl+Shift+S'],
  ['example','Open an example'],
];
const menuGlyphs = {'appearance-toggle':'settings','ai-toggle':'assistant','insert-resource':'attachment',
  'source-content-jump':'bodyJump','autocomplete-toggle':'textSuggestion'};

const framePreference = 'instant-tex:window-frame';

export function installWindowChrome({toast = () => {}, beforeClose = async () => {}, setZoom, preferences, workspaceLayout, buildLocal, document = globalThis.document} = {}) {
  const win = document.defaultView, $ = id => document.getElementById(id), toolbar = document.querySelector('header.toolbar');
  if (!toolbar || toolbar.classList.contains('it-shell')) return;
  const brand=make(document,'span',{id:'it-brand-mark',role:'img','aria-label':'Instant TeX',title:'Instant TeX'});
  brand.append(originalAppMark(document));
  const trigger=make(document,'button',{id:'it-file-toggle',type:'button','aria-label':'Main menu','aria-keyshortcuts':'F10 Alt+F Alt+V',title:'Main menu (F10 / Alt+F)'});
  trigger.append(iconElement('appMenu',document));
  const layout=workspaceLayout?make(document,'button',{id:'it-view-toggle',type:'button','aria-label':'Editor layout','aria-keyshortcuts':'Alt+L'}):null;
  if(layout){
    const glyph=make(document,'span',{class:'it-layout-glyph','aria-hidden':'true'});
    layout.append(glyph,iconElement('chevron',document));
    const reflectLayout=()=>{
      const current=workspaceLayout.querySelector('[aria-checked=true]');
      const mode=current?.dataset.layoutMode||'split';
      if(layout.dataset.layoutMode!==mode){
        layout.dataset.layoutMode=mode;glyph.replaceChildren(iconElement(layoutIcons[mode],document));
      }
      const description=current?.dataset.label||'Split view';
      layout.title='Editor layout: '+description+' (Alt+L)';
      layout.setAttribute('aria-description','Current layout: '+description);
    };
    reflectLayout();
    new win.MutationObserver(reflectLayout).observe(workspaceLayout,{subtree:true,attributes:true,attributeFilter:['aria-checked']});
  }
  const group=(id,label)=>{
    const heading=id+'-heading',node=make(document,'div',{id,role:'group','aria-labelledby':heading});
    node.append(make(document,'div',{id:heading,class:'it-menu-heading'},label));
    return node;
  };
  // The initial surface is a short file menu, not a catalogue of every IDE
  // command. Less frequent tasks open at their owning row.
  const menu=make(document,'div',{id:'it-file-menu',tabindex:'-1'}),linked=[];
  const home=make(document,'div',{id:'it-main-home','data-menu-page':'home'}),
    file=group('it-menu-file-group','File'),
    settings=group('it-menu-settings','Preferences'),
    sections=make(document,'div',{role:'group','aria-label':'Document and workspace commands'}),
    help=make(document,'div',{role:'group','aria-label':'Help'});
  const divider=()=>make(document,'hr',{role:'separator'});
  function subpage(key,title,glyph,id,parent=sections) {
    const opener=make(document,'button',{type:'button','data-menu-open':key,'aria-haspopup':'menu','aria-expanded':'false','aria-controls':id,'aria-description':'Open '+title.toLowerCase()+' commands'});
    const row=fillShellMenuRow(opener,{label:title,glyph});
    row.state.classList.add('it-menu-arrow');
    row.state.replaceChildren(createElement(ChevronRight,{width:14,height:14,'aria-hidden':'true'}));
    parent.append(opener);
    const page=make(document,'div',{id,'data-menu-page':key,role:'menu','aria-label':title,hidden:''});
    const back=make(document,'button',{type:'button','data-menu-back':'','aria-label':'Back to main menu from '+title,title:'Back to main menu'});
    back.append(createElement(ChevronLeft,{width:15,height:15,'aria-hidden':'true'}),make(document,'span',{},title));
    page.append(back);return page;
  }
  const insert=subpage('insert','Insert','plus','it-menu-insert'),
    navigate=subpage('navigate','Navigate','bodyJump','it-menu-navigate'),
    viewPanel=subpage('tools','Tool windows','window','it-view-panel');
  const panels=group('it-workspace-panels-slot','Navigator'),
    buildTools=group('build-tools-slot','Diagnostics'),
    assistants=group('it-menu-ask','Document assistant'),
    navigation=group('it-navigation-slot','Scrolling');
  viewPanel.append(panels,buildTools,assistants);
  const appMenus=make(document,'div',{id:'it-app-menus'});
  appMenus.append(trigger);toolbar.prepend(brand,appMenus);
  function appendCommand(parent,item,resourceKind) {
    const [id,label,keys,description,icon]=item,target=$(id);if(!target)return;
    const cmd=resourceKind?'insert-'+resourceKind:id;
    const button=make(document,'button',{type:'button','data-label':label,'data-shell-command':cmd});
    fillShellMenuRow(button,{glyph:icon||menuGlyphs[id]||target.dataset.icon,label,shortcut:keys});
    if(description){button.title=description;button.setAttribute('aria-description',description);}
    button.onclick=()=>{if(target.disabled)return;
      if(resourceKind)target.dispatchEvent(new win.CustomEvent('it-insert-resource',{detail:resourceKind}));
      else target.click();
    };
    linked.push([button,target]);parent.append(button);
  }
  fileItems.forEach(item=>appendCommand(file,item));
  // Export the already-rendered document from File, not from Compile PDF.
  // Move the real command owners; capability and busy state stay native-owned.
  const preview=subpage('preview-export','Export Instant preview','export','it-menu-preview-export',file);
  const previewOpener=file.querySelector('[data-menu-open="preview-export"]'),print=$('pdf');
  const instantGroup=$('instant-export-heading').closest('[role=group]');
  for(const [id,glyph] of [['pdf','print'],['png','image'],['copy-image','copy']]){
    const button=$(id);fillShellMenuRow(button,{label:button.textContent.trim(),glyph});
  }
  $('instant-export-heading').classList.add('utility-visually-hidden');preview.append(instantGroup);
  const reflectExport=()=>{previewOpener.hidden=print.hidden;previewOpener.disabled=print.disabled;};
  reflectExport();new win.MutationObserver(reflectExport).observe(print,{attributes:true,attributeFilter:['hidden','disabled']});
  appendCommand(insert,['insert-resource','Figure…',null,'Choose an image and insert a LaTeX figure.','image'],'image');
  appendCommand(insert,['insert-resource','Bibliography…',null,'Choose a BibTeX file and insert its bibliography.','read'],'bibliography');
  appendCommand(navigate,['source-content-jump','Go to document body']);
  navigate.append(navigation);
  appendCommand(assistants,['ai-toggle','Ask about the document…',null,'Open ChatGPT for questions about the selection or active document']);
  appendCommand(settings,['appearance-toggle','Settings…','Ctrl+,']);
  appendCommand(help,['help','Editor guide','F1']);
  home.append(file,divider(),sections,divider(),settings,divider(),help);
  menu.append(home,insert,navigate,viewPanel,preview);
  const requestLocalBuild=()=>{if(typeof buildLocal==='function')Promise.resolve().then(buildLocal).catch(()=>toast('Could not start the PDF build.'));};
  setupShellMenus(document,{buildFromChrome:requestLocalBuild,fileTrigger:trigger,fileMenu:menu,workspaceSection:viewPanel,layoutTrigger:layout,layoutMenu:workspaceLayout,exportTrigger:$('export-toggle'),exportMenu:$('export-options'),prepareFile:()=>{
    // Follow is mounted later, once editor state is ready.
    const follow=navigation.querySelector('#it-follow-editor');
    const check=follow?.querySelector('.it-menu-leading .it-menu-state');
    if(check){
      check.parentElement.append(createElement(Link2,{width:16,height:16,'stroke-width':1.8,'aria-hidden':'true',focusable:'false'}));
      follow.append(check);
    }
    for(const [button,target] of linked){
      button.disabled=target.disabled;
      if(['source-content-jump','autocomplete-toggle'].includes(target.id))button.hidden=target.hidden;
    }
  }});
  const drag=make(document,'span',{class:'it-drag-space'});
  const output=make(document,'div',{id:'it-output-slot'});
  const primary=make(document,'div',{id:'it-primary-tools',role:'group','aria-label':'PDF build'});
  const feedback=make(document,'div',{id:'it-build-feedback-slot'});
  drag.append(feedback);
  const exportWrap=$('export-toggle').closest('.export-menu');
  const typeset=make(document,'button',{id:'it-typeset',type:'button','aria-label':'Compile PDF','aria-keyshortcuts':'F5'});
  const glyph=make(document,'span',{class:'it-compile-glyph','aria-hidden':'true'});
  typeset.append(glyph);
  // Keep the action recognizable after a build. Report the result in the PDF
  // tab, accessible description and diagnostics without replacing the hammer.
  const source=$('compile-open');
  function showCompileState(){
    const busy=source.dataset.pdfBusy||'',here=busy==='here',current=!busy&&source.dataset.pdfState==='ready';
    const failed=!busy&&!current&&primary.hasAttribute('data-build-error');
    const count=Number(primary.dataset.buildErrorCount||0);
    const icon=here?'refresh':'build';
    if(glyph.dataset.buildGlyph!==icon){glyph.dataset.buildGlyph=icon;glyph.replaceChildren(iconElement(icon,document));}
    typeset.setAttribute('aria-busy',String(here));
    typeset.setAttribute('aria-disabled',String(!!busy));
    const description=here?'Compiling this document.':busy?'Another document is compiling.':failed?
      (count?'Last PDF build: '+count+(count===1?' error.':' errors.')+' Open Problems for details.':'Last build failed. See Problems.'):current?'PDF is ready for the current source. Select PDF to read it.':'Compile using local LaTeX packages.';
    typeset.title='Compile PDF (F5). '+description;
    typeset.setAttribute('aria-description',description);
  }
  showCompileState();const buildStateObserver=new win.MutationObserver(showCompileState);
  buildStateObserver.observe(source,{attributes:true,attributeFilter:['data-pdf-busy','data-pdf-state']});
  buildStateObserver.observe(primary,{attributes:true,attributeFilter:['data-build-error','data-build-error-count']});
  typeset.onclick=()=>{if(!source.dataset.pdfBusy)requestLocalBuild();};
  const exportToggle=$('export-toggle');
  exportToggle.replaceChildren(iconElement('chevron',document));
  exportToggle.title='PDF build options';exportToggle.setAttribute('aria-label','PDF build options');
  // The primary button performs the same local-only operation as F5. Package
  // permissions remain behind the adjacent menu, never inferred from a click.
  primary.append(typeset,exportWrap);
  // The actual command owners stay mounted for their native dialogs; the menu
  // is their only public entry, not a row of duplicate tiny toolbar icons.
  const auxiliary=make(document,'div',{hidden:''});
  auxiliary.append($('appearance-toggle').closest('.appearance-menu'),$('autocomplete-toggle'),$('theme-toggle'));
  toolbar.append(auxiliary,drag,output,primary);
  if(layout)toolbar.append(layout);
  // One zoom field replaces three permanent controls. It follows the stored
  // zoom and Ctrl+wheel, including imported values outside the 10% presets.
  const zoomLabel=$('zoom-label');
  if(zoomLabel && setZoom) {
    const zoom=make(document,'select',{id:'it-preview-zoom','aria-label':'Instant zoom',title:'Instant zoom (Ctrl + mouse wheel)'});
    const redraw=()=>{
      const current=Number.parseInt(zoomLabel.textContent,10);
      if(!Number.isFinite(current))return;
      if(!zoom.querySelector(`option[value="${current}"]`)){
        const values=[...new Set([...Array.from({length:21},(_,i)=>50+i*10),current])].sort((a,b)=>a-b);
        zoom.replaceChildren(...values.map(value=>make(document,'option',{value:String(value)},value+'%')));
      }
      zoom.value=String(current);
    };
    redraw();new win.MutationObserver(redraw).observe(zoomLabel,{childList:true,characterData:true,subtree:true});
    zoom.onchange=()=>{const current=Number.parseInt(zoomLabel.textContent,10),next=Number(zoom.value);if(Number.isFinite(current)&&Number.isFinite(next))setZoom(next-current);};
    zoomLabel.before(zoom);
  }
  const glass=make(document,'div',{id:'it-workbench-glass','aria-hidden':'true'});
  glass.append(make(document,'span'));document.body.append(glass);
  // Keep the command wired for keyboard and text-selection use without a
  // persistent overlay that steals the bottom-right of the document.
  $('ai-toggle').hidden=true;
  const controls = make(document,'div',{id:'it-window-actions',role:'group','aria-label':'Window controls'});
  controls.hidden=true;
  const buttons = {};
  for (const [id,label,icon] of [['minimize','Minimize window','minus'],['maximize','Maximize window','windowMaximize'],['close','Close window','close']]) {
    const btn=make(document,'button',{id:`it-window-${id}`,type:'button','aria-label':label,title:label});
    btn.append(iconElement(icon,document)); buttons[id]=btn; controls.append(btn);
  }
  toolbar.append(controls);
  const resize = make(document,'div',{id:'it-window-edges','aria-hidden':'true'}); resize.hidden=true;
  for (const dir of dirs) resize.append(make(document,'i',{'data-resize':dir}));
  document.body.append(resize);
  toolbar.classList.add('it-shell');
  let native;
  try { native = win.__TAURI__?.window?.getCurrentWindow?.(); } catch {return;}
  const needed=['isDecorated','isMaximized','isFullscreen','setDecorations','startDragging','startResizeDragging','minimize','toggleMaximize','close'];
  if (native?.label!=='main' || !needed.every(k=>typeof native[k]==='function')) return;

  const system=$('it-use-system-frame'),frameOption=$('appearance-frame-option');
  let compact=false, changing=false, max=false, fullscreen=false, query=0, frame=0, closing=false;
  let frameDraft=false;
  function render() {
    toolbar.classList.toggle('it-compact-frame',compact);
    controls.hidden=!compact || fullscreen; resize.hidden=!compact || max || fullscreen;
    if(system&&!frameDraft)system.checked=!compact;
    const name=max?'Restore window':'Maximize window';
    buttons.maximize.title=name; buttons.maximize.setAttribute('aria-label',name);
    const icon=max?'windowRestore':'windowMaximize';
    if (!buttons.maximize.firstElementChild?.classList.contains('lucide-'+icon))
      buttons.maximize.replaceChildren(iconElement(icon,document));
  }
  async function state() {
    const ticket=++query;
    const current=await Promise.all([native.isMaximized(),native.isFullscreen()]);
    if (ticket===query) {[max,fullscreen]=current;render();}
  }
  function requestState() {
    if (!compact || frame) return;
    frame=win.requestAnimationFrame(()=>{frame=0;state().catch(()=>{});});
  }
  function preference(want) {try{win.localStorage.setItem(framePreference,want?'compact':'system');}catch{/* optional preference */}}
  async function change(want,{remember=true}={}) {
    if (changing) return;
    changing=true;system?.setAttribute('aria-disabled','true');
    try {
      // Keep the native frame until controls/listeners exist. On the reverse
      // path leave our close button in place until native decoration is back.
      if (want) {compact=true;render();}
      if (await native.isDecorated() === want) await native.setDecorations(!want);
      if ((await native.isDecorated()) !== !want) throw Error('Could not switch window frame.');
      compact=want;render();if (remember) preference(want);
    } catch {
      // Reconcile with the OS. Never hide the last usable set of controls.
      try {await native.setDecorations(true);} catch {/* keep client controls if still undecorated */}
      try {compact=!(await native.isDecorated());} catch {compact=want || compact;}
      render();toast('Could not change the window frame.');
    } finally {changing=false;system?.removeAttribute('aria-disabled');}
  }
  async function action(method, ...args) {
    try {await native[method](...args);if(method==='toggleMaximize') await state();}
    catch {toast('Window control unavailable. Switching to the system window frame.');await change(false,{remember:false});}
  }
  if(system&&preferences){
    system.onchange=()=>{frameDraft=system.checked===compact;preferences.refresh();};
    preferences.register({
      pages:['window'],
      begin(){frameDraft=false;system.checked=!compact;},
      dirty:()=>frameDraft,
      async apply(){
        const want=!system.checked;
        await change(want);
        if(compact!==want)throw Error('Could not change the window frame.');
        frameDraft=false;
      },
      end(){frameDraft=false;system.checked=!compact;},
    });
  }
  buttons.minimize.onclick=()=>action('minimize');
  buttons.maximize.onclick=()=>action('toggleMaximize');
  buttons.close.onclick=async()=>{
    if(closing)return;closing=true;
    try{
      // Update native dirty state before the standard CloseRequested path; a
      // failure here must leave the document open, not bypass confirmation.
      await beforeClose();await native.close();
    }catch{toast('Could not close the window. Your document is still open.');}
    finally{closing=false;}
  };
  const dragTargets=new Set([drag,brand,toolbar,$('document-tabs'),$('document-tab-track'),$('document-tab-list')]);
  function canDrag(e) {return compact && !fullscreen && dragTargets.has(e.target);}
  toolbar.addEventListener('mousedown', e=>{
    if(e.button!==0 || !canDrag(e))return;
    e.preventDefault(); if(e.detail===2) action('toggleMaximize'); else if(e.detail<2) action('startDragging');
  });
  toolbar.addEventListener('pointerdown',e=>{
    if(e.pointerType==='mouse'||e.button!==0||!canDrag(e))return;
    e.preventDefault();action('startDragging');
  });
  resize.addEventListener('pointerdown', e=>{
    const dir=e.target.dataset.resize;
    if(!compact||max||fullscreen||e.button!==0||!dirs.includes(dir))return;
    e.preventDefault();action('startResizeDragging',dir);
  });
  win.addEventListener('resize',requestState);win.addEventListener('focus',requestState);
  // No permission on macOS, export webviews, normal browsers or remote pages.
  // In those contexts leave the real platform frame alone and don't fake controls.
  (async()=>{
    try {
      const decorated=await native.isDecorated();await state();
      let userSystem=false;try{userSystem=win.localStorage.getItem(framePreference)==='system';}catch{}
      if(frameOption)frameOption.hidden=false;
      if(!userSystem) await change(true,{remember:false});
      else if(!decorated) await change(false,{remember:false});
    } catch {/* default OS decorations remain available */}
  })();
}
