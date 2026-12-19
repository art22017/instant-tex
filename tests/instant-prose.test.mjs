import test from 'node:test';
import assert from 'node:assert/strict';
import {DraftRenderer} from '../src/render.js';
import {texProseDashes} from '../src/instant-prose.js';

test('ordinary TeX text uses text dashes, including ranges and punctuation in words',()=>{
  assert.equal(texProseDashes('11--13 mm; it fits---with care; ring-down; ----'),'11–13 mm; it fits—with care; ring-down; ----');
  assert.equal(texProseDashes('https://a.example/r--v www.a.example/a---b 10.1234/doi--before r---@a--b.com'),
    'https://a.example/r--v www.a.example/a---b 10.1234/doi--before r---@a--b.com');
});

test('Instant typography never rewrites maths, inline literals, URLs, source coordinates or escaping',()=>{
  const source=String.raw`Before \textbf{12--13} and \emph{after---yes}. \texttt{use \textbf{--flag} ---x}; \verb|--r---s|; \url{https://a.example/r--s}; $x--y$ and \(a---b\). Break <here>.

\begin{verbatim}
--flag ---
\end{verbatim}`;
  const renderer=new DraftRenderer(),{blocks,issues}=renderer.render(source);
  assert.deepEqual(issues,[]);
  assert.match(blocks[0].html,/<strong>12–13<\/strong> and <em>after—yes<\/em>/);
  assert.match(blocks[0].html,/<code>use <strong>--flag<\/strong> ---x<\/code>/);
  assert.match(blocks[0].html,/class="tex-verbatim-inline">--r---s<\/code>/);
  assert.match(blocks[0].html,/class="tex-url">https:\/\/a\.example\/r--s<\/span>/);
  assert.match(blocks[0].html,/<annotation encoding="application\/x-tex">x--y<\/annotation>/);
  assert.match(blocks[0].html,/<annotation encoding="application\/x-tex">a---b<\/annotation>/);
  assert.match(blocks[0].html,/Break &lt;here&gt;/);
  assert.match(blocks[1].html,/--flag ---/);
  assert.equal(blocks[1].from,source.indexOf('\\begin{verbatim}'));
  assert.deepEqual(renderer.renderForPrint(source).blocks.map(b=>b.html),blocks.map(b=>b.html));
});
