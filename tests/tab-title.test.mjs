import test from 'node:test';
import assert from 'node:assert/strict';
import {tabTitle} from '../src/tab-title.js';

test('short names keep one readable piece and use less rail width',()=>{
  assert.deepEqual(tabTitle('Мой.tex'),{start:'Мой.tex',end:'',width:103,minimum:103});
  assert.deepEqual(tabTitle('notes.tex'),{start:'notes.tex',end:'',width:108,minimum:108});
  assert.ok(tabTitle('iiii.tex').width<tabTitle('WWWW.tex').width);
  assert.equal(tabTitle('A').width,94);
  assert.deepEqual(tabTitle('preamble.tex'),{start:'preamble.tex',end:'',width:132,minimum:132});
  assert.deepEqual(tabTitle('rundown.tex'),{start:'rundown.tex',end:'',width:127,minimum:127});
});
test('long identical prefixes keep differentiating endings, not just extensions',()=>{
  const names=['Конспект по математическому анализу кафедры — круг 01.tex','Конспект по математическому анализу кафедры — круг 02.tex'];
  for(const [i,name] of names.entries()){
    const {start,end,width}=tabTitle(name);
    assert.equal(start+end,name);
    assert.match(end,new RegExp('0'+(i+1)+'\\.tex$'));
    assert.equal(width,245);
  }
});
test('grapheme clusters are not split across the overflow boundary',()=>{
  const name='abcdefghijk📚‍🟦éABCDEFGH.itex';
  const parts=tabTitle(name);
  assert.equal(parts.start+parts.end,name);
  const boundaries=[...new Intl.Segmenter().segment(name)].map(p=>p.index);
  assert.ok(boundaries.includes(parts.start.length));
});
