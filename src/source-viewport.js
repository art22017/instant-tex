import {EditorSelection} from '@codemirror/state';
import {EditorView} from '@codemirror/view';
import {glassViewportInset} from './glass-viewport.js';

const caretClearance=12;
export function sourceCaretMargins(view) {
  return {top:glassViewportInset(view.scrollDOM)+caretClearance,bottom:caretClearance};
}

// CodeMirror estimates heights for off-screen wrapped lines. A raw scrollTop
// can find a different line after setState, a font change, or relaunch.
// Store a document position from the upper visual row and its on-screen inset
// instead. Restoring the viewport is not a cursor or document transaction.
export function captureSourceViewport(view) {
  const scroller=view.scrollDOM;
  if(!scroller.clientHeight||!scroller.clientWidth)return null;
  const top=scroller.getBoundingClientRect().top+scroller.clientTop+glassViewportInset(scroller);
  const x=view.contentDOM.getBoundingClientRect().left+1;
  const y=top+Math.min(6,scroller.clientHeight-1);
  const anchor=view.posAtCoords({x,y},false);
  if(anchor==null)return null;
  const rect=view.coordsAtPos(anchor,1);
  return rect?{anchor,inset:rect.top-top}:null;
}

export function restoreSourceViewport(view,viewport) {
  if(!Number.isInteger(viewport?.anchor)||viewport.anchor<0||viewport.anchor>view.state.doc.length||
    !Number.isFinite(viewport.inset)||Math.abs(viewport.inset)>10000)return false;
  view.dispatch({effects:EditorView.scrollIntoView(EditorSelection.cursor(viewport.anchor,1),{
    // Keep saved reading positions relative to the header rather than
    // shifting them by the extra clearance used for ordinary caret reveals.
    y:'start',yMargin:viewport.inset-caretClearance,x:'nearest',
  })});
  return true;
}
