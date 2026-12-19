import test from 'node:test';
import assert from 'node:assert/strict';
import {DraftRenderer} from '../src/render.js';

const wrap=(body)=>'\\documentclass{article}\n\\begin{document}\n'+body+'\n\\end{document}';
const render=(text)=>{ const r=new DraftRenderer().render(text); assert.deepEqual(r.issues,[]); return r.blocks; };
test('arbitrary wraps of the same prose produce the same preview markup',()=>{
  const text='First sentence. Twelve cycles later the logarithmic decrement is positive.';
  const wrapped='First sentence.\nTwelve cycles later\r\n the logarithmic\n decrement is positive.';
  assert.equal(render(wrap(wrapped))[0].html,render(wrap(text))[0].html);
  assert.equal(render(wrap(wrapped))[0].html,'<p>'+text+'</p>');
});
test('new paragraphs, explicit line breaks, hard spaces, inline markup and display math stay distinct',()=>{
  const s=wrap(String.raw`First \\ 
second\newline 
third \textbf{résumé
wrap}~term.

Paragraph two with $x^2$.

\[
x=4
\]`);
  const b=render(s);
  assert.deepEqual(b.map(x=>x.kind),['text','text','math']);
  assert.match(b[0].html,/<br> second<br> third <strong>résumé wrap<\/strong>&nbsp;term/);
  assert.match(b[1].html,/katex/);
});
test('preview blocks retain original UTF-16 offsets after wrapped text',()=>{
  const s=wrap(String.raw`🧪 first
line in source.

\section{Result}
Body wraps
again.`);
  const b=render(s);
  assert.equal(b[0].from,s.indexOf('🧪 first'));
  assert.equal(b[1].from,s.indexOf('\\section{Result}'));
  assert.equal(b[2].from,s.indexOf('Body wraps'));
});
test('punctuation stays directly attached to the preceding inline formula',()=>{
  const text=wrap(String.raw`Measured $x=1$.
Then \(y=2\), but not $z=3$ : a deliberate space.`);
  const [p]=render(text);
  assert.equal((p.html.match(/class="tex-math-punct"/g)||[]).length,2);
  assert.match(p.html,/<\/span>\.<\/span> Then/);
  assert.match(p.html,/<\/span>,<\/span> but/);
  assert.match(p.html,/<\/span> : a deliberate space/);
});
test('a same-line section body stays prose, keeps the label on the heading and starts at its exact source offset',()=>{
  const text=wrap(String.raw`\section{Ring-down}\label{sec:axis} The \(\omega=2\) term
continues on the next source line.

See section \ref{sec:axis}.
\subsection{Trial 1} Record a reading here.
\subsection*{Check} Keep this on the reading surface.`);
  const blocks=render(text);
  assert.deepEqual(blocks.map(x=>x.kind),['heading','text','text','heading','text','heading','text']);
  assert.match(blocks[0].html,/<h1>1 Ring-down<\/h1>$/);
  assert.doesNotMatch(blocks[0].html,/The/);
  assert.deepEqual(blocks[0].ids,['sec:axis']);
  assert.match(blocks[1].html,/^<p>The .*continues on the next source line\.<\/p>$/);
  assert.equal(blocks[1].from,text.indexOf('The '));
  assert.equal(blocks[0].to,blocks[1].from);
  assert.match(blocks[2].html,/<a [^>]+>1<\/a>/);
  assert.equal(blocks[3].html,'<h2>1.1 Trial 1</h2>');
  assert.equal(blocks[4].html,'<p>Record a reading here.</p>');
  assert.equal(blocks[5].html,'<h2>Check</h2>');
  assert.equal(blocks[6].html,'<p>Keep this on the reading surface.</p>');
  const renderer=new DraftRenderer({inlineIssueTargets:true});
  assert.deepEqual(renderer.renderForPrint(text).blocks.map(b=>b.html),blocks.map(b=>b.html));
});
test('a diagnostic in the prose after a heading maps to the literal control instead of the title',()=>{
  const text=wrap(String.raw`\section{Result} Reading \unknownReading{value}.`);
  const result=new DraftRenderer({inlineIssueTargets:true}).render(text);
  assert.equal(result.blocks[0].html,'<h1>1 Result</h1>');
  assert.equal(result.issues.length,1);
  assert.equal(result.issues[0].from,text.indexOf('Reading'));
  assert.equal(result.issues[0].site.from,text.indexOf(String.raw`\unknownReading`));
});
