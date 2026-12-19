/* Only the desktop boundary is a fixture. This script is served before the
 * unmodified production bundle by serve.py; never imported into the app. */
(()=>{
  'use strict';
  const prefix='instant-tex:disposable-host:1:';
  const load=(k,def)=>{const v=localStorage.getItem(prefix+k);return v==null?def:JSON.parse(v);};
  const put=(k,v)=>localStorage.setItem(prefix+k,JSON.stringify(v));
  const sample='Период.tex',files=load('files',{[sample]:{text:__SYNTHETIC_ARTICLE__,assets:{},revision:'seed-1'}});
  let active=null,bindings={},dirty=false,decorated=true,max=false,dialogs=0,writes=[];
  const trace=[],events=new Map(), query=new URLSearchParams(location.search), mode=query.has('regression'), hooks={queue:[]};
  const cp=x=>JSON.parse(JSON.stringify(x)), fresh=()=>crypto.randomUUID(), missing=()=>{throw Error('Недоступно в локальном браузерном стенде');};
  function picker(save){
    ++dialogs;
    if(mode && hooks.queue.length) {
      const a=hooks.queue.shift();
      if(a==='hold')return new Promise((resolve,reject)=>{hooks.pending=(kind)=>{hooks.pending=null;if(kind==='error')reject(Error('Тестовый документ не найден'));else resolve(kind);};});
      if(a==='error')return Promise.reject(Error('Тестовый документ не найден'));
      if(a==='cancel')return Promise.resolve(null);
      if(a!=='interactive')return Promise.resolve(a);
    }
    return new Promise(resolve=>{
      const dialog=document.createElement('dialog'),title=document.createElement('h2'),body=document.createElement('form'),
            lab=document.createElement('label'),field=document.createElement(save?'input':'select'),
            cancel=document.createElement('button'),ok=document.createElement('button');
      dialog.setAttribute('aria-label',save?'Сохранение файла (стенд)':'Открытие файла (стенд)');
      title.textContent=save?'Сохранить файл':'Открыть файл';lab.textContent='Имя файла ';cancel.textContent='Отмена';ok.textContent=save?'Сохранить':'Открыть';
      cancel.type='button';ok.type='submit';if(save){field.value='Черновик.tex';field.maxLength=128;}else for(const name of Object.keys(files)){field.add(new Option(name,name));}
      lab.append(field);body.append(lab,cancel,ok);dialog.append(title,body);document.body.append(dialog);
      function finish(v){dialog.close();dialog.remove();resolve(v);}
      cancel.onclick=()=>finish(null);dialog.oncancel=e=>{e.preventDefault();finish(null);};
      body.onsubmit=e=>{e.preventDefault();if(field.value.trim())finish(field.value.trim());};
      dialog.showModal();field.focus();
    });
  }
  const api=async(cmd,{command,value}={})=>{
    if(cmd!=='dispatch')return missing();
    if(mode){trace.push(command);if(trace.length>300)trace.shift();}
    switch(command){
      case 'export-capabilities':return {instantPreview:true}; // Disposable Windows export bridge, not a Linux implementation
      case 'workspace-load': {
        const v=load('session',null);bindings=cp(v?.bindings||{});active=null;
        if(v)return v.workspace||null;
        return mode&&query.has('first-run')&&load('appearance',null)===null?{firstRun:true}:null;
      }
      case 'workspace-save':{const b={...bindings};if(value?.active)b[value.active]=active;put('session',{workspace:value,bindings:b});return null;}
      case 'file-tab':{if(value.from)bindings[value.from]=active;active=bindings[value.to]||null;delete bindings[value.to];return null;}
      case 'open-text':{const name=await picker(false);if(!name)return null;const f=files[name];if(!f)throw Error('Тестовый документ не найден');active={name,id:fresh(),revision:f.revision};return {text:f.text,name,assets:f.assets,watch:{id:active.id,revision:f.revision}};}
      case 'save-text':{const name=value.saveAs||!active?await picker(true):active.name;if(!name)return null;let f=files[name];if(!value.saveAs&&active&&value.fileRevision!==f?.revision)throw Error('Файл изменился извне');const revision=fresh();active={name,id:fresh(),revision};files[name]={text:value.text,assets:value.assets||{},revision};put('files',files);if(mode)writes.push({name,text:value.text});return {name,watch:{id:active.id,revision}};}
      case 'file-detach':active=null;return null;
      case 'dirty':dirty=!!value;return null;
      case 'appearance-load':return load('appearance',null);
      case 'dictionary-load':case 'chats-load':return load(command,[]);
      case 'appearance-save':put('appearance',value);return null;
      case 'dictionary-save':case 'chats-save':put(command.replace('save','load'),value);return null;
      case 'window-theme':return null;
      case 'ai-config':return {workEnabled:false,hasKey:false,models:[]};
      case 'autocomplete-status':return {phase:'off',present:false,device:'cpu',maxTokens:32};
      case 'codex-status':return {phase:'signed_out'};
      case 'tex-info':return {available:false};
      case 'confirm-replace':return confirm('Заменить несохранённый текст?');
      case 'import-resources':return [];
      case 'autocomplete-cancel':case 'ai-cancel':return null;
      default:return missing();
    }
  };
  const noop=async()=>{}, native={label:'main',isDecorated:async()=>decorated,isMaximized:async()=>max,isFullscreen:async()=>false,
    setDecorations:async v=>{decorated=!!v;},startDragging:noop,startResizeDragging:noop,minimize:noop,toggleMaximize:async()=>{max=!max;},close:async()=>{throw Error('Управление настоящим окном не подключено');}};
  window.__TAURI__={window:{getCurrentWindow:()=>native},event:{listen:async(k,fn)=>{const a=events.get(k)||new Set();a.add(fn);events.set(k,a);return ()=>a.delete(fn);}},core:{invoke:api}};
  if(mode)Object.defineProperty(window,'fixtureProbe',{value:{queue:(...a)=>hooks.queue.push(...a),finish:v=>hooks.pending?.(v),inspect:()=>cp({active,bindings,files,trace,dirty,dialogs,writes,session:load('session',null)})}});
})();
