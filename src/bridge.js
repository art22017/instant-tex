import {desktopPlatform} from './desktop-platform.js';
const invoke=(command,value=null)=>window.__TAURI__.core.invoke('dispatch',{command,value}).catch(error=>{throw error instanceof Error?error:new Error(typeof error==='string'?error:JSON.stringify(error));});
const names={autocompleteStatus:'autocomplete-status',configureAutocomplete:'autocomplete-configure',startAutocomplete:'autocomplete-start',stopAutocomplete:'autocomplete-stop',completeLocally:'autocomplete-complete',cancelAutocomplete:'autocomplete-cancel',openAutocompleteFolder:'autocomplete-folder',saveText:'save-text',importResources:'import-resources',openText:'open-text',detachFile:'file-detach',setDirty:'dirty',exportCapabilities:'export-capabilities',exportDraft:'export-draft',loadDictionary:'dictionary-load',saveDictionary:'dictionary-save',loadAppearance:'appearance-load',saveAppearance:'appearance-save',setWindowTheme:'window-theme',loadChats:'chats-load',saveChats:'chats-save',copyText:'copy-text'};
if(window.__TAURI__?.core?.invoke && window.__TAURI__?.event?.listen) window.instant={platform:desktopPlatform(window.navigator),loadWorkspace:()=>invoke('workspace-load'),saveWorkspace:value=>invoke('workspace-save',value),switchFileTab:(from,to)=>invoke('file-tab',{from,to}),...Object.fromEntries(Object.entries(names).map(([name,cmd])=>[name,value=>invoke(cmd,value)])),onFileEvent:fn=>window.__TAURI__.event.listen('file-event',e=>fn(e.payload)),onAIEvent:fn=>window.__TAURI__.event.listen('ai-event',e=>fn(e.payload)),onSaveRequest:fn=>window.__TAURI__.event.listen('save-request',fn)};
if(window.instant) window.instant.finishCloseSave=value=>invoke('finish-close-save',value);
if(window.instant) Object.assign(window.instant,{
  chooseProject:()=>invoke('project-choose'),listProject:value=>invoke('project-list',value),
  findProjectTab:value=>invoke('project-find-tab',value),openProjectFile:value=>invoke('project-open',value),
  closeProject:value=>invoke('project-close',value)
});
