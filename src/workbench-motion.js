const inkAnimations=new WeakMap();

// The new file/mode is active immediately. Only its new ink settles; no
// outgoing document survives, and geometry/scroll/caret stay untouched.
export function settleInk(node,name='it-file-ink'){
  if(!node?.animate)return;
  const {defaultView:win,documentElement:root}=node.ownerDocument;
  const previous=inkAnimations.get(node);
  previous?.cancel();
  if(root.dataset.motion==='reduced'||win.matchMedia('(prefers-reduced-motion: reduce)').matches||
     win.matchMedia('(forced-colors: active)').matches||!node.getClientRects().length)return;
  const style=win.getComputedStyle(root);
  const duration=parseFloat(style.getPropertyValue('--it-motion-paint'));
  if(!(duration>0))return;
  const animation=node.animate([{opacity:.90},{opacity:1}],{
    duration,easing:style.getPropertyValue('--it-motion-ease').trim()||'ease-out',
  });
  animation.id=name;inkAnimations.set(node,animation);
  const forget=()=>{if(inkAnimations.get(node)===animation)inkAnimations.delete(node);};
  animation.finished.then(forget,forget);
}
