import {originalAppMark} from './brand-mark.js';
import {iconElement} from './icons.js';

const categories=[
  ['Appearance & Behavior',[
    ['appearance','Appearance','theme palette colors dark light system тема цвет схема светлая темная тёмная оформление внешний вид акцент'],
    ['window','Window & motion','title bar glass frost grain effects animations system frame blur окно панель эффекты размытие блюр шум анимации рамка'],
  ]],
  ['Editor',[
    ['fonts','Fonts','type typography editor source text size weight jetbrains font шрифт размер начертание толщина текст типографика'],
    ['instant','Instant preview','output width zoom print guide preview follow editor scrolling просмотр масштаб прокрутка ширина превью печать'],
    ['suggestions','Inline suggestions','completion autocomplete local model GPU CPU tokens suggestions автодополнение подсказки локальная модель'],
  ]],
  ['Tools',[
    ['compiler','PDF compiler','build xelatex pdflatex lualatex tectonic texlive executable engine компилятор сборка собрать движок путь'],
    ['chatgpt','ChatGPT','model session sign in account connection chatgpt codex AI чат модель подключение вход аккаунт'],
  ]],
];

// Page controllers own their values. The dialog owns navigation, focus and
// the Apply boundary, including drafts on pages hidden by a search.
export function createSettings(){
  const $=id=>document.getElementById(id);
  const dialog=$('settings-dialog'),toggle=$('appearance-toggle'),tree=$('settings-tree');
  const filter=$('settings-filter'),clear=$('settings-clear'),location=$('settings-location');
  const scroll=dialog.querySelector('.settings-scroll'),status=$('settings-status');
  const back=$('settings-back'),forward=$('settings-forward'),reset=$('appearance-reset');
  const ok=$('settings-ok'),cancel=$('settings-cancel'),apply=$('settings-apply'),close=$('settings-close');
  const pages=new Map(),groups=[],controllers=[];
  let active=null,history=[],index=-1,saving=false,afterClose,returnTo;
  $('settings-heading').before(originalAppMark(document));
  const entries=()=>[...pages.values()].filter(p=>!p.button.hidden);
  function refresh(){
    if(!dialog.open)return;
    const dirty=controllers.filter(c=>c.dirty?.());
    const invalid=dirty.find(c=>c.invalid?.());
    close.disabled=cancel.disabled=saving;
    ok.disabled=saving||!!invalid;
    apply.disabled=ok.disabled||!dirty.length;
    dialog.querySelector('.settings-body').inert=saving;
    reset.disabled=saving;
    reset.hidden=!active||!controllers.some(c=>c.reset&&c.pages.includes(active.key));
    for(const page of pages.values()){
      page.button.toggleAttribute('data-modified',dirty.some(c=>c.modified?.(page.key)??c.pages.includes(page.key)));
    }
    if(!saving)status.textContent=invalid?.invalid()||'';
  }
  function navigate(key,{record=true,focus=false}={}){
    const page=pages.get(key);
    if(!page||page.button.hidden)return;
    if(active!==page){
      if(active){
        active.page.hidden=true;
        active.button.removeAttribute('aria-current');
        for(const c of controllers)if(c.pages.includes(active.key))c.leave?.(active.key);
      }
      active=page;page.page.hidden=false;page.button.setAttribute('aria-current','page');
      location.firstElementChild.textContent=page.title;
      location.lastElementChild.textContent=page.name;
      scroll.scrollTop=0;
      for(const c of controllers)if(c.pages.includes(key))c.enter?.(key);
    }
    page.group.expand(true);
    page.button.scrollIntoView({block:'nearest'});
    if(focus)page.button.focus({preventScroll:true});
    if(record&&history[index]!==key){
      history.splice(++index);history.push(key);
    }
    back.disabled=index<=0;forward.disabled=index===history.length-1;
    refresh();
  }
  function buildTree(){
    for(const [title,children] of categories){
      const group=document.createElement('div'),heading=document.createElement('button'),list=document.createElement('div');
      list.id='category-'+children[0][0];heading.setAttribute('aria-controls',list.id);
      heading.className='category-title';heading.append(iconElement('right'),title);
      group.append(heading,list);tree.append(group);
      const branch={group,heading,list,expand(open){
        heading.setAttribute('aria-expanded',String(open));list.hidden=!open;
      }};
      groups.push(branch);branch.expand(true);heading.onclick=()=>branch.expand(list.hidden);
      for(const [key,name,tags] of children){
        const button=document.createElement('button'),page=$('settings-'+key);
        button.textContent=name;button.dataset.settingsPage=key;button.setAttribute('aria-controls',page.id);
        button.onclick=()=>navigate(key);
        list.append(button);page.setAttribute('aria-label',name);
        pages.set(key,{key,name,title,button,page,group:branch,terms:(title+' '+name+' '+tags).toLowerCase()});
      }
    }
  }
  buildTree();
  function search(auto=true){
    const query=filter.value.trim().toLowerCase(),terms=query.split(/\s+/);
    clear.hidden=!filter.value;
    for(const p of pages.values()){
      const available=p.key==='suggestions'?!$('autocomplete-toggle').hidden:p.key==='compiler'?!$('compiler-settings').hidden:true;
      const labels=[...p.page.querySelectorAll('h3,label,legend,option')].map(el=>el.textContent).join(' ');
      const text=p.terms+' '+labels.toLowerCase();
      p.button.hidden=!available||!terms.every(t=>text.includes(t));
    }
    for(const g of groups){
      g.group.hidden=![...g.list.children].some(b=>!b.hidden);
      if(query)g.expand(true);
    }
    const matches=entries();
    $('settings-empty').hidden=!!matches.length;
    if(auto&&matches.length&&(!active||active.button.hidden))navigate(matches[0].key,{record:false});
    else if(!query&&active)active.group.expand(true);
  }
  function travel(delta){
    const target=index+delta;
    if(!history[target])return;
    filter.value='';search(false);index=target;navigate(history[index],{record:false,focus:true});
  }
  back.onclick=()=>travel(-1);forward.onclick=()=>travel(1);
  function clearSearch(){
    filter.value='';search(false);navigate(history[index]);filter.focus();
  }
  filter.oninput=()=>search();clear.onclick=clearSearch;
  filter.onkeydown=e=>{
    if(e.isComposing)return;
    if(e.key==='Escape'&&filter.value){e.preventDefault();clearSearch();return;}
    const matches=entries();
    if(!matches.length)return;
    if(e.key==='Enter'){
      e.preventDefault();navigate(active.key,{focus:true});
    }else if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();
      navigate(matches[(matches.indexOf(active)+(e.key==='ArrowDown'?1:-1)+matches.length)%matches.length].key,{record:false});
    }
  };
  tree.onkeydown=e=>{
    if(e.altKey||e.ctrlKey||e.metaKey||e.isComposing)return;
    const nodes=[...tree.querySelectorAll('button')].filter(el=>!el.closest('[hidden]'));
    const i=nodes.indexOf(e.target),branch=groups.find(g=>g.group.contains(e.target));
    if(i<0||!branch)return;
    const next=({ArrowUp:i-1,ArrowDown:i+1,Home:0,End:nodes.length-1})[e.key];
    if(next!==undefined){
      e.preventDefault();
      const target=nodes[next];
      target?.focus();
      if(target?.dataset.settingsPage)navigate(target.dataset.settingsPage);
    }else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
      e.preventDefault();
      if(e.target!==branch.heading){
        if(e.key==='ArrowLeft')branch.heading.focus();
        else scroll.querySelector('section:not([hidden]) :is(button,input,[role=combobox]):not([disabled],[hidden])')?.focus();
      }else if(e.key==='ArrowRight'&&!branch.list.hidden){
        navigate(branch.list.querySelector('button:not([hidden])').dataset.settingsPage,{focus:true});
      }else branch.expand(e.key==='ArrowRight');
    }
  };
  dialog.addEventListener('keydown',e=>{
    if(e.defaultPrevented||e.isComposing)return;
    if(e.key==='Tab'){
      // WebView2 can hand Tab to the host when it reaches the final button.
      const last=apply.disabled?cancel:apply;
      if(e.shiftKey&&e.target===close){e.preventDefault();last.focus();}
      if(!e.shiftKey&&e.target===last){e.preventDefault();close.focus();}
      return;
    }
    if(e.altKey&&['ArrowLeft','ArrowRight'].includes(e.key)){
      e.preventDefault();travel(e.key==='ArrowLeft'?-1:1);
    }else if((e.ctrlKey||e.metaKey)&&e.code==='KeyF'){
      e.preventDefault();filter.focus();filter.select();
    }
  });
  function open(key='appearance',resume=null){
    if(document.querySelector('dialog[open]'))return;
    returnTo=document.activeElement;afterClose=resume;
    history=[];index=-1;filter.value='';status.textContent='';
    for(const g of groups)g.expand(true);
    for(const c of controllers)c.begin?.();
    search(false);
    dialog.showModal();
    toggle.setAttribute('aria-expanded','true');
    navigate(pages.get(key)?.button.hidden?'appearance':key);
    filter.focus({preventScroll:true});
  }
  function dismiss(){
    if(!dialog.open||saving)return;
    if(active){
      active.page.hidden=true;active.button.removeAttribute('aria-current');
      for(const c of controllers)if(c.pages.includes(active.key))c.leave?.(active.key);
      active=null;
    }
    for(const c of controllers)c.end?.();
    dialog.close();toggle.setAttribute('aria-expanded','false');
    if(!document.activeElement||document.activeElement===document.body||!document.activeElement.getClientRects().length){
      const target=returnTo?.isConnected&&returnTo.getClientRects().length?returnTo:$('it-file-toggle');
      target?.focus({preventScroll:true});
    }
    const resume=afterClose;afterClose=returnTo=null;
    resume?.();
  }
  async function save(exit){
    if(saving||ok.disabled)return;
    const dirty=controllers.filter(c=>c.dirty?.());
    if(!dirty.length){if(exit)dismiss();return;}
    saving=true;status.textContent='Saving…';refresh();
    let failed;
    try{
      for(const c of dirty){failed=c;await c.apply();}
      failed=null;
    }catch(error){
      filter.value='';search(false);navigate(failed.pages[0]);
      status.textContent=error?.message||'Could not apply settings.';
    }finally{
      const message=failed?status.textContent:'';
      saving=false;refresh();
      if(message)status.textContent=message;
    }
    if(!failed&&exit)dismiss();
    else if(!failed)ok.focus({preventScroll:true});
  }
  apply.onclick=()=>save(false);ok.onclick=()=>save(true);
  cancel.onclick=close.onclick=dismiss;
  dialog.oncancel=e=>{e.preventDefault();dismiss();};
  reset.onclick=()=>{
    for(const c of controllers)if(c.pages.includes(active.key))c.reset?.(active.key);
    refresh();
  };
  toggle.onclick=()=>open();
  document.addEventListener('keydown',event=>{
    if(event.defaultPrevented||event.isComposing||event.shiftKey||event.getModifierState('AltGraph')||document.querySelector('dialog[open]'))return;
    if((event.ctrlKey||event.metaKey)&&(!event.altKey&&event.code==='Comma'||event.altKey&&event.code==='KeyS')){
      event.preventDefault();event.stopPropagation();open();
    }
  },true);
  return {open,refresh,register:controller=>controllers.push(controller)};
}
