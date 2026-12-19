import './problems.css';
import {iconElement} from './icons.js';
import {fillShellMenuRow} from './shell-menu-row.js';
import {sameCompileSnapshot} from './compile-tab-results.js';
import {attachNativeSourceSites,compilerOutput,diagnosticSiteKey,parseBuildDiagnostics,positionForDiagnostic,unmatchedPreviewDiagnostics} from './build-diagnostics.js';
import {instantIssueDelay} from './instant-diagnostics.js';

const make=(tag,attrs={},text=null)=>{
  const el=document.createElement(tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
  if(text!==null)el.textContent=text;return el;
};
const button=(id,label)=>make('button',{type:'button',id},label);
const countText=(n,label)=>n===1?'1 '+label:n+' '+label+'s';
function appendDiagnosticText(element,row){
  const text=String(row.message);
  // A diagnostic may quote its own command even without a verified source
  // span. Highlight that literal, without inventing a site or repeating it.
  const quoted=/^Undefined control sequence:\s*(\\[A-Za-z]+)/i.exec(text)?.[1];
  const command=row.site?.command??row.command??quoted;
  const inline=command&&[...text.matchAll(/\\[A-Za-z]+/g)].find(m=>m[0]===command);
  if(inline)element.append(document.createTextNode(text.slice(0,inline.index)),
    make('code',{class:'problem-command'},command),document.createTextNode(text.slice(inline.index+command.length)));
  else {
    element.append(document.createTextNode(text));
    if(command)element.append(document.createTextNode(': '),make('code',{class:'problem-command'},command));
  }
}

export function initProblems({snapshot,reveal,mark=()=>{},getFocusedSourceLine=()=>null}){
  const builds=new Map();let view='problems',lastRender=null,live={id:null,doc:null,rows:[]},signature=null,warningTimer=null,pendingWarning=null;
  const panel=make('aside',{id:'problems-panel','aria-label':'Diagnostics tool window',hidden:''});
  const header=make('div',{class:'problem-head'}),tabs=make('div',{class:'problem-tabs',role:'tablist','aria-label':'Diagnostics views'});
  const switches={problems:button('problems-view',null),output:button('build-output-view',null)};
  switches.problems.append(make('span',{class:'problem-tab-label'},'Problems'));
  switches.output.append(make('span',{class:'problem-tab-label'},'Build output'));
  const panelCount=make('span',{class:'problem-tab-count','aria-hidden':'true',hidden:''});
  switches.problems.append(panelCount);
  const screens={problems:make('div',{id:'problems-list',class:'problem-scroll',role:'tabpanel','aria-labelledby':switches.problems.id,tabindex:'0'}),
    output:make('div',{id:'build-output',class:'problem-scroll',role:'tabpanel','aria-labelledby':switches.output.id,tabindex:'0'})};
  for(const [key,el] of Object.entries(switches)){
    el.setAttribute('role','tab');el.setAttribute('aria-controls',screens[key].id);el.onclick=()=>select(key);tabs.append(el);
  }
  const close=button('problems-close',null);close.title='Hide tool window (Escape)';close.setAttribute('aria-label','Hide diagnostics tool window');
  close.append(iconElement('close'));close.onclick=()=>setOpen(false,true);
  header.append(tabs,close);panel.append(header,screens.problems,screens.output);
  const sourcePane=document.getElementById('source-pane'),outputPane=document.querySelector('#workspace > .preview-panel');
  // One dock, always a sibling of the visible document scrollport, never a
  // window-spanning overlay. Keep its rows, log and active tab across views.
  function dock(reading=false,focused=null){
    const host=reading?outputPane:sourcePane;
    if(panel.parentNode===host)return;
    host.append(panel);
    if(focused&&panel.contains(focused))focused.focus({preventScroll:true});
  }
  dock();
  const trigger=button('problems-toggle',null),count=make('span',{class:'problem-count',hidden:''});
  const severityIcon=make('span',{class:'problem-severity'});
  severityIcon.append(iconElement('problems'));
  fillShellMenuRow(trigger,{glyph:severityIcon,label:'Problems',badge:count,shortcut:'Alt+6'});
  const neutralTooltip='Problems and build output (Alt+6)';
  trigger.setAttribute('aria-controls',panel.id);trigger.setAttribute('aria-expanded','false');
  trigger.setAttribute('aria-keyshortcuts','Alt+6 Control+Shift+M Meta+Shift+M');
  trigger.onclick=()=>setOpen(panel.hidden,true);
  trigger.title=neutralTooltip;
  let link,compileTools,returnFocus=null;
  function place(){
    let slot=document.getElementById('build-tools-slot');
    if(!slot){
      // A standalone editor without window chrome still has a route to its
      // tools. Do not synthesize a whole status strip for one command.
      slot=make('div',{id:'build-tools-slot'});
      (document.getElementById('it-view-panel')||document.querySelector('.toolbar')).append(slot);
    }
    if(slot.closest('#it-view-panel')){
      trigger.setAttribute('role','menuitemcheckbox');
      trigger.setAttribute('aria-checked',String(!panel.hidden));
      trigger.removeAttribute('aria-expanded');trigger.tabIndex=-1;
    }
    slot.append(trigger);
    compileTools=document.getElementById('it-primary-tools');
    // When a modal build fails the user can jump directly to the IDE window.
    const host=document.querySelector('#compile-dialog .compile-actions');
    if(host&&!link){
      link=button('compile-show-problems','Show in Problems');link.hidden=true;
      link.onclick=()=>{document.getElementById('compile-dialog').close();select('problems');setOpen(true,true);};
      host.append(link);
    }
    paint();
  }
  function select(key){
    view=key;
    for(const [k,el] of Object.entries(switches)){
      const active=k===key;el.tabIndex=active?0:-1;el.setAttribute('aria-selected',String(active));screens[k].hidden=!active;
    }
  }
  select(view);
  const canFocus=node=>!!node?.isConnected&&!node.disabled&&!node.closest('[hidden],[inert]')&&!!node.getClientRects().length;
  function setOpen(open,focus=false){
    if(open&&panel.hidden){
      const active=document.activeElement;
      returnFocus=active===document.body?null:active;
    }
    panel.hidden=!open;
    trigger.setAttribute(trigger.getAttribute('role')==='menuitemcheckbox'?'aria-checked':'aria-expanded',String(open));
    if(open){paint(true);if(focus)switches[view].focus({preventScroll:true});}
    else if(focus){
      const fallback=[trigger,document.getElementById('it-file-toggle'),document.getElementById('it-view-toggle')].find(canFocus);
      (canFocus(returnFocus)?returnFocus:fallback)?.focus({preventScroll:true});
      returnFocus=null;
    }
  }
  tabs.onkeydown=e=>{
    if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
    const target=e.key==='Home'?'problems':e.key==='End'?'output':
      ['ArrowLeft','ArrowRight'].includes(e.key)?(view==='problems'?'output':'problems'):null;
    if(target){e.preventDefault();select(target);switches[target].focus();}
  };
  document.addEventListener('keydown',e=>{
    if(e.defaultPrevented||e.isComposing||e.keyCode===229||document.querySelector('dialog[open]'))return;
    const altShortcut=e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.getModifierState?.('AltGraph')&&e.code==='Digit6';
    const editorShortcut=!e.altKey&&(e.ctrlKey||e.metaKey)&&e.shiftKey&&e.key.toLowerCase()==='m';
    if(altShortcut||editorShortcut){
      e.preventDefault();
      if(!e.repeat&&!showSourceLine(getFocusedSourceLine()))setOpen(panel.hidden,true);
      return;
    }
    if(e.key==='Escape'&&!panel.hidden&&panel.contains(e.target)){
      e.preventDefault();e.stopPropagation();setOpen(false,true);
    }
  });
  const blank=(message,hint=null)=>{
    const el=make('div',{class:'problem-empty'});el.append(make('p',{},message));
    if(hint)el.append(make('small',{},hint));return el;
  };
  function addGroup(fragment,title,rows,origin,showHeading){
    if(!rows.length)return;
    if(showHeading)fragment.append(make('h3',{class:'problem-group'},title));
    for(const row of rows){
      const pos=row.site?.from??(Number.isInteger(row.pos)?row.pos:positionForDiagnostic(origin.doc,row));
      const line=row.line==null?'':row.line+(row.column!=null?':'+row.column:'');
      const location=row.primary?(line?'Ln '+line:''):row.file?(line?row.file+':'+line:row.file):'';
      const el=make(pos==null?'div':'button',{class:'problem-item','data-severity':row.severity,...(pos!=null?{type:'button'}:{})});
      const sym=iconElement(row.severity);sym.setAttribute('class','problem-glyph '+row.severity);el.append(sym);
      const message=make('span',{class:'problem-message'});
      message.append(make('span',{class:'problem-visually-hidden'},row.severity+': '));
      appendDiagnosticText(message,row);
      if(location){
        const where=make('span',{class:'problem-file'+(pos!=null?' problem-source-link':'')},location);
        message.append(document.createTextNode(' '),where);
      }
      el.append(message);
      if(pos!=null){
        if(row.site&&row.severity==='error')el.dataset.pdfErrorLine=String(row.line);
        el.title='Go to '+(location||'source')+(row.alsoInstant?' · Also not rendered by Instant':'');
        el.setAttribute('aria-description',row.line!=null?'Go to source line '+row.line+(row.column!=null?', column '+row.column:''):'Go to source');
        if(row.alsoInstant)message.append(make('span',{class:'problem-visually-hidden'},' Also not rendered by Instant.'));
        el.onclick=()=>{const current=snapshot();if(!sameCompileSnapshot(origin,current)){paint(true);return;}reveal(pos);};
      }
      fragment.append(el);
    }
  }
  function paint(force=false){
    const src=snapshot(),rec=builds.get(src.id),current=rec&&sameCompileSnapshot(rec.snapshot,src),
      liveRows=(live.id===src.id&&live.doc===src.doc)?live.rows:[],buildRows=current?rec.rows:[];
    const previewRows=unmatchedPreviewDiagnostics(liveRows,buildRows,src.doc,rec?.output);
    const instantKeys=new Set(liveRows.filter(row=>row.site).map(row=>diagnosticSiteKey(row.site)));
    const total=previewRows.length+buildRows.length;
    const errors=buildRows.filter(r=>r.severity==='error').length,warnings=total-errors;
    const state=!rec?'none':!current?'stale':rec.phase;
    if(link)link.hidden=state!=='failed';
    count.hidden=total===0;count.textContent=total?String(total):'';
    const details=[errors?countText(errors,'error'):'',warnings?countText(warnings,'warning'):''].filter(Boolean).join(', ');
    trigger.setAttribute('aria-label',details?'Problems, '+details:'Problems');
    trigger.title=details?details+' (Alt+6)':neutralTooltip;
    const severity=errors?'error':warnings?'warning':'';
    if(trigger.dataset.severity!==severity){
      trigger.dataset.severity=severity;
      severityIcon.replaceChildren(iconElement(severity||'problems'));
    }
    // Keep a confirmed build error on the existing Compile control, never
    // shift file tabs for an alert or mark a Live capability limit red.
    if(compileTools){
      compileTools.toggleAttribute('data-build-error',!!errors);
      const previous=compileTools.dataset.buildErrorCount;
      if(errors&&previous!==String(errors))compileTools.dataset.buildErrorCount=String(errors);
      if(!errors&&previous!==undefined)delete compileTools.dataset.buildErrorCount;
    }
    mark(buildRows.flatMap(row=>row.site?[row.site]:[]),
      previewRows.flatMap(row=>row.code==='instant-control'&&row.site?[row.site]:[]));
    if(panel.hidden)return;
    panelCount.hidden=!total;
    panelCount.textContent=total?String(total):'';
    if(details)switches.problems.setAttribute('aria-description',details);
    else switches.problems.removeAttribute('aria-description');
    if(!force&&lastRender?.id===src.id&&lastRender?.doc===src.doc&&lastRender?.name===src.name&&lastRender?.sig===signature&&lastRender?.rec===rec&&lastRender?.state===state)return;
    lastRender={id:src.id,doc:src.doc,name:src.name,sig:signature,rec,state};
    panel.setAttribute('aria-label',src.name?'Diagnostics: '+src.name:'Diagnostics tool window');
    const body=document.createDocumentFragment(),raw=document.createDocumentFragment();
    if(state==='stale')body.append(blank('Source or attachments changed since the last build.','Rebuild to refresh PDF diagnostics.'));
    if(state==='building')body.append(blank('Building PDF…'));
    if(state==='cancelled')body.append(blank('Build stopped.'));
    if(state==='superseded')body.append(blank('Build result is out of date.','Rebuild to refresh PDF diagnostics.'));
    const mixed=buildRows.length>0&&previewRows.length>0;
    if(buildRows.length)addGroup(body,'PDF build',buildRows.map(row=>row.site&&instantKeys.has(diagnosticSiteKey(row.site))?{...row,alsoInstant:true}:row),rec.snapshot,mixed);
    if(rec?.truncated&&current)body.append(blank('Additional messages are available in Build output.'));
    addGroup(body,'Instant',previewRows,src,mixed);
    if(!body.childNodes.length){
      if(state==='none')body.append(blank('No preview problems.'));
      else if(state==='ready')body.append(blank('No problems reported.'));
      else body.append(blank('No diagnostics reported.'));
    }
    if(rec?.output){
      if(!current)raw.append(blank('Output from an earlier version of this document.'));
      raw.append(make('pre',{class:'problem-output-log'},rec.output));
    }else{
      const message={none:'No build output yet.',building:'Waiting for the compiler…',cancelled:'Build stopped.',superseded:'No output for this version.',stale:'No output from the previous build.'};
      raw.append(blank(message[state]??'The compiler returned no output.'));
    }
    screens.problems.replaceChildren(body);screens.output.replaceChildren(raw);
  }
  function update(snapshotId,doc,issues){
    // Strip model details: the instant renderer identifies a source block;
    // it does not produce authoritative full-TeX diagnostics.
    const rows=(issues||[]).filter(i=>Number.isSafeInteger(i.from)&&i.from>=0&&i.from<=doc.length).map(i=>({
      severity:'warning',code:i.code,message:String(i.message),command:i.command,site:i.site,primary:true,line:doc.lineAt(i.site?.from??i.from).number,pos:i.from,
    }));
    const next=JSON.stringify(rows);
    // Native errors clear as soon as the underlying snapshot changes. Only
    // settle new Instant limitations after a brief pause in edits.
    if(!rows.length||(live.id===snapshotId&&signature===next)){
      clearTimeout(warningTimer);pendingWarning=null;
      live={id:snapshotId,doc,rows};signature=next;paint();return;
    }
    if(pendingWarning?.id!==snapshotId||pendingWarning?.doc!==doc||pendingWarning?.signature!==next){
      clearTimeout(warningTimer);const waiting={id:snapshotId,doc,signature:next};pendingWarning=waiting;
      warningTimer=setTimeout(()=>{
        if(pendingWarning!==waiting)return;
        pendingWarning=null;
        const src=snapshot();if(src.id!==snapshotId||src.doc!==doc)return;
        live={id:snapshotId,doc,rows};signature=next;paint();
      },instantIssueDelay);
    }
    paint();
  }
  function onBuild({snapshot:source,id,phase,output=''}){
    const rec=builds.get(source.id);
    if(phase!=='building'&&(rec?.id!==id||rec.phase!=='building'))return;
    const raw=compilerOutput(output);
    const parsed=phase==='ready'||phase==='failed'?parseBuildDiagnostics(raw,{failed:phase==='failed'}):{rows:[],truncated:false};
    const rows=phase==='failed'?attachNativeSourceSites(parsed.rows,source.doc,raw):parsed.rows;
    builds.delete(source.id);builds.set(source.id,{id,snapshot:source,phase,output:raw,...parsed,rows});
    if(builds.size>8)builds.delete(builds.keys().next().value);
    const active=snapshot();
    // Inactive completions must not tear down the focused diagnostics row or
    // selected output text in the active document; paint it on the next visit.
    if(source.id!==active.id)return;
    // A build result updates state/markers, never editor layout. The drawer
    // opens only from an explicit Problems action.
    paint(true);
    return {inlineError:rows.some(row=>row.site&&row.severity==='error')};
  }
  function nativeDiagnostic(site){
    if(!site)return null;
    const src=snapshot(),rec=builds.get(src.id),key=diagnosticSiteKey(site);
    return rec&&sameCompileSnapshot(rec.snapshot,src)?rec.rows.find(row=>diagnosticSiteKey(row.site)===key)??null:null;
  }
  function showSourceLine(line){
    if(!Number.isInteger(line))return false;
    const src=snapshot(),rec=builds.get(src.id);
    if(!rec||!sameCompileSnapshot(rec.snapshot,src)||!rec.rows.some(row=>row.site&&row.severity==='error'&&row.line===line))return false;
    select('problems');setOpen(true);
    const port=screens.problems,row=port.querySelector(`[data-pdf-error-line="${line}"]`);
    if(row){
      row.focus({preventScroll:true});
      const bounds=port.getBoundingClientRect(),target=row.getBoundingClientRect();
      // Scroll only the diagnostics list, never the source scrollport.
      if(target.top<bounds.top)port.scrollTop+=target.top-bounds.top;
      else if(target.bottom>bounds.bottom)port.scrollTop+=target.bottom-bounds.bottom;
    }else switches.problems.focus({preventScroll:true});
    return true;
  }
  return {place,dock,update,onBuild,nativeDiagnostic,showSourceLine,show:()=>{select('problems');setOpen(true,true);}};
}
