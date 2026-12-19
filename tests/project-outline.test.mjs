import test from 'node:test';
import assert from 'node:assert/strict';
import {documentOutline} from '../src/document-outline.js';

test('true document hierarchy, real offsets, optional/starred and multiline headings',()=>{
  const text=String.raw`\documentclass{book}
\newcommand{\fake}{\section{no}}
\begin{document}
\part{Optics}
\chapter*{Études}
\section[Interference]{Interference of two $k$ modes}
\subsubsection{
  Measured \textbf{visibility} \& phase
}
\chapter{Data}
\end{document}
\section{ignored after end}`;
  const rows=documentOutline(text).rows;
  assert.deepEqual(rows.map(x=>[x.kind,x.label,x.level]),[
    ['part','Optics',1],['chapter','Études',2],['section','Interference',3],
    ['subsubsection','Measured visibility & phase',4],['chapter','Data',2]]);
  for(const row of rows)assert.equal(text.slice(row.from,row.from+row.kind.length+1),'\\'+row.kind);
  assert.equal(rows[3].parent,rows[2].from);
  assert.deepEqual(rows.map(x=>x.starred),[false,true,false,false,false]);
});
test('fragment supports comments, verbatim, definitions, escaped percent and unfinished edits',()=>{
  const text=String.raw`% \section{Ghost}
\newcommand{\mine}[2]{\section{ghost}}
\newenvironment{demo}{\section{ghost}}{\section{ghost}}
\def\mysec#1{\section{ghost}}
\verb|\section{ghost}|
\begin{verbatim}
\section{ghost}
\end{verbatim}
\section{50\% response % aside
  at resonance}
\subsection{Data}
\section{unfinished`;
  assert.deepEqual(documentOutline(text).rows.map(r=>r.label),['50% response at resonance','Data']);
});
test('no fabricated headings; TeX-special characters never become HTML',()=>{
 assert.deepEqual(documentOutline('plain document').rows,[]);
 assert.equal(documentOutline(String.raw`\section{<custom>}`).rows[0].label,'<custom>');
});
