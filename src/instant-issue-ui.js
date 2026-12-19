import './instant-issue.css';
import {instantIssueDelay} from './instant-diagnostics.js';
import {iconElement} from './icons.js';
import {glassViewportInset} from './glass-viewport.js';

const previousLabel=kind=>({
  text:'Previous paragraph shown',
  math:'Previous equation shown',
  heading:'Previous heading shown',
}[kind]??'Previous preview shown');
const entries=new WeakMap();

function fitHint(marker,tip,fragment=null,point=null){
  const scroll=marker.closest('#preview-scroll');
  if(!scroll||!marker.offsetHeight||!tip.getClientRects().length)return;
  const button=marker.getBoundingClientRect(),port=scroll.getBoundingClientRect(),gap=6;
  const left=port.left+scroll.clientLeft,right=left+scroll.clientWidth,usableTop=port.top+glassViewportInset(scroll);
  const lines=fragment?[...fragment.getClientRects()].filter(r=>r.height>0&&r.bottom>usableTop&&r.top<port.bottom):[];
  // Even a keyboard or margin-triggered hint points to the exact fragment
  // if it is in view. No fabricated position when its line is off screen.
  const anchor=(point&&lines.find(r=>point.x>=r.left&&point.x<=r.right&&point.y>=r.top&&point.y<=r.bottom))
    ??lines[0]??button;
  tip.style.maxInlineSize=Math.max(1,right-left-14)+'px';
  const hint=tip.getBoundingClientRect(),below=port.bottom-anchor.bottom,above=anchor.top-usableTop;
  const x=Math.max(left+2,Math.min(anchor.left-6,right-2-hint.width));
  const upwards=below<hint.height+gap&&above>below;
  const top=upwards?anchor.top-hint.height-gap:anchor.bottom+gap;
  const tail=Math.max(8,Math.min(anchor.left+anchor.width/2-x,hint.width-8));
  tip.style.insetInlineStart=(x-button.left)+'px';
  tip.style.insetBlockStart=(top-button.top)+'px';
  tip.style.setProperty('--tip-tail',tail+'px');
  tip.toggleAttribute('data-point-up',!upwards);
}

function makeMarker(document){
  const marker=document.createElement('button'),tip=document.createElement('span');
  marker.type='button';marker.className='instant-issue-control';marker.title='';
  tip.className='instant-issue-tip';tip.setAttribute('aria-hidden','true');
  const title=document.createElement('span'),command=document.createElement('code'),
    retained=document.createElement('span'),action=document.createElement('span'),label=document.createElement('span');
  title.className='instant-issue-reason';command.className='instant-issue-command';retained.className='instant-issue-retained';
  action.className='instant-issue-jump';action.append(label,iconElement('chevron',document));
  // The same keyboard action can move from a paragraph query to the
  // precise missing word. Its text is live UI, never printed markup.
  const word=document.createElement('span');
  word.className='instant-issue-word';word.hidden=true;
  tip.append(title,command,retained,action);marker.append(word,tip);
  let frame=0,linger=0,fragment=null,point=null,concealed=null;
  const place=()=>{
    if(frame)return;
    frame=document.defaultView.requestAnimationFrame(()=>{frame=0;fitHint(marker,tip,fragment,point);});
  };
  const away=()=>{
    clearTimeout(linger);point=null;
    marker.removeAttribute('data-tip-pointer');
    marker.removeAttribute('data-tip-at-fragment');
  };
  const reset=()=>{marker.removeAttribute('data-tip-dismissed');place();};
  const hold=()=>{clearTimeout(linger);marker.setAttribute('data-tip-pointer','');reset();};
  const leave=e=>{
    const next=e.relatedTarget;
    if(next?.nodeType&&(marker.contains(next)||fragment?.contains(next)))return;
    clearTimeout(linger);linger=setTimeout(away,200);
  };
  marker.addEventListener('pointerenter',hold);marker.addEventListener('pointerleave',leave);
  marker.addEventListener('focus',reset);
  marker.paintHint=({reason,control,old,jump,description})=>{
    if(tip.dataset.explanation===description)return;
    tip.dataset.explanation=description;title.textContent=reason;
    command.hidden=!control;command.textContent=control;
    retained.hidden=!old;retained.textContent=old;
    label.textContent=jump;place();
  };
  const locate=(node,severity)=>{
    node.toggleAttribute('data-inline-issue',!!severity);
    if(severity)node.dataset.inlineIssue=severity;
  };
  marker.setInlineTarget=(next,severity,control,block)=>{
    // Only a matching native error replaces the (escaped) raw source. A
    // renderer limitation is not a compiler error and must keep its args.
    const raw=severity==='error'&&control?next?.querySelector(':scope > .tex-inline-unrendered'):null;
    const inText=!!raw;
    if(concealed!==raw){
      if(concealed)concealed.hidden=false;
      concealed=raw;
      if(concealed)concealed.hidden=true;
    }
    const host=inText?next:block;
    marker.toggleAttribute('data-in-text',inText);
    word.hidden=!inText;
    if(inText&&word.textContent!==control)word.textContent=control;
    if(host&&marker.parentNode!==host){
      const focused=document.activeElement===marker;
      host.prepend(marker);
      if(focused)marker.focus({preventScroll:true});
    }
    if(next!==fragment){
      if(fragment){locate(fragment,null);fragment.onpointerenter=fragment.onpointerleave=fragment.onclick=null;}
      away();fragment=next;
      if(fragment){
        fragment.onpointerenter=e=>{point={x:e.clientX,y:e.clientY};marker.setAttribute('data-tip-at-fragment','');hold();};
        fragment.onpointerleave=leave;
        fragment.onclick=e=>{
          if(e.detail!==1||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||e.target.closest('a,button')||
              !document.defaultView.getSelection()?.isCollapsed)return;
          e.stopPropagation();marker.click();
        };
      }
    }
    if(fragment)locate(fragment,severity);
  };
  return marker;
}

// A mouse reader can be hovering the explanation while keyboard focus is
// still in another pane. Escape belongs to the shown hint before the layout.
export function dismissInstantHints(rendered){
  const visible=[...rendered.querySelectorAll(
    '.instant-issue-control:not([data-tip-dismissed]):is(:hover,:focus-visible,[data-tip-pointer]) > .instant-issue-tip'
  )].filter(tip=>tip.getClientRects().length);
  for(const tip of visible)tip.parentElement.setAttribute('data-tip-dismissed','');
  return visible.length>0;
}

export function renderInstantIssue(blockElement,block,verified,reveal,sourceLine=null){
  const issue=verified??block.previewIssue,retained=!!block.retained;
  let entry=entries.get(blockElement);
  if(!issue&&!retained){
    if(entry){clearTimeout(entry.timer);entry.button.setInlineTarget(null);entry.button.remove();entries.delete(blockElement);}
    return;
  }
  const pos=issue?.site?.from??issue?.from??block.from;
  const key=JSON.stringify([issue?.command,pos,issue?.detail,retained,block.kind]);
  // Keep the focus target when compiler verification arrives. No warning
  // while a new control word is being typed. Current prose still updates.
  if(entry?.key!==key){
    if(entry)clearTimeout(entry.timer);
    const button=entry?.button??makeMarker(blockElement.ownerDocument);
    entry={key,button,settled:false,timer:null};
    entries.set(blockElement,entry);
    entry.timer=setTimeout(()=>{
      entry.settled=true;entry.timer=null;
      if(entries.get(blockElement)===entry&&blockElement.contains(button)){button.hidden=false;entry.showFragment?.();}
    },instantIssueDelay);
  }
  const {button}=entry;
  button.hidden=!verified&&!entry.settled;
  const severity=verified?'error':'warning';
  const fragment=!retained&&Number.isInteger(issue?.fragmentId)?
    blockElement.querySelector('[data-instant-fragment="'+issue.fragmentId+'"]'):null;
  entry.showFragment=()=>button.setInlineTarget(button.hidden?null:fragment,severity,issue?.command,blockElement);
  entry.showFragment();
  if(button.dataset.severity!==severity){
    button.dataset.severity=severity;
    button.querySelector(':scope > svg')?.remove();button.prepend(iconElement(severity,button.ownerDocument));
  }
  button.toggleAttribute('data-retained',retained);
  const old=retained?previousLabel(block.kind):'';
  const reason=verified?'LaTeX error':'Not rendered by Instant';
  const name=issue?reason+': '+issue.command:old;
  const status=old&&issue?old+'. ':issue?.detail==='formatting'?'Current text is shown without this formatting. ':
    issue?.detail==='source'?(verified&&fragment?'The unresolved command is shown in place. ':'This command is shown as source. '):'';
  const jump=sourceLine?'Jump to line '+sourceLine:'Jump to source';
  const cause=verified?.compilerMessage??(!verified&&issue?.detail==='formatting'?'Formatting omitted':issue?reason:old);
  const help=(verified?.compilerMessage?verified.compilerMessage+'. ':'')+status+jump+'.'+
    (!verified&&issue?' This does not mean LaTeX rejects the command.':'');
  button.setAttribute('aria-label',name);
  button.setAttribute('aria-description',help);
  const summary=!verified&&issue?.detail==='formatting'?'Instant skipped '+issue.command+' formatting.':name;
  button.paintHint({reason:cause,control:issue?.command??'',old:old&&issue?old:'',jump,
    description:[summary,cause!==name?cause:'',old&&issue?old:'',jump].filter(Boolean).join('\n')});
  button.onclick=()=>{button.setAttribute('data-tip-dismissed','');reveal(pos);};
}
