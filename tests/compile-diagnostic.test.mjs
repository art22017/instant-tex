import test from 'node:test';
import assert from 'node:assert/strict';
import {formatCompileFailure} from '../src/compile-diagnostic.js';

test('actual LaTeX missing document reports a repair without changing source',()=>{
  const message=String.raw`Ошибка TeX: main.tex:1: LaTeX Error: Missing \begin{document}.
LaTeX manual excerpt`;
  const result=formatCompileFailure(new Error(message));
  assert.match(result.title,/Blank document/);
  assert.ok(result.title.includes(String.raw`\documentclass`));
  assert.match(result.title,/Export Instant preview → Print preview to PDF/);
  assert.equal(result.journal,message);
});

test('typed content and unrelated compiler messages are not treated as this failure',()=>{
  const error=String.raw`Ошибка TeX: Undefined control sequence.
l.12 \texttt{Missing \begin{document}}`;
  const result=formatCompileFailure(error);
  assert.equal(result.title,'Ошибка TeX: Undefined control sequence.');
  assert.doesNotMatch(result.title,/Blank document/);
});

test('an actual cold format failure is kept distinct from a missing document',()=>{
  const result=formatCompileFailure('Tectonic не смог собрать PDF.\nerror: failed to open input file "tectonic-format-latex.tex"');
  assert.match(result.title,/not cached/);
  assert.doesNotMatch(result.title,/Blank document/);
  assert.equal(result.needsPackages,true);
});

test('the actual first-run missing mathtools diagnostic points to explicit downloads and keeps the log',()=>{
  const observed="Ошибка TeX: main.tex:16: ! LaTeX Error: File `mathtools.sty' not found.\nerror: main.tex:16: ! LaTeX Error: File `mathtools.sty' not found.\nNo pages of output.";
  const f=formatCompileFailure(observed);
  assert.match(f.title,/mathtools\.sty/);
  assert.match(f.title,/choose.*Compile with downloads/);
  assert.doesNotMatch(f.title,/choose.*Compile PDF/);
  assert.match(f.title,/Export Instant preview → Print preview to PDF/);
  assert.equal(f.journal,observed);
  assert.equal(f.needsPackages,true);
  assert.equal(formatCompileFailure(observed,true).needsPackages,false);
  assert.match(formatCompileFailure(observed,true).title,/with downloads enabled/);
});

test('the engine equivalent is recognized, while missing source fragments and images are ordinary errors',()=>{
  assert.match(formatCompileFailure('error: failed to open input file "amsbook.cls"').title,/Missing amsbook\.cls/);
  for(const file of ['chapter.tex','figure.png']){
    const error=`error: main.tex:9: ! LaTeX Error: File \`${file}' not found.`;
    assert.equal(formatCompileFailure(error).title,error);
  }
});

test('strict offline preflight keeps the remedy and no implicit download',()=>{
  const text='Offline TeX bundle: the base TeX bundle is not cached. In PDF options, allow package downloads for one build.';
  const failure=formatCompileFailure(text,false);
  assert.match(failure.title,/The base TeX bundle is not cached/);assert.equal(failure.journal,text);assert.equal(failure.needsPackages,true);
  assert.notEqual(formatCompileFailure(text,true).needsPackages,true);
});

test('unresolved local configuration is not advertised as fixable by network consent',()=>{
  const text='Offline TeX bundle: this Tectonic configuration cannot be resolved locally. Set INSTANT_TEX_OFFLINE_BUNDLE to an existing local .ttb.';
  const failure=formatCompileFailure(text,false);
  assert.equal(failure.needsPackages,false);assert.equal(failure.journal,text);assert.match(failure.title,/INSTANT_TEX_OFFLINE_BUNDLE/);
  assert.doesNotMatch(failure.toast,/downloads/);
});

test('external compilers never suggest the Tectonic package service',()=>{
  const text="! LaTeX Error: File 'local.sty' not found.";
  const failure=formatCompileFailure(text,false,{engineName:'XeLaTeX',packageDownloads:false});
  assert.equal(failure.needsPackages,false);assert.equal(failure.journal,text);assert.match(failure.title,/local TeX distribution for XeLaTeX/);assert.doesNotMatch(failure.title,/downloads/i);
});
