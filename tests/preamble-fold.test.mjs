import test from 'node:test';
import assert from 'node:assert/strict';
import {EditorState} from '@codemirror/state';
import {foldedRanges} from '@codemirror/language';
import {templates} from '../src/template.js';
import {preambleFolding,foldFreshTeachingPreamble} from '../src/preamble-fold.js';

const stateFor=t=>EditorState.create({doc:t.text,selection:{anchor:t.anchor},extensions:preambleFolding});

test('only explicit compile-ready starters get a native fold above the unchanged body caret',()=>{
  const compileReady=['empty','basic','analysis','geometry','lab','discrete'];
  for(const t of templates){
    const raw=stateFor(t),opened=foldFreshTeachingPreamble(raw,t.id);
    assert.equal(opened.doc,raw.doc);
    assert.equal(opened.selection.main.head,t.anchor);
    assert.equal(foldedRanges(opened).size,compileReady.includes(t.id)?1:0,t.id);
    if(compileReady.includes(t.id)){
      let fold;
      foldedRanges(opened).between(0,opened.doc.length,(from,to)=>{fold={from,to};});
      assert.equal(fold.from,0);
      assert.match(opened.doc.sliceString(fold.to,fold.to+18),/^\n\\begin\{document\}/);
      assert.ok(t.anchor>fold.to);
    }
    assert.equal(foldedRanges(foldFreshTeachingPreamble(raw,null)).size,0);
  }
});

test('an editor version rebuilt from stored underlying text is not silently folded',()=>{
  for(const id of ['empty','geometry']) {
    const template=templates.find(t=>t.id===id);
    const initial=foldFreshTeachingPreamble(stateFor(template),id);
    const restored=EditorState.fromJSON(initial.toJSON(),{extensions:preambleFolding});
    assert.equal(restored.doc.toString(),template.text);
    assert.equal(restored.selection.main.head,template.anchor);
    assert.equal(foldedRanges(restored).size,0);
  }
});

test('unrecognised or damaged preambles and carets inside a proposed fold are left alone',()=>{
  for(const text of ['No preamble','\\documentclass{article}\n\\section{Unfinished}','% \\begin{document}\nNo declared class']){
    const s=EditorState.create({doc:text,selection:{anchor:text.length},extensions:preambleFolding});
    assert.equal(foldFreshTeachingPreamble(s,'lab'),s);
  }
  const lab=templates.find(t=>t.id==='lab'),s=stateFor({...lab,anchor:0});
  assert.equal(foldFreshTeachingPreamble(s,'lab'),s);
});
