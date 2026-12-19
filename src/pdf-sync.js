// The compiler returns coordinates in PDF points measured from the upper left,
// not DOM pixels. Only the exact accepted build's map is queried by the host.
import './pdf-sync.css';
import {iconElement} from './icons.js';
import {printedTargets} from './pdf-print-targets.js';
const plainPage = page => !!page && (page.rotate||0)===0 && (page.userUnit||1)===1 &&
  page.view?.length===4 && page.view[0]===0 && page.view[1]===0 && page.view[2]>0 && page.view[3]>0;
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
function textBounds(item,pageHeight) {
  const m=item?.transform,w=item?.width,h=item?.height;
  if(!item?.str?.trim()||!m||m.length!==6||!Number.isFinite(w)||!Number.isFinite(h)||w<=0||h<=0||
     Math.abs(m[1])>.01||Math.abs(m[2])>.01||m[0]<=0||m[3]<=0)return null;
  const x=m[4],base=pageHeight-m[5];
  return {x,base,w,h};
}
export function attachPdfSync({root,actions,sheet,pane,feedback,options,getPage,getIndex,getPageRef,getCount,render}){
  const button=document.createElement('button');button.type='button';button.className='pdf-locate';
  button.textContent='Locate cursor';button.hidden=!options?.available;
  button.title='Find the source cursor in this PDF (Shift+F5). Double-click PDF text to go back to its source line.';
  actions.append(button);
  const note=document.createElement('span');note.className='pdf-sync-note';actions.insertBefore(note,button);
  const live=document.createElement('span');live.className='pdf-sync-live';live.setAttribute('role','status');root.append(live);
  let token=0,highlight=null,current=null,content=null,contentPage=null,pendingText=null;
  const say=text=>{
    // Navigation feedback is a compact source coordinate only. Errors belong
    // in the reader, not beside the two mode tabs as a third pseudo-tab.
    const short=/^Line \d+$/.test(text);
    note.textContent=short?text:'';note.title=short?text:'';live.textContent=short?text:'';
    if(feedback){feedback.textContent=short?'':text;feedback.hidden=short||!text;}
  };
  function cleared(){for(const item of sheet.querySelectorAll('.pdf-sync-mark'))item.remove();}
  function abandon(){
    ++token;highlight=null;cleared();say('');
  }
  function pageStart(){
    current=null;content=null;contentPage=null;pendingText=null;cleared();
  }
  function paint(scroll=false){
    cleared();const page=getPage();
    if(!highlight||!current||!plainPage(page)||current!==highlight.page)return;
    const w=page.view[2],h=page.view[3],marks=[];
    for(const entry of (highlight.targets||[])){
      if(!Array.isArray(entry)||entry.length!==4||!entry.every(Number.isFinite))continue;
      const [x,y,width,height]=entry,left=clamp(x,0,w),top=clamp(y,0,h),right=clamp(x+width,0,w),bottom=clamp(y+height,0,h);
      if(right<=left||bottom<=top)continue;
      const mark=document.createElement('i');mark.className='pdf-sync-mark';mark.setAttribute('aria-hidden','true');
      mark.style.left=(100*left/w)+'%';mark.style.top=(100*top/h)+'%';
      mark.style.width=(100*(right-left)/w)+'%';mark.style.height=(100*(bottom-top)/h)+'%';sheet.append(mark);marks.push(mark);
    }
    if((scroll||highlight.scrollUponDraw)&&marks.length){
      highlight.scrollUponDraw=false;
      const offset=marks[0].getBoundingClientRect().top-pane.getBoundingClientRect().top;
      pane.scrollTop+=offset-pane.clientHeight*.46;
    }
  }
  function pageDraw(page){
    current=page.pageNumber;paint();
    const c=sheet.querySelector('canvas');if(c&&options?.available)c.title='Double-click text to show its source line';
  }
  async function forward(line=options?.line?.()){
    const request=++token;highlight=null;cleared();
    if(!options?.available){say('This build has no source map. The PDF is still readable.');return;}
    if(!Number.isSafeInteger(line)||line<=0){say('Place the cursor on a typeset line in the source.');return;}
    try{
      const result=await options.forward(line);
      if(request!==token||!root.isConnected)return;
      if(!result||!Number.isSafeInteger(result.page)||result.page<1||result.page>getCount()||!Array.isArray(result.rects)||!result.rects.length){
        say('No printed position for source line '+line+'.');return;
      }
      highlight={...result,targets:[],scrollUponDraw:true};
      if(current!==result.page)await render(result.page);
      if(request!==token||!root.isConnected)return;
      // Resizing/zooming can replace the canvas while its page and source
      // request stay selected. Resolve stable PDF geometry, not a transient
      // canvas revision. Manual page navigation explicitly abandons the token.
      const same=()=>request===token&&getIndex()===result.page&&root.isConnected;
      const page=await getPageRef(result.page);
      if(!same())return;
      if(!plainPage(page)){highlight=null;say('Source navigation is unavailable on this page layout.');return;}
      let text=null;try{text=await texts(page);}catch{/* PDF without extractable text */}
      if(!same())return;
      const {hits,edges}=printedTargets(result.rects,text,page.view[2],page.view[3]);
      for(const edge of edges){
        if(!same())return;
        try{const source=await options.inverse(result.page,edge.x,edge.y);if(source?.line===line)hits.push(edge.rect);}
        catch{/* Don't infer a wider target if the verification didn't succeed. */}
      }
      if(!same())return;
      highlight.targets=hits;paint(true);
      if(hits.length)say('Line '+line);
      else {
        const first=result.rects.find(r=>Array.isArray(r)&&Number.isFinite(r[1]));
        if(first){const anchor=sheet.getBoundingClientRect().top+clamp(first[1]/page.view[3],0,1)*sheet.clientHeight;pane.scrollTop+=anchor-pane.getBoundingClientRect().top-pane.clientHeight*.46;}
        say('Line '+line+' · no text to mark');
      }
    }catch{if(request===token)say('The source map is no longer available. Rebuild this document.');}
  }
  async function inverse(page,x,y){
    const request=++token;
    if(!options?.available){say('This build has no source map.');return;}
    if(page!==getPage()||!plainPage(page)){say('Source navigation is unavailable on this page layout.');return;}
    try{
      const result=await options.inverse(page.pageNumber,x,y);
      if(request!==token||page!==getPage()||!root.isConnected)return;
      if(!Number.isSafeInteger(result?.line)||result.line<=0){say('This text has no location in the compiled source document.');return;}
      options.reveal(result.line);
    }catch{if(request===token)say('The source map is no longer available. Rebuild this document.');}
  }
  const texts=async page=>{
    if(content&&contentPage===page)return content;
    if(pendingText?.page===page)return pendingText.promise;
    const task={page,promise:page.getTextContent()};pendingText=task;
    try{const data=await task.promise;if(pendingText===task){content=data;contentPage=page;}return data;}
    finally{if(pendingText===task)pendingText=null;}
  };
  sheet.addEventListener('dblclick',async e=>{
    if(!e.target.matches('canvas'))return;
    if(!options?.available){say('This build has no source map.');return;}
    const page=getPage();if(!plainPage(page)){say('Source navigation is unavailable on this page layout.');return;}
    const request=++token,r=e.target.getBoundingClientRect(),x=(e.clientX-r.left)*page.view[2]/r.width,y=(e.clientY-r.top)*page.view[3]/r.height;
    try{
      const data=await texts(page);if(request!==token||page!==getPage()||!root.isConnected)return;
      // A SyncTeX engine returns the *nearest* box even in a blank margin.
      // Test the live PDF text first; never jump to an arbitrary nearby line.
      const hit=data?.items.some(item=>{const b=textBounds(item,page.view[3]);return b&&x>=b.x-1&&x<=b.x+b.w+1&&y>=b.base-b.h-1&&y<=b.base+b.h*.25+1;});
      if(hit)await inverse(page,x,y);else say('Double-click printed text, not the page margin.');
    }catch{if(request===token)say('This page has no readable text positions.');}
  });
  // Keep the existing page transcript copyable. Its optional keyboard links
  // are available only inside the explicitly expanded transcript.
  function addTextLinks(container,items,page){
    container.parentElement?.querySelector('.pdf-sync-links')?.remove();
    if(!options?.available||!plainPage(page))return;
    const d=document.createElement('details');d.className='pdf-sync-links';
    const summary=document.createElement('summary');summary.className='pdf-disclosure';
    summary.append(iconElement('chevron',container.ownerDocument),'Source links for this page');d.append(summary);
    d.addEventListener('toggle',()=>{
      if(!d.open||d.childElementCount>1)return;
      const list=document.createElement('ul');let count=0,lastBase=-Infinity;
      for(const item of items){const b=textBounds(item,page.view[3]);if(!b||Math.abs(b.base-lastBase)<1)continue;
        if(++count>256)break;lastBase=b.base;
        const li=document.createElement('li'),link=document.createElement('button');link.type='button';link.textContent=item.str.slice(0,100);
        link.title='Show this line in the source';link.onclick=()=>inverse(page,b.x+Math.min(b.w/2,4),b.base-b.h*.4);li.append(link);list.append(li);}
      d.append(list);
    });container.before(d);
  }
  button.onclick=()=>forward();return {forward,abandon,pageStart,pageDraw,addTextLinks};
}
