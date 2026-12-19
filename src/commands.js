import {icon,iconElement} from './icons.js';
import {fillShellMenuRow} from './shell-menu-row.js';

// Commands reuse the same owners as the menus, including capability checks,
// file locks and the distinction between local builds and download consent.
export function mountCommands({find,closeTab,showTool,goToLine,getFiles}){
  const $=id=>document.getElementById(id);
  const click=id=>()=>$(id).click();
  const dialog=document.createElement('dialog');
  dialog.id='command-palette';dialog.setAttribute('aria-label','Commands and open files');
  dialog.innerHTML=`
    <div class="command-search">${icon('search')}<input type="text" role="combobox" aria-expanded="true" aria-controls="command-results" aria-autocomplete="list" aria-label="Find a command or open file" placeholder="Find a command, file or :line" spellcheck="false" autocomplete="off"><kbd>Esc</kbd></div>
    <div id="command-results" role="listbox" aria-label="Results"></div>
    <p role="status" hidden>No matching commands or files</p>`;
  document.body.append(dialog);
  const input=dialog.querySelector('input'),list=$('command-results'),empty=dialog.querySelector('p');
  const sourceActions=[
    ['search','Find in source','Ctrl+F',()=>find(false)],
    ['edit','Find and replace','Ctrl+H',()=>find(true)],
    ['bodyJump','Go to line…','Ctrl+G',()=>show(':')],
  ];
  const actions=[
    ...sourceActions,
    ['new','New document…','Ctrl+N',click('new')],
    ['open','Open file…','Ctrl+O',click('open')],
    ['save','Save','Ctrl+S',click('save')],
    ['saveAs','Save as…','Ctrl+Shift+S',click('save-as')],
    ['close','Close tab','Ctrl+W',closeTab],
    ['project','Project','Alt+1',click('tool-project')],
    ['structure','Document structure','Alt+7',click('tool-structure')],
    ['problems','Problems and build output','Alt+6',click('problems-toggle')],
    ['typeset','Compile PDF offline','F5',click('it-typeset')],
    ['pdf','PDF build details…','',click('compile-open')],
    ['settings','Compiler settings…','',click('compiler-settings'),'compiler-settings'],
    ['pdf','Show PDF','',click('output-compiled-tab')],
    ['read','Show Instant preview','',click('output-live-tab')],
    ['bodyJump','Go to document body','',click('source-content-jump'),'source-content-jump'],
    ['assistant','Ask ChatGPT','',click('ai-toggle')],
    ['settings','Settings…','Ctrl+,',click('appearance-toggle')],
    ['textSuggestion','Inline suggestions…','',click('autocomplete-toggle'),'autocomplete-toggle'],
    ['example','Open an example','',click('example')],
    ['help','Editor guide','F1',click('help')],
  ];
  // Narrow windows hide the tool strip. Keep the same actions discoverable
  // from Navigate, with the same shortcuts and keyboard menu behavior.
  const navigation=$('it-navigation-slot');
  const navigate=[['commands','Command palette…','Ctrl+Shift+P',()=>show()],...sourceActions];
  for(const [glyph,label,shortcut,run] of navigate){
    const button=document.createElement('button');button.type='button';button.tabIndex=-1;
    button.setAttribute('role','menuitem');fillShellMenuRow(button,{label,glyph,shortcut});
    button.onclick=run;navigation.before(button);
  }
  let results=[],selected=0;
  function select(index){
    if(!results.length)return;
    list.children[selected]?.setAttribute('aria-selected','false');
    selected=(index+results.length)%results.length;
    const row=list.children[selected];row.setAttribute('aria-selected','true');
    input.setAttribute('aria-activedescendant',row.id);
    row.scrollIntoView({block:'nearest'});
  }
  function choose(index){
    const command=results[index];
    if(!command)return;
    dialog.close();command[3]();
  }
  function filter(){
    const term=input.value.trim().toLocaleLowerCase(),parts=term.split(/\s+/);
    const files=getFiles().map(file=>['example',file.name,'Open tab',file.activate]);
    const line=/^:(\d+)$/.exec(term)?.[1];
    empty.textContent=term.startsWith(':')?'Type a line number after the colon':'No matching commands or files';
    results=line?[['bodyJump','Go to line '+line,'',()=>goToLine(+line)]]:
      [...actions,...files].filter(([,label,, ,owner])=>(!owner||!$(owner).hidden)&&parts.every(word=>label.toLocaleLowerCase().includes(word)));
    list.replaceChildren();input.removeAttribute('aria-activedescendant');empty.hidden=!!results.length;
    results.forEach(([glyph,label,shortcut],index)=>{
      const row=document.createElement('div');
      row.id='command-'+index;row.setAttribute('role','option');row.setAttribute('aria-selected','false');
      const name=document.createElement('span'),hint=document.createElement('kbd');
      name.textContent=label;hint.textContent=shortcut;
      row.append(iconElement(glyph),name,hint);
      row.onpointerdown=e=>e.preventDefault();row.onclick=()=>choose(index);
      row.onpointermove=e=>{if(e.pointerType==='mouse'&&index!==selected&&(e.movementX||e.movementY))select(index);};
      list.append(row);
    });
    select(0);
  }
  function show(value=''){
    if(document.querySelector('dialog[open]'))return;
    dialog.showModal();input.value=value;filter();input.focus();
  }
  input.oninput=filter;
  input.onkeydown=e=>{
    if(e.isComposing)return;
    if(e.key==='ArrowDown'||e.key==='ArrowUp')select(selected+(e.key==='ArrowDown'?1:-1));
    else if(e.key==='Enter')choose(selected);
    else return;
    e.preventDefault();
  };
  dialog.addEventListener('pointerdown',e=>{if(e.target===dialog)dialog.close();});
  document.addEventListener('keydown',e=>{
    if(e.defaultPrevented||e.isComposing||e.altKey||!(e.ctrlKey||e.metaKey)||document.querySelector('dialog[open]'))return;
    if(e.shiftKey&&e.code==='KeyP'){e.preventDefault();if(!e.repeat)show();}
    else if(!e.shiftKey&&e.code==='KeyG'&&e.target.closest('#editor')){e.preventDefault();show(':');}
    else if(!e.shiftKey&&e.code==='KeyW'&&!e.target.closest('#ai-panel')){e.preventDefault();if(!e.repeat)closeTab();}
  },true);
  const rail=document.createElement('nav');rail.id='tool-strip';rail.setAttribute('aria-label','Workspace tools');
  const tip=document.createElement('span');tip.className='tool-hint';tip.hidden=true;tip.setAttribute('aria-hidden','true');
  document.body.append(tip);
  let timer;
  function clearHint(){clearTimeout(timer);tip.hidden=true;}
  function tool(name,glyph,action,key='',owner='',attribute='aria-expanded'){
    const button=document.createElement('button');button.type='button';button.dataset.tool=glyph;
    button.setAttribute('aria-label',name);button.append(iconElement(glyph));
    if(key)button.setAttribute('aria-keyshortcuts',key.replace('Ctrl','Control'));
    if(owner){
      const target=$(owner),controls=target.getAttribute('aria-controls');
      if(controls)button.setAttribute('aria-controls',controls);
      const sync=()=>button.setAttribute('aria-pressed',String(target.getAttribute(attribute)==='true'));
      new MutationObserver(sync).observe(target,{attributes:true,attributeFilter:[attribute]});sync();
    }
    const hint=()=>{
      clearHint();
      timer=setTimeout(()=>{
        if(!button.getClientRects().length)return;
        tip.textContent=name+(key?'    '+key:'');
        const rect=button.getBoundingClientRect();
        tip.style.left=rect.right+9+'px';tip.style.top=rect.top+'px';tip.hidden=false;
      },380);
    };
    button.onpointerenter=hint;button.onpointerleave=button.onblur=clearHint;
    button.onfocus=()=>{if(button.matches(':focus-visible'))hint();};
    button.onclick=()=>{clearHint();action(button.getAttribute('aria-pressed')==='true');};
    rail.append(button);
  }
  tool('Project','project',on=>showTool(on?null:'project'),'Alt+1','tool-project','aria-checked');
  tool('Structure','structure',on=>showTool(on?null:'structure'),'Alt+7','tool-structure','aria-checked');
  tool('Find in source','search',()=>find(false),'Ctrl+F');
  tool('Command palette','commands',()=>show(),'Ctrl+Shift+P');
  tool('ChatGPT','assistant',on=>$(on?'ai-close':'ai-toggle').click(),'','ai-toggle');
  tool('Problems','problems',click('problems-toggle'),'Alt+6','problems-toggle','aria-checked');
  tool('Settings','settings',click('appearance-toggle'),'Ctrl+,','appearance-toggle');
  document.querySelector('main').prepend(rail);
  $('preview-commands').onclick=()=>show();
  document.addEventListener('pointerdown',clearHint,true);
  window.addEventListener('blur',clearHint);
}
