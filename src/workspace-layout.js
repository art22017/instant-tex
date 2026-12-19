// The header layout control remains reachable when either document pane is hidden.
import {fillShellMenuRow} from './shell-menu-row.js';
import './workspace-layout.css';

const options = {write:'Source only', split:'Split view', read:'Output only'};
export const layoutIcons = {write:'layoutWrite',split:'layoutSplit',read:'layoutRead'};
const preferenceKey = 'instant-tex:workspace-layout:v1';

export function normalizeLayoutPreference(value) {
  if (!value || !Object.hasOwn(options,value.mode)) return null;
  return {mode:value.mode,writing:value.mode!=='read'?value.mode:value.writing==='write'?'write':'split'};
}

export function readLayoutPreference() {
  try {return normalizeLayoutPreference(JSON.parse(window.localStorage.getItem(preferenceKey)));} catch {return null;}
}

export function rememberLayout(mode,writing) {
  try {window.localStorage.setItem(preferenceKey,JSON.stringify({mode,writing}));} catch {/* the current layout still works */}
}

export function mountLayoutPicker({document=globalThis.document,onChange}) {
  const element=document.createElement('div'), label=document.createElement('div');
  element.id='it-layout-choices';element.setAttribute('role','group');element.setAttribute('aria-label','Editor layout');
  label.className='it-menu-heading it-layout-menu-caption';label.setAttribute('aria-hidden','true');
  const title=document.createElement('span'), shortcut=document.createElement('kbd');
  title.textContent='Editor layout';shortcut.textContent='Alt+L';label.append(title,shortcut);element.append(label);
  const items=[];
  for(const [id,text] of Object.entries(options)){
    const row=document.createElement('button');row.type='button';row.tabIndex=-1;
    row.setAttribute('role','menuitemradio');row.dataset.layoutMode=id;row.dataset.label=text;
    fillShellMenuRow(row,{label:text,glyph:layoutIcons[id]});
    row.addEventListener('click',()=>onChange(id));items.push(row);element.append(row);
  }
  const footer=document.createElement('div');footer.className='it-layout-menu-hint';footer.setAttribute('role','presentation');
  const toggle=document.createElement('kbd');toggle.textContent='Ctrl+Shift+F';
  footer.append(toggle,document.createTextNode(' toggles Output only'));element.append(footer);
  const show=mode=>items.forEach(row=>row.setAttribute('aria-checked',String(row.dataset.layoutMode===mode)));
  show('split');return {element,show};
}
