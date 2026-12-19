import {iconElement} from './icons.js';

// File, workspace and layout commands share one grid even when the icon,
// shortcut, count or check is absent. Command owners keep their own events.
export function fillShellMenuRow(button,{label,glyph,shortcut,badge}){
  const doc=button.ownerDocument;
  const span=(name)=>{const el=doc.createElement('span');el.className=name;return el;};
  const leading=span('it-menu-leading'),caption=span('it-menu-label'),meta=span('it-menu-meta'),state=span('it-menu-state');
  leading.setAttribute('aria-hidden','true');state.setAttribute('aria-hidden','true');
  if(glyph)leading.append(typeof glyph==='string'?iconElement(glyph,doc):glyph);
  caption.textContent=label;button.dataset.label=label;
  if(badge)meta.append(badge);
  if(shortcut){
    const keys=doc.createElement('kbd');keys.setAttribute('aria-hidden','true');keys.textContent=shortcut;meta.append(keys);
    if(!button.hasAttribute('aria-keyshortcuts'))button.setAttribute('aria-keyshortcuts',shortcut.replace(/^Ctrl(?=\+)/,'Control'));
  }
  state.append(iconElement('check',doc));
  button.classList.add('it-menu-row');button.replaceChildren(leading,caption,meta,state);
  return {leading,caption,meta,state};
}
