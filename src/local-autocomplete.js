import {Prec,StateEffect,StateField} from '@codemirror/state';
import {Decoration,EditorView,ViewPlugin,WidgetType,keymap} from '@codemirror/view';
import {completionStatus,closeCompletion} from '@codemirror/autocomplete';
import {mountUtilityChoice} from './utility-choice.js';
import './local-autocomplete.css';

const showGhost=StateEffect.define();
function removeRepeatedClosers(text,suffix){
  const suffixClosers=new Set([...suffix.matchAll(/\\end\{[^}\r\n]+\}/g)].map(match=>match[0]));
  for(const match of text.matchAll(/\\end\{[^}\r\n]+\}/g)){
    if(suffixClosers.has(match[0]))return text.slice(0,match.index).replace(/[\t \r\n]+$/,'');
  }
  return text;
}
class Ghost extends WidgetType {
  constructor(text,middle=false){super();this.text=text;this.middle=middle;}
  eq(other){return other.text===this.text&&other.middle===this.middle;}
  toDOM(view){
    const span=document.createElement('span');
    span.className='cm-local-ghost'+(this.middle?' cm-local-ghost-middle':'');
    span.textContent=this.text;span.setAttribute('aria-hidden','true');span.contentEditable='false';
    if(this.middle&&document.documentElement.dataset.motion!=='reduced'&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
      const single=!this.text.includes('\n');
      if(single)span.classList.add('cm-local-ghost-single');
      span.ghostFrame=requestAnimationFrame(()=>{
        if(!span.isConnected||document.documentElement.dataset.motion==='reduced'||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
        const width=span.getBoundingClientRect().width;
        span.ghostAnimation=span.animate(single?[{width:'0px',opacity:0},{width:`${width}px`,opacity:.8}]:[{opacity:0},{opacity:.8}],{duration:160,easing:'ease-out'});
        span.ghostAnimation.finished.then(()=>{if(span.isConnected)view.requestMeasure();}).catch(()=>{});
      });
    }
    return span;
  }
  destroy(dom){cancelAnimationFrame(dom.ghostFrame);dom.ghostAnimation?.cancel();}
  ignoreEvent(){return true;}
}
export const ghostField=StateField.define({
  create:()=>null,
  update(value,tr){
    if(tr.docChanged||tr.selection)value=null;
    for(const effect of tr.effects)if(effect.is(showGhost))value=effect.value;
    return value;
  },
  provide:field=>EditorView.decorations.from(field,value=>value?Decoration.set([Decoration.widget({widget:new Ghost(value.text,value.middle),side:1}).range(value.pos)]):Decoration.none),
});

export function localAutocomplete({api,toast}){
  if(!['win32','linux'].includes(api?.platform))return{extension:[],mount(){}};
  let view,deviceChoice,locked=()=>false,ready=false,sequence=0,timer,lastEpoch,lastPhase,busy=false,middleEnabled=false;
  const $=id=>document.getElementById(id);
  const setDeviceDisabled=disabled=>{
    $('autocomplete-device').disabled=disabled;
    deviceChoice?.sync();
  };
  function cancel(){clearTimeout(timer);sequence++;api.cancelAutocomplete().catch(()=>{});}
  function clear(){cancel();if(view&&!view.destroyed&&view.state.field(ghostField))view.dispatch({effects:showGhost.of(null)});}
  function inMiddle(){const pos=view.state.selection.main.head;return !!view.state.doc.sliceString(pos,view.state.doc.lineAt(pos).to).trim();}
  function allowed(){return ready&&!busy&&!locked()&&view.hasFocus&&view.state.selection.main.empty&&!view.compositionStarted&&!view.composing&&(middleEnabled||!inMiddle());}
  async function request(){
    clearTimeout(timer);
    if(!allowed()||completionStatus(view.state))return;
    const id=++sequence,doc=view.state.doc,pos=view.state.selection.main.head;
    const prefix=doc.sliceString(Math.max(0,pos-5000),pos),suffix=doc.sliceString(pos,Math.min(doc.length,pos+1500));
    if(prefix.trim().length<3)return;
    $('autocomplete-detail').textContent='Generating a suggestion…';
    try{
      const result=await api.completeLocally({prefix,suffix});
      if(id!==sequence||view.destroyed||view.state.doc!==doc||view.state.selection.main.head!==pos||!allowed()||completionStatus(view.state))return;
      const suggestion=removeRepeatedClosers(result.text||'',suffix);
      if(suggestion)view.dispatch({effects:showGhost.of({pos,text:suggestion,middle:inMiddle()})});
      $('autocomplete-detail').textContent=suggestion?`Suggestion in ${result.elapsedMs} ms${result.tokensPerSecond?` (${result.tokensPerSecond.toFixed(0)} tokens/s)`:''}`:'No suggestion. Try adding a few characters.';
    }catch(error){if(id===sequence)$('autocomplete-detail').textContent=error.message;}
  }
  function schedule(){cancel();if(allowed())timer=setTimeout(request,350);}
  const extension=[ghostField,Prec.highest(keymap.of([
    {key:'Tab',run:editor=>{
      const ghost=editor.state.field(ghostField);
      if(!ghost||!allowed()||completionStatus(editor.state))return false;
      cancel();editor.dispatch({changes:{from:ghost.pos,insert:ghost.text},selection:{anchor:ghost.pos+ghost.text.length},userEvent:'input.complete'});return true;
    }},
    {key:'Escape',run:editor=>{const visible=!!editor.state.field(ghostField);clear();return visible&&!completionStatus(editor.state);}},
    {key:'Alt-\\',run:()=>{if(!ready)return false;closeCompletion(view);clear();request();return true;}},
  ])),ViewPlugin.fromClass(class{
    constructor(editor){
      const restored=editor.state.field(ghostField,false);
      if(restored)queueMicrotask(()=>{
        if(!this.disposed&&!editor.destroyed&&editor.state.field(ghostField,false)===restored)editor.dispatch({effects:showGhost.of(null)});
      });
    }
    update(update){
      if(update.docChanged||update.selectionSet)schedule();
      // Explicit lexical completion can open without changing the document.
      // Never paint two competing choices or consume Escape on the hidden one.
      if(completionStatus(update.state)&&update.state.field(ghostField)){
        const editor=update.view;
        queueMicrotask(()=>{if(!editor.destroyed&&completionStatus(editor.state)&&editor.state.field(ghostField))clear();});
      }
    }
    destroy(){this.disposed=true;cancel();}
  }),EditorView.domEventHandlers({blur:()=>{clear();return false;},compositionstart:()=>{clear();return false;},compositionend:()=>{schedule();return false;}})];
  let lastStatus, draft=false, lengthHint='',startRequested=false,statusRequest=0;
  const put=(id,text)=>{const node=$(id);if(node.textContent!==text)node.textContent=text;};
  const assetsPresent=state=>state?.supported!==false&&
    state?.assetReadiness?.model==='present'&&state.assetReadiness.tokenizer==='present';
  const runningModel=state=>!!state&&(['starting','stopping','on'].includes(state.phase)||!!state.pid);
  function missingFiles(state){
    const assets=state?.assetReadiness,missing=[];
    if(assets?.model==='missing')missing.push('qwen-base-q4_k_m.gguf');
    if(assets?.tokenizer==='missing')missing.push('the matching tokenizer.json');
    return missing;
  }
  function paintSetup(state,running){
    const present=assetsPresent(state),start=$('autocomplete-start'),stop=$('autocomplete-stop');
    start.hidden=running||!present;
    start.disabled=!present||!checkLength()||!canStart()||startRequested;
    start.dataset.uiAction=present&&!running?'primary':'secondary';
    stop.hidden=!running;
    stop.disabled=!running||state.phase==='stopping'||busy;
    stop.dataset.uiAction=running?'primary':'secondary';
    $('autocomplete-folder').dataset.uiAction=!present&&!running?'primary':'secondary';
  }
  function checkLength(){
    const field=$('autocomplete-length'),hint=$('autocomplete-length-help'),n=field.valueAsNumber;
    const valid=Number.isInteger(n)&&n>=8&&n<=128;
    const message=valid?'':'Enter a whole number from 8 to 128.';
    field.setCustomValidity(message);
    if(valid)field.removeAttribute('aria-invalid');else field.setAttribute('aria-invalid','true');
    // Keep a single hint, so errors don't move the buttons or repeat on every poll.
    if(hint.textContent!==(message||lengthHint))hint.textContent=message||lengthHint;
    return valid;
  }
  function canStart(){
    return assetsPresent(lastStatus)&&lastStatus.device===$('autocomplete-device').value&&
      ['off','error'].includes(lastStatus.phase)&&!runningModel(lastStatus)&&!busy&&!draft;
  }
  function paint(state){
    lastStatus=state;
    const enabled=state.phase==='on';
    if(state.epoch!==lastEpoch||state.phase!==lastPhase||middleEnabled!==!!state.inlineMiddle){clear();lastEpoch=state.epoch;lastPhase=state.phase;}
    middleEnabled=!!state.inlineMiddle;
    ready=enabled;
    const loading=state.phase==='starting'||state.phase==='stopping',running=runningModel(state);
    if(!draft){
      $('autocomplete-device').value=state.device;
      if(document.activeElement!==$('autocomplete-length'))$('autocomplete-length').value=state.maxTokens;
      $('autocomplete-middle').checked=middleEnabled;
    }
    setDeviceDisabled(running||busy);
    $('autocomplete-length').disabled=loading||busy;
    $('autocomplete-middle').disabled=loading||busy;
    paintSetup(state,running);
    $('autocomplete-device-help').hidden=!enabled;
    const labels={off:'Model stopped. Model files found.',starting:'Starting model…',stopping:'Stopping model…',on:`Running on ${state.deviceName}`,error:'Could not start the model'};
    const missing=state?.supported===false?[]:missingFiles(state);
    const setup=$('autocomplete-setup');
    setup.hidden=!missing.length||running;
    if(setup.hidden)setup.open=false;
    put('autocomplete-required-files',missing.length?`Add ${missing.join(' and ')} to the model folder.`:'');
    const status=running||assetsPresent(state)?(state.error||labels[state.phase]||'Model stopped'):
      state?.supported===false?'Local inline suggestions are unavailable on this desktop.':
      missing.length?'Local model not installed.':'Could not check the model files. Open the model folder to inspect them.';
    put('autocomplete-state',status);
    $('autocomplete-state').classList.toggle('error',!!state.error&&assetsPresent(state));
    $('autocomplete-toggle').classList.toggle('active',enabled);
    $('autocomplete-toggle').title='Inline suggestions · '+(running?labels[state.phase]||'Settings':'Settings');
    const adapter=state.adapterName;
    const activeDevice=state.executionDevice;
    put('autocomplete-adapter',enabled&&activeDevice==='gpu'&&adapter
      ? `GPU: ${adapter}${state.backend?` (${state.backend})`:''}${state.fallbackUsed?' (CPU fallback)':''}`
      : (enabled&&activeDevice==='cpu'?`CPU (${state.backend||'Candle'})`:''));
    put('autocomplete-path',state.root||'');
    put('autocomplete-load-time',enabled&&state.loadMs!=null?`Started in ${(state.loadMs/1000).toFixed(2)} s`:'');
  }
  async function refresh(){
    if(busy)return;
    const id=++statusRequest;
    try{
      const state=await api.autocompleteStatus();
      if(id===statusRequest&&!busy)paint(state);
    }catch{
      if(id!==statusRequest||busy)return;
      // An earlier working status cannot keep Start armed during an outage.
      // Keep Stop available if the most recent report said it was running.
      if(lastStatus)lastStatus={...lastStatus,assetReadiness:undefined};
      ready=false;clear();
      paintSetup(lastStatus,runningModel(lastStatus));
      put('autocomplete-state','Could not check the local model. Open the model folder or try again.');
      $('autocomplete-state').classList.remove('error');
    }
  }
  async function act(fn){
    if(busy)return false;busy=true;ready=false;clear();
    setDeviceDisabled(true);$('autocomplete-length').disabled=true;$('autocomplete-middle').disabled=true;
    $('autocomplete-start').disabled=true;
    $('autocomplete-stop').disabled=true;
    try{await fn();return true;}catch(error){toast(error.message);return false;}finally{busy=false;await refresh();}
  }
  return{extension,mount(editor,options={}){
    view=editor;locked=options.locked||locked;
    deviceChoice=mountUtilityChoice($('autocomplete-device'));
    lengthHint=$('autocomplete-length-help').textContent;
    $('autocomplete-toggle').hidden=false;
    const {preferences}=options;
    const value=()=>({device:$('autocomplete-device').value,maxTokens:$('autocomplete-length').valueAsNumber,inlineMiddle:$('autocomplete-middle').checked});
    const edit=()=>{
      const next=value();
      draft=!lastStatus||next.device!==lastStatus.device||next.maxTokens!==lastStatus.maxTokens||next.inlineMiddle!==!!lastStatus.inlineMiddle;
      $('autocomplete-start').disabled=!checkLength()||!canStart()||startRequested;
      $('autocomplete-save-hint').hidden=!draft||$('autocomplete-start').hidden;
      preferences.refresh();
    };
    $('autocomplete-toggle').onclick=()=>preferences.open('suggestions');
    $('autocomplete-device').onchange=edit;
    $('autocomplete-length').oninput=edit;
    $('autocomplete-middle').onchange=edit;
    preferences.register({
      pages:['suggestions'],
      enter(){void refresh();},
      leave(){deviceChoice.close();},
      dirty:()=>draft,
      invalid:()=>!checkLength()?'Choose a suggestion length between 8 and 128.':busy?'Model is busy.':'',
      async apply(){
        const next=value();
        if(!await act(async()=>{await api.configureAutocomplete(next);draft=false;}))
          throw Error('Could not save inline suggestions.');
        $('autocomplete-save-hint').hidden=true;
      },
      end(){
        draft=false;$('autocomplete-save-hint').hidden=true;
        if(lastStatus){
          $('autocomplete-length').value=lastStatus.maxTokens;
          paint(lastStatus);
        }
        checkLength();
      },
    });
    $('autocomplete-start').onclick=async()=>{
      if(startRequested||!checkLength()||!canStart())return;
      startRequested=true;$('autocomplete-start').disabled=true;
      try{
        ready=false;clear();$('autocomplete-state').textContent='Starting model…';
        setDeviceDisabled(true);
        // Let polling expose progress and Stop while the engine initializes.
        const starting=api.startAutocomplete();setTimeout(refresh,50);await starting;
      }catch(error){toast(error.message);}
      finally{startRequested=false;await refresh();}
    };
    $('autocomplete-stop').onclick=()=>act(()=>api.stopAutocomplete());
    $('autocomplete-folder').onclick=()=>api.openAutocompleteFolder().catch(error=>toast(error.message));
    refresh();const poll=setInterval(refresh,1000);window.addEventListener('beforeunload',()=>{clearInterval(poll);cancel();},{once:true});
  }};
}
