import assert from 'node:assert/strict';
import test from 'node:test';
import {isCompactInlineSource,markCompactInlineMath} from '../src/inline-math.js';

test('includes small relations and single measured values with a short unit',()=>{
  for(const tex of ['f(x)=x^2','x=3',' a ^ {2} + b^2 ','1+2=3','a+b=c-d','[f(x)]>0']) {
    assert.ok(isCompactInlineSource(tex),tex);
  }
  for(const tex of [String.raw`A_{12}=2.84\,\mathrm{mm}`,String.raw`T = 0.798\,\mathrm{s}`,String.raw`s_0=-3\,\mathrm{mm}`]) {
    assert.ok(isCompactInlineSource(tex),tex);
  }
});

test('keeps deliberate TeX breaks, macros and long material under KaTeX control',()=>{
  for(const tex of [
    undefined, '', '   ', '   '.repeat(20)+'x=3','f(x_1)+f(x_2)+f(x_3)=3',
    String.raw`a=b\allowbreak+c`,String.raw`a=\nobreak b`,String.raw`\left(\frac a b\right)=0`,
    String.raw`\text{слагаемое}=a`,String.raw`a=\alpha`,'a≤1','a=1% comment',
    String.raw`A_{12}=2.84\allowbreak\mathrm{mm}`,String.raw`A_{12}=2.84\,\mathrm{mm}+5`,
    String.raw`v=2.84\,\mathrm{mm}\cdot\mathrm{s}^{-1}`,String.raw`A_{12}=283737.284\,\mathrm{mm}`,
  ]) assert.equal(isCompactInlineSource(tex),false,String(tex));
});

test('marks only live candidates with an existing KaTeX split; never annotates MathML',()=>{
  const fake=(textContent,{display=false,bases=2}={})=>{
    const annotation=Object.freeze({textContent}),classes=[];
    return {annotation,classes,closest:s=>(assert.equal(s,'.katex-display'),display?{}:null),
      querySelector:s=>s.includes('annotation')?annotation:(s.includes(':last-child')?bases===2:bases>1)?{}:null,
      classList:{add:x=>classes.push(x)}};
  };
  const measurement=String.raw`A_{12}=2.84\,\mathrm{mm}`;
  const short=fake('f(x)=x^2'),display=fake('f(x)=x^2',{display:true}),alreadyIntact=fake('x',{bases:1}),long=fake('x_1+x_2+x_3+x_4=1');
  const candidates=[short,display,alreadyIntact,long,fake(measurement),fake(measurement,{bases:3})];
  const block={querySelectorAll(s){assert.equal(s,'p .katex');return candidates;}};
  markCompactInlineMath(block);
  assert.deepEqual(candidates.map(x=>x.classes),[['tex-inline-compact'],[],[],[],['tex-inline-compact','tex-inline-measurement'],[]]);
  assert.equal(short.annotation.textContent,'f(x)=x^2');
});
