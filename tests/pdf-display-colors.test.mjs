import {test} from 'node:test';
import assert from 'node:assert/strict';
import {recolorPdfPixels} from '../src/pdf-display-colors.js';

test('dark PDF raster mapping maps white to source and black to exact ink',()=>{
  const rgba=new Uint8ClampedArray([255,255,255,255,0,0,0,255,128,128,128,63]);
  recolorPdfPixels(rgba,{background:'#1b1d1e',foreground:'#eeede9'});
  assert.deepEqual([...rgba.slice(0,8)],[27,29,30,255,238,237,233,255]);
  assert.ok(rgba[8]>27&&rgba[8]<238,'antialiasing keeps an intermediate tone');
  assert.equal(rgba[11],63,'opacity is not altered');
});

test('red, green and blue authored colors remain distinguishable in dark output',()=>{
  const rgba=Uint8ClampedArray.from([255,0,0,255,0,255,0,255,0,0,255,255]);
  recolorPdfPixels(rgba,{background:'#1b1d1e',foreground:'#eeede9'});
  for(const [i,channel] of [[0,0],[4,1],[8,2]]){
    const familiar=rgba[i+channel];
    assert.ok([0,1,2].filter(c=>c!==channel).every(c=>familiar>rgba[i+c]+16),[...rgba]);
  }
});
