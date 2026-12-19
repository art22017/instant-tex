import {foldCode,foldEffect,foldService,foldedRanges,unfoldEffect} from '@codemirror/language';
import {EditorView,GutterMarker,gutter,keymap} from '@codemirror/view';
import {indexDocument} from './tex-completion-context.js';
import {outlineFromIndex} from './document-outline.js';

const ranks=new Map(['part','chapter','section','subsection','subsubsection','paragraph','subparagraph'].map((name,i)=>[name,i]));
const maxSource=256*1024;
function intervals(pairs) {
  const merged=[];
  for(const [from,to] of pairs.sort((a,b)=>a[0]-b[0])){
    const last=merged.at(-1);
    if(last&&from<last[1])last[1]=Math.max(last[1],to);
    else merged.push([from,to]);
  }
  return merged;
}
function within(pairs,at){
  let lo=0,hi=pairs.length;
  while(lo<hi){const mid=(lo+hi)>>1;if(pairs[mid][0]<at)lo=mid+1;else hi=mid;}
  return lo>0&&at<pairs[lo-1][1];
}

// Fold only verified, line-led source constructs. Lexical offsets ignore
// commented/literal examples; matched brace spans exclude macro arguments.
export function latexFoldRanges(doc,readIndex=indexDocument) {
  const result=new Map();
  if(doc.length>maxSource)return result;
  const index=readIndex(doc.toString()),braced=intervals([...index.groups]);
  const events=index.environments.filter(e=>!within(braced,e.from));
  const open=events.find(e=>e.name==='document'&&e.open);
  const start=open?.to??0;
  const end=events.find(e=>e.name==='document'&&!e.open&&e.from>=start)?.from??doc.length;
  const leading=offset=>!doc.sliceString(doc.lineAt(offset).from,offset).trim();
  function add(line,limit,kind) {
    let n=limit===doc.length?doc.lines:doc.lineAt(limit).number-1;
    while(n>line.number&&!doc.line(n).text.trim())n--;
    if(n>line.number)result.set(line.from,{from:line.to,to:doc.line(n).to,kind});
  }

  const environmentStack=[],inEnvironment=[];
  for(const event of events){
    if(event.from<start||event.from>=end||event.name==='document')continue;
    if(event.open){environmentStack.push(event);continue;}
    const begin=environmentStack.pop();
    if(begin?.name!==event.name){environmentStack.length=0;continue;}
    inEnvironment.push([begin.from,event.from]);
    if(leading(begin.from)&&leading(event.from))add(doc.lineAt(begin.from),event.from,'environment');
  }
  const surrounded=intervals(inEnvironment);
  const headings=new Map(outlineFromIndex(index).rows.map(row=>[row.from,row]));
  const stack=[];
  const close=(rank,limit)=>{
    while(stack.length&&stack.at(-1).rank>=rank)add(stack.pop().line,limit,'section');
  };
  for(const word of index.words){
    if(word.from<start||word.from>=end||within(braced,word.from)||within(surrounded,word.from))continue;
    const rank=ranks.get(word.name.replace(/\*$/,''));if(rank===undefined||!leading(word.from))continue;
    close(rank,word.from); // even an incomplete peer ends the previous scope
    const row=headings.get(word.from),line=doc.lineAt(word.from);
    if(row&&row.titleTo<=line.to)stack.push({line,rank});
  }
  close(-1,end);
  return result;
}

class ScopeMarker extends GutterMarker {
  constructor(kind,folded){super();this.kind=kind;this.folded=folded;}
  eq(other){return this.kind===other.kind&&this.folded===other.folded;}
  toDOM(view){
    const mark=view.dom.ownerDocument.createElement('span');
    mark.className='it-scope-fold-marker';
    mark.toggleAttribute('data-folded',this.folded);
    mark.title=(this.folded?'Unfold ':'Fold ')+this.kind;
    return mark;
  }
}
function existing(state,line) {
  let hit=null;
  foldedRanges(state).between(line.from,line.to,(from,to)=>{
    // The existing first-run preamble already has its own Show preamble
    // action, and must not acquire a second scope-fold control.
    if(!hit&&from>0&&from>=line.from&&from<=line.to)hit={from,to};
  });
  return hit;
}
const canUse=view=>!view.compositionStarted&&!view.composing;

export function latexScopeFolding(readIndex) {
  const cache=new WeakMap();
  function candidate(doc,from){
    let ranges=cache.get(doc);
    if(!ranges){ranges=latexFoldRanges(doc,readIndex);cache.set(doc,ranges);}
    return ranges.get(from);
  }
  const markerTarget=e=>e.target.closest?.('.it-scope-fold-marker');
  return [
    foldService.of((state,from)=>candidate(state.doc,from)||null),
    keymap.of([{key:'Ctrl-Shift-[',mac:'Cmd-Alt-[',run:view=>canUse(view)&&foldCode(view)}]),
    gutter({
      class:'cm-tex-scope-fold',
      lineMarker(view,line){
        const range=candidate(view.state.doc,line.from),folded=existing(view.state,line);
        return (range||folded)?new ScopeMarker(range?.kind||'source block',Boolean(folded)):null;
      },
      lineMarkerChange:update=>update.docChanged||foldedRanges(update.startState)!==foldedRanges(update.state),
      domEventHandlers:{
        mousedown:(_view,_line,e)=>Boolean(markerTarget(e)),
        click(view,line,e){
          if(!markerTarget(e))return false;
          if(!canUse(view))return true;
          const prior=existing(view.state,line),range=candidate(view.state.doc,line.from);
          if(!prior&&!range)return false;
          const effects=[prior?unfoldEffect.of(prior):foldEffect.of(range),EditorView.announce.of((prior?'Unfolded ':'Folded ')+(range?.kind||'source block'))];
          const head=view.state.selection.main.head;
          // Do not leave a caret inside newly concealed lines.
          const selection=!prior&&head>range.from&&head<range.to?{anchor:range.from}:undefined;
          view.dispatch({effects,selection});view.focus();
          return true;
        }
      }
    }),
    EditorView.baseTheme({
      '.cm-tex-scope-fold':{inlineSize:'0',minInlineSize:'0',overflow:'visible'},
      '.cm-tex-scope-fold .cm-gutterElement':{inlineSize:'0',position:'relative'},
      '.it-scope-fold-marker':{
        position:'absolute',insetInlineStart:'-17px',insetBlockStart:'0',inlineSize:'14px',
        blockSize:'calc(var(--editor-size,14px) * 1.4)',display:'grid',placeItems:'center',
        color:'var(--muted)',cursor:'pointer',
      },
      '.it-scope-fold-marker::after':{
        content:'""',inlineSize:'5px',blockSize:'5px',borderInlineEnd:'1.5px solid currentColor',
        borderBlockEnd:'1.5px solid currentColor',transform:'translateY(-1px) rotate(45deg)',pointerEvents:'none',
      },
      '.it-scope-fold-marker[data-folded]::after':{transform:'translateX(-1px) rotate(-45deg)'},
      '.it-scope-fold-marker:hover':{color:'var(--accent)'},
    }),
  ];
}
