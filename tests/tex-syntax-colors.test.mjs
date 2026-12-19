import test from 'node:test';
import assert from 'node:assert/strict';
import {EditorState} from '@codemirror/state';
import {syntaxTree} from '@codemirror/language';
import {getStyleTags,tags} from '@lezer/highlight';
import {tex,headingCommandTag,mathFenceTag,mathOperationTag,mathStyleTag,mathSymbolTag,mathWordTag,macroDeclarationTag} from '../src/tex-syntax.js';
const raw=String.raw;

function marked(source){
  const tree=syntaxTree(EditorState.create({doc:source,extensions:[tex]}));
  const found=[];tree.iterate({enter(ref){
    const token=getStyleTags(ref.node);
    if(token?.tags?.length)found.push({text:source.slice(ref.from,ref.to),tags:token.tags,from:ref.from});
  }});
  return (tag,text)=>found.filter(x=>x.text===text&&x.tags.includes(tag));
}
test('math fences, commands, upright style, numbers and operators get different lexical roles',()=>{
  const m=marked(raw`\newcommand{\ringdownfit}{fitted}
\section{Physics}
Observation 12 was normal.
An amplitude $A_0=6.40\,\mathrm{mm}$.
\[
  \delta=\frac{1}{N}
\]
\begin{align}
  \Delta &= \Gamma
\end{align}
Plain \delta is a command, not an inline formula.`);
  assert.equal(m(headingCommandTag,raw`\section`).length,1);
  assert.equal(m(macroDeclarationTag,raw`\ringdownfit`).length,1);
  assert.equal(m(mathFenceTag,'$').length,2);
  assert.equal(m(mathFenceTag,raw`\[`).length,1);
  assert.equal(m(mathStyleTag,raw`\mathrm`).length,1);
  assert.equal(m(mathSymbolTag,raw`\delta`).length,1);
  assert.equal(m(tags.keyword,raw`\delta`).length,1);
  assert.equal(m(mathSymbolTag,raw`\Delta`).length,1);
  assert.equal(m(mathSymbolTag,raw`\Gamma`).length,1);
  assert.equal(m(mathOperationTag,'=').length+m(mathOperationTag,'&=').length,3);
  assert.equal(m(tags.number,'6.40').length,1);
  assert.equal(m(tags.number,'12').length,0);
  assert.equal(m(tags.bracket,'{').length>0,true);
});
test('literal content, comments and incomplete inline math do not miscolor later prose',()=>{
  const m=marked(raw`% \delta $$ and a comment
\verb|$\Gamma|
\begin{verbatim}
$ \Gamma = 3
  \end{verbatim}
An incomplete $\Delta

Back in prose: \Gamma Word.
\[
  \delta=1
\]
After the display \delta is an ordinary command again.`);
  assert.equal(m(mathSymbolTag,raw`\Gamma`).length,0);
  assert.equal(m(tags.keyword,raw`\Gamma`).length,1);
  assert.equal(m(mathSymbolTag,raw`\Delta`).length,1);
  assert.equal(m(mathSymbolTag,raw`\delta`).length,1);
  assert.equal(m(tags.keyword,raw`\delta`).length,1);
  assert.equal(m(mathOperationTag,'=').length,1);
});

test('math identifiers are distinct from source prose and ordinary text or tag arguments',()=>{
  const text=[
    String.raw`Amplitude $A_0=6.40\,\mathrm{mm}$; a literal A0 outside math.`,
    String.raw`\[`,
    String.raw`\omega=\text{starting \{value\} and {nested} текст}`,
    String.raw`\quad y=\operatorname{median}(α)+\unknown{Z}\tag{baseline}`,
    String.raw`\]`,
    String.raw`Prose mm Z та α; a literal \verb|$A_2=3$|.`,
  ].join('\n');
  const m=marked(text);
  for(const key of ['A','mm','y','α','Z'])assert.equal(m(mathWordTag,key).length,1,key);
  for(const key of ['starting','value','nested','текст','median','baseline','A0'])assert.equal(m(mathWordTag,key).length,0,key);
  assert.equal(m(mathStyleTag,raw`\text`).length,1);
  assert.equal(m(mathStyleTag,raw`\operatorname`).length,1);
  assert.equal(m(tags.keyword,raw`\unknown`).length,1);
  assert.equal(m(mathSymbolTag,raw`\omega`).length,1);
});
test('unfinished mathematical text groups recover at a structural closer',()=>{
  const m=marked(raw`\[
Q=\text{unclosed
\]
Later text: residual.
\begin{align}
  r &= \text{another unclosed
\end{align}
Later prose, not a math identifier.
A trailing $\text{unfinished
\section{Fresh passage}
New ordinary words.
`);
  assert.equal(m(mathWordTag,'Q').length,1);
  assert.equal(m(mathWordTag,'r').length,1);
  assert.equal(m(mathWordTag,'Later').length,0);
  assert.equal(m(mathFenceTag,raw`\]`).length,1);
  assert.equal(m(tags.typeName,'align').length,2);
  assert.equal(m(headingCommandTag,raw`\section`).length,1);
  assert.equal(m(mathWordTag,'Fresh').length,0);
  assert.equal(m(mathWordTag,'New').length,0);
});
