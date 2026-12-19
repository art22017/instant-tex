import './output-pane.css';
import {mountOutputControls} from './output-controls.js';
import {settleInk} from './workbench-motion.js';
const node=(tag,attrs={},text='')=>{const el=document.createElement(tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);if(text)el.textContent=text;return el;};
const put=(el,text)=>{if(el.textContent!==text)el.textContent=text;};
export function mountOutputPane({getState,loadReader,buildLocal,openSettings,openDownloads,checkEngine,saveCurrent,ensureVisible,onMode=()=>{}}){
  const live=document.getElementById('preview-scroll'),section=live?.closest('.preview-panel');
  if(!section)return null;
  const tabs=node('div',{id:'output-tabs',class:'output-tabs',role:'tablist','aria-label':'Document output'});
  const liveTab=node('button',{id:'output-live-tab',type:'button',role:'tab','aria-controls':'preview-scroll'},'Instant');
  const pdfTab=node('button',{id:'output-compiled-tab',type:'button',role:'tab','aria-controls':'workspace-pdf'},'PDF');
  liveTab.title='Continuous, pageless typesetting as you write. No PDF compilation needed.';pdfTab.title='Paginated output from your last explicit LaTeX compilation.';
  const readyDescription=node('span',{id:'workspace-pdf-ready-description',hidden:''},'A compiled PDF is available for this version.');
  const outdatedDescription=node('span',{id:'workspace-pdf-outdated-description',hidden:''},'No current PDF. The source changed; recompile to see matching pages.');
  section.append(readyDescription,outdatedDescription);
  const pdfHint=pdfTab.title;
  tabs.append(liveTab,pdfTab);
  live.setAttribute('role','tabpanel');live.setAttribute('aria-labelledby',liveTab.id);
  const panel=node('section',{id:'workspace-pdf',role:'tabpanel','aria-labelledby':pdfTab.id,tabindex:'0',hidden:''});
  const empty=node('div',{class:'pdf-empty'}),title=node('h3'),message=node('p',{role:'status'}),actions=node('div',{class:'pdf-empty-actions'});
  const action=node('button',{type:'button',class:'pdf-state-action'}),detail=node('button',{type:'button',class:'pdf-state-options','aria-haspopup':'dialog','aria-controls':'compile-dialog'},'PDF build details…');
  actions.append(action,detail);empty.append(title,message,actions);
  const stage=node('div',{id:'workspace-pdf-reader',hidden:''});
  panel.append(empty,stage);live.after(panel);
  const pdfPaging=node('div',{class:'docked-pdf-paging'}),pdfTools=node('div',{class:'docked-pdf-actions',hidden:''});
  const zoom=node('select',{id:'workspace-pdf-zoom','aria-label':'PDF zoom',title:'PDF zoom',hidden:''});
  [['fit','Fit width'],['1','100%'],['1.25','125%'],['1.5','150%'],['2','200%']].forEach(([value,text])=>zoom.append(node('option',{value},text)));zoom.options[0].setAttribute('aria-label','Fit page width');zoom.options[0].title='Fit page width';
  const controls=mountOutputControls({tabs,liveTab,pdfTab,pdfPaging,pdfActions:pdfTools,pdfZoom:zoom});
  const modes=new Map(),positions=new Map();let mode='live',lastTab=null,viewer=null,seen=null,pending=null,rejected=null,error='',version=0,requestedLine=null;
  function drop(){
    ++version;
    const pos=viewer?.capture?.();
    if(seen&&pos){positions.delete(seen);positions.set(seen,pos);while(positions.size>8)positions.delete(positions.keys().next().value);}
    viewer?.close();viewer=null;seen=null;pending=null;rejected=null;error='';
    pdfPaging.replaceChildren();pdfTools.replaceChildren();pdfTools.hidden=true;stage.replaceChildren();stage.hidden=true;section.classList.remove('has-compiled-pages');
    controls.setMode(mode,false);
  }
  function remember(id,next){
    if(!id)return;modes.delete(id);modes.set(id,next);
    while(modes.size>16)modes.delete(modes.keys().next().value);
  }
  function select(next,{focus=false,locate=null,inspect=true}={}){
    const s=getState();if(!s?.source?.id)return;
    const fromControls=controls.hasFocus();controls.close();
    if(s.source.id!==lastTab)paint();
    remember(s.source.id,next);requestedLine=Number.isInteger(locate)?locate:null;
    const fromMode=mode;
    ensureVisible?.();
    paint();
    if(mode!==fromMode&&mode==='live')settleInk(live.querySelector('#rendered'),'it-instant-ink');
    if(viewer&&requestedLine!==null){const line=requestedLine;requestedLine=null;void viewer.locate(line);}
    if(focus||fromControls)(next==='pdf'?pdfTab:liveTab).focus({preventScroll:true});
    if(next==='pdf'&&inspect&&s.native&&!s.checked&&!s.checking)void checkEngine();
  }
  liveTab.onclick=()=>select('live');pdfTab.onclick=()=>select('pdf');
  tabs.onkeydown=e=>{
    if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
    if(e.key==='Home'||e.key==='End'||['ArrowLeft','ArrowRight'].includes(e.key)){
      e.preventDefault();select(e.key==='Home'?'live':e.key==='End'?'pdf':mode==='live'?'pdf':'live',{focus:true});
    }
  };
  zoom.onchange=()=>viewer?.setZoom(zoom.value);
  detail.onclick=()=>openSettings();
  function state(kind,heading,body,button,callback,options=false){
    panel.dataset.state=kind;empty.hidden=false;stage.hidden=true;zoom.hidden=true;controls.setMode(mode,false);
    put(title,heading);put(message,body);action.hidden=!button;detail.hidden=!options;actions.hidden=!button&&!options;
    if(button){
      put(action,button);action.onclick=callback;
      if(callback===openDownloads){action.setAttribute('aria-haspopup','dialog');action.setAttribute('aria-controls','compile-dialog');}
      else for(const attr of ['aria-haspopup','aria-controls'])action.removeAttribute(attr);
    }
  }
  async function mount(id,s){
    const pos=positions.get(id)||null;
    // A previous tab may have used a typed, non-preset percentage.
    const remembered=pos?.zoom||'fit';
    if(remembered!=='fit'&&![...zoom.options].some(o=>o.value===remembered))
      zoom.add(new Option(Math.round(Number(remembered)*100)+'%',remembered));
    zoom.value=remembered;
    const job=++version;pending=id;rejected=null;error='';stage.hidden=false;empty.hidden=true;
    panel.dataset.state='loading';put(message,'Opening PDF…');
    try{
      const current=()=>job===version&&mode==='pdf'&&getState().artifact===s.artifact;
      const data=await loadReader(s.artifact,stage,()=>select('live',{focus:true}),zoom.value,current,{
        paging:pdfPaging,controls:pdfTools,position:pos,onPage:(index,count,scale)=>{if(current())controls.setPdfPage(index,count,scale);}
      });
      if(job!==version||mode!=='pdf'||getState().artifact!==s.artifact){data?.close?.();return;}
      if(!data)throw new Error('The build is no longer available.');
      viewer=data;pending=null;seen=id;pdfTools.hidden=false;if(document.activeElement===panel)data.root.focus({preventScroll:true});section.classList.add('has-compiled-pages');zoom.hidden=false;panel.dataset.state='ready';controls.setMode(mode,true);
      if(requestedLine!==null){const line=requestedLine;requestedLine=null;void viewer.locate(line);}
    }catch(e){if(job!==version)return;pending=null;rejected=id;error=e?.message??String(e);paint();}
  }
  function paint(){
    const s=getState(),id=s?.source?.id;
    const nextMode=modes.get(id)||'live';
    if(id!==lastTab||mode!==nextMode){
      drop();if(id!==lastTab)requestedLine=null;lastTab=id;mode=nextMode;zoom.value='fit';onMode(mode);
    }
    const show=mode==='pdf',availableInInstant=!show&&!!s.artifact;
    const changedCompiler=s.record?.outputReason==='compiler-changed';
    const outdated=!s.artifact&&(s.record?.outputReason==='changed'||changedCompiler);
    pdfTab.toggleAttribute('data-ready',availableInInstant);
    pdfTab.toggleAttribute('data-outdated',outdated);
    if(availableInInstant){pdfTab.setAttribute('aria-describedby',readyDescription.id);pdfTab.title='Open the compiled PDF for this version';}
    else if(outdated){put(outdatedDescription,changedCompiler?'No current PDF. The compiler changed; compile again.':'No current PDF. The source changed; recompile to see matching pages.');pdfTab.setAttribute('aria-describedby',outdatedDescription.id);pdfTab.title=changedCompiler?'PDF out of date. Recompile with the selected compiler.':'PDF out of date. Recompile for the current source.';}
    else {pdfTab.removeAttribute('aria-describedby');pdfTab.title=pdfHint;}
    liveTab.tabIndex=show?-1:0;pdfTab.tabIndex=show?0:-1;liveTab.setAttribute('aria-selected',String(!show));pdfTab.setAttribute('aria-selected',String(show));
    panel.hidden=!show;live.hidden=show;section.classList.toggle('compile-selected',show);
    if(!show){zoom.hidden=true;controls.setMode(mode,false);return;}
    if(!viewer)controls.setMode(mode,false);
    const artifact=s.artifact;
    if((seen||pending||rejected)&&(artifact?.id!==(seen||pending||rejected)))drop();
    if(artifact){
      if(seen===artifact.id){panel.dataset.state='ready';return;}
      if(rejected===artifact.id){state('unavailable','PDF preview unavailable',error,'Save PDF…',()=>saveCurrent());return;}
      if(pending!==artifact.id)void mount(artifact.id,s);
      return;
    }
    if(s.ownJob){state('building','Compiling PDF…','You can keep editing while '+s.engineName+' runs.',null,null);return;}
    if(s.otherJob){state('busy','Another document is compiling','Wait for the current compilation before starting another.',null,null);return;}
    if(!s.native){state('desktop','PDF compilation requires the desktop app','The Instant view works here without a LaTeX compiler.',null,null);return;}
    if(s.checking&&!s.checked){state('checking','Checking the compiler…','Looking for the selected local LaTeX engine.',null,null);return;}
    if(s.checked&&!s.available){state('engine',s.engineName+' is unavailable',s.engineReason||'Choose an installed engine in Compiler settings. Instant works without a compiler.',null,null,true);return;}
    if(!s.source.doc.length){state('empty','No source yet','Write a LaTeX document before compiling its PDF.',null,null);return;}
    const reason=s.record?.outputReason;
    if(reason==='changed')state('stale','PDF out of date','The source changed. Recompile to see the current pages.','Recompile PDF',buildLocal,true);
    else if(reason==='compiler-changed')state('stale','Compiler changed','Recompile with '+s.engineName+' to see the current pages.','Recompile PDF',buildLocal,true);
    else if(reason==='released')state('released','PDF released','The saved file is unchanged. Recompile this document to see its pages again.','Recompile PDF',buildLocal,true);
    else if(reason==='failed'){
      const needsPackages=s.record.needsPackages&&s.packageDownloads;
      state('failed','Build failed',s.record.message||'See Problems for the compiler message.',needsPackages?'Compile with downloads…':'Recompile PDF',needsPackages?openDownloads:buildLocal,true);
    }
    else if(reason==='cancelled')state('cancelled','Build stopped','No new PDF was published.','Compile PDF',buildLocal,true);
    else state('unbuilt','No compiled PDF','Compile the LaTeX source when you need paginated output.','Compile PDF',buildLocal,false);
  }
  return {paint,mountChrome:controls.mount,showPdf:()=>select('pdf',{focus:true}),locate:(line,focus=false)=>select('pdf',{locate:line,inspect:false,focus}),isPdf:()=>mode==='pdf',
    focus:()=>{paint();(mode==='pdf'?(viewer?.root||panel):live).focus({preventScroll:true});}};
}
