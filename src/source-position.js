import {RangeSet} from '@codemirror/state';
import {GutterMarker,lineNumberMarkers} from '@codemirror/view';

function position(state){
  const head=state.selection.main.head,line=state.doc.lineAt(head);
  return {from:line.from,line:line.number,column:head-line.from+1};
}
const describe=({line,column})=>`Line ${line}, column ${column}`;
export const sourcePositionLabel=state=>describe(position(state));

class PositionMarker extends GutterMarker {
  constructor(value){super();this.value=value;}
  eq(other){return this.value.line===other.value.line&&this.value.column===other.value.column;}
  toDOM(view){
    const number=view.dom.ownerDocument.createElement('span');
    number.textContent=String(this.value.line);number.title=describe(this.value);
    return number;
  }
}
// Replace only the visual number on the primary caret's line. The line
// number gutter, its diagnostic classes and its aria-hidden state stay intact.
export const sourcePositionMarker=lineNumberMarkers.compute(['doc','selection'],state=>{
  const loc=position(state);return RangeSet.of([new PositionMarker(loc).range(loc.from)]);
});
