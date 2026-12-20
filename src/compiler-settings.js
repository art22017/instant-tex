import './compiler-settings.css';

const engineNames={tectonic:'Tectonic',xelatex:'XeLaTeX',lualatex:'LuaLaTeX',pdflatex:'pdfLaTeX'};
const known=kind=>Object.hasOwn(engineNames,kind);
const supported=row=>row?.supported!==false;
const cleanPath=value=>typeof value==='string'&&value.trim()?value:null;
const absolute=(value,platform)=>{
  if(value.length>16384||/[\0-\x1f\x7f]/.test(value))return false;
  const windows=/^(?:[a-z]:[\\/]|\\\\\?\\[a-z]:\\)/i.test(value);
  const local=(platform==='win32'?windows:platform==='linux'||platform==='darwin'?value.startsWith('/'):windows||value.startsWith('/'));
  return local&&!value.split(windows?/[\\/]/:'/').includes('..');
};
const runNative=window.__TAURI__?.core?.invoke;
const defaultInvoke=runNative&&((command,value=null)=>runNative('dispatch',{command,value}));

// Only this dialog holds the pending selection. Reading the available tools,
// browsing, and cancelling neither start a build nor change the saved engine.
export function mountCompilerSettings({trigger,preferences,invoke=defaultInvoke}){
  if(!trigger||!invoke)return;
  const doc=trigger.ownerDocument;
  const dialog=doc.getElementById('settings-dialog'),page=doc.getElementById('settings-compiler');
  page.innerHTML=
    '<div class="compiler-settings-content">'+
      '<p class="compiler-settings-intro">For PDF builds. Instant preview stays unchanged.</p>'+
      '<p class="compiler-settings-current" hidden><span></span><strong></strong><span></span></p>'+
      '<p class="compiler-settings-selection-note" hidden></p>'+
      '<div class="compiler-settings-config" hidden>'+
        '<fieldset class="compiler-settings-list"><legend>PDF compiler</legend></fieldset>'+
        '<div class="compiler-settings-executable">'+
          '<label for="compiler-settings-path">Executable path</label>'+
          '<div class="compiler-settings-path-row"><input id="compiler-settings-path" aria-describedby="compiler-settings-path-note" type="text" spellcheck="false" autocapitalize="off" autocomplete="off" placeholder="Use detected executable">'+
          '<button class="compiler-settings-browse" data-ui-action="secondary" type="button">Browse…</button></div>'+
          '<div class="compiler-settings-path-note" id="compiler-settings-path-note"><span></span><code hidden></code></div>'+
          '<button class="compiler-settings-detected" data-ui-action="ghost" type="button" hidden>Use detected executable</button>'+
        '</div>'+
        '<p class="compiler-settings-scope"></p>'+
      '</div>'+
      '<p class="compiler-settings-status" tabindex="-1" role="status" hidden></p>'+
      '<button class="compiler-settings-retry" data-ui-action="secondary" type="button" hidden>Check again</button>'+
    '</div>';
  const get=selector=>page.querySelector(selector);
  const forget=doc.createElement('button');
  forget.type='button';forget.dataset.uiAction='ghost';forget.hidden=true;
  forget.textContent='Forget trusted LuaLaTeX folders';
  get('.compiler-settings-scope').after(forget);
  forget.onclick=async()=>{
    forget.disabled=true;
    try{await invoke('tex-lua-forget');message('Folder trust cleared. LuaLaTeX will ask again.',false);}
    catch(e){message(errorText(e),true);}
    finally{forget.disabled=false;}
  };
  const retry=get('.compiler-settings-retry'),browse=get('.compiler-settings-browse'),
    config=get('.compiler-settings-config'),current=get('.compiler-settings-current'),scope=get('.compiler-settings-scope'),
    path=get('#compiler-settings-path'),pathNote=get('#compiler-settings-path-note span'),detectedPath=get('#compiler-settings-path-note code'),
    useDetected=get('.compiler-settings-detected'),notice=get('.compiler-settings-status'),
    selectionNote=get('.compiler-settings-selection-note'),items=new Map();
  for(const [kind,name] of Object.entries(engineNames)){
    const row=doc.createElement('label'),radio=doc.createElement('input'),label=doc.createElement('span'),presence=doc.createElement('small');
    const restriction=doc.createElement('small');
    restriction.id='compiler-restriction-'+kind;restriction.className='compiler-settings-restriction';restriction.hidden=true;
    row.className='compiler-settings-engine';
    radio.type='radio';radio.name='compiler-engine';radio.value=kind;
    presence.id='compiler-option-'+kind;presence.className='compiler-settings-presence';
    radio.setAttribute('aria-describedby',presence.id);
    // Keep the radio name concise; the separate description still announces
    // the detected state and isn't read again as part of the name.
    label.id='compiler-engine-'+kind;label.textContent=name;
    radio.setAttribute('aria-labelledby',label.id);
    row.append(radio,label,presence,restriction);get('fieldset').append(row);items.set(kind,{radio,presence,restriction});
    radio.addEventListener('change',()=>{
      if(!radio.checked||!saved||busy||!supported(rowFor(kind)))return;
      drafts.set(choice,path.value);choice=kind;path.value=drafts.get(kind)??'';
      message('');paint();
    });
  }
  trigger.hidden=false;
  let saved=null,choice='tectonic',drafts=new Map(),busy='',epoch=0,valid=false;
  function message(text,error=false){
    notice.hidden=!text;notice.toggleAttribute('data-error',error);notice.textContent=text;
  }
  function stateOf(result){
    if(!known(result?.selected?.kind)||!Array.isArray(result.engines))
      throw new Error('The desktop app did not return compiler settings.');
    for(const kind of Object.keys(engineNames)){
      if(!result.engines.some(row=>row?.kind===kind&&typeof row.available==='boolean'))
        throw new Error('The desktop app did not return a complete compiler list.');
    }
    return result;
  }
  const rowFor=kind=>saved?.engines.find(row=>row?.kind===kind);
  function auto(row){
    return {path:cleanPath(row?.detectedPath)??(row?.source!=='manual'?cleanPath(row?.path):null),
      available:typeof row?.detectedAvailable==='boolean'?row.detectedAvailable:!!row?.available&&row?.source!=='manual'};
  }
  const repair=()=>typeof saved?.selectionError==='string'&&!!saved.selectionError;
  function pending(){
    const row=rowFor(choice),result={kind:choice,path:cleanPath(path.value)};
    const changed=!!saved&&(repair()||result.kind!==saved.selected.kind||result.path!==cleanPath(saved.selected.path));
    return {result,changed,detection:auto(row),row};
  }
  function paint(){
    config.hidden=!saved;current.hidden=!saved||repair();
    selectionNote.hidden=!repair();
    selectionNote.textContent=repair()?saved.selectionError:'';
    if(!saved){valid=false;preferences.refresh();return;}
    const {result,changed,detection,row}=pending(),active=rowFor(saved.selected.kind),blocked=!supported(row);
    const activeAvailable=supported(active)&&active?.available;
    current.querySelector('strong').textContent=engineNames[saved.selected.kind];
    current.firstElementChild.textContent=activeAvailable?'In use: ':'Selected: ';
    current.lastElementChild.textContent=activeAvailable?'':' (unavailable)';
    for(const [kind,{radio,presence,restriction}] of items){
      const option=rowFor(kind),candidate=auto(option),manual=option?.source==='manual'||(kind===saved.selected.kind&&!!saved.selected.path);
      const unavailable=!supported(option);
      radio.checked=kind===choice;
      radio.disabled=!!busy||unavailable;
      presence.textContent=unavailable?'Unavailable':manual?(option?.available?'Custom path':'Custom path unavailable'):
        candidate.available?(option?.source==='bundled'?'Bundled':'Detected'):'Not detected';
      restriction.hidden=!unavailable;
      restriction.textContent=unavailable?(option.discovered===true?'Detected. ':'')+(option.reason||'This compiler is not supported in this version.'):'';
      radio.setAttribute('aria-describedby',unavailable?presence.id+' '+restriction.id:presence.id);
    }
    path.disabled=browse.disabled=!!busy||blocked;
    useDetected.hidden=blocked||!result.path||!detection.available;useDetected.disabled=!!busy||blocked;
    valid=!blocked&&(result.path?absolute(result.path,window.instant?.platform):detection.available);
    path.setAttribute('aria-invalid',String(!blocked&&!!result.path&&!valid));
    pathNote.textContent=blocked?'Choose an available compiler above.':result.path?
      (!valid?'Enter the executable’s full path on this computer.':!changed?
        (active?.available?'Saved executable.':'The saved executable is unavailable.'):'Verified when you apply.'):
      detection.available?(detection.path?'Detected:':'A local executable was detected.'):
      !row?.reason||row.source==='manual'?'No executable detected. Browse or enter its full path.':row.reason;
    detectedPath.hidden=blocked||!!result.path||!detection.available||!detection.path;
    detectedPath.textContent=detectedPath.hidden?'':detection.path;
    forget.hidden=choice!=='lualatex';
    scope.hidden=blocked;
    scope.textContent=choice==='tectonic'?'Package downloads still require confirmation per build.':
      choice==='lualatex'?'Trusted files only. Lua code can read local files. Trust is saved per folder.':
      'For trusted documents only. Uses packages installed on this computer.';
    preferences.refresh();
  }
  function take(result){
    saved=stateOf(result);choice=saved.selected.kind;
    drafts=new Map([[choice,cleanPath(saved.selected.path)??'']]);path.value=drafts.get(choice);
  }
  function errorText(error){
    const value=typeof error==='string'?error:error?.message;
    return typeof value==='string'&&value.trim()?value:'Try again.';
  }
  async function load(){
    const ticket=epoch;
    busy='loading';retry.hidden=true;message('Checking for local compilers…');paint();
    try{
      const data=await invoke('tex-engines');
      if(!dialog.open||ticket!==epoch)return;
      take(data);message('');
    }catch(error){
      if(!dialog.open||ticket!==epoch)return;
      message('Could not check the local compilers. '+errorText(error),true);retry.hidden=false;
    }finally{
      if(dialog.open&&ticket===epoch){busy='';paint();}
    }
  }
  const open=(resume=null)=>preferences.open('compiler',resume);
  trigger.addEventListener('click',()=>open());
  retry.onclick=()=>void load();
  path.addEventListener('input',()=>{
    if(busy||path.disabled)return;
    drafts.set(choice,path.value);message('');paint();
  });
  useDetected.onclick=()=>{
    if(busy||useDetected.hidden)return;
    path.value='';drafts.set(choice,'');message('');paint();path.focus({preventScroll:true});
  };
  browse.onclick=async()=>{
    if(busy||!saved||browse.disabled||!supported(rowFor(choice)))return;
    const ticket=epoch,currentKind=choice;
    busy='browsing';message('');paint();
    try{
      const picked=await invoke('tex-engine-browse',{kind:currentKind});
      if(!dialog.open||ticket!==epoch||typeof picked!=='string')return;
      path.value=picked;drafts.set(currentKind,picked);
    }catch(error){
      if(dialog.open&&ticket===epoch)message('Could not open the file picker. '+errorText(error),true);
    }finally{
      if(dialog.open&&ticket===epoch){busy='';paint();path.focus({preventScroll:true});}
    }
  };
  preferences.register({
    pages:['compiler'],
    enter(){if(!saved&&!busy)void load();},
    dirty:()=>pending().changed,
    invalid:()=>busy?'Checking compiler…':!valid?'PDF compiler needs a valid executable.':'',
    async apply(){
      const {result}=pending();
      busy='saving';message('Applying compiler choice…');paint();
      try{
        take(await invoke('tex-engine-select',result));
        message('');
        doc.dispatchEvent(new CustomEvent('instant-compiler-changed',{detail:saved}));
      }catch(error){
        message('Compiler was not changed. '+errorText(error),true);
        notice.scrollIntoView({block:'nearest'});
        throw Error('Could not apply the PDF compiler.');
      }finally{busy='';paint();}
    },
    end(){epoch++;busy='';saved=null;drafts.clear();},
  });
  return open;
}
