import {glassViewportInset} from './glass-viewport.js';

const settleMs=90, visibleMs=1050, markHeight=14;

// Select source ranges, not the visual row or the next block's start. For
// example, a caret on an unrendered page command cannot imply a match above.
export function sourceCueBlockIndex(blocks,anchor,head){
  if(!Number.isSafeInteger(anchor)||!Number.isSafeInteger(head)||anchor<0||head<0)return -1;
  const first=Math.min(anchor,head),last=Math.max(anchor,head);
  let lo=0,hi=blocks.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(blocks[mid].from<=first)lo=mid+1;else hi=mid;}
  const block=blocks[lo-1];
  if(!block?.valid||block.stale||!block.html||!Number.isSafeInteger(block.to)||block.to<=block.from)return -1;
  // A selection ends just after its last character; a caret may sit at the
  // end of the last word, but the next block wins at a common boundary.
  return last<=block.to?lo-1:-1;
}

const pairedBoxProps=['--it-pair-left','--it-pair-top','--it-pair-width','--it-pair-height'];
function clearFormulaPaint(target){
  if(!target)return;
  target.removeAttribute('data-it-paired-formula');
  target.removeAttribute('data-it-paired-box');
  for(const name of pairedBoxProps)target.style.removeProperty(name);
}
function fitFormulaPaint(target){
  if(!target?.closest('.katex-display'))return;
  // KaTeX renders display .katex as a full-width block. The direct bases,
  // not that block (or the equation number), are the visible expression.
  // Percentages keep the result correct under the reader's CSS zoom.
  const box=target.getBoundingClientRect();
  const parts=[...target.querySelectorAll(':scope > .katex-html > .base')]
    .map(node=>node.getBoundingClientRect()).filter(rect=>rect.width>0&&rect.height>0);
  if(!box.width||!box.height||!parts.length){
    target.removeAttribute('data-it-paired-box');return;
  }
  // Horizontal ink may extend beyond the block; the native display scroller clips it.
  const left=Math.min(...parts.map(rect=>rect.left));
  const right=Math.max(...parts.map(rect=>rect.right));
  const top=Math.max(box.top,Math.min(...parts.map(rect=>rect.top)));
  const bottom=Math.min(box.bottom,Math.max(...parts.map(rect=>rect.bottom)));
  if(right<=left||bottom<=top){target.removeAttribute('data-it-paired-box');return;}
  const values=[(left-box.left)/box.width,(top-box.top)/box.height,(right-left)/box.width,(bottom-top)/box.height];
  values.forEach((value,i)=>{
    const property=pairedBoxProps[i],next=(value*100).toFixed(3)+'%';
    if(target.style.getPropertyValue(property)!==next)target.style.setProperty(property,next);
  });
  target.setAttribute('data-it-paired-box','');
}

export function mountInstantSourceCue({scroll,rendered,snapshot,resolveFormula=()=>null,markSource=()=>{}}){
  let pending=0,frame=0,expiry=0,geometryFrame=0,active=null;
  const refreshGeometry=()=>{
    if(!active?.persistent||geometryFrame)return;
    const target=active.target;
    geometryFrame=requestAnimationFrame(()=>{
      geometryFrame=0;
      if(active?.target===target&&active.persistent)fitFormulaPaint(target);
    });
  };
  if(scroll.ownerDocument.defaultView.ResizeObserver){
    const resize=new scroll.ownerDocument.defaultView.ResizeObserver(refreshGeometry);
    resize.observe(scroll);resize.observe(rendered);
  }
  const clearMark=()=>{
    clearTimeout(expiry);
    if(active){
      active.block.removeAttribute('data-source-cue');
      clearFormulaPaint(active.target);
      active.block.removeAttribute('data-source-cue-formula');
      active.block.style.removeProperty('--source-cue-offset');
      active=null;
      markSource(false);
    }
  };
  const clearPending=()=>{clearTimeout(pending);cancelAnimationFrame(frame);pending=frame=0;};
  const clear=()=>{clearPending();clearMark();};
  const blockFor=state=>{
    if(!state?.blocks||scroll.hidden||!scroll.clientWidth||!scroll.clientHeight||state.bodyStart===null||
       Math.min(state.anchor,state.head)<state.bodyStart||
       (state.bodyEnd!==null&&Math.max(state.anchor,state.head)>=state.bodyEnd))return null;
    const index=sourceCueBlockIndex(state.blocks,state.anchor,state.head);
    const block=rendered.children[index];
    return block&&block.dataset.from===String(state.blocks[index].from)?{element:block,data:state.blocks[index]}:null;
  };
  function point({explicit=false,formula=null}={}){
    clearPending();
    const asked=snapshot();if(!asked){clearMark();return;}
    const paint=()=>{
      frame=0;
      const state=snapshot();
      if(!state||state.tab!==asked.tab||state.doc!==asked.doc||state.head!==asked.head||state.anchor!==asked.anchor){clearMark();return;}
      const matched=blockFor(state),block=matched?.element;
      if(!block||(formula&&!block.contains(formula))){clearMark();return;}
      const exact=resolveFormula(state,matched.data,block);
      const target=exact||formula;
      const persistent=!!exact;
      if(active?.block===block&&active.target===target&&active.persistent===persistent&&!explicit)return;
      const rect=block.getBoundingClientRect(),viewport=scroll.getBoundingClientRect();
      const top=Math.max(rect.top+1,viewport.top+scroll.clientTop+glassViewportInset(scroll)+3);
      const bottom=Math.min(rect.bottom,viewport.bottom)-markHeight;
      if(bottom<top){clearMark();return;}
      const mathBox=target?.getBoundingClientRect();
      if(persistent&&(!mathBox?.height||mathBox.bottom<=top||mathBox.top>=viewport.bottom-1)){clearMark();return;}
      const naturalY=mathBox?.height?mathBox.top+(mathBox.height-markHeight)/2:rect.top+4;
      const offset=Math.round(Math.max(top,Math.min(bottom,naturalY))-rect.top);
      if(active?.block!==block)clearMark();
      else {
        clearTimeout(expiry);
        if(active.target!==target||!persistent)clearFormulaPaint(active.target);
      }
      active={block,doc:state.doc,tab:state.tab,target,persistent};
      if(persistent){target.setAttribute('data-it-paired-formula','');fitFormulaPaint(target);}
      block.style.setProperty('--source-cue-offset',offset+'px');
      block.setAttribute('data-source-cue','');
      block.toggleAttribute('data-source-cue-formula',persistent);
      markSource(persistent);
      if(!persistent)expiry=setTimeout(clearMark,visibleMs);
    };
    if(explicit)frame=requestAnimationFrame(paint);
    else pending=setTimeout(()=>{pending=0;frame=requestAnimationFrame(paint);},settleMs);
  }
  function revalidate(){
    if(!active)return;
    const state=snapshot();
    if(!state||state.doc!==active.doc||state.tab!==active.tab||blockFor(state)?.element!==active.block||
       (active.target&&!active.block.contains(active.target)))clearMark();
    else refreshGeometry();
  }
  scroll.addEventListener('wheel',clear,{passive:true});
  return {point,clear,revalidate};
}
