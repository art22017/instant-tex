import test from 'node:test';
import assert from 'node:assert/strict';
import {revealInstantHeading,liveHeadingNumbers,followInstantSource,findInstantMathAnchor} from '../src/instant-viewport.js';

const block=(from,{top=330,heading=true,stale=false}={})=>({
  dataset:{from:String(from)},classList:{contains:()=>stale},
  getBoundingClientRect:()=>({top,height:32,bottom:top+32}),
  querySelector:()=>heading?{getBoundingClientRect:()=>({top,height:32})}:null,
});
const pane=()=>({clientHeight:410,clientWidth:320,clientTop:1,scrollTop:90,getBoundingClientRect:()=>({top:80})});

test('aligns the real heading of the selected line, including an indented heading',()=>{
  const scroll=pane();
  const rendered={children:[block(8),block(30,{heading:false}),block(32),block(80)]};
  assert.equal(revealInstantHeading(scroll,rendered,30,61),true);
  assert.equal(scroll.scrollTop,327);
});
test('does not move the preview for a stale or unrendered heading or hidden pane',()=>{
  const scroll=pane();
  const rendered={children:[block(30,{stale:true}),block(35,{heading:false}),block(62)]};
  assert.equal(revealInstantHeading(scroll,rendered,30,61),false);
  assert.equal(scroll.scrollTop,90);
  scroll.clientWidth=0;
  assert.equal(revealInstantHeading(scroll,{children:[block(32)]},30,61),false);
  assert.equal(scroll.scrollTop,90);
});

test('only reports actual current heading numbers for ordinary article numbering',()=>{
  const number=source=>liveHeadingNumbers(source+' '.repeat(60),[{kind:'heading',valid:true,from:32,number:'1.2'}],()=>30).get(30);
  assert.equal(number('\\documentclass{article}'), '1.2');
  assert.equal(number('\\documentclass[12pt]{book}'), undefined);
  assert.equal(number('\\appendix'), undefined);
  assert.equal(number('\\setcounter{section}{10}'), undefined);
  const blocks=[{kind:'heading',valid:true,from:32},{kind:'heading',valid:true,stale:true,from:33,number:'1'}];
  assert.equal(liveHeadingNumbers(' '.repeat(60),blocks).size,0);
  assert.equal(liveHeadingNumbers(' '.repeat(60),[{...blocks[0],number:'1'},{...blocks[0],from:36,number:'2'}],()=>30).size,0,'ambiguous line not assumed');
});

test('editor following scrolls to the corresponding block without disturbing a readable one',()=>{
  const scroll=pane();
  const rendered={children:[block(8,{top:100}),block(50,{top:160}),block(90,{top:540})]};
  assert.equal(followInstantSource(scroll,rendered,65),false);
  assert.equal(scroll.scrollTop,90);
  assert.equal(followInstantSource(scroll,rendered,93),true);
  assert.equal(scroll.scrollTop,531);
});
test('click maps a unique whole inline math token and refuses ambiguous or commented matches',()=>{
  const source=String.raw`An earlier $x$. Formula: \(x^2\).\nNext section \(x^2\).`.replace('\\n','\n');
  const end=source.indexOf('\n');
  assert.equal(findInstantMathAnchor(source,0,end,'x^2'),source.indexOf('\\('));
  assert.equal(findInstantMathAnchor(source,0,source.length,'x^2'),null);
  assert.equal(findInstantMathAnchor('% $x$',0,5,'x'),null);
  assert.equal(findInstantMathAnchor('$$x$$',0,5,'x'),null);
});
test('ordinary duplicate inline formulas resolve by evidenced render order without using literal dummies',()=>{
  const source=String.raw`\verb|$x$|. \url{https://a.example/$x$}. \label{$x$} A: \(x\). B: $x$.`;
  assert.equal(findInstantMathAnchor(source,0,source.length,'x'),null);
  assert.equal(findInstantMathAnchor(source,0,source.length,'x',{index:0,count:2}),source.indexOf('\\('));
  assert.equal(findInstantMathAnchor(source,0,source.length,'x',{index:1,count:2}),source.lastIndexOf('$x$'));
  assert.equal(findInstantMathAnchor(source,0,source.length,'x',{index:1,count:3}),null);
});
