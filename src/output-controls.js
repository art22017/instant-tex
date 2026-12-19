import {createElement,ZoomIn,ChevronDown,ChevronLeft,ChevronRight,LocateFixed} from 'lucide';
import './pdf-quick-actions.css';

import {mountZoomStepper} from './zoom-stepper.js';

// One fixed title-bar slot shows the active output zoom. PDF pages and
// actions use the same disclosure at every width, so switching output can
// never move either mode button or introduce a second row.
export function mountOutputControls({tabs,liveTab,pdfTab,pdfPaging,pdfActions,pdfZoom}) {
  const doc=tabs.ownerDocument,win=doc.defaultView;
  const pdfPanel=doc.getElementById(pdfTab.getAttribute('aria-controls'));
  const add=(tag,id)=>{const el=doc.createElement(tag);el.id=id;return el;};
  const tools=add('div','it-output-tools');
  const toggle=add('button','it-output-actions-toggle');toggle.type='button';
  const viewLabel=add('span','it-output-view-label');viewLabel.append(createElement(ZoomIn,{width:17,height:17,'aria-hidden':'true',focusable:'false'}));
  const pageValue=add('span','it-output-page-value');pageValue.hidden=true;pageValue.setAttribute('aria-hidden','true');
  const zoomValue=add('span','it-output-zoom-value');zoomValue.textContent='100%';
  toggle.append(viewLabel,pageValue,zoomValue,createElement(ChevronDown,{width:12,height:12,'aria-hidden':'true',focusable:'false'}));
  toggle.setAttribute('aria-controls','it-output-actions');toggle.setAttribute('aria-expanded','false');
  const popup=add('div','it-output-actions');popup.hidden=true;popup.inert=true;popup.setAttribute('role','group');
  const liveOptions=add('div','it-instant-options'),pdfOptions=add('div','it-pdf-options');pdfOptions.hidden=true;
  const pdfDisplay=add('div','it-pdf-display');
  const controls=doc.createElement('div');controls.hidden=true;
  const park=field=>{field.hidden=true;field.tabIndex=-1;controls.append(field);};
  let mode='live',ready=false,pdfPage=null,fitPercent=null,instantValue=null,instantStepper=null;
  park(pdfZoom);const pdfStepper=mountZoomStepper({host:pdfDisplay,field:pdfZoom,kind:'PDF',fitPercent:()=>fitPercent});
  pdfOptions.append(pdfPaging,pdfDisplay,pdfActions);popup.append(liveOptions,pdfOptions,controls);tools.append(toggle);
  // Optional one-click counterparts live only in genuinely spare title drag
  // space. The native pager remains the only owner of page and source sync.
  const quick=add('span','it-pdf-quick-actions');
  let recentlyFocusedQuick=null,quickResizeObserver=null;
  quick.setAttribute('role','group');quick.setAttribute('aria-label','PDF navigation');quick.hidden=true;
  const makeQuick=(name,Icon,target)=>{
    const button=doc.createElement('button');button.type='button';
    button.title=name;button.setAttribute('aria-label',name);
    button.append(createElement(Icon,{width:15,height:15,'aria-hidden':'true',focusable:'false'}));
    button.onclick=()=>{
      const real=target();if(!real||real.disabled||real.hidden)return;
      close(false,true);real.click();
    };
    quick.append(button);return {button,target};
  };
  const prevQuick=makeQuick('Previous PDF page',ChevronLeft,()=>pdfPaging.querySelector('.pdf-prev'));
  const nextQuick=makeQuick('Next PDF page',ChevronRight,()=>pdfPaging.querySelector('.pdf-next'));
  const syncQuick=makeQuick('Find editor cursor in PDF',LocateFixed,()=>pdfActions.querySelector('.pdf-locate'));
  function refillQuickFocus(){
    const before=recentlyFocusedQuick;
    if(!before||before.getClientRects().length)return;
    const active=doc.activeElement;
    recentlyFocusedQuick=null;
    if(active===doc.body||active===before)(toggle.disabled?activeTab():toggle).focus({preventScroll:true});
  }
  doc.addEventListener('focusin',event=>{
    if(quick.contains(event.target))recentlyFocusedQuick=event.target;
    else if(event.target!==doc.body)recentlyFocusedQuick=null;
  });
  doc.addEventListener('pointerdown',event=>{
    if(!quick.contains(event.target)&&!event.target.closest('#it-window-edges'))recentlyFocusedQuick=null;
  },true);
  function updateQuick(){
    const visible=mode==='pdf'&&ready&&!!pdfPage;
    const mayPage=visible&&pdfPage.count>1;
    const nativeSync=syncQuick.target();
    const maySync=visible&&!!nativeSync&&!nativeSync.hidden&&!nativeSync.disabled;
    quick.hidden=!(mayPage||maySync);
    for(const action of [prevQuick,nextQuick]){
      action.button.hidden=!mayPage;
      action.button.setAttribute('aria-disabled',String(!mayPage||!!action.target()?.disabled));
    }
    syncQuick.button.hidden=!maySync;
    refillQuickFocus();
  }
  if(win.MutationObserver){
    const changes=new win.MutationObserver(updateQuick);
    for(const node of [pdfPaging,pdfActions])changes.observe(node,{subtree:true,childList:true,attributes:true,attributeFilter:['disabled','hidden']});
  }
  const activeTab=()=>mode==='pdf'?pdfTab:liveTab;
  const fields=()=>[...popup.querySelectorAll('button:not(:disabled), input:not(:disabled)')]
    .filter(el=>el.tabIndex>=0&&el.getClientRects().length);
  const isWithin=el=>popup.contains(el)||toggle.contains(el);
  const focusFirst=()=>{
    const pageEntry=mode==='pdf'?pdfPaging.querySelector('.pdf-page-entry:not(:disabled)'):null;
    (pageEntry||fields()[0])?.focus({preventScroll:true});
    pageEntry?.select();
  };
  function place(){
    if(popup.hidden)return;
    const bounds=toggle.getBoundingClientRect(),margin=6;
    const area=mode==='pdf'?pdfPanel?.getBoundingClientRect():null;
    const left=area?.width?Math.max(margin,area.left+margin):margin;
    const right=Math.min(doc.documentElement.clientWidth,area?.width?area.right:Infinity)-margin;
    if(area?.width)popup.style.setProperty('--pdf-view-space',Math.max(0,right-left)+'px');
    // Keep an edge under the trigger when possible, but put the PDF utility
    // over the reader's outer edge, never on top of the source editor.
    const anchor=area?.width?bounds.right-22:bounds.right-popup.offsetWidth;
    popup.style.left=Math.max(left,Math.min(anchor,right-popup.offsetWidth))+'px';
    const top=Math.max(margin,Math.min(bounds.bottom+4,win.innerHeight-margin-popup.offsetHeight));
    popup.style.top=top+'px';
  }
  function close(restore=false,immediate=false){
    if(popup.hidden)return;
    popup.toggleAttribute('data-immediate-close',immediate);
    popup.inert=true;popup.hidden=true;toggle.setAttribute('aria-expanded','false');
    if(restore)(toggle.disabled?activeTab():toggle).focus({preventScroll:true});
  }
  toggle.onclick=event=>{
    if(!popup.hidden){close(true);return;}
    if(toggle.disabled)return;
    popup.removeAttribute('data-immediate-close');
    popup.hidden=false;popup.inert=false;toggle.setAttribute('aria-expanded','true');place();
    // Keyboard activation goes straight to the page number. Opening to
    // browse or zoom with a pointer shouldn't select text unsolicited.
    if(event.detail)toggle.focus({preventScroll:true});
    else focusFirst();
  };
  toggle.addEventListener('keydown',e=>{
    if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||e.isComposing)return;
    if(e.key==='Tab'&&!popup.hidden){e.preventDefault();focusFirst();return;}
    if(mode!=='pdf'||!ready)return;
    const direction=e.key==='PageUp'?'.pdf-prev':e.key==='PageDown'?'.pdf-next':null;
    const page=direction&&pdfPaging.querySelector(direction);
    if(page&&!page.disabled){e.preventDefault();page.click();}
  });
  doc.addEventListener('pointerdown',e=>{
    if(!isWithin(e.target))close(false,quick.contains(e.target));
  },true);
  doc.addEventListener('focusin',e=>{
    if(!isWithin(e.target))close(false,quick.contains(e.target)||!!e.target.closest('.pdf-text'));
  });
  // A preset lives in a portal that is dismissed when another surface takes
  // focus. Give that surface a visible return target before its opener runs.
  // Let the existing document handlers execute the shortcut exactly once.
  win.addEventListener('keydown',e=>{
    if(popup.hidden||!isWithin(e.target)||e.defaultPrevented||e.repeat||
       e.isComposing||e.keyCode===229||e.altKey||e.getModifierState('AltGraph'))return;
    const mod=e.ctrlKey||e.metaKey,key=e.key.toLowerCase();
    const guide=e.key==='F1'&&!mod&&!e.shiftKey;
    const file=mod&&(key==='n'||key==='o'||key==='s'||(key==='t'&&!e.shiftKey)||
      e.code==='KeyS'||(e.code==='KeyN'&&key==='т')||(e.code==='KeyO'&&key==='щ'));
    if(guide||file)close(true,true);
  },true);
  doc.addEventListener('keydown',e=>{
    if(e.key!=='Escape'||e.defaultPrevented||e.isComposing||popup.hidden||!isWithin(e.target))return;
    (mode==='pdf'?pdfStepper:instantStepper)?.cancel();e.preventDefault();e.stopImmediatePropagation();close(true);
  },true);
  popup.addEventListener('click',e=>{
    if(e.target.closest('.pdf-locate:not(:disabled)'))close(true,true);
  },true);
  popup.addEventListener('keydown',e=>{
    if(e.key!=='Tab')return;
    const all=fields(),at=e.shiftKey?all[0]:all.at(-1);
    // Continue in the actual workbench tab order after the last field even
    // though the disclosure is attached to body to avoid chrome clipping.
    if(e.target!==at)return;
    e.preventDefault();close(true);
    if(!e.shiftKey){
      const chrome=[...toggle.closest('header').querySelectorAll('button:not(:disabled), select:not(:disabled), [tabindex="0"]')]
        .filter(el=>el.tabIndex>=0&&el.getClientRects().length);
      (chrome[chrome.indexOf(toggle)+1]||activeTab()).focus({preventScroll:true});
    }
  });
  win.addEventListener('resize',()=>{place();refillQuickFocus();});
  if(win.ResizeObserver){const fit=new win.ResizeObserver(place);fit.observe(popup);if(pdfPanel)fit.observe(pdfPanel);}
  function reflectZoom(){
    const pdf=mode==='pdf';
    const pdfValue=pdfZoom.value==='fit'?'Fit':pdfZoom.selectedOptions[0]?.textContent||'Fit';
    const value=pdf?(ready?pdfValue:'—'):(instantValue?.textContent||'100%');
    if(zoomValue.textContent!==value)zoomValue.textContent=value;
    const reading=pdf&&ready?pdfPage:null, ratio=reading?`${reading.index}/${reading.count}`:'';
    if(pageValue.textContent!==ratio)pageValue.textContent=ratio;
    pageValue.hidden=!reading;toggle.toggleAttribute('data-pdf-page',!!reading);
    toggle.toggleAttribute('data-pdf-page-long',ratio.length>3);
    toggle.toggleAttribute('data-pdf-page-tight',ratio.length>5);
    const selection=reading?`page ${reading.index} of ${reading.count}, `:'';
    const name=reading?'View '+ratio:'View '+value;
    const detail=pdf?(ready?`PDF: ${selection}zoom ${value==='Fit'?'Fit page width'+(fitPercent?' ('+fitPercent+'%)':''):value}. Page Up / Down to navigate.`:'PDF controls unavailable until there is a current PDF.'):`Instant zoom: ${value}`;
    if(toggle.getAttribute('aria-label')!==name)toggle.setAttribute('aria-label',name);
    if(toggle.getAttribute('aria-description')!==detail){toggle.setAttribute('aria-description',detail);toggle.title=detail;}
  }
  function setPdfPage(index,count,scale=null){
    if(pdfPage?.index===index&&pdfPage?.count===count&&fitPercent===scale)return;
    pdfPage=Number.isSafeInteger(index)&&Number.isSafeInteger(count)&&index>0&&index<=count?{index,count}:null;
    fitPercent=Number.isFinite(scale)&&scale>0?Math.round(scale):null;
    reflectZoom();pdfStepper.update();updateQuick();
  }
  pdfZoom.addEventListener('change',reflectZoom);
  function mount(slot,instantZoom){
    if(!slot)return;
    if(instantZoom){park(instantZoom);instantStepper=mountZoomStepper({host:liveOptions,field:instantZoom,kind:'Instant'});}
    instantValue=doc.getElementById('zoom-label');
    if(instantValue)new win.MutationObserver(()=>{reflectZoom();instantStepper?.update();}).observe(instantValue,{childList:true,characterData:true,subtree:true});
    slot.append(tabs,tools);
    const quickHost=slot.closest('header')?.querySelector('.it-drag-space');
    if(quickHost){
      quickHost.append(quick);
      if(win.ResizeObserver){quickResizeObserver=new win.ResizeObserver(refillQuickFocus);quickResizeObserver.observe(quickHost);}
    }
    doc.body.append(popup);reflectZoom();updateQuick();
  }
  function setMode(next,isReady){
    const changed=mode!==next||ready!==isReady;
    mode=next;ready=isReady;liveOptions.hidden=mode!=='live';pdfOptions.hidden=mode!=='pdf'||!ready;
    if(mode!=='pdf'||!ready){pdfPage=null;fitPercent=null;}
    popup.setAttribute('aria-label',mode==='pdf'?'PDF view controls':'Instant zoom');
    popup.toggleAttribute('data-pdf-view',mode==='pdf');
    toggle.disabled=mode==='pdf'&&!ready;
    if(mode==='pdf'&&ready)toggle.setAttribute('aria-keyshortcuts','PageUp PageDown');
    else toggle.removeAttribute('aria-keyshortcuts');
    reflectZoom();updateQuick();(mode==='pdf'?pdfStepper:instantStepper)?.update();
    if(changed)close(popup.contains(doc.activeElement));
    place();
  }
  return {mount,setMode,setPdfPage,close,hasFocus:()=>popup.contains(doc.activeElement)};
}
