import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceCueBlockIndex} from '../src/instant-source-cue.js';
import {DraftRenderer} from '../src/render.js';

const block=(from,to,more={})=>({from,to,valid:true,html:'<p>Text</p>',...more});

test('the visual mark maps the exact caret or single-block selection, not the closest previous block',()=>{
  const blocks=[block(10,25),block(30,35,{stale:true}),block(60,79),block(79,98),block(120,136,{html:''})];
  for(const [anchor,head,expected] of [[11,11,0],[22,10,0],[10,25,0],[25,25,0],[25,26,-1],[10,34,-1],
    [6,6,-1],[31,31,-1],[45,45,-1],[62,63,2],[79,79,3],[122,122,-1],[0.2,0.2,-1]]) {
    assert.equal(sourceCueBlockIndex(blocks,anchor,head),expected,[anchor,head].join(','));
  }
});

test('the last rendered line still maps to its real UTF-16 range after an ignored page command',()=>{
  const source='First 🧪 line\n\\newpage\nSecond line with $x^2$.\n\nAfter the gap';
  const {blocks,issues}=new DraftRenderer().render(source);
  assert.deepEqual(issues,[]);
  assert.equal(blocks.length,2);
  assert.equal(blocks[0].to,source.indexOf('\n\n')+1);
  assert.equal(sourceCueBlockIndex(blocks,source.indexOf('$x^2$'),source.indexOf('$x^2$')+5),0);
  assert.equal(sourceCueBlockIndex(blocks,source.indexOf('After'),source.indexOf('After')),1);
});
