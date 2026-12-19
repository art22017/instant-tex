import {EditorState,Prec} from '@codemirror/state';
import {EditorView,keymap} from '@codemirror/view';
import {indexDocument,isSuppressed} from './tex-completion-context.js';
import {closeBrackets,closeBracketsKeymap} from '@codemirror/autocomplete';

function escaped(source,pos){
  let start=pos;
  while(start>0&&source[start-1]==='\\')start--;
  return (pos-start)%2===1;
}

function dollar(view,from,to,text){
  const {state}=view,range=state.selection.main;
  if(text!=='$'||view.compositionStarted||view.composing||state.readOnly||
    state.selection.ranges.length!==1||from!==range.from||to!==range.to)return false;
  const source=state.doc.toString();
  if(escaped(source,from))return false;
  const index=indexDocument(source);
  if(isSuppressed(index,from))return false;
  if(from===to){
    // A second keystroke inside an empty inline pair promotes it to display math.
    const displayOpen=index.display.filter(m=>m.toggle&&m.to<=from).length%2===1;
    const promote=!displayOpen&&source[from-1]==='$'&&!escaped(source,from-1)&&source[from-2]!=='$'&&source[from+1]!=='$';
    if(source[from]==='$'&&!promote){
      view.dispatch({selection:{anchor:from+1},userEvent:'select'});
      return true;
    }
    // Finish an unmatched delimiter in an imported or pasted document.
    let open=false;
    for(const pos of index.inlineDollars){
      if(pos>=from)break;
      open=!open;
    }
    if(open||displayOpen)return false;
  }
  view.dispatch({changes:{from,to,insert:'$'+source.slice(from,to)+'$'},
    selection:{anchor:range.anchor+1,head:range.head+1},userEvent:'input.type',scrollIntoView:true});
  return true;
}

function removePair(view){
  const {state}=view,{head,empty}=state.selection.main;
  if(!empty||!head||state.readOnly||view.composing||view.compositionStarted||state.selection.ranges.length!==1||
    state.sliceDoc(head-1,head+1)!=='$$')return false;
  const source=state.doc.toString();
  if(escaped(source,head-1)||isSuppressed(indexDocument(source),head))return false;
  view.dispatch({changes:{from:head-1,to:head+1},userEvent:'delete.backward'});
  return true;
}

export const bracketCompletion=[
  Prec.highest(EditorView.inputHandler.of(dollar)),
  Prec.highest(keymap.of([{key:'Backspace',run:removePair}])),
  EditorState.languageData.of(()=>[{closeBrackets:{brackets:['(','[','{']}}]),
  closeBrackets(),keymap.of(closeBracketsKeymap),
];
