import {iconElement} from './icons.js';
import {tabTitle} from './tab-title.js';

/** A shared document pane, with a real ARIA tablist and separate close buttons.
 * The close layer is visually aligned, never a DOM descendant of a tab. */
export function mountDocumentTabs({list, closes, panel, activate, close}) {
  const nodes=new Map(), rail=list.closest('#document-tabs'), track=list.parentElement;
  let trackWidths='';
  let tabs=[], entry=null, selectedTab=null, ordinal=0;
  let railWidth=rail?.clientWidth, railSpan=rail?.scrollWidth, followedOffset=rail?.scrollLeft, follow=true;

  function railBounds() {
    const start=rail.getBoundingClientRect().left+rail.clientLeft;
    return [start,start+rail.clientWidth];
  }
  function isInView(label) {
    if(!label?.isConnected||!rail?.clientWidth)return false;
    const [start,end]=railBounds(),rect=label.getBoundingClientRect();
    return rect.left>=start-.5&&rect.right<=end+.5;
  }
  function reflectOverflow() {
    const before=rail.scrollLeft>.5, after=rail.scrollWidth-rail.clientWidth-rail.scrollLeft>.5;
    const state=before?(after?'both':'start'):(after?'end':'');
    if(state){if(rail.dataset.tabOverflow!==state)rail.dataset.tabOverflow=state;}
    else if(rail.dataset.tabOverflow)delete rail.dataset.tabOverflow;
  }
  function reveal(label) {
    if(!label?.isConnected||!rail?.clientWidth)return;
    const [start,end]=railBounds(),rect=label.getBoundingClientRect();
    const delta=rect.width>rail.clientWidth||rect.left<start ? rect.left-start :
      rect.right>end ? rect.right-end : 0;
    // Only the tab rail moves; its close overlay shares the same scroll box.
    if(Math.abs(delta)>.5)rail.scrollLeft+=delta;
    followedOffset=rail.scrollLeft;follow=true;reflectOverflow();
  }

  const Resize=list.ownerDocument.defaultView?.ResizeObserver;
  if(rail){
    rail.addEventListener('wheel',e=>{
      if(e.defaultPrevented||e.ctrlKey||e.metaKey||e.altKey)return;
      if(e.deltaX||e.shiftKey&&e.deltaY){follow=false;return;}
      if(!e.deltaY||!e.cancelable)return;
      const limit=rail.scrollWidth-rail.clientWidth;
      if(limit<=0)return;
      // A regular mouse can browse this horizontal strip without holding
      // Shift. Leave trackpad, pinch and scroll-edge behavior to the browser.
      const unit=e.deltaMode===1?16:e.deltaMode===2?rail.clientWidth:1;
      const next=Math.max(0,Math.min(limit,rail.scrollLeft+e.deltaY*unit));
      if(Math.abs(rail.scrollLeft-next)<.5)return;
      e.preventDefault();follow=false;rail.scrollLeft=next;
    },{passive:false});
    rail.addEventListener('scroll',()=>{
      // Capture user/native scrolling on stable geometry. A track/viewport
      // resize can itself move scrollLeft without manual input.
      if(rail.clientWidth===railWidth&&rail.scrollWidth===railSpan&&Math.abs(rail.scrollLeft-followedOffset)>1)follow=false;
      reflectOverflow();
    },{passive:true});
    if(Resize){
      const sizes=new Resize(()=>{
        reflectOverflow();
        const width=rail.clientWidth, span=rail.scrollWidth;
        if(width===railWidth&&span===railSpan)return;
        railWidth=width;railSpan=span;
        if(!follow)return;
        const focused=list.ownerDocument.activeElement;
        reveal(rail.contains(focused)&&focused.matches('.tab-label,.tab-close') ?
          focused : nodes.get(selectedTab)?.label);
      });
      sizes.observe(rail);sizes.observe(track);
    }
  }

  function setEntry(tab,{focus=false}={}) {
    if(!nodes.has(tab))return;
    entry=tab;
    for(const [doc,ui] of nodes) {
      ui.label.tabIndex=doc===entry?0:-1;
      // All close controls stay clickable. The tab sequence exposes the close
      // button of the current tab stop; Delete also works from every tab.
      ui.close.tabIndex=doc===entry?0:-1;
    }
    if(focus){
      const label=nodes.get(tab).label;
      label.focus({preventScroll:true});
      reveal(label);
    }
  }

  function makeTab(tab) {
    const label=document.createElement('button'), dismiss=document.createElement('button');
    label.className='document-tab tab-label';
    const filename=document.createElement('span');
    const stem=document.createElement('bdi'), tail=document.createElement('span'), ending=document.createElement('bdi');
    filename.className='tab-file-name';stem.className='tab-stem';tail.className='tab-tail';
    filename.setAttribute('aria-hidden','true');tail.append(ending);filename.append(stem,tail);label.append(filename);
    label.type=dismiss.type='button';
    label.id='document-tab-'+ ++ordinal;
    label.setAttribute('role','tab');
    label.setAttribute('aria-controls',panel.id);
    label.setAttribute('aria-keyshortcuts','Delete');
    label.onclick=event=>activate(tab,event.detail===0?'tab':'editor');
    label.onfocus=()=>setEntry(tab);
    label.onmousedown=event=>{if(event.button===1)event.preventDefault();};
    label.onauxclick=event=>{if(event.button===1){event.preventDefault();void close(tab,{keepActive:tab!==selectedTab});}};
    label.onkeydown=event=>{
      if(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||event.isComposing)return;
      const index=tabs.indexOf(tab),last=tabs.length-1;
      let next;
      switch(event.key) {
        case 'ArrowLeft': next=tabs[index>0?index-1:last]; break;
        case 'ArrowRight': next=tabs[index<last?index+1:0]; break;
        case 'Home': next=tabs[0]; break;
        case 'End': next=tabs[last]; break;
        case 'Delete': event.preventDefault();if(!event.repeat)void close(tab);return;
        default:return;
      }
      event.preventDefault();
      setEntry(next,{focus:true});
    };
    dismiss.className='tab-close';
    dismiss.append(iconElement('close',dismiss.ownerDocument));
    // The aligned close control is not a descendant of the ARIA tab. Share
    // pointer paint with its own label without letting either target move.
    label.onpointerenter=event=>{if(event.pointerType!=='touch')dismiss.setAttribute('data-tab-hover','');};
    label.onpointerleave=()=>dismiss.removeAttribute('data-tab-hover');
    dismiss.onpointerenter=event=>{if(event.pointerType!=='touch')label.setAttribute('data-close-hover','');};
    dismiss.onpointerleave=()=>label.removeAttribute('data-close-hover');
    dismiss.onfocus=()=>setEntry(tab);
    // A mouse closing a background file should not pan a visible active tab
    // away. Keyboard deletion keeps the normal adjacent-tab traversal.
    dismiss.onclick=event=>close(tab,{keepActive:event.detail>0&&tab!==selectedTab&&isInView(nodes.get(selectedTab)?.label)});
    return {label,close:dismiss,stem,ending,tail};
  }

  function render(documents,active) {
    tabs=[...documents];
    rail.dataset.tabDensity=tabs.length<=2?'few':tabs.length<=5?'normal':'many';
    for(const [tab,ui] of nodes)if(!tabs.includes(tab)) {
      ui.label.remove();ui.close.remove();nodes.delete(tab);
    }
    const columns=[],minimums=[],fit=[];
    for(const [i,tab] of tabs.entries()) {
      if(!nodes.has(tab))nodes.set(tab,makeTab(tab));
      const ui=nodes.get(tab), selected=tab===active;
      // Preserve focus and animation across dirty-state changes and IME input.
      if(list.children[i]!==ui.label)list.insertBefore(ui.label,list.children[i]??null);
      if(closes.children[i]!==ui.close)closes.insertBefore(ui.close,closes.children[i]??null);
      const name=typeof tab.name==='string'&&tab.name?tab.name:'Untitled.tex';
      if(ui.name!==name){
        ui.name=name;
        const parts=tabTitle(name);
        ui.stem.textContent=parts.start;ui.ending.textContent=parts.end;ui.tail.hidden=!parts.end;
        ui.label.title=name;ui.width=parts.width;ui.minimum=parts.minimum;
      }
      ui.close.toggleAttribute('data-current-file',selected);
      ui.close.toggleAttribute('data-unsaved',Boolean(tab.dirty));
      ui.label.toggleAttribute('data-unsaved',Boolean(tab.dirty));
      ui.close.title=tab.dirty?'Unsaved changes. Close '+name:'Close '+name;
      // Both layers use exactly the same columns. A short rail can fit a
      // handful of tabs between their usable minimum and their natural size.
      const maximum='min('+ui.width+'px,var(--file-tab-width))';
      const minimum='min('+ui.minimum+'px,var(--file-tab-width))';
      columns.push(maximum);minimums.push(minimum);fit.push('minmax('+minimum+','+maximum+')');
      ui.label.setAttribute('aria-label',tab.dirty?name+', unsaved changes':name);
      ui.label.setAttribute('aria-selected',String(selected));
      ui.label.classList.toggle('active',selected);
      ui.close.setAttribute('aria-label','Close '+name);
    }
    const nextWidths=columns.join(' '), fitWidths=fit.join(' '), signature=nextWidths+'|'+fitWidths;
    if(signature!==trackWidths){
      trackWidths=signature;
      const basis=cols=>cols.length?`calc(${cols.join(' + ')} + ${cols.length-1} * var(--file-tab-gap,3px))`:'0px';
      rail.style.setProperty('--file-tab-columns',nextWidths);
      rail.style.setProperty('--file-tab-fit-columns',fitWidths);
      rail.style.setProperty('--file-tab-ideal-basis',basis(columns));
      rail.style.setProperty('--file-tab-min-basis',basis(minimums));
    }
    if(!nodes.has(entry))entry=active||tabs[0];
    setEntry(entry);
    if(nodes.has(active))panel.setAttribute('aria-labelledby',nodes.get(active).label.id);
    else panel.removeAttribute('aria-labelledby');
    // Updating a filename or dirty marker must not restart a manual rail scroll.
    if(active!==selectedTab){
      selectedTab=active;
      reveal(nodes.get(active)?.label);
    }
  }

  return {render,setEntry};
}

