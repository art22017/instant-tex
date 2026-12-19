import './build-feedback.css';

// Short-lived feedback belongs to the one workbench bar, not over the
// document. Keep the announcement mounted even in the Source-only layout.
export function mountBuildFeedback(){
  const local=document.createElement('span');
  local.id='workspace-build-status';local.hidden=true;
  const summary=document.createElement('span');summary.className='build-feedback-summary';summary.setAttribute('aria-hidden','true');
  local.append(summary);
  const live=document.createElement('span');
  live.id='workspace-build-notice';live.setAttribute('role','status');
  live.setAttribute('aria-live','polite');live.setAttribute('aria-atomic','true');
  document.body.append(live);
  let owner=null,phase=null,timer=0;
  function dismiss(){
    clearTimeout(timer);timer=0;summary.textContent='';local.hidden=true;
  }
  function show({id,kind,label,speech,visible}){
    owner=id;phase=kind;dismiss();
    // Replace the text node so successive deliberate repeats are exposed as
    // events even if the message string has not changed.
    live.replaceChildren(document.createTextNode(speech));
    if(visible&&label){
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
