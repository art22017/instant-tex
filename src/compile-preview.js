// Lazy entry point. Both PDF.js and its worker are packaged locally; the caller
// provides bytes for the last successful build. Names are inert labels, not paths.
import {PDFWorker,getDocument,AnnotationMode} from 'pdfjs-dist/legacy/build/pdf.min.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import {attachPdfSync} from './pdf-sync.js';
import {recolorPdfPixels} from './pdf-display-colors.js';
import {normalizePdfZoom} from './zoom-stepper.js';
import {createElement,ChevronLeft,ChevronRight,CornerDownRight,TextSelect,X} from 'lucide';
const glyph=svg=>createElement(svg,{width:16,height:16,'aria-hidden':'true',focusable:'false'}).outerHTML;
const MAX_BYTES=16*1024*1024,MAX_PIXELS=2_400_000;
const message=e=>e instanceof Error?e.message:String(e);
function decode(encoded){
  if(typeof encoded!=='string'||!encoded||encoded.length>4*Math.ceil(MAX_BYTES/3))throw new Error('Invalid PDF size');
  const text=atob(encoded),bytes=new Uint8Array(text.length);for(let i=0;i<text.length;i++)bytes[i]=text.charCodeAt(i);return bytes;
}
// A display palette changes only PDF.js pixels. The native compiled document
// and the worker's PDF coordinate system are never rewritten. In forced
// colors and print media, render the original colors for a neutral handoff.
function displayPalette(pane,original){
  if(original)return {background:'#fff',darkInk:null};
  const styles=pane.ownerDocument.defaultView.getComputedStyle(pane);
  const background=styles.getPropertyValue('--code').trim()||'#fff';
  const foreground=styles.getPropertyValue('--ink').trim()||'#171717';
  return pane.ownerDocument.documentElement.dataset.theme==='dark'
    ? {background:'#fff',darkInk:{foreground,background}}
    : {background,darkInk:null};
}
export function mountPdfPreview(pane,{data,fileName,source,onClose,sourceSync,zoom='fit',dock}){
  const root=document.createElement('section');root.className='compiled-pdf';root.tabIndex=-1;
  root.setAttribute('aria-label','Compiled PDF viewer');root.title=`${fileName} · Source: ${source}`;
  root.innerHTML=`<p class="pdf-read-state"><span role="status">Opening PDF…</span> <button type="button" class="pdf-retry" hidden>Retry page</button></p><div class="pdf-sheet"></div><section id="workspace-pdf-page-text" class="pdf-text" aria-labelledby="pdf-text-title" hidden><header class="pdf-text-heading"><h3 id="pdf-text-title" tabindex="-1">Page text</h3><button type="button" class="pdf-page-text-close" aria-label="Hide PDF page text">${glyph(X)}</button></header><p tabindex="0" aria-label="Selectable PDF text"></p></section>`;
  const actions=document.createElement('div');actions.className='pdf-pages';
  actions.setAttribute('role','group');actions.setAttribute('aria-label','Compiled PDF actions');
  actions.innerHTML=`<span class="pdf-paging-group" role="group" aria-label="PDF pages">
    <span class="pdf-paging-label" aria-hidden="true">Page</span>
    <button class="pdf-prev" type="button" aria-label="Previous page" title="Previous PDF page (Page Up)" disabled>${glyph(ChevronLeft)}</button>
    <label class="pdf-page-range"><input class="pdf-page-entry" type="text" inputmode="numeric" aria-label="PDF page number" aria-keyshortcuts="Enter PageUp PageDown" disabled><span class="pdf-page-count" aria-hidden="true"></span></label>
    <button class="pdf-next" type="button" aria-label="Next page" title="Next PDF page (Page Down)" disabled>${glyph(ChevronRight)}</button>
    <output class="pdf-number pdf-page-status" aria-live="polite"></output>
  </span>`;
  pane.append(root);
  const sheet=root.querySelector('.pdf-sheet'),status=root.querySelector('.pdf-read-state'),textBox=root.querySelector('.pdf-text'),textBody=textBox.querySelector('p');
  const statusText=status.querySelector('[role=status]'),retry=status.querySelector('.pdf-retry');
  retry.onclick=()=>{root.focus({preventScroll:true});void render(index);};
  const pager=actions.querySelector('.pdf-paging-group'),number=actions.querySelector('.pdf-number'),prev=actions.querySelector('.pdf-prev'),next=actions.querySelector('.pdf-next');
  const pageEntry=actions.querySelector('.pdf-page-entry'),pageCount=actions.querySelector('.pdf-page-count'),pageRange=pageEntry.closest('.pdf-page-range');
  const textToggle=document.createElement('button');textToggle.type='button';textToggle.className='pdf-page-text';textToggle.disabled=true;
  textToggle.setAttribute('aria-controls',textBox.id);textToggle.innerHTML=glyph(TextSelect)+'<span></span>';
  const textTitle=textBox.querySelector('h3');let textShown=false,textReturn=null;
  function updateTextToggle(){
    const label=textShown?'Hide page text':'Show page text';
    textToggle.lastElementChild.textContent=label;textToggle.setAttribute('aria-expanded',String(textShown));
    textToggle.title=textShown?'Return to the PDF page':'Show this page’s text so it can be selected and copied';
  }
  function dismissText(restore=true,focus=true){
    if(!textShown)return;
    textShown=false;textBox.hidden=true;updateTextToggle();
    if(restore&&textReturn?.page===index){pane.scrollTop=textReturn.top;pane.scrollLeft=textReturn.left;}
    textReturn=null;
    if(focus)root.ownerDocument.getElementById('it-output-actions-toggle')?.focus({preventScroll:true});
  }
  function revealTextHeading(){
    pane.scrollTop+=textTitle.getBoundingClientRect().top-pane.getBoundingClientRect().top-10;
  }
  textToggle.onclick=()=>{
    if(!page)return;
    if(textShown){dismissText(true,false);root.focus({preventScroll:true});return;}
    textReturn={page:index,top:pane.scrollTop,left:pane.scrollLeft};textShown=true;updateTextToggle();
    textBox.hidden=false;textTitle.textContent=`Text on page ${index}`;textTitle.focus({preventScroll:true});revealTextHeading();
    void readText().then(()=>{if(textShown&&root.ownerDocument.activeElement===textTitle)revealTextHeading();});
  };
  textBox.querySelector('.pdf-page-text-close').onclick=()=>dismissText();
  textBox.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&textShown){e.preventDefault();e.stopPropagation();dismissText();}
  });
  updateTextToggle();
  const feedback=document.createElement('p');feedback.className='pdf-sync-explanation';feedback.setAttribute('role','status');feedback.hidden=true;
  pane.after(feedback);
  let closed=false,port=null,worker=null,loading=null,doc=null,renderTask=null,page=null,painted=null,draw=0,index=1,timer=0;
  const sync=attachPdfSync({root,actions,sheet,pane,feedback,options:sourceSync,getPage:()=>page,getIndex:()=>index,getPageRef:n=>doc?.getPage(n),getCount:()=>doc?.numPages||0,render});
  const locate=actions.querySelector('.pdf-locate'),cue=actions.querySelector('.pdf-sync-note');
  const sourceGroup=document.createElement('span');sourceGroup.className='pdf-source-group';sourceGroup.setAttribute('role','group');sourceGroup.setAttribute('aria-label','Source navigation');
  const command=document.createElement('span');command.className='pdf-source-command';
  const shortcut=document.createElement('kbd');shortcut.setAttribute('aria-hidden','true');shortcut.textContent='Shift+F5';
  // The key hint belongs to the row, not to the button's visible or spoken name.
  command.append(locate,shortcut);sourceGroup.append(cue,command);actions.append(sourceGroup);
  locate.setAttribute('aria-keyshortcuts',shortcut.textContent);
  locate.innerHTML=glyph(CornerDownRight)+'<span>Go to cursor in PDF</span>';
  locate.title='Jump once to the printed location of the source cursor. Double-click printed text to return to its source line.';
  actions.append(textToggle);dock.paging.append(pager);dock.controls.append(actions);
  let pendingPosition=dock.position||null,pendingReading=null;
  let zoomMode=normalizePdfZoom(zoom);
  const unit=v=>Math.min(1,Math.max(0,v));
  function viewportCenter(){
    const frame=pane.getBoundingClientRect();
    return {x:frame.left+frame.width/2,y:frame.top+pane.clientHeight/2};
  }
  function readingAnchor(){
    const rect=painted?.node.getBoundingClientRect();
    if(!rect?.width||!rect.height)return null;
    const point=viewportCenter();
    return {x:unit((point.x-rect.left)/rect.width),y:pane.scrollTop>0?unit((point.y-rect.top)/rect.height):null};
  }
  function setZoom(v){
    const next=normalizePdfZoom(v);if(next===zoomMode)return;
    dismissText(true,false);pendingPosition=null;pendingReading=pendingReading||readingAnchor();
    zoomMode=next;if(doc)void render(index);
  }
  function restoreReading(canvas){
    const anchor=pendingReading;if(!anchor)return;
    pendingReading=null;
    const rect=canvas.getBoundingClientRect(),point=viewportCenter();
    pane.scrollLeft+=rect.left+anchor.x*rect.width-point.x;
    if(anchor.y===null)pane.scrollTop=0;
    else pane.scrollTop+=rect.top+anchor.y*rect.height-point.y;
  }
  const alive=revision=>!closed&&draw===revision;
  function capture(){
    if(!doc||closed)return null;
    const mark={page:index,zoom:zoomMode,top:null,left:null};
    const box=sheet.getBoundingClientRect(),frame=pane.getBoundingClientRect();
    if(!frame.width||!frame.height)return null;
    if(box.width>0&&box.height>0&&(page?.pageNumber===index||sheet.querySelector('canvas')?.dataset.page===String(index))){
      if(pane.scrollTop>0)mark.top=(frame.top-box.top)/box.height;
      if(pane.scrollLeft>0)mark.left=(frame.left-box.left)/box.width;
    }
    return mark;
  }
  function restore(){
    const pos=pendingPosition;if(!pos||!page||page.pageNumber!==index)return;pendingPosition=null;
    const box=sheet.getBoundingClientRect(),frame=pane.getBoundingClientRect();
    const offset=(v,size,start,visible)=>Number.isFinite(v)?start+Math.min(1,Math.max(-.1,v))*size-visible:null;
    const top=offset(pos.top,box.height,box.top,frame.top),left=offset(pos.left,box.width,box.left,frame.left);
    pane.scrollTop=top===null?0:pane.scrollTop+top;pane.scrollLeft=left===null?0:pane.scrollLeft+left;
  }
  function setNav(){
    const count=doc?.numPages||0,active=root.ownerDocument.activeElement;
    number.textContent=count?`${index} / ${count}`:'';pageEntry.value=count?String(index):'';pageCount.textContent=count?`/ ${count}`:'';
    pageRange.style.setProperty('--pdf-page-digits',String(count).length);
    pageEntry.disabled=count<2;pageEntry.title=count>1?`Enter a page from 1 to ${count} and press Enter`:'This PDF has one page';
    prev.disabled=!count||index<=1;next.disabled=!count||index>=count;
    // Disabling a focused boundary button can move focus to the body. Keep
    // keyboard navigation inside the toolbar and reveal the available peer.
    if(active===prev&&prev.disabled)(next.disabled?root:next).focus();
    if(active===next&&next.disabled)(prev.disabled?root:prev).focus();
  }
  async function readText(){
    const thisPage=page;if(!textShown||!thisPage)return;
    const current=()=>!closed&&page===thisPage&&textShown;
    try{
      const text=await thisPage.getTextContent();if(!current())return;
      textBody.textContent=text.items.map(i=>'str' in i?i.str+(i.hasEOL?'\n':' '):'').join('');sync.addTextLinks(textBody,text.items,thisPage);
    }catch{if(current())textBody.textContent='Text is unavailable for this page.';}
  }
  pageEntry.addEventListener('keydown',e=>{
    if(e.key!=='Enter'||e.isComposing)return;
    e.preventDefault();const raw=pageEntry.value.trim(),requested=Number(raw);
    if(/^\d+$/.test(raw)&&Number.isSafeInteger(requested)&&requested>=1&&requested<=doc?.numPages&&requested!==index)turn(requested);
    else pageEntry.value=String(index);
  });
  pageEntry.addEventListener('blur',()=>{pageEntry.value=String(index);});
  const release=bitmap=>{bitmap.width=bitmap.height=0;};
  function clearPublishedPage(){
    if(painted){release(painted.node);painted=null;}
    sheet.replaceChildren();page=null;sync.pageStart();
  }
  async function render(n,{paletteOnly=false}={}){
    if(closed||!doc)return;
    index=Math.min(doc.numPages,Math.max(1,n));
    const fixed=paletteOnly&&painted?.node.isConnected&&page?.pageNumber===index?painted:null;
    const revision=++draw;renderTask?.cancel();renderTask=null;
    if(!fixed){
      sync.pageStart();textBox.querySelector('.pdf-sync-links')?.remove();setNav();page=null;
      textBox.hidden=true;textToggle.disabled=true;textBody.textContent='';
      status.hidden=!!painted;statusText.textContent='Rendering page…';retry.hidden=true;
    }
    let canvas;
    try{
      const selected=fixed?page:await doc.getPage(index);if(!alive(revision))return;
      let viewport=fixed?.viewport,sheetWidth=0;
      if(!viewport){
        const base=selected.getViewport({scale:1});
        sheetWidth=zoomMode==='fit'?0:Math.round(base.width*4/3*Number(zoomMode));
        const width=Math.min(2400,Math.max(96,sheetWidth||root.clientWidth||400));let scale=width/base.width*Math.min(2,window.devicePixelRatio||1);
        scale=Math.min(scale,Math.sqrt(MAX_PIXELS/(base.width*base.height)));viewport=selected.getViewport({scale});
      }
      canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.floor(viewport.width));canvas.height=Math.max(1,Math.floor(viewport.height));canvas.dataset.page=String(index);canvas.setAttribute('role','img');canvas.setAttribute('aria-label',`Compiled PDF page ${index}`);
      const {background,darkInk}=palette,key=paletteKey;
      const task=selected.render({canvas,viewport,annotationMode:AnnotationMode.DISABLE,background});
      renderTask=task;await task.promise;if(!alive(revision))return;
      if(darkInk){
        const ctx=canvas.getContext('2d'),image=ctx.getImageData(0,0,canvas.width,canvas.height);
        recolorPdfPixels(image.data,darkInk);ctx.putImageData(image,0,0);
      }
      if(fixed){
        // Same page, dimensions and PDF positions. Swap only the bitmap;
        // preserve the frame, scroll, transcript, and existing source marks.
        canvas.title=fixed.node.title;fixed.node.replaceWith(canvas);release(fixed.node);
      }else{
        if(painted)release(painted.node);
        // Keep the published page at its old size until the next complete
        // bitmap is ready. Center the same PDF point, not the new left margin.
        sheet.style.width=sheetWidth?sheetWidth+'px':'';sheet.style.maxWidth=sheetWidth?'none':'';
        sheet.replaceChildren(canvas);page=selected;status.hidden=true;
        sync.pageDraw(selected);restore();restoreReading(canvas);if(textShown)void readText();
        dock.onPage?.(selected.pageNumber,doc.numPages,100*sheet.getBoundingClientRect().width/(selected.getViewport({scale:1}).width*4/3));
      }
      painted={node:canvas,viewport,key};canvas=null;renderTask=null;status.hidden=true;textBox.hidden=!textShown;textToggle.disabled=false;
    }catch(e){
      if(!alive(revision))return;
      pendingPosition=pendingPosition||capture();clearPublishedPage();renderTask=null;
      dock.onPage?.(null,null);
      dismissText(false,false);textBox.hidden=true;textToggle.disabled=true;statusText.textContent=`Could not render page: ${message(e)}. You can still save the PDF.`;status.hidden=false;retry.hidden=false;
    }finally{if(canvas)release(canvas);}
  }
  function turn(n){
    // Reset height on a new page without throwing the zoomed reader back
    // into the binding margin. This is a relative page point, not a crop.
    pendingReading={x:(pendingReading||readingAnchor())?.x??.5,y:null};
    pendingPosition=null;dismissText(false,false);sync.abandon();void render(n);
  }
  prev.onclick=()=>turn(index-1);next.onclick=()=>turn(index+1);
  const readerKeys=e=>{
    if(e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey||e.isComposing)return;
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();onClose();}
    else if(textShown&&textBox.contains(e.target))return; // Page keys scroll selectable text here.
    else if(e.key==='PageUp'&&!prev.disabled){e.preventDefault();turn(index-1);}
    else if(e.key==='PageDown'&&!next.disabled){e.preventDefault();turn(index+1);}
  };
  for(const keySurface of [root,actions,pager])keySurface.onkeydown=readerKeys;
  const owner=pane.ownerDocument.documentElement,win=pane.ownerDocument.defaultView;
  let scrollIdle=0;
  function showScrollThumb(){
    pane.classList.add('it-scrolling');win.clearTimeout(scrollIdle);
    scrollIdle=win.setTimeout(()=>pane.classList.remove('it-scrolling'),600);
  }
  pane.addEventListener('scroll',showScrollThumb,{passive:true});
  const original=win.matchMedia('(forced-colors: active), print');
  let palette=displayPalette(pane,original.matches),paletteKey=JSON.stringify(palette);
  function updatePalette(){
    const next=displayPalette(pane,original.matches),key=JSON.stringify(next);
    if(key===paletteKey)return;
    paletteKey=key;palette=next;
    // The theme publishes synchronously. An old-tone bitmap must not enter
    // that frame; visibility (not display) reserves its exact scrolling box.
    if(painted)painted.node.style.visibility=painted.key===key?'':'hidden';
    if(doc)void render(index,{paletteOnly:true});
  }
  const themeObserver=new MutationObserver(updatePalette);
  themeObserver.observe(owner,{attributes:true,attributeFilter:['data-theme','style']});
  original.addEventListener?.('change',updatePalette);
  let measured=0;const observer=new ResizeObserver(entries=>{const width=Math.round(entries[0].contentRect.width);if(width===measured)return;measured=width;clearTimeout(timer);if(doc&&zoomMode==='fit')timer=setTimeout(()=>{void render(index);},140);});observer.observe(root);pane.scrollTop=0;
  async function boot(){
    try{const bytes=decode(data);data=null;
      // Supplying a same-origin Worker port avoids PDF.js creating a blob/CDN worker.
      port=new Worker(workerUrl,{type:'module',name:'instant-tex-pdf'});worker=PDFWorker.create({port});
      loading=getDocument({data:bytes,worker,useWorkerFetch:false,useWasm:false,useSystemFonts:true,isEvalSupported:false,disableRange:true,disableStream:true,disableAutoFetch:true,maxImageSize:9_000_000,canvasMaxAreaInBytes:12*1024*1024});
      const loaded=await loading.promise;if(closed)return;doc=loaded;const resume=Number.isSafeInteger(pendingPosition?.page)?pendingPosition.page:1;await render(resume);
    }catch(e){if(!closed)statusText.textContent=`Preview unavailable: ${message(e)}. You can still save the original PDF.`;}
  }
  const ready=boot();
  function close(){if(closed)return;closed=true;sync.abandon();++draw;clearTimeout(timer);observer.disconnect();themeObserver.disconnect();original.removeEventListener?.('change',updatePalette);renderTask?.cancel();renderTask=null;page=null;doc=null;
    pane.removeEventListener('scroll',showScrollThumb);win.clearTimeout(scrollIdle);pane.classList.remove('it-scrolling');
    if(painted){release(painted.node);painted=null;}pager.remove();actions.remove();feedback.remove();root.remove();data=null;
    const cleanup=()=>{worker?.destroy();port?.terminate();worker=null;port=null;};if(loading){void loading.destroy().catch(()=>{}).finally(cleanup);loading=null;}else cleanup();
  }
  return {root,close,setZoom,capture,locate:line=>ready.then(()=>{if(!closed&&doc)return sync.forward(line);})};
}
