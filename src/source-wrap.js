import {Decoration,EditorView,ViewPlugin} from '@codemirror/view';

export function continuedIndent(text,tabSize){
  let columns=0;
  for(let i=0;i<text.length&&columns<9;i++){
    const c=text[i];
    if(c===' ')columns++;
    else if(c==='\t')columns+=tabSize-columns%tabSize;
    else break;
  }
  return Math.min(columns,9);
}

// A soft wrap in prose is a new visual line, not a new indent. Give
// structural TeX (commands, math delimiters, alignment) a small indent
// while preserving literal spaces on the first row in either case.
const styles=[0,2].map(step=>Array.from({length:10},(_,columns)=>columns||step
  ?Decoration.line({attributes:{style:'--it-leading-indent:'+columns+'ch;--it-wrap-step:'+step+'ch'}}):null));
function read(view){
  const marks=[];
  let last=-1;
  for(const range of view.visibleRanges){
    for(let start=range.from;start<=range.to;){
      const line=view.state.doc.lineAt(start);
      if(line.from!==last){
        const structural=/^\s*[\\$&{}]/.test(line.text);
        const deco=styles[Number(structural)][continuedIndent(line.text,view.state.tabSize)];
        if(deco)marks.push(deco.range(line.from));
        last=line.from;
      }
      start=line.to+1;
    }
  }
  return Decoration.set(marks,true);
}
export const sourceSoftWrap=ViewPlugin.fromClass(class{
  constructor(view){this.decorations=read(view);}
  update(update){
    if(update.viewportChanged||update.docChanged||update.state.tabSize!==update.startState.tabSize)
      this.decorations=read(update.view);
  }
},{decorations:plugin=>plugin.decorations});
