import test from 'node:test';
import assert from 'node:assert/strict';
import {DraftRenderer} from '../src/render.js';
import {authoredPageBreakGuides} from '../src/instant-print-measure.js';

const cases=String.raw`\newcommand{\hiddencommand}{\newpage}
\begin{document}
First readable block.

\newpage % the intended guide

Second readable block.

% \newpage

See \verb|\newpage|. Inline \newpage is not a standalone guide.

\begin{verbatim}
\newpage
\end{verbatim}

{

Grouped prose.

\newpage

More grouped prose.

}

\begin{itemize}
\item Unrelated item.
\newpage
\item Continued item.
\end{itemize}

One paragraph starts
\newpage
and ends without a known top-level boundary.
\end{document}`;

test('only an authored standalone newpage between known top-level blocks marks a guide',()=>{
  const live=new DraftRenderer(),{blocks}=live.render(cases);
  const guides=authoredPageBreakGuides(cases,blocks,cases.indexOf('First readable'),cases.indexOf('\\end{document}'));
  assert.deepEqual([...guides],[cases.indexOf('First readable')]);
  assert.ok(blocks.every(b=>!b.html.includes('data-instant-break-after')));
  assert.ok(live.renderForPrint(cases).blocks.some(b=>b.html.includes('tex-page-break')));
});
