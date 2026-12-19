import {iconElement} from './icons.js';

let sequence=0;
const tidy=text=>text.trim().replace(/\s+/g,' ');

// Select-only combobox. Keep the existing select as the value and event
// adapter; only this trigger/list is visible or exposed to assistive tech.
export function mountUtilityChoice(select,{inline=false,keepOpenOnPointer=null,decorateOption=null,openLabel=null,listMinWidth=144,listMaxHeight=246}={}){
  const doc=select.ownerDocument,win=doc.defaultView;
  const key='it-utility-choice-'+(++sequence), labels=[...(select.labels||[])];
  const labelText=labels.map(label=>{
    const copy=label.cloneNode(true);copy.querySelectorAll('select,input,button,.utility-choice').forEach(n=>n.remove());return tidy(copy.textContent);
  }).filter(Boolean).join(' ');
  const element=doc.createElement('span'),trigger=doc.createElement('span'),value=doc.createElement('span'),list=doc.createElement('div');
  element.className='utility-choice';trigger.className='utility-choice-trigger';value.className='utility-choice-value';list.className='utility-choice-list';
  trigger.setAttribute('role','combobox');trigger.setAttribute('aria-haspopup','listbox');trigger.setAttribute('aria-controls',key);
  trigger.setAttribute('aria-expanded','false');
  if(select.hasAttribute('aria-labelledby'))trigger.setAttribute('aria-labelledby',select.getAttribute('aria-labelledby'));
  else trigger.setAttribute('aria-label',select.getAttribute('aria-label')||labelText||'Choose an option');
  if(select.hasAttribute('aria-describedby'))trigger.setAttribute('aria-describedby',select.getAttribute('aria-describedby'));
  list.id=key;list.hidden=true;list.setAttribute('role','listbox');
  list.setAttribute('aria-label',trigger.getAttribute('aria-label')||labelText||'Options');
  const topLayer=!inline&&typeof list.showPopover==='function';if(topLayer)list.setAttribute('popover','manual');
  trigger.append(value,iconElement('chevron',doc));select.before(element);element.append(select,trigger,list);
  select.hidden=true;select.tabIndex=-1;

  let opened=false,active=-1,rows=[],signature='',query='',typedAt=0;
  const focus=()=>{if(!select.disabled)trigger.focus({preventScroll:true});};
  const showValue=()=>{value.textContent=(opened&&openLabel)||select.selectedOptions[0]?.label||'Choose';};
  function close(){
    if(!opened)return;
    opened=false;query='';active=-1;trigger.setAttribute('aria-expanded','false');trigger.removeAttribute('aria-activedescendant');
    showValue();
    if(topLayer&&list.matches(':popover-open'))list.hidePopover();list.hidden=true;
  }
  function place(){
    if(!opened)return;
    if(!trigger.getClientRects().length){close();return;}
    if(inline)return;
    const box=trigger.getBoundingClientRect(),edge=8,gap=4;
    const maxW=Math.max(0,doc.documentElement.clientWidth-2*edge),w=Math.min(Math.max(listMinWidth,box.width),maxW);
    const below=win.innerHeight-box.bottom-gap-edge,above=box.top-gap-edge;
    list.style.width=w+'px';
    list.style.left=Math.max(edge,Math.min(box.left,doc.documentElement.clientWidth-w-edge))+'px';
    const requested=Math.min(listMaxHeight,list.scrollHeight);const upwards=below<requested&&above>below;
    const height=Math.max(24,Math.min(listMaxHeight,upwards?above:below));
    list.style.maxHeight=height+'px';
    list.style.top=Math.max(edge,upwards?box.top-gap-list.offsetHeight:box.bottom+gap)+'px';
  }
  function mark(index,scroll=false){
    if(!rows[index]||rows[index].getAttribute('aria-disabled')==='true')return;
    active=index;
    for(let i=0;i<rows.length;i++)rows[i].toggleAttribute('data-active',i===active);
    trigger.setAttribute('aria-activedescendant',rows[active].id);
    if(scroll){
      if(inline){rows[active].scrollIntoView({block:'nearest',inline:'nearest'});return;}
      const bounds=list.getBoundingClientRect(),row=rows[active].getBoundingClientRect(),delta=row.top<bounds.top?row.top-bounds.top:row.bottom>bounds.bottom?row.bottom-bounds.bottom:0;
      if(delta)list.scrollTop+=delta;
    }
  }
  function commit(index,pointer=false){
    if(!opened||select.disabled||!rows[index]||rows[index].getAttribute('aria-disabled')==='true')return;
    const changed=select.selectedIndex!==index;select.selectedIndex=index;
    // An inset palette can be compared live. Ordinary popups and keyboard
    // confirmation always close; arrow navigation alone never writes a setting.
    const retain=pointer&&keepOpenOnPointer?.(select.options[index]);
    if(retain)mark(index);else close();
    sync();focus();
    if(inline&&!retain)trigger.scrollIntoView({block:'nearest',inline:'nearest'});
    if(changed){select.dispatchEvent(new win.Event('input',{bubbles:true}));select.dispatchEvent(new win.Event('change',{bubbles:true}));}
  }
  function sync(){
    trigger.tabIndex=select.disabled?-1:0;trigger.setAttribute('aria-disabled',String(select.disabled));
    const options=[...select.options];showValue();
    const data=options.map(o=>[o.label,o.hidden,o.disabled||o.parentElement?.disabled===true,o.parentElement?.tagName==='OPTGROUP'?o.parentElement.label:null]);
    const next=JSON.stringify(data);
    if(signature!==next){
      list.replaceChildren();let group=null,parent=list;
      rows=data.map(([label,hidden,disabled,heading],index)=>{
        if(heading!==group){group=heading;parent=list;if(heading!==null){
          parent=doc.createElement('div');parent.setAttribute('role','group');parent.setAttribute('aria-label',heading);
          const caption=doc.createElement('span');caption.className='utility-choice-group';caption.setAttribute('aria-hidden','true');caption.textContent=heading;parent.append(caption);list.append(parent);
        }}
        const row=doc.createElement('div');row.id=key+'-'+index;row.className='utility-choice-option';row.setAttribute('role','option');
        row.setAttribute('aria-label',label); // The painted check and swatches are not part of the name.
        row.hidden=hidden;row.setAttribute('aria-disabled',String(disabled||hidden));row.textContent=label;
        const decoration=decorateOption?.(options[index],row);if(decoration)row.prepend(decoration);
        row.addEventListener('pointermove',event=>{
          if(event.pointerType==='mouse'&&index!==active&&(event.movementX||event.movementY))mark(index);
        });
        row.addEventListener('pointerdown',event=>event.preventDefault());row.addEventListener('click',event=>commit(index,event.detail>0));
        parent.append(row);return row;
      });signature=next;
    }
    rows.forEach((row,index)=>row.setAttribute('aria-selected',String(index===select.selectedIndex)));
    if(opened&&select.disabled)close();
    else if(opened){place();mark(active<0?select.selectedIndex:active);}
  }
  function available(){return rows.map((n,i)=>[n,i]).filter(([n])=>n.getAttribute('aria-disabled')!=='true').map(([,i])=>i);}
  function open(){
    if(opened||select.disabled||!available().length)return;
    opened=true;list.hidden=false;if(topLayer)list.showPopover();trigger.setAttribute('aria-expanded','true');showValue();place();
    mark(available().includes(select.selectedIndex)?select.selectedIndex:available()[0],true);
  }
  trigger.addEventListener('click',()=>{focus();if(opened)close();else open();});
  trigger.addEventListener('keydown',event=>{
    if(select.disabled||event.metaKey||event.ctrlKey||event.isComposing)return;
    const k=event.key,opts=available();
    const typing=k.length===1&&k!==' '&&!event.altKey;
    if(!opened){
      if(!typing&&!['ArrowDown','ArrowUp','Enter',' '].includes(k))return;
      event.preventDefault();event.stopPropagation();open();if(!typing)return;
    }
    if(k==='Tab'){close();return;}
    if(k==='Escape'){event.preventDefault();event.stopImmediatePropagation();close();if(inline)trigger.scrollIntoView({block:'nearest',inline:'nearest'});return;}
    if(['ArrowDown','ArrowUp','Home','End','Enter',' '].includes(k)){
      event.preventDefault();event.stopPropagation();
      if(k==='Enter'||k===' '){commit(active);return;}
      const pos=opts.indexOf(active),index=k==='Home'?0:k==='End'?opts.length-1:Math.max(0,Math.min(opts.length-1,pos+(k==='ArrowDown'?1:-1)));
      mark(opts[index],true);return;
    }
    if(typing){
      event.preventDefault();event.stopPropagation();
      const now=win.performance.now(),letter=k.toLocaleLowerCase();
      const previous=now-typedAt<650?query:'',cycle=previous===letter;
      query=cycle?letter:previous+letter;typedAt=now;
      const start=Math.max(0,opts.indexOf(active)+(cycle?1:0));
      const ordered=opts.slice(start).concat(opts.slice(0,start));
      const find=()=>ordered.find(i=>rows[i].getAttribute('aria-label').toLocaleLowerCase().startsWith(query));
      let found=find();
      if(found===undefined){query=letter;found=find();}
      if(found!==undefined)mark(found,true);
    }
  });
  for(const label of labels)label.addEventListener('click',event=>{
    if(element.contains(event.target)||event.target.closest('button,a,input,select,textarea'))return;
    event.preventDefault();focus();
  });
  doc.addEventListener('pointerdown',event=>{if(opened&&!element.contains(event.target))close();},true);
  doc.addEventListener('focusin',event=>{if(opened&&!element.contains(event.target))close();});
  win.addEventListener('resize',place);
  doc.addEventListener('scroll',event=>{if(opened&&event.target!==list&&!list.contains(event.target))place();},true);
  select.addEventListener('input',sync);select.addEventListener('change',sync);
  new win.MutationObserver(sync).observe(select,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled','label','hidden','selected']});
  sync();return {element,trigger,sync,focus,close,isOpen:()=>opened};
}
