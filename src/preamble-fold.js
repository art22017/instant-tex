import {Transaction} from '@codemirror/state';
import {codeFolding,foldEffect,unfoldAll} from '@codemirror/language';
import {EditorView,keymap} from '@codemirror/view';

// The caller passes an ID only for an explicit template selection.
const compileReadyTemplates=new Set(['empty','basic','analysis','geometry','lab','discrete']);

export const preambleFolding=[
  codeFolding({preparePlaceholder(state,{from}){
    if(from===0)return 'preamble';
    return /^[ \t]*\\begin\b/.test(state.doc.lineAt(from).text)?'environment':'section';
  },placeholderDOM(view,unfold,kind){
    const button=view.dom.ownerDocument.createElement('button');
    button.type='button';button.className='it-preamble-fold';
    button.contentEditable='false';
    button.textContent=kind==='preamble'||!kind?'Show preamble':'…';
    button.title=kind==='preamble'||!kind?'Preamble folded; all source text is preserved':`Show folded ${kind}`;
    if(kind&&kind!=='preamble')button.setAttribute('aria-label',`Show folded ${kind}`);
    button.setAttribute('aria-expanded','false');
    button.addEventListener('pointerdown',e=>e.preventDefault());
    button.onclick=e=>{unfold(e);view.focus();};
    return button;
  }}),
  keymap.of([{key:'Ctrl-Shift-]',mac:'Cmd-Alt-]',run:view=>
    !view.compositionStarted&&!view.composing&&unfoldAll(view)}]),
  EditorView.baseTheme({
    '.it-preamble-fold':{
      width:'auto',height:'21px',padding:'0 6px',border:'1px solid var(--border)',borderRadius:'5px',
      color:'var(--muted)',background:'var(--surface)',font:'550 11px/1.2 var(--ui-font, system-ui)',whiteSpace:'nowrap',
    },
    '.it-preamble-fold:hover':{color:'var(--ink)',background:'var(--hover)'},
    '.it-preamble-fold:focus-visible':{outline:'2px solid var(--accent)',outlineOffset:'-2px'},
  }),
];

export function foldFreshTeachingPreamble(state,templateId) {
  return compileReadyTemplates.has(templateId)?foldDocumentPreamble(state):state;
}
// A fold lives in memory, not in workspace data, the source file, or the PDF.
export function foldDocumentPreamble(state) {
  if(!/^\\documentclass(?:[ \t]*[[{])/.test(state.doc.line(1).text))return state;
  const begin=/^[ \t]*\\begin[ \t]*\{document\}[ \t]*(?:%[^\r\n]*)?$/m.exec(state.doc.toString());
  if(!begin)return state;
  const to=begin.index-1; // preserve the newline before \begin{document}
  if(to<=0||state.selection.main.from<=to)return state;
  return state.update({effects:foldEffect.of({from:0,to}),annotations:Transaction.addToHistory.of(false)}).state;
}
