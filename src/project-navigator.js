import {createElement,Folder,FolderOpen,List,FileText,FileCode,Image as ImageIcon,File,ChevronRight,ChevronDown,PanelLeftClose,Ellipsis} from 'lucide';
import {fillShellMenuRow} from './shell-menu-row.js';
import {outlineFromIndex} from './document-outline.js';
import './project-navigator.css';

function el(tag,cls='',text){
  const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;
}
function icon(which,size=16){
  return createElement(which,{width:size,height:size,'stroke-width':1.65,'aria-hidden':'true',focusable:'false'});
}
function button(label,which,cls=''){
  const b=el('button',cls);b.type='button';b.title=label;b.setAttribute('aria-label',label);
  if(which)b.append(icon(which));return b;
}
const DOCK_WIDTH_PREF='instant-tex:project-dock-width';
const clampDock=v=>Math.max(184,Math.min(380,v));
const isImage=/\.(?:png|jpe?g|webp|gif|svg|tiff?)$/i;
const isTex=/\.(?:tex|ltx|itex|sty|cls|bib|bst|def|cfg)$/i;

export function mountProjectNavigator({workspace,api,getDocument,getTabs,activateTab,openFile,focusSource,revealHeading=focusSource,getHeadingNumber=()=>null,notify}){
  const controls=el('div');controls.id='it-project-tools';
  const panel=el('aside','project-tool');panel.id='project-tool-window';panel.hidden=true;
  const header=el('div','project-tool-header');
  const heading=el('h2','project-tool-heading','Project');heading.id='project-tool-heading';
  panel.setAttribute('aria-labelledby',heading.id);
  const titleTools=el('div','project-title-tools');
  const switcher=el('div','project-mode-switch');switcher.setAttribute('role','tablist');switcher.setAttribute('aria-label','Navigator views');
  const modeChoices=[['project','Project',Folder,'Alt+1'],['structure','Structure',List,'Alt+7']];
  const modeTabs={};
  const menuToggle=button('Project actions',Ellipsis);menuToggle.setAttribute('aria-expanded','false');
  const hide=button('Hide tool window',PanelLeftClose);hide.title='Hide Project and Structure (Esc)';
  const menu=el('div','project-action-menu');menu.id='project-action-menu';menu.hidden=true;
  menuToggle.setAttribute('aria-controls',menu.id);
  const content=el('div','project-tool-content');
  content.id='project-tool-content';content.setAttribute('role','tabpanel');
  for(const [key,label,,shortcut] of modeChoices){
    const tab=button(label,null,'project-mode-tab');tab.id='project-mode-'+key;tab.textContent=label;
    tab.title=label+' ('+shortcut+')';tab.tabIndex=key==='project'?0:-1;
    tab.setAttribute('role','tab');tab.setAttribute('aria-controls',content.id);tab.setAttribute('aria-selected',String(key==='project'));
    tab.onclick=()=>activateModeTab(key);
    modeTabs[key]=tab;switcher.append(tab);
  }
  content.setAttribute('aria-labelledby',modeTabs.project.id);
  switcher.onkeydown=e=>{
    if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||e.isComposing)return;
    const next=e.key==='Home'?'project':e.key==='End'?'structure':
      ['ArrowLeft','ArrowRight'].includes(e.key)?(mode==='project'?'structure':'project'):null;
    if(next){e.preventDefault();e.stopPropagation();activateModeTab(next);}
  };
  titleTools.append(menuToggle,hide,menu);header.append(heading,switcher,titleTools);panel.append(header,content);
  const grip=el('div','project-tool-grip');
  grip.tabIndex=0;
  grip.setAttribute('role','separator');grip.setAttribute('aria-orientation','vertical');
  grip.setAttribute('aria-controls',panel.id);grip.setAttribute('aria-label','Tool window width');
  grip.setAttribute('aria-valuemin','184');grip.setAttribute('aria-valuemax','380');
  panel.append(grip);workspace.before(panel);workspace.parentElement.classList.add('project-dock-workspace');
  const overlay=()=>!panel.hidden&&getComputedStyle(panel).position==='absolute';
  const singlePane=()=>workspace.matches('.writing-only,.preview-only');
  const maxWidth=()=>singlePane()?380:clampDock(workspace.parentElement.clientWidth-760);
  let customWidth=null,drag=null;
  try{
    const value=localStorage.getItem(DOCK_WIDTH_PREF);
    if(value&&/^\d+$/.test(value))customWidth=clampDock(Number(value));
  }catch{}
  function applyWidth(){
    if(customWidth!==null)panel.style.setProperty('--project-user-width',customWidth+'px');
    else panel.style.removeProperty('--project-user-width');
    reflectWidth();
  }
  function reflectWidth(){
    const pixel=panel.offsetWidth||customWidth||245;
    grip.setAttribute('aria-valuemax',String(maxWidth()));
    grip.setAttribute('aria-valuenow',String(pixel));
    grip.setAttribute('aria-valuetext',pixel+' pixels');
  }
  function saveWidth(){
    try{
      if(customWidth!==null)localStorage.setItem(DOCK_WIDTH_PREF,String(customWidth));
      else localStorage.removeItem(DOCK_WIDTH_PREF);
    }catch{}
  }
  function setWidth(value,commit=false){customWidth=value===null?null:Math.min(maxWidth(),clampDock(Math.round(value)));applyWidth();if(commit)saveWidth();}
  applyWidth();
  new ResizeObserver(reflectWidth).observe(panel);
  grip.onpointerdown=e=>{
    if(e.button!==0||overlay()||drag)return;
    const dir=getComputedStyle(panel).direction==='rtl'?-1:1;
    drag={id:e.pointerId,x:e.clientX,dir,original:customWidth,start:panel.offsetWidth};
    grip.setPointerCapture(e.pointerId);e.preventDefault();
  };
  grip.onpointermove=e=>{if(drag?.id===e.pointerId)setWidth(drag.start+(e.clientX-drag.x)*drag.dir);};
  function endDrag(e,commit){
    if(drag?.id!==e.pointerId)return;
    const prior=drag;drag=null;
    if(!commit||Math.abs(e.clientX-prior.x)<3)setWidth(prior.original);
    else saveWidth();
    if(grip.hasPointerCapture(e.pointerId))grip.releasePointerCapture(e.pointerId);
  }
  grip.onpointercancel=grip.onlostpointercapture=e=>endDrag(e,false);
  grip.onpointerup=e=>endDrag(e,true);
  grip.ondblclick=()=>setWidth(null,true);
  grip.onkeydown=e=>{
    if(e.altKey||e.ctrlKey||e.metaKey||e.isComposing)return;
    if(e.key==='Escape'&&drag){const prior=drag;drag=null;setWidth(prior.original);
      if(grip.hasPointerCapture(prior.id))grip.releasePointerCapture(prior.id);e.preventDefault();e.stopPropagation();return;}
    const direction=getComputedStyle(panel).direction==='rtl'?-1:1;
    const step=e.shiftKey?32:8, now=panel.offsetWidth;
    const delta=({ArrowLeft:-step,ArrowRight:step})[e.key];
    if(delta!==undefined)setWidth(now+delta*direction,true);
    else if(e.key==='Home')setWidth(184,true);
    else if(e.key==='End')setWidth(maxWidth(),true);
    else if(e.key==='Enter')setWidth(null,true);
    else return;
    e.preventDefault();e.stopPropagation();
  };

  let mode=null,project=null,dirData=new Map(),expanded=new Set(),pending=new Map(),errorFor=new Map();
  let activeKey='',choosing=false,generation=0;
  let lastDoc=null,lastCursor=null,structureTab=null,outline=null,collapsed=new Set(),lastTabs='';
  const activeSection=(items,pos)=>{let lo=0,hi=items.length;while(lo<hi){const mid=(lo+hi)>>1;if(items[mid].from<=pos)lo=mid+1;else hi=mid;}return lo-1;};
  let lastFocusKey=null,tree=null;
  let numberedRows=[];
  let rowBindings=[];
  const triggers={};
  const viewPosition={project:{key:null,scroll:0},structure:{key:null,scroll:0}};
  let leaveTo=null;
  function returnFocus(){
    const available=node=>node?.isConnected&&node.getClientRects().length&&!node.disabled;
    const target=[leaveTo,document.getElementById('it-file-toggle')].find(available);
    leaveTo=null;
    if(target)target.focus({preventScroll:true});else focusSource();
  }
  function place(){
    const slot=document.getElementById('it-workspace-panels-slot');if(slot)slot.append(controls);
  }
  const menuOpen=(open,focus=false)=>{menu.hidden=!open;menuToggle.setAttribute('aria-expanded',String(open));if(focus)(open?menu.querySelector('button'):menuToggle)?.focus();};
  const focusEntry=()=>(
    content.querySelector('.project-choose:not([disabled]),[role=treeitem][tabindex="0"],.project-empty-action')
      || hide
  ).focus({preventScroll:true});
  function activateModeTab(next){
    if(next!==mode)show(next);
    modeTabs[next].focus({preventScroll:true});
  }
  function show(next,{fromKey=false,restore=true}={}){
    const was=mode,hadFocus=panel.contains(document.activeElement);
    if(drag&&next!==mode){const prior=drag;drag=null;setWidth(prior.original);
      if(grip.hasPointerCapture(prior.id))grip.releasePointerCapture(prior.id);}
    const active=document.activeElement;
    if(was&&next!==was)viewPosition[was]={key:captureFocus()||lastFocusKey,scroll:content.scrollTop};
    if(next&&fromKey&&!hadFocus&&active!==document.body&&!controls.contains(active))leaveTo=active;
    menuOpen(false);mode=next;
    for(const [k,b] of Object.entries(triggers)){
      const visible=mode===k;b.setAttribute('aria-checked',String(visible));
      modeTabs[k].setAttribute('aria-selected',String(visible));modeTabs[k].tabIndex=visible?0:-1;
    }
    panel.hidden=!mode;panel.dataset.tool=mode||'';
    if(!mode){if(was&&restore&&(fromKey||hadFocus))returnFocus();else leaveTo=null;return;}
    heading.textContent=mode==='project'?'Project':'Structure';
    content.setAttribute('aria-labelledby',modeTabs[mode].id);
    menuToggle.hidden=mode!=='project'||!project;
    if(was!==mode){lastFocusKey=viewPosition[mode].key;lastDoc=null;lastTabs='';}
    draw();
    if(was!==mode)content.scrollTop=viewPosition[mode].scroll;
    if(fromKey)focusEntry();
  }
  for(const [name,label,asset,shortcut] of modeChoices){
    const b=button(label,null,'project-tool-command');b.id='tool-'+name;b.removeAttribute('title');b.tabIndex=-1;b.dataset.label=label;
    b.setAttribute('role','menuitemradio');b.setAttribute('aria-keyshortcuts',shortcut);
    b.setAttribute('aria-controls',panel.id);b.setAttribute('aria-checked','false');
    fillShellMenuRow(b,{glyph:icon(asset),label,shortcut});
    b.onclick=()=>show(name,{fromKey:true});triggers[name]=b;controls.append(b);
  }
  hide.onclick=()=>show(null,{fromKey:true});
  menuToggle.onclick=e=>menuOpen(menu.hidden,e.detail===0);
  document.addEventListener('pointerdown',e=>{
    if(!menu.hidden&&!titleTools.contains(e.target))menuOpen(false);
    if(overlay()&&workspace.contains(e.target))show(null,{restore:false});
  });
  document.addEventListener('keydown',e=>{
    if(e.key!=='Escape'||e.defaultPrevented||!overlay()||panel.contains(e.target))return;
    if(document.querySelector('dialog[open],.it-shell-menu:not([hidden]),#appearance-options:not([hidden]),#ai-panel:not([hidden]),#selection-ai:not([hidden]),.cm-tooltip-autocomplete'))return;
    const opener=document.getElementById('it-file-toggle');
    if(!workspace.contains(e.target)&&e.target!==opener)return;
    if(e.target===opener)leaveTo=opener;
    e.preventDefault();e.stopPropagation();show(null,{fromKey:true});
  },true);
  panel.addEventListener('keydown',e=>{if(e.key==='Escape'){
    if(!menu.hidden)menuOpen(false,true);else show(null,{fromKey:true});e.stopPropagation();e.preventDefault();
  }});
  document.addEventListener('keydown',e=>{
    if(!e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||e.defaultPrevented||e.getModifierState('AltGraph')||e.isComposing||e.repeat||document.querySelector('dialog[open]'))return;
    const k=e.code==='Digit1'?'project':e.code==='Digit7'?'structure':null;
    if(k){e.preventDefault();show(k===mode&&panel.contains(document.activeElement)?null:k,{fromKey:true});}
  });

  async function loadDir(path){
    if(!project||pending.has(path)||dirData.has(path))return;
    const token=generation,id=project.id,request=Symbol();
    pending.set(path,request);errorFor.delete(path);if(mode==='project')drawProject();
    try{
      const data=await api.listProject({id,path});
      if(generation!==token||project?.id!==id||pending.get(path)!==request)return;
      if(!data||!Array.isArray(data.entries))throw new Error('Could not read this folder.');
      dirData.set(path,data);
    }catch(e){if(token===generation&&pending.get(path)===request)errorFor.set(path,e.message||String(e));}
    finally{if(token===generation&&pending.get(path)===request){pending.delete(path);if(mode==='project')drawProject();}}
  }
  function reset(){
    generation++;dirData=new Map();pending=new Map();expanded=new Set(['']);errorFor=new Map();
    activeKey='';lastFocusKey=null;
  }
  async function choose(){
    if(choosing)return;
    if(!api?.chooseProject){notify('Open a folder in the desktop app.');return;}
    const hadFocus=panel.contains(document.activeElement);
    choosing=true;
    try{
      const selected=await api.chooseProject();if(!selected)return;
      reset();project=selected;menuToggle.hidden=mode!=='project';
      if(mode==='project')drawProject();
      await loadDir('');
      if(hadFocus&&mode==='project'&&(panel.contains(document.activeElement)||document.activeElement===document.body))focusEntry();
    }catch(e){notify(e.message||String(e));}
    finally{choosing=false;}
  }
  async function close(){
    if(!project||choosing)return;
    const before=project;try{
      await api.closeProject({id:before.id});
      if(project!==before)return;
      const hadFocus=panel.contains(document.activeElement);
      project=null;reset();menuToggle.hidden=true;
      if(mode==='project'){drawProject();if(hadFocus)focusEntry();}
    }catch(e){notify(e.message||String(e));}
  }
  async function refresh(){
    if(!project)return;
    const previously=[...expanded];generation++;dirData.clear();pending.clear();errorFor.clear();
    await loadDir('');
    // Re-expand only the visible directories the user had explicitly opened.
    for(const path of previously.sort((a,b)=>a.length-b.length)){
      if(!path)continue;const i=path.lastIndexOf('/'),parent=i<0?'':path.slice(0,i),leaf=path.slice(i+1);
      if(expanded.has(parent)&&dirData.get(parent)?.entries?.some(e=>e.directory&&e.name===leaf))await loadDir(path);
      else expanded.delete(path);
    }
  }
  for(const [label,action] of [['Open another folder…',choose],['Refresh files',refresh],['Close folder',close]]){
    const b=button(label);b.textContent=label;b.onclick=()=>{menuOpen(false,true);void action();};menu.append(b);
  }
  function captureFocus(){return tree?.contains(document.activeElement)?document.activeElement?.dataset?.key:null;}
  function rowNode(row){
    const b=button(row.label,null,'project-tree-row');b.setAttribute('role','treeitem');b.dataset.key=row.key;
    b.dataset.parent=row.parent??'';b.style.setProperty('--level',String(row.level-1));
    b.setAttribute('aria-level',String(row.level));b.setAttribute('aria-selected',String(!!row.selected));
    if(row.disabled)b.setAttribute('aria-disabled','true');if(row.branch)b.setAttribute('aria-expanded',String(row.expanded));
    if(row.title)b.title=row.title;
    const caret=el('span','project-chevron');if(row.branch)caret.append(icon(row.expanded?ChevronDown:ChevronRight,12));
    b.append(caret);if(row.icon){const badge=el('span','project-type-icon');badge.dataset.kind=row.kind||'';badge.append(icon(row.icon,15));b.append(badge);}
    const label=el('bdi','project-tree-label');label.dir='auto';label.title=row.label;
    const dot=row.filename?row.label.lastIndexOf('.'):-1;
    if(dot>0&&row.label.length-dot<13){
      label.append(el('span','project-tree-stem',row.label.slice(0,dot)),el('span','project-tree-ext',row.label.slice(dot)));
      label.classList.add('project-tree-filename');
    }else label.textContent=row.label;
    if(row.headingOffset!==undefined){
      const number=el('span','project-outline-number');number.hidden=true;number.setAttribute('aria-hidden','true');
      b.append(number);numberedRows.push({node:b,prefix:number,row});
    }
    b.append(label);
    b.onclick=e=>{if(e.target.closest?.('.project-chevron')&&row.branch&&row.disclose)row.disclose();else if(!row.disabled)row.action?.();};
    b.addEventListener('focus',()=>{lastFocusKey=row.key;tree?.querySelectorAll('[role=treeitem]').forEach(x=>x.tabIndex=x===b?0:-1);});
    b.onkeydown=e=>{
      if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
      const all=[...tree.querySelectorAll('[role=treeitem]')],i=all.indexOf(b);
      if(e.key==='ArrowRight'){
        if(!row.branch)return;
        if(!row.expanded)row.disclose?.();else if(all[i+1]?.dataset.parent===row.key)all[i+1].focus();
      }else if(e.key==='ArrowLeft'){
        if(row.branch&&row.expanded)row.disclose?.();
        else all.find(n=>n.dataset.key===row.parent)?.focus();
      }else if(e.key==='ArrowDown'&&i<all.length-1)all[i+1].focus();
      else if(e.key==='ArrowUp'&&i>0)all[i-1].focus();
      else if(e.key==='Home')all[0]?.focus();else if(e.key==='End')all.at(-1)?.focus();else return;
      e.preventDefault();e.stopPropagation();
    };
    return {node:b,row,label};
  }
  function attachTree(rows,label,focusKey){
    numberedRows=[];rowBindings=[];tree=el('div','project-tree');tree.setAttribute('role','tree');tree.setAttribute('aria-label',label);
    const key=rows.find(r=>r.key===focusKey)?.key??rows.find(r=>r.key===lastFocusKey)?.key??rows.find(r=>r.selected)?.key??rows[0]?.key;
    for(const r of rows){
      const binding=rowNode(r);rowBindings.push(binding);
      binding.node.tabIndex=r.key===key?0:-1;tree.append(binding.node);
    }
    content.append(tree);
    if(focusKey){const target=[...tree.children].find(n=>n.tabIndex===0);target?.focus({preventScroll:true});}
  }
  function line(text){return el('p','project-note',text);}
  function drawProject(){
    const bound=fileTabs.get(getDocument().id);
    activeKey=bound?.id===project?.id?bound?.path||'':'';
    const focus=captureFocus(),scroll=content.scrollTop;lastTabs=getTabs().map(t=>t.id+':'+t.name+':'+t.active).join('\u0000');
    content.replaceChildren();tree=null;menuToggle.hidden=!project||mode!=='project';
    if(!project){
      const empty=el('div','project-empty');
      empty.append(el('p','project-empty-heading','No project folder open'));
      if(api?.chooseProject){
        empty.append(line('Open a folder to browse its files.'));
        const b=button('Open folder…',FolderOpen,'project-choose');b.append(document.createTextNode('Open folder…'));b.onclick=choose;empty.append(b);
      }else empty.append(line('Folder browsing is available in the desktop app.'));
      content.append(empty);
      const tabs=getTabs();if(tabs.length){
        content.append(el('div','project-subheading','Open files'));
        attachTree(tabs.map(t=>({key:'tab:'+t.id,label:t.name,selected:t.active,level:1,kind:'tex',icon:FileText,filename:true,action:()=>activateTab(t.id)})),'Open files',focus);
      }
      content.scrollTop=scroll;return;
    }
    const rows=[],notes=[];
    const toggle=path=>{
      if(expanded.has(path))expanded.delete(path);
      else{expanded.add(path);if(!dirData.has(path))void loadDir(path);}
      drawProject();
    };
    function folder(path,name,level,parent){
      const key='dir:'+path,open=expanded.has(path);
      rows.push({key,label:name,title:name,level,parent,branch:true,expanded:open,kind:level===1?'project-root':'folder',icon:open?FolderOpen:Folder,
        action:()=>toggle(path),disclose:()=>toggle(path)});
      if(!open)return;
      const data=dirData.get(path);
      if(!data){
        if(errorFor.has(path)){
          notes.push([name+': '+errorFor.get(path),()=>loadDir(path)]);
        }else if(pending.has(path)){notes.push(['Reading '+name+'…']);}
        return;
      }
      if(!data.entries.length){notes.push(['No visible files in '+name+'.']);}
      for(const entry of data.entries){
        const full=path?path+'/'+entry.name:entry.name;
        if(entry.directory){folder(full,entry.name,level+1,key);continue;}
        const active=activeKey===full;
        rows.push({key:'file:'+full,parent:key,level:level+1,label:entry.name,filename:true,selected:active,disabled:!entry.editable,
          title:entry.editable?full:full+' · Asset (not editable)',kind:entry.editable?'tex':'asset',
          icon:isTex.test(entry.name)?FileCode:isImage.test(entry.name)?ImageIcon:File,
          action:async()=>{
            const id=project.id,tab=await openFile({id,path:full});
            if(tab&&project?.id===id){activeKey=full;fileTabs.set(tab.id,{id,path:full});if(mode==='project')drawProject();
              if(overlay())show(null,{restore:false});}
          }});
      }
      if(data.truncated)notes.push([name+': file list limited to 1,000 items.']);
    }
    folder('',project.name,1,null);attachTree(rows,'Project files',focus);
    for(const [notice,retry] of notes){const p=line(notice);if(retry){const b=button('Retry');b.textContent='Retry';b.onclick=retry;p.append(b);}content.append(p);}
    content.scrollTop=scroll;
  }

  function refreshNumbers(){
    if(mode!=='structure'||!tree||getDocument().doc!==lastDoc)return;
    for(const {node,prefix,row} of numberedRows){
      const number=getHeadingNumber(row.headingOffset,lastDoc);
      const valid=typeof number==='string'&&number.length<=19&&/^\d+(?:\.\d+)*$/.test(number);
      const shown=valid?number:'';
      if(prefix.textContent===shown&&prefix.hidden===!valid)continue;
      prefix.hidden=!valid;prefix.textContent=shown;
      if(valid)node.setAttribute('aria-description','Heading number '+number);
      else node.removeAttribute('aria-description');
    }
  }
  function indexedOutline(index){
    const value=outlineFromIndex(index),positions=new Map(value.rows.map((r,i)=>[r.from,i]));
    return {...value,rows:value.rows.map((r,i)=>({...r,index:i,parentIndex:positions.get(r.parent)??null}))};
  }
  function sameOutlineShape(a,b){
    return !!a&&a.rows.length===b.rows.length&&a.rows.every((r,i)=>{
      const n=b.rows[i];
      return r.kind===n.kind&&r.starred===n.starred&&r.parentIndex===n.parentIndex;
    });
  }
  function patchVisibleOutline(rows){
    if(tree?.getAttribute('aria-label')!=='Document headings'||rows.length!==rowBindings.length)return false;
    if(!rows.every((r,i)=>{
      const current=rowBindings[i].row;
      return current.key===r.key&&current.parent===r.parent&&current.level===r.level&&
        current.expanded===r.expanded&&current.branch===r.branch&&
        (current.headingOffset===undefined)===(r.headingOffset===undefined);
    }))return false;
    for(let i=0;i<rows.length;i++){
      const {node,row,label}=rowBindings[i],next=rows[i];
      if(row.label!==next.label){
        node.setAttribute('aria-label',next.label);label.textContent=next.label;label.title=next.label;
      }
      if(row.title!==next.title)node.title=next.title;
      if(row.selected!==next.selected)node.setAttribute('aria-selected',String(next.selected));
      // Keep the focusable node. Its click and keyboard closures keep the
      // current UTF-16 source offset even if a body edit shifted every heading.
      Object.assign(row,next);
    }
    return true;
  }
  function drawOutline(){
    const snap=getDocument(),focus=captureFocus(),scroll=content.scrollTop;
    const differentTab=structureTab!==snap.id;
    if(differentTab){structureTab=snap.id;collapsed=new Set();lastFocusKey=null;}
    if(lastDoc!==snap.doc||!outline){
      lastDoc=snap.doc;
      const next=indexedOutline(snap.index());
      if(!sameOutlineShape(outline,next)){collapsed.clear();lastFocusKey=null;}
      outline=next;
    }
    lastCursor=snap.cursor;
    const entries=outline.rows;
    if(!entries.length){
      if(content.querySelector('.project-empty-action'))return;
      content.replaceChildren();tree=null;numberedRows=[];rowBindings=[];
      const empty=el('div','project-empty');
      empty.append(el('p','project-empty-heading','No headings in this file'));
      const usage=line('Add a heading using ');usage.append(el('code','',String.raw`\section{…}`),document.createTextNode('.'));empty.append(usage);
      const go=button('Go to source',null,'project-empty-action');go.textContent='Go to source';
      go.onclick=()=>{if(overlay())show(null,{restore:false});focusSource();};empty.append(go);content.append(empty);return;
    }
    const branch=new Set(entries.map(r=>r.parentIndex)),hidden=new Set();
    for(const e of entries)if(hidden.has(e.parentIndex)||collapsed.has(e.parentIndex))hidden.add(e.index);
    let selected=activeSection(entries,snap.cursor);
    while(selected>=0&&hidden.has(selected))selected=entries[selected].parentIndex??-1;
    const rows=[];
    for(const e of entries){
      if(hidden.has(e.index))continue;
      const key='outline:'+e.index;
      const disclose=()=>{if(collapsed.has(e.index))collapsed.delete(e.index);else collapsed.add(e.index);drawOutline();};
      rows.push({key,parent:e.parentIndex===null?null:'outline:'+e.parentIndex,label:e.label,level:e.level,selected:selected===e.index,
        branch:branch.has(e.index),headingOffset:e.starred?undefined:e.from,
        expanded:!collapsed.has(e.index),title:e.kind+' · '+e.label,disclose,
        action:()=>{if(overlay())show(null,{restore:false});revealHeading(e.from,true);}});
    }
    if(differentTab||!patchVisibleOutline(rows)){
      content.replaceChildren();tree=null;
      attachTree(rows,'Document headings',differentTab?null:focus);
      // The next actual render will refresh reused rows if the source changed.
      // Do not empty all displayed numbers in between animation frames.
      refreshNumbers();content.scrollTop=scroll;
    }
    const note=content.querySelector('.project-outline-limit');
    if(outline.truncated&&!note){const limit=line('Showing the first 1,200 headings.');limit.classList.add('project-outline-limit');content.append(limit);}
    else if(!outline.truncated)note?.remove();
  }
  function draw(){if(mode==='structure')drawOutline();else if(mode==='project')drawProject();}
  const fileTabs=new Map();
  function update(){
    if(!mode)return;
    const snap=getDocument();
    if(mode==='structure'){
      if(lastDoc!==snap.doc||structureTab!==snap.id||!outline)drawOutline();
      else if(lastCursor!==snap.cursor){if(activeSection(outline.rows,lastCursor)!==activeSection(outline.rows,snap.cursor))drawOutline();else lastCursor=snap.cursor;}
    }
    else if(!project){
      const hash=getTabs().map(t=>t.id+':'+t.name+':'+t.active).join('\u0000');if(hash!==lastTabs)drawProject();
    }else{
      const entry=fileTabs.get(snap.id),key=entry?.id===project.id?entry.path:'';
      if(activeKey!==key){activeKey=key;drawProject();}
    }
  }
  return {place,update,show,refreshNumbers,forgetTab(id){
    // Save As may move a tab outside the selected folder or rename it.
    // Do not keep identifying it as its former project file.
    if(fileTabs.delete(id))update();
  }};
}
