import test from 'node:test';
import assert from 'node:assert/strict';
import {DraftRenderer} from '../src/render.js';
import {discoverInstantMacros,expandInstantMath} from '../src/instant-macros.js';

const doc=(defs,body)=>String.raw`\documentclass{article}
\usepackage{amsmath,amssymb}
${defs}
\begin{document}
${body}
\end{document}`;
const html=r=>r.blocks.map(b=>b.html).join('\n');
test('renders literal words, nested required-argument macros and starred operators in a real draft',()=>{
 const source=doc(String.raw`\newcommand{\ringdownfit}{fitted}
\newcommand{\boldnote}[1]{\textbf{#1}}
\newcommand{\RR}{\mathbb{R}}
\newcommand{\norm}[1]{\left\lVert #1\right\rVert}
\newcommand{\costof}[2]{\norm{#1-#2}}
\DeclareMathOperator*{\argmin}{arg\,min}
\DeclareMathOperator{\traceof}{tr}`,String.raw`
The curve is \ringdownfit. \boldnote{A guarded statement.}
For \(x\in\RR\), choose
\[
\argmin_{y\in\RR}\costof{x}{y}+\traceof(A).
\]`);
 const res=new DraftRenderer().render(source);
 assert.deepEqual(res.issues,[]);
 assert.match(html(res),/curve is fitted\. <strong>A guarded statement\.<\/strong>/);
 assert.match(html(res),/<math/);
 assert.match(html(res),/\\operatorname\*\{arg\\,min\}/);
 assert.match(html(res),/\\mathbb\{R\}/);
 assert.match(html(res),/\\lVert x-y\\right\\rVert/);
 assert.doesNotMatch(html(res),/class="unfinished"/);
});
test('macro changes invalidate block and formula caches; different documents never share definitions',()=>{
 const renderer=new DraftRenderer();
 const source=value=>doc('\\newcommand{\\opword}{'+value+'}',String.raw`Prefix \opword.
\[\opword\]`);
 assert.match(html(renderer.render(source('old'))),/Prefix old/);
 assert.match(html(renderer.render(source('new'))),/Prefix new/);
 assert.doesNotMatch(html(renderer.render(source('new'))),/Prefix old/);
 const plain=renderer.render(doc('',String.raw`\[\opword\]`),{scope:'another doc'});
 assert.ok(plain.issues.some(i=>i.command==='\\opword'));
 assert.doesNotMatch(html(plain),/Prefix new/);
});
test('unbalanced, optional, nested, duplicate, dynamic and cyclic declarations are not evaluated',()=>{
 const cases=[
   [String.raw`\newcommand{\vname}[1][default]{#1}`,'optional'],
   [String.raw`\newcommand{\vname}{open`,'balanced'],
   [String.raw`{\newcommand{\vname}{nested}}`,'nested or conditional'],
   [String.raw`\iffalse\newcommand{\vname}{secret}\fi`,'nested or conditional'],
   [String.raw`\newcommand{\vname}{first}\newcommand{\vname}{second}`,'redefining'],
   [String.raw`\newcommand{\vname}{first}\def\vname{second}`,'redefined dynamically'],
   [String.raw`\newcommand{\vname}{\othername}\newcommand{\othername}{\vname}`,'recursive'],
   [String.raw`\newcommand{\vname}{\input{notes.tex}}`,'unsupported'],
   [String.raw`\newcommand{\vname}{\htmlClass{x}{y}}`,'unsupported'],
   [String.raw`\newcommand{\vname}[1]{#2}`,'outside the literal'],
 ];
 for(const [defs,message] of cases){
   const source=doc('% fake \\newcommand{\\vname}{ignored}\n'+defs,String.raw`\[\vname\]
Ordinary surrounding prose.`);
   const renderer=new DraftRenderer(),res=renderer.render(source);
   assert.equal(renderer.instantMacros.defs.has('\\vname'),false,defs);
   assert.ok(res.issues.some(i=>i.code==='instant-macro-definition'&&i.message.includes(message)),JSON.stringify(res.issues));
   const finding=res.issues.find(i=>i.code==='instant-macro-definition');
   assert.equal(source.substring(finding.site.from,finding.site.to),finding.site.command);
   assert.match(html(res),/Ordinary surrounding prose/);
   assert.doesNotMatch(html(res),/htmlClass[\s\S]*class="x"/);
 }
});
test('built-ins and true literals remain intact, and no dynamic definition is imported',()=>{
 const source=doc(String.raw`\newcommand{\frac}[2]{hijack}
\def\mytexcmd{native}
% \newcommand{\neverused}{wrong}
\newcommand{\visible}{shown}`,String.raw`\[\frac12\]
In \verb|\visible| the command stays literal.

A helper is \visible{} nearby.

No activation for \mytexcmd.`);
 const renderer=new DraftRenderer(),r=renderer.render(source);
 assert.equal(renderer.instantMacros.defs.has('\\frac'),false);
 assert.equal(renderer.instantMacros.defs.has('\\mytexcmd'),false);
 assert.equal(renderer.instantMacros.defs.has('\\neverused'),false);
 assert.match(html(r),/live preview|<math/);
 assert.match(html(r),/<code class="tex-verbatim-inline">\\visible<\/code>/);
 assert.match(html(r),/helper is shown nearby/);
 assert.ok(r.issues.some(i=>i.command==='\\mytexcmd'&&i.code==='instant-control'));
});
test('expansion has fixed input, depth, work and output budgets',()=>{
 const source=doc(String.raw`\newcommand{\copyx}[1]{#1#1}
\newcommand{\xyword}{x}`,String.raw`Some text.`);
 const plan=discoverInstantMacros(source);
 assert.equal(expandInstantMath(String.raw`\xyword{}Z`,plan),'x{}Z');
 assert.throws(()=>expandInstantMath('\\copyx{'+('\\copyx{'.repeat(12))+'q'+'}'.repeat(13),plan),/nested|too large/);
 assert.throws(()=>expandInstantMath('\\xyword '.repeat(200),plan),/too many/);
 assert.throws(()=>expandInstantMath('\\copyx{'+('a'.repeat(17000))+'}',plan),/too large/);
 assert.throws(()=>expandInstantMath(String.raw`\copyx x`,plan),/use braces/);
});
