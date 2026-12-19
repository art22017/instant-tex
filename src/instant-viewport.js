// Visible Instant blocks reflow when the other pane is shown or hidden. Store
// the source offset and position inside a rendered block, not only a scrollbar
// coordinate. This never changes the editor or the compiled PDF viewer.
import {glassViewportInset} from './glass-viewport.js';
import {instantLex} from './instant-lex.js';
import {groupAt} from './tex-structure.js';
const bodyTop=scroll=>scroll.getBoundingClientRect().top+scroll.clientTop+glassViewportInset(scroll);
const visibleHeight=scroll=>Math.max(1,scroll.clientHeight-glassViewportInset(scroll));
const blockKey=block=>block.textContent.trim().slice(0,96);

export function captureInstantViewport(scroll,rendered){
  if(!scroll.clientHeight||!scroll.clientWidth)return null;
  const top=bodyTop(scroll),height=visibleHeight(scroll),probe=top+Math.min(6,height-1),children=rendered.children;
  // Render blocks are in vertical document order. Avoid walking a long
  // document just to find the first block crossing the visible boundary.
  let lo=0,hi=children.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(children[mid].getBoundingClientRect().bottom>probe)hi=mid;
    else lo=mid+1;
  }
  for(let i=lo;i<children.length;i++){
    const block=children[i],rect=block.getBoundingClientRect();
    if(rect.top>=top+height)break;
    const from=Number(block.dataset.from);
    if(block.hasAttribute('data-from')&&Number.isInteger(from)&&rect.height>0&&!block.classList.contains('stale')){
      const key=blockKey(block);
      if(key)return {from,key,inset:rect.top-top,height:rect.height};
    }
  }
  return null;
}

export function restoreInstantViewport(scroll,rendered,saved){
  if(!Number.isInteger(saved?.from)||saved.from<0||typeof saved.key!=='string'||!saved.key||saved.key.length>96||
    !Number.isFinite(saved.inset)||!Number.isFinite(saved.height)||saved.height<=0)return false;
  // Refuse a coincidentally reused position if a render replaced the block.
  const block=rendered.querySelector('.render-block[data-from="'+saved.from+'"]');
  if(!block||block.classList.contains('stale')||blockKey(block)!==saved.key)return false;
  const rect=block.getBoundingClientRect();if(rect.height<=0)return false;
  const ratio=Math.min(1,Math.max(0,-saved.inset/saved.height));
  const inset=saved.inset>=0?Math.min(saved.inset,Math.max(0,visibleHeight(scroll)-7)):
    -Math.min(Math.max(0,rect.height-7),ratio*rect.height);
  scroll.scrollTop+=rect.top-bodyTop(scroll)-inset;
  return true;
}

// An explicit outline activation may align both panes. Require a real,
// current rendered heading on this precise source line, never a guess.
export function revealInstantHeading(scroll,rendered,from,to){
  if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from<0||to<from||
    !scroll.clientHeight||!scroll.clientWidth)return false;
  for(const block of rendered.children){
    const offset=Number(block.dataset.from);
    if(!Number.isSafeInteger(offset)||offset<from||block.classList.contains('stale'))continue;
    if(offset>to)break;
    const heading=block.querySelector(':scope > :is(h1,h2,h3,h4,h5,h6)');
    if(!heading)continue;
    const rect=heading.getBoundingClientRect();
    if(rect.height<=0)return false;
    scroll.scrollTop=Math.max(0,scroll.scrollTop+rect.top-bodyTop(scroll)-12);
    return true;
  }
  return false;
}

// Report the active Live view's numbering only where it uses the standard
// article hierarchy. Real TeX counter overrides and other classes are not
// guessed in the Structure tool.
export function liveHeadingNumbers(source,blocks,resolveLine=x=>x){
  const found=new Map(), seen=new Set();
  if(typeof source!=='string')return found;
  const classMatch=/\\documentclass\s*(?:\[[^\]]*\]\s*)?\{([^}]+)\}/.exec(source);
  if(classMatch&&classMatch[1].trim()!=='article')return found;
  if(/\\(?:appendix|frontmatter|mainmatter|backmatter|addtocounter|setcounter|counterwithin|counterwithout|numberwithin|thesection|thesubsection|thechapter)\b/.test(source))return found;
  for(const b of blocks||[]){
    if(b.kind!=='heading'||!b.valid||b.stale||!Number.isSafeInteger(b.from)||b.from<0||b.from>source.length)continue;
    const line=resolveLine(b.from);
    if(seen.has(line)){found.delete(line);continue;}
    seen.add(line);
    if(typeof b.number==='string'&&/^\d+(?:\.\d+){0,2}$/.test(b.number))found.set(line,b.number);
  }
  return found;
}

// For source typing, follow only the current block and leave an already
// readable block alone. Independent manual scrolling never calls this.
export function followInstantSource(scroll,rendered,position){
  const blocks=rendered.children;
  if(!Number.isSafeInteger(position)||position<0||!blocks.length||!scroll.clientHeight||!scroll.clientWidth)return false;
  let lo=0,hi=blocks.length;
  while(lo<hi){const middle=(lo+hi)>>>1;if(Number(blocks[middle].dataset.from)<=position)lo=middle+1;else hi=middle;}
  const block=blocks[lo-1];if(!block)return false;
  const rect=block.getBoundingClientRect();if(rect.height<=0)return false;
  const top=bodyTop(scroll),height=visibleHeight(scroll),bottom=top+height,lead=Math.min(18,height/8);
  const outside=rect.bottom<=top+lead||rect.top>=bottom-lead;
  const clipped=rect.top<top+lead||rect.bottom>bottom-lead;
  const fits=rect.height<=height-2*lead;
  if(outside||(fits&&clipped)){
    scroll.scrollTop=Math.max(0,scroll.scrollTop+rect.top-top-lead);
    return true;
  }
  return false;
}

// Match the full delimited formula, not a string inside a comment, \verb,
// URL or hidden label. A caller can disambiguate exact repeats by their
// rendered order in a macro-free text block. Otherwise don't guess.
export function findInstantMathAnchor(source,from,to,tex,occurrence=null){
  if(typeof source!=='string'||typeof tex!=='string'||!tex.length||tex.length>8192||
      !Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from<0||to<from)return null;
  const {structure,controls}=instantLex(source.slice(from,to),{words:true});
  let part=structure,cursor=0;const segments=[];
  for(const control of controls){
    if(control.from<cursor||!['\\url','\\label','\\cite','\\ref','\\eqref'].includes(control.command))continue;
    try{
      let start=control.to;
      if(control.command==='\\cite'&&structure[start]==='[')start=groupAt(structure,start,'[',']').end;
      const {end}=groupAt(structure,start);
      segments.push(structure.slice(cursor,start),' '.repeat(end-start));cursor=end;
    }catch{/* malformed text is not an exact formula witness */return null;}
  }
  if(segments.length)part=segments.join('')+structure.slice(cursor);
  const found=[];
  const escaped=at=>{let n=0;while(at>0&&part[--at]==='\\')n++;return n%2!==0;};
  for(const [open,close] of [['$','$'],['\\(','\\)']]){
    const target=open+tex+close;let at=0;
    for(;;){
      const offset=part.indexOf(target,at);
      if(offset<0)break;
      at=offset+Math.max(1,open.length);
      if(escaped(offset))continue;
      if(open==='$'&&(part[offset-1]==='$'||part[offset+target.length]==='$'))continue;
      if(!occurrence&&found.length)return null;
      found.push(from+offset);
    }
  }
  if(!occurrence)return found[0]??null;
  const {index,count}=occurrence;
  return Number.isInteger(index)&&index>=0&&count===found.length?found.sort((a,b)=>a-b)[index]??null:null;
}
