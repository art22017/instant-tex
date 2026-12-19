// Optional synthetic comparison (not a CI wall-clock assertion). Point at
// another checkout's src/render.js to run exactly the same samples there.
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const {DraftRenderer}=await import(process.argv[2]?pathToFileURL(resolve(process.argv[2])):'../src/render.js');
const doc=body=>String.raw`\documentclass{article}
\begin{document}
${body}
\end{document}`;
const typical=doc(String.raw`\section{Residual check}
Check the \makebox[3em][l]{quiet} term for \(x^2+1\).

Use the \framebox{recent fit} without changing the model.

The other \framebox{measurement} uses the repeated experiment.`);
const dense=n=>doc(Array.from({length:n},()=>String.raw`one \framebox{current} phrase.`).join(' '));
const samples=[
  {label:'three short, example paragraphs',source:typical,findings:2,runs:15},
  ...[500,1000,2000].map(n=>({label:'stress: repeated controls in one paragraph',source:dense(n),findings:n,runs:5})),
];
for(const sample of samples){
  const {label,source,findings,runs}=sample,t=[];
  new DraftRenderer().render(source);
  for(let n=0;n<runs;n++){
    const result=new DraftRenderer().render(source);
    assert.equal(result.issues.length,findings);
    for(const issue of result.issues)assert.equal(source.slice(issue.site.from,issue.site.to),issue.command);
    t.push(result.ms);
  }
  t.sort((a,b)=>a-b);
  console.log(JSON.stringify({label,bytes:Buffer.byteLength(source),findings,runs,medianMs:Number(t[runs>>1].toFixed(2))}));
}
