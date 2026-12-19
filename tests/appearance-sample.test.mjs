import assert from 'node:assert/strict';
import test from 'node:test';
import {Text} from '@codemirror/state';
import {DraftRenderer} from '../src/render.js';
import {typographySample} from '../src/appearance-sample.js';

const source='Measured $T=2.4$ s.';
const doc=Text.of([source]),blocks=new DraftRenderer().render(source).blocks;

test('uses the exact text and already typeset markup of a nearby current paragraph',()=>{
  assert.deepEqual(typographySample({doc,position:0,blocks}),{
    source,html:blocks[0].html,origin:'From this document',
  });
  assert.match(blocks[0].html,/<annotation encoding="application\/x-tex">T=2\.4/);
});

test('falls back to a real matching typeset example instead of cloning links, stale or partial output',()=>{
  const example=typographySample(null);
  assert.equal(example.origin,'Type sample');
  assert.equal(example.source,'Period $T=2.4$ s.');
  assert.match(example.html,/<annotation encoding="application\/x-tex">T=2\.4/);
  for(const block of [
    {...blocks[0],stale:true},{...blocks[0],previewIssues:[{}]},
    {...blocks[0],html:'<p><a href="#section">jump</a></p>'},
    {...blocks[0],html:'<p><img src="local.png"></p>'},
    {...blocks[0],to:doc.length+1},
  ]) assert.equal(typographySample({doc,position:0,blocks:[block]}),example);
  const paragraph='The decay time and the quality factor then follow from the same estimate.';
  assert.equal(typographySample({
    doc:Text.of([paragraph]),position:0,blocks:new DraftRenderer().render(paragraph).blocks,
  }),example,'never show two differently clipped lines of a long paragraph');
});
