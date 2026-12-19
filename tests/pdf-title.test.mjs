import test from 'node:test';
import assert from 'node:assert/strict';
import {pdfViewPayload} from '../src/pdf-title.js';
const name='Предел и дельта.tex';
test('native result reports the filename exactly, with original source as a secondary label',()=>{
  assert.deepEqual(pdfViewPayload({data:'pdf bytes',fileName:'Предел и дельта.pdf'},name),
    {data:'pdf bytes',fileName:'Предел и дельта.pdf',source:name});
});
test('old browser transport or bad metadata still shows a document result, never a path',()=>{
  const original='C:\\Documents\\Матанализ.itex';
  assert.equal(pdfViewPayload('bytes',original).fileName,'Матанализ.pdf');
  assert.equal(pdfViewPayload({data:'bytes',fileName:'/outside.pdf'},name).fileName,'Предел и дельта.pdf');
  assert.equal(pdfViewPayload('bytes','📐.tex').fileName,'Document.pdf');
});
