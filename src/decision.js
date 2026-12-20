import {icon} from './icons.js';

// Keep focus trapping, inert background and focus restoration native. The
// escape key, a second request or a closed dialog always mean cancel.
export function askDecision({title,body,save,discard,files=[]}){
  if(document.querySelector('dialog[open]'))return Promise.resolve('cancel');
  const dialog=document.createElement('dialog');
  dialog.className='decision-dialog';
  dialog.setAttribute('aria-labelledby','decision-heading');
  dialog.setAttribute('aria-describedby','decision-body');
  dialog.innerHTML=`<form method="dialog">
    <header><span>${icon(save?'save':'trash')}</span><h2 id="decision-heading"></h2></header>
    <p id="decision-body"></p><ul hidden></ul>
    <footer><button value="discard"></button><button value="cancel" autofocus>Cancel</button>
    <button value="save" data-ui-action="primary"></button></footer>
  </form>`;
  dialog.querySelector('h2').textContent=title;
  dialog.querySelector('p').textContent=body;
  const list=dialog.querySelector('ul');
  list.hidden=!files.length;
  for(const name of files){
    const row=document.createElement('li');
    row.textContent=name;list.append(row);
  }
  dialog.querySelector('[value=discard]').hidden=!discard;
  dialog.querySelector('[value=discard]').textContent=discard||'';
  const primary=dialog.querySelector('[value=save]');
  primary.hidden=!save;primary.textContent=save||'';
  document.body.append(dialog);
  return new Promise(resolve=>{
    dialog.addEventListener('close',()=>{
      dialog.remove();resolve(dialog.returnValue||'cancel');
    },{once:true});
    dialog.showModal();
  });
}
