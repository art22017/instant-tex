import test from 'node:test';
import assert from 'node:assert/strict';
import {Text} from '@codemirror/state';
import {latexFoldRanges} from '../src/scope-fold.js';
const doc=rows=>Text.of(rows), body=(text,range)=>text.sliceString(range.from,range.to);

test('folds nested scopes without consuming their headers, their closers, or following peers',()=>{
  const text=doc(['\\documentclass{article}','\\begin{document}','\\section[Short]{Long title}','Lead',
    '\\begin{proof}','Argument','\\begin{enumerate}','\\item Step','\\end{enumerate}','Conclusion','\\end{proof}',
    '\\subsection{Data}','Computed values','\\section{Next}','Next body','\\end{document}']);
  const found=latexFoldRanges(text);
  assert.deepEqual([...found].map(([from,range])=>[text.lineAt(from).number,range.kind]).sort((a,b)=>a[0]-b[0]),
    [[3,'section'],[5,'environment'],[7,'environment'],[12,'section'],[14,'section']]);
  assert.match(body(text,found.get(text.line(3).from)),/^\nLead[\s\S]*Computed values$/);
  assert.match(body(text,found.get(text.line(5).from)),/^\nArgument[\s\S]*Conclusion$/);
  assert.equal(body(text,found.get(text.line(7).from)),'\n\\item Step');
  assert.equal(body(text,found.get(text.line(12).from)),'\nComputed values');
});

test('literal or braced examples, malformed peers and multiline titles are conservative',()=>{
  const text=doc(['\\section{Start}','Available text','% \\section{hidden}',
    '\\newcommand{\\example}{','\\begin{proof}','Do not fold this embedded example','\\end{proof}','}',
    '\\begin{verbatim}','\\section{hidden}','\\begin{proof}','\\end{proof}','\\end{verbatim}',
    '\\section{Incomplete','broken title','\\subsection{','More title','}', 'Body',
    '\\begin{proof}','Missing closer']);
  const found=latexFoldRanges(text);
  assert.deepEqual([...found].map(([from])=>text.lineAt(from).number).sort((a,b)=>a-b),[1,9]);
  assert.equal(found.get(text.line(1).from).to,text.line(13).to);
  assert.match(body(text,found.get(text.line(9).from)),/^\n\\section\{hidden\}/);
});

test('large drafts never trigger an indexing pass for source folds',()=>{
  assert.equal(latexFoldRanges(doc(['x'.repeat(260*1024)]),()=>assert.fail('indexed an oversized draft')).size,0);
});
