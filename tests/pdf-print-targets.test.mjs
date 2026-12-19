import test from 'node:test';
import assert from 'node:assert/strict';
import {printedTargets} from '../src/pdf-print-targets.js';
const item=(str,x,w,y=134)=>({str,transform:[12,0,0,12,x,792-y],height:12,width:w,fontName:'a'});
const ink={items:[item('1',134,9),item('Calibration',158,91),item('Different line',132,165,165),item('   ',400,28)]};
test('heading glue does not create marks in the blank page; a touching printed title needs inverse verification',()=>{
  const {hits,edges}=printedTargets([[477,125,240,11],[133,125,25,11]],ink,612,792);
  assert.deepEqual(hits.map(b=>[b[0],b[2]]),[[134,9]]);
  assert.deepEqual(edges.map(e=>[e.rect[0],e.rect[2]]),[[158,91]]);
});
test('caps clips to actual text, not line or page width; image-only pages get no invented glyph',()=>{
  const {hits}=printedTargets([[124,125,500,11]],ink,612,792);
  assert.deepEqual(hits.map(b=>[b[0],b[2]]),[[134,9],[158,91]]);
  assert.deepEqual(printedTargets([[8,8,90,8]],{},612,792),{hits:[],edges:[]});
});
