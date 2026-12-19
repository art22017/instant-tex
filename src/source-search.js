import {search, openSearchPanel, closeSearchPanel, getSearchQuery, setSearchQuery, SearchQuery,
  findNext, findPrevious, replaceNext, replaceAll} from '@codemirror/search';
import {keymap} from '@codemirror/view';
import {icon} from './icons.js';

// Keep each document's query, highlights, selection and undo history in CodeMirror.
// A literal query is important for LaTeX commands such as \\newcommand.
function createPanel(view){
  const dom=document.createElement('section');
  dom.className='source-search';dom.setAttribute('aria-label','Find in source');
  dom.innerHTML=`
    <div class="find-line">
      <button name="expand" title="Toggle replace" aria-label="Toggle replace" aria-expanded="false">${icon('chevron')}</button>
      <input main-field name="search" aria-label="Find in source" placeholder="Find" spellcheck="false">
      <output aria-live="polite"></output>
      <button name="case" title="Match case" aria-label="Match case" aria-pressed="false">Aa</button>
      <button name="prev" title="Previous match (Shift+Enter)" aria-label="Previous match">${icon('up')}</button>
      <button name="next" title="Next match (Enter)" aria-label="Next match">${icon('down')}</button>
      <button name="close" title="Close search (Esc)" aria-label="Close search">${icon('close')}</button>
    </div>
    <div class="replace-line" hidden>
      <input name="replace" aria-label="Replace with" placeholder="Replace with" spellcheck="false">
      <button name="one">Replace</button><button name="all">All</button>
    </div>`;
  const field=name=>dom.querySelector('[name="'+name+'"]');
  const input=field('search'),replacement=field('replace'),count=dom.querySelector('output');
  const expand=field('expand'),replaceLine=dom.querySelector('.replace-line');
  let query,positions=[],timer;
  function showCount(){
    const match=positions.indexOf(view.state.selection.main.from);
    count.textContent=!query.valid?'':positions.length>999?'999+':
      !positions.length?'0':(match>=0?match+1+' / ':'')+positions.length;
    for(const name of ['next','prev','one','all'])field(name).disabled=!positions.length;
  }
  function refresh(){
    query=getSearchQuery(view.state);
    if(input.value!==query.search)input.value=query.search;
    if(replacement.value!==query.replace)replacement.value=query.replace;
    field('case').setAttribute('aria-pressed',String(query.caseSensitive));
    positions=[];
    if(query.valid){
      const cursor=query.getCursor(view.state.doc);
      while(positions.length<1000&&!cursor.next().done)positions.push(cursor.value.from);
    }
    showCount();
  }
  function commit(caseSensitive=query.caseSensitive){
    const next=new SearchQuery({search:input.value,replace:replacement.value,literal:true,caseSensitive});
    if(!next.eq(query))view.dispatch({effects:setSearchQuery.of(next)});
  }
  function toggle(open){
    replaceLine.hidden=!open;expand.setAttribute('aria-expanded',String(open));
    (open?replacement:input).focus();
  }
  input.oninput=replacement.oninput=()=>commit();
  field('case').onclick=()=>commit(!query.caseSensitive);
  expand.onclick=()=>toggle(replaceLine.hidden);
  for(const [name,fn] of Object.entries({next:findNext,prev:findPrevious,close:closeSearchPanel,one:replaceNext,all:replaceAll})){
    field(name).onclick=()=>fn(view);
  }
  dom.onkeydown=e=>{
    if(e.isComposing)return;
    const mod=e.ctrlKey||e.metaKey;
    if(e.key==='Escape')closeSearchPanel(view);
    else if(mod&&e.code==='KeyF'){input.focus();input.select();}
    else if(mod&&e.code==='KeyH')toggle(true);
    else if(e.key==='F3'||(e.key==='Enter'&&e.target.matches('input'))){
      if(query.valid)(e.target===replacement?replaceNext:e.shiftKey?findPrevious:findNext)(view);
    }else return;
    e.preventDefault();e.stopPropagation();
  };
  refresh();
  return {dom,top:false,mount(){input.focus({preventScroll:true});input.select();},
    update(u){
      const next=getSearchQuery(u.state);
      if(!query.eq(next)){clearTimeout(timer);refresh();}
      else if(u.docChanged){clearTimeout(timer);timer=setTimeout(refresh,100);}
      else if(u.selectionSet)showCount();
    },destroy(){clearTimeout(timer);}};
}

export function startFind(view,replace=false){
  openSearchPanel(view);
  if(replace)view.dom.querySelector('.source-search [name=expand][aria-expanded=false]')?.click();
  return true;
}
export const sourceSearch=[
  search({literal:true,createPanel}),
  keymap.of([{key:'Mod-f',run:view=>startFind(view)},{key:'Mod-h',run:view=>startFind(view,true)},
    {key:'F3',run:findNext,shift:findPrevious,preventDefault:true},{key:'Escape',run:closeSearchPanel}]),
];
