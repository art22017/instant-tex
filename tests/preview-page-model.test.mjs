import test from 'node:test';
import assert from 'node:assert/strict';
import { DraftRenderer } from '../src/render.js';

const text=String.raw`\documentclass{article}
\begin{document}
\section{Первый раздел}

\newpage

\section{Второй раздел}

\clearpage
\cleardoublepage

Один абзац с \pagebreak[2] мягкой подсказкой, \pagebreak[4] явной командой и \nopagebreak[4] запретом разрыва.
\end{document}`;

test('Instant has no page roles or empty layout blocks and preserves source offsets',()=>{
  const renderer=new DraftRenderer(),live=renderer.render(text);
  assert.equal(live.issues.length,0);
  assert.equal(live.blocks.length,3);
  assert.equal(live.blocks[1].from,text.indexOf('\\section{Второй'));
  assert.match(live.blocks[2].html,/мягкой подсказкой.*явной командой.*запретом разрыва/);
  assert.ok(live.blocks.every(b=>!b.html.includes('tex-page-break')));
});

test('a separate print snapshot preserves the forced markers without changing the live state',()=>{
  const renderer=new DraftRenderer(),live=renderer.render(text),before=renderer.previous;
  const print=renderer.renderForPrint(text);
  assert.equal(print.issues.length,0);
  assert.equal(print.blocks.map(b=>b.html).join('').match(/class="tex-page-break"/g)?.length,4);
  assert.equal(renderer.previous,before);
  assert.deepEqual(renderer.render(text).blocks,live.blocks);
});
