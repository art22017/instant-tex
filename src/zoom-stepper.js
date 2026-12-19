import {createElement,Minus,Plus,Check} from 'lucide';

const percentage=s=>/^\d{1,3}%?$/.test(s)?Number.parseInt(s,10):NaN;
export const pdfScales=[25,33,50,67,75,90,100,110,125,150,175,200,250,300,400];
export const instantScales=Array.from({length:21},(_,i)=>50+10*i);
export function stepZoom(current,steps,direction){
  return direction<0?steps.findLast(n=>n<current):steps.find(n=>n>current);
}
export function normalizePdfZoom(v){
  const n=Number(v);return Number.isFinite(n)&&n>=.25&&n<=4?String(Math.round(n*100)/100):'fit';
}
// The editor and reader keep their canonical values. This small, editable
// control changes the real zoom, including keyboard- or wheel-selected values.
export function mountZoomStepper({host,field,kind,fitPercent=()=>null}){
  const doc=host.ownerDocument,win=doc.defaultView,pdf=kind==='PDF',steps=pdf?pdfScales:instantScales;
  const min=steps[0],max=steps.at(-1),zone=pdf?'workspace-pdf-reader':'preview-scroll';
  const create=(tag,cls)=>{const n=doc.createElement(tag);n.className=cls;return n;};
  const glyph=I=>createElement(I,{width:14,height:14,'aria-hidden':'true',focusable:'false'});
  const row=create('div','zoom-stepper-row'),label=create('span','output-zoom-heading');
  label.textContent='Zoom'; const controls=create('div','zoom-stepper');controls.setAttribute('role','group');controls.setAttribute('aria-label',kind+' zoom');
  const stepButton=(name,Icon)=>{const b=create('button','zoom-step-button');b.type='button';b.setAttribute('aria-label',name);b.title=name;b.setAttribute('aria-controls',zone);b.append(glyph(Icon));return b;};
  const down=stepButton('Zoom out',Minus),up=stepButton('Zoom in',Plus);
  const number=create('span','zoom-entry'),input=create('input','zoom-percent'),unit=create('span','zoom-unit');
  input.type='text';input.inputMode='numeric';input.autocomplete='off';input.spellcheck=false;input.setAttribute('role','spinbutton');input.setAttribute('aria-label',kind+' zoom percentage');
  input.setAttribute('aria-controls',zone);input.setAttribute('aria-valuemax',String(max));input.title='Type a percentage and press Enter';
  unit.textContent='%';unit.setAttribute('aria-hidden','true');number.append(input,unit);
  controls.append(down,number,up);row.append(label,controls);host.append(row);
  let fit=null;if(pdf){
    fit=create('button','zoom-fit');fit.type='button';fit.setAttribute('aria-controls',zone);fit.append(glyph(Check),doc.createTextNode('Fit page width'));host.append(fit);
  }
  const presets=create('div','zoom-presets');
  presets.setAttribute('role','group');presets.setAttribute('aria-label',kind+' zoom presets');
  const choices=(pdf?[75,100,125,150]:[80,100,125,150]).map(n=>{
    const button=create('button','zoom-preset');button.type='button';
    button.setAttribute('aria-controls',zone);button.textContent=n+'%';
    button.onclick=()=>apply(n);presets.append(button);
    return {button,n};
  });
  host.append(presets);
  let editing=false;
  const value=()=>pdf?(field.value==='fit'?fitPercent():Math.round(Number(field.value)*100)):Number(field.value);
  const atFit=()=>pdf&&field.value==='fit';
  function update(force=false){
    const n=value(),known=Number.isFinite(n)&&n>0;
    if(force||!editing)input.value=known?String(n):'';
    input.setAttribute('aria-valuemin',String(known?Math.min(min,n):min));
    input.setAttribute('aria-valuemax',String(known?Math.max(max,n):max));
    if(known)input.setAttribute('aria-valuenow',String(n));else input.removeAttribute('aria-valuenow');
    input.setAttribute('aria-valuetext',atFit()?(known?'Fit page width, '+n+' percent':'Fit page width'):String(n)+' percent');
    down.disabled=!known||stepZoom(n,steps,-1)===undefined;
    up.disabled=!known||stepZoom(n,steps,1)===undefined;
    if(fit)fit.setAttribute('aria-pressed',String(atFit()));
    for(const choice of choices)choice.button.setAttribute('aria-pressed',String(!atFit()&&choice.n===n));
  }
  function apply(n){
    const next=n==='fit'?'fit':String(pdf?n/100:n);
    if(next!==field.value){
      if(![...field.options].some(o=>o.value===next))field.add(new win.Option(n+'%',next));
      field.value=next;field.dispatchEvent(new win.Event('change',{bubbles:true}));
    }
    editing=false;update(true);
  }
  function step(dir){
    const n=stepZoom(value(),steps,dir);if(n!==undefined)apply(n);
    const b=dir<0?down:up;if(b.disabled&&host.contains(doc.activeElement)===false)input.focus({preventScroll:true});
  }
  down.onclick=()=>step(-1);up.onclick=()=>step(1);
  if(fit)fit.onclick=()=>{const n=value();if(atFit()&&!Number.isFinite(n))return;apply(atFit()?Math.min(max,Math.max(min,n)):'fit');};
  function commit(){
    if(!editing)return;
    const n=percentage(input.value.trim());editing=false;
    if(Number.isFinite(n)&&n>=min&&n<=max){if(n!==value())apply(n);}
    update(true);
  }
  input.addEventListener('focus',()=>input.select());
  input.addEventListener('input',()=>{editing=true;});
  input.addEventListener('blur',commit);
  input.addEventListener('keydown',e=>{
    if(e.isComposing||e.altKey||e.ctrlKey||e.metaKey)return;
    if(e.key==='Enter'){e.preventDefault();commit();input.select();}
    else if(e.key==='Escape'){editing=false;update(true);}
    else if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();step(e.key==='ArrowDown'?-1:1);input.select();}
    else if(e.key==='Home'||e.key==='End'){if(editing)return;e.preventDefault();apply(e.key==='Home'?min:max);input.select();}
  });
  field.addEventListener('change',()=>update(true));
  new win.MutationObserver(()=>update()).observe(field,{childList:true,subtree:true,characterData:true});
  update(true);
  return {update:()=>update(),cancel:()=>{editing=false;update(true);}};
}
