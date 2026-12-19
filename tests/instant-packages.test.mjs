import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DraftRenderer} from '../src/render.js';

const markup=r=>r.blocks.map(b=>b.html).join('\n');
test('real homework draft covers common amsmath, amssymb, mathtools, booktabs and enumitem patterns',()=>{
 const source=readFileSync(new URL('./fixtures/instant-compat.tex',import.meta.url),'utf8');
 const r=new DraftRenderer().render(source),s=markup(r);
 assert.deepEqual(r.issues,[]);
 assert.match(s,/response is fitted independently/);
 assert.match(s,/\\begin\{alignedat\}\{2\}/);
 assert.match(s,/\\coloneqq/);
 assert.match(s,/\\mathbb\{R\}/);
 assert.match(s,/\\operatorname\*\{arg\\,min\}/);
 assert.equal((s.match(/<tr(?: class="[^"]+")?>/g)||[]).length,4);
 assert.match(s,/<tr class="tex-table-space">/);
 const sensorRow=[...s.matchAll(/<tr>(.*?)<\/tr>/g)].find(m=>m[1].includes('Sensor A'));
 const cellStyles=[...sensorRow[1].matchAll(/<td colspan="1" style="([^"]*)">/g)].map(m=>m[1]);
 assert.equal(cellStyles.length,3);
 assert.deepEqual(cellStyles.map(css=>css.includes('border-top:1px solid currentColor')),[false,true,true]);
 assert.match(s,/<ol class="tex-list tex-list-compact" start="3">/);
 assert.deepEqual([...s.matchAll(/class="tex-item-label">([^<]+)</g)].map(m=>m[1]),['(c)','Note.','(d)']);
 assert.doesNotMatch(s,/tex-page-break|page-size|class="unfinished"/);
});
test('physics simple forms require a literal unconditional package declaration, with limited syntax',()=>{
 const source=(packageLine,math)=>String.raw`\documentclass{article}
${packageLine}
\begin{document}
\[${math}\]
\end{document}`;
 const formula=String.raw`\abs{x}+\norm{\vec v}+\dv{f}{x}+\pdv{g}{y}`;
 const withPackage=new DraftRenderer().render(source(String.raw`\usepackage{amsmath,physics}`,formula));
 assert.deepEqual(withPackage.issues,[]);
 assert.match(markup(withPackage),/\\lvert x\\right\\rvert/);
 assert.match(markup(withPackage),/\\lVert \\vec v\\right\\rVert/);
 assert.match(markup(withPackage),/\\frac\{\\mathrm\{d\}f\}\{\\mathrm\{d\}x\}/);
 assert.match(markup(withPackage),/\\frac\{\\partial g\}\{\\partial y\}/);
 for(const prefix of ['',String.raw`% \usepackage{physics}`,String.raw`\iffalse\usepackage{physics}\fi`]){
   const r=new DraftRenderer().render(source(prefix,formula));
   assert.ok(r.issues.length);
 }
 for(const math of [String.raw`\dv[2]{f}{x}`,String.raw`\pdv{f}{x}{y}`,
   String.raw`\abs*{f}`,String.raw`\qty(abc)`]){
   const r=new DraftRenderer().render(source(String.raw`\usepackage{physics}`,math));
   assert.ok(r.issues.length,math);
   assert.match(markup(r),/unfinished/);
 }
});
test('supports explicit empty/manual items without double markers and warns for unhandled options',()=>{
 const r=new DraftRenderer().render(String.raw`\begin{enumerate}[start=3,label={\Roman*.},leftmargin=*,resume]
\item Begin.
\item[] Aside.
\item[Break.] Continue.
\item End.
\end{enumerate}`),s=markup(r);
 assert.match(s,/start="3"/);
 assert.deepEqual([...s.matchAll(/class="tex-item-label">([^<]*)</g)].map(m=>m[1]),['III.','','Break.','IV.']);
 assert.ok(r.issues.some(i=>i.message.includes('unsupported list options')));
});
