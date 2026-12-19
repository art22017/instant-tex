import test from 'node:test';
import assert from 'node:assert/strict';
import {EditorState,EditorSelection} from '@codemirror/state';
import {CompletionContext,insertCompletionText,nextSnippetField,prevSnippetField} from '@codemirror/autocomplete';
import {history,undo} from '@codemirror/commands';
import {CommandDictionary,completionSource,extractCommands,matrixColumnSpace,smartEnter,duplicatePreviousLine} from '../src/completion.js';
import {bibliographyKeys} from '../src/tex-completion-context.js';

const slash=String.raw;
function query(marked,config={}){
  const pos=marked.indexOf('¦');assert.ok(pos>=0);
  const doc=marked.replace('¦',''),dictionary=config.dictionary||new CommandDictionary();
  const state=EditorState.create({doc,selection:config.selection||{anchor:pos},extensions:[history(),...(config.extensions||[])]});
  const result=completionSource(dictionary,config.getAssets)(new CompletionContext(state,pos,!!config.explicit));
  const view={state,composing:false};
  view.dispatch=spec=>{ view.state=spec.state??view.state.update(spec).state; };
  return {doc,pos,result,view,labels:result?.options.map(o=>o.label)||[],
    pick(label){const option=result?.options.find(o=>o.label===label);assert.ok(option,'No option: '+label);
      if(typeof option.apply==='function')option.apply(view,option,result.from,result.to);
      else view.dispatch(insertCompletionText(view.state,option.apply||option.label,result.from,result.to));
      return view.state.doc.toString();
    }};
}

test('command prefixes beat fuzzy matches without unrelated two-letter categories',()=>{
  const q=query(slash`\fr¦`);
  assert.deepEqual(q.labels,['\\frac','\\dfrac','\\tfrac']);
  assert.deepEqual(q.result.options.map(item=>item.detail),['Fraction','Display fraction','Text fraction']);
  assert.ok(q.result.options.every(item=>!item.section));
  const stronger=query(slash`\Leftar¦`);
  assert.equal(stronger.labels[0],'\\Leftarrow');
  assert.equal(stronger.result.options[0].glyph,'⇐');
  assert.equal(stronger.result.options[0].detail,'Double left arrow');
  const lower=query(slash`\leftar¦`);
  assert.equal(lower.labels[0],'\\leftarrow');
  assert.equal(lower.result.options[0].glyph,'←');
  const extra=query(slash`\fr¦`,{explicit:true,dictionary:new CommandDictionary([
    {name:'\\futureReference',uses:200,template:'\\futureReference',detail:'From dictionary'},
  ])});
  assert.deepEqual(extra.labels.slice(0,3),['\\frac','\\dfrac','\\tfrac']);
  assert.ok(!extra.labels.includes('\\futureReference'));
});

test('references are definitions from this document, not command completions, uses, or duplicates',()=>{
  const q=query(slash`\section{Intro}\label{sec:intro}
\label{eq:energy}\label{eq:energy}\eqref{unresolved}
\eqref{¦}`);
  assert.deepEqual(q.labels,['eq:energy','sec:intro']);
  assert.equal(q.result.options[0].detail,'Label · line 2');
});
test('include forward definitions and Unicode keys; match substrings and subsequences',()=>{
  const q=query(slash`\ref{en¦}
\label{задача:два}\label{eq:energy}\label{appendix:overview}`);
  assert.deepEqual(q.labels,['eq:energy','appendix:overview']);
  assert.deepEqual(query(slash`\label{задача:два} \ref{дв¦}`).labels,['задача:два']);
});
test('complete the whole current key, not just its left prefix; retain suffix punctuation and undo',()=>{
  const q=query(slash`\label{eq:mass}
(\eqref{eq:m¦azs})!`);
  assert.equal(q.pick('eq:mass'),slash`\label{eq:mass}
(\eqref{eq:mass})!`);
  assert.ok(undo(q.view));assert.equal(q.view.state.doc.toString(),q.doc);
});
test('multi-key citation only changes the active segment and preserves whitespace and neighbours',()=>{
  const q=query(slash`\bibitem{A} \bibitem[Einstein]{Einstein05} \bibitem{Z}
\citep[see][p.~3]{A,   Ein¦stine, Z}`);
  assert.deepEqual(q.labels,['Einstein05']);
  assert.equal(q.pick('Einstein05'),slash`\bibitem{A} \bibitem[Einstein]{Einstein05} \bibitem{Z}
\citep[see][p.~3]{A,   Einstein05, Z}`);
});
test('already selected citation keys are excluded on both sides',()=>{
  const q=query(slash`\bibitem{a}\bibitem{b}\bibitem{c}
\cite{a, ¦, c}`);
  assert.deepEqual(q.labels,['b']);
});
test('references support an incomplete argument and multiline keys lists',()=>{
  assert.deepEqual(query(slash`\label{eq:mass}\ref{eq:¦`).labels,['eq:mass']);
  assert.deepEqual(query(slash`\label{AB}\label{AC}
\Cref{AB,
 AC¦}`).labels,['AC']);
});
test('escaped percent is not a comment; double backslash before percent starts a comment',()=>{
  const q=query(slash`\% price: \label{real}
\\% \label{hidden}
\ref{¦}`);
  assert.deepEqual(q.labels,['real']);
});
test('a pair of TeX backslashes is not a control-word introducer',()=>{
  assert.deepEqual(query(slash`\\la¦`).labels,[]);
  assert.deepEqual(query(slash`\\label{not-a-declaration}
\ref{¦}`).labels,[]);
  assert.ok(query(slash`\\\fra¦`).labels.includes('\\frac'));
});
test('manual and automatic suggestions stay silent in comments and code literals',()=>{
  for(const s of [slash`% \fr¦`,slash`\verb| \fr¦ |`,slash`\verb*+ \fr¦ +`,
    slash`\begin{verbatim}
\fr¦
\end{verbatim}`,slash`\begin{minted}{tex}
\fr¦`]){
    assert.equal(query(s).result,null);assert.equal(query(s,{explicit:true}).result,null);
  }
});
test('verbatim and commented definitions do not enter the local symbol table',()=>{
  const q=query(slash`\begin{lstlisting}
\label{inactive}\end{lstlisting} is a literal on this line
\label{still-inactive}
\end{lstlisting}
\verb|\bibitem{hidden}| \label{active}
\ref{¦}`);
  assert.deepEqual(q.labels,['active']);
});
test('Ctrl+Space explicitly offers a command palette in normal prose',()=>{
  assert.equal(query('обычный текст¦').result,null);
  const q=query('обычный текст¦',{explicit:true});assert.ok(q.labels.includes('\\frac'));assert.equal(q.result.from,q.pos);
});
test('unknown references do not fall back to unrelated commands',()=>{
  assert.deepEqual(query(slash`\eqref{unknown¦}`,{explicit:true}).labels,[]);
});
test('current open environment is first, and nesting is accounted for',()=>{
  const q=query(slash`\begin{document}
\begin{enumerate}
\begin{itemize}\end{itemize}
\end{¦}`);
  assert.equal(q.labels[0],'\\end{enumerate}');assert.match(q.result.options[0].detail,/Current environment · line 2/);
  assert.equal(q.labels[1],'\\end{document}');
  assert.equal(q.pick(q.labels[0]).split('\n').at(-1),'\\end{enumerate}');
});
test('partial end without brace also offers innermost custom environment',()=>{
  const q=query(slash`\begin{my-task}
\en¦`);
  assert.equal(q.labels[0],'\\end{my-task}');assert.equal(q.pick(q.labels[0]),slash`\begin{my-task}
\end{my-task}`);
});
test('fixing the name of an existing environment preserves its body and closing tag',()=>{
  const q=query(slash`\begin{al¦gin}
 x &= 2
\end{align}`);
  assert.equal(q.pick('\\begin{align}'),slash`\begin{align}
 x &= 2
\end{align}`);
});
test('a fresh matched brace pair expands one opening and one closing environment',()=>{
  const q=query(slash`\begin{ali¦}`);const next=q.pick('\\begin{align}');
  assert.match(next,/^\\begin\{align\}\n[ \t]*\n\\end\{align\}$/);
});
test('existing TeX arguments and selections are not clobbered',()=>{
  const q=query(slash`x=\fr¦ca{1}{2}.`);assert.equal(q.pick('\\frac'),slash`x=\frac{1}{2}.`);
  const present=query(slash`\sq¦rt[3]{n}`);assert.equal(present.pick('\\sqrt'),slash`\sqrt[3]{n}`);
  assert.equal(query(slash`\fra¦c`,{explicit:true,selection:{anchor:1,head:3}}).result,null);
});
test('declared macros win over guesses, including a default optional argument',()=>{
  const q=query(slash`\newcommand{\norm}[1]{\lVert #1\rVert}
\newcommand*{\pair}[3][x]{(#1,#2,#3)}
\pa¦`);
  assert.equal(q.pick('\\pair').split('\n').at(-1),'\\pair{}{}');
  assert.equal(q.result.options.find(o=>o.label==='\\pair').detail,'Document command');
});
test('tab stops in a two-argument fraction are distinct and navigable',()=>{
  const q=query(slash`\fr¦`);assert.equal(q.pick('\\frac'),'\\frac{}{}');
  const first=q.view.state.selection.main.head;
  assert.ok(nextSnippetField(q.view));assert.ok(q.view.state.selection.main.head>first);
});
test('partially typed non-command is not a new dictionary option',()=>{
  const q=query(slash`\zzFake¦`);
  assert.ok(!q.labels.includes('\\zzFake'));
});
test('saved vocabulary still works; labels and citation contents are never written to the dictionary',()=>{
  let now=5,last;
  const d=new CommandDictionary([],entries=>last=entries,()=>now);
  const s=slash`\label{private:secret}\bibitem{private-paper}\custom{}`;
  d.observe(s,true);now+=61000;d.observe(s,true);
  assert.ok(last.some(x=>x.name==='\\custom'));assert.doesNotMatch(JSON.stringify(last),/private|private-paper/);
  assert.ok(last.every(x=>Object.keys(x).every(k=>['name','template','detail','uses'].includes(k))));
});
test('a documented .bib attachment supplies keys; another attachment is never searched',()=>{
  const assets={'paper.bib':{mime:'application/x-bibtex',data:'@article{Einstein05, title={A}}'},
    'other.bib':{mime:'application/x-bibtex',data:'@book{other, title={B}}'}};
  const q=query(slash`\bibliography{paper}\cite{¦}`,{getAssets:()=>assets});
  assert.deepEqual(q.labels,['Einstein05']);assert.equal(q.result.options[0].detail,'paper.bib');
});
test('bibliography header scanner ignores metadata, comments, and header-looking text inside fields',()=>{
  const text=slash`% @book{comment,}
@PREAMBLE{"ignore @book{example,}"}
@article(First, title={Here ) is @article{decoy, x}}, year=2024)
@string{mon = "January"}
@comment{ @article{ignore, x} }
@BOOK{Second, title="other" }
@book{First, title={again}}`;
  assert.deepEqual(bibliographyKeys(text),['First','Second']);
});
test('file arguments show compatible filenames only and preserve case/space and extension convention',()=>{
  const getAssets=()=>({'Plot 1.png':{mime:'image/png'},'paper.bib':{mime:'application/x-bibtex',data:''},
                       'bad}.png':{mime:'image/png'},'clip.mp3':{mime:'audio/mpeg'}});
  const q=query(slash`\includegraphics[width=.8\linewidth]{plo¦t.png}`,{getAssets});
  assert.deepEqual(q.labels,['Plot 1.png']);assert.equal(q.pick('Plot 1.png'),slash`\includegraphics[width=.8\linewidth]{Plot 1.png}`);
  assert.deepEqual(query(slash`\bibliography{pa¦}`,{getAssets}).labels,['paper']);
  assert.deepEqual(query(slash`\addbibresource{pa¦}`,{getAssets}).labels,['paper.bib']);
});
test('switching tabs does not reuse document symbols or bibliography resources',()=>{
  const d=new CommandDictionary();let assets={'a.bib':{mime:'application/x-bibtex',data:'@book{one,}'}};
  const complete=completionSource(d,()=>assets);
  function ask(doc){const state=EditorState.create({doc,selection:{anchor:doc.length}});return complete(new CompletionContext(state,doc.length,true))?.options.map(o=>o.label)||[];}
  assert.deepEqual(ask(slash`\label{first}\ref{`),['first']);
  assert.deepEqual(ask(slash`\label{second}\ref{`),['second']);
  assert.deepEqual(ask(slash`\bibliography{a}\cite{`),['one']);assets={};
  assert.deepEqual(ask(slash`\bibliography{a}\cite{`),[]);
});
test('suppress suggestions for read-only and multiple carets',()=>{
  assert.equal(query(slash`\fr¦`,{explicit:true,extensions:[EditorState.readOnly.of(true)]}).result,null);
  const s=EditorSelection.create([EditorSelection.cursor(1),EditorSelection.cursor(3)]);
  assert.equal(query(slash`\fr¦`,{explicit:true,extensions:[EditorState.allowMultipleSelections.of(true)],selection:s}).result,null);
});
test('safe editor shortcuts do not modify comments, IME composition or read-only documents',()=>{
  const q=query(slash`\begin{pmatrix}
% cell 9¦
\end{pmatrix}`);
  assert.equal(matrixColumnSpace(q.view),false);assert.equal(smartEnter(q.view),false);
  q.view.composing=true;assert.equal(duplicatePreviousLine(q.view),false);
  const ro=query(slash`\begin{pmatrix}
2¦
\end{pmatrix}`,{extensions:[EditorState.readOnly.of(true)]});
  assert.equal(matrixColumnSpace(ro.view),false);assert.equal(smartEnter(ro.view),false);
});
test('ordinary matrix smart spacing still works outside comments',()=>{
  const q=query(slash`\begin{pmatrix}
2¦
\end{pmatrix}`);assert.ok(matrixColumnSpace(q.view));assert.match(q.view.state.doc.toString(),/\n2 & \n/);
});
test('source is indexed as data, not executable code; no access to any assets while completing labels',()=>{
  const q=query(slash`\label{x}\ref{¦}`,{getAssets(){throw new Error('unexpected read')}});
  assert.deepEqual(q.labels,['x']);assert.deepEqual(extractCommands(slash`% \fake
\alpha`).map(x=>x.name),['\\alpha']);
});
test('partial environment tags do not suggest themselves as new names',()=>{
  const q=query(slash`\begin{ali¦}`);assert.ok(!q.labels.includes('\\begin{ali}'));assert.ok(q.labels.includes('\\begin{align}'));
  const end=query(slash`\begin{proof}
\end{pr¦}`);assert.equal(end.labels[0],'\\end{proof}');assert.ok(!end.labels.includes('\\end{pr}'));
});
test('completion in padded empty arguments preserves all whitespace',()=>{
  const q=query(slash`\label{eq:x}\ref{  ¦   }`);
  assert.equal(q.pick('eq:x'),slash`\label{eq:x}\ref{  eq:x   }`);
});
test('the final tab stop leaves the cursor beyond closing braces',()=>{
  const q=query(slash`\fra¦`);q.pick('\\frac');
  const q0=q.view.state.selection.main.head;assert.ok(nextSnippetField(q.view));
  assert.ok(prevSnippetField(q.view));assert.equal(q.view.state.selection.main.head,q0);
  assert.ok(nextSnippetField(q.view));assert.ok(nextSnippetField(q.view));assert.equal(q.view.state.selection.main.head,q.view.state.doc.length);
});
test('the literal block closes at a real line-start delimiter even when indented',()=>{
  const s=slash`\begin{verbatim*}
x is \end{verbatim*} here
\label{hidden}
   \end{verbatim*}
\label{visible}\ref{¦}`;
  assert.deepEqual(query(s).labels,['visible']);
});
test('a literal matrix/display example cannot turn the following prose into a matrix or equation',()=>{
  const source=slash`\begin{verbatim}
\begin{pmatrix} \[ $$
\end{verbatim}
Шаг 2¦`;
  const q=query(source);
  assert.equal(matrixColumnSpace(q.view),false);
  assert.equal(smartEnter(q.view),false);
  assert.equal(q.view.state.doc.toString(),q.doc);
});
test('a TeX comment after escaped line break cannot start smart display Enter in later prose',()=>{
  const q=query(slash`строка \\% $$ \begin{align}
Обычный текст¦`);assert.equal(smartEnter(q.view),false);
  assert.equal(q.view.state.doc.toString(),q.doc);
});
test('literal delimiters do not prematurely close a genuine display or pollute its nested matrix',()=>{
  const q=query(slash`\begin{align}
\text{формула} \verb|\end{align}|
2¦
\end{align}`);assert.ok(smartEnter(q.view));assert.match(q.view.state.doc.toString(),/2 \\\\\n/);
});
test('the first IME frame (composition started, no preedit characters yet) does not run editor assists',()=>{
  const q=query(slash`\begin{pmatrix}
2¦
\end{pmatrix}`);
  q.view.composing=false;q.view.compositionStarted=true;
  assert.equal(matrixColumnSpace(q.view),false);assert.equal(smartEnter(q.view),false);
  const c=completionSource(new CommandDictionary())(new CompletionContext(q.view.state,q.pos,true,q.view));
  assert.equal(c,null);assert.equal(q.view.state.doc.toString(),q.doc);
});
