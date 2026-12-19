// Keep short inline formulas together when their intrinsic width fits.
// Do not treat arbitrary commands, explicit breaks or unit products as atomic.
const simple = /^[A-Za-z0-9()\[\]{}^_=+*,.<>:/|\-]{1,12}$/;
const measurement = /^[A-Za-z](?:_[A-Za-z0-9]|_\{[A-Za-z0-9]{1,2}\})?=[+-]?(?:\d{1,3}(?:\.\d{1,3})?|\.\d{1,3})(?:\\[,;:])?\\mathrm\{[A-Za-z]{1,3}\}$/;

function compactKind(tex) {
  if(typeof tex!=='string'||tex.length>48)return null;
  const source=tex.replace(/\s+/g,'');
  return simple.test(source)?'simple':measurement.test(source)?'measurement':null;
}

export function isCompactInlineSource(tex) {
  return !!compactKind(tex);
}

export function markCompactInlineMath(block) {
  for (const formula of block.querySelectorAll('p .katex')) {
    if (formula.closest('.katex-display')) continue;
    const annotation = formula.querySelector(':scope > .katex-mathml annotation[encoding="application/x-tex"]');
    const kind=compactKind(annotation?.textContent);
    const breaks=kind==='measurement'?'.base:first-child + .base:last-child':'.base + .base';
    if (kind && formula.querySelector(':scope > .katex-html > '+breaks)) {
      formula.classList.add('tex-inline-compact');
      if(kind==='measurement')formula.classList.add('tex-inline-measurement');
    }
  }
}

// Let KaTeX break between its existing bases, but put the visual punctuation
// inside the last atomic base. Retain the single authored text node for speech
// and selection. This changes neither cached MathML nor export markup.
export function attachInlinePunctuation(block) {
  for(const wrapper of block.querySelectorAll('.tex-math-punct')){
    const formula=wrapper.querySelector(':scope > .katex'),text=formula?.nextSibling;
    const tail=formula?.querySelector(':scope > .katex-html > .base:last-child');
    if(!tail||text?.nodeType!==3||!/^[.,;:!?…]+$/.test(text.data))continue;
    const glyph=block.ownerDocument.createElement('span'),meaning=block.ownerDocument.createElement('span');
    glyph.className='tex-math-tail-glyph';glyph.dataset.glyph=text.data;
    meaning.className='tex-math-tail-meaning';
    text.replaceWith(meaning);meaning.append(text);tail.append(glyph);
  }
}
