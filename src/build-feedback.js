import './build-feedback.css';
import {icon} from './icons.js';

// Normal progress stays in the workbench. A failed manual build has one
// local recovery action even if the tab strip has no space for a label.
export function mountBuildFeedback(){
  const local=document.createElement('span');
  local.id='workspace-build-status';local.hidden=true;
  const summary=document.createElement('span');summary.className='build-feedback-summary';summary.setAttribute('aria-hidden','true');
  local.append(summary);
  const live=document.createElement('span');
  live.id='workspace-build-notice';live.setAttribute('role','status');
  live.setAttribute('aria-live','polite');live.setAttribute('aria-atomic','true');
  document.body.append(live);
  const advice=document.createElement('aside');
  advice.id='build-advice';advice.hidden=true;advice.setAttribute('aria-labelledby','build-advice-title');
  advice.innerHTML=`<strong id="build-advice-title"></strong><p></p><button type="button" class="build-action"></button>
    <button type="button" class="build-dismiss" aria-label="Dismiss PDF message">${icon('close')}</button>`;
  document.body.append(advice);
  const action=advice.querySelector('.build-action');
  const trigger=()=>document.getElementById('it-typeset');
  let owner=null,phase=null,timer=0;
  function dismiss(){
    clearTimeout(timer);timer=0;summary.textContent='';local.hidden=true;
    if(advice.contains(document.activeElement))trigger()?.focus({preventScroll:true});
    advice.hidden=true;action.onclick=null;
  }
  advice.querySelector('.build-dismiss').onclick=dismiss;
  document.addEventListener('pointerdown',e=>{
    if(!advice.hidden&&!advice.contains(e.target))dismiss();
  },true);
  document.addEventListener('keydown',e=>{
    if(!advice.hidden&&e.key==='Escape'&&!e.defaultPrevented&&!e.isComposing&&!document.querySelector('dialog[open]')){
      e.preventDefault();dismiss();
    }
  });
  function show({id,kind,label,speech,visible,recovery}){
    owner=id;phase=kind;dismiss();
    // Replace the text node so successive deliberate repeats are exposed as
    // events even if the message string has not changed.
    live.replaceChildren(document.createTextNode(speech));
    if(visible&&recovery&&!document.querySelector('dialog[open]')){
      advice.querySelector('strong').textContent=label;
      advice.querySelector('p').textContent=speech;
      action.textContent=recovery.name;
      action.onclick=()=>{dismiss();recovery.run();};
      const bounds=trigger()?.closest('#it-primary-tools')?.getBoundingClientRect();
      advice.style.right='clamp(8px, '+(innerWidth-(bounds?.right||innerWidth))+'px, 100vw - 346px)';
      advice.hidden=false;
    }else if(visible&&label){
      local.dataset.kind=kind;summary.textContent=label;local.hidden=false;
      if(kind!=='building')timer=setTimeout(dismiss,4400);
    }
  }
  function reset(){
    dismiss();live.textContent='';owner=phase=null;
  }
  function finish(id){
    if(owner===id&&phase==='building')reset();
  }
  return {show,dismiss,reset,finish,mount:slot=>slot?.append(local)};
}
