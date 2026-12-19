import './codex-ui.css';
import {iconElement} from './icons.js';
import {mountUtilityChoice} from './utility-choice.js';

const STATUSES={
  signed_out:'Ask about this document or review proposed edits.',
  connecting:'Connecting to ChatGPT…',
  device_code:'Enter this code on the OpenAI sign-in page.',
  ready:'Signed in to ChatGPT for this session.',
};

function transport(){
  const runtime=window.__TAURI__;
  if(!runtime?.core?.invoke||!runtime?.event?.listen)return null;
  return{
    invoke:(command,value=null)=>runtime.core.invoke('dispatch',{command:'codex-'+command,value})
      .catch(error=>{throw new Error(typeof error==='string'?error:'Could not connect to Codex.');}),
    listen:fn=>runtime.event.listen('codex-status',({payload})=>fn(payload)),
  };
}
export function initCodexUI({$,api,onChange=()=>{},wire=transport()}){
  const panel=$('ai-panel'),settings=document.createElement('section');
  settings.id='codex-settings';settings.className='codex-settings';settings.setAttribute('aria-label','ChatGPT connection');
  settings.innerHTML='<div class="codex-status-row"><p class="codex-state" role="status"></p><div class="codex-controls"><button type="button" data-codex="login">Sign in to ChatGPT</button><button type="button" data-codex="cancel-login" hidden>Cancel sign-in</button><button type="button" data-codex="logout" hidden>Sign out</button></div></div><div class="codex-device" hidden><label for="codex-user-code">Device code</label><input id="codex-user-code" aria-label="ChatGPT device code" type="text" readonly autocomplete="off" spellcheck="false"><button type="button" data-codex="open-login">Open OpenAI sign-in page</button><small>auth.openai.com/codex/device</small></div><div class="codex-models" hidden><label for="codex-model">Model</label><select id="codex-model"></select><button type="button" data-codex="models" aria-label="Refresh Codex model list" title="Refresh models"></button></div><p class="codex-note"></p>';
  panel.classList.add('with-codex');
  panel.querySelector('.ai-heading').after(settings);
  const status=settings.querySelector('.codex-state'),models=settings.querySelector('.codex-models'),model=models.querySelector('select');
  status.tabIndex=-1;
  const modelChoice=mountUtilityChoice(model);
  const refreshButton=models.querySelector('button');
  refreshButton.append(iconElement('refresh',document));
  const code=settings.querySelector('input'),device=settings.querySelector('.codex-device');
  const login=settings.querySelector('[data-codex="login"]'),cancel=settings.querySelector('[data-codex="cancel-login"]'),logout=settings.querySelector('[data-codex="logout"]');
  const disclosure=settings.querySelector('.codex-note');
  let state={phase:'signed_out'},generation=0,working=false,failure='',running=false,selectionOnly=false,work=false;
  const native=!!(api&&wire);
  function render(){
    const phase=state.phase;
    settings.dataset.phase=phase;
    login.hidden=!native||phase!=='signed_out';cancel.hidden=phase!=='connecting'&&phase!=='device_code';logout.hidden=phase!=='ready';
    login.disabled=!native;logout.disabled=running||!native;
    // Keep an activated control focused while its replacement is pending.
    // The existing command guard still prevents repeated invocations.
    for(const button of [login,logout])button.setAttribute('aria-disabled',String(working||button.disabled));
    models.hidden=phase!=='ready';
    model.disabled=running||state.modelLoading===true||model.options.length<=1;
    if(models.hidden)modelChoice.close();
    modelChoice.sync();
    refreshButton.disabled=working||running||state.modelLoading===true;
    device.hidden=phase!=='device_code';disclosure.hidden=phase==='device_code';
    if(work)disclosure.textContent=(selectionOnly?'ChatGPT receives your request and the selected LaTeX, not the rest of the document.':'ChatGPT receives your request and the active document.')+' It cannot access other files. You review each edit before applying it.';
    else disclosure.textContent=selectionOnly
      ?'Asking shares your question, this selection, and this session’s chat, not the rest of your document.'
      :'Asking shares your question, the active document, and this session’s chat. Attachments are not shared.';
    const currentCode=device.hidden?'':state.userCode||'';
    if(code.value!==currentCode)code.value=currentCode;
    const modelStep=phase==='ready'&&(state.modelLoading===true?'Loading ChatGPT models…':
      model.value?'':model.options.length>1?'Choose a model to start.':'No models available. Refresh the model list to try again.');
    const message=!native?'ChatGPT is available in the desktop app.':failure||state.message||modelStep||STATUSES[phase];
    if(status.textContent!==message)status.textContent=message;
  }
  function focus(){
    const preferred={ready:model.disabled?refreshButton:modelChoice.trigger,signed_out:login,device_code:code,connecting:cancel}[state.phase];
    const target=[preferred,state.phase==='ready'?status:null].find(e=>e&&!e.disabled&&!e.closest('[hidden]'));
    if(!target)return false;
    target.focus({preventScroll:true});return document.activeElement===target;
  }
  function accept(next){
    if(!next||!Object.hasOwn(STATUSES,next.phase))return;
    if(next.phase==='device_code'&&!/^[A-Z0-9-]{4,24}$/.test(next.userCode||''))return;
    const previous=state.phase,focused=document.activeElement,selected=next.session===state.session?model.value:'';
    const options=Array.isArray(next.models)?next.models.filter(m=>m&&typeof m.id==='string'&&typeof m.label==='string'):[];
    const signature=JSON.stringify(options);
    if(signature!==model.dataset.catalog){
      model.dataset.catalog=signature;
      model.replaceChildren(new Option('Select a model',''),...options.map(m=>new Option(m.label,m.id)));
    }
    model.value=options.some(m=>m.id===selected)?selected:'';
    generation++;failure='';state=next;render();onChange();
    if(settings.contains(focused)&&(previous!==state.phase||focused===status||
      focused===modelChoice.trigger&&model.disabled||focused===refreshButton&&refreshButton.disabled))focus();
  }
  const ready=native?Promise.resolve().then(()=>wire.listen(accept)).catch(()=>{failure='Could not read the Codex connection status.';render();throw new Error(failure);}):Promise.resolve();
  ready.catch(()=>{});
  async function invoke(command,value=null){
    if(!native)throw new Error('ChatGPT is available in the desktop app.');
    await ready;
    return wire.invoke(command,value);
  }
  async function refresh(){
    if(!native)return;
    const at=generation;
    try{const next=await invoke('status');if(at===generation)accept(next);}
    catch(error){if(at===generation){failure=error.message;render();}}
  }
  for(const button of settings.querySelectorAll('[data-codex]')){
    button.addEventListener('click',async()=>{
      const command=button.dataset.codex;
      if(!native||working&&command!=='cancel-login')return;
      const at=generation;
      working=true;failure='';render();
      try{const next=await invoke(command);if(at===generation&&next)accept(next);}
      catch(error){if(at===generation)failure=error.message;}
      finally{working=false;render();}
    });
  }
  model.addEventListener('change',onChange);
  render();
  return{
    get signedIn(){return state.phase==='ready'&&!!state.session;},
    get canSend(){return state.phase==='ready'&&!!state.session&&!!model.value&&state.modelLoading!==true;},
    get session(){return state.session;},
    get model(){return model.value;},
    get modelLabel(){return model.selectedOptions[0]?.label||'';},
    get disclosure(){return disclosure.textContent;},
    setExpanded(open){
      if(!panel.contains(settings))return;
      if(!open)modelChoice.close();settings.hidden=!open;
    },
    restoreModel(value){
      model.value=[...model.options].some(o=>o.value===value)?value:'';
      modelChoice.sync();onChange();
    },
    setScope(selected,editing){selectionOnly=selected;work=editing;render();},
    disable(value){running=value;render();},
    closeChoices(){modelChoice.close();},
    focus,
    refresh,
    ask:value=>invoke('ask',value),
    work:value=>invoke('work',value),
    cancel:id=>invoke('cancel',id),
  };
}
