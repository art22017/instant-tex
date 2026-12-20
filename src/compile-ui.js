import {askDecision} from './decision.js';
import './compile.css';
import {mountOutputPane} from './output-pane.js';
import {mountBuildFeedback} from './build-feedback.js';
import {icon} from './icons.js';
import {CompileTabResults,copyCompileSnapshot,sameCompileSnapshot} from './compile-tab-results.js';
import {formatCompileFailure} from './compile-diagnostic.js';
import {pdfViewPayload} from './pdf-title.js';

// Local compilation and accepted per-document artifacts. The pageless live
// preview stays mounted and independent of the opt-in PDF reader.
const native=window.__TAURI__?.core?.invoke;
const defaultInvoke=native&&((command,value=null)=>native('dispatch',{command,value}));
const compilerNames={tectonic:'Tectonic',pdflatex:'pdfLaTeX',xelatex:'XeLaTeX',lualatex:'LuaLaTeX'};
const errorText=e=>e instanceof Error?e.message:String(e);
const bytesLabel=n=>n<1024?`${n} B`:`${(n/1024).toLocaleString('en-US',{maximumFractionDigits:1})} KiB`;

export function initCompilePane({openCompilerSettings=null,getSnapshot,getTabSnapshot,getCursorLine=()=>0,revealSourceLine=()=>{},ensureOutputVisible=()=>{},isEditorComposing=()=>false,notify=()=>{},onBuild=()=>{},invoke=defaultInvoke}){
  const trigger=document.getElementById('compile-open'),description=document.getElementById('export-tex-description');
  const offlineTrigger=document.getElementById('compile-offline');
  const exportSave=document.getElementById('export-compiled-pdf'),downloadTrigger=document.getElementById('compile-download');
  const dialog=document.createElement('dialog');dialog.id='compile-dialog';dialog.setAttribute('aria-labelledby','compile-title');dialog.setAttribute('aria-describedby','compile-offline-help');
  dialog.innerHTML=`<header class="compile-heading"><h2 id="compile-title" tabindex="-1" autofocus>PDF build details</h2><button type="button" class="compile-close" title="Close (Esc)" aria-label="Close PDF build details">${icon('close')}</button></header>
    <section class="compile-card" aria-label="PDF compilation">
      <div class="compile-details-view">
        <p id="compile-offline-help">Compile PDF and <kbd>F5</kbd> always run offline.</p>
        <p class="compile-engine" role="status" aria-atomic="true"></p>
        <p class="compile-command-note" role="status" hidden></p>
        <section class="compile-build-context" aria-label="Current PDF build" hidden>
          <p id="compile-document" class="compile-document">${icon('pdf')}<span class="compile-name"></span></p>
          <p class="compile-state" role="status" aria-live="polite" tabindex="-1"></p>
          <p class="compile-background" role="status" hidden>Another tab is still building.</p>
          <div class="compile-actions"><button class="compile-save" type="button" hidden>Save PDF…</button><button class="compile-view" type="button" hidden>View PDF</button><button class="compile-run" type="button" hidden>Retry compilation</button><button class="compile-stop" type="button" hidden>Stop</button></div>
          <details class="compile-details" hidden><summary class="pdf-disclosure">${icon('chevron')}<span>Build log</span></summary><pre></pre></details>
        </section>
        <footer class="compile-permission-footer">
          <button class="compile-done" type="button">Done</button>
          <button class="compile-configure" type="button" data-ui-action="primary" aria-haspopup="dialog" aria-controls="settings-dialog" hidden>Choose compiler…</button>
          <button class="compile-offer" type="button" hidden>Compile with downloads…</button>
        </footer>
      </div>
      <div class="compile-confirm-view" hidden>
        <p id="compile-confirm-file">For one build of <strong></strong>.</p>
        <p id="compile-confirm-help">The TeX package server can see requested package names. Instant TeX does not send your document.</p>
        <p class="compile-confirm-status" role="status" aria-atomic="true"></p>
        <footer class="compile-permission-footer">
          <button class="compile-deny" type="button">Cancel</button>
          <button class="compile-consented-run" type="button" data-ui-action="primary" disabled>Download and compile</button>
        </footer>
      </div>
    </section>`;
  document.body.append(dialog);
  const get=s=>dialog.querySelector(s),card=get('.compile-card'),close=get('.compile-close'),
    run=get('.compile-run'),consentedRun=get('.compile-consented-run'),buildContext=get('.compile-build-context'),stop=get('.compile-stop'),save=get('.compile-save'),view=get('.compile-view'),status=get('.compile-state'),
    background=get('.compile-background'),engine=get('.compile-engine'),commandNote=get('.compile-command-note'),
    documentName=get('.compile-name'),title=get('#compile-title'),
    detailsView=get('.compile-details-view'),confirmView=get('.compile-confirm-view'),confirmName=get('#compile-confirm-file strong'),
    confirmStatus=get('.compile-confirm-status'),offer=get('.compile-offer'),configure=get('.compile-configure'),
    details=get('.compile-details'),log=get('pre');
  const states=new CompileTabResults(),feedback=mountBuildFeedback();
  let output=null,available=false,checked=false,checking=null,shortcutPending=false,job=null,tab=getSnapshot().id;
  let saving=false,previousLog=null,viewMode='details',consent=null,dialogOwner=null;
  let engineEpoch=0,engineName='Tectonic',engineReason='',packageDownloads=false;
  const snapshot=()=>copyCompileSnapshot(getSnapshot());
  const inScope=s=>sameCompileSnapshot(s,getSnapshot());
  const activeArtifact=()=>states.ready(getSnapshot());
  function paint(){
    const source=getSnapshot(),record=states.get(source.id),artifact=states.ready(source);
    const filename=source.name||'Current document';
    if(documentName.textContent!==filename)documentName.textContent=filename;
    const ownJob=job&&job.pending.snapshot.id===source.id,ready=!!artifact;
    const blocked=!available||!!checking||!!job||!source.doc.length;
    if(viewMode==='downloads'){
      const problem=!consent||!inScope(consent)?'The document changed. Close this and start again.':
        !invoke?'Open the desktop app to compile a PDF.':
        checking?'Checking for the PDF engine…':
        !available?engine.textContent:
        !packageDownloads?engineName+' uses local packages only.':
        !source.doc.length?'Add some LaTeX before compiling.':
        job?'A PDF build is already running.':'F5 still runs offline.';
      if(confirmStatus.textContent!==problem)confirmStatus.textContent=problem;
      consentedRun.disabled=blocked||!packageDownloads||!invoke||!inScope(consent);
    }
    configure.hidden=!openCompilerSettings||!checked||!!checking||available||!!job;
    if(downloadTrigger)downloadTrigger.hidden=!packageDownloads;
    offer.hidden=!record?.needsPackages||!packageDownloads;
    run.hidden=record?.outputReason!=='failed'||(record.needsPackages&&packageDownloads);run.disabled=blocked;
    buildContext.hidden=!ready&&!job&&!record?.message;
    stop.hidden=!ownJob;stop.disabled=!!job?.cancelPending||!!job?.accepting;
    view.hidden=save.hidden=!ready;save.disabled=saving;
    if(offlineTrigger)offlineTrigger.disabled=!invoke||!!job||!source.doc.length;
    if(exportSave){exportSave.hidden=!ready;exportSave.disabled=saving;}
    background.hidden=!job||ownJob;
    dialog.classList.toggle('has-pdf-result',ready);
    if(trigger){const busy=ownJob?'here':job?'other':'';if(trigger.dataset.pdfBusy!==busy)trigger.dataset.pdfBusy=busy;trigger.dataset.pdfState=ownJob?'running':ready?'ready':'';trigger.title=ownJob?'Compiling the PDF in the background':ready?'Details for the built PDF':'Engine and build status';}
    const note=ownJob?'Building in the background':ready?'PDF ready to view or save':'Engine and build status';
    if(description&&description.textContent!==note)description.textContent=note;
    const text=record?.message||'';if(status.textContent!==text)status.textContent=text;
    const value=record?.log||'',expanded=!!record?.expanded;
    if(!previousLog||previousLog.id!==source.id||previousLog.value!==value||previousLog.expanded!==expanded){
      log.textContent=value;details.hidden=!value;details.open=!!value&&expanded;previousLog={id:source.id,value,expanded};
    }
    output?.paint();
  }
  function announceBuild(id,kind,label,speech,recovery=null){
    if(!dialog.open&&getSnapshot().id===id)feedback.show({id,kind,label,speech,recovery,visible:!output?.isPdf()});
  }
  function engineStatus(text,unavailable=false){
    engine.toggleAttribute('data-unavailable',unavailable);
    if(engine.textContent!==text)engine.textContent=text;
  }
  function checkEngine(){
    if(checking)return checking;
    if(!invoke){engineStatus('Use the desktop app to build a PDF. The Instant view works here without a compiler.',true);return Promise.resolve(false);}
    engineStatus('Checking for the PDF engine…');
    const epoch=engineEpoch;checking=(async()=>{
      try{
        const info=await invoke('tex-info');if(epoch!==engineEpoch)return false;
        available=info?.available===true;
        // Untagged hosts before compiler selection always meant Tectonic.
        const kind=info?.kind||'tectonic';engineName=compilerNames[kind]||'LaTeX compiler';
        packageDownloads=available&&kind==='tectonic'&&info?.allowDownloads!==false;
        const origin=info?.source==='bundled'?'bundled':info?.source==='custom'?'custom path':'system';
        const missing=info?.reason||engineName+' not found.';
        engineReason=available?'':info?.reason||missing+' Select a local engine in Compiler settings.';
        engineStatus(available?`Engine: ${engineName} (${origin})`+(kind==='tectonic'?'':' · Local packages only'):missing,!available);
      }catch(e){if(epoch!==engineEpoch)return false;available=false;packageDownloads=false;engineReason=`Could not check the compiler: ${errorText(e)}`;engineStatus(engineReason,true);}
      return available;
    })().finally(()=>{if(epoch===engineEpoch){checking=null;checked=true;paint();}});
    paint();return checking;
  }
  function chooseView(next){
    const confirm=next==='downloads';
    viewMode=next;consent=confirm?snapshot():null;
    detailsView.hidden=confirm;confirmView.hidden=!confirm;
    title.textContent=confirm?'Download TeX packages?':'PDF build details';
    close.setAttribute('aria-label',confirm?'Cancel package downloads':'Close PDF build details');
    dialog.setAttribute('aria-describedby',confirm?'compile-confirm-file compile-confirm-help':'compile-offline-help');
    if(consent)confirmName.textContent=consent.name||'the current document';
    commandNote.hidden=true;
    paint();
  }
  function open(next='details'){
    if(dialog.open||document.querySelector('dialog[open]'))return;
    feedback.dismiss();
    dialogOwner=document.activeElement;refresh();chooseView(next);
    dialog.showModal();dialog.scrollTop=0;
    title.focus({preventScroll:true});
    if(!job)void checkEngine();
  }
  const openDownloads=()=>{if(packageDownloads)open('downloads');};
  // Keep the Instant editing path compiler-free. Opening Build & export is a
  // request to inspect its local capabilities, not permission to build.
  const exportPanel=document.getElementById('export-options');
  if(exportPanel)new MutationObserver(()=>{
    if(!exportPanel.hidden&&!checking&&!job)void checkEngine();
  }).observe(exportPanel,{attributes:true,attributeFilter:['hidden']});
  document.addEventListener('instant-compiler-changed',()=>{
    ++engineEpoch;checking=null;checked=false;available=false;packageDownloads=false;
    states.compilerChanged();consent=null;feedback.reset();
    if(dialog.open&&viewMode==='downloads')closeDialog();
    paint();void checkEngine();
  });
  function closeDialog(){
    consent=null;dialog.close();
  }
  if(trigger)trigger.addEventListener('click',()=>open());
  downloadTrigger?.addEventListener('click',openDownloads);
  close.onclick=get('.compile-done').onclick=get('.compile-deny').onclick=closeDialog;
  configure.onclick=()=>{
    if(!dialog.open||viewMode!=='details'||configure.hidden||!openCompilerSettings)return;
    const id=getSnapshot().id,owner=dialogOwner,pdfOwner=owner?.closest('#workspace-pdf');closeDialog();
    // Replace, rather than stack, the two dialogs. Keep the original desktop
    // opener as their common return point and recheck the selected engine.
    openCompilerSettings(async()=>{
      if(getSnapshot().id!==id||document.querySelector('dialog[open]'))return;
      // Fixing the first unbuilt PDF can remove its empty-state Details button.
      // Give the returning dialog a visible keyboard home in that same pane.
      if(pdfOwner?.getClientRects().length&&!owner.getClientRects().length)pdfOwner.focus({preventScroll:true});
      open();await checkEngine();
      if(dialog.open&&viewMode==='details'&&document.activeElement===title&&!configure.hidden)configure.focus({preventScroll:true});
    });
  };
  offer.onclick=()=>{
    if(!dialog.open||viewMode!=='details'||!packageDownloads)return;
    chooseView('downloads');dialog.scrollTop=0;title.focus({preventScroll:true});
  };
  dialog.addEventListener('cancel',()=>{consent=null;});
  dialog.addEventListener('close',()=>{if(dialog.open)return;chooseView('details');});

  async function cancel(){
    const current=job;if(!current||current.cancelPending||current.accepting||!invoke||current.pending.snapshot.id!==getSnapshot().id)return;
    if(dialog.open&&document.activeElement===stop)status.focus({preventScroll:true});
    current.cancelPending=true;paint();
    try{await invoke('tex-cancel',{id:current.pending.id});}
    catch(e){if(job===current){current.cancelPending=false;states.note(current.pending.snapshot.id,errorText(e));paint();}}
  }
  stop.onclick=cancel;
  const trustedDrafts=new Set();
  let checkingTrust=false;
  async function build(s,allowDownloads,{moveFocus=false}={}){
    if(!invoke||job||!available||(allowDownloads&&!packageDownloads)||!s.id||!s.doc.length||!inScope(s))return;
    let luaScope=null,trustLua=false;
    if(engineName===compilerNames.lualatex){
      if(checkingTrust)return;
      checkingTrust=true;
      try{
        const scope=await invoke('tex-lua-scope');
        if(!scope||!inScope(s)||job||!available||engineName!==compilerNames.lualatex)return;
        luaScope={folder:scope.folder??null};
        const folder=scope.folder?.replace(/^\\\\\?\\(?=[A-Za-z]:)/,'');
        if(!scope.trusted && (folder||!trustedDrafts.has(s.id))){
          if(dialog.open)dialog.close();
          const answer=await askDecision({
            title:folder?'Trust this folder for LuaLaTeX?':'Trust this draft for LuaLaTeX?',
            save:folder?'Trust folder and build':'Trust draft and build',
            body:(folder?'All documents in this folder will build without asking again. ':'This applies until you close this draft. ')+
              'Lua code in documents and packages can access local files.',
            files:[folder||s.name]});
          if(answer!=='save'||job||!available||engineName!==compilerNames.lualatex||!inScope(s))return;
          if(!folder)trustedDrafts.add(s.id);
        }
        trustLua=!scope.trusted;
      }catch(e){announceBuild(s.id,'engine','Cannot check folder trust',errorText(e));return;}
      finally{checkingTrust=false;}
    }
    const id=crypto.randomUUID(),previous=states.ready(s);commandNote.hidden=true;
    const pending=states.start(id,s,allowDownloads?'Building PDF. The first run may take a few minutes…':'Building PDF from the local package cache…');
    const running={pending,cancelPending:false,accepting:false,engineName,packageDownloads};job=running;
    let published=false,receipt=null;
    const report=(phase,output='')=>onBuild({snapshot:s,id,phase,output});
    report('building');
    function finishCancellation(){
      if(states.fail(pending,'Build stopped.','',false,'cancelled')){
        report('cancelled');announceBuild(s.id,'cancelled','Build stopped','Build stopped.');
      }
    }
    // An unchanged background tab may keep its result; a closed tab or an
    // edited snapshot must not evict a current PDF from another document.
    function sameOrigin(){
      const active=getSnapshot(),origin=active.id===s.id?active:getTabSnapshot(s.id);
      if(origin)states.visit(origin);
      return job===running&&states.get(s.id)?.pending===pending&&sameCompileSnapshot(s,origin);
    }
    announceBuild(s.id,'building','Building PDF…','Building PDF in the background.');paint();
    if(moveFocus&&dialog.open&&!stop.hidden)stop.focus({preventScroll:true});
    try{
      const result=await invoke('tex-build',{id,text:s.doc.toString(),assets:s.assets,allowDownloads,...(luaScope?{luaScope,trustLua}:{}),...(previous?{replacesId:previous.id}:{})});
      if(result?.id!==id||typeof result.acceptToken!=='string'||!result.acceptToken)
        throw new Error('The build result does not match the requested document.');
      receipt={id,acceptToken:result.acceptToken};
      if(!sameOrigin()){
        states.fail(pending,'The document or its attachments changed. Rebuild to update the PDF.','',false,'changed');
        announceBuild(s.id,'stale','Source changed','The document changed during the build. Press F5 to rebuild.');
        return;
      }
      if(running.cancelPending){
        finishCancellation();
        return;
      }
      if(dialog.open&&document.activeElement===stop)status.focus({preventScroll:true});
      running.accepting=true;paint();
      const accepted=await invoke('tex-accept',receipt);
      receipt=null;
      states.evict(Array.isArray(accepted?.evictedIds)?accepted.evictedIds:[]);
      if(sameOrigin())published=states.finish(pending,{id,sourceSync:result.sourceSync===true},`PDF ready: ${bytesLabel(result.bytes)} · ${(result.elapsedMs/1000).toLocaleString('en-US',{maximumFractionDigits:1})} s.`,result.log);
      if(published)report('ready',result.log);
      if(published)announceBuild(s.id,'ready',null,'PDF ready.');
      else announceBuild(s.id,'stale','Source changed','The document changed during the build. Press F5 to rebuild.');
    }catch(e){
      if(!sameOrigin())return;
      // Only a confirmed native stop from our explicit cancellation is not an
      // error. The real compiler can fail just as the user requests a stop.
      if(running.cancelPending&&errorText(e)==='Build stopped.'){finishCancellation();return;}
      const failure=formatCompileFailure(e,allowDownloads,{engineName:running.engineName,packageDownloads:running.packageDownloads});
      if(states.fail(pending,failure.title,failure.journal,!!failure.needsPackages,'failed')){
        const markers=report('failed',errorText(e));
        // Keep the offending word and its jump target unobstructed.
        const reviewing=markers?.inlineError||document.getElementById('problems-panel')?.hidden===false;
        const recovery=reviewing?null:{name:'Build details…',run:()=>open()};
        announceBuild(s.id,'failed',reviewing?null:running.engineName+' could not build this PDF',
          failure.needsPackages?failure.toast:failure.title||failure.toast,recovery);
      }
    }finally{
      // Explicitly release provisional bytes even if the originating tab went
      // away; a lost IPC acknowledgement is bounded by the next native build.
      if(receipt)try{await invoke('tex-discard',receipt);}catch{/* nothing published by discard */}
      // Only a still-pending UI record accepts this terminal event; accepted
      // results/failures must not be overwritten when finally runs.
      report('superseded');feedback.finish(s.id);
      states.abandon(pending);
      if(job===running)job=null;paint();
      if(moveFocus&&inScope(s)&&dialog.open&&viewMode==='details'&&[run,stop,status,document.body].includes(document.activeElement)){
        (published&&!save.hidden&&!save.disabled?save:title).focus({preventScroll:true});
      }
    }
  }
  if(offlineTrigger)offlineTrigger.onclick=()=>void buildLocal();
  run.onclick=()=>build(snapshot(),false,{moveFocus:document.activeElement===run});
  consentedRun.onclick=()=>{
    const accepted=consent;
    if(!dialog.open||viewMode!=='downloads'||consentedRun.disabled||!inScope(accepted))return;
    // Bind this permission to the shown document and consume it before dispatch.
    closeDialog();void build(accepted,true);
  };
  async function saveResult(){
    const selected=activeArtifact();if(!invoke||!selected||saving)return;saving=true;paint();
    const tab=selected.snapshot.id;
    try{
      const path=await invoke('tex-save',{id:selected.id,name:getSnapshot().name||selected.snapshot.name});
      if(path&&states.get(tab)?.result===selected){states.note(tab,`PDF saved: ${path}`,states.get(tab).log);announceBuild(tab,'saved',null,'PDF saved.');}
    }catch(e){if(states.get(tab)?.result===selected)states.note(tab,`Could not save PDF: ${errorText(e)}`,states.get(tab).log);}
    finally{saving=false;paint();}
  }
  save.onclick=()=>{if(dialog.open)void saveResult();};
  if(exportSave)exportSave.onclick=()=>{if(!exportSave.hidden)void saveResult();};
  function sourceOptions(selected,isCurrent){
    const current=()=>selected===activeArtifact()&&isCurrent();
    return {available:selected.sourceSync,line:getCursorLine,
      forward:line=>current()?invoke('tex-forward',{id:selected.id,line}):null,
      inverse:(page,x,y)=>current()?invoke('tex-inverse',{id:selected.id,page,x,y}):null,
      reveal:line=>{if(!current())return;requestAnimationFrame(()=>{
        if(selected===activeArtifact()&&!document.querySelector('dialog[open]'))revealSourceLine(line);
      });}};
  }
  async function loadReader(selected,stage,onClose,zoom,stillWanted,dock){
    const name=getSnapshot().name||selected.snapshot.name;
    const [module,response]=await Promise.all([import('./compile-preview.js'),invoke('tex-preview',{id:selected.id,name})]);
    if(!stillWanted()||!stage.isConnected||stage.hidden)return null;
    return module.mountPdfPreview(stage,{...pdfViewPayload(response,name),zoom,onClose,dock,
      sourceSync:sourceOptions(selected,()=>stillWanted()&&!document.querySelector('dialog[open]'))});
  }
  // Build details never owns a reader. An explicit View PDF opens the
  // same reader as the PDF tab; a successful build never changes modes.
  view.onclick=()=>{if(dialog.open&&activeArtifact()){dialog.close();output?.showPdf();}};
  document.addEventListener('keydown',event=>{
    if(event.key!=='F5'||!event.shiftKey||event.ctrlKey||event.metaKey||event.altKey||event.defaultPrevented||
       event.repeat||event.isComposing||event.keyCode===229||isEditorComposing())return;
    if(!event.target?.closest?.('#editor,#compile-dialog,#workspace-pdf,#preview-scroll,#it-output-slot,#it-output-actions'))return;
    event.preventDefault();
    if(dialog.open&&viewMode==='downloads')return;
    const selected=activeArtifact();
    if(!selected){
      const speech='Press F5 to compile this document before locating its cursor in the PDF.';
      if(dialog.open){commandNote.hidden=false;commandNote.textContent=speech;}
      else announceBuild(getSnapshot().id,'unbuilt','Compile PDF first',speech);
      return;
    }
    const fromOptions=dialog.open;
    if(fromOptions)dialog.close();
    if(!document.querySelector('dialog[open]'))output?.locate(getCursorLine(),fromOptions);
  });
  async function buildLocal(){
    if(shortcutPending||isEditorComposing())return;
    const selected=snapshot(),activeDialog=document.querySelector('dialog[open]');
    if(activeDialog&&activeDialog!==dialog)return;
    if(!invoke){announceBuild(selected.id,'desktop','Desktop build required','Open the desktop app to compile a PDF. The Instant view is available here.');return;}
    if(!selected.id||!selected.doc.length){announceBuild(selected.id,'empty','Source is empty','Write a LaTeX document before building its PDF.');return;}
    if(job){if(job.pending.snapshot.id!==selected.id)announceBuild(selected.id,'busy','Build in progress','Another document is building.');return;}
    shortcutPending=true;
    try{
      if(available||await checkEngine()){
        const currentDialog=document.querySelector('dialog[open]');
        if((!currentDialog||currentDialog===activeDialog)&&inScope(selected)&&!job)void build(selected,false);
      }else if(!dialog.open&&inScope(selected)){
        announceBuild(selected.id,'engine',engineName+' unavailable',engineReason||'Choose an installed compiler.',
          openCompilerSettings?{name:'Choose compiler…',run:()=>openCompilerSettings()}:null);
      }
    }finally{shortcutPending=false;}
  }
  document.addEventListener('keydown',event=>{
    if(event.key!=='F5'||event.ctrlKey||event.metaKey||event.altKey||event.shiftKey)return;
    const handled=event.defaultPrevented;event.preventDefault();
    if(handled||event.repeat||event.isComposing||event.keyCode===229||isEditorComposing())return;
    const activeDialog=document.querySelector('dialog[open]');
    // F5 is an explicit offline alternative even from the confirmation.
    if(activeDialog===dialog&&viewMode==='downloads'){closeDialog();void buildLocal();return;}
    const fromEditing=event.target?.closest?.('#editor,#preview-scroll,#workspace-pdf,#it-output-slot,#it-output-actions');
    if(activeDialog?(activeDialog!==dialog||!card.contains(event.target)):!fromEditing)return;
    void buildLocal();
  });
  function refresh(){
    const current=getSnapshot();
    if(current.id!==tab){tab=current.id;feedback.reset();if(dialog.open)closeDialog();}
    if(states.visit(current))feedback.dismiss();
    paint();
  }
  output=mountOutputPane({getState:()=>{
    const source=getSnapshot();return {source,record:states.get(source.id),artifact:states.ready(source),
      ownJob:!!job&&job.pending.snapshot.id===source.id,otherJob:!!job&&job.pending.snapshot.id!==source.id,native:!!invoke,available,checked,checking:!!checking,engineName,engineReason,packageDownloads};
  },loadReader,buildLocal,openSettings:open,openDownloads,checkEngine,saveCurrent:()=>{if(output?.isPdf())void saveResult();},ensureVisible:ensureOutputVisible,onMode:mode=>{if(mode==='pdf')feedback.dismiss();}});
  paint();return {refresh,buildLocal,focusOutput:()=>output?.focus(),mountChrome:(slot,instantZoom,feedbackSlot)=>{
    output?.mountChrome(slot,instantZoom);feedback.mount(feedbackSlot);
  }};
}
