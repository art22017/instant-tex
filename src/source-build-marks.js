import './source-build-marks.css';
import {RangeSet,StateEffect,StateField} from '@codemirror/state';
import {Decoration,EditorView,GutterMarker,lineNumberMarkers} from '@codemirror/view';

const set=StateEffect.define();
class BuildErrorLine extends GutterMarker{elementClass='cm-pdf-error-line';}
const gutterMark=new BuildErrorLine();
const tokenMark=Decoration.mark({class:'cm-pdf-error-token',attributes:{title:'Undefined control sequence from the PDF build'}});
const instantMark=Decoration.mark({class:'cm-instant-warning-token',attributes:{title:'Instant cannot fully render this command. Compile PDF checks LaTeX.'}});
const onMarkedLine=(state,from)=>{
  const mark=state.field(sourceBuildMarks).lines.iter(from);
  return mark.value!==null&&mark.from===from;
};
const empty={key:'',marks:Decoration.none,lines:RangeSet.empty};
export const sourceBuildMarks=StateField.define({
  create:()=>empty,
  update(state,tr){
    if(tr.docChanged)state=empty;
    for(const effect of tr.effects)if(effect.is(set))state=effect.value;
    return state;
  },
  provide:field=>[
    EditorView.decorations.from(field,state=>state.marks),
    lineNumberMarkers.from(field,state=>state.lines),
    EditorView.contentAttributes.of(view=>{
      const attrs={'aria-keyshortcuts':'Alt+6 Control+Shift+M Meta+Shift+M'};
      if(onMarkedLine(view.state,view.state.doc.lineAt(view.state.selection.main.head).from))
        attrs['aria-description']='PDF error on this line. Press Alt+6 for details.';
      return attrs;
    }),
  ],
});
// Keep a mouse gesture inside the existing line-number target. The text,
// normal numbers, fold controls and a drag across the gutter do not activate it.
export function sourceBuildGutter(reveal){
  const press=new WeakMap();
  const number=event=>event.target.closest('.cm-lineNumbers .cm-pdf-error-line');
  const plain=event=>event.button===0&&!event.altKey&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey;
  return {
    mouseover(view,block,event){
      const row=number(event);
      if(row&&!row.title&&onMarkedLine(view.state,block.from)){
        row.title='Show PDF error on line '+view.state.doc.lineAt(block.from).number+' (Alt+6 from source)';
        row.addEventListener('mouseleave',()=>row.removeAttribute('title'),{once:true});
      }
      return false;
    },
    mousedown(view,block,event){
      press.delete(view);
      if(!plain(event)||!number(event)||!onMarkedLine(view.state,block.from))return false;
      press.set(view,{state:view.state.doc,from:block.from,x:event.clientX,y:event.clientY});
      return true;
    },
    click(view,block,event){
      const origin=press.get(view);press.delete(view);
      if(!origin||event.detail!==1||!plain(event)||!number(event)||origin.state!==view.state.doc||origin.from!==block.from||
        Math.hypot(event.clientX-origin.x,event.clientY-origin.y)>5||!onMarkedLine(view.state,block.from))return false;
      return reveal(view.state.doc.lineAt(block.from).number);
    },
  };
}
export function putSourceBuildMarks(editor,sites,preview=[]){
  const doc=editor.state.doc,ranges=[],positions=new Set(),covered=new Set();
  function add(list,decoration,native){
    for(const {from,to,command} of list||[]){
      if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<=from||to>doc.length||doc.sliceString(from,to)!==command)continue;
      const key=from+':'+to;
      if(covered.has(key))continue;
      covered.add(key);ranges.push(decoration.range(from,to));
      if(native)positions.add(doc.lineAt(from).from);
    }
  }
  add(sites,tokenMark,true);add(preview,instantMark,false);
  const key=ranges.map(range=>(range.value===tokenMark?'pdf:':'instant:')+range.from+':'+range.to).sort().join(';');
  if(editor.state.field(sourceBuildMarks).key===key)return;
  editor.dispatch({effects:set.of({
    key,marks:Decoration.set(ranges,true),lines:RangeSet.of([...positions].map(from=>gutterMark.range(from)),true),
  })});
}
