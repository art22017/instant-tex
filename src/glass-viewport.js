// The native scrollports extend under the title material. Semantic reading,
// caret and outline anchors must still be measured at the unobscured edge.
export function glassViewportInset(scroll){
  const doc=scroll?.ownerDocument;
  if(!doc?.documentElement.classList.contains('it-native-glass'))return 0;
  const edge=doc.querySelector('header.it-shell');
  if(!edge||!scroll.clientHeight||!edge.getClientRects().length)return 0;
  const inset=edge.getBoundingClientRect().bottom-scroll.getBoundingClientRect().top-scroll.clientTop;
  return Math.max(0,Math.min(scroll.clientHeight-1,inset));
}
